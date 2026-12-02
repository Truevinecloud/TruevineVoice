import { describe, expect, it, vi } from 'vitest';

import type { PrismaClient } from '@truevine/database';

import { PrismaVoiceTariffStore } from './voice-tariff.store.js';

const ORG = 'org-123';
const NOW = new Date('2026-12-02T00:00:00Z');

function approvedTariffRow(overrides: Partial<{
  id: string;
  name: string;
  currency: string;
  ratePerSecondMinor: bigint;
  customerChargeMinor: bigint;
  effectiveFrom: Date;
  effectiveUntil: Date | null;
}> = {}) {
  return {
    id: overrides.id ?? 'tariff-1',
    name: overrides.name ?? 'Standard',
    currency: overrides.currency ?? 'UGX',
    ratePerSecondMinor: overrides.ratePerSecondMinor ?? 10n,
    customerChargeMinor: overrides.customerChargeMinor ?? 1000n,
    status: 'APPROVED',
    effectiveFrom: overrides.effectiveFrom ?? new Date('2026-01-01T00:00:00Z'),
    effectiveUntil: overrides.effectiveUntil ?? null,
    organizationId: ORG,
    createdByUserId: 'user-1',
    createdAt: NOW,
    updatedAt: NOW,
  };
}

type TariffDb = {
  voiceTariff: { findFirst: ReturnType<typeof vi.fn> };
  organization: { findUnique: ReturnType<typeof vi.fn> };
  $queryRawUnsafe: ReturnType<typeof vi.fn>;
};

function prisma(overrides: {
  voiceTariffFindFirst?: ReturnType<typeof vi.fn>;
  organizationFindUnique?: ReturnType<typeof vi.fn>;
  queryRawUnsafe?: ReturnType<typeof vi.fn>;
} = {}): TariffDb {
  const findFirst = overrides.voiceTariffFindFirst ?? (async () => undefined);
  const findUnique = overrides.organizationFindUnique ?? (async () => undefined);
  const queryRawUnsafe = overrides.queryRawUnsafe ?? (async () => []);
  return {
    voiceTariff: { findFirst: vi.fn(findFirst) },
    organization: { findUnique: vi.fn(findUnique) },
    $queryRawUnsafe: vi.fn(queryRawUnsafe),
  };
}

describe('PrismaVoiceTariffStore', () => {
  describe('findApprovedTariff', () => {
    it('returns the approved tariff whose effective window contains now', async () => {
      const row = approvedTariffRow();
      const db = prisma({ voiceTariffFindFirst: vi.fn().mockResolvedValue(row) });
      const store = new PrismaVoiceTariffStore(db as unknown as PrismaClient);

      const result = await store.findApprovedTariff(ORG, NOW);

      expect(result).toMatchObject({
        id: row.id,
        currency: row.currency,
        ratePerSecondMinor: row.ratePerSecondMinor,
      });
      expect(db.voiceTariff.findFirst).toHaveBeenCalledWith({
        where: {
          organizationId: ORG,
          status: 'APPROVED',
          effectiveFrom: { lte: NOW },
          OR: [
            { effectiveUntil: null },
            { effectiveUntil: { gte: NOW } },
          ],
        },
        orderBy: { effectiveFrom: 'desc' },
      });
    });

    it('returns undefined when no approved tariff covers now', async () => {
      const db = prisma({ voiceTariffFindFirst: vi.fn().mockResolvedValue(undefined) });
      const store = new PrismaVoiceTariffStore(db as unknown as PrismaClient);

      const result = await store.findApprovedTariff(ORG, NOW);

      expect(result).toBeUndefined();
    });
  });

  describe('findSpendingCap', () => {
    it('returns the spending cap when present', async () => {
      const db = prisma({
        organizationFindUnique: vi.fn().mockResolvedValue({ spendingCapMinor: 50000n }),
      });
      const store = new PrismaVoiceTariffStore(db as unknown as PrismaClient);

      const result = await store.findSpendingCap(ORG);

      expect(result).toBe(50000n);
      expect(db.organization.findUnique).toHaveBeenCalledWith({
        where: { id: ORG },
        select: { spendingCapMinor: true },
      });
    });

    it('returns undefined when the organization does not exist', async () => {
      const db = prisma({ organizationFindUnique: vi.fn().mockResolvedValue(null) });
      const store = new PrismaVoiceTariffStore(db as unknown as PrismaClient);

      const result = await store.findSpendingCap(ORG);

      expect(result).toBeUndefined();
    });
  });

  describe('findWalletBalance', () => {
    it('parses the summed UGX wallet balance from raw SQL', async () => {
      const db = prisma({
        queryRawUnsafe: vi.fn().mockResolvedValue([{ balance: '12345' }]),
      });
      const store = new PrismaVoiceTariffStore(db as unknown as PrismaClient);

      const result = await store.findWalletBalance(ORG);

      expect(result).toBe(12345n);
      expect(db.$queryRawUnsafe).toHaveBeenCalledWith(
        expect.stringContaining('wallet_entries'),
        ORG,
      );
    });

    it('defaults to zero when there are no wallet entries', async () => {
      const db = prisma({ queryRawUnsafe: vi.fn().mockResolvedValue([]) });
      const store = new PrismaVoiceTariffStore(db as unknown as PrismaClient);

      const result = await store.findWalletBalance(ORG);

      expect(result).toBe(0n);
    });
  });
});
