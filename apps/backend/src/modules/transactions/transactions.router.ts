import express from "express";
const router = express.Router();

import { authenticate } from "../../middlewares/authentication";
import {
  getMonthlySummary,
  getTransactions,
  getUnfinishedPayments,
  retryFailedPayout,
  returnFailedSalary,
} from "./transactions.controller";
import validator from "../../middlewares/validator";
import { getTransactionsSchema } from "./transactions.validators";

router.get(
  "/transactions",
  authenticate,
  validator(getTransactionsSchema, "query"),
  getTransactions
);

router.get("/transactions/months", authenticate, getMonthlySummary);
router.get("/transactions/unfinished", authenticate, getUnfinishedPayments);
router.post("/transactions/:id/retry-payout", authenticate, retryFailedPayout);
router.post("/transactions/:id/return-funds", authenticate, returnFailedSalary);

export default router;
