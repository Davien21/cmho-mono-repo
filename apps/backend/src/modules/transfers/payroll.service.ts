import mongoose from "mongoose";
import bachsClient, { BachsError } from "../../lib/bachs";
import { BachsMode, BachsPayout } from "../../lib/bachs.types";
import { ETransferType } from "../../lib/interfaces";
import { BadRequestError, NotFoundError } from "../../config/errors";
import { env } from "../../config/env";
import logger from "../../config/logger";
import { formatKoboAsNaira, nairaToKobo } from "../../utils/money";
import Employee from "../employees/employees.model";
import { IEmployee } from "../employees/employees.types";
import employeePayoutAccountService from "../employees/employee-payout-account.service";
import { Transaction } from "../transactions/transactions.model";
import {
  FundsLocation,
  ITransaction,
  PaymentProvider,
  TransactionStatus,
} from "../transactions/transactions.types";
import { Transfer } from "./transfers.model";
import { ITransfer } from "./transfers.types";

const { Types } = mongoose;
type ObjectId = mongoose.Types.ObjectId;
type TransactionId = string | ObjectId;

interface PayRunInput {
  employeeIds: string[];
  payRunKey: string;
  type: ETransferType;
  /** What to pay each employee, by id. Anyone left out is paid the salary on record. */
  amountsKobo?: Record<string, number>;
}

type AmountsKobo = PayRunInput["amountsKobo"];

const amountFor = (employee: IEmployee, amountsKobo: AmountsKobo) =>
  amountsKobo?.[String(employee._id)] ?? nairaToKobo(employee.salary);

interface StartedPayRun {
  transfer: ITransfer;
  resumed: boolean;
}

export const PAYOUT_FEE_KOBO = 50_00;
export const MIN_SALARY_KOBO = 100_00;
export const MAX_SALARY_KOBO = 10_000_000_00;

const SETTLE_LOCK_MS = 5 * 60 * 1000;
// Each salary is its own transfer and payout and holds its own lock, so a few can be on their
// way at once. The Bachs client still spaces the calls to stay inside the rate limit.
const SALARIES_AT_ONCE = 4;
const RECONCILE_MIN_AGE_MS = 60 * 1000;
const RECONCILE_BATCH_SIZE = 200;
const HISTORY_LIMIT = 30;
const MONGO_DUPLICATE_KEY = 11000;

type PayoutSource = "api" | "webhook" | "poll";
type PayoutState = Pick<
  BachsPayout,
  "id" | "reference" | "status" | "failure_reason" | "session_id"
>;

const payoutReferenceFor = (providerReference: string, attempt: number) =>
  `${providerReference}-p${attempt}`;

const historyEntry = (event: string, detail?: string) => ({
  "providerMeta.history": {
    $each: [{ at: new Date(), event, detail }],
    $slice: -HISTORY_LIMIT,
  },
});

const unlockedFilter = () => ({
  $or: [
    { "providerMeta.lockedUntil": null },
    { "providerMeta.lockedUntil": { $lt: new Date() } },
  ],
});

// Derived from when the payment was created, so a retry months later sends the same text.
const salaryNarration = (transaction: ITransaction) => {
  const createdAt = transaction._id.getTimestamp();
  const month = createdAt.toLocaleString("en-GB", { month: "short" });
  return `CMHO Salary ${month} ${createdAt.getFullYear()}`;
};

const listNames = (employees: Pick<IEmployee, "name">[]) =>
  employees.map((employee) => employee.name).join(", ");

// A lookup that fails says nothing about whether the transfer or payout exists, so its error
// is rethrown as a plain one that can never be read as a refusal.
const lookUp = async <T>(find: () => Promise<T>): Promise<T> => {
  try {
    return await find();
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Could not check with Bachs: ${reason}`);
  }
};

const isSameEmployeeSet = (saved: ObjectId[] = [], requested: string[]) =>
  saved.length === requested.length &&
  saved.every((id) => requested.includes(String(id)));

class PayrollService {
  private isReconciling = false;
  private lastPayRunStart: Promise<unknown> = Promise.resolve();

  /**
   * Opens a pay run, or returns the one already opened with this key. No salary
   * is sent here, only the funding move if one is needed: `processPayRun` pays.
   */
  startPayRun(input: PayRunInput): Promise<StartedPayRun> {
    // One at a time, so a repeated request finds the first run instead of moving funds again.
    const start = this.lastPayRunStart.then(() => this.openPayRun(input));
    this.lastPayRunStart = start.catch(() => undefined);
    return start;
  }

  private async openPayRun(input: PayRunInput): Promise<StartedPayRun> {
    const employeeIds = [...new Set(input.employeeIds)];

    const existing = await Transfer.findOne({
      payRunKey: input.payRunKey,
    }).lean();
    if (existing) {
      return this.resumePayRun(existing, employeeIds, input.amountsKobo);
    }

    const mode = bachsClient.mode;
    const employees = await this.loadPayableEmployees(
      employeeIds,
      input.amountsKobo
    );
    await this.assertNoUnfinishedPayments(employees, mode);

    const totalKobo = employees.reduce(
      (sum, employee) => sum + amountFor(employee, input.amountsKobo),
      0
    );
    await this.ensureFunds(totalKobo, employees.length);

    let transfer: ITransfer;
    try {
      const created = await Transfer.create({
        amountInKobo: totalKobo,
        type: input.type,
        transactionCount: employees.length,
        payRunKey: input.payRunKey,
        employees: employees.map((employee) => employee._id),
        provider: PaymentProvider.BACHS,
        mode,
      });
      transfer = created.toObject();
    } catch (error) {
      const lostRace =
        (error as { code?: number })?.code === MONGO_DUPLICATE_KEY;
      const winner = lostRace
        ? await Transfer.findOne({ payRunKey: input.payRunKey }).lean()
        : null;
      if (!winner) throw error;
      return this.resumePayRun(winner, employeeIds, input.amountsKobo);
    }

    await this.createMissingTransactions(
      transfer,
      employees,
      input.amountsKobo
    );

    return { transfer, resumed: false };
  }

  private async resumePayRun(
    transfer: ITransfer,
    employeeIds: string[],
    amountsKobo: AmountsKobo
  ) {
    if (!isSameEmployeeSet(transfer.employees, employeeIds)) {
      throw new BadRequestError(
        "This pay run key was already used for a different set of employees"
      );
    }

    if (transfer.mode !== bachsClient.mode) {
      throw new BadRequestError(
        `This pay run was started with the ${transfer.mode} key`
      );
    }

    const employees = await Employee.find({ _id: { $in: employeeIds } }).lean();
    await this.createMissingTransactions(transfer, employees, amountsKobo);

    return { transfer, resumed: true };
  }

  // Normally creates every payment of a new run. On a resumed run it only fills in payments
  // that a crash between saving the run and saving its payments left out.
  private async createMissingTransactions(
    transfer: ITransfer,
    employees: IEmployee[],
    amountsKobo: AmountsKobo
  ) {
    const existing = await Transaction.find({ transfer: transfer._id })
      .select("employee")
      .lean();
    const alreadyCreated = new Set(existing.map((tx) => String(tx.employee)));

    const missing = employees
      .filter((employee) => !alreadyCreated.has(String(employee._id)))
      .map((employee) => {
        const _id = new Types.ObjectId();
        const providerReference = `cmho-${_id}`;

        return {
          _id,
          amountInKobo: amountFor(employee, amountsKobo),
          transfer: transfer._id,
          employee: employee._id,
          provider: PaymentProvider.BACHS,
          providerReference,
          status: TransactionStatus.PENDING,
          fundsLocation: FundsLocation.PLATFORM,
          providerMeta: {
            webhookProcessed: false,
            mode: transfer.mode,
            payoutAttempt: 1,
            payoutReference: payoutReferenceFor(providerReference, 1),
          },
        };
      });

    if (missing.length > 0) await Transaction.insertMany(missing);
  }

  private async loadPayableEmployees(
    employeeIds: string[],
    amountsKobo: AmountsKobo
  ) {
    const employees = await Employee.find({
      _id: { $in: employeeIds },
      isDeleted: { $ne: true },
    }).lean();

    if (employees.length !== employeeIds.length) {
      throw new NotFoundError("Some of these employees were not found");
    }

    const withoutBank = employees.filter((employee) => !employee.bank);
    if (withoutBank.length > 0) {
      throw new BadRequestError(
        `Please add bank details to the following employees: ${listNames(withoutBank)}`
      );
    }

    const withoutEmail = employees.filter((employee) => !employee.email);
    if (withoutEmail.length > 0) {
      throw new BadRequestError(
        `Please add an email address to the following employees: ${listNames(withoutEmail)}`
      );
    }

    const outOfRange = employees.filter((employee) => {
      const amountKobo = amountFor(employee, amountsKobo);
      return (
        !Number.isSafeInteger(amountKobo) ||
        amountKobo < MIN_SALARY_KOBO ||
        amountKobo > MAX_SALARY_KOBO
      );
    });
    if (outOfRange.length > 0) {
      throw new BadRequestError(
        `Salaries must be between ${formatKoboAsNaira(MIN_SALARY_KOBO)} and ${formatKoboAsNaira(MAX_SALARY_KOBO)}. Check: ${listNames(outOfRange)}`
      );
    }

    return employees;
  }

  // An employee's Bachs balance should never hold more than one salary, so a new payment
  // waits until the previous one has reached the bank, been returned, or failed outright.
  private async assertNoUnfinishedPayments(
    employees: IEmployee[],
    mode: BachsMode
  ) {
    const unfinished = await Transaction.find({
      employee: { $in: employees.map((employee) => employee._id) },
      provider: PaymentProvider.BACHS,
      "providerMeta.mode": mode,
      $or: [
        { status: TransactionStatus.PENDING },
        {
          status: TransactionStatus.FAILED,
          fundsLocation: FundsLocation.EMPLOYEE_BALANCE,
        },
      ],
    })
      .select("employee")
      .lean();

    if (unfinished.length === 0) return;

    const blockedIds = new Set(unfinished.map((tx) => String(tx.employee)));
    const blocked = employees.filter((employee) =>
      blockedIds.has(String(employee._id))
    );
    throw new BadRequestError(
      `These employees have a salary payment that is not finished: ${listNames(blocked)}. Wait for it to complete, or retry or return it first.`
    );
  }

  /** What a pay run can spend: the platform balance plus the hospital's funding account. */
  async getPayrollBalance() {
    const platform = await bachsClient.getBalance();
    const fundingAccountId = env.BACHS_FUNDING_ACCOUNT_ID;
    const funding = fundingAccountId
      ? await bachsClient.getBalance(fundingAccountId)
      : { availableKobo: 0, pendingKobo: 0 };

    return {
      availableKobo: platform.availableKobo + funding.availableKobo,
      pendingKobo: platform.pendingKobo + funding.pendingKobo,
      platformAvailableKobo: platform.availableKobo,
    };
  }

  // A run's money leaves payment by payment, so what earlier runs have not sent yet is still in
  // the balance and must not be counted twice.
  private async promisedToEarlierRuns() {
    const [unsent] = await Transaction.aggregate<{ kobo: number; count: number }>([
      {
        $match: {
          provider: PaymentProvider.BACHS,
          "providerMeta.mode": bachsClient.mode,
          status: TransactionStatus.PENDING,
          fundsLocation: FundsLocation.PLATFORM,
        },
      },
      { $group: { _id: null, kobo: { $sum: "$amountInKobo" }, count: { $sum: 1 } } },
    ]);
    return unsent ? unsent.kobo + unsent.count * PAYOUT_FEE_KOBO : 0;
  }

  // Salaries leave from the platform balance, so what it lacks is moved over from the funding
  // account first. Nothing moves unless the two together cover the whole run.
  private async ensureFunds(totalKobo: number, headCount: number) {
    const feesKobo = PAYOUT_FEE_KOBO * headCount;
    const neededKobo = totalKobo + feesKobo;
    const [balance, promisedKobo] = await Promise.all([
      this.getPayrollBalance(),
      this.promisedToEarlierRuns(),
    ]);
    const availableKobo = balance.availableKobo - promisedKobo;

    if (availableKobo < neededKobo) {
      throw new BadRequestError(
        `Insufficient balance: this needs ${formatKoboAsNaira(neededKobo)} (${formatKoboAsNaira(totalKobo)} in salaries plus ${formatKoboAsNaira(feesKobo)} in payout fees), but only ${formatKoboAsNaira(Math.max(0, availableKobo))} is available`
      );
    }

    const shortfallKobo =
      neededKobo + promisedKobo - balance.platformAvailableKobo;
    if (shortfallKobo <= 0 || !env.BACHS_FUNDING_ACCOUNT_ID) return;

    // A new key each time is safe: if an earlier move did land, the balance read above
    // already includes it.
    const moveId = `cmho-funding-${new Types.ObjectId()}`;
    await bachsClient.returnTransfer({
      accountId: env.BACHS_FUNDING_ACCOUNT_ID,
      amountKobo: shortfallKobo,
      description: "Payroll funding",
      transferGroup: moveId,
      idempotencyKey: moveId,
    });
  }

  /** Sends every payment of a run that has not reached Bachs yet, a few at a time. */
  async processPayRun(transferId: TransactionId): Promise<void> {
    const unsent = await Transaction.find({
      transfer: transferId,
      provider: PaymentProvider.BACHS,
      status: TransactionStatus.PENDING,
      "providerMeta.payoutId": null,
    })
      .select("_id")
      .lean();

    const waiting = unsent.map((transaction) => transaction._id);
    const sendUntilNoneWait = async () => {
      for (let id = waiting.shift(); id; id = waiting.shift()) {
        await this.settle(id);
      }
    };
    const senders = await Promise.allSettled(
      Array.from({ length: SALARIES_AT_ONCE }, sendUntilNoneWait)
    );

    // One sender stopping does not stop the others. Its error is still reported, and what it
    // left unsent is carried on by the next reconcile.
    const stopped = senders.find((sender) => sender.status === "rejected");
    if (stopped) throw stopped.reason;
  }

  processPayRunInBackground(transferId: TransactionId): void {
    this.processPayRun(transferId).catch((error) => {
      logger.error(`Pay run ${transferId} stopped early: ${error}`);
    });
  }

  private lock(transactionId: TransactionId, state: Record<string, unknown>) {
    return Transaction.findOneAndUpdate(
      { _id: transactionId, ...state, ...unlockedFilter() },
      {
        $set: {
          "providerMeta.lockedUntil": new Date(Date.now() + SETTLE_LOCK_MS),
        },
      },
      { new: true }
    ).lean();
  }

  private unlock(transactionId: TransactionId) {
    return Transaction.updateOne(
      { _id: transactionId },
      { $set: { "providerMeta.lockedUntil": null } }
    );
  }

  /**
   * Moves one salary as far as it can go: transfer to the employee's Bachs account, then
   * payout to their bank. Safe to call again at any point: each step first checks what an
   * earlier attempt already did, and never sends a second transfer or payout.
   */
  async settle(transactionId: TransactionId): Promise<void> {
    const transaction = await this.lock(transactionId, {
      status: TransactionStatus.PENDING,
      provider: PaymentProvider.BACHS,
    });
    if (!transaction) return;

    try {
      const { providerMeta } = transaction;
      if (providerMeta.mode !== bachsClient.mode || providerMeta.payoutId) {
        return;
      }

      const employee = await Employee.findById(transaction.employee).lean();
      if (!employee) throw new BadRequestError("Employee no longer exists");

      const accountId = await this.pinAccount(transaction, employee);
      let destinationId: string | undefined;
      if (!providerMeta.transferId) {
        // The bank is set up before the first transfer attempt, so a bank Bachs rejects
        // fails the payment while the money is still on the platform.
        if (!providerMeta.transferAttemptedAt) {
          destinationId = await employeePayoutAccountService.ensureDestination(
            employee,
            accountId
          );
        }
        await this.sendTransfer(transaction, accountId);
      }
      await this.sendPayout(transaction, employee, accountId, destinationId);
    } catch (error) {
      await this.recordFailure(transactionId, error);
    } finally {
      await this.unlock(transactionId);
    }
  }

  // Once a transfer has been tried against an account, the payment stays with that account.
  private async pinAccount(transaction: ITransaction, employee: IEmployee) {
    const pinned = transaction.providerMeta.accountId;
    if (pinned) return pinned;

    const accountId = await employeePayoutAccountService.ensureAccount(employee);
    await Transaction.updateOne(
      { _id: transaction._id },
      { $set: { "providerMeta.accountId": accountId } }
    );

    return accountId;
  }

  private async sendTransfer(transaction: ITransaction, accountId: string) {
    const transferGroup = transaction.providerReference;
    const wasTriedBefore = Boolean(transaction.providerMeta.transferAttemptedAt);

    let transfer = wasTriedBefore
      ? await lookUp(() =>
          bachsClient.findTransfer(accountId, transferGroup, "to_account")
        )
      : null;

    if (!transfer) {
      await Transaction.updateOne(
        { _id: transaction._id },
        { $set: { "providerMeta.transferAttemptedAt": new Date() } }
      );
      transfer = await bachsClient.createTransfer({
        accountId,
        amountKobo: transaction.amountInKobo,
        description: salaryNarration(transaction),
        transferGroup,
        idempotencyKey: `${transferGroup}-transfer`,
      });
    }

    await Transaction.updateOne(
      { _id: transaction._id },
      {
        $set: {
          "providerMeta.transferId": transfer.id,
          fundsLocation: FundsLocation.EMPLOYEE_BALANCE,
        },
        $push: historyEntry("transfer_sent", transfer.id),
      }
    );
  }

  private async sendPayout(
    transaction: ITransaction,
    employee: IEmployee,
    accountId: string,
    knownDestinationId?: string
  ) {
    const reference = transaction.providerMeta.payoutReference;
    if (!reference) throw new Error("Payment has no payout reference");

    const wasTriedBefore = Boolean(transaction.providerMeta.payoutAttemptedAt);
    let payout = wasTriedBefore
      ? await lookUp(() =>
          bachsClient.findPayoutByReference(accountId, reference)
        )
      : null;

    if (!payout) {
      const destinationId =
        knownDestinationId ??
        (await employeePayoutAccountService.ensureDestination(
          employee,
          accountId
        ));
      await Transaction.updateOne(
        { _id: transaction._id },
        {
          $set: {
            "providerMeta.payoutAttemptedAt": new Date(),
            "providerMeta.destinationId": destinationId,
          },
        }
      );

      try {
        payout = await bachsClient.createPayout({
          accountId,
          amountKobo: transaction.amountInKobo,
          destinationId,
          reference,
          narration: salaryNarration(transaction),
        });
      } catch (error) {
        const alreadySent =
          error instanceof BachsError && error.code === "reference_already_used";
        payout = alreadySent
          ? await lookUp(() =>
              bachsClient.findPayoutByReference(accountId, reference)
            )
          : null;
        if (!payout) throw error;
      }
    }

    await this.applyPayoutState(payout, "api");
  }

  // A refusal we can trust marks the payment failed where the money currently is. Anything
  // less certain leaves it pending, so the next pass looks up what really happened first.
  private async recordFailure(transactionId: TransactionId, error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    const isOwnValidation =
      !(error instanceof BachsError) &&
      (error as { isOperational?: boolean })?.isOperational === true;
    const isClearRefusal = error instanceof BachsError && error.refused;

    if (isOwnValidation || isClearRefusal) {
      await Transaction.updateOne(
        { _id: transactionId, status: TransactionStatus.PENDING },
        {
          $set: {
            status: TransactionStatus.FAILED,
            "providerMeta.failureReason": message,
          },
          $push: historyEntry("failed", message),
        }
      );
      return;
    }

    logger.error(`Payment ${transactionId} left pending: ${message}`);
    await Transaction.updateOne(
      { _id: transactionId },
      { $push: historyEntry("outcome_unknown", message) }
    );
  }

  /**
   * Records what Bachs says about a payout. Only a pending payment whose current payout
   * reference matches is touched, so duplicate or late events change nothing.
   */
  async applyPayoutState(
    payout: PayoutState,
    source: PayoutSource
  ): Promise<ITransaction | null> {
    if (!payout.reference) return null;

    const filter = {
      provider: PaymentProvider.BACHS,
      status: TransactionStatus.PENDING,
      "providerMeta.payoutReference": payout.reference,
    };
    const fromWebhook =
      source === "webhook"
        ? {
            "providerMeta.webhookProcessed": true,
            "providerMeta.webhookReceivedAt": new Date(),
          }
        : {};

    if (payout.status === "completed") {
      const transaction = await Transaction.findOneAndUpdate(
        filter,
        {
          $set: {
            ...fromWebhook,
            status: TransactionStatus.SUCCESS,
            fundsLocation: FundsLocation.BANK,
            "providerMeta.payoutId": payout.id,
            "providerMeta.completedAt": new Date(),
            "providerMeta.sessionId": payout.session_id ?? undefined,
          },
          $push: historyEntry("payout_completed", `${source}: ${payout.id}`),
        },
        { new: true }
      ).lean();

      if (transaction) {
        await Employee.updateOne(
          { _id: transaction.employee },
          { last_paid_on: new Date() }
        );
      }
      return transaction;
    }

    if (payout.status === "failed") {
      const reason = payout.failure_reason || "We couldn't send this payout.";
      return Transaction.findOneAndUpdate(
        filter,
        {
          $set: {
            ...fromWebhook,
            status: TransactionStatus.FAILED,
            fundsLocation: FundsLocation.EMPLOYEE_BALANCE,
            "providerMeta.payoutId": payout.id,
            "providerMeta.failureReason": reason,
          },
          $push: historyEntry("payout_failed", `${source}: ${reason}`),
        },
        { new: true }
      ).lean();
    }

    return Transaction.findOneAndUpdate(
      filter,
      {
        $set: {
          fundsLocation: FundsLocation.IN_TRANSIT,
          "providerMeta.payoutId": payout.id,
        },
      },
      { new: true }
    ).lean();
  }

  private async loadFailedSalary(transactionId: TransactionId) {
    const transaction = await Transaction.findOne({
      _id: transactionId,
      provider: PaymentProvider.BACHS,
    }).lean();
    if (!transaction) throw new NotFoundError("Payment not found");

    const { providerMeta } = transaction;
    if (providerMeta.mode !== bachsClient.mode) {
      throw new BadRequestError(
        `This payment was made with the ${providerMeta.mode} key`
      );
    }

    const isHeldForEmployee =
      transaction.status === TransactionStatus.FAILED &&
      transaction.fundsLocation === FundsLocation.EMPLOYEE_BALANCE &&
      Boolean(providerMeta.accountId);
    if (!isHeldForEmployee) {
      throw new BadRequestError(
        "This payment has no failed salary waiting in the employee's Bachs balance"
      );
    }

    return transaction;
  }

  /** Pays a failed salary out again, to the employee's current bank details. */
  async retryPayout(transactionId: TransactionId): Promise<ITransaction | null> {
    const failed = await this.loadFailedSalary(transactionId);
    const attempt = (failed.providerMeta.payoutAttempt ?? 1) + 1;

    // The attempt number in the filter lets only one of two simultaneous retries through.
    const claimed = await Transaction.findOneAndUpdate(
      {
        _id: failed._id,
        status: TransactionStatus.FAILED,
        fundsLocation: FundsLocation.EMPLOYEE_BALANCE,
        "providerMeta.payoutAttempt": failed.providerMeta.payoutAttempt,
        ...unlockedFilter(),
      },
      {
        $set: {
          status: TransactionStatus.PENDING,
          "providerMeta.payoutAttempt": attempt,
          "providerMeta.payoutReference": payoutReferenceFor(
            failed.providerReference,
            attempt
          ),
          "providerMeta.payoutId": null,
          "providerMeta.payoutAttemptedAt": null,
          "providerMeta.failureReason": null,
          "providerMeta.lockedUntil": new Date(Date.now() + SETTLE_LOCK_MS),
        },
        $push: historyEntry("payout_retry", `attempt ${attempt}`),
      },
      { new: true }
    ).lean();
    if (!claimed) {
      throw new BadRequestError(
        "This payment is already being retried or returned"
      );
    }

    try {
      const employee = await Employee.findById(claimed.employee).lean();
      if (!employee) throw new BadRequestError("Employee no longer exists");

      await this.sendPayout(claimed, employee, claimed.providerMeta.accountId!);
    } catch (error) {
      await this.recordFailure(claimed._id, error);
    } finally {
      await this.unlock(claimed._id);
    }

    return Transaction.findById(claimed._id).lean();
  }

  /** Moves a failed salary from the employee's Bachs balance back to the platform balance. */
  async returnFunds(transactionId: TransactionId): Promise<ITransaction | null> {
    const failed = await this.loadFailedSalary(transactionId);
    const locked = await this.lock(failed._id, {
      status: TransactionStatus.FAILED,
      fundsLocation: FundsLocation.EMPLOYEE_BALANCE,
    });
    if (!locked) {
      throw new BadRequestError(
        "This payment is already being retried or returned"
      );
    }

    try {
      const accountId = locked.providerMeta.accountId!;
      const transferGroup = locked.providerReference;

      let returned = await bachsClient.findTransfer(
        accountId,
        transferGroup,
        "from_account"
      );

      if (!returned) {
        const { availableKobo } = await bachsClient.getBalance(accountId);
        if (availableKobo < locked.amountInKobo) {
          throw new BadRequestError(
            "The salary is no longer in this employee's Bachs balance"
          );
        }

        returned = await bachsClient.returnTransfer({
          accountId,
          amountKobo: locked.amountInKobo,
          description: `Return of unpaid salary ${transferGroup}`,
          transferGroup,
          idempotencyKey: `${transferGroup}-return`,
        });
      }

      return await Transaction.findOneAndUpdate(
        { _id: locked._id },
        {
          $set: {
            status: TransactionStatus.REVERSED,
            fundsLocation: FundsLocation.PLATFORM,
            "providerMeta.returnTransferId": returned.id,
          },
          $push: historyEntry("returned_to_platform", returned.id),
        },
        { new: true }
      ).lean();
    } finally {
      await this.unlock(locked._id);
    }
  }

  /**
   * The fallback for missed webhooks and interrupted runs: asks Bachs about every pending
   * payout, and carries on any payment that stopped before its payout was created.
   */
  async reconcile({ minAgeMs = RECONCILE_MIN_AGE_MS } = {}) {
    const summary = { checked: 0, success: 0, failed: 0, pending: 0 };
    if (!bachsClient.isConfigured || this.isReconciling) return summary;

    this.isReconciling = true;
    try {
      const pending = await Transaction.find({
        provider: PaymentProvider.BACHS,
        "providerMeta.mode": bachsClient.mode,
        status: TransactionStatus.PENDING,
        updatedAt: { $lte: new Date(Date.now() - minAgeMs) },
        ...unlockedFilter(),
      })
        .sort({ _id: 1 })
        .limit(RECONCILE_BATCH_SIZE)
        .lean();

      for (const transaction of pending) {
        const status = await this.reconcileOne(transaction);
        summary.checked += 1;
        if (status === TransactionStatus.SUCCESS) summary.success += 1;
        else if (status === TransactionStatus.FAILED) summary.failed += 1;
        else summary.pending += 1;
      }
    } finally {
      this.isReconciling = false;
    }

    return summary;
  }

  private async reconcileOne(transaction: ITransaction) {
    const { accountId, payoutId, payoutReference } = transaction.providerMeta;

    try {
      if (accountId && payoutId && payoutReference) {
        const payout = await bachsClient.getPayout(accountId, payoutId);
        await this.applyPayoutState(
          { ...payout, reference: payoutReference },
          "poll"
        );
      } else {
        await this.settle(transaction._id);
      }
    } catch (error) {
      logger.error(`Could not reconcile payment ${transaction._id}: ${error}`);
    }

    const current = await Transaction.findById(transaction._id)
      .select("status")
      .lean();
    return current?.status ?? TransactionStatus.PENDING;
  }
}

const payrollService = new PayrollService();

export default payrollService;
