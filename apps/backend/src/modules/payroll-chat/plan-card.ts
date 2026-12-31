import { IEmployee } from "../employees/employees.types";
import {
  FundsLocation,
  ITransaction,
  TransactionStatus,
} from "../transactions/transactions.types";
import { dayText, escapeHtml, naira, people, timeParts, whenText } from "./format";

export { whenText };
import {
  ALSO_SCHEDULED,
  ONE_NAME_ONLY,
  HARD_TO_READ,
  HELD_UNDER,
  isCaution,
  LISTED_TWICE,
  NOT_ON_RECORD,
  PAID_TODAY,
} from "./notes";
import {
  differsFromSalary,
  IPayPlan,
  IPayPlanLine,
  payableLines,
} from "./pay-plan.model";
import { DAILY_LIMIT_KOBO } from "./pay-plan.service";
import type { PaidSince, PlanTotals, SplitPart } from "./pay-plan.service";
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

const cautionsOf = (line: IPayPlanLine) => line.notes.filter(isCaution);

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

const whenShort = (date: Date) => {
  const { day, time } = timeParts(date, "short");
  return `${day}, ${time}`;
};

const everySo = (plan: IPayPlan) => (plan.repeat === "weekly" ? "every week" : "every month");

/** "on Friday 2 January at 9:00 am", or "every month, starting Friday 2 January at 9:00 am". */
const onWhen = (plan: IPayPlan) => {
  const when = whenText(plan.sendAt ?? new Date());
  if (!plan.repeat) return `on ${when}`;
  // A repeat with no end is said to have none, so "for three weeks" is never taken as read.
  return plan.repeatTimes
    ? `${everySo(plan)}, ${plan.repeatTimes} times, starting ${when}`
    : `${everySo(plan)} until you stop it, starting ${when}`;
};

const heading = (plan: IPayPlan) =>
  plan.sendAt ? `Here's what I'll send ${onWhen(plan)}` : "Here's what I'll send";

const toWhom = (plan: IPayPlan) => {
  const payable = payableLines(plan);
  const sumKobo = payable.reduce((sum, line) => sum + line.amountKobo, 0);
  const who = payable.length === 1 ? payable[0].name : people(payable.length);
  return `${naira(sumKobo)} to ${escapeHtml(who)}`;
};

export const renderScheduled = (plan: IPayPlan) =>
  `Scheduled. I'll send ${toWhom(plan)} ${onWhen(plan)}.`;

export const renderMoved = (plan: IPayPlan) =>
  plan.repeat
    ? `Done. I'll send ${toWhom(plan)} on ${whenText(plan.sendAt ?? new Date())}, and ${everySo(plan)} from then.`
    : `Done. I'll send ${toWhom(plan)} on ${whenText(plan.sendAt ?? new Date())}.`;

export const renderMoveQuestion = (plan: IPayPlan, to: Date) =>
  [
    "<b>Move this payment?</b>",
    toWhom(plan),
    `From ${whenText(plan.sendAt ?? new Date())}`,
    `To ${whenText(to)}`,
    ...(plan.repeat ? [`It then repeats ${everySo(plan)} from the new day.`] : []),
  ].join("\n");

// The new time rides in the button itself, so nothing is stored until the tap.
export const moveButtons = (plan: IPayPlan, to: Date): InlineKeyboard => [
  [
    {
      text: "Yes, move it",
      callback_data: `move:${plan._id}:${Math.round(to.getTime() / 60_000)}`,
    },
    { text: "Leave it", callback_data: `nomove:${plan._id}` },
  ],
];

export const renderSkipped = (plan: IPayPlan, skipped: Date) =>
  `Okay, I'll skip ${timeParts(skipped, "long").day}. The next one is on ${whenText(plan.sendAt ?? new Date())}.`;

/** How many of a counted repeat are still to go, the coming one included. Null: no end set. */
const stillToGo = (plan: IPayPlan) =>
  plan.repeat && plan.repeatTimes ? plan.repeatTimes - (plan.occurrence ?? 0) : null;

/** Who is not being paid from a scheduled payment this time, and why. */
export const renderLeftOut = (plan: IPayPlan) =>
  plan.lines
    .filter((line) => line.blockedReason)
    .slice(0, MAX_BLOCKED_ROWS)
    .map((line) => escapeHtml(`Left out this time: ${line.name}. ${line.blockedReason}.`));

export const renderStoppedLater = () =>
  "Okay, stopped. Nothing more will be sent after the one that has already gone out.";

export const renderAlreadyGone = (next: IPayPlan) =>
  `That one has already gone out. The next one is on ${whenText(next.sendAt ?? new Date())}.`;

/** Said about an hour before a scheduled payment goes out. */
export const renderReminder = (plan: IPayPlan, totals: PlanTotals, paid: PaidSince[] = []) => {
  const { time } = timeParts(plan.sendAt ?? new Date(), "long");
  const left = stillToGo(plan);
  const cautions = payableLines(plan).flatMap((line) =>
    cautionsOf(line).map((note) => `${line.name}: ${note.replace(/^⚠️\s*/, "")}`)
  );
  return [
    `Reminder: at ${time} I'll send ${toWhom(plan)}${plan.repeat ? `, as I do ${everySo(plan)}` : ""}.${left === 1 ? " This is the last one." : ""}`,
    ...paid
      .slice(0, MAX_BLOCKED_ROWS)
      .map((one) =>
        escapeHtml(
          `⚠️ ${one.name} was already paid ${naira(one.amountKobo)} on ${dayText(one.paidAt)}, so I'll ask before sending this.`
        )
      ),
    ...(totals.overLimitKobo > 0
      ? [`${overLimitLine(totals, plan)} It won't be sent unless that changes.`]
      : totals.shortKobo > 0
        ? [`Top up at least ${naira(totals.shortKobo)} before then, or it won't be sent.`]
        : []),
    ...renderLeftOut(plan),
    ...cautions.slice(0, MAX_BLOCKED_ROWS).map((caution) => escapeHtml(`⚠️ ${caution}.`)),
  ].join("\n");
};

export const renderScheduledItem = (plan: IPayPlan, scheduledBy?: string) => {
  const names = payableLines(plan).map((line) => line.name);
  const listed =
    names.length > 1
      ? `\n${escapeHtml([...names.slice(0, 5), ...andMore(5, names.length)].join(", "))}`
      : "";
  const title = plan.repeat
    ? `${startOfSentence(everySo(plan))}, next on ${whenText(plan.sendAt ?? new Date())}`
    : `Scheduled for ${whenText(plan.sendAt ?? new Date())}`;
  const left = stillToGo(plan);
  const more = left === null ? "" : left === 1 ? "\nThis is the last one." : `\n${left} still to go.`;
  const by = scheduledBy ? `\nScheduled by ${escapeHtml(scheduledBy)}` : "";
  return `<b>${title}</b>\n${toWhom(plan)}${listed}${more}${by}`;
};

export const renderUnscheduled = (plan: IPayPlan) =>
  plan.repeat
    ? "Okay, stopped. Nothing more will be sent from this one."
    : `Okay, cancelled. Nothing will be sent on ${whenText(plan.sendAt ?? new Date())}.`;

export const scheduledButtons = (plan: IPayPlan): InlineKeyboard =>
  plan.repeat
    ? [
        [
          { text: "Skip this one", callback_data: `skip:${plan._id}` },
          { text: "Stop repeating", callback_data: `unschedule:${plan._id}` },
        ],
      ]
    : [[{ text: "Cancel it", callback_data: `unschedule:${plan._id}` }]];

export const shortfallLine = (shortKobo: number) =>
  `You don't have enough money to make this payment. Top up at least ${naira(shortKobo)} to continue.`;

/** Said when a request would take the day past what can leave the account in one day. */
export const overLimitLine = (totals: PlanTotals, plan: Pick<IPayPlan, "sendAt">) => {
  const limit = naira(DAILY_LIMIT_KOBO);
  const used = naira(totals.usedOfLimitKobo);
  const left = naira(Math.max(0, DAILY_LIMIT_KOBO - totals.usedOfLimitKobo));
  if (totals.totalKobo > DAILY_LIMIT_KOBO) {
    return `This is more than the ${limit} that can go out in one day, so I can't send it in one go.`;
  }
  return plan.sendAt
    ? `This goes over the ${limit} daily limit: ${used} is already set to go out that day, which leaves ${left}.`
    : `This goes over today's ${limit} limit: ${used} has gone out today, which leaves ${left}.`;
};

const sumOf = (lines: IPayPlanLine[]) => lines.reduce((sum, line) => sum + line.amountKobo, 0);

/** The offer to spread a plan that is over the limit across days, in list order. */
const splitOffer = (split: SplitPart[]) => {
  if (split.length === 1) {
    return `I can send it on ${whenText(split[0].sendAt ?? new Date())} instead.`;
  }
  const rows = split.map((part, index) => {
    const when = part.sendAt ? startOfSentence(whenText(part.sendAt)) : "Now";
    const ordinal = index === 0 ? "the first" : "the next";
    const who =
      part.lines.length === 1 ? `${ordinal} person` : `${ordinal} ${people(part.lines.length)}`;
    return `• ${when}: ${who} · ${naira(sumOf(part.lines))}`;
  });
  return ["I can split it for you:", ...rows].join("\n");
};

const moneyLine = (totals: PlanTotals, plan: IPayPlan) => {
  if (totals.overLimitKobo > 0) {
    const offer = totals.split ? `\n\n${splitOffer(totals.split)}` : "";
    return `${overLimitLine(totals, plan)}${offer}`;
  }
  if (totals.shortKobo > 0 && !plan.sendAt) return shortfallLine(totals.shortKobo);
  const charges = `${naira(totals.chargesKobo)} bank ${totals.payCount === 1 ? "charge" : "charges"}`;
  // A payment for later can be approved before the money is in, so it is a reminder here.
  return totals.shortKobo > 0
    ? `${charges} · Balance today ${naira(totals.availableKobo)}\nTop up at least ${naira(totals.shortKobo)} before then, or it won't be sent.`
    : `${charges} · Balance ${naira(totals.availableKobo)}`;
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

const startOfSentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const midSentence = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

const cautionOf = (line: IPayPlanLine, note: string) => {
  const name = line.name;
  if (note.startsWith(NOT_ON_RECORD)) {
    return `this isn't the account I have for ${name}. If you pay, it replaces the one on record. Is the new account right?`;
  }
  if (note.startsWith(HELD_UNDER)) {
    return `the bank has this account under ${note.slice(HELD_UNDER.length)}, not ${name}. Is it the right account?`;
  }
  if (note.startsWith(ALSO_SCHEDULED)) {
    return `${name} is also scheduled to get ${note.slice(ALSO_SCHEDULED.length)}. Both will be sent unless you cancel one.`;
  }
  if (note.startsWith(PAID_TODAY) && note.includes(" on ")) {
    return `${name} was already paid ${naira(line.amountKobo)}${note.slice(note.indexOf(" on "))}, after this was scheduled. Is this a second payment?`;
  }
  if (note.startsWith(PAID_TODAY) && note.endsWith("today")) {
    return `${name} was already paid ${naira(line.amountKobo)} today. Is this a second payment?`;
  }
  if (note.startsWith(ONE_NAME_ONLY)) {
    return `I only had "${note.slice(ONE_NAME_ONLY.length)}" to go on, and took that to be ${name}. Is that who you mean?`;
  }
  if (note.startsWith(HARD_TO_READ)) {
    return `I wasn't sure about ${name}'s row (${note.slice(HARD_TO_READ.length)}). Is it right?`;
  }
  return `for ${name}, ${midSentence(note.replace(/^⚠️\s*/, "").replace(/\.$/, ""))}.`;
};

/**
 * What the system says under a card when a person on it carries a warning. Said by the
 * system in fixed words, so a changed account or a repeat is raised the same way every time.
 */
export const renderCautions = (plan: IPayPlan): string | null => {
  const raised = payableLines(plan).flatMap((line) =>
    cautionsOf(line)
      .filter((note) => note !== LISTED_TWICE)
      .map((note) => ({ note, words: cautionOf(line, note) }))
  );
  const said = raised.map(({ words }) => words);
  if (said.length === 0) return null;
  if (said.length === 1) {
    // A name taken from one word is a plain question, asked without the lead-in.
    const isNameQuestion = raised[0].note.startsWith(ONE_NAME_ONLY);
    return escapeHtml(isNameQuestion ? said[0] : `One thing before you pay: ${said[0]}`);
  }
  const shown = said.slice(0, MAX_BLOCKED_ROWS).map((words) => `• ${startOfSentence(words)}`);
  return escapeHtml(
    ["A few things to check before you pay:", ...shown, ...andMore(shown.length, said.length)].join(
      "\n"
    )
  );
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
    `<b>${heading(plan)}</b>`,
    `${people(payable.length)} · ${naira(totals.salariesKobo)}`,
    moneyLine(totals, plan),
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
    blocks.push(`<b>${heading(plan)}</b>`);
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
    blocks.push(`${sum}${moneyLine(totals, plan)}`);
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
  if (totals.overLimitKobo > 0) {
    if (!totals.split) return [[cancel]];
    const [first] = totals.split;
    const accept = first.sendAt
      ? totals.split.length === 1
        ? `Schedule for ${whenShort(first.sendAt)}`
        : "Schedule it like this"
      : `Pay ${naira(sumOf(first.lines))} now, schedule the rest`;
    return [[{ text: accept, callback_data: `split:${plan._id}` }], [cancel]];
  }
  if (plan.sendAt) {
    return [
      [
        {
          text: plan.repeat
            ? `Schedule ${everySo(plan)}`
            : `Schedule for ${whenShort(plan.sendAt)}`,
          callback_data: `schedule:${plan._id}`,
        },
      ],
      [cancel],
    ];
  }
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

const wasTriedAgain = (tx: PaidTransaction) => (tx.providerMeta.payoutAttempt ?? 1) > 1;

// What the pay code records when the bank gives no reason of its own.
const NO_REASON_GIVEN = /^we couldn't send this payout/i;

const failureLine = (tx: PaidTransaction) => {
  const given = (tx.providerMeta.failureReason ?? "").trim().replace(/\.$/, "");
  const reason = given && !NO_REASON_GIVEN.test(given) ? ` ${escapeHtml(given)}.` : "";
  const outcome = wasTriedAgain(tx) ? "still didn't go through" : "didn't go through";
  return `${escapeHtml(tx.employee.name)}'s ${naira(tx.amountInKobo)} ${outcome}.${reason}`;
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
  } else if (progress.paid.length > 0 && !failures.some(wasTriedAgain)) {
    const count = progress.paid.length;
    rows.push(`${count} of ${progress.total} ${count === 1 ? "has" : "have"} been paid.`);
  }

  // After a second try that failed, that one is said first and the rest only as waiting.
  const triedAgain = failures.filter(wasTriedAgain);
  triedAgain.forEach((tx) => rows.push(failureLine(tx)));
  failures
    .filter((tx) => !wasTriedAgain(tx))
    .forEach((tx) =>
      rows.push(
        triedAgain.length > 0
          ? `${escapeHtml(tx.employee.name)}'s ${naira(tx.amountInKobo)} is still waiting too.`
          : failureLine(tx)
      )
    );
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
  const areAllRemovals = ready.every((item) => item.action === "remove");
  return [
    [
      {
        // Says how many people one tap takes off the list.
        text: !areAllRemovals
          ? "Yes, go ahead"
          : ready.length === 1
            ? "Yes, remove"
            : `Yes, remove all ${ready.length}`,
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
    remove: "is off your staff list",
  } as const;
  const lines = done.map((item) => {
    // A removal is stored with no `set` at all: Mongoose drops the empty object.
    const set = item.set ?? {};
    const name = set.name ?? item.name;
    const isOnlySalary =
      item.action === "update" && set.salary !== undefined && Object.keys(set).length === 1;
    return isOnlySalary
      ? `${name}'s salary is now ${salaryText(set.salary!)}.`
      : `${name} ${outcome[item.action]}.`;
  });
  const problems = notDone.map(
    ({ name, reason }) => `${name} was not changed: ${reason.replace(/\.$/, "")}.`
  );
  const said =
    lines.length === 0 ? [] : lines.length === 1 ? [`Done. ${lines[0]}`] : ["Done.", ...lines];
  return [...said, ...problems].join("\n");
};
