import { Request, Response } from "express";
import transactionsService from "./transactions.service";
import { successResponse } from "../../utils/response";
import { GetTransactionsQuerySchema } from "./transactions.validators";
import payrollService from "../transfers/payroll.service";

export async function getTransactions(
  req: Request<{}, {}, {}, GetTransactionsQuerySchema>,
  res: Response
) {
  const { sort = "desc", limit = "10", page = "1", search, status } = req.query;

  const result = await transactionsService.getTransactions({
    sort: sort === "desc" ? -1 : 1,
    limit: parseInt(limit),
    page: parseInt(page),
    search,
    status,
  });

  res.send(successResponse("Transactions fetched successfully", result));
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
