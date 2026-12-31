export interface IEmail {
  to: string;
  from: string;
  html: string;
  subject: string;
}

export interface IBank {
  bank_name: string;
  bank_code: string;
}

export interface IAPIResponse<T> {
  data: T;
  message: string;
  success: boolean;
}

export interface VerifiedBankAccount {
  account_number: string;
  account_name: string;
  /** The bank has no name lookup, so the name is the one that was typed. */
  unconfirmed?: boolean;
}

export enum ESortOrder {
  ASC = "asc",
  DESC = "desc",
}

export enum ETransferType {
  SINGLE = "single",
  BULK = "bulk",
}
