import mongoose from "mongoose";
import { IEmployeeBank } from "../employees/employees.types";

const { Schema, model } = mongoose;
type ObjectId = mongoose.Types.ObjectId;

export enum StaffChangeStatus {
  DRAFT = "draft",
  APPLYING = "applying",
  APPLIED = "applied",
  CANCELLED = "cancelled",
}

export type StaffAction = "add" | "update" | "remove";

export interface IStaffChangeItem {
  action: StaffAction;
  employee: ObjectId | null;
  /** The person as they are known now, or the name a new record will get. */
  name: string;
  set: {
    name?: string;
    salary?: number;
    position?: string;
    email?: string;
    bank?: IEmployeeBank;
  };
  /** What the record holds today, for showing the change. */
  salaryBefore: number | null;
  notes: string[];
  blockedReason: string | null;
}

export interface IStaffChange {
  _id: ObjectId;
  chatId: number;
  requestedBy: number;
  status: StaffChangeStatus;
  items: IStaffChangeItem[];
  cardMessageId?: number | null;
  expiresAt: Date;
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

const itemSchema = new Schema<IStaffChangeItem>(
  {
    action: { type: String, enum: ["add", "update", "remove"], required: true },
    employee: { type: Schema.Types.ObjectId, ref: "Employee", default: null },
    name: { type: String, required: true },
    set: {
      name: { type: String },
      salary: { type: Number },
      position: { type: String },
      email: { type: String },
      bank: { type: bankSchema },
    },
    salaryBefore: { type: Number, default: null },
    notes: { type: [String], default: [] },
    blockedReason: { type: String, default: null },
  },
  { _id: false }
);

const staffChangeSchema = new Schema<IStaffChange>(
  {
    chatId: { type: Number, required: true, index: true },
    requestedBy: { type: Number, required: true },
    status: {
      type: String,
      enum: Object.values(StaffChangeStatus),
      default: StaffChangeStatus.DRAFT,
    },
    items: { type: [itemSchema], required: true },
    cardMessageId: { type: Number, default: null },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true }
);

export const StaffChange = model<IStaffChange>("StaffChange", staffChangeSchema);

export const readyItems = (change: Pick<IStaffChange, "items">) =>
  change.items.filter((item) => !item.blockedReason);
