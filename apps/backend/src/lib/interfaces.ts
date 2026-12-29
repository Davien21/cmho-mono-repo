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
}

export enum ESortOrder {
  ASC = "asc",
  DESC = "desc",
}

export enum ETransferType {
  SINGLE = "single",
  BULK = "bulk",
}
