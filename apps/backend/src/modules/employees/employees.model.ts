import mongoose from "mongoose";
import { IEmployee } from "./employees.types";

const { Schema, model } = mongoose;

const bankSchema = new Schema(
  {
    bank_id: { type: Number, required: false },
    bank_name: { type: String, required: true, trim: true },
    account_name: { type: String, required: true, trim: true },
    account_number: { type: String, required: true, trim: true },
    bank_code: { type: String, required: true, trim: true },
  },
  { _id: false }
);

const bachsAccountSchema = new Schema(
  {
    account_id: { type: String, default: null },
    destination_id: { type: String, default: null },
    destination_bank: { type: String, default: null },
  },
  { _id: false }
);

const employeeSchema = new Schema<IEmployee>(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, default: null, trim: true, lowercase: true },
    salary: { type: Number, required: true },
    position: { type: String, required: true, trim: true },
    bank: {
      type: bankSchema,
      default: null,
    },
    last_paid_on: { type: Date, default: null },
    bachs_accounts: {
      sandbox: { type: bachsAccountSchema, default: undefined },
      live: { type: bachsAccountSchema, default: undefined },
    },
    isPayee: { type: Boolean, default: false },
    isDeleted: { type: Boolean, required: false, default: false },
    deletedAt: { type: Date, required: false, default: null },
  },
  { timestamps: true }
);

export default model<IEmployee>("Employee", employeeSchema);
