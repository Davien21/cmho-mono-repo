import axios, { AxiosError, AxiosInstance, Method } from "axios";
import crypto from "crypto";
import { env } from "../config/env";
import { koboToNairaString, nairaStringToKobo } from "../utils/money";
import {
  BachsAccount,
  BachsAccountResolution,
  BachsBalance,
  BachsBank,
  BachsErrorBody,
  BachsMode,
  BachsPayout,
  BachsPayoutDestination,
  BachsTransfer,
  BachsVirtualAccount,
} from "./bachs.types";

const BASE_URLS: Record<BachsMode, string> = {
  sandbox: "https://sandbox-api.bachs.io",
  live: "https://api.bachs.io",
};

// Bachs allows 100 requests a minute in sandbox and 500 in live. These gaps keep a
// long pay run under the limit and leave room for dashboard and webhook traffic.
const MIN_REQUEST_GAP_MS: Record<BachsMode, number> = {
  sandbox: 700,
  live: 150,
};

const REQUEST_TIMEOUT_MS = 30_000;
const MAX_RETRIES = 3;
const MAX_RETRY_WAIT_MS = 30_000;
const LIST_PAGE_SIZE = 100;
const MAX_LIST_PAGES = 5;
const CURRENCY = "NGN";

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export const bachsModeFromKey = (key: string): BachsMode => {
  if (key.startsWith("sk_live_")) return "live";
  if (key.startsWith("sk_sandbox_")) return "sandbox";
  throw new Error("BACHS_API_KEY must start with sk_sandbox_ or sk_live_");
};

export class BachsError extends Error {
  isOperational = true;
  statusCode: number;
  code?: string;
  /**
   * True only when Bachs answered and turned the request down, so nothing happened.
   * False for timeouts, network errors, 5xx, rate limits and key conflicts: after those
   * a write may still have gone through.
   */
  refused: boolean;

  constructor(
    message: string,
    options: { statusCode?: number; code?: string; refused?: boolean } = {}
  ) {
    super(message);
    this.name = "BachsError";
    this.statusCode = options.statusCode ?? 502;
    this.code = options.code;
    this.refused = options.refused ?? false;
  }
}

const UNSETTLED_STATUSES = [409, 429];

const describeErrorBody = (body: BachsErrorBody | undefined): string => {
  if (typeof body?.detail === "string") return body.detail;
  if (body?.detail) return JSON.stringify(body.detail).slice(0, 300);
  return "Bachs refused the request";
};

const toBachsError = (error: unknown): BachsError => {
  if (error instanceof BachsError) return error;

  const response = (error as AxiosError<BachsErrorBody>)?.response;
  if (!response) return new BachsError("Could not reach Bachs");

  const isServerError = response.status >= 500;
  return new BachsError(describeErrorBody(response.data), {
    statusCode: isServerError ? 502 : 400,
    code: response.data?.error_code,
    refused: !isServerError && !UNSETTLED_STATUSES.includes(response.status),
  });
};

const retryAfterMs = (error: unknown): number | null => {
  const header = (error as AxiosError)?.response?.headers?.["retry-after"];
  const seconds = Number(header);
  if (!header || !Number.isFinite(seconds)) return null;
  return Math.min(seconds * 1000, MAX_RETRY_WAIT_MS);
};

const bodyFingerprint = (body: unknown) =>
  crypto.createHash("sha256").update(JSON.stringify(body)).digest("hex").slice(0, 16);

interface RequestOptions {
  method: Method;
  path: string;
  params?: Record<string, string | number>;
  body?: unknown;
  accountId?: string;
  idempotencyKey?: string;
}

interface WriteOptions {
  body: unknown;
  idempotencyKey: string;
  accountId?: string;
}

class BachsClient {
  private connection: { http: AxiosInstance; mode: BachsMode } | null = null;
  private nextRequestAt = 0;

  get isConfigured(): boolean {
    return Boolean(env.BACHS_API_KEY);
  }

  get mode(): BachsMode {
    return this.connect().mode;
  }

  private connect() {
    if (this.connection) return this.connection;

    const key = env.BACHS_API_KEY;
    if (!key) {
      throw new BachsError("Payouts are not set up: BACHS_API_KEY is missing", {
        statusCode: 503,
      });
    }

    const mode = bachsModeFromKey(key);
    const http = axios.create({
      baseURL: BASE_URLS[mode],
      timeout: REQUEST_TIMEOUT_MS,
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
    });

    this.connection = { http, mode };
    return this.connection;
  }

  private async waitForTurn(mode: BachsMode) {
    const now = Date.now();
    const turn = Math.max(now, this.nextRequestAt);
    this.nextRequestAt = turn + MIN_REQUEST_GAP_MS[mode];
    if (turn > now) await wait(turn - now);
  }

  private async request<T>(options: RequestOptions): Promise<T> {
    const { http, mode } = this.connect();
    const isWrite = options.method !== "GET";
    const headers: Record<string, string> = {};
    if (options.accountId) headers["X-Account-Id"] = options.accountId;
    if (options.idempotencyKey) {
      headers["Idempotency-Key"] = options.idempotencyKey;
    }

    for (let attempt = 0; ; attempt++) {
      await this.waitForTurn(mode);

      try {
        const response = await http.request<T>({
          method: options.method,
          url: options.path,
          params: options.params,
          data: options.body,
          headers,
        });
        return response.data;
      } catch (error) {
        const bachsError = toBachsError(error);
        const status = (error as AxiosError)?.response?.status;
        // A 429 or an in-flight duplicate never ran the request, so the same call is safe to
        // send again. Any other failed write is left to the caller to reconcile.
        const wasNotProcessed =
          status === 429 || bachsError.code === "IDEMPOTENCY_IN_PROGRESS";
        const isRetryableRead = !isWrite && (!status || status >= 500);

        if (attempt >= MAX_RETRIES || !(wasNotProcessed || isRetryableRead)) {
          throw bachsError;
        }

        await wait(retryAfterMs(error) ?? 1000 * (attempt + 1));
      }
    }
  }

  private get<T>(
    path: string,
    options: { params?: Record<string, string | number>; accountId?: string } = {}
  ) {
    return this.request<T>({ method: "GET", path, ...options });
  }

  private post<T>(path: string, options: WriteOptions) {
    return this.request<T>({ method: "POST", path, ...options });
  }

  async createStaffAccount(staff: {
    employeeId: string;
    name: string;
    email: string;
  }): Promise<BachsAccount> {
    const [firstName, ...otherNames] = staff.name.trim().split(/\s+/);
    const body = {
      contact_email: staff.email,
      display_name: staff.name,
      first_name: firstName,
      last_name: otherNames.join(" ") || firstName,
      country: "NG",
      entity_type: "individual",
      capabilities: { payouts: { requested: true } },
      responsibilities: {
        losses: { collector: "platform" },
        fees: { collector: "platform" },
      },
      dashboard: "none",
      metadata: { employee_id: staff.employeeId },
    };

    const account = await this.post<BachsAccount>("/v1/accounts", {
      body,
      idempotencyKey: `cmho-account-${staff.employeeId}-${bodyFingerprint(body)}`,
    });

    const expectsLive = this.mode === "live";
    if (account.livemode !== expectsLive) {
      throw new BachsError("Bachs created the account in the wrong mode");
    }

    return account;
  }

  async addPayoutDestination(
    accountId: string,
    bank: { bank_code: string; account_number: string; account_name: string }
  ): Promise<BachsPayoutDestination> {
    const body = {
      type: "bank_account",
      currency: CURRENCY,
      bank_code: bank.bank_code,
      account_number: bank.account_number,
      account_name: bank.account_name,
    };

    return this.post<BachsPayoutDestination>("/v1/payouts/destinations", {
      body,
      accountId,
      idempotencyKey: `cmho-destination-${accountId}-${bodyFingerprint(body)}`,
    });
  }

  async listPayoutDestinations(
    accountId: string
  ): Promise<BachsPayoutDestination[]> {
    const response = await this.get<{ destinations: BachsPayoutDestination[] }>(
      "/v1/payouts/destinations",
      { accountId, params: { limit: LIST_PAGE_SIZE } }
    );
    return response.destinations;
  }

  async listBanks(): Promise<BachsBank[]> {
    const response = await this.get<{ banks: BachsBank[] }>(
      "/v1/reference/banks",
      { params: { country: "NG" } }
    );
    return response.banks;
  }

  resolveAccount(
    bankCode: string,
    accountNumber: string
  ): Promise<BachsAccountResolution> {
    // A fresh key each time: a lookup that failed once must not be replayed from Bachs' cache.
    return this.post<BachsAccountResolution>("/v1/misc/bank-accounts/resolve", {
      body: { bank_code: bankCode, account_number: accountNumber },
      idempotencyKey: `cmho-resolve-${crypto.randomUUID()}`,
    });
  }

  /** Naira balance in kobo, for the platform or for one staff account. */
  async getBalance(
    accountId?: string
  ): Promise<{ availableKobo: number; pendingKobo: number }> {
    const response = await this.get<{ balances: BachsBalance[] }>(
      "/v1/balances",
      { accountId }
    );
    const naira = response.balances.find((b) => b.currency === CURRENCY);

    return {
      availableKobo: naira ? nairaStringToKobo(naira.available_balance) : 0,
      pendingKobo: naira ? nairaStringToKobo(naira.pending_balance) : 0,
    };
  }

  /**
   * The naira bank account number that funds the platform, or one connected account. Null
   * when Bachs answers that there is none (or the key may not read it).
   */
  async getVirtualAccount(
    accountId?: string
  ): Promise<BachsVirtualAccount | null> {
    try {
      return await this.get<BachsVirtualAccount>("/v1/virtual-accounts", {
        accountId,
        params: { currency: CURRENCY },
      });
    } catch (error) {
      if (error instanceof BachsError && error.refused) return null;
      throw error;
    }
  }

  createTransfer(transfer: {
    accountId: string;
    amountKobo: number;
    description: string;
    transferGroup: string;
    idempotencyKey: string;
  }): Promise<BachsTransfer> {
    return this.post<BachsTransfer>("/v1/transfers", {
      idempotencyKey: transfer.idempotencyKey,
      body: {
        destination: transfer.accountId,
        amount: koboToNairaString(transfer.amountKobo),
        currency: CURRENCY,
        description: transfer.description,
        transfer_group: transfer.transferGroup,
      },
    });
  }

  /** Moves money from a staff account's Bachs balance back to the platform balance. */
  returnTransfer(transfer: {
    accountId: string;
    amountKobo: number;
    description: string;
    transferGroup: string;
    idempotencyKey: string;
  }): Promise<BachsTransfer> {
    return this.post<BachsTransfer>("/v1/transfers", {
      accountId: transfer.accountId,
      idempotencyKey: transfer.idempotencyKey,
      body: {
        destination: "self",
        amount: koboToNairaString(transfer.amountKobo),
        currency: CURRENCY,
        description: transfer.description,
        transfer_group: transfer.transferGroup,
      },
    });
  }

  /**
   * Looks for a transfer already made between the platform and a staff account. The list
   * cannot filter on `transfer_group`, so each page is scanned.
   */
  async findTransfer(
    accountId: string,
    transferGroup: string,
    direction: "to_account" | "from_account"
  ): Promise<BachsTransfer | null> {
    for (let page = 0; page < MAX_LIST_PAGES; page++) {
      const response = await this.get<{ items: BachsTransfer[] }>(
        "/v1/transfers",
        {
          params: {
            connected_account_id: accountId,
            limit: LIST_PAGE_SIZE,
            offset: page * LIST_PAGE_SIZE,
          },
        }
      );

      const match = response.items.find((item) => {
        const staffSide =
          direction === "to_account" ? item.destination : item.source;
        return item.transfer_group === transferGroup && staffSide === accountId;
      });
      if (match) return match;
      if (response.items.length < LIST_PAGE_SIZE) return null;
    }

    return null;
  }

  createPayout(payout: {
    accountId: string;
    amountKobo: number;
    destinationId: string;
    reference: string;
    narration: string;
  }): Promise<BachsPayout> {
    return this.post<BachsPayout>("/v1/payouts", {
      accountId: payout.accountId,
      idempotencyKey: payout.reference,
      body: {
        amount: koboToNairaString(payout.amountKobo),
        destination: payout.destinationId,
        reference: payout.reference,
        narration: payout.narration,
      },
    });
  }

  getPayout(accountId: string, payoutId: string): Promise<BachsPayout> {
    return this.get<BachsPayout>(`/v1/payouts/${payoutId}`, { accountId });
  }

  async findPayoutByReference(
    accountId: string,
    reference: string
  ): Promise<BachsPayout | null> {
    const response = await this.get<{ items: BachsPayout[] }>("/v1/payouts", {
      accountId,
      params: { reference },
    });
    return response.items.find((item) => item.reference === reference) ?? null;
  }
}

const bachsClient = new BachsClient();

export default bachsClient;
