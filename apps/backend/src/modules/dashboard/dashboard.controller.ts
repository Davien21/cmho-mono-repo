import { successResponse } from "../../utils/response";
import { Request, Response } from "express";

import employeeService from "../employees/employees.service";
import bachsClient from "../../lib/bachs";
import payrollService, {
  MAX_SALARY_KOBO,
  MIN_SALARY_KOBO,
  PAYOUT_FEE_KOBO,
} from "../transfers/payroll.service";
import { env } from "../../config/env";
import { BachsVirtualAccount } from "../../lib/bachs.types";
import { koboToNaira } from "../../utils/money";

export async function getDashboardStats(_req: Request, res: Response) {
  const employeeStats = await employeeService.getEmployeeStats();
  const balance = await payrollService.getPayrollBalance();

  const result = {
    ...employeeStats,
    accountBalance: koboToNaira(balance.availableKobo),
    pendingBalance: koboToNaira(balance.pendingKobo),
    payoutMode: bachsClient.mode,
    payoutFee: koboToNaira(PAYOUT_FEE_KOBO),
    minSalary: koboToNaira(MIN_SALARY_KOBO),
    maxSalary: koboToNaira(MAX_SALARY_KOBO),
  };

  res.send(successResponse("Dashboard stats fetched successfully", result));
}

export async function getAccountBalance(_req: Request, res: Response) {
  const balance = await payrollService.getPayrollBalance();

  const result = {
    accountBalance: koboToNaira(balance.availableKobo),
    pendingBalance: koboToNaira(balance.pendingKobo),
    payoutMode: bachsClient.mode,
  };

  res.send(successResponse("Account balance retrieved successfully", result));
}

// The number never changes once issued, so one successful read per key mode is kept.
const fundingAccounts = new Map<string, BachsVirtualAccount>();

/** The bank account the hospital sends money to. `data` is null when there is none. */
export async function getFundingAccount(_req: Request, res: Response) {
  const mode = bachsClient.mode;
  const account =
    fundingAccounts.get(mode) ??
    (await bachsClient.getVirtualAccount(env.BACHS_FUNDING_ACCOUNT_ID));
  if (account) fundingAccounts.set(mode, account);

  const result = account
    ? {
        accountNumber: account.account_number,
        accountName: account.account_name,
        bankName: account.bank_name,
      }
    : null;

  res.send(successResponse("Funding account retrieved successfully", result));
}
