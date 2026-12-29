import mongoose from "mongoose";
import { ETransferType } from "../../lib/interfaces";
import { BachsMode } from "../../lib/bachs.types";
import { PaymentProvider } from "../transactions/transactions.types";
export type ObjectId = mongoose.Types.ObjectId;

export enum TransferStatus {
  PENDING = "pending",
  SUCCESS = "success",
  FAILED = "failed",
  REVERSED = "reversed",
}

export interface ITransfer {
  _id: ObjectId;
  amountInKobo: number;
  type: ETransferType;
  transactionCount: number;
  /** Sent by the client once per pay run, so a repeated request resumes the same run. */
  payRunKey?: string;
  employees?: ObjectId[];
  provider?: PaymentProvider;
  mode?: BachsMode;
}
