import {
  IEmployee,
  IFundsLocation,
  ITransaction,
  ITransactionStatus,
} from "@/types";
import { formatNaira } from "@/lib/utils";

// Months and dates follow the hospital's clock, the same one the server groups payments by.
const PAYROLL_TIMEZONE = "Africa/Lagos";

export const DEFAULT_PAYOUT_FEE = 50;
export const DEFAULT_MIN_SALARY = 100;
export const DEFAULT_MAX_SALARY = 10_000_000;

// The sandbox's "this payout fails" bank is not in the bank list on purpose.
const SANDBOX_FAILING_BANK_CODE = "998";

type DateInput = string | Date;

const partsOf = (date: DateInput, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone: PAYROLL_TIMEZONE,
    ...options,
  }).format(new Date(date));

export const monthKeyOf = (date: DateInput) => {
  const year = partsOf(date, { year: "numeric" });
  const month = partsOf(date, { month: "2-digit" });
  return `${year}-${month}`;
};

export const currentMonthKey = () => monthKeyOf(new Date());

export const monthName = (monthKey: string) => {
  const [year, month] = monthKey.split("-").map(Number);
  return partsOf(new Date(Date.UTC(year, month - 1, 15)), { month: "long" });
};

export const monthLabel = (monthKey: string) =>
  `${monthName(monthKey)} ${monthKey.slice(0, 4)}`;

export const formatDay = (date: DateInput) =>
  partsOf(date, { day: "numeric", month: "short", year: "numeric" });

export const formatShortDay = (date: DateInput) =>
  partsOf(date, { day: "numeric", month: "short" });

export const formatDayTime = (date: DateInput) =>
  partsOf(date, {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });

export const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;

export const listNames = (names: string[]) => {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
};

export const countPeople = (count: number) =>
  `${count} ${count === 1 ? "employee" : "employees"}`;

export type ReadinessIssue = "email" | "bank" | "bank_outdated" | "salary";

export type PayState =
  | { kind: "failed"; payment: ITransaction }
  | { kind: "in_progress"; payment: ITransaction }
  | { kind: "not_ready"; issues: ReadinessIssue[] }
  | { kind: "paid"; on: DateInput }
  | { kind: "ready" };

export interface StaffMember {
  employee: IEmployee;
  state: PayState;
}

export interface ReadinessContext {
  /** Null while the bank list is unknown, so nobody is flagged on a guess. */
  bankCodes: Set<string> | null;
  unfinishedByEmployee: Map<string, ITransaction>;
  /** False until the server says it is moving real money. */
  isLive: boolean;
  minSalary: number;
  maxSalary: number;
}

const isHeldForEmployee = (payment: ITransaction) =>
  payment.status === ITransactionStatus.FAILED &&
  payment.fundsLocation === IFundsLocation.EMPLOYEE_BALANCE;

/** True when a saved bank is no longer one that can be paid, so it has to be picked again. */
export const isBankOutdated = (
  bankCode: string,
  context: Pick<ReadinessContext, "bankCodes" | "isLive">
) => {
  if (!context.bankCodes || context.bankCodes.has(bankCode)) return false;
  return context.isLive || bankCode !== SANDBOX_FAILING_BANK_CODE;
};

const readinessIssues = (
  employee: IEmployee,
  context: ReadinessContext
): ReadinessIssue[] => {
  const issues: ReadinessIssue[] = [];
  const { bank } = employee;

  if (!employee.email) issues.push("email");

  if (!bank) {
    issues.push("bank");
  } else if (isBankOutdated(bank.bank_code, context)) {
    issues.push("bank_outdated");
  }

  if (
    employee.salary < context.minSalary ||
    employee.salary > context.maxSalary
  ) {
    issues.push("salary");
  }

  return issues;
};

export const payStateOf = (
  employee: IEmployee,
  context: ReadinessContext
): PayState => {
  const unfinished = context.unfinishedByEmployee.get(employee._id);
  if (unfinished) {
    return isHeldForEmployee(unfinished)
      ? { kind: "failed", payment: unfinished }
      : { kind: "in_progress", payment: unfinished };
  }

  const issues = readinessIssues(employee, context);
  if (issues.length > 0) return { kind: "not_ready", issues };

  const lastPaid = employee.last_paid_on;
  if (lastPaid && monthKeyOf(lastPaid) === currentMonthKey()) {
    return { kind: "paid", on: lastPaid };
  }

  return { kind: "ready" };
};

export const issueText = (
  issue: ReadinessIssue,
  limits: { minSalary: number; maxSalary: number }
) => {
  switch (issue) {
    case "email":
      return "Needs an email address";
    case "bank":
      return "Needs bank details";
    case "bank_outdated":
      return "Bank needs to be picked again";
    case "salary":
      return `Salary must be between ${formatNaira(limits.minSalary)} and ${formatNaira(limits.maxSalary)}`;
  }
};

export type Tone = "green" | "amber" | "red" | "blue" | "gray";

export interface PaymentDescription {
  label: string;
  tone: Tone;
  /** True while the payment can still change without anyone doing anything. */
  isMoving: boolean;
  needsAction: boolean;
}

export const describePayment = (
  payment: Pick<ITransaction, "status" | "fundsLocation">
): PaymentDescription => {
  const still = { isMoving: false, needsAction: false };

  switch (payment.status) {
    case ITransactionStatus.SUCCESS:
      return { label: "Paid", tone: "green", ...still };
    case ITransactionStatus.REVERSED:
      return { label: "Returned to balance", tone: "gray", ...still };
    case ITransactionStatus.FAILED:
      return payment.fundsLocation === IFundsLocation.EMPLOYEE_BALANCE
        ? { label: "Failed", tone: "red", isMoving: false, needsAction: true }
        : { label: "Not sent", tone: "gray", ...still };
    default: {
      const label =
        payment.fundsLocation === IFundsLocation.IN_TRANSIT
          ? "On its way to the bank"
          : payment.fundsLocation === IFundsLocation.EMPLOYEE_BALANCE
            ? "Sending"
            : "Waiting to send";
      return { label, tone: "blue", isMoving: true, needsAction: false };
    }
  }
};

/** Why a salary did not arrive, without the payment provider's wording. */
export const plainFailureReason = (reason?: string | null) => {
  if (reason && /unavailable|cannot be reached|not supported/i.test(reason)) {
    return "This bank is not accepting payments right now.";
  }
  if (reason && /name|account number|invalid account/i.test(reason)) {
    return "The bank account details do not match.";
  }
  return "The bank did not accept this payment.";
};

const GENERIC_ERROR = "Something went wrong. Please try again.";

const rules: Array<[RegExp, (match: RegExpMatchArray) => string]> = [
  [
    /Insufficient balance: this needs (₦[\d,.]+).*only (₦[\d,.]+) is available/,
    (m) =>
      `There is not enough money in the balance. This payment needs ${m[1]} and ${m[2]} is available.`,
  ],
  [
    /add an email address to the following employees: (.+)$/i,
    (m) => `Add an email address for ${m[1]} first.`,
  ],
  [
    /add bank details to the following employees: (.+)$/i,
    (m) => `Add bank details for ${m[1]} first.`,
  ],
  [
    /salary payment that is not finished: (.+?)\. Wait/,
    (m) =>
      `A salary payment for ${m[1]} is not finished yet. Wait for it, or sort out the failed payment first.`,
  ],
  [
    /pay run key was already used/i,
    () =>
      "This payment was already started with a different list of people. Check the list and try again.",
  ],
  [
    /already being retried or returned/i,
    () => "This payment is already being handled. Give it a moment.",
  ],
  [
    /no failed salary waiting/i,
    () => "This payment has already been sorted out.",
  ],
  [
    /Invalid Account Details/i,
    () =>
      "We could not find this account at that bank. Check the account number and the bank.",
  ],
  [
    /Withdrawals to this bank are currently unavailable/i,
    () =>
      "This bank is not accepting payments right now. Pick the bank again or try later.",
  ],
  [
    /not set up|BACHS_API_KEY/i,
    () => "Salary payments are not switched on yet.",
  ],
  [
    /Bachs|payout|provider/i,
    () =>
      "We could not reach the payment service. Wait a minute and try again.",
  ],
];

/** Turns a server error into a sentence a hospital administrator can act on. */
export const plainError = (
  error: unknown,
  fallback = GENERIC_ERROR
): string => {
  const message = (error as { data?: { message?: string } })?.data?.message;
  if (!message) {
    const isOffline = (error as { status?: string })?.status === "FETCH_ERROR";
    return isOffline
      ? "We could not reach the server. Check your internet connection and try again."
      : fallback;
  }

  for (const [pattern, toPlain] of rules) {
    const match = message.match(pattern);
    if (match) return toPlain(match);
  }

  return message;
};

export const salaryTotal = (staff: StaffMember[]) =>
  staff.reduce((sum, member) => sum + member.employee.salary, 0);
