import { IEmployee } from "../employees/employees.types";
import {
  FundsLocation,
  ITransaction,
  TransactionStatus,
} from "../transactions/transactions.types";
import { escapeHtml, naira, people } from "./format";
import { IPayPlan, IPayPlanLine, payableLines } from "./pay-plan.model";
import type { PlanTotals } from "./pay-plan.service";
import type { InlineKeyboard } from "./telegram.client";

const MESSAGE_LIMIT = 3800;
const BUTTON_NAME_LIMIT = 18;

const bankLine = (line: IPayPlanLine, showFullBank: boolean) => {
  if (!line.bank) return null;
  const number = showFullBank
    ? line.bank.account_number
    : `••${line.bank.account_number.slice(-4)}`;
  const holder = showFullBank ? ` · ${line.bank.account_name}` : "";
  return `${line.bank.bank_name} ${number}${holder}`;
};

const recordNotes = (line: IPayPlanLine) => {
  const notes: string[] = [];
  if (line.isNewPerson) notes.push("New: will be added to employees");
  if (
    line.salaryOnRecordKobo !== null &&
    line.salaryOnRecordKobo !== line.amountKobo
  ) {
    notes.push(`Salary on record changes from ${naira(line.salaryOnRecordKobo)}`);
  }
  if (line.bankChanged) notes.push("Bank details on record will be replaced");
  return [...notes, ...line.notes];
};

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

export const renderPlan = (
  plan: IPayPlan,
  totals: PlanTotals,
  options: { showFullBank?: boolean } = {}
): string[] => {
  const payable = payableLines(plan);
  const blocked = plan.lines.filter((line) => line.blockedReason);

  const blocks = [`<b>Pay plan</b> · ${people(payable.length)}`];

  payable.forEach((line, index) => {
    const rows = [
      `${index + 1}. <b>${escapeHtml(line.name)}</b> — ${naira(line.amountKobo)}`,
    ];
    const bank = bankLine(line, Boolean(options.showFullBank));
    if (bank) rows.push(`    ${escapeHtml(bank)}`);
    recordNotes(line).forEach((note) => rows.push(`    • ${escapeHtml(note)}`));
    blocks.push(rows.join("\n"));
  });

  if (blocked.length > 0) {
    const rows = blocked.map(
      (line) =>
        `• ${escapeHtml(line.listedName)} (${naira(line.amountKobo)}): ${escapeHtml(line.blockedReason ?? "")}`
    );
    blocks.push(
      `<b>Cannot pay ${people(blocked.length)}</b>\n${rows.join("\n")}`
    );
  }

  if (payable.length > 0) {
    const balance =
      totals.shortKobo > 0
        ? `Balance ${naira(totals.availableKobo)} — ⚠️ short by ${naira(totals.shortKobo)}`
        : `Balance ${naira(totals.availableKobo)} — ✅ enough`;
    blocks.push(
      [
        `Salaries ${naira(totals.salariesKobo)}`,
        `Bank charges ${naira(totals.chargesKobo)}`,
        `<b>Total ${naira(totals.totalKobo)}</b>`,
        balance,
      ].join("\n")
    );
  }

  if (plan.mode === "sandbox") {
    blocks.push("<i>Test mode: no real money moves.</i>");
  }

  return splitIntoMessages(blocks);
};

export const planButtons = (
  plan: IPayPlan,
  totals: PlanTotals
): InlineKeyboard | undefined => {
  if (totals.payCount === 0) return undefined;
  const cancel = { text: "Cancel", callback_data: `cancel:${plan._id}` };
  if (totals.shortKobo > 0) return [[cancel]];

  return [
    [
      {
        text: `✅ Pay ${naira(totals.totalKobo)} to ${people(totals.payCount)}`,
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

export const renderProgress = (progress: PlanProgress) => {
  const done = progress.total - progress.pending;
  return `⏳ Paying ${people(progress.total)}… ${done} of ${progress.total} done`;
};

const failureLine = (tx: PaidTransaction, ending: string) => {
  const reason = (tx.providerMeta.failureReason || "The bank refused it").replace(
    /\.$/,
    ""
  );
  return `❌ <b>${escapeHtml(tx.employee.name)}</b> ${naira(tx.amountInKobo)} — ${escapeHtml(reason)}. ${ending}`;
};

export const renderResult = (progress: PlanProgress) => {
  const paidKobo = progress.paid.reduce((sum, tx) => sum + tx.amountInKobo, 0);
  const rows: string[] = [];

  if (progress.paid.length === progress.total) {
    const who =
      progress.total === 1
        ? `${escapeHtml(progress.paid[0].employee.name)} paid`
        : `All ${people(progress.total)} paid`;
    rows.push(`✅ <b>${who}</b> · ${naira(paidKobo)}`);
  } else {
    rows.push(
      `<b>Paid ${progress.paid.length} of ${progress.total}</b> · ${naira(paidKobo)}`
    );
  }

  progress.held.forEach((tx) =>
    rows.push(
      failureLine(tx, "The money is held for them: pay again or return it.")
    )
  );
  progress.notSent.forEach((tx) =>
    rows.push(failureLine(tx, "Nothing left the balance."))
  );
  progress.returned.forEach((tx) =>
    rows.push(
      `↩️ ${escapeHtml(tx.employee.name)} ${naira(tx.amountInKobo)} — returned to the balance`
    )
  );

  return rows.join("\n");
};

export const resultButtons = (progress: PlanProgress): InlineKeyboard | undefined => {
  if (progress.held.length === 0) return undefined;
  return progress.held.map((tx) => {
    const name = tx.employee.name.slice(0, BUTTON_NAME_LIMIT);
    return [
      { text: `Pay again: ${name}`, callback_data: `retry:${tx._id}` },
      { text: `Return: ${name}`, callback_data: `return:${tx._id}` },
    ];
  });
};
