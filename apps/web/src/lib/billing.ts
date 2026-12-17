/** UGX-only amounts cross JSON as integer strings, never JavaScript numbers. */
export interface Wallet {
  readonly currency: 'UGX';
  readonly amountMinor: string;
  readonly reservedMinor: string;
  readonly availableMinor: string;
}
export interface Transaction {
  readonly id: string;
  readonly currency: 'UGX';
  readonly amountMinor: string;
  readonly reference: string;
  readonly description: string;
  readonly type: 'CREDIT' | 'DEBIT' | 'REFUND' | 'ADJUSTMENT';
  readonly status: 'COMPLETED';
  readonly createdAt: string;
}
export interface Transactions {
  readonly entries: readonly Transaction[];
  readonly nextCursor: string | null;
}
export interface VoiceUsageEvent {
  readonly id: string;
  readonly attemptId: string;
  readonly sessionId: string;
  readonly billedSeconds: number;
  readonly ratePerSecondMinor: string;
  readonly fixedChargeMinor: string;
  readonly customerChargeMinor: string;
  readonly currency: 'UGX';
  readonly pricingVersion: string;
  readonly state: 'COMPLETED';
  readonly occurredAt: string;
  readonly createdAt: string;
  readonly reversed: boolean;
}
export interface VoiceUsage {
  readonly events: readonly VoiceUsageEvent[];
  readonly nextCursor: string | null;
}
export interface BillingProfile {
  readonly name: string;
  readonly email: string;
  readonly address: string;
}
export interface TopUp {
  readonly id: string;
  readonly currency: 'UGX';
  readonly amountMinor: string;
  readonly status: 'PENDING';
  readonly createdAt: string;
}
export interface Billing {
  readonly profile: BillingProfile | null;
  readonly topUps: readonly TopUp[];
  readonly collectionAvailable: boolean;
  readonly collectionMessage?: string | null;
}
export interface PublishedVoicePricing {
  readonly status: 'PUBLISHED' | 'UNAVAILABLE';
  readonly tariff?: {
    readonly id: string;
    readonly name: string;
    readonly currency: 'UGX';
    readonly ratePerSecondMinor: string;
    readonly fixedChargeMinor: string;
    readonly estimated60SecondMinor: string;
    readonly effectiveFrom: string;
    readonly effectiveUntil: string | null;
  };
}
/**
 * Formats integer minor units for display without ever converting them to a
 * JavaScript number. A malformed amount must never crash rendering (a
 * `BigInt()` throw during render takes the whole screen down), so it is
 * reported as unavailable instead — the same fail-closed convention as
 * `formatAnalyticsMoney` in `./analytics`.
 */
export function formatMoneyMinor(amountMinor: string, currency: string): string {
  // Strict shape first: `BigInt('')` is 0n and `BigInt('0x10')` parses hex,
  // neither of which is a canonical integer minor-unit string from the API.
  if (typeof amountMinor !== 'string' || !/^-?[0-9]+$/.test(amountMinor.trim())) {
    return `${currency} unavailable`;
  }
  try {
    const value = BigInt(amountMinor.trim());
    if (currency === 'UGX') {
      return `UGX ${value.toLocaleString('en-UG')}`;
    }
    return `${value.toString()} ${currency} minor units`;
  } catch {
    return `${currency} unavailable`;
  }
}

export function formatUgx(amountMinor: string): string {
  return formatMoneyMinor(amountMinor, 'UGX');
}


