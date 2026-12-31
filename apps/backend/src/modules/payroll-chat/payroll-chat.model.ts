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
