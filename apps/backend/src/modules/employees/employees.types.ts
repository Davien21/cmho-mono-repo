import mongoose from "mongoose";
import { BachsMode } from "../../lib/bachs.types";

export type ObjectId = mongoose.Types.ObjectId;

export interface IEmployeeBank {
  bank_name: string;
  bank_code: string;
  /** Only on records saved while Paystack verified accounts. */
  bank_id?: number;
  account_name: string;
  account_number: string;
}

export interface IEmployeeBachsAccount {
  account_id?: string;
  destination_id?: string;
  /** The `bank_code:account_number` the saved destination was created for. */
  destination_bank?: string;
}

export interface IEmployee {
  _id: ObjectId;
  name: string;
  email?: string | null;
  salary: number;
  position: string;
  bank: IEmployeeBank | null;
  /** Sandbox and live ids never mix: each key mode has its own connected account. */
  bachs_accounts?: Partial<Record<BachsMode, IEmployeeBachsAccount>>;
  last_paid_on?: Date | null;
  /** Paid through the chat without being on the staff list. Hidden from staff lists and totals. */
  isPayee?: boolean;
  isDeleted?: boolean;
  deletedAt?: Date;
}

export interface IEmployeeWithBank extends IEmployee {
  bank: IEmployeeBank;
}
