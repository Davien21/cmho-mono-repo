import { Request, Response } from "express";
import { BadRequestError, NotFoundError } from "../../config/errors";
import { successResponse } from "../../utils/response";
import transfersService from "./transfers.service";
import payrollService from "./payroll.service";
import { ESortOrder, ETransferType } from "../../lib/interfaces";

import { TransferQuerySchema } from "./transfers.validation";
import {
  FundsLocation,
  TransactionStatus,
} from "../transactions/transactions.types";
import transactionsService from "../transactions/transactions.service";

/**
 * Pay one employee and wait for Bachs to accept the payout
 */
export async function initiateSingleTransfer(req: Request, res: Response) {
  const { employeeIds, payRunKey } = req.body;

  const { transfer, resumed } = await payrollService.startPayRun({
    employeeIds: [employeeIds[0]],
    payRunKey,
    type: ETransferType.SINGLE,
  });
  await payrollService.processPayRun(transfer._id);

  const [transaction] = await transactionsService.getTransactionsByTransferId(
    String(transfer._id)
  );

  if (transaction?.status === TransactionStatus.FAILED) {
    const reason =
      transaction.providerMeta.failureReason || "Transfer initiation failed";
    const isHeldForEmployee =
      transaction.fundsLocation === FundsLocation.EMPLOYEE_BALANCE;
    throw new BadRequestError(
      isHeldForEmployee
        ? `${reason} The salary is held in the employee's Bachs balance: retry the payout or return it.`
        : reason
    );
  }

  const message = resumed
    ? "This payment was already started"
    : "Transfer initiated successfully";
  res.send(successResponse(message, { transfer, transaction, resumed }));
}

/**
 * Open a pay run for several employees. The payments are sent a few at a time after the
 * response, so progress is read from the transfer's transactions.
 */
export async function initiateBulkTransfers(req: Request, res: Response) {
  const { employeeIds, payRunKey } = req.body;

  const { transfer, resumed } = await payrollService.startPayRun({
    employeeIds,
    payRunKey,
    type: ETransferType.BULK,
  });
  payrollService.processPayRunInBackground(transfer._id);

  const message = resumed
    ? "This pay run was already started"
    : "Bulk payment initiated successfully";
  res.send(successResponse(message, { transfer, resumed }));
}

/**
 * Ask Bachs for the result of every payment that is still pending
 */
export async function reconcilePendingPayments(_req: Request, res: Response) {
  const summary = await payrollService.reconcile({ minAgeMs: 0 });

  res.send(successResponse("Pending payments checked", summary));
}

/**
 * Get transactions by transfer ID
 */
export async function getTransactionsByTransferId(req: Request, res: Response) {
  const { transferId } = req.params;

  if (!transferId) {
    throw new BadRequestError("Transfer ID is required");
  }

  const result = await transactionsService.getTransactionsByTransferId(
    transferId
  );

  res.send(successResponse("Transactions retrieved successfully", result));
}

/**
 * Get stored transfers from database with filtering, sorting, and pagination
 */
export async function getStoredTransfers(
  req: Request<{}, {}, {}, TransferQuerySchema>,
  res: Response
) {
  const {
    page = "1",
    limit = "10",
    sort = ESortOrder.DESC,
    status,
  } = req.query;

  console.log({ page, limit, sort, status });

  const result = await transfersService.getTransfers({
    page: parseInt(page),
    limit: parseInt(limit),
    sort,
    status,
  });

  res.send(successResponse("Transfers retrieved successfully", result));
}

/**
 * Get transactions from database with filtering, sorting, and pagination
 */
export async function getTransactionsOnTransfer(req: Request, res: Response) {
  const { transferId } = req.params;

  const transfer = await transfersService.findById(transferId);

  if (!transfer) throw new NotFoundError("Transfer not found");

  const transactions = await transactionsService.getTransactionsByTransferId(
    transferId
  );

  res.send(
    successResponse("Transactions retrieved successfully", {
      ...transfer,
      transactions,
    })
  );
}

/**
 * Get transfer statistics
 */
export async function getTransferStats(_req: Request, res: Response) {
  const result = await transfersService.getTransferStats();

  res.send(
    successResponse("Transfer statistics retrieved successfully", result)
  );
}
