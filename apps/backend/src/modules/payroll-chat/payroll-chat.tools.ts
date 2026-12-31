import Anthropic from "@anthropic-ai/sdk";
import bachsClient from "../../lib/bachs";
import { BadRequestError } from "../../config/errors";
import Employee from "../employees/employees.model";
import employeeService from "../employees/employees.service";
import { IEmployee } from "../employees/employees.types";
import { Transaction } from "../transactions/transactions.model";
import transactionsService, {
  monthRange,
  PAYROLL_TIMEZONE,
} from "../transactions/transactions.service";
import {
  FundsLocation,
  ITransaction,
  TransactionStatus,
} from "../transactions/transactions.types";
import { freshBalance } from "./balance";
import { matchEmployee, nameTokens } from "./matching";
import { isCaution } from "./notes";
import { IPayPlan, payableLines } from "./pay-plan.model";
import payPlanService, {
  DAILY_LIMIT_KOBO,
  ChatContext,
  ListedPerson,
  monthOf,
  PlanTotals,
} from "./pay-plan.service";
import { naira, people } from "./format";
import { whenText } from "./plan-card";
import { Report, renderReportPdf } from "./report-pdf";
import { IStaffChange, readyItems } from "./staff-change.model";
import staffChangeService, { StaffChangeRequest } from "./staff-change.service";

/** `said` is what the system itself told the user under the card, or instead of one. */
export type ShownPlan = PlanTotals & { said?: string };

export interface ChatActions {
  /** Puts the plan and its Pay button in front of the user. */
  showPlan(
    plan: IPayPlan,
    options?: { replacedCards?: number[]; showFullBank?: boolean }
  ): Promise<ShownPlan>;
  /**
   * Puts a set of staff-list changes and its Confirm button in front of the user. False when
   * none of them can be made, and so nothing was shown.
   */
  showStaffChange(change: IStaffChange, replacedCards: number[]): Promise<boolean>;
  /** Shows each scheduled payment with its Cancel button: this chat's, and for an owner everyone's. */
  showScheduled(plans: IPayPlan[]): Promise<void>;
  /** Asks the user, with a button, whether to move a scheduled payment to another time. */
  askToMove(plan: IPayPlan, to: Date): Promise<void>;
  /** Sends the user a file, such as a report, with a line of text under it. */
  sendFile(file: { name: string; data: Buffer }, caption: string): Promise<void>;
}

type Args = Record<string, any>;

const SEND_AT = {
  type: "string",
  description:
    "Only when they ask for it to be sent later: the date and time in Lagos as YYYY-MM-DDTHH:MM, worked out from the time given with their message. A day with no time means 09:00. Leave out to send as soon as they tap.",
} as const;

const REPEAT = {
  type: "string",
  enum: ["weekly", "monthly"],
  description:
    "Only when they ask for it to be sent again and again: every week or every month. send_at is then the first time it goes out, and it repeats on that weekday or that day of the month, at that time.",
} as const;

const REPEAT_TIMES = {
  type: "integer",
  description:
    "Only with repeat, and only when they say how many times or until when (\"for the next 3 weeks\", \"until March\"): the number of payments in all, the first one included. Leave out and it repeats until they stop it.",
} as const;

const MONTH = {
  type: "string",
  description: "A month as YYYY-MM, e.g. 2026-11.",
} as const;

// Lets a turn end on the card without one more model call that would only say "-".
const NOTHING_TO_ADD = {
  type: "boolean",
  description:
    "True only when this card is the whole answer: it covers everything the user asked for, and you have nothing else to look up, answer or ask. The turn then ends on the card, unless the result holds something they must be told.",
} as const;

export const tools: Anthropic.Tool[] = [
  {
    name: "get_overview",
    description:
      "The balance available for salaries, how many employees there are, what has been paid this month, and any payment that is not finished.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "list_employees",
    description:
      "The staff list with position, salary, bank and when each person was last paid, plus the count and the total of their salaries. Filter by part of a name, by salary range, to those with no bank details, or to those who have not been paid yet this month. Use it for any question about who is on staff, what they earn, or whose salary is still to be paid.",
    input_schema: {
      type: "object",
      properties: {
        search: { type: "string", description: "Part of a name or a position." },
        min_salary: { type: "number", description: "In naira, inclusive." },
        max_salary: { type: "number", description: "In naira, inclusive." },
        without_bank_details: { type: "boolean" },
        not_paid_this_month: {
          type: "boolean",
          description: "Only staff with no payment sent or on its way this month.",
        },
      },
    },
  },
  {
    name: "get_payments",
    description:
      "Salary payments with their results: everything in one month, everything ever paid to one person, or one person in one month.",
    input_schema: {
      type: "object",
      properties: { month: MONTH, employee_name: { type: "string" } },
    },
  },
  {
    name: "show_scheduled",
    description:
      "The payments that are scheduled to be sent later, repeating ones included. With show_to_user true, those the user may stop (scheduled from this chat, and for an owner by anyone) are shown to the user, each with buttons to cancel it, or to skip the next one or stop a repeating one: use that when they ask what is scheduled or want to cancel, skip or stop one. Only their tap does it. With show_to_user false nothing is shown: use that when you only need a plan_id, for move_scheduled.",
    input_schema: {
      type: "object",
      properties: { show_to_user: { type: "boolean" } },
      required: ["show_to_user"],
    },
  },
  {
    name: "move_scheduled",
    description:
      "Asks the user, with a button, whether to move one scheduled payment to another time. Nothing moves until they tap. Take plan_id from show_scheduled.",
    input_schema: {
      type: "object",
      properties: { plan_id: { type: "string" }, send_at: SEND_AT },
      required: ["plan_id", "send_at"],
    },
  },
  {
    name: "send_report",
    description:
      "Sends the user a PDF report. `payments` lists payments with their results for a month, for a range of dates, or for one person. With only a name it covers everything ever paid to them, so give no dates then; with nothing at all it covers this month. `staff` lists the staff with position, salary, bank and when each was last paid. Use it when they ask for a report, a statement or a file. For a quick question, answer from get_payments or list_employees instead.",
    input_schema: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["payments", "staff"] },
        month: MONTH,
        from: { type: "string", description: "First day, as YYYY-MM-DD." },
        to: { type: "string", description: "Last day, as YYYY-MM-DD." },
        employee_name: { type: "string" },
      },
      required: ["kind"],
    },
  },
  {
    name: "propose_staff_changes",
    description:
      "Prepares changes to the staff list and shows them to the user with a Confirm button: adding people, removing people, or changing a name, salary, position, email or bank account. Changes nothing until they tap Confirm.",
    input_schema: {
      type: "object",
      properties: {
        changes: {
          type: "array",
          items: {
            type: "object",
            properties: {
              action: { type: "string", enum: ["add", "update", "remove"] },
              name: {
                type: "string",
                description: "Who it is about: the current name, or the name of the person to add.",
              },
              new_name: { type: "string" },
              salary: {
                type: "number",
                description:
                  "Monthly salary in naira, exactly the number the user gave: 1500 is 1500, never 1500000. Only a written k or m is spelled out (150k is 150000).",
              },
              position: { type: "string" },
              email: { type: "string" },
              bank_name: { type: "string" },
              account_number: { type: "string", description: "The 10 digits." },
            },
            required: ["action", "name"],
          },
        },
        nothing_to_add: NOTHING_TO_ADD,
      },
      required: ["changes", "nothing_to_add"],
    },
  },
  {
    name: "check_account",
    description:
      "Asks the bank whose name is on an account. Use it to answer who an account belongs to, or to check details before putting someone on a plan.",
    input_schema: {
      type: "object",
      properties: {
        bank_name: { type: "string" },
        account_number: { type: "string", description: "The 10 digits." },
      },
      required: ["bank_name", "account_number"],
    },
  },
  {
    name: "draft_pay_run",
    description:
      "Makes a pay plan from the people, account details and amounts the user sent, and shows it to them with a Pay button. Sends no money. Include every person. People it cannot pay come back in cannot_pay with the reason.",
    input_schema: {
      type: "object",
      properties: {
        people: {
          type: "array",
          items: {
            type: "object",
            properties: {
              name: {
                type: "string",
                description:
                  "Leave out when only an account number is given: the name the bank holds for the account is used.",
              },
              amount_parts: {
                type: "array",
                items: { type: "number" },
                description:
                  "The amount exactly as written, one entry per part: `50 + 50 + 20` is [50, 50, 20] and `120,000` is [120000]. Never add the parts yourself.",
              },
              bank_name: { type: "string" },
              account_number: {
                type: "string",
                description: "Digits only. Leave out if any digit is unclear.",
              },
              email: { type: "string" },
              hard_to_read: {
                type: "string",
                description:
                  "Only when part of this row was not clearly legible: say what, in a few words, e.g. `amount could be 15 or 75` or `surname unclear`. Leave out for a clear row.",
              },
            },
            required: ["amount_parts"],
          },
        },
        amounts_in_thousands: {
          type: "boolean",
          description:
            "Your reading of the list: true when it writes amounts in thousands of naira, so 50 means ₦50,000. The system checks this against salaries on record and may decide differently for a row; the plan it returns shows the amounts it settled on.",
        },
        send_at: SEND_AT,
        repeat: REPEAT,
        repeat_times: REPEAT_TIMES,
        nothing_to_add: NOTHING_TO_ADD,
      },
      required: ["people", "amounts_in_thousands", "nothing_to_add"],
    },
  },
  {
    name: "draft_from_month",
    description:
      "Makes a pay plan that pays each person on the staff list what they were paid in an earlier month, and shows it with a Pay button. Without `month` it uses last month. People paid that month who are not staff are left out.",
    input_schema: {
      type: "object",
      properties: {
        month: MONTH,
        send_at: SEND_AT,
        repeat: REPEAT,
        repeat_times: REPEAT_TIMES,
        nothing_to_add: NOTHING_TO_ADD,
      },
      required: ["nothing_to_add"],
    },
  },
  {
    name: "narrow_plan",
    description:
      "Makes a smaller plan from one that is still waiting to be paid and shows it with a Pay button: only amounts in a range, only the first few people, only some names, or everyone except some names.",
    input_schema: {
      type: "object",
      properties: {
        plan_id: { type: "string" },
        min_amount: { type: "number", description: "In naira." },
        max_amount: { type: "number", description: "In naira." },
        first_n: { type: "integer" },
        only_names: { type: "array", items: { type: "string" } },
        exclude_names: { type: "array", items: { type: "string" } },
        nothing_to_add: NOTHING_TO_ADD,
      },
      required: ["plan_id", "nothing_to_add"],
    },
  },
  {
    name: "show_plan",
    description:
      "Shows a plan to the user again with its Pay button. Without `plan_id` it shows the newest plan. Set `full_bank_details` to include full account numbers and account names.",
    input_schema: {
      type: "object",
      properties: {
        plan_id: { type: "string" },
        full_bank_details: { type: "boolean" },
      },
    },
  },
];

const toKobo = (naira: number) => Math.round(naira * 100);

const describeState = (tx: ITransaction) => {
  if (tx.status === TransactionStatus.SUCCESS) return "paid";
  if (tx.status === TransactionStatus.PENDING) return "on its way";
  if (tx.status === TransactionStatus.REVERSED) return "returned to the balance";
  return tx.fundsLocation === FundsLocation.EMPLOYEE_BALANCE
    ? "failed, money held for the employee"
    : "failed, money never left the balance";
};

const employeeName = (tx: ITransaction) =>
  (tx.employee as unknown as IEmployee | null)?.name ?? "Removed employee";

const summarisePlan = (plan: IPayPlan, totals: ShownPlan) => {
  const payable = payableLines(plan);
  const wasShown = payable.length > 0;
  const warnings = payable
    .map((l) => ({ name: l.name, notes: l.notes.filter(isCaution) }))
    .filter((entry) => entry.notes.length > 0);
  return {
    plan_id: String(plan._id),
    shown_to_user: wasShown,
    ...(plan.sendAt
      ? {
          to_be_sent_on: whenText(plan.sendAt),
          ...(plan.repeat
            ? {
                then_repeats: plan.repeat,
                ...(plan.repeatTimes
                  ? { payments_in_all: plan.repeatTimes }
                  : { goes_on: "until they stop it; the message says so" }),
              }
            : {}),
          not_scheduled_yet:
            "It is scheduled only when they tap the Schedule button under the message, and the system then says so itself.",
        }
      : {}),
    ...(wasShown
      ? {}
      : totals.said
        ? { system_already_told_the_user: totals.said }
        : {
            nothing_was_shown:
              "Nobody could be paid, so the user was shown nothing. Tell them why in one short sentence, or ask for what is missing.",
          }),
    will_pay: payable.length,
    people_receive: naira(totals.salariesKobo),
    bank_charges: naira(totals.chargesKobo),
    leaves_the_balance: naira(totals.totalKobo),
    balance: naira(totals.availableKobo),
    short_by: totals.shortKobo > 0 ? naira(totals.shortKobo) : null,
    ...(totals.overLimitKobo > 0
      ? {
          over_the_daily_limit: totals.split
            ? "It goes over what can be sent in one day. The message says so and offers to split it across days, with one button to accept that and one to cancel. Reply \"-\"."
            : "It goes over what can be sent in one day, so the message has no button to send it and says so. They can send fewer people today, or send the rest on another day.",
          daily_limit: naira(DAILY_LIMIT_KOBO),
          already_counted_that_day: naira(totals.usedOfLimitKobo),
        }
      : {}),
    cannot_pay: plan.lines
      .filter((line) => line.blockedReason)
      .map((line) => ({ name: line.listedName, reason: line.blockedReason })),
    not_on_staff_list: payable.filter((l) => l.isNewPerson).map((l) => l.name),
    amounts: plan.lines.map((l) => `${l.name}: ${naira(l.amountKobo)}`),
    // Raised with the user by the system itself, in the message under the card.
    ...(wasShown && totals.said
      ? { warnings_the_system_already_raised: warnings }
      : { warnings }),
  };
};

const getOverview = async () => {
  const mode = bachsClient.mode;
  const [balance, stats, unfinished, months, sentTodayKobo] = await Promise.all([
    freshBalance(),
    employeeService.getEmployeeStats(),
    transactionsService.getUnfinishedPayments(mode),
    transactionsService.getMonthlySummary(),
    payPlanService.sentOn(new Date()),
  ]);
  const thisMonth = months.find((m) => m.month === monthOf(new Date()));

  return {
    balance_available: naira(balance.availableKobo),
    balance_still_arriving: naira(balance.pendingKobo),
    daily_limit: naira(DAILY_LIMIT_KOBO),
    sent_today_with_charges: naira(sentTodayKobo),
    can_still_send_today: naira(Math.max(0, DAILY_LIMIT_KOBO - sentTodayKobo)),
    employees: stats.totalEmployees,
    salaries_on_record_per_month: naira(toKobo(stats.totalMonthlySalaries)),
    this_month: thisMonth
      ? {
          paid: naira(thisMonth.paidKobo),
          people_paid: thisMonth.paidCount,
          on_their_way: thisMonth.pendingCount,
          failed: thisMonth.failedCount,
        }
      : "Nobody has been paid this month",
    unfinished_payments: unfinished.map((tx) => ({
      name: employeeName(tx),
      amount: naira(tx.amountInKobo),
      state: describeState(tx),
    })),
    test_mode: mode === "sandbox",
  };
};

const staffMatching = async (args: Args) => {
  const [employees, paidThisMonth] = await Promise.all([
    Employee.find({ isDeleted: { $ne: true }, isPayee: { $ne: true } })
      .sort({ name: 1 })
      .lean<IEmployee[]>(),
    args.not_paid_this_month
      ? Transaction.distinct("employee", {
          createdAt: monthRange(monthOf(new Date())),
          status: { $in: [TransactionStatus.SUCCESS, TransactionStatus.PENDING] },
        })
      : [],
  ]);
  const paidIds = new Set(paidThisMonth.map(String));
  const wanted = args.search ? nameTokens(String(args.search)) : [];
  return employees.filter((employee) => {
    if (paidIds.has(String(employee._id))) return false;
    const tokens = nameTokens(`${employee.name} ${employee.position}`);
    if (!wanted.every((word) => tokens.some((token) => token.startsWith(word)))) {
      return false;
    }
    if (args.min_salary !== undefined && employee.salary < Number(args.min_salary)) return false;
    if (args.max_salary !== undefined && employee.salary > Number(args.max_salary)) return false;
    if (args.without_bank_details && employee.bank) return false;
    return true;
  });
};

const listEmployees = async (args: Args) => {
  const matches = await staffMatching(args);

  return {
    count: matches.length,
    total_of_their_salaries: naira(
      toKobo(matches.reduce((sum, employee) => sum + employee.salary, 0))
    ),
    employees: matches.slice(0, 200).map((employee) => ({
      name: employee.name,
      position: employee.position,
      salary: naira(toKobo(employee.salary)),
      bank: employee.bank
        ? `${employee.bank.bank_name} ••${employee.bank.account_number.slice(-4)}`
        : "No bank details",
      last_paid: employee.last_paid_on
        ? employee.last_paid_on.toISOString().slice(0, 10)
        : "Never",
    })),
  };
};

const personNamed = async (name: string) => {
  const everyone = await Employee.find().lean<IEmployee[]>();
  const match = matchEmployee(name, undefined, everyone);
  if (match.kind === "none") throw new BadRequestError("Nobody by that name was found");
  if (match.kind === "unclear") {
    const names = match.candidates.map((e) => e.name).join(", ");
    throw new BadRequestError(`More than one person matches: ${names}`);
  }
  return match.employee;
};

const monthFilter = (month: unknown) => {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(month))) {
    throw new BadRequestError("Month must look like 2026-11");
  }
  return monthRange(String(month));
};

const getPayments = async ({ month, employee_name }: Args) => {
  const filter: Record<string, unknown> = {};
  if (month) filter.createdAt = monthFilter(month);
  if (employee_name) filter.employee = (await personNamed(String(employee_name)))._id;
  if (!month && !employee_name) {
    throw new BadRequestError("Give a month, a name, or both");
  }

  const transactions = await Transaction.find(filter)
    .sort({ _id: -1 })
    .limit(300)
    .populate("employee")
    .lean<(ITransaction & { createdAt: Date })[]>();
  const paid = transactions.filter((tx) => tx.status === TransactionStatus.SUCCESS);

  return {
    total_paid: naira(paid.reduce((sum, tx) => sum + tx.amountInKobo, 0)),
    payments_that_succeeded: paid.length,
    payments: transactions.map((tx) => ({
      name: employeeName(tx),
      amount: naira(tx.amountInKobo),
      date: tx.createdAt.toISOString().slice(0, 10),
      result: describeState(tx),
    })),
  };
};

const LAGOS_UTC_OFFSET_HOURS = 1;
const MAX_REPORT_ROWS = 2000;

const dayStart = (day: unknown, daysLater = 0) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day))) {
    throw new BadRequestError("A date must look like 2026-11-30");
  }
  const [year, month, date] = String(day).split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, date + daysLater, -LAGOS_UTC_OFFSET_HOURS));
};

const dayOf = (date: Date) =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone: PAYROLL_TIMEZONE,
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(date);

const monthName = (month: string) =>
  new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${month}-15T00:00:00Z`)
  );

const reportResult = (tx: ITransaction) => {
  if (tx.status === TransactionStatus.SUCCESS) return "Paid";
  if (tx.status === TransactionStatus.PENDING) return "On its way";
  if (tx.status === TransactionStatus.REVERSED) return "Returned to the balance";
  return tx.fundsLocation === FundsLocation.EMPLOYEE_BALANCE
    ? "Failed, waiting for Try again or Cancel"
    : "Failed, nothing left the balance";
};

type ReportFile = { name: string; caption: string; report: Report };

const startOfSentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

const paymentsReport = async (args: Args): Promise<ReportFile> => {
  const filter: Record<string, unknown> = {};
  const person = args.employee_name ? await personNamed(String(args.employee_name)) : null;
  if (person) filter.employee = person._id;

  let period: string;
  let slug: string;
  if (args.from || args.to) {
    const from = args.from ?? args.to;
    const to = args.to ?? args.from;
    filter.createdAt = { $gte: dayStart(from), $lt: dayStart(to, 1) };
    period =
      from === to ? dayOf(dayStart(from)) : `${dayOf(dayStart(from))} to ${dayOf(dayStart(to))}`;
    slug = from === to ? String(from) : `${from}-to-${to}`;
  } else if (args.month || !person) {
    const month = String(args.month ?? monthOf(new Date()));
    filter.createdAt = monthFilter(month);
    period = monthName(month);
    slug = month;
  } else {
    period = "all so far";
    slug = "all";
  }

  const transactions = await Transaction.find(filter)
    .sort({ _id: 1 })
    .limit(MAX_REPORT_ROWS)
    .populate("employee")
    .lean<(ITransaction & { createdAt: Date })[]>();
  const withStatus = (status: TransactionStatus) =>
    transactions.filter((tx) => tx.status === status);
  const paid = withStatus(TransactionStatus.SUCCESS);
  const paidKobo = paid.reduce((sum, tx) => sum + tx.amountInKobo, 0);
  const heading = person ? `Payments to ${person.name}, ${period}` : `Payments, ${period}`;

  return {
    name: `payments-${slug}.pdf`,
    caption: `${heading}: ${paid.length} paid, ${naira(paidKobo)} in all.`,
    report: {
      title: person ? `Payments to ${person.name}` : "Payments",
      subtitle: startOfSentence(period),
      summary: [
        ["Paid", `${naira(paidKobo)} in ${paid.length} ${paid.length === 1 ? "payment" : "payments"}`],
        ["On their way", String(withStatus(TransactionStatus.PENDING).length)],
        ["Failed", String(withStatus(TransactionStatus.FAILED).length)],
        ["Returned", String(withStatus(TransactionStatus.REVERSED).length)],
      ],
      columns: [
        { title: "Date", share: 16 },
        { title: "Name", share: 34 },
        { title: "Amount", share: 18, align: "right" },
        { title: "Result", share: 32 },
      ],
      rows: transactions.map((tx) => [
        dayOf(tx.createdAt),
        employeeName(tx),
        naira(tx.amountInKobo),
        reportResult(tx),
      ]),
    },
  };
};

const staffReport = async (): Promise<ReportFile> => {
  const staff = await staffMatching({});
  const totalKobo = toKobo(staff.reduce((sum, employee) => sum + employee.salary, 0));
  return {
    name: "staff-list.pdf",
    caption: `Your staff list: ${people(staff.length)}, ${naira(totalKobo)} a month in salaries.`,
    report: {
      title: "Staff list",
      subtitle: people(staff.length),
      summary: [
        ["Staff", String(staff.length)],
        ["Salaries a month", naira(totalKobo)],
      ],
      columns: [
        { title: "Name", share: 28 },
        { title: "Position", share: 20 },
        { title: "Salary", share: 14, align: "right" },
        { title: "Bank", share: 24 },
        { title: "Last paid", share: 14 },
      ],
      rows: staff.map((employee) => [
        employee.name,
        employee.position,
        naira(toKobo(employee.salary)),
        employee.bank
          ? `${employee.bank.bank_name} ••${employee.bank.account_number.slice(-4)}`
          : "No bank details",
        employee.last_paid_on ? dayOf(employee.last_paid_on) : "Never",
      ]),
    },
  };
};

const moveScheduled = async (args: Args, context: ChatContext, actions: ChatActions) => {
  const to = payPlanService.sendTime(args.send_at);
  if (!to) throw new BadRequestError("Give the new day and time");
  const plan = await payPlanService.findForChat(
    String(args.plan_id),
    context.isOwner ? null : context.chatId
  );
  if (plan.status !== "scheduled") throw new BadRequestError("That one is not scheduled");
  await actions.askToMove(plan, to);
  return {
    shown_to_user: true,
    asked: "The user was asked, with a button, whether to move it. Nothing has moved yet.",
  };
};

const showScheduled = async (args: Args, context: ChatContext, actions: ChatActions) => {
  const all = await payPlanService.scheduledPlans();
  // An owner is shown, and may stop, what anyone has scheduled.
  const here = all.filter((plan) => context.isOwner || plan.chatId === context.chatId);
  const others = all.filter((plan) => !here.includes(plan));
  const wasShown = args.show_to_user !== false;
  if (wasShown) await actions.showScheduled(here);

  const describe = (plan: IPayPlan) => {
    const payable = payableLines(plan);
    return {
      plan_id: String(plan._id),
      to_be_sent_on: plan.sendAt ? whenText(plan.sendAt) : "",
      ...(plan.repeat ? { repeats: plan.repeat } : {}),
      ...(plan.repeat && plan.repeatTimes
        ? { still_to_go: plan.repeatTimes - (plan.occurrence ?? 0) }
        : {}),
      ...(plan.chatId === context.chatId ? {} : { scheduled_from_another_chat: true }),
      people: payable.length,
      amount: naira(payable.reduce((sum, line) => sum + line.amountKobo, 0)),
      names: payable.slice(0, 20).map((line) => line.name),
    };
  };
  return {
    [wasShown ? "shown_to_user_with_cancel_buttons" : "scheduled_from_this_chat"]:
      here.map(describe),
    scheduled_by_others_from_their_own_chat: others.map(describe),
    ...(all.length === 0 ? { nothing_is_scheduled: true } : {}),
  };
};

const sendReport = async (args: Args, actions: ChatActions) => {
  const { name, caption, report } =
    args.kind === "staff" ? await staffReport() : await paymentsReport(args);
  await actions.sendFile({ name, data: await renderReportPdf(report) }, caption);
  return { sent_to_user: true, said_under_the_file: caption, rows: report.rows.length };
};

const proposeStaffChanges = async (
  args: Args,
  context: ChatContext,
  actions: ChatActions
) => {
  const requests: StaffChangeRequest[] = (args.changes ?? []).map((change: Args) => ({
    action: change.action,
    name: String(change.name ?? ""),
    newName: change.new_name ? String(change.new_name) : undefined,
    salary: change.salary === undefined ? undefined : Number(change.salary),
    position: change.position ? String(change.position) : undefined,
    email: change.email ? String(change.email) : undefined,
    bankName: change.bank_name ? String(change.bank_name) : undefined,
    accountNumber: change.account_number
      ? String(change.account_number).replace(/\D/g, "")
      : undefined,
  }));

  const { change, replacedCards } = await staffChangeService.draft(context, requests);
  const wasShown = await actions.showStaffChange(change, replacedCards);

  return {
    shown_to_user: wasShown,
    ...(wasShown
      ? {}
      : {
          nothing_was_shown:
            "None of this can be done, so the user was shown nothing. Tell them why in one short sentence, or ask for what is missing.",
        }),
    waiting_for_confirm: readyItems(change).map((item) => `${item.action} ${item.name}`),
    cannot_do: change.items
      .filter((item) => item.blockedReason)
      .map((item) => ({ name: item.name, reason: item.blockedReason })),
    notes: change.items
      .filter((item) => item.notes.length > 0)
      .map((item) => ({ name: item.name, notes: item.notes })),
  };
};

const draftPayRun = async (args: Args, context: ChatContext, actions: ChatActions) => {
  const people: ListedPerson[] = (args.people ?? []).map((person: Args) => {
    const parts: number[] = Array.isArray(person.amount_parts)
      ? person.amount_parts.map(Number)
      : [];
    return {
      name: String(person.name ?? "").trim(),
      amountKobo: 0,
      written: parts.reduce((total, part) => total + part, 0),
      bankName: person.bank_name ? String(person.bank_name) : undefined,
      accountNumber: person.account_number
        ? String(person.account_number).replace(/\D/g, "")
        : undefined,
      email: person.email ? String(person.email) : undefined,
      doubt: person.hard_to_read ? String(person.hard_to_read) : undefined,
    };
  });

  const { plan, replacedCards } = await payPlanService.draftFromList(
    context,
    people,
    Boolean(args.amounts_in_thousands),
    payPlanService.sendWhen(args.send_at, args.repeat, args.repeat_times)
  );
  const totals = await actions.showPlan(plan, { replacedCards });

  const multiplier = args.amounts_in_thousands ? 1000 : 1;
  // A row left out as a repeat shifts the rest, and then rows cannot be compared by place.
  const wasCorrected =
    plan.lines.length === people.length &&
    plan.lines.some(
      (line, index) =>
        line.amountKobo !== toKobo((people[index]?.written ?? 0) * multiplier)
    );
  return {
    ...summarisePlan(plan, totals),
    ...(wasCorrected
      ? {
          amounts_corrected:
            "Your reading of naira versus thousands was not used for every row. The amounts listed here are the right ones.",
        }
      : {}),
  };
};

const draftFromMonth = async (args: Args, context: ChatContext, actions: ChatActions) => {
  const { plan, replacedCards, leftOut } = await payPlanService.draftFromMonth(
    context,
    args.month ? String(args.month) : undefined,
    payPlanService.sendWhen(args.send_at, args.repeat, args.repeat_times)
  );
  const totals = await actions.showPlan(plan, { replacedCards });
  return {
    ...summarisePlan(plan, totals),
    copied_from: plan.source,
    left_out_because_removed_from_employees: leftOut,
  };
};

const narrowPlan = async (args: Args, context: ChatContext, actions: ChatActions) => {
  const { plan, replacedCards } = await payPlanService.narrow(
    context,
    String(args.plan_id),
    {
      minAmountKobo: args.min_amount ? toKobo(Number(args.min_amount)) : undefined,
      maxAmountKobo: args.max_amount ? toKobo(Number(args.max_amount)) : undefined,
      firstN: args.first_n ? Number(args.first_n) : undefined,
      onlyNames: args.only_names,
      excludeNames: args.exclude_names,
    }
  );
  const totals = await actions.showPlan(plan, { replacedCards });
  return summarisePlan(plan, totals);
};

const showPlan = async (args: Args, context: ChatContext, actions: ChatActions) => {
  const plan = args.plan_id
    ? await payPlanService.findForChat(String(args.plan_id), context.chatId)
    : await payPlanService.latestDraft(context.chatId);
  if (!plan) throw new BadRequestError("Nothing is waiting to be paid");

  const totals = await actions.showPlan(plan, {
    showFullBank: Boolean(args.full_bank_details),
  });
  return { ...summarisePlan(plan, totals), status: plan.status };
};

const isEmpty = (value: unknown) => !Array.isArray(value) || value.length === 0;

/**
 * True when a card went out and nothing in the result needs words from the model. Who cannot
 * be paid and why is on the card, and so is a shortfall; a warning is raised by the system
 * itself under the card.
 */
export const cardSaysItAll = (
  name: string,
  args: Args,
  result: Record<string, unknown>
) => {
  // Each scheduled payment was shown with its own button, which answers the question.
  if (name === "move_scheduled") return result.shown_to_user === true;
  if (name === "show_scheduled") {
    return (
      !isEmpty(result.shown_to_user_with_cancel_buttons) &&
      isEmpty(result.scheduled_by_others_from_their_own_chat)
    );
  }
  if (args.nothing_to_add !== true || result.shown_to_user !== true) return false;
  if (name === "propose_staff_changes") {
    return isEmpty(result.cannot_do) && isEmpty(result.notes);
  }
  if (!["draft_pay_run", "draft_from_month", "narrow_plan"].includes(name)) return false;
  return isEmpty(result.warnings) && !result.left_out_because_removed_from_employees;
};

export const runTool = async (
  name: string,
  args: Args,
  context: ChatContext,
  actions: ChatActions
): Promise<Record<string, unknown>> => {
  switch (name) {
    case "get_overview":
      return getOverview();
    case "list_employees":
      return listEmployees(args);
    case "get_payments":
      return getPayments(args);
    case "show_scheduled":
      return showScheduled(args, context, actions);
    case "move_scheduled":
      return moveScheduled(args, context, actions);
    case "send_report":
      return sendReport(args, actions);
    case "propose_staff_changes":
      return proposeStaffChanges(args, context, actions);
    case "check_account": {
      const bank = await payPlanService.confirmAccount(
        String(args.bank_name ?? ""),
        String(args.account_number ?? "").replace(/\D/g, "")
      );
      return {
        bank: bank.bank_name,
        account_number: bank.account_number,
        name_on_account: bank.account_name,
      };
    }
    case "draft_pay_run":
      return draftPayRun(args, context, actions);
    case "draft_from_month":
      return draftFromMonth(args, context, actions);
    case "narrow_plan":
      return narrowPlan(args, context, actions);
    case "show_plan":
      return showPlan(args, context, actions);
    default:
      throw new BadRequestError(`Unknown tool ${name}`);
  }
};
