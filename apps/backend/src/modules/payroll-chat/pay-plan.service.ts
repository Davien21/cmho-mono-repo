import mongoose from "mongoose";
import bachsClient from "../../lib/bachs";
import { ETransferType } from "../../lib/interfaces";
import { BadRequestError } from "../../config/errors";
import logger from "../../config/logger";
import { koboToNaira, nairaToKobo } from "../../utils/money";
import banksService from "../banks/banks.service";
import employeePayoutAccountService from "../employees/employee-payout-account.service";
import Employee from "../employees/employees.model";
import { IEmployee, IEmployeeBank } from "../employees/employees.types";
import { Transaction } from "../transactions/transactions.model";
import transactionsService, {
  monthRange,
  PAYROLL_TIMEZONE,
} from "../transactions/transactions.service";
import { TransactionStatus } from "../transactions/transactions.types";
import payrollService, {
  MAX_SALARY_KOBO,
  MIN_SALARY_KOBO,
  PAYOUT_FEE_KOBO,
} from "../transfers/payroll.service";
import { Transfer } from "../transfers/transfers.model";
import { resolveWrittenAmounts } from "./amount-units";
import { freshBalance } from "./balance";
import { dayText, naira, people, whenText } from "./format";
import { matchBank, matchEmployee, isSameName, namesOverlap, nameTokens } from "./matching";
import {
  ALSO_SCHEDULED,
  ONE_NAME_ONLY,
  HARD_TO_READ,
  HELD_UNDER,
  LISTED_TWICE,
  NOT_ON_RECORD,
  oneOf,
  PAID_TODAY,
  STILL_WAITING,
} from "./notes";
import {
  differsFromSalary,
  IPayPlan,
  IPayPlanLine,
  PayPlan,
  PayPlanStatus,
  payableLines,
  Repeat,
} from "./pay-plan.model";

const { Types } = mongoose;

const PLAN_LIFETIME_MS = 60 * 60 * 1000;
const SOONEST_SEND_MS = 2 * 60 * 1000;
const LATEST_SEND_MS = 90 * 24 * 60 * 60 * 1000;
// A scheduled payment the server could not send within this of its time is not sent late.
const TOO_LATE_MS = 6 * 60 * 60 * 1000;
const REMIND_BEFORE_MS = 60 * 60 * 1000;
// No reminder for a payment scheduled so close to its time that the tap was the reminder.
const NO_REMINDER_WITHIN_MS = 75 * 60 * 1000;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const MONGO_DUPLICATE_KEY = 11000;

export interface SendWhen {
  sendAt: Date | null;
  repeat: Repeat | null;
  /** How many payments a repeat makes in all. Null: until it is stopped. */
  times: number | null;
}

const NOW: SendWhen = { sendAt: null, repeat: null, times: null };
const MOST_REPEATS = 520;
const BANK_CHANGED_SINCE_APPROVED = "Bank details changed since this was approved";

/** Null means any chat: an owner may act on a payment someone else scheduled. */
type InChat = number | null;
const inChat = (chatId: InChat) => (chatId === null ? {} : { chatId });

const sameAccountOrPerson = (a: IPayPlanLine, b: IPayPlanLine) =>
  a.employee && b.employee
    ? String(a.employee) === String(b.employee)
    : Boolean(a.bank && b.bank && isSameAccount(a.bank, b.bank));

// A newer request never replaces a scheduled one, so both would go out: said under the person.
// A payment to send now is only held up to one of the same amount; anything else scheduled for
// that person (a standing salary, say) is not what is being paid early.
const alsoScheduledNotes = (
  line: IPayPlanLine,
  scheduled: IPayPlan[],
  { exceptPlanId, sameAmountOnly }: { exceptPlanId?: unknown; sameAmountOnly: boolean }
) =>
  scheduled.flatMap((other) => {
    if (!other.sendAt || String(other._id) === String(exceptPlanId)) return [];
    const theirs = payableLines(other).find((one) => sameAccountOrPerson(line, one));
    if (!theirs || (sameAmountOnly && theirs.amountKobo !== line.amountKobo)) return [];
    const when = other.repeat
      ? `${other.repeat === "weekly" ? "every week" : "every month"}, next on ${whenText(other.sendAt)}`
      : `on ${whenText(other.sendAt)}`;
    return [`${ALSO_SCHEDULED}${naira(theirs.amountKobo)} ${when}`];
  });

export interface PaidSince {
  name: string;
  amountKobo: number;
  paidAt: Date;
}

// Lagos keeps one offset all year, so its wall clock is UTC moved by that offset.
const lagosClock = (date: Date) => new Date(date.getTime() + LAGOS_UTC_OFFSET_HOURS * HOUR_MS);

const dayOfMonth = (date: Date) => lagosClock(date).getUTCDate();

/** The same time of day one week or one month on. A 31st falls on the last day of a shorter month. */
const oneOn = (from: Date, repeat: Repeat, repeatDay: number | null) => {
  if (repeat === "weekly") return new Date(from.getTime() + WEEK_MS);
  const clock = lagosClock(from);
  const year = clock.getUTCFullYear();
  const month = clock.getUTCMonth() + 1;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const day = Math.min(repeatDay ?? clock.getUTCDate(), lastDay);
  return new Date(
    Date.UTC(year, month, day, clock.getUTCHours() - LAGOS_UTC_OFFSET_HOURS, clock.getUTCMinutes())
  );
};
const NOT_FOUND = "I can't find that one any more, so nothing was sent.";
const STALE_START_MS = 2 * 60 * 1000;
const PAYEE_POSITION = "Payee";
const SET_UP_AT_ONCE = 4;
const SET_UP_WAIT_MS = 15_000;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const reservationKey = (line: IPayPlanLine) =>
  `${line.bank?.bank_code}:${line.bank?.account_number}:${nameTokens(line.name).join(" ")}`;
const STAFF_POSITION = "Staff";

export interface ChatContext {
  chatId: number;
  userId: number;
  /** Named in TELEGRAM_ALLOWED_USER_IDS: may see and stop what others have scheduled. */
  isOwner?: boolean;
}

export interface ListedPerson {
  name: string;
  /** Leave at 0 and give `written` for an amount read off a list. */
  amountKobo: number;
  /** The amount as the list writes it, before deciding naira or thousands of naira. */
  written?: number;
  bankName?: string;
  accountNumber?: string;
  email?: string;
  /** What the reader of the list was not sure about on this row. */
  doubt?: string;
  /** Something about this row the user should see before paying. */
  caution?: string;
  employeeId?: string;
}

export interface PlanFilter {
  minAmountKobo?: number;
  maxAmountKobo?: number;
  firstN?: number;
  onlyNames?: string[];
  excludeNames?: string[];
}

export interface PlanTotals {
  payCount: number;
  blockedCount: number;
  salariesKobo: number;
  chargesKobo: number;
  totalKobo: number;
  availableKobo: number;
  shortKobo: number;
  /** What has gone out, or is set to go out, on the day this plan would be sent. */
  usedOfLimitKobo: number;
  overLimitKobo: number;
  /** How a waiting plan that is over the limit could be spread over days, when it can be. */
  split: SplitPart[] | null;
}

/** One day's share of a plan too big for one day. `sendAt` is null for the part to pay now. */
export interface SplitPart {
  sendAt: Date | null;
  lines: IPayPlanLine[];
}

const MAX_SPLIT_DAYS = 14;
const WAS_SPLIT = "Split across days";
const SPLIT_HOUR = 9;

// The most that can leave the account in one day. Bank charges are counted in, so the chat
// stops a little early rather than a little late.
export const DAILY_LIMIT_KOBO = 5_000_000_00;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The Lagos day that holds a moment. */
const dayOf = (moment: Date) => {
  const clock = new Date(moment.getTime() + LAGOS_UTC_OFFSET_HOURS * 60 * 60 * 1000);
  const start = new Date(
    Date.UTC(
      clock.getUTCFullYear(),
      clock.getUTCMonth(),
      clock.getUTCDate(),
      -LAGOS_UTC_OFFSET_HOURS
    )
  );
  return { $gte: start, $lt: new Date(start.getTime() + DAY_MS) };
};

const withCharges = (lines: IPayPlanLine[]) =>
  lines.reduce((sum, line) => sum + line.amountKobo + PAYOUT_FEE_KOBO, 0);

export const monthOf = (date: Date) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: PAYROLL_TIMEZONE,
    year: "numeric",
    month: "2-digit",
  }).format(date);

export const previousMonth = (month: string) => {
  const [year, monthNumber] = month.split("-").map(Number);
  const previous = new Date(Date.UTC(year, monthNumber - 2, 15));
  return `${previous.getUTCFullYear()}-${String(previous.getUTCMonth() + 1).padStart(2, "0")}`;
};

// Bachs needs an email to open a staff account, and a pasted list rarely has one.
const placeholderEmail = (employeeId: unknown) =>
  `payroll+${employeeId}@cmho.xyz`;

const LAGOS_UTC_OFFSET_HOURS = 1;

const todayRange = () => {
  const [year, month, day] = new Intl.DateTimeFormat("en-CA", {
    timeZone: PAYROLL_TIMEZONE,
  })
    .format(new Date())
    .split("-")
    .map(Number);
  return { $gte: new Date(Date.UTC(year, month - 1, day, -LAGOS_UTC_OFFSET_HOURS)) };
};

interface Paid {
  kobo: number;
  amounts: number[];
}

const paidByEmployee = async (
  when: string | { $gte: Date },
  statuses: TransactionStatus[]
) => {
  const createdAt = typeof when === "string" ? monthRange(when) : when;
  const rows = await Transaction.aggregate<Paid & { _id: unknown }>([
    { $match: { createdAt, status: { $in: statuses } } },
    {
      $group: {
        _id: "$employee",
        kobo: { $sum: "$amountInKobo" },
        amounts: { $push: "$amountInKobo" },
      },
    },
  ]);
  return new Map<string, Paid>(
    rows.map((row) => [String(row._id), { kobo: row.kobo, amounts: row.amounts }])
  );
};

const SENT_OR_ON_ITS_WAY = [TransactionStatus.SUCCESS, TransactionStatus.PENDING];

const isSameAccount = (a: IEmployeeBank, b: IEmployeeBank) =>
  a.bank_code === b.bank_code && a.account_number === b.account_number;

class PayPlanService {
  // Plans this server is starting right now. A restart empties it, which is when a plan left
  // in "starting" really has stalled.
  private starting = new Set<string>();
  private settingUp = new Map<string, Promise<void>>();

  /** What has gone out or is on its way on the Lagos day of `moment`, charges included. */
  async sentOn(moment: Date) {
    const [sent] = await Transaction.aggregate<{ kobo: number; count: number }>([
      {
        $match: {
          createdAt: dayOf(moment),
          status: { $in: SENT_OR_ON_ITS_WAY },
          "providerMeta.mode": bachsClient.mode,
        },
      },
      { $group: { _id: null, kobo: { $sum: "$amountInKobo" }, count: { $sum: 1 } } },
    ]);
    return sent ? sent.kobo + sent.count * PAYOUT_FEE_KOBO : 0;
  }

  /** What other scheduled plans are set to send on the Lagos day of `moment`. */
  private async scheduledOn(moment: Date, exceptPlanId?: unknown) {
    const others = await PayPlan.find({
      status: PayPlanStatus.SCHEDULED,
      sendAt: dayOf(moment),
      ...(exceptPlanId ? { _id: { $ne: exceptPlanId } } : {}),
    })
      .select("lines")
      .lean<IPayPlan[]>();
    return others.reduce((sum, other) => sum + withCharges(payableLines(other)), 0);
  }

  /**
   * Spreads a plan that is over the daily limit across days, in list order: as many as fit
   * on its own day, the next ones on the day after, and so on. A plan to pay now continues
   * at nine the next morning; one for later keeps its time of day. Null when it cannot help:
   * a repeating plan, or one person whose amount is more than a whole day allows.
   */
  async suggestSplit(
    plan: Pick<IPayPlan, "lines"> & Partial<Pick<IPayPlan, "_id" | "sendAt" | "repeat">>
  ): Promise<SplitPart[] | null> {
    if (plan.repeat) return null;
    const first = plan.sendAt ?? null;
    const today = dayOf(new Date()).$gte.getTime();
    const momentOf = (day: number) =>
      first
        ? new Date(first.getTime() + day * DAY_MS)
        : new Date(today + day * DAY_MS + SPLIT_HOUR * HOUR_MS);
    const roomOn = async (day: number) => {
      if (day === 0 && !first) return DAILY_LIMIT_KOBO - (await this.sentOn(new Date()));
      const moment = momentOf(day);
      return (
        DAILY_LIMIT_KOBO - (await this.sentOn(moment)) - (await this.scheduledOn(moment, plan._id))
      );
    };

    const parts: SplitPart[] = [];
    let day = 0;
    let room = await roomOn(0);
    let share: IPayPlanLine[] = [];
    const close = () => {
      if (share.length > 0) {
        parts.push({ sendAt: day === 0 && !first ? null : momentOf(day), lines: share });
      }
      share = [];
    };
    for (const line of payableLines(plan)) {
      const cost = line.amountKobo + PAYOUT_FEE_KOBO;
      if (cost > DAILY_LIMIT_KOBO) return null;
      while (cost > room) {
        close();
        day += 1;
        if (day > MAX_SPLIT_DAYS) return null;
        room = await roomOn(day);
      }
      share.push(line);
      room -= cost;
    }
    close();

    const isAsAsked =
      parts.length === 1 && (parts[0].sendAt?.getTime() ?? null) === (first?.getTime() ?? null);
    return parts.length === 0 || isAsAsked ? null : parts;
  }

  /**
   * Carries out the split shown on a waiting plan. The tap that asks for it is the approval
   * for every part: the plan is closed, each later part is stored as scheduled, and the part
   * for now comes back as a waiting plan for the caller to start at once.
   */
  async split(planId: string, chatId: number, userId: number) {
    const waiting = { _id: planId, chatId, status: PayPlanStatus.DRAFT };
    const plan = Types.ObjectId.isValid(planId)
      ? await PayPlan.findOneAndUpdate(
          { ...waiting, expiresAt: { $gt: new Date() } },
          { $set: { status: PayPlanStatus.STARTING } },
          { new: true }
        ).lean<IPayPlan>()
      : null;
    if (!plan) {
      throw new BadRequestError(await this.whyNotWaiting(await this.findForChat(planId, chatId)));
    }

    const parts = await this.suggestSplit(plan);
    if (!parts) {
      await PayPlan.updateOne({ _id: plan._id }, { $set: { status: PayPlanStatus.DRAFT } });
      throw new BadRequestError(
        "Things have changed since I showed this, so I haven't done anything. Ask me again."
      );
    }

    const made = await PayPlan.create(
      parts.map((part) => ({
        chatId,
        requestedBy: plan.requestedBy,
        mode: plan.mode,
        source: plan.source,
        lines: part.lines,
        payRunKey: `tg-${new Types.ObjectId()}`,
        expiresAt: new Date(Date.now() + PLAN_LIFETIME_MS),
        sendAt: part.sendAt,
        status: part.sendAt ? PayPlanStatus.SCHEDULED : PayPlanStatus.DRAFT,
        scheduledBy: part.sendAt ? userId : null,
        scheduledAt: part.sendAt ? new Date() : null,
      }))
    );
    await PayPlan.updateOne(
      { _id: plan._id },
      { $set: { status: PayPlanStatus.CANCELLED, failureReason: WAS_SPLIT } }
    );

    const plans = made.map((doc) => doc.toObject() as IPayPlan);
    return {
      now: plans.find((part) => !part.sendAt) ?? null,
      later: plans.filter((part) => part.sendAt),
    };
  }

  async totals(
    plan: Pick<IPayPlan, "lines"> &
      Partial<Pick<IPayPlan, "_id" | "sendAt" | "status" | "repeat">>
  ): Promise<PlanTotals> {
    const lines = payableLines(plan);
    const salariesKobo = lines.reduce((sum, line) => sum + line.amountKobo, 0);
    const chargesKobo = PAYOUT_FEE_KOBO * lines.length;
    const totalKobo = salariesKobo + chargesKobo;
    // A plan for later is measured against its own day, with what else is set to go then.
    const [{ availableKobo }, sentKobo, scheduledKobo] = await Promise.all([
      freshBalance(),
      this.sentOn(plan.sendAt ?? new Date()),
      plan.sendAt ? this.scheduledOn(plan.sendAt, plan._id) : 0,
    ]);
    const usedOfLimitKobo = sentKobo + scheduledKobo;
    const overLimitKobo = Math.max(0, usedOfLimitKobo + totalKobo - DAILY_LIMIT_KOBO);
    const isWaiting = plan.status === PayPlanStatus.DRAFT;

    return {
      payCount: lines.length,
      blockedCount: plan.lines.length - lines.length,
      salariesKobo,
      chargesKobo,
      totalKobo,
      availableKobo,
      shortKobo: Math.max(0, totalKobo - availableKobo),
      usedOfLimitKobo,
      overLimitKobo,
      split: overLimitKobo > 0 && isWaiting ? await this.suggestSplit(plan) : null,
    };
  }

  private async resolveListedBank(
    person: ListedPerson
  ): Promise<{ bank: IEmployeeBank; isConfirmed: boolean } | { problem: string }> {
    const accountNumber = person.accountNumber ?? "";
    if (!/^\d{10}$/.test(accountNumber)) {
      return {
        problem: `Account number ${accountNumber} has ${accountNumber.length} digits and it should have 10`,
      };
    }
    if (!person.bankName) {
      return { problem: "No bank given for this account number" };
    }

    const banks = await banksService.getNigerianBanks();
    const match = matchBank(person.bankName, banks);
    if (match.kind === "unclear") {
      const closest = match.suggestions.map((bank) => bank.name).join(", ");
      return {
        problem: closest
          ? `Not sure which bank "${person.bankName}" is. Closest: ${closest}`
          : `I don't know a bank called "${person.bankName}"`,
      };
    }

    try {
      const verified = await banksService.validateBank(
        accountNumber,
        match.bank.code,
        person.name
      );
      return {
        bank: {
          bank_name: match.bank.name,
          bank_code: match.bank.code,
          account_name: verified.account_name,
          account_number: verified.account_number,
        },
        isConfirmed: !verified.unconfirmed,
      };
    } catch {
      return {
        problem: `${match.bank.name} doesn't recognise account ${accountNumber}`,
      };
    }
  }

  /** The name the bank holds for an account, for answering "whose account is this?". */
  async confirmAccount(bankName: string, accountNumber: string) {
    const resolved = await this.resolveListedBank({
      name: "",
      amountKobo: 0,
      bankName,
      accountNumber,
    });
    if ("problem" in resolved) throw new BadRequestError(resolved.problem);
    return resolved.bank;
  }

  private async buildLines(
    listed: ListedPerson[],
    readerSaysThousands = false,
    isForLater = false
  ): Promise<IPayPlanLine[]> {
    const mode = bachsClient.mode;
    const [employees, unfinished, paidToday, paidThisMonth, scheduled] = await Promise.all([
      Employee.find({ isDeleted: { $ne: true } }).lean<IEmployee[]>(),
      transactionsService.getUnfinishedPayments(mode),
      paidByEmployee(todayRange(), SENT_OR_ON_ITS_WAY),
      paidByEmployee(monthOf(new Date()), SENT_OR_ON_ITS_WAY),
      this.scheduledPlans(),
    ]);
    const unfinishedById = new Map(
      unfinished.map((tx) => [String((tx.employee as any)?._id ?? tx.employee), tx])
    );
    const byId = new Map(employees.map((e) => [String(e._id), e]));
    const seen = new Map<string, IPayPlanLine>();
    const lines: IPayPlanLine[] = [];
    // Fetched once here, or every bank check below would ask for the list at the same time.
    if (listed.some((person) => person.accountNumber)) {
      await banksService.getNigerianBanks().catch(() => undefined);
    }

    const matches = listed.map((person) => {
      const known = person.employeeId ? byId.get(person.employeeId) : null;
      return known
        ? ({ kind: "found", employee: known, by: "name" } as const)
        : matchEmployee(person.name, person.accountNumber, employees);
    });
    const amounts = resolveWrittenAmounts(
      listed.map((person, index) => {
        const match = matches[index];
        // An outsider's record holds what they were last paid, which says nothing about units.
        const isStaff = match.kind === "found" && !match.employee.isPayee;
        return {
          written: person.written ?? 0,
          salaryOnRecord: isStaff ? match.employee.salary : null,
        };
      }),
      readerSaysThousands
    );
    const people = listed.map((person, index) => ({
      ...person,
      amountKobo:
        person.written === undefined
          ? person.amountKobo
          : nairaToKobo(amounts[index]),
      match: matches[index],
      wasScaledUp:
        !readerSaysThousands &&
        Boolean(person.written) &&
        amounts[index] === (person.written ?? 0) * 1000,
    }));

    // Each row runs up to its bank check before the next row starts, so the order of the lines
    // and the check for repeats are as if they ran one by one. The bank checks themselves then
    // overlap, spaced by the provider client, instead of each waiting for the one before.
    const buildLine = async (person: (typeof people)[number]) => {
      const label = person.name || `Account ${person.accountNumber ?? "with no name"}`;
      const line: IPayPlanLine = {
        listedName: label,
        name: label,
        employee: null,
        amountKobo: person.amountKobo,
        bank: null,
        email: person.email?.trim().toLowerCase() || null,
        isNewPerson: false,
        onStaffList: false,
        salaryOnRecordKobo: null,
        bankChanged: false,
        notes: person.doubt ? [`${HARD_TO_READ}${person.doubt}`] : [],
        blockedReason: null,
      };
      lines.push(line);
      if (person.caution) line.notes.push(`⚠️ ${person.caution}`);
      if (person.wasScaledUp) {
        line.notes.push(
          `⚠️ ${(person.written ?? 0).toLocaleString("en-NG")} was taken to mean ${naira(line.amountKobo)}`
        );
      }

      const block = (reason: string) => {
        line.blockedReason ??= reason;
      };

      if (
        !Number.isSafeInteger(line.amountKobo) ||
        line.amountKobo < MIN_SALARY_KOBO ||
        line.amountKobo > MAX_SALARY_KOBO
      ) {
        block(
          `Amount must be between ${naira(MIN_SALARY_KOBO)} and ${naira(MAX_SALARY_KOBO)}`
        );
      }

      const { match } = person;
      if (match.kind === "unclear") {
        block(`Could be ${oneOf(match.candidates.map((e) => e.name))}`);
        return;
      }

      const employee = match.kind === "found" ? match.employee : null;
      if (employee) {
        line.employee = employee._id;
        line.name = employee.name;
        line.email = employee.email || line.email;
        line.onStaffList = !employee.isPayee;
        line.salaryOnRecordKobo = nairaToKobo(employee.salary);
        // "Grace" finds the only Grace on record, who may not be the Grace that was meant.
        const [onlyName, ...moreNames] = nameTokens(person.name);
        if (
          match.kind === "found" &&
          match.by === "name" &&
          onlyName &&
          moreNames.length === 0 &&
          nameTokens(employee.name).length > 1
        ) {
          line.notes.push(`${ONE_NAME_ONLY}${person.name}`);
        }
        if (
          match.kind === "found" &&
          match.by === "account" &&
          person.name &&
          !isSameName(person.name, employee.name)
        ) {
          line.notes.push(
            `⚠️ The list says ${person.name}, but this account is on record for ${employee.name}`
          );
        }
      } else {
        line.isNewPerson = true;
      }

      if (!employee && !person.name && !person.accountNumber) {
        block("No name and no account number");
        return;
      }

      // The same row twice is paid once, and said so under the row that stays. Two different
      // amounts for one person cannot be settled here, so the second is left for the user.
      const isRepeat = (key: string) => {
        const first = seen.get(key);
        if (!first) {
          seen.set(key, line);
          return false;
        }
        if (first.amountKobo === line.amountKobo) {
          lines.splice(lines.indexOf(line), 1);
          if (!first.notes.includes(LISTED_TWICE)) first.notes.push(LISTED_TWICE);
        } else {
          block("On the list twice with different amounts");
        }
        return true;
      };
      if (employee && isRepeat(String(employee._id))) return;

      const hasListedBank = Boolean(person.accountNumber);
      const isBankOnRecord =
        employee?.bank?.account_number === person.accountNumber;

      if (hasListedBank && !isBankOnRecord) {
        const resolved = await this.resolveListedBank(person);
        if ("problem" in resolved) {
          block(resolved.problem);
        } else if (
          !employee &&
          isRepeat(`${resolved.bank.bank_code}:${resolved.bank.account_number}`)
        ) {
          // Two spellings of a name on the same account are one person.
          return;
        } else {
          line.bank = resolved.bank;
          if (!resolved.isConfirmed) {
            line.notes.push("⚠️ The bank could not confirm whose account this is");
          }
          line.bankChanged = Boolean(employee?.bank);
          if (employee?.bank) {
            line.notes.push(
              `${NOT_ON_RECORD} (${employee.bank.bank_name} ••${employee.bank.account_number.slice(-4)})`
            );
          }
          if (!person.name && !employee) {
            line.name = resolved.bank.account_name;
          } else if (!namesOverlap(resolved.bank.account_name, line.name)) {
            line.notes.push(`${HELD_UNDER}${resolved.bank.account_name}`);
          }
        }
      } else if (employee?.bank) {
        line.bank = employee.bank;
      } else {
        block(
          employee
            ? "No bank details on record"
            : "Not on your staff list, so I need a bank and account number"
        );
      }

      line.notes.push(...alsoScheduledNotes(line, scheduled, { sameAmountOnly: !isForLater }));

      if (!employee) return;

      const id = String(employee._id);
      const earlier = unfinishedById.get(id);
      if (earlier) {
        block(
          earlier.status === TransactionStatus.PENDING
            ? `An earlier ${naira(earlier.amountInKobo)} is still on its way`
            : `An earlier ${naira(earlier.amountInKobo)} ${STILL_WAITING}`
        );
      }
      // The repeats worth stopping for: the same list sent twice in a day, and a salary
      // that has already gone out this month.
      const isSalary =
        line.onStaffList && line.salaryOnRecordKobo === line.amountKobo;
      if (paidToday.get(id)?.amounts.includes(line.amountKobo)) {
        line.notes.push(`${PAID_TODAY}${naira(line.amountKobo)} today`);
      } else if (isSalary && paidThisMonth.get(id)?.amounts.includes(line.amountKobo)) {
        line.notes.push(`⚠️ Already paid ${naira(line.amountKobo)} this month`);
      }
    };

    await Promise.all(people.map(buildLine));

    return lines;
  }

  private async saveDraft(
    context: ChatContext,
    lines: IPayPlanLine[],
    source: string,
    expiresAt = new Date(Date.now() + PLAN_LIFETIME_MS),
    when: SendWhen = NOW
  ) {
    const replaced = await PayPlan.find({
      chatId: context.chatId,
      status: PayPlanStatus.DRAFT,
    })
      .select("cardMessageId lines")
      .lean();
    await PayPlan.updateMany(
      { chatId: context.chatId, status: PayPlanStatus.DRAFT },
      { $set: { status: PayPlanStatus.CANCELLED } }
    );

    // A new person keeps the id from the plan this one replaces, so asking again with a line
    // added or removed does not open a second provider account for them.
    const reserved = new Map(
      replaced
        .flatMap((old) => old.lines ?? [])
        .filter((line) => line.reservedEmployee)
        .map((line) => [reservationKey(line), line.reservedEmployee])
    );
    for (const line of lines) {
      if (line.employee || !line.bank) continue;
      line.reservedEmployee ??= reserved.get(reservationKey(line)) ?? new Types.ObjectId();
    }

    const plan = await PayPlan.create({
      chatId: context.chatId,
      requestedBy: context.userId,
      mode: bachsClient.mode,
      source,
      lines,
      payRunKey: `tg-${new Types.ObjectId()}`,
      expiresAt,
      sendAt: when.sendAt,
      repeat: when.sendAt ? when.repeat : null,
      repeatTimes: when.sendAt && when.repeat ? when.times : null,
    });

    return {
      plan: plan.toObject() as IPayPlan,
      replacedCards: replaced
        .map((old) => old.cardMessageId)
        .filter((id): id is number => typeof id === "number"),
    };
  }

  /**
   * The moment a payment was asked to be sent at, from Lagos time written as
   * 2026-11-30T09:00. Lagos keeps one offset all year.
   */
  sendTime(lagosTime: unknown): Date | null {
    if (lagosTime === undefined || lagosTime === null || lagosTime === "") return null;
    const parts = String(lagosTime).match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
    if (!parts) throw new BadRequestError("A time to send must look like 2026-11-30T09:00");
    const [year, month, day, hour, minute] = parts.slice(1).map(Number);
    const at = new Date(Date.UTC(year, month - 1, day, hour - LAGOS_UTC_OFFSET_HOURS, minute));
    const fromNow = at.getTime() - Date.now();
    if (Number.isNaN(fromNow)) {
      throw new BadRequestError("A time to send must look like 2026-11-30T09:00");
    }
    if (fromNow < SOONEST_SEND_MS) {
      throw new BadRequestError("That time has already passed, or is only a moment away");
    }
    if (fromNow > LATEST_SEND_MS) {
      throw new BadRequestError("A payment can be scheduled at most 90 days ahead");
    }
    return at;
  }

  /** When to send, and how often after that, as the model passed them. */
  sendWhen(lagosTime: unknown, repeat: unknown, repeatTimes?: unknown): SendWhen {
    const sendAt = this.sendTime(lagosTime);
    const isOnce = repeat === undefined || repeat === null || repeat === "";
    const hasTimes = repeatTimes !== undefined && repeatTimes !== null && repeatTimes !== "";
    if (isOnce && hasTimes) {
      throw new BadRequestError("repeat_times needs repeat: every week or every month");
    }
    if (isOnce) return { sendAt, repeat: null, times: null };
    if (repeat !== "weekly" && repeat !== "monthly") {
      throw new BadRequestError("A payment can repeat every week or every month");
    }
    if (!sendAt) {
      throw new BadRequestError("A repeating payment needs the day and time of the first one");
    }
    const times = hasTimes ? Number(repeatTimes) : null;
    if (times !== null && !(Number.isInteger(times) && times >= 2 && times <= MOST_REPEATS)) {
      throw new BadRequestError(
        "repeat_times is the number of payments in all, 2 or more. For a single payment leave repeat out."
      );
    }
    return { sendAt, repeat, times };
  }

  async draftFromList(
    context: ChatContext,
    people: ListedPerson[],
    readerSaysThousands: boolean,
    when: SendWhen = NOW
  ) {
    if (people.length === 0) throw new BadRequestError("The list is empty");
    if (people.length > 100) {
      throw new BadRequestError("At most 100 people can be paid at once");
    }
    const lines = await this.buildLines(people, readerSaysThousands, Boolean(when.sendAt));
    return this.saveDraft(context, lines, "list", undefined, when);
  }

  async draftFromMonth(context: ChatContext, month?: string, when: SendWhen = NOW) {
    const source = month ?? previousMonth(monthOf(new Date()));
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(source)) {
      throw new BadRequestError("Month must look like 2026-11");
    }

    const paid = await paidByEmployee(source, [TransactionStatus.SUCCESS]);
    if (paid.size === 0) {
      throw new BadRequestError(`Nobody was paid in ${source}`);
    }

    const onRecord = await Employee.find({
      _id: { $in: [...paid.keys()] },
      isDeleted: { $ne: true },
    }).lean<IEmployee[]>();
    // Outsiders were paid for something that month, not a salary to repeat.
    const people = onRecord
      .filter((employee) => !employee.isPayee)
      .map((employee) => {
        const { kobo, amounts } = paid.get(String(employee._id)) ?? {
          kobo: 0,
          amounts: [],
        };
        return {
          name: employee.name,
          amountKobo: kobo,
          employeeId: String(employee._id),
          caution:
            amounts.length > 1
              ? `${amounts.length} payments in ${source}, added together`
              : undefined,
        };
      });
    if (people.length === 0) {
      throw new BadRequestError(
        `Nobody paid in ${source} is on the staff list now`
      );
    }

    const lines = await this.buildLines(people, false, Boolean(when.sendAt));
    const draft = await this.saveDraft(context, lines, `month ${source}`, undefined, when);
    return { ...draft, leftOut: paid.size - onRecord.length };
  }

  async narrow(context: ChatContext, planId: string, filter: PlanFilter) {
    const plan = await this.findForChat(planId, context.chatId);
    // Lines are only as fresh as the plan they were checked for, so a paid or expired plan
    // cannot be cut down into a new one, and the smaller plan keeps the original deadline.
    if (plan.status !== PayPlanStatus.DRAFT || plan.expiresAt <= new Date()) {
      throw new BadRequestError(
        "That one is no longer waiting to be paid. Use draft_pay_run with the people and amounts instead."
      );
    }
    const matchesAny = (line: IPayPlanLine, names: string[]) =>
      names.some(
        (name) => isSameName(name, line.name) || isSameName(name, line.listedName)
      );

    let lines = payableLines(plan).filter((line) => {
      if (filter.minAmountKobo && line.amountKobo < filter.minAmountKobo) return false;
      if (filter.maxAmountKobo && line.amountKobo > filter.maxAmountKobo) return false;
      if (filter.onlyNames?.length && !matchesAny(line, filter.onlyNames)) return false;
      if (filter.excludeNames?.length && matchesAny(line, filter.excludeNames)) return false;
      return true;
    });
    if (filter.firstN) lines = lines.slice(0, filter.firstN);

    if (lines.length === 0) {
      throw new BadRequestError("Nobody on that list fits that");
    }

    return this.saveDraft(context, lines, plan.source, plan.expiresAt, {
      sendAt: plan.sendAt ?? null,
      repeat: plan.repeat ?? null,
      times: plan.repeatTimes ?? null,
    });
  }

  async findForChat(planId: string, chatId: InChat): Promise<IPayPlan> {
    const plan = Types.ObjectId.isValid(planId)
      ? await PayPlan.findOne({ _id: planId, ...inChat(chatId) }).lean<IPayPlan>()
      : null;
    if (!plan) throw new BadRequestError(NOT_FOUND);
    return plan;
  }

  async latestDraft(chatId: number) {
    return PayPlan.findOne({
      chatId,
      status: PayPlanStatus.DRAFT,
      expiresAt: { $gt: new Date() },
    })
      .sort({ _id: -1 })
      .lean<IPayPlan>();
  }

  setCardMessage(planId: unknown, messageId: number) {
    return PayPlan.updateOne(
      { _id: planId },
      { $set: { cardMessageId: messageId } }
    );
  }

  async cancel(planId: string, chatId: number) {
    if (!Types.ObjectId.isValid(planId)) return false;
    const plan = await PayPlan.findOneAndUpdate(
      { _id: planId, chatId, status: PayPlanStatus.DRAFT },
      { $set: { status: PayPlanStatus.CANCELLED } },
      { new: true }
    ).lean<IPayPlan>();
    return Boolean(plan);
  }

  /**
   * Opens the provider account and registers the bank for everyone on the plan who has
   * neither, while the plan is still being read. A first payment then does not wait for it
   * after the tap. No money moves, and paying does the same set-up itself where this has not
   * finished or has failed.
   */
  setUpInBackground(plan: IPayPlan) {
    const id = String(plan._id);
    if (plan.mode !== bachsClient.mode || this.settingUp.has(id)) return;

    const waiting = payableLines(plan).filter((line) => line.bank);
    const setUpUntilNoneWait = async () => {
      for (let line = waiting.shift(); line; line = waiting.shift()) {
        await this.setUp(line).catch((error) =>
          logger.error(`Could not set ${line?.name} up ahead of pay plan ${id}: ${error}`)
        );
      }
    };
    const work = Promise.all(Array.from({ length: SET_UP_AT_ONCE }, setUpUntilNoneWait))
      .then(() => undefined)
      .finally(() => this.settingUp.delete(id));
    this.settingUp.set(id, work);
  }

  // Name, email and id are exactly what the record has or will get when the plan is paid:
  // the provider recognises a repeat of the same request and hands back the same account.
  private async setUp(line: IPayPlanLine) {
    if (!line.bank) return;

    if (!line.employee) {
      if (!line.reservedEmployee) return;
      await employeePayoutAccountService.provision({
        _id: line.reservedEmployee,
        name: line.name,
        email: line.email || placeholderEmail(line.reservedEmployee),
        bank: line.bank,
      } as IEmployee);
      return;
    }

    const employee = await Employee.findOne({
      _id: line.employee,
      isDeleted: { $ne: true },
    }).lean<IEmployee>();
    if (!employee) return;
    await employeePayoutAccountService.provision({
      ...employee,
      email: employee.email || line.email || placeholderEmail(line.employee),
      bank: line.bankChanged || !employee.bank ? line.bank : employee.bank,
    });
  }

  /**
   * Makes sure everyone on the plan has a record the pay run can pay from. Returns what to pay
   * each of them: the amount travels with the run, never through the salary on record.
   */
  private async saveRecords(plan: IPayPlan) {
    const amountsKobo: Record<string, number> = {};

    for (const [index, line] of plan.lines.entries()) {
      if (line.blockedReason || !line.bank) continue;

      if (!line.employee) {
        // The id was fixed with the plan, so a record a crashed tap left behind is found and
        // used. One that was removed since stays removed, and the person gets a new record.
        const kept = line.reservedEmployee
          ? await Employee.findById(line.reservedEmployee).select("isDeleted").lean()
          : null;
        const isUsable = Boolean(kept) && !kept?.isDeleted;
        const _id =
          line.reservedEmployee && !kept?.isDeleted ? line.reservedEmployee : new Types.ObjectId();
        // Paid as an outsider: the pay run needs a record, the staff list does not get one.
        if (!isUsable) {
          await Employee.create({
            _id,
            name: line.name,
            email: line.email || placeholderEmail(_id),
            position: PAYEE_POSITION,
            salary: koboToNaira(line.amountKobo),
            bank: line.bank,
            isPayee: true,
          });
        }
        // Saved straight away so a second tap after a crash cannot add the person twice.
        await PayPlan.updateOne(
          { _id: plan._id },
          { $set: { [`lines.${index}.employee`]: _id } }
        );
        amountsKobo[String(_id)] = line.amountKobo;
        continue;
      }

      const employee = await Employee.findOne({
        _id: line.employee,
        isDeleted: { $ne: true },
      }).lean<IEmployee>();
      if (!employee) {
        throw new BadRequestError(
          `${line.name} is no longer on record, so nothing was sent.`
        );
      }

      const isBankAsShown =
        line.bankChanged || !employee.bank || isSameAccount(employee.bank, line.bank);
      if (!isBankAsShown) {
        throw new BadRequestError(
          `${line.name}'s bank details were changed after this was shown, so nothing was sent. Ask me again when you're ready.`
        );
      }

      const changes: Record<string, unknown> = {};
      if (line.bankChanged || !employee.bank) changes.bank = line.bank;
      if (!employee.email) {
        changes.email = line.email || placeholderEmail(line.employee);
      }
      if (Object.keys(changes).length > 0) {
        await Employee.updateOne({ _id: line.employee }, { $set: changes });
      }
      amountsKobo[String(line.employee)] = line.amountKobo;
    }

    return amountsKobo;
  }

  private openPayRun(plan: IPayPlan, amountsKobo: Record<string, number>) {
    const employeeIds = Object.keys(amountsKobo);
    return payrollService.startPayRun({
      employeeIds,
      amountsKobo,
      payRunKey: plan.payRunKey,
      type: employeeIds.length === 1 ? ETransferType.SINGLE : ETransferType.BULK,
    });
  }

  /**
   * Approves a waiting plan to be sent at its time. The tap is the approval: nothing more is
   * asked when the time comes.
   */
  async schedule(planId: string, chatId: number, userId: number): Promise<IPayPlan> {
    const plan = Types.ObjectId.isValid(planId)
      ? await PayPlan.findOneAndUpdate(
          {
            _id: planId,
            chatId,
            status: PayPlanStatus.DRAFT,
            expiresAt: { $gt: new Date() },
            sendAt: { $gt: new Date() },
          },
          {
            $set: {
              status: PayPlanStatus.SCHEDULED,
              scheduledBy: userId,
              scheduledAt: new Date(),
              reminderSent: false,
            },
          },
          { new: true }
        ).lean<IPayPlan>()
      : null;
    if (plan?.repeat) {
      const series = {
        series: plan._id,
        occurrence: 0,
        repeatDay: plan.repeat === "monthly" ? dayOfMonth(plan.sendAt!) : null,
      };
      await PayPlan.updateOne({ _id: plan._id }, { $set: series });
      return { ...plan, ...series };
    }
    if (plan) return plan;

    const current = await this.findForChat(planId, chatId);
    if (current.status === PayPlanStatus.SCHEDULED) {
      throw new BadRequestError("That's already scheduled.");
    }
    const hasPassed =
      current.status === PayPlanStatus.DRAFT &&
      current.expiresAt > new Date() &&
      Boolean(current.sendAt);
    throw new BadRequestError(
      hasPassed
        ? "That time has passed, so I haven't scheduled it. Ask me again with a new time."
        : await this.whyNotWaiting(current)
    );
  }

  /**
   * Takes back a scheduled plan that has not been sent yet. The button of a repeating payment
   * outlives the one it was drawn for, so a tap on an earlier one stops what is left of the
   * series: `earlierWentOut` is then true.
   */
  async unschedule(planId: string, chatId: InChat) {
    if (!Types.ObjectId.isValid(planId)) return null;
    const cancel = { $set: { status: PayPlanStatus.CANCELLED } };
    const own = await PayPlan.findOneAndUpdate(
      { _id: planId, ...inChat(chatId), status: PayPlanStatus.SCHEDULED },
      cancel,
      { new: true }
    ).lean<IPayPlan>();
    if (own) return { plan: own, earlierWentOut: false };

    const tapped = await PayPlan.findOne({ _id: planId, ...inChat(chatId) }).lean<IPayPlan>();
    if (!tapped?.series) return null;
    // Order matters: one being sent right now is told not to set up the next, then the next
    // is cancelled if it already exists. `scheduleNext` checks in the opposite order.
    const beingSent = await PayPlan.updateMany(
      { series: tapped.series, status: PayPlanStatus.STARTING, repeat: { $ne: null } },
      { $set: { repeat: null } }
    );
    const next = await PayPlan.findOneAndUpdate(
      { series: tapped.series, status: PayPlanStatus.SCHEDULED },
      cancel,
      { new: true }
    ).lean<IPayPlan>();
    if (!next && beingSent.modifiedCount === 0) return null;
    return { plan: next ?? tapped, earlierWentOut: true };
  }

  /** The payment of a repeating series that is still to come, found from any one of it. */
  async comingOfSeries(planId: string, chatId: InChat) {
    if (!Types.ObjectId.isValid(planId)) return null;
    const tapped = await PayPlan.findOne({ _id: planId, ...inChat(chatId) })
      .select("series")
      .lean<IPayPlan>();
    if (!tapped?.series) return null;
    return PayPlan.findOne({
      series: tapped.series,
      status: PayPlanStatus.SCHEDULED,
    }).lean<IPayPlan>();
  }

  /** A plan claimed for sending goes back to wait for the next pass. */
  async putBack(planId: unknown) {
    this.starting.delete(String(planId));
    await PayPlan.updateOne(
      { _id: planId, status: PayPlanStatus.STARTING },
      { $set: { status: PayPlanStatus.SCHEDULED } }
    );
  }

  /** A plan claimed for sending that must not go out after all. Nothing follows it. */
  async dropClaimed(planId: unknown, reason: string) {
    this.starting.delete(String(planId));
    await PayPlan.updateOne(
      { _id: planId, status: PayPlanStatus.STARTING },
      { $set: { status: PayPlanStatus.CANCELLED, repeat: null, failureReason: reason } }
    );
  }

  /** Moves a scheduled plan to another time. A repeating one keeps its rhythm from there. */
  async move(planId: string, chatId: InChat, sendAt: Date) {
    if (!Types.ObjectId.isValid(planId)) return null;
    const fromNow = sendAt.getTime() - Date.now();
    if (!(fromNow >= SOONEST_SEND_MS && fromNow <= LATEST_SEND_MS)) return null;
    const plan = await PayPlan.findOne({
      _id: planId,
      ...inChat(chatId),
      status: PayPlanStatus.SCHEDULED,
    })
      .select("repeat")
      .lean<IPayPlan>();
    if (!plan) return null;
    return PayPlan.findOneAndUpdate(
      { _id: planId, ...inChat(chatId), status: PayPlanStatus.SCHEDULED },
      {
        $set: {
          sendAt,
          scheduledAt: new Date(),
          reminderSent: false,
          ...(plan.repeat === "monthly" ? { repeatDay: dayOfMonth(sendAt) } : {}),
        },
      },
      { new: true }
    ).lean<IPayPlan>();
  }

  /** The next time a repeating plan is due after the one it holds, never in the past. */
  private nextTime(plan: IPayPlan) {
    let next = oneOn(plan.sendAt ?? new Date(), plan.repeat!, plan.repeatDay ?? null);
    while (next.getTime() <= Date.now() + SOONEST_SEND_MS) {
      next = oneOn(next, plan.repeat!, plan.repeatDay ?? null);
    }
    return next;
  }

  /** Leaves out the coming one of a repeating plan and waits for the one after. */
  async skip(planId: string, chatId: InChat) {
    if (!Types.ObjectId.isValid(planId)) return null;
    const plan = await PayPlan.findOne({
      _id: planId,
      ...inChat(chatId),
      status: PayPlanStatus.SCHEDULED,
      repeat: { $ne: null },
    }).lean<IPayPlan>();
    if (!plan?.sendAt) return null;
    const moved = await PayPlan.findOneAndUpdate(
      { _id: plan._id, status: PayPlanStatus.SCHEDULED, sendAt: plan.sendAt },
      { $set: { sendAt: this.nextTime(plan), reminderSent: false, scheduledAt: new Date() } },
      { new: true }
    ).lean<IPayPlan>();
    return moved ? { plan: moved, skipped: plan.sendAt } : null;
  }

  /**
   * Scheduled plans due within the hour that have not been announced, each claimed for this
   * caller alone. One scheduled only a little before its time is marked and left out.
   */
  async claimReminders(notYet: string[] = []): Promise<IPayPlan[]> {
    const claimed: IPayPlan[] = [];
    for (;;) {
      const now = Date.now();
      const plan = await PayPlan.findOneAndUpdate(
        {
          _id: { $nin: notYet },
          status: PayPlanStatus.SCHEDULED,
          reminderSent: { $ne: true },
          sendAt: { $gt: new Date(now), $lte: new Date(now + REMIND_BEFORE_MS) },
        },
        { $set: { reminderSent: true } },
        { new: true, sort: { sendAt: 1 } }
      ).lean<IPayPlan>();
      if (!plan) return claimed;
      const noticeMs = plan.sendAt!.getTime() - (plan.scheduledAt?.getTime() ?? 0);
      if (noticeMs >= NO_REMINDER_WITHIN_MS) claimed.push(plan);
    }
  }

  /**
   * Sets up the one after a repeating plan that has come due. Its pay run key is made from
   * the series and its place in it, so doing this twice makes one plan.
   */
  private async scheduleNext(plan: IPayPlan) {
    const series = plan.series ?? plan._id;
    const occurrence = (plan.occurrence ?? 0) + 1;
    if (plan.repeatTimes && occurrence >= plan.repeatTimes) return;
    // Everyone approved at the start stays in the series. Someone left out of one turn (a
    // payment not finished, say) is looked at afresh for the next.
    const everyone = (plan.occurrence ?? 0) === 0 ? payableLines(plan) : plan.lines;
    try {
      await PayPlan.create({
        chatId: plan.chatId,
        requestedBy: plan.requestedBy,
        mode: plan.mode,
        source: plan.source,
        lines: everyone.map((line) => ({ ...line, notes: [], blockedReason: null })),
        payRunKey: `tg-${series}-${occurrence}`,
        expiresAt: new Date(Date.now() + PLAN_LIFETIME_MS),
        status: PayPlanStatus.SCHEDULED,
        sendAt: this.nextTime(plan),
        scheduledBy: plan.scheduledBy,
        scheduledAt: new Date(),
        repeat: plan.repeat,
        repeatDay: plan.repeatDay,
        repeatTimes: plan.repeatTimes ?? null,
        series,
        occurrence,
      });
    } catch (error) {
      if ((error as { code?: number }).code !== MONGO_DUPLICATE_KEY) throw error;
    }
    // "Stop repeating" tapped while this one was being claimed: the one just set up goes too.
    const current = await PayPlan.findById(plan._id).select("repeat").lean<IPayPlan>();
    if (!current?.repeat) {
      await PayPlan.updateOne(
        { series, occurrence, status: PayPlanStatus.SCHEDULED },
        { $set: { status: PayPlanStatus.CANCELLED } }
      );
    }
  }

  /**
   * Brings a repeated plan's people up to date before it is announced or sent: the bank
   * account now on record, anyone no longer on record, anyone with a payment not finished.
   * The amounts stay as they were approved.
   */
  async refreshLines(plan: IPayPlan): Promise<IPayPlan> {
    const [employees, unfinished] = await Promise.all([
      Employee.find({ isDeleted: { $ne: true } }).lean<IEmployee[]>(),
      transactionsService.getUnfinishedPayments(bachsClient.mode),
    ]);
    const byId = new Map(employees.map((e) => [String(e._id), e]));
    const unfinishedById = new Map(
      unfinished.map((tx) => [String((tx.employee as any)?._id ?? tx.employee), tx])
    );

    const lines = plan.lines.map((line): IPayPlanLine => {
      const fresh: IPayPlanLine = { ...line, notes: [], blockedReason: null, bankChanged: false };
      const found = line.employee
        ? byId.get(String(line.employee))
        : matchEmployee(line.name, line.bank?.account_number, employees);
      const employee =
        found && "kind" in found ? (found.kind === "found" ? found.employee : null) : found;

      if (!employee) {
        // Never paid before as an outsider, so still to be paid from the details approved.
        if (line.employee || !line.bank) fresh.blockedReason = "No longer on record";
        return fresh;
      }

      fresh.employee = employee._id;
      fresh.name = employee.name;
      fresh.isNewPerson = false;
      fresh.onStaffList = !employee.isPayee;
      fresh.salaryOnRecordKobo = nairaToKobo(employee.salary);
      if (!employee.bank) {
        fresh.blockedReason = "No bank details on record";
        return fresh;
      }
      // Never followed to an account nobody approved here: a Pay tap refuses the same change.
      if (line.bank && !isSameAccount(employee.bank, line.bank)) {
        fresh.blockedReason = BANK_CHANGED_SINCE_APPROVED;
        return fresh;
      }
      fresh.bank = employee.bank;

      const earlier = unfinishedById.get(String(employee._id));
      if (earlier) {
        fresh.blockedReason =
          earlier.status === TransactionStatus.PENDING
            ? `An earlier ${naira(earlier.amountInKobo)} is still on its way`
            : `An earlier ${naira(earlier.amountInKobo)} ${STILL_WAITING}`;
      }
      return fresh;
    });

    await PayPlan.updateOne({ _id: plan._id }, { $set: { lines } });
    return { ...plan, lines };
  }

  /**
   * People on a scheduled plan who were sent the same amount after its message was drawn, by
   * anything other than this plan's own series. The checks made for the message are that old.
   */
  async paidSince(plan: IPayPlan): Promise<PaidSince[]> {
    const lines = payableLines(plan);
    const accounts = lines
      .filter((line) => !line.employee && line.bank)
      .map((line) => ({
        "bank.bank_code": line.bank!.bank_code,
        "bank.account_number": line.bank!.account_number,
      }));
    const onRecord = accounts.length
      ? await Employee.find({ $or: accounts }).select("bank").lean<IEmployee[]>()
      : [];
    const idsOf = (line: IPayPlanLine) =>
      line.employee
        ? [String(line.employee)]
        : onRecord
            .filter((e) => e.bank && line.bank && isSameAccount(e.bank, line.bank))
            .map((e) => String(e._id));
    const ids = [...new Set(lines.flatMap(idsOf))];
    if (ids.length === 0) return [];

    const ownRuns = plan.series
      ? (await PayPlan.find({ series: plan.series }).select("transfer").lean<IPayPlan[]>())
          .map((one) => one.transfer)
          .filter(Boolean)
      : [];
    const payments = await Transaction.find({
      employee: { $in: ids },
      status: { $in: SENT_OR_ON_ITS_WAY },
      createdAt: { $gt: plan.createdAt },
      "providerMeta.mode": bachsClient.mode,
      transfer: { $nin: ownRuns },
    })
      .select("employee amountInKobo createdAt")
      .sort({ _id: 1 })
      .lean<{ employee: unknown; amountInKobo: number; createdAt: Date }[]>();

    return lines.flatMap((line) => {
      const theirs = idsOf(line);
      const payment = payments.find(
        (tx) => theirs.includes(String(tx.employee)) && tx.amountInKobo === line.amountKobo
      );
      return payment
        ? [{ name: line.name, amountKobo: line.amountKobo, paidAt: payment.createdAt }]
        : [];
    });
  }

  /**
   * The plan with what is true now about other scheduled payments to the same people, in
   * place of what was noted when its message was drawn. For the reminder; nothing is saved.
   */
  async withScheduledNotes(plan: IPayPlan): Promise<IPayPlan> {
    const scheduled = await this.scheduledPlans();
    const lines = plan.lines.map((line) => ({
      ...line,
      notes: [
        ...line.notes.filter((note) => !note.startsWith(ALSO_SCHEDULED)),
        ...(line.blockedReason
          ? []
          : alsoScheduledNotes(line, scheduled, { exceptPlanId: plan._id, sameAmountOnly: false })),
      ],
    }));
    return { ...plan, lines };
  }

  /** Refuses a scheduled plan that would pay someone a second time, and marks who. */
  private async refuseIfPaidSince(plan: IPayPlan) {
    const paid = await this.paidSince(plan);
    if (paid.length === 0) return;

    const noteFor = (line: IPayPlanLine) => {
      const one = paid.find((p) => p.name === line.name && p.amountKobo === line.amountKobo);
      return one ? `${PAID_TODAY}${naira(one.amountKobo)} on ${dayText(one.paidAt)}` : null;
    };
    const lines = plan.lines.map((line) => {
      const note = line.blockedReason ? null : noteFor(line);
      return note && !line.notes.includes(note) ? { ...line, notes: [...line.notes, note] } : line;
    });
    await PayPlan.updateOne({ _id: plan._id }, { $set: { lines } });

    const [first] = paid;
    throw new BadRequestError(
      paid.length === 1
        ? `${first.name} was already paid ${naira(first.amountKobo)} on ${dayText(first.paidAt)}, after this was scheduled, so I haven't sent it.`
        : `${people(paid.length)} on it were already paid the same amounts after this was scheduled (${paid
            .slice(0, 3)
            .map((p) => p.name)
            .join(", ")}${paid.length > 3 ? ` and ${paid.length - 3} more` : ""}), so I haven't sent it.`
    );
  }

  scheduledPlans(chatId?: number) {
    return PayPlan.find({
      status: PayPlanStatus.SCHEDULED,
      ...(chatId === undefined ? {} : { chatId }),
    })
      .sort({ sendAt: 1 })
      .lean<IPayPlan[]>();
  }

  /**
   * The next scheduled plan whose time has come, claimed for this caller alone so that two
   * servers running side by side during a deploy cannot both send one. One at a time: a
   * server that stops mid-way leaves the rest scheduled for the server after it.
   */
  async claimNextDue(except: string[] = []): Promise<IPayPlan | null> {
    const plan = await PayPlan.findOneAndUpdate(
      { _id: { $nin: except }, status: PayPlanStatus.SCHEDULED, sendAt: { $lte: new Date() } },
      { $set: { status: PayPlanStatus.STARTING } },
      { new: true, sort: { sendAt: 1 } }
    ).lean<IPayPlan>();
    if (plan) this.starting.add(String(plan._id));
    return plan;
  }

  /** Scheduled plans that were not sent and whose chat has still to be told so. */
  owedNotSent() {
    // A range on the date, not "is set": only that lets the sparse index answer it.
    return PayPlan.find({ "owedNotSent.due": { $gt: new Date(0) } }).lean<IPayPlan[]>();
  }

  /**
   * Sends a claimed scheduled plan, with the same checks a tap on Pay runs. When it cannot be
   * sent it becomes an ordinary waiting plan again, payable for an hour, and the reason is
   * thrown for the chat.
   */
  async startScheduled(plan: IPayPlan): Promise<IPayPlan> {
    try {
      // The one after is set up first, so a repeat goes on whatever happens to this one.
      let due = plan;
      if (plan.repeat) {
        await this.scheduleNext(plan);
        if ((plan.occurrence ?? 0) > 0) due = await this.refreshLines(plan);
      }
      const lateBy = Date.now() - (plan.sendAt?.getTime() ?? Date.now());
      if (lateBy > TOO_LATE_MS) {
        throw new BadRequestError(
          "I couldn't send it at its time, and it is too late now to send it without asking."
        );
      }
      await this.refuseIfPaidSince(due);
      return await this.open(due);
    } catch (error) {
      await PayPlan.updateOne(
        { _id: plan._id },
        {
          $set: {
            status: PayPlanStatus.DRAFT,
            sendAt: null,
            repeat: null,
            expiresAt: new Date(Date.now() + PLAN_LIFETIME_MS),
            failureReason: error instanceof Error ? error.message : "Unknown error",
            // Kept with the plan, so the chat is told even if the first try does not get through.
            owedNotSent: {
              due: plan.sendAt ?? new Date(),
              isOperational: Boolean((error as { isOperational?: boolean }).isOperational),
            },
          },
        }
      );
      throw error;
    } finally {
      this.starting.delete(String(plan._id));
    }
  }

  /** What to say when a button is tapped on a plan that is no longer waiting to be paid. */
  async whyNotWaiting(plan: IPayPlan) {
    if (plan.status === PayPlanStatus.SCHEDULED) {
      return "This one is scheduled, so it will be sent at its time.";
    }
    if (plan.status === PayPlanStatus.DRAFT) {
      return "It's been over an hour, so I haven't sent this. Ask me again when you're ready.";
    }
    if (plan.status === PayPlanStatus.CANCELLED && plan.failureReason === WAS_SPLIT) {
      return "That's already done.";
    }
    if (plan.status === PayPlanStatus.CANCELLED) {
      const newer = await PayPlan.exists({ chatId: plan.chatId, _id: { $gt: plan._id } });
      return newer
        ? "That's an older one, so I haven't sent it. The latest is further down."
        : "You cancelled this one, so nothing was sent.";
    }
    if (plan.status === PayPlanStatus.DONE) {
      return "This one has already been paid. Nothing more was sent.";
    }
    return plan.status === PayPlanStatus.FAILED
      ? "This one didn't start, so nothing was sent. Ask me again when you're ready."
      : "This one is already being sent.";
  }

  /**
   * Starts paying a plan. Only one caller gets past the status change, so a double tap
   * pays once. Amounts and people come from the stored plan, never from the chat.
   */
  async start(planId: string, chatId: number): Promise<IPayPlan> {
    if (!Types.ObjectId.isValid(planId)) throw new BadRequestError(NOT_FOUND);
    const plan = await PayPlan.findOneAndUpdate(
      {
        _id: planId,
        chatId,
        status: PayPlanStatus.DRAFT,
        expiresAt: { $gt: new Date() },
      },
      { $set: { status: PayPlanStatus.STARTING } },
      { new: true }
    ).lean<IPayPlan>();

    if (!plan) {
      throw new BadRequestError(
        await this.whyNotWaiting(await this.findForChat(planId, chatId))
      );
    }

    this.starting.add(String(plan._id));
    try {
      return await this.open(plan);
    } catch (error) {
      // Back to waiting, so the same button works once the problem is fixed. Tapping again is
      // safe: the pay run key makes a run that did get created resume instead of repeat.
      const reason = error instanceof Error ? error.message : "Unknown error";
      await PayPlan.updateOne(
        { _id: plan._id },
        { $set: { status: PayPlanStatus.DRAFT, failureReason: reason } }
      );
      throw error;
    } finally {
      this.starting.delete(String(plan._id));
    }
  }

  /** Opens the pay run of a plan this caller has claimed. Shared by a tap and a schedule. */
  private async open(plan: IPayPlan): Promise<IPayPlan> {
    if (plan.mode !== bachsClient.mode) {
      throw new BadRequestError(
        "This one can't be sent any more. Ask me again when you're ready."
      );
    }
    if (payableLines(plan).length === 0) {
      throw new BadRequestError("Nobody on this one can be paid yet.");
    }
    // Checked again at the moment of sending: other payments may have gone out since this
    // was shown, and a scheduled one is shown days before it is sent.
    const sentKobo = await this.sentOn(new Date());
    if (sentKobo + withCharges(payableLines(plan)) > DAILY_LIMIT_KOBO) {
      throw new BadRequestError(
        `That would go over today's ${naira(DAILY_LIMIT_KOBO)} limit: ${naira(sentKobo)} has gone out today, so I haven't sent it.`
      );
    }

    // Set-up still running from when this was shown gets a moment to finish, so the pay run
    // does not ask the provider for the same account while the first request is in the air.
    await Promise.race([this.settingUp.get(String(plan._id)), wait(SET_UP_WAIT_MS)]);

    const amountsKobo = await this.saveRecords(plan);
    const { transfer } = await this.openPayRun(plan, amountsKobo);

    const started = await PayPlan.findOneAndUpdate(
      { _id: plan._id },
      { $set: { status: PayPlanStatus.PAYING, transfer: transfer._id } },
      { new: true }
    ).lean<IPayPlan>();
    payrollService.processPayRunInBackground(transfer._id);

    return started ?? plan;
  }

  /** People first paid through this plan, not on the staff list, whose payment landed. */
  async newPeopleToOffer(plan: IPayPlan, paidEmployeeIds: string[]) {
    const asked = new Set((plan.addAsked ?? []).map(String));
    const ids = plan.lines
      .filter((line) => line.isNewPerson && line.employee)
      .map((line) => String(line.employee))
      .filter((id) => paidEmployeeIds.includes(id) && !asked.has(id));
    if (ids.length === 0) return [];

    const people = await Employee.find({
      _id: { $in: ids },
      isPayee: true,
      isDeleted: { $ne: true },
    })
      .select("name")
      .lean<IEmployee[]>();
    await PayPlan.updateOne({ _id: plan._id }, { $addToSet: { addAsked: { $each: ids } } });
    return people;
  }

  /** Staff whose payment landed at an amount other than their salary on record. */
  async salaryDifferencesToRaise(plan: IPayPlan, paidEmployeeIds: string[]) {
    const asked = new Set((plan.salaryAsked ?? []).map(String));
    const lines = plan.lines.filter(
      (line) =>
        differsFromSalary(line) &&
        paidEmployeeIds.includes(String(line.employee)) &&
        !asked.has(String(line.employee))
    );
    if (lines.length === 0) return [];
    await PayPlan.updateOne(
      { _id: plan._id },
      { $addToSet: { salaryAsked: { $each: lines.map((line) => line.employee) } } }
    );
    return lines;
  }

  /** Makes the amount just paid the salary on record for the people a plan asked about. */
  async updateSalariesFromPlan(planId: string, chatId: number) {
    const plan = await this.findForChat(planId, chatId);
    const asked = new Set((plan.salaryAsked ?? []).map(String));
    const lines = plan.lines.filter(
      (line) => differsFromSalary(line) && asked.has(String(line.employee))
    );
    const updated: IPayPlanLine[] = [];
    for (const line of lines) {
      const salary = koboToNaira(line.amountKobo);
      const result = await Employee.updateOne(
        { _id: line.employee, isDeleted: { $ne: true }, salary: { $ne: salary } },
        { $set: { salary } }
      );
      if (result.modifiedCount > 0) updated.push(line);
    }
    await PayPlan.updateOne({ _id: plan._id }, { $set: { salaryAsked: [] } });
    return updated;
  }

  /** Puts the people a plan asked about onto the staff list, at the amount they were paid. */
  async addNewPeopleToStaff(planId: string, chatId: number) {
    const plan = await this.findForChat(planId, chatId);
    const ids = (plan.addAsked ?? []).map(String);
    const people = await Employee.find({
      _id: { $in: ids },
      isPayee: true,
      isDeleted: { $ne: true },
    })
      .select("name salary")
      .lean<IEmployee[]>();
    await Employee.updateMany(
      { _id: { $in: people.map((person) => person._id) } },
      { $set: { isPayee: false, position: STAFF_POSITION } }
    );
    return people.map((person) => ({
      name: person.name,
      salaryKobo: nairaToKobo(person.salary),
    }));
  }

  /** Plans that were starting when the server stopped: carry on, or mark as not started. */
  async recoverStalledStarts(): Promise<IPayPlan[]> {
    const stalled = await PayPlan.find({
      status: PayPlanStatus.STARTING,
      updatedAt: { $lt: new Date(Date.now() - STALE_START_MS) },
    }).lean<IPayPlan[]>();
    const notStarted: IPayPlan[] = [];

    for (const plan of stalled) {
      if (this.starting.has(String(plan._id))) continue;
      const stillStarting = { _id: plan._id, status: PayPlanStatus.STARTING };

      const transfer = await Transfer.findOne({ payRunKey: plan.payRunKey }).lean();
      if (transfer) {
        // Opening the run again fills in any payment the stop left unsaved.
        const amountsKobo = Object.fromEntries(
          payableLines(plan)
            .filter((line) => line.employee)
            .map((line) => [String(line.employee), line.amountKobo])
        );
        await this.openPayRun(plan, amountsKobo).catch((error) =>
          logger.error(`Could not reopen the run of pay plan ${plan._id}: ${error}`)
        );
        await PayPlan.updateOne(stillStarting, {
          $set: { status: PayPlanStatus.PAYING, transfer: transfer._id },
        });
        payrollService.processPayRunInBackground(transfer._id);
        continue;
      }

      // Claimed by a server that stopped before sending it: scheduled again, for the next pass.
      // Safe to send a second time round, because nothing was opened under its pay run key.
      if (plan.sendAt && plan.scheduledAt) {
        await PayPlan.updateOne(stillStarting, { $set: { status: PayPlanStatus.SCHEDULED } });
        continue;
      }

      const failed = await PayPlan.updateOne(stillStarting, {
        $set: {
          status: PayPlanStatus.FAILED,
          failureReason: "The server restarted before this plan started",
        },
      });
      if (failed.modifiedCount > 0) notStarted.push(plan);
    }

    return notStarted;
  }

  payingPlans() {
    return PayPlan.find({ status: PayPlanStatus.PAYING }).lean<IPayPlan[]>();
  }

  update(planId: unknown, changes: Partial<IPayPlan>) {
    return PayPlan.updateOne({ _id: planId }, { $set: changes });
  }
}

const payPlanService = new PayPlanService();

export default payPlanService;
