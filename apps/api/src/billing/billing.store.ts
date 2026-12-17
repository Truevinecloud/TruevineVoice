export const BILLING_STORE = Symbol('BILLING_STORE');

export interface BillingProfile {
  readonly name: string;
  readonly email: string;
  readonly address: string;
}
export interface TopUpRecord {
  readonly id: string;
  readonly organizationId: string;
  readonly idempotencyKey: string;
  readonly amountMinor: bigint;
  readonly currency: string;
  readonly createdAt: Date;
}
export interface LedgerRecord {
  readonly id: string;
  readonly amountMinor: bigint;
  readonly currency: string;
  readonly reference: string;
  readonly description: string;
  readonly type: 'CREDIT' | 'DEBIT' | 'REFUND' | 'ADJUSTMENT';
  readonly status: 'COMPLETED';
  readonly createdAt: Date;
}
export interface WalletSummary {
  readonly currency: 'UGX';
  readonly balanceMinor: bigint;
  readonly reservedMinor: bigint;
  readonly availableMinor: bigint;
}
export interface LedgerFilters {
  readonly type?: LedgerRecord['type'];
  readonly status?: LedgerRecord['status'];
  readonly from?: Date;
  readonly to?: Date;
}
export interface VoiceUsageRecord {
  readonly id: string;
  readonly attemptId: string;
  readonly sessionId: string;
  readonly billedSeconds: number;
  readonly ratePerSecondMinor: bigint;
  readonly fixedChargeMinor: bigint;
  readonly customerChargeMinor: bigint;
  readonly currency: 'UGX';
  readonly pricingVersion: string;
  readonly state: 'COMPLETED';
  readonly occurredAt: Date;
  readonly createdAt: Date;
  readonly reversed: boolean;
}
export interface VoiceUsageFilters {
  readonly from?: Date;
  readonly to?: Date;
}
/** Every persistence operation explicitly names the tenant. No customer credit mutation exists. */
export interface BillingStore {
  balance(organizationId: string): Promise<bigint>;
  walletSummary(organizationId: string): Promise<WalletSummary>;
  transactions(
    organizationId: string,
    cursor?: string,
    filters?: LedgerFilters,
  ): Promise<readonly LedgerRecord[]>;
  transaction(organizationId: string, transactionId: string): Promise<LedgerRecord | null>;
  voiceUsage(
    organizationId: string,
    cursor?: string,
    filters?: VoiceUsageFilters,
  ): Promise<readonly VoiceUsageRecord[]>;
  profile(organizationId: string): Promise<BillingProfile | null>;
  saveProfile(organizationId: string, profile: BillingProfile, actorUserId: string): Promise<BillingProfile>;
  topUps(organizationId: string): Promise<readonly TopUpRecord[]>;
  requestTopUp(input: {
    organizationId: string;
    createdById: string;
    amountMinor: bigint;
    idempotencyKey: string;
  }): Promise<TopUpRecord>;
}
