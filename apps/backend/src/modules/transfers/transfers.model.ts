import mongoose from "mongoose";
import { ITransfer } from "./transfers.types";
import { ETransferType } from "../../lib/interfaces";
import { PaymentProvider } from "../transactions/transactions.types";

const { Schema, model } = mongoose;

const transferSchema = new Schema<ITransfer>(
  {
    amountInKobo: {
      type: Number,
      required: true,
    },
    type: {
      type: String,
      enum: Object.values(ETransferType),
      default: ETransferType.SINGLE,
      required: true,
    },
    transactionCount: {
      type: Number,
      default: 0,
    },
    payRunKey: { type: String },
    employees: {
      type: [{ type: Schema.Types.ObjectId, ref: "Employee" }],
      default: undefined,
    },
    provider: { type: String, enum: Object.values(PaymentProvider) },
    mode: { type: String, enum: ["sandbox", "live"] },
  },
  {
    timestamps: true,
  }
);

// Partial, because pay runs made before the move to Bachs have no key.
transferSchema.index(
  { payRunKey: 1 },
  { unique: true, partialFilterExpression: { payRunKey: { $type: "string" } } }
);

export const Transfer = model<ITransfer>("Transfer", transferSchema);
