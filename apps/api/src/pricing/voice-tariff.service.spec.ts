import { describe, expect, it, vi } from 'vitest';

import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { PrismaClient } from '@truevine/database';

import { VoiceTariffService } from './voice-tariff.service.js';

const ORG = 'org-123';
const NOW = new Date('2026-12-02T00:00:00Z');

const APPROVED_TARIFF = {
  id: 'tariff-1',
  name: 'Standard',
  currency: 'UGX',
  ratePerSecondMinor: 10n,
  customerChargeMinor: 1000n,
  effectiveFrom: new Date('2026-01-01T00:00:00Z'),
  effectiveUntil: null,
};

type TariffStore = {
  findApprovedTariff: ReturnType<typeof vi.fn>;
};

function store(overrides: { findApprovedTariff?: ReturnType<typeof vi.fn> } = {}): TariffStore {
  const findApprovedTariff = overrides.findApprovedTariff ?? (async () => undefined);
  return { findApprovedTariff: vi.fn(findApprovedTariff) };
}

type TxMock = {
  voiceTariff: {
    findFirst: ReturnType<typeof vi.fn>;
    findMany: ReturnType<typeof vi.fn>;
    create: ReturnType<typeof vi.fn>;
    findUnique: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
    updateMany: ReturnType<typeof vi.fn>;
  };
  securityAuditEvent: {
    create: ReturnType<typeof vi.fn>;
  };
  $executeRaw: ReturnType<typeof vi.fn>;
};

type TariffDb = {
  voiceTariff: TxMock['voiceTariff'];
  securityAuditEvent: TxMock['securityAuditEvent'];
  $executeRaw: ReturnType<typeof vi.fn>;
  $transaction: ReturnType<typeof vi.fn>;
};

function prisma(overrides: {
  voiceTariffFindFirst?: ReturnType<typeof vi.fn>;
  voiceTariffFindMany?: ReturnType<typeof vi.fn>;
  voiceTariffCreate?: ReturnType<typeof vi.fn>;
  voiceTariffFindUnique?: ReturnType<typeof vi.fn>;
  voiceTariffUpdate?: ReturnType<typeof vi.fn>;
  voiceTariffUpdateMany?: ReturnType<typeof vi.fn>;
} = {}): TariffDb {
  const findFirst = overrides.voiceTariffFindFirst ?? (async () => undefined);
  const findMany = overrides.voiceTariffFindMany ?? (async () => []);
  const create = overrides.voiceTariffCreate ?? (async () => ({ id: 'new-tariff' }));
  const findUnique = overrides.voiceTariffFindUnique ?? (async () => undefined);
  const update = overrides.voiceTariffUpdate ?? (async () => {});
  const updateMany = overrides.voiceTariffUpdateMany ?? (async () => ({ count: 1 }));
  const tx: TxMock = {
    voiceTariff: {
      findFirst: vi.fn(findFirst),
      findMany: vi.fn(findMany),
      create: vi.fn(create),
      findUnique: vi.fn(findUnique),
      update: vi.fn(update),
      updateMany: vi.fn(updateMany),
    },
    securityAuditEvent: {
      create: vi.fn(async () => {}),
    },
    $executeRaw: vi.fn(async () => 1),
  };
  return {
    voiceTariff: tx.voiceTariff,
    securityAuditEvent: tx.securityAuditEvent,
    $executeRaw: tx.$executeRaw,
    $transaction: vi.fn(async (work: (tx: TxMock) => Promise<unknown>) => work(tx)),
  };
}

function buildService(
  dbStore = store(),
  db = prisma(),
): { service: VoiceTariffService; store: TariffStore; prisma: TariffDb } {
  return {
    service: new VoiceTariffService(dbStore as never, db as unknown as PrismaClient),
    store: dbStore,
    prisma: db,
  };
}

describe('VoiceTariffService', () => {
  describe('findApprovedTariff', () => {
    it('delegates to the store', async () => {
      const { service, store } = buildService();
      store.findApprovedTariff.mockResolvedValue(APPROVED_TARIFF);

      const result = await service.findApprovedTariff(ORG, NOW);

      expect(result).toBe(APPROVED_TARIFF);
      expect(store.findApprovedTariff).toHaveBeenCalledWith(ORG, NOW);
    });
  });

  describe('listTariffs', () => {
    it('lists tariffs for the organization ordered by creation', async () => {
      const { service, prisma } = buildService();
      const rows = [
        {
          id: 'a',
          name: 'A',
          status: 'APPROVED',
          provider: 'generic',
          currency: 'UGX',
          ratePerSecondMinor: 10n,
          customerChargeMinor: 0n,
          effectiveFrom: new Date('2026-01-01T00:00:00Z'),
          effectiveUntil: null,
        },
      ];
      prisma.voiceTariff.findMany.mockResolvedValue(rows);

      const result = await service.listTariffs(ORG);

      expect(result).toEqual([
        {
          id: 'a',
          name: 'A',
          status: 'APPROVED',
          provider: 'generic',
          currency: 'UGX',
          ratePerSecondMinor: '10',
          customerChargeMinor: '0',
          effectiveFrom: new Date('2026-01-01T00:00:00Z'),
          effectiveUntil: null,
        },
      ]);
      expect(prisma.voiceTariff.findMany).toHaveBeenCalledWith({
        where: { organizationId: ORG },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          name: true,
          status: true,
          provider: true,
          currency: true,
          ratePerSecondMinor: true,
          customerChargeMinor: true,
          effectiveFrom: true,
          effectiveUntil: true,
        },
      });
    });

    it('serializes large minor-unit values as exact decimal strings, not rounded numbers', async () => {
      const { service, prisma } = buildService();
      // Values above Number.MAX_SAFE_INTEGER (9007199254740991) must survive
      // HTTP serialization exactly as decimal strings.
      const rows = [
        {
          id: 'big-rate',
          name: 'High-rate',
          status: 'DRAFT',
          provider: 'generic',
          currency: 'UGX',
          ratePerSecondMinor: 9007199254740993n, // MAX_SAFE_INTEGER + 2
          customerChargeMinor: 9223372036854775807n, // INT64_MAX
          effectiveFrom: new Date('2026-01-01T00:00:00Z'),
          effectiveUntil: null,
        },
      ];
      prisma.voiceTariff.findMany.mockResolvedValue(rows);

      const result = await service.listTariffs(ORG);

      expect(result).toEqual([
        {
          id: 'big-rate',
          name: 'High-rate',
          status: 'DRAFT',
          provider: 'generic',
          currency: 'UGX',
          ratePerSecondMinor: '9007199254740993',
          customerChargeMinor: '9223372036854775807',
          effectiveFrom: new Date('2026-01-01T00:00:00Z'),
          effectiveUntil: null,
        },
      ]);
    });

    it('rejects a rate above the bigint ceiling', async () => {
      const { service, prisma } = buildService();
      prisma.voiceTariff.findFirst.mockResolvedValue(undefined);

      // Nest's exception message is just "Bad Request Exception"; the
      // contract detail lives in the response body code/message.
      let caught: unknown;
      try {
        await service.createTariff(ORG, 'user-1', {
          name: 'Too-big',
          currency: 'UGX',
          ratePerSecondMinor: 9223372036854775808n, // INT64_MAX + 1
          customerChargeMinor: 0n,
          effectiveFrom: new Date('2026-06-01T00:00:00Z'),
          effectiveUntil: null,
          provider: 'at',
        });
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(BadRequestException);
      expect((caught as BadRequestException).getResponse()).toMatchObject({
        error: {
          code: 'tariff_amount_out_of_range',
          message: expect.stringContaining('ratePerSecondMinor must be between 0 and'),
        },
      });
      expect(prisma.voiceTariff.create).not.toHaveBeenCalled();
    });

    it('rejects a negative customer charge', async () => {
      const { service, prisma } = buildService();
      prisma.voiceTariff.findFirst.mockResolvedValue(undefined);

      let caught: unknown;
      try {
        await service.createTariff(ORG, 'user-1', {
          name: 'Negative',
          currency: 'UGX',
          ratePerSecondMinor: 10n,
          customerChargeMinor: -1n,
          effectiveFrom: new Date('2026-06-01T00:00:00Z'),
          effectiveUntil: null,
          provider: 'at',
        });
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(BadRequestException);
      expect((caught as BadRequestException).getResponse()).toMatchObject({
        error: {
          code: 'tariff_amount_out_of_range',
          message: expect.stringContaining('customerChargeMinor must be between 0 and'),
        },
      });
      expect(prisma.voiceTariff.create).not.toHaveBeenCalled();
    });

    it('accepts the maximum valid minor-unit value at the boundary', async () => {
      const { service, prisma } = buildService();
      prisma.voiceTariff.findFirst.mockResolvedValue(undefined);
      prisma.voiceTariff.create.mockResolvedValue({ id: 'boundary-tariff' });

      await service.createTariff(ORG, 'user-1', {
        name: 'Boundary',
        currency: 'UGX',
        ratePerSecondMinor: 9223372036854775807n, // INT64_MAX
        customerChargeMinor: 0n,
        effectiveFrom: new Date('2026-06-01T00:00:00Z'),
        effectiveUntil: null,
        provider: 'at',
      });

      expect(prisma.voiceTariff.create).toHaveBeenCalledWith({
        data: {
          organizationId: ORG,
          name: 'Boundary',
          currency: 'UGX',
          ratePerSecondMinor: 9223372036854775807n,
          customerChargeMinor: 0n,
          status: 'DRAFT',
          effectiveFrom: new Date('2026-06-01T00:00:00Z'),
          effectiveUntil: null,
          provider: 'at',
          createdById: 'user-1',
          createdByMembershipUserId: 'user-1',
        },
        select: { id: true },
      });
    });
  });

  describe('createTariff', () => {
    it('returns the existing draft for an identical retry without creating or auditing again', async () => {
      const { service, prisma } = buildService();
      prisma.voiceTariff.findFirst.mockResolvedValueOnce({ id: 'already-created' });

      const result = await service.createTariff(ORG, 'user-1', {
        name: 'New',
        currency: 'UGX',
        ratePerSecondMinor: 10n,
        customerChargeMinor: 1000n,
        effectiveFrom: new Date('2026-06-01T00:00:00Z'),
        effectiveUntil: null,
        provider: 'generic',
      });

      expect(result).toEqual({ id: 'already-created' });
      expect(prisma.voiceTariff.create).not.toHaveBeenCalled();
      expect(prisma.securityAuditEvent.create).not.toHaveBeenCalled();
      expect(prisma.$executeRaw).toHaveBeenCalled();
    });

    it('throws tariff_overlap when an approved tariff already covers the period', async () => {
      const { service, prisma } = buildService();
      prisma.voiceTariff.findFirst
        .mockResolvedValueOnce(undefined)
        .mockResolvedValue(APPROVED_TARIFF);

      await expect(
        service.createTariff(ORG, 'user-1', {
          name: 'Overlap',
          currency: 'UGX',
          ratePerSecondMinor: 10n,
          customerChargeMinor: 1000n,
          effectiveFrom: new Date('2026-06-01T00:00:00Z'),
          effectiveUntil: null,
          provider: 'at',
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('creates a DRAFT tariff when no approved tariff overlaps', async () => {
      const { service, prisma } = buildService();
      prisma.voiceTariff.findFirst.mockResolvedValue(undefined);
      prisma.voiceTariff.create.mockResolvedValue({ id: 'new-tariff' });

      const result = await service.createTariff(ORG, 'user-1', {
        name: 'New',
        currency: 'UGX',
        ratePerSecondMinor: 10n,
        customerChargeMinor: 1000n,
        effectiveFrom: new Date('2026-06-01T00:00:00Z'),
        effectiveUntil: null,
        provider: 'at',
      });

      expect(result).toEqual({ id: 'new-tariff' });
      expect(prisma.voiceTariff.create).toHaveBeenCalledWith({
        data: {
          organizationId: ORG,
          name: 'New',
          currency: 'UGX',
          ratePerSecondMinor: 10n,
          customerChargeMinor: 1000n,
          status: 'DRAFT',
          effectiveFrom: new Date('2026-06-01T00:00:00Z'),
          effectiveUntil: null,
          provider: 'at',
          createdById: 'user-1',
          createdByMembershipUserId: 'user-1',
        },
        select: { id: true },
      });
    });

    it('records platform authority in the audit scope without changing the actor', async () => {
      const { service, prisma } = buildService();
      prisma.voiceTariff.findFirst.mockResolvedValue(undefined);
      prisma.voiceTariff.create.mockResolvedValue({ id: 'new-tariff' });

      await service.createTariff(
        ORG,
        'user-1',
        {
          name: 'New',
          currency: 'UGX',
          ratePerSecondMinor: 10n,
          customerChargeMinor: 0n,
          effectiveFrom: new Date('2026-06-01T00:00:00Z'),
          effectiveUntil: null,
          provider: 'at',
        },
        'PLATFORM',
      );

      expect(prisma.securityAuditEvent.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          organizationId: ORG,
          actorUserId: 'user-1',
          action: 'organization.tariff.created',
          scope: 'PLATFORM',
          outcome: 'SUCCESS',
        }),
      });
    });

    it('keeps a platform actor as the creator without pretending it is a tenant member', async () => {
      const { service, prisma } = buildService();
      prisma.voiceTariff.create.mockResolvedValue({ id: 'platform-tariff' });

      await service.createTariff(
        ORG,
        'platform-user',
        {
          name: 'Platform draft',
          currency: 'UGX',
          ratePerSecondMinor: 10n,
          customerChargeMinor: 0n,
          effectiveFrom: new Date('2026-06-01T00:00:00Z'),
          effectiveUntil: null,
          provider: 'generic',
        },
        'PLATFORM',
      );

      expect(prisma.voiceTariff.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          createdById: 'platform-user',
          createdByMembershipUserId: null,
        }),
        select: { id: true },
      });
    });

    it('does not commit a tariff when the audit insert fails', async () => {
      const { service, prisma } = buildService();
      prisma.securityAuditEvent.create.mockRejectedValue(new Error('audit unavailable'));

      await expect(
        service.createTariff(ORG, 'user-1', {
          name: 'Audit failure',
          currency: 'UGX',
          ratePerSecondMinor: 10n,
          customerChargeMinor: 0n,
          effectiveFrom: new Date('2026-06-01T00:00:00Z'),
          effectiveUntil: null,
          provider: 'generic',
        }),
      ).rejects.toThrow('audit unavailable');
      expect(prisma.voiceTariff.create).toHaveBeenCalled();
      expect(prisma.$transaction).toHaveBeenCalled();
    });
  });

  describe('updateDraftTariff', () => {
    const INPUT = {
      name: 'Edited',
      currency: 'UGX',
      ratePerSecondMinor: 20n,
      customerChargeMinor: 0n,
      effectiveFrom: new Date('2026-07-01T00:00:00Z'),
      effectiveUntil: null,
      provider: 'at',
    };
    const DRAFT = {
      id: 'tariff-1',
      organizationId: ORG,
      name: 'Standard',
      currency: 'UGX',
      ratePerSecondMinor: 10n,
      customerChargeMinor: 1000n,
      effectiveFrom: new Date('2026-01-01T00:00:00Z'),
      effectiveUntil: null,
      provider: 'at',
      status: 'DRAFT',
    };

    it('throws tariff_not_found when the tariff does not exist', async () => {
      const { service, prisma } = buildService();
      prisma.voiceTariff.findUnique.mockResolvedValue(null);

      await expect(
        service.updateDraftTariff(ORG, 'missing', 'user-1', INPUT),
      ).rejects.toThrow(NotFoundException);
      expect(prisma.voiceTariff.update).not.toHaveBeenCalled();
    });

    it('refuses to edit an approved tariff and leaves the row untouched', async () => {
      const { service, prisma } = buildService();
      prisma.voiceTariff.findUnique.mockResolvedValue({ ...DRAFT, status: 'APPROVED' });

      await expect(
        service.updateDraftTariff(ORG, 'tariff-1', 'user-1', INPUT),
      ).rejects.toThrow(ConflictException);
      expect(prisma.voiceTariff.update).not.toHaveBeenCalled();
      expect(prisma.securityAuditEvent.create).not.toHaveBeenCalled();
    });

    it('updates a draft and writes before/after audit evidence', async () => {
      const { service, prisma } = buildService();
      prisma.voiceTariff.findUnique.mockResolvedValue(DRAFT);

      await service.updateDraftTariff(ORG, 'tariff-1', 'user-1', INPUT);

      expect(prisma.voiceTariff.update).toHaveBeenCalledWith({
        where: { organizationId_id: { organizationId: ORG, id: 'tariff-1' } },
        data: {
          name: 'Edited',
          currency: 'UGX',
          ratePerSecondMinor: 20n,
          customerChargeMinor: 0n,
          effectiveFrom: new Date('2026-07-01T00:00:00Z'),
          effectiveUntil: null,
          provider: 'at',
        },
      });
      expect(prisma.securityAuditEvent.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          organizationId: ORG,
          actorUserId: 'user-1',
          action: 'organization.tariff.updated',
          scope: 'ORGANIZATION',
          targetType: 'voice_tariff',
          targetId: 'tariff-1',
        }),
      });
    });

    it('refuses an edit whose window would overlap an approved tariff', async () => {
      const { service, prisma } = buildService();
      prisma.voiceTariff.findUnique.mockResolvedValue(DRAFT);
      prisma.voiceTariff.findFirst.mockResolvedValue({ id: 'approved-1' });

      await expect(
        service.updateDraftTariff(ORG, 'tariff-1', 'user-1', INPUT),
      ).rejects.toThrow(ConflictException);

      expect(prisma.voiceTariff.update).not.toHaveBeenCalled();
      expect(prisma.voiceTariff.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            organizationId: ORG,
            status: 'APPROVED',
            id: { not: 'tariff-1' },
          }),
        }),
      );
    });

    it('records PLATFORM scope for a platform-authority edit', async () => {
      const { service, prisma } = buildService();
      prisma.voiceTariff.findUnique.mockResolvedValue(DRAFT);

      await service.updateDraftTariff(ORG, 'tariff-1', 'platform-user', INPUT, 'PLATFORM');

      expect(prisma.securityAuditEvent.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          actorUserId: 'platform-user',
          scope: 'PLATFORM',
        }),
      });
    });
  });

  describe('updateTariffStatus', () => {
    it('throws tariff_not_found when the tariff does not exist', async () => {
      const { service, prisma } = buildService();
      prisma.voiceTariff.findUnique.mockResolvedValue(null);

      await expect(
        service.updateTariffStatus(ORG, 'missing', 'APPROVED', 'user-1'),
      ).rejects.toThrow(NotFoundException);
    });

    it('updates the status when the tariff exists', async () => {
      const { service, prisma } = buildService();
      prisma.voiceTariff.findUnique.mockResolvedValue({
        id: 'tariff-1',
        organizationId: ORG,
        name: 'Standard',
        status: 'DRAFT',
        effectiveFrom: new Date('2026-01-01T00:00:00Z'),
        effectiveUntil: null,
      });

      await service.updateTariffStatus(ORG, 'tariff-1', 'APPROVED', 'user-1');

      expect(prisma.voiceTariff.updateMany).toHaveBeenCalledWith({
        where: { organizationId: ORG, id: 'tariff-1', status: 'DRAFT' },
        data: { status: 'APPROVED' },
      });
    });

    it('rechecks the effective window before approving a draft', async () => {
      const { service, prisma } = buildService();
      prisma.voiceTariff.findUnique.mockResolvedValue({
        id: 'tariff-1',
        organizationId: ORG,
        name: 'Standard',
        status: 'DRAFT',
        effectiveFrom: new Date('2026-01-01T00:00:00Z'),
        effectiveUntil: null,
      });
      prisma.voiceTariff.findFirst.mockResolvedValue({ id: 'approved-1' });

      await expect(
        service.updateTariffStatus(ORG, 'tariff-1', 'APPROVED', 'user-1'),
      ).rejects.toThrow(ConflictException);

      expect(prisma.voiceTariff.updateMany).not.toHaveBeenCalled();
      expect(prisma.voiceTariff.findFirst).toHaveBeenCalledWith({
        where: {
          organizationId: ORG,
          status: 'APPROVED',
          id: { not: 'tariff-1' },
          AND: [
            {
              OR: [
                { effectiveUntil: null },
                { effectiveUntil: { gte: new Date('2026-01-01T00:00:00Z') } },
              ],
            },
          ],
        },
        select: { id: true },
      });
    });

    it('records PLATFORM scope when a platform operator changes the status', async () => {
      const { service, prisma } = buildService();
      prisma.voiceTariff.findUnique.mockResolvedValue({
        id: 'tariff-1',
        organizationId: ORG,
        name: 'Standard',
        status: 'DRAFT',
        effectiveFrom: new Date('2026-01-01T00:00:00Z'),
        effectiveUntil: null,
      });

      await service.updateTariffStatus(ORG, 'tariff-1', 'APPROVED', 'platform-user', 'PLATFORM');

      expect(prisma.securityAuditEvent.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          actorUserId: 'platform-user',
          action: 'organization.tariff.status_changed',
          scope: 'PLATFORM',
        }),
      });
    });
  });

  describe('estimateCampaignCost', () => {
    it('returns zero for no recipients', () => {
      const { service } = buildService();
      const result = service.estimateCampaignCost(APPROVED_TARIFF as never, 0);
      expect(result).toEqual({ amountMinor: 0n, currency: 'UGX' });
    });

    it('computes per-attempt charge plus a default 60-second rate per recipient', () => {
      const { service } = buildService();
      const result = service.estimateCampaignCost(APPROVED_TARIFF as never, 3);
      const perCall = 1000n + 10n * 60n;
      expect(result).toEqual({ amountMinor: perCall * 3n, currency: 'UGX' });
    });
  });
});
