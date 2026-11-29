const maximumMinor = 9_223_372_036_854_775_807n;

interface Money {
  readonly currency: string;
  readonly amountMinor: bigint;
}

export interface RatedCampaign {
  readonly version: string;
  readonly expiresAt: Date;
  readonly currency: string;
  readonly charges: readonly (Money & { readonly label: string })[];
  readonly wallet: Money;
  readonly spendingCap: Money;
}

export type CampaignPricing =
  | { readonly status: 'unavailable' }
  | {
      readonly status: 'estimated';
      readonly version: string;
      readonly expiresAt: string;
      readonly currency: string;
      readonly charges: readonly { readonly label: string; readonly amountMinor: string }[];
      readonly totalMinor: string;
      readonly shortfallMinor: string;
      readonly spendingCapMinor: string;
      readonly exceedsSpendingCap: boolean;
    };

/** Summarizes already-rated integer charges. Commercial rating and rounding belong upstream. */
export function summarizeCampaignPricing(rated: RatedCampaign | null, now: Date): CampaignPricing {
  if (
    !rated ||
    !rated.version.trim() ||
    !/^[A-Z]{3}$/.test(rated.currency) ||
    !Number.isFinite(rated.expiresAt.getTime()) ||
    !Number.isFinite(now.getTime()) ||
    rated.expiresAt <= now ||
    rated.charges.length === 0
  ) return { status: 'unavailable' };

  const valid = (item: Money): boolean =>
    item.currency === rated.currency && item.amountMinor >= 0n && item.amountMinor <= maximumMinor;
  if (!valid(rated.wallet) || !valid(rated.spendingCap) || !rated.charges.every(valid)) {
    return { status: 'unavailable' };
  }

  const total = rated.charges.reduce((sum, item) => sum + item.amountMinor, 0n);
  if (total > maximumMinor) return { status: 'unavailable' };

  return {
    status: 'estimated',
    version: rated.version,
    expiresAt: rated.expiresAt.toISOString(),
    currency: rated.currency,
    charges: rated.charges.map(({ label, amountMinor }) => ({ label, amountMinor: amountMinor.toString() })),
    totalMinor: total.toString(),
    shortfallMinor: (rated.wallet.amountMinor < total ? total - rated.wallet.amountMinor : 0n).toString(),
    spendingCapMinor: rated.spendingCap.amountMinor.toString(),
    exceedsSpendingCap: total > rated.spendingCap.amountMinor,
  };
}
