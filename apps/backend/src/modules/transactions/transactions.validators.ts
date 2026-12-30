import * as yup from "yup";
import { paginationQuerySchema } from "../../validators/general.validator";
import { TransactionStatus } from "./transactions.types";

export const getTransactionsSchema = paginationQuerySchema.shape({
  search: yup.string().optional().label("Search query"),
  status: yup
    .string()
    .optional()
    .oneOf(Object.values(TransactionStatus), "Invalid transaction status")
    .label("Transaction status filter"),
  month: yup
    .string()
    .optional()
    .matches(/^\d{4}-(0[1-9]|1[0-2])$/, "Month must look like 2026-12")
    .label("Month"),
  employee: yup
    .string()
    .optional()
    .matches(/^[0-9a-fA-F]{24}$/, "Invalid employee ID")
    .label("Employee"),
});

export type GetTransactionsQuerySchema = yup.InferType<
  typeof getTransactionsSchema
>;
