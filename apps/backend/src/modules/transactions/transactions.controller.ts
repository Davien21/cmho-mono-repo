import { Request, Response } from "express";
import transactionsService from "./transactions.service";
import { successResponse } from "../../utils/response";
import { GetTransactionsQuerySchema } from "./transactions.validators";
import payrollService from "../transfers/payroll.service";
import bachsClient from "../../lib/bachs";

export async function getTransactions(
  req: Request<{}, {}, {}, GetTransactionsQuerySchema>,
  res: Response
) {
  const {
    sort = "desc",
    limit = "10",
    page = "1",
    search,
    status,
    month,
    employee,
  } = req.query;

  const result = await transactionsService.getTransactions({
    sort: sort === "desc" ? -1 : 1,
    limit: parseInt(limit),
    page: parseInt(page),
    search,
    status,
    month,
    employee,
  });

  res.send(successResponse("Transactions fetched successfully", result));
}

export async function getMonthlySummary(_req: Request, res: Response) {
  const months = await transactionsService.getMonthlySummary();

  res.send(successResponse("Monthly payments fetched successfully", months));
}

export async function getUnfinishedPayments(_req: Request, res: Response) {
  const payments = bachsClient.isConfigured
    ? await transactionsService.getUnfinishedPayments(bachsClient.mode)
    : [];

  res.send(
    successResponse("Unfinished payments fetched successfully", payments)
  );
}

export async function retryFailedPayout(req: Request, res: Response) {
  const transaction = await payrollService.retryPayout(req.params.id);

  res.send(successResponse("Payout sent again", transaction));
}

export async function returnFailedSalary(req: Request, res: Response) {
  const transaction = await payrollService.returnFunds(req.params.id);

  res.send(
    successResponse("Salary returned to the platform balance", transaction)
  );
}
