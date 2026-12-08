/**
 * Voice tariff domain logic.
 *
 * Finds the approved tariff whose effective window contains `now`. Returns
 * `undefined` when no such tariff exists, which makes activation fail closed.
 */

import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { PrismaClient } from '@truevine/database';

import { DATABASE_CLIENT } from '../tokens.js';

import { writeMutationAudit } from '../auth/sensitive-audit.js';
import { PrismaVoiceTariffStore } from './voice-tariff.store.js';
import type { ApprovedTariff } from './voice-tariff.store.js';

const DEFAULT_ESTIMATED_SECONDS_PER_CALL = 60;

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
  readonly ratePerSecondMinor: bigint;
  readonly customerChargeMinor: bigint;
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
      // Money stays exact integer minor units end-to-end (AGENTS.md §6):
      // never convert through Number, which would lose precision above 2^53.
      // String serialization happens only at the HTTP boundary.
      ratePerSecondMinor: row.ratePerSecondMinor,
      customerChargeMinor: row.customerChargeMinor,
      effectiveFrom: row.effectiveFrom,
      effectiveUntil: row.effectiveUntil,
    }));
  }

  /** Creates a draft tariff. */
  async createTariff(
    organizationId: string,
    createdByUserId: string,
    input: CreateTariffInput,
  ): Promise<{ readonly id: string }> {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.voiceTariff.findFirst({
        where: {
          organizationId,
          status: 'APPROVED',
          effectiveFrom: { lte: input.effectiveFrom },
          OR: [
            { effectiveUntil: null },
            { effectiveUntil: { gte: input.effectiveFrom } },
          ],
        },
      });
      if (existing) {
        throw new ConflictException({
          error: {
            code: 'tariff_overlap',
            message: 'An approved tariff already covers this effective period.',
          },
        });
      }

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
        legacy: { organizationId },
      });

      return { id: row.id };
    });
  }

  /** Approves or revokes a tariff. */
  async updateTariffStatus(
    organizationId: string,
    tariffId: string,
    status: 'APPROVED' | 'REVOKED',
    actorUserId: string,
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

      await tx.voiceTariff.update({
        where: { organizationId_id: { organizationId, id: tariffId } },
        data: { status },
      });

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