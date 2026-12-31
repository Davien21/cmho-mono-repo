import Anthropic from "@anthropic-ai/sdk";
import bachsClient from "../../lib/bachs";
import { BadRequestError } from "../../config/errors";
import Employee from "../employees/employees.model";
import employeeService from "../employees/employees.service";
import { IEmployee } from "../employees/employees.types";
import { Transaction } from "../transactions/transactions.model";
import transactionsService, {
  monthRange,
} from "../transactions/transactions.service";
import {
  FundsLocation,
  ITransaction,
  TransactionStatus,
} from "../transactions/transactions.types";
import payrollService from "../transfers/payroll.service";
import { nameTokens } from "./matching";
import { IPayPlan, payableLines } from "./pay-plan.model";
import payPlanService, {
  ChatContext,
  ListedPerson,
  monthOf,
  PlanTotals,
} from "./pay-plan.service";
import { naira } from "./format";

export interface ChatActions {
  /** Puts the plan and its Pay button in front of the user. */
  showPlan(
    plan: IPayPlan,
    options?: { replacedCards?: number[]; showFullBank?: boolean }
  ): Promise<PlanTotals>;
}

type Args = Record<string, any>;

const MONTH = {
  type: "string",
  description: "A month as YYYY-MM, e.g. 2026-11.",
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
      "Employees on record with salary, bank and when they were last paid. Give `search` to look for a name.",
    input_schema: {
      type: "object",
      properties: { search: { type: "string" } },
    },
  },
  {
    name: "get_payments",
    description: "Every salary payment made in one month, with its result.",
    input_schema: {
      type: "object",
      properties: { month: MONTH },
      required: ["month"],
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
      },
      required: ["people", "amounts_in_thousands"],
    },
  },
  {
    name: "draft_from_month",
    description:
      "Makes a pay plan that pays everyone exactly what they were paid in an earlier month, and shows it with a Pay button. Without `month` it uses last month.",
    input_schema: { type: "object", properties: { month: MONTH } },
  },
  {
    name: "narrow_plan",
    description:
      "Makes a smaller plan from an existing one and shows it with a Pay button: only amounts in a range, only the first few people, only some names, or everyone except some names.",
    input_schema: {
      type: "object",
      properties: {
        plan_id: { type: "string" },
        min_amount: { type: "number", description: "In naira." },
        max_amount: { type: "number", description: "In naira." },
        first_n: { type: "integer" },
        only_names: { type: "array", items: { type: "string" } },
        exclude_names: { type: "array", items: { type: "string" } },
      },
      required: ["plan_id"],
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

const summarisePlan = (plan: IPayPlan, totals: PlanTotals) => {
  const payable = payableLines(plan);
  return {
    plan_id: String(plan._id),
    shown_to_user: true,
    will_pay: payable.length,
    total_with_charges: naira(totals.totalKobo),
    balance: naira(totals.availableKobo),
    short_by: totals.shortKobo > 0 ? naira(totals.shortKobo) : null,
    cannot_pay: plan.lines
      .filter((line) => line.blockedReason)
      .map((line) => ({ name: line.listedName, reason: line.blockedReason })),
    new_people_to_add: payable.filter((l) => l.isNewPerson).map((l) => l.name),
    salary_on_record_changes: payable
      .filter(
        (l) => l.salaryOnRecordKobo !== null && l.salaryOnRecordKobo !== l.amountKobo
      )
      .map((l) => l.name),
    bank_on_record_changes: payable.filter((l) => l.bankChanged).map((l) => l.name),
    amounts: plan.lines.map((l) => `${l.name}: ${naira(l.amountKobo)}`),
    notes: payable
      .filter((l) => l.notes.length > 0)
      .map((l) => ({ name: l.name, notes: l.notes })),
  };
};

const getOverview = async () => {
  const mode = bachsClient.mode;
  const [balance, stats, unfinished, months] = await Promise.all([
    payrollService.getPayrollBalance(),
    employeeService.getEmployeeStats(),
    transactionsService.getUnfinishedPayments(mode),
    transactionsService.getMonthlySummary(),
  ]);
  const thisMonth = months.find((m) => m.month === monthOf(new Date()));

  return {
    balance_available: naira(balance.availableKobo),
    balance_still_arriving: naira(balance.pendingKobo),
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

const listEmployees = async ({ search }: Args) => {
  const employees = await Employee.find({ isDeleted: { $ne: true } })
    .sort({ name: 1 })
    .lean<IEmployee[]>();
  const wanted = search ? nameTokens(String(search)) : [];
  const matches = employees.filter((employee) => {
    const tokens = nameTokens(employee.name);
    return wanted.every((word) => tokens.some((token) => token.startsWith(word)));
  });

  return {
    count: matches.length,
    employees: matches.slice(0, 100).map((employee) => ({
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

const getPayments = async ({ month }: Args) => {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(month))) {
    throw new BadRequestError("Month must look like 2026-11");
  }
  const transactions = await Transaction.find({ createdAt: monthRange(month) })
    .sort({ _id: 1 })
    .populate("employee")
    .lean<ITransaction[]>();
  const paid = transactions.filter((tx) => tx.status === TransactionStatus.SUCCESS);

  return {
    month,
    total_paid: naira(paid.reduce((sum, tx) => sum + tx.amountInKobo, 0)),
    payments: transactions.map((tx) => ({
      name: employeeName(tx),
      amount: naira(tx.amountInKobo),
      result: describeState(tx),
    })),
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
    Boolean(args.amounts_in_thousands)
  );
  const totals = await actions.showPlan(plan, { replacedCards });

  const multiplier = args.amounts_in_thousands ? 1000 : 1;
  const wasCorrected = plan.lines.some(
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
    args.month ? String(args.month) : undefined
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
  if (!plan) throw new BadRequestError("There is no plan waiting to be paid");

  const totals = await actions.showPlan(plan, {
    showFullBank: Boolean(args.full_bank_details),
  });
  return { ...summarisePlan(plan, totals), status: plan.status };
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
