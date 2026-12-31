import bachsClient from "../../lib/bachs";
import { BachsBank } from "../../lib/bachs.types";
import { BadRequestError } from "../../config/errors";
import { VerifiedBankAccount } from "../../lib/interfaces";

const BANK_LIST_TTL_MS = 60 * 60 * 1000;

class BanksService {
  private cachedBanks: { banks: BachsBank[]; fetchedAt: number } | null = null;

  async getNigerianBanks(): Promise<BachsBank[]> {
    const cache = this.cachedBanks;
    if (cache && Date.now() - cache.fetchedAt < BANK_LIST_TTL_MS) {
      return cache.banks;
    }

    const banks = await bachsClient.listBanks();
    banks.sort((a, b) => a.name.localeCompare(b.name));
    this.cachedBanks = { banks, fetchedAt: Date.now() };

    return banks;
  }

  /**
   * Confirms an account with its bank and returns the holder name the bank gives. Some banks
   * cannot be looked up; for those the caller has to supply the name on the account.
   */
  async validateBank(
    accountNumber: string,
    bankCode: string,
    typedAccountName?: string
  ): Promise<VerifiedBankAccount> {
    const result = await bachsClient.resolveAccount(bankCode, accountNumber);

    if (result.resolved && result.account_name) {
      return { account_number: accountNumber, account_name: result.account_name };
    }

    if (result.lookup_supported) {
      throw new BadRequestError("Invalid Account Details");
    }

    const accountName = typedAccountName?.trim();
    if (!accountName) {
      throw new BadRequestError(
        "This bank cannot confirm account names. Enter the name exactly as it appears on the account."
      );
    }

    return {
      account_number: accountNumber,
      account_name: accountName,
      unconfirmed: true,
    };
  }
}

const banksService = new BanksService();

export default banksService;
