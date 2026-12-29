import mongoose from "mongoose";
import {
  FundsLocation,
  ITransaction,
  PaymentProvider,
  ProviderMeta,
  TransactionStatus,
} from "./transactions.types";

const { Schema, model } = mongoose;

const providerMetaSchema = new Schema<ProviderMeta>(
  {
    webhookProcessed: { type: Boolean, default: false, required: true },
    webhookReceivedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    failureReason: { type: String, default: null },
    mode: { type: String, enum: ["sandbox", "live"] },
    accountId: { type: String },
    destinationId: { type: String },
    transferId: { type: String },
    transferAttemptedAt: { type: Date },
    payoutId: { type: String },
    payoutReference: { type: String },
    payoutAttempt: { type: Number },
    payoutAttemptedAt: { type: Date },
    sessionId: { type: String },
    returnTransferId: { type: String },
    lockedUntil: { type: Date, default: null },
    history: {
      type: [
        new Schema(
          { at: Date, event: String, detail: String },
          { _id: false }
        ),
      ],
      default: undefined,
    },
  },
  { _id: false }
);

export const transactionSchema = new Schema<ITransaction>(
  {
    amountInKobo: {
      type: Number,
      required: true,
    },
    transfer: {
      type: Schema.Types.ObjectId,
      ref: "Transfer",
      required: true,
    },
    employee: {
      type: Schema.Types.ObjectId,
      ref: "Employee",
      required: true,
    },
    provider: {
      type: String,
      enum: Object.values(PaymentProvider),
      default: PaymentProvider.BACHS,
      required: true,
    },
    providerReference: {
      type: String,
      required: true,
    },
    status: {
      type: String,
      enum: Object.values(TransactionStatus),
      default: TransactionStatus.PENDING,
      required: true,
    },
    fundsLocation: {
      type: String,
      enum: Object.values(FundsLocation),
    },
    providerMeta: {
      type: providerMetaSchema,
      default: () => ({}),
      required: true,
    },
  },
  {
    timestamps: true,
  }
);

transactionSchema.index({ "providerMeta.payoutReference": 1 }, { sparse: true });
// One payment per employee per pay run. Partial, because Paystack-era runs were not held to it.
transactionSchema.index(
  { transfer: 1, employee: 1 },
  { unique: true, partialFilterExpression: { provider: "bachs" } }
);
transactionSchema.index({ status: 1, provider: 1 });

export const Transaction = model<ITransaction>(
  "Transaction",
  transactionSchema
);

/**
 * Transactions written before the move to Bachs used Paystack field names. This renames
 * them in place and is a no-op once done, so it is safe on every start.
 */
export async function renameLegacyPaystackFields(): Promise<number> {
  const result = await Transaction.collection.updateMany(
    { paystackTxReference: { $exists: true } },
    {
      $rename: {
        paystackTxReference: "providerReference",
        paystackMeta: "providerMeta",
      },
      $set: { provider: PaymentProvider.PAYSTACK },
    }
  );

  return result.modifiedCount;
}
