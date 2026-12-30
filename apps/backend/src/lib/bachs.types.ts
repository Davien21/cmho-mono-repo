export type BachsMode = "sandbox" | "live";

export type BachsPayoutStatus =
  | "pending"
  | "processing"
  | "completed"
  | "failed";

export interface BachsAccount {
  id: string;
  name: string;
  livemode: boolean;
}

export interface BachsPayoutDestination {
  id: string;
  type: string;
  currency: string;
  is_usable: boolean;
  bank_code: string | null;
  bank_name: string | null;
  account_number: string | null;
  account_name: string | null;
}

export interface BachsBank {
  name: string;
  code: string;
}

export interface BachsAccountResolution {
  resolved: boolean;
  lookup_supported: boolean;
  account_name: string | null;
  account_number: string | null;
  message: string | null;
}

export interface BachsBalance {
  currency: string;
  available_balance: string;
  pending_balance: string;
}

export interface BachsVirtualAccount {
  id: string;
  currency: string;
  account_number: string;
  account_name: string;
  bank_name: string;
  status: string;
}

export interface BachsTransfer {
  id: string;
  source: string;
  destination: string;
  amount: string;
  currency: string;
  status: string;
  transfer_group: string | null;
}

export interface BachsPayout {
  id: string;
  status: BachsPayoutStatus;
  amount: string;
  currency: string;
  fee: string;
  destination: string;
  reference: string | null;
  session_id: string | null;
  failure_reason: string | null;
}

export interface BachsErrorBody {
  detail?: unknown;
  error_code?: string;
}

export interface BachsWebhookEvent {
  id: string;
  type: string;
  created_at: string;
  organization_id: string;
  data: Record<string, unknown>;
}

export interface BachsPayoutEventData {
  withdrawal_id?: string;
  reference?: string | null;
  session_id?: string | null;
  status?: string;
  error?: string;
}
