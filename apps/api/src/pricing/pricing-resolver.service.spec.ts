import { Test } from '@nestjs/testing';
import { describe, expect, it, vi } from 'vitest';

import type { CampaignPricing } from '@truevine/pricing';

import { DatabasePricingResolver } from './pricing-resolver.service.js';
import { VoiceTariffService } from './voice-tariff.service.js';
import { VOICE_TARIFF_STORE } from '../tokens.js';

const ORG = 'org-123';

const APPROVED_TARIFF = {
  id: 'tariff-1',
  name: 'Standard',
  currency: 'UGX',
  ratePerSecondMinor: 10n,
  customerChargeMinor: 1000n,
  effectiveFrom: new Date('2026-01-01T00:00:00Z'),
  effectiveUntil: null,
} as never;

type TariffService = {
  findApprovedTariff: ReturnType<typeof vi.fn>;
  estimateCampaignCost: ReturnType<typeof vi.fn>;
};

function tariffService(
  overrides: {
    findApprovedTariff?: ReturnType<typeof vi.fn>;
    estimateCampaignCost?: ReturnType<typeof vi.fn>;
  } = {},
): TariffService {
  const findApprovedTariff = overrides.findApprovedTariff ?? (async () => undefined);
  const estimateCampaignCost =
    overrides.estimateCampaignCost ?? (() => ({ amountMinor: 1000n, currency: 'UGX' }));
  return {
    findApprovedTariff: vi.fn(findApprovedTariff),
    estimateCampaignCost: vi.fn(estimateCampaignCost),
  };
}

type TariffStore = {
  findWalletBalance: ReturnType<typeof vi.fn>;
  findSpendingCap: ReturnType<typeof vi.fn>;
};

function store(
  overrides: {
    findWalletBalance?: ReturnType<typeof vi.fn>;
    findSpendingCap?: ReturnType<typeof vi.fn>;
  } = {},
): TariffStore {
  const findWalletBalance = overrides.findWalletBalance ?? (async () => 10000n);
  const findSpendingCap = overrides.findSpendingCap ?? (async () => 50000n);
  return {
    findWalletBalance: vi.fn(findWalletBalance),
    findSpendingCap: vi.fn(findSpendingCap),
  };
}

function buildResolver(
  tariffSvc?: TariffService,
  storeSvc?: TariffStore,
): { resolver: DatabasePricingResolver; tariff: TariffService; store: TariffStore } {
  const tariffInst = tariffSvc ?? tariffService();
  const storeInst = storeSvc ?? store();
  return {
    resolver: new DatabasePricingResolver(tariffInst as never, storeInst as never),
    tariff: tariffInst,
    store: storeInst,
  };
}

describe('DatabasePricingResolver', () => {
  it('resolves constructor dependencies through the explicit Nest injection tokens', async () => {
    const tariff = tariffService();
    const tariffStore = store();
    const moduleRef = await Test.createTestingModule({
      providers: [
        DatabasePricingResolver,
        { provide: VoiceTariffService, useValue: tariff },
        { provide: VOICE_TARIFF_STORE, useValue: tariffStore },
      ],
    }).compile();

    expect(moduleRef.get(DatabasePricingResolver)).toBeInstanceOf(DatabasePricingResolver);
    await moduleRef.close();
  });

  it('returns null when no approved tariff exists, keeping activation fail-closed', async () => {
    const { resolver, tariff } = buildResolver();
    tariff.findApprovedTariff.mockResolvedValue(undefined);

    const result = await resolver.resolve(ORG);

    expect(result).toBeNull();
    expect(tariff.findApprovedTariff).toHaveBeenCalledWith(ORG, expect.any(Date));
  });

  it('combines the approved tariff, wallet and spending cap into estimated pricing', async () => {
    const { resolver, tariff, store } = buildResolver();
    tariff.findApprovedTariff.mockResolvedValue(APPROVED_TARIFF);

    const result = (await resolver.resolve(ORG, 3)) as CampaignPricing;

    expect(result).toMatchObject({
      status: 'estimated',
      version: 'tariff-1',
      currency: 'UGX',
      exceedsSpendingCap: false,
    });
    expect(tariff.estimateCampaignCost).toHaveBeenCalledWith(APPROVED_TARIFF, 3);
    expect(store.findWalletBalance).toHaveBeenCalledWith(ORG);
    expect(store.findSpendingCap).toHaveBeenCalledWith(ORG);
  });

  it('treats a missing spending cap as zero', async () => {
    const { resolver, tariff, store } = buildResolver();
    tariff.findApprovedTariff.mockResolvedValue(APPROVED_TARIFF);
    store.findSpendingCap.mockResolvedValue(undefined);

    const result = (await resolver.resolve(ORG, 1)) as CampaignPricing;
    const estimated = result as Extract<CampaignPricing, { readonly status: 'estimated' }>;

    expect(result.status).toBe('estimated');
    expect(estimated.spendingCapMinor).toBe('0');
  });
});
