import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { PrismaClient } from '@truevine/database';

import { DATABASE_CLIENT } from '../tokens.js';
import { writeIdentityMutationAudit, writeMutationAudit } from '../auth/sensitive-audit.js';
import type {
  BillingAdminOrganizationQuery,
  BillingAdminOrganizationSummary,
  BillingAdminNegativeWallet,
  BillingAdminOverview,
  BillingAdminStore,
  BillingAdminTopUpRequest,
  BillingAdminWalletBalance,
  BillingAdminWalletEntry,
  BillingAdminWalletEntryFilters,
} from './billing-admin.store.js';

type BillingAdminClient = Pick<
  PrismaClient,
  | 'organization'
  | 'membership'
  | 'campaign'
   | 'billingProfile'
   | 'walletEntry'
   | 'campaignDispatchReservation'
    | 'topUpRequest'
    | 'paymentIntent'
  | 'securityAuditEvent'
  | 'identityAuditEvent'
  | '$transaction'
  | '$executeRaw'
>;

const INSENSITIVE = { mode: 'insensitive' } as const;

function organizationStatus(
  status: 'PENDING_ACTIVATION' | 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED',
  suspendedAt: Date | null,
): 'PENDING_ACTIVATION' | 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED' {
  return suspendedAt && status === 'ACTIVE' ? 'SUSPENDED' : status;
}

@Injectable()
export class PrismaBillingAdminStore implements BillingAdminStore {
  constructor(@Inject(DATABASE_CLIENT) private readonly prisma: BillingAdminClient) {}

  async overview(): Promise<BillingAdminOverview> {
    const [organizationCount, walletGroups, reservationGroups, topUpGroups] =
      await this.prisma.$transaction(async (tx) =>
        Promise.all([
          tx.organization.count(),
          tx.walletEntry.groupBy({
            by: ['currency'],
            _sum: { amountMinor: true },
            _count: { _all: true },
          }),
          tx.campaignDispatchReservation.groupBy({
            by: ['currency'],
            where: { state: 'HELD' },
            _sum: { amountMinor: true },
          }),
          tx.topUpRequest.groupBy({
            by: ['currency'],
            _sum: { amountMinor: true },
            _count: { _all: true },
          }),
        ]),
      );

    const walletTotals: BillingAdminWalletBalance[] = walletGroups.map((group) => {
      const amountMinor = group._sum.amountMinor ?? 0n;
      const reservedMinor =
        reservationGroups.find((reservation) => reservation.currency === group.currency)?._sum
          .amountMinor ?? 0n;
      return {
        currency: group.currency,
        amountMinor,
        availableMinor: amountMinor - reservedMinor,
        reservedMinor,
        entryCount: group._count._all,
        lastEntryAt: null,
      };
    });

    for (const reservation of reservationGroups) {
      if (walletTotals.some((total) => total.currency === reservation.currency)) continue;
      const reservedMinor = reservation._sum.amountMinor ?? 0n;
      walletTotals.push({
        currency: reservation.currency,
        amountMinor: 0n,
        availableMinor: -reservedMinor,
        reservedMinor,
        entryCount: 0,
        lastEntryAt: null,
      });
    }

    return {
      organizationCount,
      walletTotals,
      topUpRequests: topUpGroups.map((group) => ({
        currency: group.currency,
        requestCount: group._count._all,
        totalRequestedMinor: group._sum.amountMinor ?? 0n,
        lastRequestedAt: null,
      })),
    };
  }

  async negativeWallets(): Promise<readonly BillingAdminNegativeWallet[]> {
    const groups = await this.prisma.walletEntry.groupBy({
      by: ['organizationId', 'currency'],
      _sum: { amountMinor: true },
    });
    const negativeGroups = groups.filter((group) => (group._sum.amountMinor ?? 0n) < 0n);
    if (negativeGroups.length === 0) return [];

    const organizations = await this.prisma.organization.findMany({
      where: { id: { in: negativeGroups.map((group) => group.organizationId) } },
      select: { id: true, name: true },
    });
    const names = new Map(organizations.map((organization) => [organization.id, organization.name]));
    return negativeGroups.flatMap((group) => {
      const organizationName = names.get(group.organizationId);
      if (organizationName === undefined) return [];
      return [
        {
          organizationId: group.organizationId,
          organizationName,
          currency: group.currency,
          amountMinor: group._sum.amountMinor ?? 0n,
        },
      ];
    });
  }

  async listOrganizations(
    input: BillingAdminOrganizationQuery,
  ): Promise<readonly BillingAdminOrganizationSummary[]> {
    const organizations = await this.prisma.organization.findMany({
      where: {
        ...(input.organizationId === undefined ? {} : { id: input.organizationId }),
        ...(input.query === undefined
          ? {}
          : {
              OR: [
                { name: { contains: input.query, ...INSENSITIVE } },
                { slug: { contains: input.query, ...INSENSITIVE } },
              ],
            }),
        ...(input.status === 'ACTIVE'
          ? { suspendedAt: null }
          : input.status === 'SUSPENDED'
            ? { suspendedAt: { not: null } }
            : {}),
        ...(input.afterSlug === undefined ? {} : { slug: { gt: input.afterSlug } }),
      },
      orderBy: { slug: 'asc' },
      take: input.limit,
      select: {
        id: true,
        name: true,
        slug: true,
        status: true,
        suspendedAt: true,
        createdAt: true,
        billingProfile: { select: { organizationId: true } },
        _count: { select: { memberships: true, campaigns: true } },
      },
    });

    const organizationIds = organizations.map((organization) => organization.id);
    const [walletGroups, reservationGroups, topUpGroups] = await Promise.all([
      this.prisma.walletEntry.groupBy({
        by: ['organizationId', 'currency'],
        where: { organizationId: { in: organizationIds } },
        _sum: { amountMinor: true },
        _count: { _all: true },
        _max: { createdAt: true },
      }),
      this.prisma.campaignDispatchReservation.groupBy({
        by: ['organizationId', 'currency'],
        where: { organizationId: { in: organizationIds }, state: 'HELD' },
        _sum: { amountMinor: true },
      }),
      this.prisma.topUpRequest.groupBy({
        by: ['organizationId', 'currency'],
        where: { organizationId: { in: organizationIds } },
        _sum: { amountMinor: true },
        _count: { _all: true },
        _max: { createdAt: true },
      }),
    ]);

    return organizations.map((organization) => {
      const walletBalances: BillingAdminWalletBalance[] = walletGroups
        .filter((group) => group.organizationId === organization.id)
        .map((group) => {
          const reservedMinor =
            reservationGroups.find(
              (reservation) =>
                reservation.organizationId === group.organizationId &&
                reservation.currency === group.currency,
            )?._sum.amountMinor ?? 0n;
          const amountMinor = group._sum.amountMinor ?? 0n;
          return {
            currency: group.currency,
            amountMinor,
            availableMinor: amountMinor - reservedMinor,
            reservedMinor,
            entryCount: group._count._all,
            lastEntryAt: group._max.createdAt ?? null,
          };
        });
      for (const reservation of reservationGroups.filter(
        (group) => group.organizationId === organization.id,
      )) {
        if (walletBalances.some((balance) => balance.currency === reservation.currency)) continue;
        const reservedMinor = reservation._sum.amountMinor ?? 0n;
        walletBalances.push({
          currency: reservation.currency,
          amountMinor: 0n,
          availableMinor: -reservedMinor,
          reservedMinor,
          entryCount: 0,
          lastEntryAt: null,
        });
      }
      const topUpRequests = topUpGroups
        .filter((group) => group.organizationId === organization.id)
        .map((group) => ({
          currency: group.currency,
          requestCount: group._count._all,
          totalRequestedMinor: group._sum.amountMinor ?? 0n,
          lastRequestedAt: group._max.createdAt ?? null,
        }));

      return {
        id: organization.id,
        name: organization.name,
        slug: organization.slug,
        status: organizationStatus(organization.status, organization.suspendedAt),
        createdAt: organization.createdAt,
        memberCount: organization._count.memberships,
        campaignCount: organization._count.campaigns,
        billingProfilePresent: organization.billingProfile !== null,
        walletBalances,
        topUpRequests,
      };
    });
  }

  async findOrganization(id: string): Promise<BillingAdminOrganizationSummary | undefined> {
    const organizations = await this.listOrganizations({ organizationId: id, limit: 1 });
    return organizations.find((organization) => organization.id === id);
  }

  async walletEntries(
    organizationId: string,
    cursor: string | undefined,
    limit: number,
    filters?: BillingAdminWalletEntryFilters,
  ): Promise<readonly BillingAdminWalletEntry[]> {
    const anchor =
      cursor === undefined
        ? null
        : await this.prisma.walletEntry.findUnique({
            where: { organizationId_id: { organizationId, id: cursor } },
            select: { id: true, createdAt: true },
          });
    if (cursor !== undefined && !anchor) {
      throw new NotFoundException({
        error: { code: 'wallet_cursor_not_found', message: 'That wallet position no longer exists.' },
      });
    }

    const entries = await this.prisma.walletEntry.findMany({
      where: {
        organizationId,
        ...(filters?.type === 'ADJUSTMENT'
          ? { reference: { startsWith: 'billing-adjustment:' } }
          : filters?.type === 'REFUND'
            ? { reference: { startsWith: 'voice-usage-reversal:' } }
            : filters?.type === 'CREDIT'
              ? {
                  amountMinor: { gt: 0n },
                  NOT: [
                    { reference: { startsWith: 'billing-adjustment:' } },
                    { reference: { startsWith: 'voice-usage-reversal:' } },
                  ],
                }
              : filters?.type === 'DEBIT'
                ? {
                    amountMinor: { lt: 0n },
                    NOT: [
                      { reference: { startsWith: 'billing-adjustment:' } },
                      { reference: { startsWith: 'voice-usage-reversal:' } },
                    ],
                  }
                : {}),
        ...(filters?.from || filters?.to
          ? {
              createdAt: {
                ...(filters.from ? { gte: filters.from } : {}),
                ...(filters.to ? { lt: filters.to } : {}),
              },
            }
          : {}),
        ...(anchor
          ? {
              OR: [
                { createdAt: { lt: anchor.createdAt } },
                { createdAt: anchor.createdAt, id: { lt: anchor.id } },
              ],
            }
          : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      select: {
        id: true,
        amountMinor: true,
        currency: true,
        reference: true,
        description: true,
        createdAt: true,
      },
    });

    return entries.map((entry) => ({
      id: entry.id,
      amountMinor: entry.amountMinor,
      currency: entry.currency,
      reference: entry.reference,
      description: entry.description,
      createdAt: entry.createdAt,
    }));
  }

  async walletEntry(organizationId: string, entryId: string): Promise<BillingAdminWalletEntry | undefined> {
    const entry = await this.prisma.walletEntry.findUnique({
      where: { organizationId_id: { organizationId, id: entryId } },
      select: {
        id: true,
        amountMinor: true,
        currency: true,
        reference: true,
        description: true,
        createdAt: true,
      },
    });
    return entry ?? undefined;
  }

  async topUpRequests(input: {
    organizationId?: string;
    cursor?: string;
    limit: number;
  }): Promise<readonly BillingAdminTopUpRequest[]> {
    const anchor =
      input.cursor === undefined
        ? null
        : await this.prisma.topUpRequest.findFirst({
            where: {
              id: input.cursor,
              ...(input.organizationId === undefined
                ? {}
                : { organizationId: input.organizationId }),
            },
            select: { id: true, createdAt: true },
          });
    if (input.cursor !== undefined && !anchor) {
      throw new NotFoundException({
        error: {
          code: 'payment_cursor_not_found',
          message: 'That payment request position no longer exists.',
        },
      });
    }
    const requests = await this.prisma.topUpRequest.findMany({
      where: {
        ...(input.organizationId === undefined ? {} : { organizationId: input.organizationId }),
        ...(anchor
          ? {
              OR: [
                { createdAt: { lt: anchor.createdAt } },
                { createdAt: anchor.createdAt, id: { lt: anchor.id } },
              ],
            }
          : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: input.limit + 1,
      select: {
        id: true,
        organizationId: true,
        idempotencyKey: true,
        amountMinor: true,
        currency: true,
        createdById: true,
        createdAt: true,
        organization: { select: { name: true, slug: true } },
      },
    });

    const intents = await this.prisma.paymentIntent.findMany({
      where: {
        organizationId: {
          in: [...new Set(requests.map((request) => request.organizationId))],
        },
        idempotencyKey: {
          in: requests.map((request) => request.idempotencyKey),
        },
      },
      select: {
        id: true,
        organizationId: true,
        idempotencyKey: true,
        status: true,
        provider: true,
        environment: true,
        providerReference: true,
      },
    });
    const intentByKey = new Map(
      intents.map((intent) => [
        `${intent.organizationId}:${intent.idempotencyKey}`,
        intent,
      ]),
    );

    return requests.map((request) => {
      const intent = intentByKey.get(`${request.organizationId}:${request.idempotencyKey}`);
      return {
        id: request.id,
        organizationId: request.organizationId,
        organizationName: request.organization.name,
        organizationSlug: request.organization.slug,
        amountMinor: request.amountMinor,
        currency: request.currency,
        createdById: request.createdById,
        createdAt: request.createdAt,
        paymentIntentId: intent?.id,
        paymentStatus: intent?.status,
        provider: intent?.provider,
        environment: intent?.environment,
        providerReference: intent?.providerReference,
      };
    });
  }

  async paymentReconciliation() {
    const rows = await this.prisma.paymentIntent.findMany({
      where: {
        status: {
          in: ['INITIATED', 'VERIFYING', 'RECONCILIATION_REQUIRED'],
        },
      },
      orderBy: { updatedAt: 'asc' },
      take: 200,
      select: {
        id: true,
        organizationId: true,
        idempotencyKey: true,
        amountMinor: true,
        currency: true,
        status: true,
        provider: true,
        environment: true,
        providerReference: true,
        updatedAt: true,
        organization: { select: { name: true, slug: true } },
      },
    });
    return rows.map((row) => ({
      paymentIntentId: row.id,
      organizationId: row.organizationId,
      organizationName: row.organization.name,
      organizationSlug: row.organization.slug,
      amountMinor: row.amountMinor,
      currency: row.currency,
      status: row.status,
      provider: row.provider,
      environment: row.environment,
      providerReference: row.providerReference,
      updatedAt: row.updatedAt,
    }));
  }

  async adjustWallet(input: {
    organizationId: string;
    actorUserId: string;
    amountMinor: bigint;
    currency: string;
    reason: string;
    idempotencyKey: string;
  }): Promise<{
    entry: {
      id: string;
      amountMinor: bigint;
      currency: string;
      reference: string;
      description: string;
      createdAt: Date;
    };
    created: boolean;
  }> {
    const reference = `billing-adjustment:${input.idempotencyKey}`;

    return this.prisma.$transaction(async (tx) => {
      // Serialize every adjustment that reuses an idempotency key, including
      // across organizations, before checking or changing any ledger state.
      await tx.$queryRaw`SELECT 1::int FROM (SELECT pg_advisory_xact_lock(hashtext(${reference})) AS lock) AS advisory_lock`;

      // Serialize balance-affecting debits for one organization and currency.
      // This is acquired after the idempotency lock in a consistent order to
      // prevent deadlocks while preventing concurrent debits from overdrawing.
      await tx.$queryRaw`SELECT 1::int FROM (SELECT pg_advisory_xact_lock(hashtext(${input.organizationId} || ':' || ${input.currency})) AS lock) AS advisory_lock`;

      const existing = await tx.walletEntry.findFirst({
        where: { reference },
        select: {
          id: true,
          organizationId: true,
          amountMinor: true,
          currency: true,
          reference: true,
          description: true,
          createdAt: true,
        },
      });

      if (existing) {
        if (
          existing.organizationId !== input.organizationId ||
          existing.amountMinor !== input.amountMinor ||
          existing.currency !== input.currency ||
          existing.description !== input.reason
        ) {
          throw new ConflictException({
            error: { code: 'idempotency_conflict', message: 'This request identifier was already used for a different adjustment.' },
          });
        }
        // An idempotent replay returns the original entry and writes no second
        // success record: one ledger entry must have exactly one audit record.
        return { entry: existing, created: false };
      }

      // Read the balance under the same lock that guards the insert, so the
      // recorded before/after values describe the state this entry actually
      // produced rather than a value read before a concurrent adjustment.
      const aggregate = await tx.walletEntry.aggregate({
        where: { organizationId: input.organizationId, currency: input.currency },
        _sum: { amountMinor: true },
      });
      const balanceBefore = aggregate._sum.amountMinor ?? 0n;
      if (input.amountMinor < 0n && balanceBefore + input.amountMinor < 0n) {
        throw new BadRequestException({
          error: {
            code: 'insufficient_wallet_balance',
            message: 'This adjustment would make the wallet balance negative.',
          },
        });
      }
      const balanceAfter = balanceBefore + input.amountMinor;

      const createdEntry = await tx.walletEntry.create({
        data: {
          organizationId: input.organizationId,
          amountMinor: input.amountMinor,
          currency: input.currency,
          reference,
          description: input.reason,
        },
        select: {
          id: true,
          amountMinor: true,
          currency: true,
          reference: true,
          description: true,
          createdAt: true,
        },
      });

      const evidence = {
        targetType: 'wallet_entry',
        targetId: createdEntry.id,
        before: { currency: input.currency, balanceMinor: balanceBefore.toString() },
        change: { currency: input.currency, amountMinor: input.amountMinor.toString() },
        after: { currency: input.currency, balanceMinor: balanceAfter.toString() },
        reasonCode: 'wallet_adjustment',
        legacy: { organizationId: input.organizationId, reason: input.reason },
      } as const;

      // The ledger entry and its evidence share one transaction. A failure to
      // write either rolls both back, so a committed balance change can never
      // exist without a record of who made it and why.
      await writeMutationAudit(tx, {
        organizationId: input.organizationId,
        actorUserId: input.actorUserId,
        action: 'platform.billing.wallet_adjusted',
        scope: 'PLATFORM',
        ...evidence,
      });
      await writeIdentityMutationAudit(tx, {
        actorUserId: input.actorUserId,
        action: 'platform.billing.wallet_adjusted',
        ...evidence,
      });

      return { entry: createdEntry, created: true };
    });
  }
}
