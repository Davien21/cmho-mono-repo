import { Request, Response } from "express";
import employeeService from "./employees.service";
import { successResponse } from "../../utils/response";
import banksService from "../banks/banks.service";
import { IEmployee, IEmployeeBank } from "./employees.types";
import { GetEmployeesQuerySchema } from "./employees.validators";
import { NotFoundError } from "../../config/errors";
import employeePayoutAccountService from "./employee-payout-account.service";

type BankInput = Partial<IEmployeeBank>;

interface EmployeeInput {
  name: string;
  email?: string | null;
  position: string;
  salary: number;
  bank?: BankInput;
}

const isSameBank = (saved: IEmployeeBank | null, input: BankInput) =>
  saved?.bank_code === input.bank_code &&
  saved?.account_number === input.account_number;

const verifyBank = async (input: BankInput): Promise<IEmployeeBank> => {
  const verified = await banksService.validateBank(
    input.account_number ?? "",
    input.bank_code ?? "",
    input.account_name
  );

  return {
    bank_name: input.bank_name ?? "",
    bank_code: input.bank_code ?? "",
    account_name: verified.account_name,
    account_number: verified.account_number,
  };
};

const savedMessage = (action: string, payoutSetupError: string | null) =>
  payoutSetupError
    ? `Employee ${action}, but their payout account is not ready: ${payoutSetupError}`
    : `Employee ${action} successfully`;

export async function getEmployees(
  req: Request<{}, {}, {}, GetEmployeesQuerySchema>,
  res: Response
) {
  const { sort = "asc", limit = "10", page = "1" } = req.query;

  const employees = await employeeService.getEmployees({
    sort: sort === "desc" ? -1 : 1,
    limit: parseInt(limit),
    page: parseInt(page),
  });

  res.send(successResponse("Employees fetched successfully", employees));
}

export async function createEmployee(req: Request, res: Response) {
  const { name, email, position, salary, bank: bankInput } =
    req.body as EmployeeInput;

  const bank = bankInput ? await verifyBank(bankInput) : null;

  const employee = await employeeService.create({
    name,
    email: email || null,
    position,
    salary,
    bank,
  });

  const payoutSetupError = await employeePayoutAccountService.provisionOnSave(
    employee.toObject()
  );

  res.send(successResponse(savedMessage("created", payoutSetupError), employee));
}

export async function updateEmployee(req: Request, res: Response) {
  const { id } = req.params;
  const { name, email, position, salary, bank: bankInput } =
    req.body as EmployeeInput;

  const employee = await employeeService.findById(id).lean();
  if (!employee) throw new NotFoundError("Employee not found");

  const hasNewBank = Boolean(bankInput) && !isSameBank(employee.bank, bankInput!);
  const bank = hasNewBank ? await verifyBank(bankInput!) : employee.bank;

  const updated = await employeeService
    .update(id, {
      name,
      email: email === undefined ? employee.email : email || null,
      position,
      salary,
      bank,
    })
    .lean();

  const payoutSetupError = updated
    ? await employeePayoutAccountService.provisionOnSave(updated as IEmployee)
    : null;

  res.send(successResponse(savedMessage("updated", payoutSetupError)));
}
