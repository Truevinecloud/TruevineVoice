import { summarizeCampaignPricing, type RatedCampaign } from '@truevine/pricing';
import { describe, expect, it } from 'vitest';

const now = new Date('2026-11-29T10:00:00Z');
const money = (amountMinor: bigint) => ({ amountMinor, currency: 'UGX' });
const synthetic: RatedCampaign = {
  version: 'synthetic-test-v1',
  expiresAt: new Date('2026-11-29T10:05:00Z'),
  currency: 'UGX',
  charges: [
    { label: 'Synthetic initial attempts', ...money(120n) },
    { label: 'Synthetic retries', ...money(30n) },
  ],
  wallet: money(100n),
  spendingCap: money(140n),
};

describe('campaign pricing summary', () => {
  it('keeps amounts exact and reports both funding and spending constraints', () => {
    expect(summarizeCampaignPricing(synthetic, now)).toMatchObject({
      status: 'estimated',
      version: synthetic.version,
      totalMinor: '150',
      shortfallMinor: '50',
      spendingCapMinor: '140',
      exceedsSpendingCap: true,
    });
  });

  it('accepts equality at both funding boundaries and reports the current version', () => {
    expect(summarizeCampaignPricing({ ...synthetic, version: 'synthetic-test-v2', wallet: money(150n), spendingCap: money(150n) }, now)).toMatchObject({
      version: 'synthetic-test-v2', shortfallMinor: '0', exceedsSpendingCap: false,
    });
  });

  it.each([
    null,
    { ...synthetic, expiresAt: now },
    { ...synthetic, wallet: { ...money(100n), currency: 'USD' } },
    { ...synthetic, spendingCap: money(-1n) },
    { ...synthetic, charges: [{ label: 'Overflow', ...money(9_223_372_036_854_775_807n) }, { label: 'Extra', ...money(1n) }] },
  ])('fails closed for missing, expired or invalid rated data', (rated) => {
    expect(summarizeCampaignPricing(rated, now)).toEqual({ status: 'unavailable' });
  });
});
