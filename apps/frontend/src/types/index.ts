export interface IAPIResponse<T> {
  data: T;
  message: string;
  success: boolean;
}

export interface IAPIError extends IAPIResponse<null> {
  success: false;
}

export interface BankAccount {
  bankName: string;
  accountNumber: string;
}

export type IConfirmationDialogType = "danger" | "warning" | "info";

export interface IConfirmationDialog {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  onConfirm: () => void;
  onCancel?: () => void;
  type?: IConfirmationDialogType;
  isLoading?: boolean;
}

export interface IBank {
  name: string;
  code: string;
}

export interface IUserBank {
  bank_id?: number;
  bank_name: string;
  bank_code: string;
  account_name: string;
  account_number: string;
}

export interface IEmployee {
  _id: string;
  name: string;
  email?: string | null;
  salary: number;
  position: string;
  bank: IUserBank | null;
  last_paid_on: Date | string | null;
}

export interface IAddEmployeeRequest {
  name: string;
  email?: string | null;
  salary: number;
  position: string;
  bank?: Omit<IUserBank, "account_name" | "bank_id"> & {
    account_name?: string;
  };
}

export interface IUpdateEmployeeRequest extends IAddEmployeeRequest {
  id: string;
}

export interface IGetEmployeesParams {
  page?: number;
  limit?: number;
  sort?: "asc" | "desc";
}

export interface IDashboardStats {
  totalEmployees: number;
  totalMonthlySalaries: number;
  accountBalance: number;
  pendingBalance?: number;
  payoutMode?: "sandbox" | "live";
  payoutFee?: number;
  minSalary?: number;
  maxSalary?: number;
}

export interface IFundingAccount {
  accountNumber: string;
  accountName: string;
  bankName: string;
}

export interface IVerifiedBankAccount {
  account_number: string;
  account_name: string;
}

export interface IVerifyBankAccountRequest {
  bank_code: string;
  account_number: string;
  account_name?: string;
}

export interface RTKQueryAPIError {
  data: IAPIError;
  status: number;
}

export interface ITransfer {
  _id: string;
  amountInKobo: number;
  payRunKey?: string;
  transactionCount: number;
  createdAt: string;
  updatedAt: string;
}

export enum ITransactionStatus {
  PENDING = "pending",
  SUCCESS = "success",
  FAILED = "failed",
  REVERSED = "reversed",
}

export enum IFundsLocation {
  PLATFORM = "platform",
  EMPLOYEE_BALANCE = "employee_balance",
  IN_TRANSIT = "in_transit",
  BANK = "bank",
}

export interface IPayRunRequest {
  employeeIds: string[];
  payRunKey: string;
}

export interface ITransaction {
  _id: string;
  amountInKobo: number;
  transfer: string;
  employee: IEmployee;
  status: ITransactionStatus;
  provider?: "paystack" | "bachs";
  providerReference?: string;
  fundsLocation?: IFundsLocation;
  providerMeta?: {
    failureReason?: string | null;
    payoutAttempt?: number;
    completedAt?: string | null;
    sessionId?: string;
  };
  __v: number;
  createdAt: string;
  updatedAt: string;
}

export interface IPaymentMonth {
  month: string;
  paidKobo: number;
  paidCount: number;
  pendingCount: number;
  failedCount: number;
  returnedCount: number;
}

export interface IReconcileSummary {
  checked: number;
  success: number;
  failed: number;
  pending: number;
}

export interface ITransferDetails extends ITransfer {
  transactions: ITransaction[];
}

export interface IQueryMeta {
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPrevPage: boolean;
}

export interface ITransferResponse {
  transfers: ITransfer[];
  meta: IQueryMeta;
}

export enum ESortOrder {
  ASC = "asc",
  DESC = "desc",
}

export interface IGetTransfersParams {
  page?: number;
  limit?: number;
  sort?: ESortOrder;
}

export enum AdminRole {
  INVENTORY_MANAGER = "INVENTORY_MANAGER",
  INVENTORY_EDITOR = "INVENTORY_EDITOR",
}

export interface IAdmin {
  _id: string;
  name: string;
  email: string;
  isSuperAdmin: boolean;
  roles: string[];
  status: string;
  createdAt?: string;
  updatedAt?: string;
}
