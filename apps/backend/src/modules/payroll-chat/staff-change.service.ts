import mongoose from "mongoose";
import bachsClient from "../../lib/bachs";
import { BadRequestError } from "../../config/errors";
import logger from "../../config/logger";
import { nairaToKobo } from "../../utils/money";
import Employee from "../employees/employees.model";
import employeeService from "../employees/employees.service";
import { IEmployee } from "../employees/employees.types";
import transactionsService from "../transactions/transactions.service";
import { MAX_SALARY_KOBO, MIN_SALARY_KOBO } from "../transfers/payroll.service";
import { naira } from "./format";
import { matchEmployee, namesOverlap } from "./matching";
import { HELD_UNDER, oneOf } from "./notes";
import payPlanService, { ChatContext } from "./pay-plan.service";
import {
  IStaffChange,
  IStaffChangeItem,
  readyItems,
  StaffAction,
  StaffChange,
  StaffChangeStatus,
} from "./staff-change.model";

const { Types } = mongoose;

const CHANGE_LIFETIME_MS = 60 * 60 * 1000;
const STAFF_POSITION = "Staff";

export interface StaffChangeRequest {
  action: StaffAction;
  name: string;
  newName?: string;
  salary?: number;
  position?: string;
  email?: string;
  bankName?: string;
  accountNumber?: string;
}

export interface StaffChangeOutcome {
  done: IStaffChangeItem[];
  notDone: { name: string; reason: string }[];
}

const UNFINISHED_PAYMENT =
  "An earlier payment to them isn't finished. If it didn't go through, tap Try again or Cancel on it first.";

const unfinishedEmployeeIds = async () => {
  const unfinished = bachsClient.isConfigured
    ? await transactionsService.getUnfinishedPayments(bachsClient.mode)
    : [];
  return new Set(
    unfinished.map((tx) => String((tx.employee as any)?._id ?? tx.employee))
  );
};

const salaryProblem = (salary: number) => {
  const kobo = nairaToKobo(salary);
  return Number.isSafeInteger(kobo) && kobo >= MIN_SALARY_KOBO && kobo <= MAX_SALARY_KOBO
    ? null
    : `Salary must be between ${naira(MIN_SALARY_KOBO)} and ${naira(MAX_SALARY_KOBO)}`;
};

class StaffChangeService {
  private async buildItem(
    request: StaffChangeRequest,
    employees: IEmployee[],
    unfinishedIds: Set<string>
  ): Promise<IStaffChangeItem> {
    const item: IStaffChangeItem = {
      action: request.action,
      employee: null,
      name: request.name.trim(),
      set: {},
      salaryBefore: null,
      notes: [],
      blockedReason: null,
    };
    const block = (reason: string) => {
      item.blockedReason ??= reason;
      return item;
    };

    if (!item.name) return block("No name given");
    const match = matchEmployee(item.name, undefined, employees);
    if (match.kind === "unclear") {
      return block(`Could be ${oneOf(match.candidates.map((e) => e.name))}`);
    }

    if (request.action === "add") {
      const known = match.kind === "found" ? match.employee : null;
      if (known && !known.isPayee) {
        return block(`Already on the staff list as ${known.name}`);
      }
      if (known) {
        // Someone paid before as an outsider keeps their record and joins the staff list.
        item.employee = known._id;
        item.name = known.name;
        item.set.position = STAFF_POSITION;
      } else if (request.salary === undefined) {
        return block("No salary given");
      }
    } else {
      if (match.kind !== "found") return block("Not on your staff list");
      item.employee = match.employee._id;
      item.name = match.employee.name;
      item.salaryBefore = match.employee.salary;
    }

    if (request.action === "remove") {
      return unfinishedIds.has(String(item.employee)) ? block(UNFINISHED_PAYMENT) : item;
    }

    if (request.salary !== undefined) {
      const problem = salaryProblem(request.salary);
      if (problem) return block(problem);
      item.set.salary = request.salary;
    }
    if (request.newName?.trim()) item.set.name = request.newName.trim();
    if (request.position?.trim()) item.set.position = request.position.trim();
    if (request.email?.trim()) item.set.email = request.email.trim().toLowerCase();

    if (request.accountNumber) {
      try {
        item.set.bank = await payPlanService.confirmAccount(
          request.bankName ?? "",
          request.accountNumber
        );
      } catch (error) {
        return block((error as Error).message);
      }
      const holder = item.set.bank.account_name;
      if (!namesOverlap(holder, item.set.name ?? item.name)) {
        item.notes.push(`${HELD_UNDER}${holder}`);
      }
    } else if (request.bankName) {
      return block("A bank was given without an account number");
    }

    if (request.action === "update" && Object.keys(item.set).length === 0) {
      return block("Nothing to change was given");
    }
    return item;
  }

  async draft(context: ChatContext, requests: StaffChangeRequest[]) {
    if (requests.length === 0) throw new BadRequestError("No changes were given");
    if (requests.length > 100) {
      throw new BadRequestError("At most 100 staff changes at a time");
    }

    const [employees, unfinishedIds] = await Promise.all([
      Employee.find({ isDeleted: { $ne: true } }).lean<IEmployee[]>(),
      unfinishedEmployeeIds(),
    ]);

    const items: IStaffChangeItem[] = [];
    const seen = new Set<string>();
    for (const request of requests) {
      const item = await this.buildItem(request, employees, unfinishedIds);
      const key = String(item.employee ?? item.name.toLowerCase());
      if (!item.blockedReason && seen.has(key)) item.blockedReason = "Listed twice";
      seen.add(key);
      items.push(item);
    }

    const replaced = await StaffChange.find({
      chatId: context.chatId,
      status: StaffChangeStatus.DRAFT,
    })
      .select("cardMessageId")
      .lean();
    await StaffChange.updateMany(
      { chatId: context.chatId, status: StaffChangeStatus.DRAFT },
      { $set: { status: StaffChangeStatus.CANCELLED } }
    );

    const change = await StaffChange.create({
      chatId: context.chatId,
      requestedBy: context.userId,
      items,
      expiresAt: new Date(Date.now() + CHANGE_LIFETIME_MS),
    });

    return {
      change: change.toObject() as IStaffChange,
      replacedCards: replaced
        .map((old) => old.cardMessageId)
        .filter((id): id is number => typeof id === "number"),
    };
  }

  setCardMessage(changeId: unknown, messageId: number) {
    return StaffChange.updateOne(
      { _id: changeId },
      { $set: { cardMessageId: messageId } }
    );
  }

  async cancel(changeId: string, chatId: number) {
    const cancelled = await StaffChange.findOneAndUpdate(
      { _id: changeId, chatId, status: StaffChangeStatus.DRAFT },
      { $set: { status: StaffChangeStatus.CANCELLED } }
    ).lean();
    return Boolean(cancelled);
  }

  /** What to say when Confirm or Cancel is tapped on changes that are no longer waiting. */
  async whyNotWaiting(changeId: string, chatId: number) {
    const change = Types.ObjectId.isValid(changeId)
      ? await StaffChange.findOne({ _id: changeId, chatId }).select("status").lean()
      : null;
    if (!change) return "I can't find that one any more, so nothing was changed.";
    if (change.status === StaffChangeStatus.DRAFT) {
      return "It's been over an hour, so I haven't changed anything. Ask me again when you're ready.";
    }
    return change.status === StaffChangeStatus.CANCELLED
      ? "That one's already cancelled, so nothing was changed."
      : "That's already done.";
  }

  /** Why one change cannot be made now, or null once it has been made. */
  private async applyItem(
    item: IStaffChangeItem,
    unfinishedIds: Set<string>
  ): Promise<string | null> {
    const stillOnRecord = { _id: item.employee, isDeleted: { $ne: true } };
    const GONE = "No longer on record";

    if (item.action === "add" && !item.employee) {
      await Employee.create({
        name: item.set.name ?? item.name,
        email: item.set.email ?? null,
        position: item.set.position ?? STAFF_POSITION,
        salary: item.set.salary,
        bank: item.set.bank ?? null,
      });
      return null;
    }

    if (item.action === "remove") {
      // The card may be an hour old: a payment can have started since it was drawn.
      if (unfinishedIds.has(String(item.employee))) return UNFINISHED_PAYMENT;
      await employeeService.delete(String(item.employee));
      return null;
    }

    const changes = item.action === "add" ? { ...item.set, isPayee: false } : item.set;
    const result = await Employee.updateOne(stillOnRecord, { $set: changes });
    return result.matchedCount > 0 ? null : GONE;
  }

  /**
   * Applies a stored set of changes once. What is changed comes from the stored card only.
   * One change that cannot be made does not stop the others, and is reported.
   */
  async apply(changeId: string, chatId: number): Promise<StaffChangeOutcome> {
    const change = Types.ObjectId.isValid(changeId)
      ? await StaffChange.findOneAndUpdate(
          {
            _id: changeId,
            chatId,
            status: StaffChangeStatus.DRAFT,
            expiresAt: { $gt: new Date() },
          },
          { $set: { status: StaffChangeStatus.APPLYING } },
          { new: true }
        ).lean<IStaffChange>()
      : null;
    if (!change) throw new BadRequestError(await this.whyNotWaiting(changeId, chatId));

    const outcome: StaffChangeOutcome = { done: [], notDone: [] };
    const unfinishedIds = await unfinishedEmployeeIds();
    for (const item of readyItems(change)) {
      const reason = await this.applyItem(item, unfinishedIds).catch((error) => {
        logger.error(`Staff change ${change._id} for ${item.name} failed: ${error}`);
        return "Something went wrong on my side";
      });
      if (reason) outcome.notDone.push({ name: item.name, reason });
      else outcome.done.push(item);
    }

    await StaffChange.updateOne(
      { _id: change._id },
      { $set: { status: StaffChangeStatus.APPLIED } }
    );
    return outcome;
  }
}

const staffChangeService = new StaffChangeService();

export default staffChangeService;
