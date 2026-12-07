/**
 * Persistence for voice tariffs.
 *
 * Every query is scoped to an organization id from the validated path, so no
 * call can escape its tenant scope (AGENTS.md 5).
 */

import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@truevine/database';

import { DATABASE_CLIENT } from '../tokens.js';

type TariffClient = Pick<
  PrismaClient,
  'voiceTariff' | 'organization' | '$queryRawUnsafe'
>;

export interface ApprovedTariff {
  readonly id: string;
  readonly name: string;
  readonly currency: string;
  readonly ratePerSecondMinor: bigint;
  readonly customerChargeMinor: bigint;
  readonly effectiveFrom: Date;
  readonly effectiveUntil: Date | null;
  readonly provider: string;
}

@Injectable()
export class PrismaVoiceTariffStore {
  constructor(@Inject(DATABASE_CLIENT) private readonly prisma: TariffClient) {}

  /** Finds the approved tariff whose effective window contains `now`. */
  async findApprovedTariff(
    organizationId: string,
    now: Date,
  ): Promise<ApprovedTariff | undefined> {
    const row = await this.prisma.voiceTariff.findFirst({
      where: {
        organizationId,
        status: 'APPROVED',
        effectiveFrom: { lte: now },
        OR: [
          { effectiveUntil: null },
          { effectiveUntil: { gte: now } },
        ],
      },
      orderBy: { effectiveFrom: 'desc' },
    });
    if (!row) return undefined;
    return {
      id: row.id,
      name: row.name,
      currency: row.currency,
      ratePerSecondMinor: row.ratePerSecondMinor,
      customerChargeMinor: row.customerChargeMinor,
      effectiveFrom: row.effectiveFrom,
      effectiveUntil: row.effectiveUntil ?? null,
      provider: row.provider,
    };
  }

  /** Reads the organization's spending cap. */
  async findSpendingCap(organizationId: string): Promise<bigint | undefined> {
    const row = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { spendingCapMinor: true },
    });
    if (!row) return undefined;
    return row.spendingCapMinor;
  }

  /** Reads the organization's UGX wallet balance (SUM of ledger entries). */
  async findWalletBalance(organizationId: string): Promise<bigint> {
    const [row] = await this.prisma.$queryRawUnsafe<{ balance: string }[]>(
      `SELECT COALESCE(SUM(amount_minor), 0)::text AS balance
       FROM wallet_entries
       WHERE organization_id = $1::uuid AND currency = 'UGX'`,
      organizationId,
    );
    return BigInt(row?.balance ?? '0');
  }
}