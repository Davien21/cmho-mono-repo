import * as yup from "yup";
import { IEmployee } from "./employees.types";
import { paginationQuerySchema } from "../../validators/general.validator";

const bankSchema = yup
  .object({
    bank_name: yup.string().label("Bank Name"),
    bank_code: yup.string().label("Bank Code"),
    account_number: yup.string().label("Account Number"),
    account_name: yup.string().label("Account Name"),
  })
  .label("Bank");

const emailSchema = yup.string().trim().email().nullable().label("Email");

export const createEmployeeSchema = yup
  .object<IEmployee>({
    name: yup.string().required().label("Name"),
    email: emailSchema,
    salary: yup.number().required().label("Salary"),
    position: yup.string().required().label("Position"),
    bank: bankSchema,
  })
  .required();

export const updateEmployeeSchema = yup.object<IEmployee>({
  name: yup.string().label("Name"),
  email: emailSchema,
  salary: yup.number().label("Salary"),
  position: yup.string().label("Position"),
  bank: bankSchema,
});

export const getEmployeesSchema = paginationQuerySchema;

export type GetEmployeesQuerySchema = yup.InferType<typeof getEmployeesSchema>;
