import mongoose from "mongoose";
import { IEmployeeWithBank } from "../employees/employees.types";
import { ITransfer } from "../transfers/transfers.types";
import { BachsMode } from "../../lib/bachs.types";

export type ObjectId = mongoose.Types.ObjectId;

export enum TransactionStatus {
  PENDING = "pending",
  SUCCESS = "success",
  /** The salary did not reach the bank. `fundsLocation` says where the money is. */
  FAILED = "failed",
  /** A failed salary that was moved back to the platform balance. */
  REVERSED = "reversed",
}

export enum PaymentProvider {
  PAYSTACK = "paystack",
  BACHS = "bachs",
}

export enum FundsLocation {
  PLATFORM = "platform",
  EMPLOYEE_BALANCE = "employee_balance",
  IN_TRANSIT = "in_transit",
  BANK = "bank",
}

export interface ProviderHistoryEntry {
  at: Date;
  event: string;
  detail?: string;
}

export interface ProviderMeta {
  webhookProcessed: boolean;
  webhookReceivedAt?: Date | null;
  completedAt?: Date | null;
  failureReason?: string | null;
  mode?: BachsMode;
  accountId?: string;
  destinationId?: string;
  transferId?: string;
  transferAttemptedAt?: Date;
  payoutId?: string | null;
  /** Unique per payout attempt; doubles as that attempt's idempotency key. */
  payoutReference?: string;
  payoutAttempt?: number;
  payoutAttemptedAt?: Date | null;
  /** NIP session id, which the employee's bank uses to trace the payment. */
  sessionId?: string;
  returnTransferId?: string;
  lockedUntil?: Date | null;
  history?: ProviderHistoryEntry[];
}

export interface ITransaction {
  _id: ObjectId;
  amountInKobo: number;
  transfer: ObjectId | ITransfer;
  employee: ObjectId | IEmployeeWithBank;
  provider: PaymentProvider;
  providerReference: string;
  status: TransactionStatus;
  fundsLocation?: FundsLocation;
  providerMeta: ProviderMeta;
}
