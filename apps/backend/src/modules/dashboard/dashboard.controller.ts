import { successResponse } from "../../utils/response";
import { Request, Response } from "express";

import employeeService from "../employees/employees.service";
import bachsClient from "../../lib/bachs";
import payrollService from "../transfers/payroll.service";
import { koboToNaira } from "../../utils/money";

export async function getDashboardStats(_req: Request, res: Response) {
  const employeeStats = await employeeService.getEmployeeStats();
  const balance = await payrollService.getPayrollBalance();

  const result = {
    ...employeeStats,
    accountBalance: koboToNaira(balance.availableKobo),
    pendingBalance: koboToNaira(balance.pendingKobo),
    payoutMode: bachsClient.mode,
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
