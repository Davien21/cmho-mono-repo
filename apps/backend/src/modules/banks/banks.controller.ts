import { successResponse } from "../../utils/response";
import { Request, Response } from "express";
import banksService from "./banks.service";

export async function verifyAccount(req: Request, res: Response) {
  const { account_number, bank_code, account_name } = req.body;

  const data = await banksService.validateBank(
    account_number,
    bank_code,
    account_name
  );

  res.send(successResponse("Account verified successfully", data));
}

export async function getNigerianBanks(_req: Request, res: Response) {
  const banks = await banksService.getNigerianBanks();

  res.send(successResponse("Banks fetched successfully", banks));
}
