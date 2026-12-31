import mongoose from "mongoose";
import { BachsMode } from "../../lib/bachs.types";
import { IEmployeeBank } from "../employees/employees.types";

const { Schema, model } = mongoose;
type ObjectId = mongoose.Types.ObjectId;

export enum PayPlanStatus {
  DRAFT = "draft",
  /** Approved with a tap, to be sent by the server at `sendAt`. */
  SCHEDULED = "scheduled",
  STARTING = "starting",
  PAYING = "paying",
  DONE = "done",
  CANCELLED = "cancelled",
  FAILED = "failed",
}

export type Repeat = "weekly" | "monthly";

export interface IPayPlanLine {
  /** The name as written on the list the owner sent. */
  listedName: string;
  /** The name on the employee record, or the name a new record will get. */
  name: string;
  employee: ObjectId | null;
  /**
   * The id a new person's record will get. Fixed when the plan is made, so the provider can
   * be told about them before anyone taps Pay and paying finds that same set-up.
   */
  reservedEmployee?: ObjectId | null;
  amountKobo: number;
  bank: IEmployeeBank | null;
  email: string | null;
  isNewPerson: boolean;
  /** On the staff list, as opposed to someone only ever paid as an outsider. */
  onStaffList: boolean;
  salaryOnRecordKobo: number | null;
  bankChanged: boolean;
  notes: string[];
  /** Set when this person cannot be paid from this plan. */
  blockedReason: string | null;
}

export interface IPayPlan {
  _id: ObjectId;
  chatId: number;
  requestedBy: number;
  mode: BachsMode;
  status: PayPlanStatus;
  source: string;
  lines: IPayPlanLine[];
  payRunKey: string;
  transfer?: ObjectId | null;
  /** The Telegram message that carries this plan's buttons. */
  cardMessageId?: number | null;
  progressMessageId?: number | null;
  lastProgress?: string | null;
  failureReason?: string | null;
  slowNoticeSent?: boolean;
  /** People new on this plan whom the user has already been asked about adding to staff. */
  addAsked?: ObjectId[];
  /** Staff paid an amount other than their salary, whom the user was asked about. */
  salaryAsked?: ObjectId[];
  expiresAt: Date;
  /** Set when the user asked for this to be sent later instead of on the tap. */
  sendAt?: Date | null;
  scheduledBy?: number | null;
  scheduledAt?: Date | null;
  reminderSent?: boolean;
  /** Set when this is to be sent again every week or every month after `sendAt`. */
  repeat?: Repeat | null;
  /** For a monthly repeat: the day of the month asked for, kept through shorter months. */
  repeatDay?: number | null;
  /** How many payments the series makes in all. Not set: it repeats until it is stopped. */
  repeatTimes?: number | null;
  /** Set while the chat has still to be told that this scheduled plan was not sent. */
  owedNotSent?: { due: Date; isOperational: boolean } | null;
  /** The first plan of a repeating payment, shared by every later one. */
  series?: ObjectId | null;
  occurrence?: number;
  createdAt: Date;
  updatedAt: Date;
}

const bankSchema = new Schema<IEmployeeBank>(
  {
    bank_name: { type: String, required: true },
    bank_code: { type: String, required: true },
    account_name: { type: String, required: true },
    account_number: { type: String, required: true },
  },
  { _id: false }
);

const lineSchema = new Schema<IPayPlanLine>(
  {
    listedName: { type: String, required: true },
    name: { type: String, required: true },
    employee: { type: Schema.Types.ObjectId, ref: "Employee", default: null },
    reservedEmployee: { type: Schema.Types.ObjectId, default: null },
    amountKobo: { type: Number, required: true },
    bank: { type: bankSchema, default: null },
    email: { type: String, default: null },
    isNewPerson: { type: Boolean, default: false },
    onStaffList: { type: Boolean, default: false },
    salaryOnRecordKobo: { type: Number, default: null },
    bankChanged: { type: Boolean, default: false },
    notes: { type: [String], default: [] },
    blockedReason: { type: String, default: null },
  },
  { _id: false }
);

const payPlanSchema = new Schema<IPayPlan>(
  {
    chatId: { type: Number, required: true, index: true },
    requestedBy: { type: Number, required: true },
    mode: { type: String, enum: ["sandbox", "live"], required: true },
    status: {
      type: String,
      enum: Object.values(PayPlanStatus),
      default: PayPlanStatus.DRAFT,
      index: true,
    },
    source: { type: String, required: true },
    lines: { type: [lineSchema], required: true },
    payRunKey: { type: String, required: true, unique: true },
    transfer: { type: Schema.Types.ObjectId, ref: "Transfer", default: null },
    cardMessageId: { type: Number, default: null },
    progressMessageId: { type: Number, default: null },
    lastProgress: { type: String, default: null },
    failureReason: { type: String, default: null },
    slowNoticeSent: { type: Boolean, default: false },
    addAsked: { type: [Schema.Types.ObjectId], default: [] },
    salaryAsked: { type: [Schema.Types.ObjectId], default: [] },
    expiresAt: { type: Date, required: true },
    sendAt: { type: Date, default: null },
    scheduledBy: { type: Number, default: null },
    scheduledAt: { type: Date, default: null },
    reminderSent: { type: Boolean, default: false },
    repeat: { type: String, enum: ["weekly", "monthly", null], default: null },
    repeatDay: { type: Number, default: null },
    repeatTimes: { type: Number, default: null },
    owedNotSent: {
      type: new Schema({ due: Date, isOperational: Boolean }, { _id: false }),
      default: null,
    },
    series: { type: Schema.Types.ObjectId, default: null },
    occurrence: { type: Number, default: 0 },
  },
  { timestamps: true }
);

// Sparse, so the look for plans still owed a message on every watch pass reads only those.
payPlanSchema.index({ "owedNotSent.due": 1 }, { sparse: true });

export const PayPlan = model<IPayPlan>("PayPlan", payPlanSchema);

export const payableLines = (plan: Pick<IPayPlan, "lines">) =>
  plan.lines.filter((line) => !line.blockedReason);

export const differsFromSalary = (line: IPayPlanLine) =>
  line.onStaffList &&
  line.salaryOnRecordKobo !== null &&
  line.salaryOnRecordKobo !== line.amountKobo;
