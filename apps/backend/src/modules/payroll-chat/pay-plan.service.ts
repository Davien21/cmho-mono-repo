import mongoose from "mongoose";
import bachsClient from "../../lib/bachs";
import { ETransferType } from "../../lib/interfaces";
import { BadRequestError } from "../../config/errors";
import { koboToNaira, nairaToKobo } from "../../utils/money";
import banksService from "../banks/banks.service";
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
import { naira } from "./format";
import { matchBank, matchEmployee, isSameName, namesOverlap } from "./matching";
import {
  differsFromSalary,
  IPayPlan,
  IPayPlanLine,
  PayPlan,
  PayPlanStatus,
  payableLines,
} from "./pay-plan.model";

const { Types } = mongoose;

const PLAN_LIFETIME_MS = 60 * 60 * 1000;
const STALE_START_MS = 2 * 60 * 1000;
const PAYEE_POSITION = "Payee";
const STAFF_POSITION = "Staff";

export interface ChatContext {
  chatId: number;
  userId: number;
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
}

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

const paidByEmployee = async (
  when: string | { $gte: Date },
  statuses: TransactionStatus[]
) => {
  const createdAt = typeof when === "string" ? monthRange(when) : when;
  const rows = await Transaction.aggregate<{ _id: unknown; kobo: number }>([
    { $match: { createdAt, status: { $in: statuses } } },
    { $group: { _id: "$employee", kobo: { $sum: "$amountInKobo" } } },
  ]);
  return new Map(rows.map((row) => [String(row._id), row.kobo]));
};

class PayPlanService {
  async totals(plan: Pick<IPayPlan, "lines">): Promise<PlanTotals> {
    const lines = payableLines(plan);
    const salariesKobo = lines.reduce((sum, line) => sum + line.amountKobo, 0);
    const chargesKobo = PAYOUT_FEE_KOBO * lines.length;
    const { availableKobo } = await freshBalance();
    const totalKobo = salariesKobo + chargesKobo;

    return {
      payCount: lines.length,
      blockedCount: plan.lines.length - lines.length,
      salariesKobo,
      chargesKobo,
      totalKobo,
      availableKobo,
      shortKobo: Math.max(0, totalKobo - availableKobo),
    };
  }

  private async resolveListedBank(
    person: ListedPerson
  ): Promise<{ bank: IEmployeeBank } | { problem: string }> {
    const accountNumber = person.accountNumber ?? "";
    if (!/^\d{10}$/.test(accountNumber)) {
      return { problem: `Account number ${accountNumber} is not 10 digits` };
    }
    if (!person.bankName) {
      return { problem: "The list has an account number but no bank name" };
    }

    const banks = await banksService.getNigerianBanks();
    const match = matchBank(person.bankName, banks);
    if (match.kind === "unclear") {
      const closest = match.suggestions.map((bank) => bank.name).join(", ");
      return {
        problem: closest
          ? `Bank "${person.bankName}" is not clear. Closest: ${closest}`
          : `Bank "${person.bankName}" was not recognised`,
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
      };
    } catch {
      return {
        problem: `${match.bank.name} could not confirm account ${accountNumber}`,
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
    readerSaysThousands = false
  ): Promise<IPayPlanLine[]> {
    const mode = bachsClient.mode;
    const [employees, unfinished, paidToday] = await Promise.all([
      Employee.find({ isDeleted: { $ne: true } }).lean<IEmployee[]>(),
      transactionsService.getUnfinishedPayments(mode),
      paidByEmployee(todayRange(), [
        TransactionStatus.SUCCESS,
        TransactionStatus.PENDING,
      ]),
    ]);
    const unfinishedIds = new Set(
      unfinished.map((tx) => String((tx.employee as any)?._id ?? tx.employee))
    );
    const byId = new Map(employees.map((e) => [String(e._id), e]));
    const seen = new Set<string>();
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
        return {
          written: person.written ?? 0,
          salaryOnRecord: match.kind === "found" ? match.employee.salary : null,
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
        notes: person.doubt ? [`⚠️ Hard to read, please check: ${person.doubt}`] : [],
        blockedReason: null,
      };
      lines.push(line);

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
        const names = match.candidates.map((e) => e.name).join(", ");
        block(`More than one person matches: ${names}. Say which one.`);
        return;
      }

      const employee = match.kind === "found" ? match.employee : null;
      if (employee) {
        line.employee = employee._id;
        line.name = employee.name;
        line.email = employee.email || line.email;
        line.onStaffList = !employee.isPayee;
        line.salaryOnRecordKobo = nairaToKobo(employee.salary);
      } else {
        line.isNewPerson = true;
      }

      if (!employee && !person.name && !person.accountNumber) {
        block("No name and no account number");
        return;
      }

      const key = employee
        ? String(employee._id)
        : `${nameKey(person.name)}:${person.accountNumber ?? ""}`;
      if (seen.has(key)) {
        block("Listed twice");
        return;
      }
      seen.add(key);

      const hasListedBank = Boolean(person.accountNumber);
      const isBankOnRecord =
        employee?.bank?.account_number === person.accountNumber;

      if (hasListedBank && !isBankOnRecord) {
        const resolved = await this.resolveListedBank(person);
        if ("problem" in resolved) {
          block(resolved.problem);
        } else {
          line.bank = resolved.bank;
          line.bankChanged = Boolean(employee?.bank);
          if (line.bankChanged) {
            line.notes.push(
              "⚠️ A different account from the one on record, which will be replaced"
            );
          }
          if (!person.name && !employee) {
            line.name = resolved.bank.account_name;
          } else if (!namesOverlap(resolved.bank.account_name, line.name)) {
            line.notes.push(
              `⚠️ The bank has this account under ${resolved.bank.account_name}`
            );
          }
        }
      } else if (employee?.bank) {
        line.bank = employee.bank;
      } else {
        block(
          employee
            ? "No bank details on record"
            : "Not on your staff list, and no bank details given"
        );
      }

      if (!employee) return;

      const id = String(employee._id);
      if (unfinishedIds.has(id)) {
        block("Has a salary payment that is not finished yet");
      }
      // The one repeat worth stopping for: the same list sent twice in a day.
      if (paidToday.get(id) === line.amountKobo) {
        line.notes.push(`⚠️ Already paid ${naira(line.amountKobo)} today`);
      }
    };

    await Promise.all(people.map(buildLine));

    return lines;
  }

  private async saveDraft(
    context: ChatContext,
    lines: IPayPlanLine[],
    source: string
  ) {
    const replaced = await PayPlan.find({
      chatId: context.chatId,
      status: PayPlanStatus.DRAFT,
    })
      .select("cardMessageId")
      .lean();
    await PayPlan.updateMany(
      { chatId: context.chatId, status: PayPlanStatus.DRAFT },
      { $set: { status: PayPlanStatus.CANCELLED } }
    );

    const plan = await PayPlan.create({
      chatId: context.chatId,
      requestedBy: context.userId,
      mode: bachsClient.mode,
      source,
      lines,
      payRunKey: `tg-${new Types.ObjectId()}`,
      expiresAt: new Date(Date.now() + PLAN_LIFETIME_MS),
    });

    return {
      plan: plan.toObject() as IPayPlan,
      replacedCards: replaced
        .map((old) => old.cardMessageId)
        .filter((id): id is number => typeof id === "number"),
    };
  }

  async draftFromList(
    context: ChatContext,
    people: ListedPerson[],
    readerSaysThousands: boolean
  ) {
    if (people.length === 0) throw new BadRequestError("The list is empty");
    if (people.length > 100) {
      throw new BadRequestError("A plan can pay at most 100 people");
    }
    const lines = await this.buildLines(people, readerSaysThousands);
    return this.saveDraft(context, lines, "list");
  }

  async draftFromMonth(context: ChatContext, month?: string) {
    const source = month ?? previousMonth(monthOf(new Date()));
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(source)) {
      throw new BadRequestError("Month must look like 2026-11");
    }

    const paid = await paidByEmployee(source, [TransactionStatus.SUCCESS]);
    if (paid.size === 0) {
      throw new BadRequestError(`Nobody was paid in ${source}`);
    }

    const employees = await Employee.find({
      _id: { $in: [...paid.keys()] },
      isDeleted: { $ne: true },
    }).lean<IEmployee[]>();
    const people = employees.map((employee) => ({
      name: employee.name,
      amountKobo: paid.get(String(employee._id)) ?? 0,
      employeeId: String(employee._id),
    }));
    if (people.length === 0) {
      throw new BadRequestError(
        `Everyone paid in ${source} has since been removed from the employee list`
      );
    }

    const lines = await this.buildLines(people);
    const draft = await this.saveDraft(context, lines, `month ${source}`);
    return { ...draft, leftOut: paid.size - people.length };
  }

  async narrow(context: ChatContext, planId: string, filter: PlanFilter) {
    const plan = await this.findForChat(planId, context.chatId);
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
      throw new BadRequestError("Nobody on the plan fits that");
    }

    return this.saveDraft(context, lines, plan.source);
  }

  async findForChat(planId: string, chatId: number): Promise<IPayPlan> {
    const plan = Types.ObjectId.isValid(planId)
      ? await PayPlan.findOne({ _id: planId, chatId }).lean<IPayPlan>()
      : null;
    if (!plan) throw new BadRequestError("That plan was not found");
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
    const plan = await PayPlan.findOneAndUpdate(
      { _id: planId, chatId, status: PayPlanStatus.DRAFT },
      { $set: { status: PayPlanStatus.CANCELLED } },
      { new: true }
    ).lean<IPayPlan>();
    return Boolean(plan);
  }

  private async saveRecords(plan: IPayPlan) {
    const employeeIds: string[] = [];

    for (const [index, line] of plan.lines.entries()) {
      if (line.blockedReason || !line.bank) continue;
      const salary = koboToNaira(line.amountKobo);

      if (!line.employee) {
        const _id = new Types.ObjectId();
        // Paid as an outsider: the pay run needs a record, the staff list does not get one.
        await Employee.create({
          _id,
          name: line.name,
          email: line.email || placeholderEmail(_id),
          position: PAYEE_POSITION,
          salary,
          bank: line.bank,
          isPayee: true,
        });
        // Saved straight away so a second tap after a crash cannot add the person twice.
        await PayPlan.updateOne(
          { _id: plan._id },
          { $set: { [`lines.${index}.employee`]: _id } }
        );
        employeeIds.push(String(_id));
        continue;
      }

      const employee = await Employee.findOne({
        _id: line.employee,
        isDeleted: { $ne: true },
      }).lean<IEmployee>();
      if (!employee) {
        throw new BadRequestError(
          `${line.name} is no longer on record. Please send the details again.`
        );
      }

      const changes: Record<string, unknown> = {};
      if (employee.salary !== salary) changes.salary = salary;
      if (line.bankChanged || !employee.bank) changes.bank = line.bank;
      if (!employee.email) {
        changes.email = line.email || placeholderEmail(line.employee);
      }
      if (Object.keys(changes).length > 0) {
        await Employee.updateOne({ _id: line.employee }, { $set: changes });
      }
      employeeIds.push(String(line.employee));
    }

    return employeeIds;
  }

  /**
   * Starts paying a plan. Only one caller gets past the status change, so a double tap
   * pays once. Amounts and people come from the stored plan, never from the chat.
   */
  async start(planId: string, chatId: number): Promise<IPayPlan> {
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
      const current = await this.findForChat(planId, chatId);
      throw new BadRequestError(
        current.status === PayPlanStatus.DRAFT
          ? "This plan is more than an hour old. Ask for it again and I will make a fresh one."
          : current.status === PayPlanStatus.CANCELLED
            ? "This plan was replaced or cancelled. Use the newest plan."
            : "This plan has already been started."
      );
    }

    try {
      if (plan.mode !== bachsClient.mode) {
        throw new BadRequestError("This plan was made in a different mode");
      }
      if (payableLines(plan).length === 0) {
        throw new BadRequestError("Nobody on this plan can be paid");
      }

      const employeeIds = await this.saveRecords(plan);
      let transfer;
      try {
        ({ transfer } = await payrollService.startPayRun({
          employeeIds,
          payRunKey: plan.payRunKey,
          type: employeeIds.length === 1 ? ETransferType.SINGLE : ETransferType.BULK,
        }));
      } finally {
        await this.restoreSalaries(plan);
      }

      const started = await PayPlan.findOneAndUpdate(
        { _id: plan._id },
        { $set: { status: PayPlanStatus.PAYING, transfer: transfer._id } },
        { new: true }
      ).lean<IPayPlan>();
      payrollService.processPayRunInBackground(transfer._id);

      return started ?? plan;
    } catch (error) {
      // Back to waiting, so the same button works once the problem is fixed. Tapping again is
      // safe: the pay run key makes a run that did get created resume instead of repeat.
      const reason = error instanceof Error ? error.message : "Unknown error";
      await PayPlan.updateOne(
        { _id: plan._id },
        { $set: { status: PayPlanStatus.DRAFT, failureReason: reason } }
      );
      throw error;
    }
  }

  /**
   * A pay run pays the salary on record, so a one-off amount is written there just long enough
   * for the run to open. Once it has, each payment carries its own amount and the record goes
   * back to what it was, unless someone changed it in between.
   */
  private async restoreSalaries(plan: IPayPlan) {
    for (const line of plan.lines) {
      if (!line.employee || !differsFromSalary(line)) continue;
      await Employee.updateOne(
        { _id: line.employee, isPayee: { $ne: true }, salary: koboToNaira(line.amountKobo) },
        { $set: { salary: koboToNaira(line.salaryOnRecordKobo!) } }
      );
    }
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
      const result = await Employee.updateOne(
        { _id: line.employee, isDeleted: { $ne: true } },
        { $set: { salary: koboToNaira(line.amountKobo) } }
      );
      if (result.modifiedCount > 0) updated.push(line);
    }
    await PayPlan.updateOne({ _id: plan._id }, { $set: { salaryAsked: [] } });
    return updated;
  }

  /** Puts the people a plan asked about onto the staff list. Returns their names. */
  async addNewPeopleToStaff(planId: string, chatId: number) {
    const plan = await this.findForChat(planId, chatId);
    const ids = (plan.addAsked ?? []).map(String);
    const people = await Employee.find({
      _id: { $in: ids },
      isPayee: true,
      isDeleted: { $ne: true },
    })
      .select("name")
      .lean<IEmployee[]>();
    await Employee.updateMany(
      { _id: { $in: people.map((person) => person._id) } },
      { $set: { isPayee: false, position: STAFF_POSITION } }
    );
    return people.map((person) => person.name);
  }

  /** Plans that were starting when the server stopped: carry on, or mark as not started. */
  async recoverStalledStarts(): Promise<IPayPlan[]> {
    const stalled = await PayPlan.find({
      status: PayPlanStatus.STARTING,
      updatedAt: { $lt: new Date(Date.now() - STALE_START_MS) },
    }).lean<IPayPlan[]>();
    const notStarted: IPayPlan[] = [];

    for (const plan of stalled) {
      await this.restoreSalaries(plan);
      const transfer = await Transfer.findOne({ payRunKey: plan.payRunKey }).lean();
      if (transfer) {
        await PayPlan.updateOne(
          { _id: plan._id },
          { $set: { status: PayPlanStatus.PAYING, transfer: transfer._id } }
        );
        payrollService.processPayRunInBackground(transfer._id);
      } else {
        await PayPlan.updateOne(
          { _id: plan._id },
          {
            $set: {
              status: PayPlanStatus.FAILED,
              failureReason: "The server restarted before this plan started",
            },
          }
        );
        notStarted.push(plan);
      }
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

const nameKey = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

const payPlanService = new PayPlanService();

export default payPlanService;
