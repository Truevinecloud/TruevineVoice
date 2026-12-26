/**
 * Voice tariff domain logic.
 *
 * Finds the approved tariff whose effective window contains `now`. Returns
 * `undefined` when no such tariff exists, which makes activation fail closed.
 */

import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma, PrismaClient } from '@truevine/database';

import { DATABASE_CLIENT } from '../tokens.js';

import { writeMutationAudit } from '../auth/sensitive-audit.js';
import { PrismaVoiceTariffStore } from './voice-tariff.store.js';
import type { ApprovedTariff } from './voice-tariff.store.js';

const DEFAULT_ESTIMATED_SECONDS_PER_CALL = 60;

// PostgreSQL `bigint` ceiling, mirroring @truevine/pricing's `maximumMinor`.
// Tariff rates and customer charges are integer minor units; this bound keeps
// every stored value safely serializable as a decimal string over HTTP.
const MAXIMUM_MINOR = 9_223_372_036_854_775_807n;

function assertMinorInRange(value: bigint, field: string): void {
  if (value < 0n || value > MAXIMUM_MINOR) {
    throw new BadRequestException({
      error: {
        code: 'tariff_amount_out_of_range',
        message: `${field} must be between 0 and ${MAXIMUM_MINOR.toString()} minor units.`,
      },
    });
  }
}

/**
 * Refuses an effective window that overlaps an approved tariff.
 *
 * Two half-open-ish ranges `[start, end]` overlap when each starts before the
 * other ends. A missing end means "open-ended". `excludeTariffId` lets a draft
 * be checked against approved tariffs without matching itself (a draft is not
 * approved, but the exclusion keeps the helper usable for any status).
 */
async function assertNoApprovedOverlap(
  tx: Pick<Prisma.TransactionClient, 'voiceTariff'>,
  organizationId: string,
  effectiveFrom: Date,
  effectiveUntil: Date | null,
  excludeTariffId?: string,
): Promise<void> {
  const overlapping = await tx.voiceTariff.findFirst({
    where: {
      organizationId,
      status: 'APPROVED',
      ...(excludeTariffId ? { id: { not: excludeTariffId } } : {}),
      AND: [
        ...(effectiveUntil ? [{ effectiveFrom: { lte: effectiveUntil } }] : []),
        {
          OR: [
            { effectiveUntil: null },
            { effectiveUntil: { gte: effectiveFrom } },
          ],
        },
      ],
    },
    select: { id: true },
  });
  if (overlapping) {
    throw new ConflictException({
      error: {
        code: 'tariff_overlap',
        message: 'An approved tariff already covers this effective period.',
      },
    });
  }
}

function tariffCreateRetryKey(
  organizationId: string,
  actorUserId: string,
  auditScope: TariffAuditScope,
  input: CreateTariffInput,
): string {
  return JSON.stringify([
    organizationId,
    actorUserId,
    auditScope,
    input.name,
    input.currency,
    input.ratePerSecondMinor.toString(),
    input.customerChargeMinor.toString(),
    input.effectiveFrom.toISOString(),
    input.effectiveUntil?.toISOString() ?? null,
    input.provider,
  ]);
}

export interface TariffPrice {
  readonly tariff: ApprovedTariff;
  readonly estimatedSecondsPerCall: number;
}

export interface ListedTariff {
  readonly id: string;
  readonly name: string;
  readonly status: string;
  readonly provider: string;
  readonly currency: string;
  readonly ratePerSecondMinor: string;
  readonly customerChargeMinor: string;
  readonly effectiveFrom: Date;
  readonly effectiveUntil: Date | null;
}

export interface CreateTariffInput {
  readonly name: string;
  readonly currency: string;
  readonly ratePerSecondMinor: bigint;
  readonly customerChargeMinor: bigint;
  readonly effectiveFrom: Date;
  readonly effectiveUntil: Date | null;
  readonly provider: string;
}

/**
 * Which authority performed the mutation.
 *
 * Both authorities write the same tenant-owned tariff, but platform authority
 * is recorded with `scope = PLATFORM` so the platform audit trail shows who
 * exercised platform power. Actor attribution is always the real user id; this
 * never substitutes a tenant member for the platform operator.
 */
export type TariffAuditScope = 'ORGANIZATION' | 'PLATFORM';

@Injectable()
export class VoiceTariffService {
  constructor(
    @Inject(PrismaVoiceTariffStore) private readonly store: VoiceTariffStore,
    @Inject(DATABASE_CLIENT) private readonly prisma: PrismaClient,
  ) {}

  /** Finds the currently effective approved tariff for an organization. */
  async findApprovedTariff(
    organizationId: string,
    now: Date,
  ): Promise<ApprovedTariff | undefined> {
    return this.store.findApprovedTariff(organizationId, now);
  }

  /** Lists all tariffs for an organization. */
  async listTariffs(organizationId: string): Promise<ListedTariff[]> {
    const rows = await this.prisma.voiceTariff.findMany({
      where: { organizationId },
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
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      status: row.status,
      provider: row.provider,
      currency: row.currency,
      ratePerSecondMinor: row.ratePerSecondMinor.toString(),
      customerChargeMinor: row.customerChargeMinor.toString(),
      effectiveFrom: row.effectiveFrom,
      effectiveUntil: row.effectiveUntil,
    }));
  }

  /** Creates a draft tariff. */
  async createTariff(
    organizationId: string,
    createdByUserId: string,
    input: CreateTariffInput,
    auditScope: TariffAuditScope = 'ORGANIZATION',
  ): Promise<{ readonly id: string }> {
    assertMinorInRange(input.ratePerSecondMinor, 'ratePerSecondMinor');
    assertMinorInRange(input.customerChargeMinor, 'customerChargeMinor');
    return this.prisma.$transaction(async (tx) => {
      // A lost response or a client retry must not create a second identical
      // draft. The transaction-scoped advisory lock closes the race between
      // the lookup and insert without adding a second business idempotency
      // table for this non-paid operation.
      const retryKey = tariffCreateRetryKey(
        organizationId,
        createdByUserId,
        auditScope,
        input,
      );
      await tx.$executeRaw`SELECT 1::int FROM (SELECT pg_advisory_xact_lock(hashtextextended(${retryKey}, 0)) AS lock) AS advisory_lock`;
      const existingDraft = await tx.voiceTariff.findFirst({
        where: {
          organizationId,
          createdById: createdByUserId,
          status: 'DRAFT',
          name: input.name,
          currency: input.currency,
          ratePerSecondMinor: input.ratePerSecondMinor,
          customerChargeMinor: input.customerChargeMinor,
          effectiveFrom: input.effectiveFrom,
          effectiveUntil: input.effectiveUntil,
          provider: input.provider,
        },
        select: { id: true },
      });
      if (existingDraft) return { id: existingDraft.id };

      await assertNoApprovedOverlap(
        tx,
        organizationId,
        input.effectiveFrom,
        input.effectiveUntil,
      );

      const row = await tx.voiceTariff.create({
        data: {
          organizationId,
          name: input.name,
          currency: input.currency,
          ratePerSecondMinor: input.ratePerSecondMinor,
          customerChargeMinor: input.customerChargeMinor,
          status: 'DRAFT',
          effectiveFrom: input.effectiveFrom,
          effectiveUntil: input.effectiveUntil,
          provider: input.provider,
          createdById: createdByUserId,
          createdByMembershipUserId:
            auditScope === 'ORGANIZATION' ? createdByUserId : null,
        },
        select: { id: true },
      });

      await writeMutationAudit(tx, {
        organizationId,
        actorUserId: createdByUserId,
        action: 'organization.tariff.created',
        targetType: 'voice_tariff',
        targetId: row.id,
        before: null,
        change: {
          name: input.name,
          currency: input.currency,
          status: 'DRAFT',
          effectiveFrom: input.effectiveFrom.toISOString(),
          effectiveUntil: input.effectiveUntil?.toISOString() ?? null,
        },
        after: {
          id: row.id,
          name: input.name,
          currency: input.currency,
          status: 'DRAFT',
          effectiveFrom: input.effectiveFrom.toISOString(),
          effectiveUntil: input.effectiveUntil?.toISOString() ?? null,
        },
        reasonCode: 'tariff_created',
        scope: auditScope,
        legacy: { organizationId },
      });

      return { id: row.id };
    });
  }

  /**
   * Edits a tariff that has not been approved.
   *
   * Only a DRAFT may change. An APPROVED tariff may already have priced calls
   * and a REVOKED one is historical evidence, so both are immutable here; a
   * correction to live pricing is a new tariff with its own effective window.
   */
  async updateDraftTariff(
    organizationId: string,
    tariffId: string,
    actorUserId: string,
    input: CreateTariffInput,
    auditScope: TariffAuditScope = 'ORGANIZATION',
  ): Promise<void> {
    assertMinorInRange(input.ratePerSecondMinor, 'ratePerSecondMinor');
    assertMinorInRange(input.customerChargeMinor, 'customerChargeMinor');
    await this.prisma.$transaction(async (tx) => {
      const tariff = await tx.voiceTariff.findUnique({
        where: { organizationId_id: { organizationId, id: tariffId } },
      });
      if (!tariff) {
        throw new NotFoundException({
          error: { code: 'tariff_not_found', message: 'Tariff not found.' },
        });
      }
      if (tariff.status !== 'DRAFT') {
        throw new ConflictException({
          error: {
            code: 'tariff_not_draft',
            message: 'Only a draft tariff can be edited.',
          },
        });
      }

      // Editing must not smuggle in a window that would overlap live pricing:
      // approval does not re-check the window, so this is the last gate.
      await assertNoApprovedOverlap(
        tx,
        organizationId,
        input.effectiveFrom,
        input.effectiveUntil,
        tariffId,
      );

      const before = {
        id: tariff.id,
        name: tariff.name,
        currency: tariff.currency,
        ratePerSecondMinor: tariff.ratePerSecondMinor.toString(),
        customerChargeMinor: tariff.customerChargeMinor.toString(),
        effectiveFrom: tariff.effectiveFrom.toISOString(),
        effectiveUntil: tariff.effectiveUntil?.toISOString() ?? null,
        provider: tariff.provider,
        status: tariff.status,
      };
      const after = {
        id: tariff.id,
        name: input.name,
        currency: input.currency,
        ratePerSecondMinor: input.ratePerSecondMinor.toString(),
        customerChargeMinor: input.customerChargeMinor.toString(),
        effectiveFrom: input.effectiveFrom.toISOString(),
        effectiveUntil: input.effectiveUntil?.toISOString() ?? null,
        provider: input.provider,
        status: tariff.status,
      };

      await tx.voiceTariff.update({
        where: { organizationId_id: { organizationId, id: tariffId } },
        data: {
          name: input.name,
          currency: input.currency,
          ratePerSecondMinor: input.ratePerSecondMinor,
          customerChargeMinor: input.customerChargeMinor,
          effectiveFrom: input.effectiveFrom,
          effectiveUntil: input.effectiveUntil,
          provider: input.provider,
        },
      });

      await writeMutationAudit(tx, {
        organizationId,
        actorUserId,
        action: 'organization.tariff.updated',
        targetType: 'voice_tariff',
        targetId: tariffId,
        before,
        change: {
          name: input.name,
          currency: input.currency,
          ratePerSecondMinor: input.ratePerSecondMinor.toString(),
          customerChargeMinor: input.customerChargeMinor.toString(),
          effectiveFrom: input.effectiveFrom.toISOString(),
          effectiveUntil: input.effectiveUntil?.toISOString() ?? null,
          provider: input.provider,
        },
        after,
        reasonCode: 'tariff_updated',
        scope: auditScope,
        legacy: { organizationId },
      });
    });
  }

  /** Approves or revokes a tariff. */
  async updateTariffStatus(
    organizationId: string,
    tariffId: string,
    status: 'APPROVED' | 'REVOKED',
    actorUserId: string,
    auditScope: TariffAuditScope = 'ORGANIZATION',
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const tariff = await tx.voiceTariff.findUnique({
        where: { organizationId_id: { organizationId, id: tariffId } },
      });
      if (!tariff) {
        throw new NotFoundException({
          error: { code: 'tariff_not_found', message: 'Tariff not found.' },
        });
      }

      // Duplicate submissions are idempotent: an already-approved or already-
      // revoked tariff returns success without re-auditing or surfacing a
      // contradictory error to the caller.
      if (tariff.status === status) {
        return;
      }

      // Approval is a one-way gate from DRAFT; revocation retires an approved
      // tariff without deleting it. Historical pricing references stay valid.
      const allowed =
        (status === 'APPROVED' && tariff.status === 'DRAFT') ||
        (status === 'REVOKED' && tariff.status === 'APPROVED');
      if (!allowed) {
        throw new ConflictException({
          error: {
            code: 'invalid_tariff_transition',
            message: `Cannot ${status.toLowerCase()} a ${tariff.status.toLowerCase()} tariff.`,
          },
        });
      }

      // A draft may have been created before another tariff was approved.
      // Re-check at the final approval boundary so concurrent or long-lived
      // drafts cannot create overlapping live pricing windows.
      if (status === 'APPROVED') {
        await assertNoApprovedOverlap(
          tx,
          organizationId,
          tariff.effectiveFrom,
          tariff.effectiveUntil,
          tariffId,
        );
      }

      const updateResult = await tx.voiceTariff.updateMany({
        where: { organizationId, id: tariffId, status: tariff.status },
        data: { status },
      });
      if (updateResult.count === 0) {
        throw new ConflictException({
          error: {
            code: 'tariff_concurrent_modification',
            message: 'Tariff was modified concurrently. Refresh and retry.',
          },
        });
      }

      await writeMutationAudit(tx, {
        organizationId,
        actorUserId,
        action: 'organization.tariff.status_changed',
        targetType: 'voice_tariff',
        targetId: tariffId,
        before: { id: tariff.id, name: tariff.name, status: tariff.status },
        change: { status },
        after: { id: tariff.id, name: tariff.name, status },
        reasonCode: 'tariff_status_changed',
        scope: auditScope,
        legacy: { organizationId },
      });
    });
  }

  /** Estimates the total campaign cost for a recipient count using the tariff's
   * per-attempt charge plus a per-second rate applied to a default call length. */
  estimateCampaignCost(
    tariff: ApprovedTariff,
    recipientCount: number,
  ): { readonly amountMinor: bigint; readonly currency: string } {
    if (recipientCount <= 0) {
      return { amountMinor: 0n, currency: tariff.currency };
    }
    const perCall =
      BigInt(tariff.customerChargeMinor) +
      BigInt(tariff.ratePerSecondMinor) * BigInt(DEFAULT_ESTIMATED_SECONDS_PER_CALL);
    return {
      amountMinor: perCall * BigInt(recipientCount),
      currency: tariff.currency,
    };
  }
}

export interface VoiceTariffStore {
  findApprovedTariff(
    organizationId: string,
    now: Date,
  ): Promise<ApprovedTariff | undefined>;

  /** Reads the organization's spending cap. */
  findSpendingCap(organizationId: string): Promise<bigint | undefined>;

  /** Reads the organization's UGX wallet balance (SUM of ledger entries). */
  findWalletBalance(organizationId: string): Promise<bigint>;
}
