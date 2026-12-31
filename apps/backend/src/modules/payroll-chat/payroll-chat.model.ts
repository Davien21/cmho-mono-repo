import mongoose from "mongoose";

const { Schema, model } = mongoose;

export interface IPayrollChat {
  chatId: number;
  userId: number;
  name?: string;
  /** The conversation so far, in the shape the model API takes it. */
  messages: unknown[];
}

const payrollChatSchema = new Schema<IPayrollChat>(
  {
    chatId: { type: Number, required: true, unique: true },
    userId: { type: Number, required: true },
    name: { type: String },
    messages: { type: [Schema.Types.Mixed], default: [] },
  },
  { timestamps: true, minimize: false }
);

export const PayrollChat = model<IPayrollChat>("PayrollChat", payrollChatSchema);

interface IPayrollChatState {
  key: string;
  value: unknown;
}

const payrollChatStateSchema = new Schema<IPayrollChatState>({
  key: { type: String, required: true, unique: true },
  value: { type: Schema.Types.Mixed },
});

export const PayrollChatState = model<IPayrollChatState>(
  "PayrollChatState",
  payrollChatStateSchema
);

/**
 * A message that has arrived and has not been answered yet. Kept so a restart cannot lose it,
 * and removed as soon as it has been dealt with. A PIN is never kept here.
 */
export interface IPayrollChatInbox {
  chatId: number;
  messageId: number;
  message: unknown;
  /** The server process working on it. Another one may pick it up after a restart. */
  heldBy: string;
  receivedAt: Date;
}

const payrollChatInboxSchema = new Schema<IPayrollChatInbox>({
  chatId: { type: Number, required: true },
  messageId: { type: Number, required: true },
  message: { type: Schema.Types.Mixed, required: true },
  heldBy: { type: String, required: true },
  // Nothing is worth answering a day late, so anything left behind clears itself.
  receivedAt: { type: Date, required: true, expires: 24 * 60 * 60 },
});
payrollChatInboxSchema.index({ chatId: 1, messageId: 1 }, { unique: true });

export const PayrollChatInbox = model<IPayrollChatInbox>(
  "PayrollChatInbox",
  payrollChatInboxSchema
);

/** A person let in because the phone number they shared is on the allowed list. */
interface IPayrollChatMember {
  userId: number;
  phone: string;
  name?: string;
}

const payrollChatMemberSchema = new Schema<IPayrollChatMember>(
  {
    userId: { type: Number, required: true, unique: true },
    phone: { type: String, required: true },
    name: { type: String },
  },
  { timestamps: true }
);

export const PayrollChatMember = model<IPayrollChatMember>(
  "PayrollChatMember",
  payrollChatMemberSchema
);
