import { IEmployee } from "../employees/employees.types";
import {
  FundsLocation,
  ITransaction,
  TransactionStatus,
} from "../transactions/transactions.types";
import { escapeHtml, naira, people } from "./format";
import {
  differsFromSalary,
  IPayPlan,
  IPayPlanLine,
  payableLines,
} from "./pay-plan.model";
import type { PlanTotals } from "./pay-plan.service";
import type { StaffChangeOutcome } from "./staff-change.service";
import {
  IStaffChange,
  IStaffChangeItem,
  readyItems,
} from "./staff-change.model";
import type { InlineKeyboard } from "./telegram.client";

const MESSAGE_LIMIT = 3800;
const BUTTON_NAME_LIMIT = 18;
// Past these a message stops being readable in a chat, and Telegram refuses the longest.
const MAX_BLOCKED_ROWS = 20;
const MAX_OFFER_ROWS = 30;
const MAX_RESULT_BUTTON_ROWS = 10;

const andMore = (shown: number, total: number) =>
  total > shown ? [`…and ${total - shown} more`] : [];
const TEST_MODE = "<i>Test mode: no real money moves.</i>";

const bankLine = (line: IPayPlanLine, showFullBank: boolean) => {
  if (!line.bank) return null;
  const number = showFullBank
    ? line.bank.account_number
    : `••${line.bank.account_number.slice(-4)}`;
  const holder = showFullBank ? ` · ${line.bank.account_name}` : "";
  return `${line.bank.bank_name} ${number}${holder}`;
};

const cautionsOf = (line: IPayPlanLine) =>
  line.notes.filter((note) => note.startsWith("⚠️"));

// Only what could be a mistake is shown under a person: a warning, or an amount that is not
// the salary on record. Everything else made the card long to read.
const warningsOf = (line: IPayPlanLine) => [
  ...cautionsOf(line),
  ...(differsFromSalary(line)
    ? [`Salary on record is ${naira(line.salaryOnRecordKobo ?? 0)}`]
    : []),
];

const splitIntoMessages = (blocks: string[]) => {
  const messages: string[] = [];
  let current = "";
  for (const block of blocks) {
    if (current && current.length + block.length + 2 > MESSAGE_LIMIT) {
      messages.push(current);
      current = "";
    }
    current = current ? `${current}\n\n${block}` : block;
  }
  if (current) messages.push(current);
  return messages;
};

const moneyLine = (totals: PlanTotals) => {
  if (totals.shortKobo > 0) {
    return `You don't have enough money to make this payment. Top up at least ${naira(totals.shortKobo)} to continue.`;
  }
  const charges = `${naira(totals.chargesKobo)} bank ${totals.payCount === 1 ? "charge" : "charges"}`;
  return `${charges} · Balance ${naira(totals.availableKobo)}`;
};

const cantPayBlock = (plan: IPayPlan) => {
  const blocked = plan.lines.filter((line) => line.blockedReason);
  if (blocked.length === 0) return null;
  const rows = blocked
    .slice(0, MAX_BLOCKED_ROWS)
    .map(
      (line) =>
        `• ${escapeHtml(line.listedName)}: ${escapeHtml(line.blockedReason ?? "")}`
    );
  return [
    "<b>Can't pay yet</b>",
    ...rows,
    ...andMore(rows.length, blocked.length),
  ].join("\n");
};

/** A longer list goes out as a PDF with a short summary under it. */
export const LONG_PLAN = 5;

export const renderPlanSummary = (plan: IPayPlan, totals: PlanTotals) => {
  const payable = payableLines(plan);
  const count = (label: string, n: number) => (n > 0 ? `${n} ${label}` : null);
  const flags = [
    count(
      "to check ⚠️",
      payable.filter((line) => cautionsOf(line).length > 0).length
    ),
    count("can't be paid yet", plan.lines.length - payable.length),
  ].filter(Boolean);

  return [
    "<b>Here's what I'll send</b>",
    `${people(payable.length)} · ${naira(totals.salariesKobo)}`,
    moneyLine(totals),
    ...(flags.length > 0 ? [flags.join(" · ")] : []),
    "Everyone is listed in the PDF.",
    ...(plan.mode === "sandbox" ? [TEST_MODE] : []),
  ].join("\n");
};

export const renderPlan = (
  plan: IPayPlan,
  totals: PlanTotals,
  options: { showFullBank?: boolean } = {}
): string[] => {
  const payable = payableLines(plan);
  const blocks: string[] = [];

  if (payable.length > 0) {
    blocks.push("<b>Here's what I'll send</b>");
    payable.forEach((line, index) => {
      const number = payable.length > 1 ? `${index + 1}. ` : "";
      const rows = [`${number}${escapeHtml(line.name)} · ${naira(line.amountKobo)}`];
      const bank = bankLine(line, Boolean(options.showFullBank));
      if (bank) rows.push(`    ${escapeHtml(bank)}`);
      warningsOf(line).forEach((note) => rows.push(`    ${escapeHtml(note)}`));
      blocks.push(rows.join("\n"));
    });
  }

  const cantPay = cantPayBlock(plan);
  if (cantPay) blocks.push(cantPay);

  if (payable.length > 0) {
    const sum =
      payable.length > 1
        ? `${people(payable.length)} · ${naira(totals.salariesKobo)}\n`
        : "";
    blocks.push(`${sum}${moneyLine(totals)}`);
  }
  if (plan.mode === "sandbox") blocks.push(TEST_MODE);

  return splitIntoMessages(blocks);
};

export const planButtons = (
  plan: IPayPlan,
  totals: PlanTotals
): InlineKeyboard | undefined => {
  if (totals.payCount === 0) return undefined;
  const cancel = { text: "Cancel", callback_data: `cancel:${plan._id}` };
  if (totals.shortKobo > 0) return [[cancel]];

  // The amount on the button is what the people receive. The charge is on the card.
  const amount = naira(totals.salariesKobo);
  return [
    [
      {
        text:
          totals.payCount === 1
            ? `Pay ${amount}`
            : `Pay ${amount} to ${people(totals.payCount)}`,
        callback_data: `pay:${plan._id}`,
      },
    ],
    [cancel],
  ];
};

type PaidTransaction = ITransaction & { employee: IEmployee };

export interface PlanProgress {
  total: number;
  pending: number;
  paid: PaidTransaction[];
  held: PaidTransaction[];
  notSent: PaidTransaction[];
  returned: PaidTransaction[];
}

export const progressOf = (transactions: PaidTransaction[]): PlanProgress => {
  const withStatus = (status: TransactionStatus) =>
    transactions.filter((tx) => tx.status === status);
  const failed = withStatus(TransactionStatus.FAILED);
  const isHeld = (tx: PaidTransaction) =>
    tx.fundsLocation === FundsLocation.EMPLOYEE_BALANCE;

  return {
    total: transactions.length,
    pending: withStatus(TransactionStatus.PENDING).length,
    paid: withStatus(TransactionStatus.SUCCESS),
    held: failed.filter(isHeld),
    notSent: failed.filter((tx) => !isHeld(tx)),
    returned: withStatus(TransactionStatus.REVERSED),
  };
};

export const SENDING = "Sending now…";

export const renderProgress = (progress: PlanProgress) =>
  progress.total === 1
    ? SENDING
    : `Sending… ${progress.total - progress.pending} of ${progress.total} done`;

const failureLine = (tx: PaidTransaction) => {
  const reason = (tx.providerMeta.failureReason || "The bank turned it down").replace(
    /\.$/,
    ""
  );
  return `${escapeHtml(tx.employee.name)}'s ${naira(tx.amountInKobo)} didn't go through. ${escapeHtml(reason)}.`;
};

/** One message, or several when many payments failed. */
export const renderResult = (progress: PlanProgress): string[] => {
  const rows: string[] = [];
  const failures = [...progress.held, ...progress.notSent];

  if (progress.paid.length === progress.total) {
    const [only] = progress.paid;
    rows.push(
      progress.total === 1
        ? `Done. ${naira(only.amountInKobo)} has reached ${escapeHtml(only.employee.name)}.`
        : `Done. ${progress.total === 2 ? "Both" : `All ${progress.total}`} have been paid.`
    );
  } else if (progress.paid.length > 0 || progress.total > failures.length) {
    rows.push(`${progress.paid.length} of ${progress.total} have been paid.`);
  }

  failures.forEach((tx) => rows.push(failureLine(tx)));
  progress.returned.forEach((tx) =>
    rows.push(
      `${escapeHtml(tx.employee.name)}'s ${naira(tx.amountInKobo)} is back in your balance.`
    )
  );
  if (progress.held.length > MAX_RESULT_BUTTON_ROWS) {
    rows.push(
      `The buttons below are for the first ${MAX_RESULT_BUTTON_ROWS}. The rest follow as you deal with these, or use the portal.`
    );
  }

  const messages: string[] = [];
  let current = "";
  for (const row of rows) {
    if (current && current.length + row.length + 1 > MESSAGE_LIMIT) {
      messages.push(current);
      current = "";
    }
    current = current ? `${current}\n${row}` : row;
  }
  if (current) messages.push(current);
  return messages;
};

/** "Cancel" on a failed salary brings the money back to the balance. */
export const resultButtons = (progress: PlanProgress): InlineKeyboard | undefined => {
  if (progress.held.length === 0) return undefined;
  const isOnlyOne = progress.held.length === 1;
  return progress.held.slice(0, MAX_RESULT_BUTTON_ROWS).map((tx) => {
    const who = isOnlyOne ? "" : `: ${tx.employee.name.slice(0, BUTTON_NAME_LIMIT)}`;
    return [
      { text: `Try again${who}`, callback_data: `retry:${tx._id}` },
      { text: `Cancel${who}`, callback_data: `return:${tx._id}` },
    ];
  });
};

const salaryText = (salary: number) => naira(Math.round(salary * 100));

const staffRows = (item: IStaffChangeItem) => {
  const name = escapeHtml(item.name);
  if (item.action === "remove") return [`Remove ${name} from your staff list`];

  const { set } = item;
  const details: string[] = [];
  if (set.name) details.push(`Name: ${escapeHtml(set.name)}`);
  if (set.salary !== undefined) {
    details.push(
      item.salaryBefore !== null && item.action === "update"
        ? `Salary: ${salaryText(item.salaryBefore)} → ${salaryText(set.salary)}`
        : `Salary: ${salaryText(set.salary)}`
    );
  }
  if (set.position) details.push(`Position: ${escapeHtml(set.position)}`);
  if (set.email) details.push(`Email: ${escapeHtml(set.email)}`);
  if (set.bank) {
    details.push(
      escapeHtml(
        `Bank: ${set.bank.bank_name} ${set.bank.account_number} · ${set.bank.account_name}`
      )
    );
  }
  item.notes.forEach((note) => details.push(escapeHtml(note)));

  const title = item.action === "add" ? `Add ${name}` : `Change ${name}`;
  return [title, ...details.map((detail) => `    ${detail}`)];
};

export const renderStaffChange = (change: IStaffChange): string[] => {
  const ready = readyItems(change);
  const blocked = change.items.filter((item) => item.blockedReason);

  const blocks: string[] = [];
  if (ready.length > 0) {
    blocks.push("<b>Here's what I'll change</b>");
    ready.forEach((item) => blocks.push(staffRows(item).join("\n")));
  }
  if (blocked.length > 0) {
    const rows = blocked.map(
      (item) => `• ${escapeHtml(item.name)}: ${escapeHtml(item.blockedReason ?? "")}`
    );
    blocks.push(`<b>Can't do yet</b>\n${rows.join("\n")}`);
  }
  return splitIntoMessages(blocks);
};

export const staffChangeButtons = (change: IStaffChange): InlineKeyboard | undefined => {
  const ready = readyItems(change);
  if (ready.length === 0) return undefined;
  const isOneRemoval = ready.length === 1 && ready[0].action === "remove";
  return [
    [
      {
        text: isOneRemoval ? "Yes, remove" : "Yes, go ahead",
        callback_data: `staff:${change._id}`,
      },
    ],
    [{ text: "Cancel", callback_data: `staffcancel:${change._id}` }],
  ];
};

export const renderSalaryOffer = (lines: IPayPlanLine[]) => {
  if (lines.length === 1) {
    const [line] = lines;
    return `${escapeHtml(line.name)} was paid ${naira(line.amountKobo)}, but the salary on record is ${naira(line.salaryOnRecordKobo ?? 0)}. Would you like to update it?`;
  }
  const rows = [
    ...lines
      .slice(0, MAX_OFFER_ROWS)
      .map(
        (line) =>
          `${escapeHtml(line.name)}: paid ${naira(line.amountKobo)}, salary ${naira(line.salaryOnRecordKobo ?? 0)}`
      ),
    ...andMore(MAX_OFFER_ROWS, lines.length),
  ];
  return `These were paid a different amount from their salary on record:\n${rows.join("\n")}\nWould you like to update their salaries? Tap below for all of them, or tell me which ones.`;
};

export const salaryOfferButtons = (planId: unknown, count: number): InlineKeyboard => [
  [
    {
      text: count === 1 ? "Yes, update" : "Update all",
      callback_data: `setsalary:${planId}`,
    },
    { text: "No", callback_data: `nosalary:${planId}` },
  ],
];

export const renderSalariesUpdated = (lines: IPayPlanLine[]) =>
  lines.length === 1
    ? `Done. ${escapeHtml(lines[0].name)}'s salary is now ${naira(lines[0].amountKobo)}.`
    : lines.length > 1
      ? `Done. ${lines.length} salaries updated.`
      : "There was nothing left to update.";

export const renderAddOffer = (names: string[]) =>
  names.length === 1
    ? `Would you like to add ${escapeHtml(names[0])} to your staff list?`
    : `Would you like to add these ${names.length} people to your staff list?\n${[
        ...names.slice(0, MAX_OFFER_ROWS).map(escapeHtml),
        ...andMore(MAX_OFFER_ROWS, names.length),
      ].join("\n")}`;

/** New staff start at what they were just paid, so the figure is said out loud. */
export const renderAdded = (added: { name: string; salaryKobo: number }[]) => {
  if (added.length === 0) return "They are already on your staff list.";
  if (added.length === 1) {
    const [person] = added;
    return `Done. ${escapeHtml(person.name)} has been added, with ${naira(person.salaryKobo)} as the salary on record. Tell me if that should be different.`;
  }
  return `Done. ${added.length} people have been added, each with what they were just paid as the salary on record. Tell me if any should be different.`;
};

export const addOfferButtons = (planId: unknown): InlineKeyboard => [
  [
    { text: "Yes, add", callback_data: `addstaff:${planId}` },
    { text: "No", callback_data: `nostaff:${planId}` },
  ],
];

export const renderStaffDone = ({ done, notDone }: StaffChangeOutcome) => {
  const outcome = {
    add: "has been added",
    update: "has been updated",
    remove: "is off the list",
  } as const;
  const lines = done.map(
    // A removal is stored with no `set` at all: Mongoose drops the empty object.
    (item) => `${item.set?.name ?? item.name} ${outcome[item.action]}.`
  );
  const problems = notDone.map(
    ({ name, reason }) => `${name} was not changed: ${reason.replace(/\.$/, "")}.`
  );
  const said =
    lines.length === 0 ? [] : lines.length === 1 ? [`Done. ${lines[0]}`] : ["Done.", ...lines];
  return [...said, ...problems].join("\n");
};
