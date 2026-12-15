import { randomUUID } from 'node:crypto';
import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { PrismaClient } from '@truevine/database';
import { authorizeTenantWrite, type TenantWriteSql } from '../auth/tenant-write.js';
import { billingAuditState, writeMutationAudit, mutationRefused } from '../auth/sensitive-audit.js';
import { DATABASE_CLIENT } from '../tokens.js';
import type {
  BillingProfile,
  BillingStore,
  LedgerFilters,
  LedgerRecord,
  WalletSummary,
} from './billing.store.js';

type BillingClient = Pick<
  PrismaClient,
  | 'walletEntry'
  | 'campaignDispatchReservation'
  | 'topUpRequest'
  | 'billingProfile'
  | 'securityAuditEvent'
> &
  TenantWriteSql;
type BillingDatabase = BillingClient & {
  $transaction<T>(work: (tx: BillingClient) => Promise<T>): Promise<T>;
};
@Injectable()
export class PrismaBillingStore implements BillingStore {
  constructor(@Inject(DATABASE_CLIENT) private readonly prisma: BillingDatabase) {}
  async balance(organizationId: string) {
    const sum = await this.prisma.walletEntry.aggregate({
      where: { organizationId, currency: 'UGX' },
      _sum: { amountMinor: true },
    });
    return sum._sum.amountMinor ?? 0n;
  }
  async walletSummary(organizationId: string): Promise<WalletSummary> {
    const [ledger, reservations] = await Promise.all([
      this.prisma.walletEntry.aggregate({
        where: { organizationId, currency: 'UGX' },
        _sum: { amountMinor: true },
      }),
      this.prisma.campaignDispatchReservation.aggregate({
        where: { organizationId, currency: 'UGX', state: 'HELD' },
        _sum: { amountMinor: true },
      }),
    ]);
    const balanceMinor = ledger._sum.amountMinor ?? 0n;
    const reservedMinor = reservations._sum.amountMinor ?? 0n;
    return {
      currency: 'UGX',
      balanceMinor,
      reservedMinor,
      availableMinor: balanceMinor - reservedMinor,
    };
  }
  async transactions(organizationId: string, cursor?: string, filters?: LedgerFilters) {
    const anchor =
      cursor === undefined
        ? null
        : await this.prisma.walletEntry.findUnique({
            where: { organizationId_id: { organizationId, id: cursor } },
          });
    if (cursor !== undefined && !anchor)
      throw new NotFoundException({
        error: { code: 'transaction_not_found', message: 'Transaction not found.' },
      });
    const typeFilter = filters?.type;
    const referenceFilter =
      typeFilter === 'ADJUSTMENT'
        ? { startsWith: 'billing-adjustment:' }
        : typeFilter === 'REFUND'
          ? { startsWith: 'voice-usage-reversal:' }
          : undefined;
    const amountFilter =
      typeFilter === 'CREDIT'
        ? {
            gt: 0n,
          }
        : typeFilter === 'DEBIT'
          ? {
              lt: 0n,
            }
          : undefined;
    const ordinaryTypeFilter =
      typeFilter === 'CREDIT' || typeFilter === 'DEBIT'
        ? {
            NOT: [
              { reference: { startsWith: 'billing-adjustment:' } },
              { reference: { startsWith: 'voice-usage-reversal:' } },
            ],
          }
        : {};
    const rows = await this.prisma.walletEntry.findMany({
      where: {
        organizationId,
        currency: 'UGX',
        ...(referenceFilter ? { reference: referenceFilter } : {}),
        ...(amountFilter ? { amountMinor: amountFilter } : {}),
        ...ordinaryTypeFilter,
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
      take: 51,
      select: {
        id: true,
        amountMinor: true,
        currency: true,
        reference: true,
        description: true,
        createdAt: true,
      },
    });
    return rows.map((row) => this.toLedgerRecord(row));
  }
  async transaction(organizationId: string, transactionId: string): Promise<LedgerRecord | null> {
    const row = await this.prisma.walletEntry.findUnique({
      where: { organizationId_id: { organizationId, id: transactionId } },
      select: {
        id: true,
        amountMinor: true,
        currency: true,
        reference: true,
        description: true,
        createdAt: true,
      },
    });
    return row ? this.toLedgerRecord(row) : null;
  }
  private toLedgerRecord(row: {
    id: string;
    amountMinor: bigint;
    currency: string;
    reference: string;
    description: string;
    createdAt: Date;
  }): LedgerRecord {
    const type =
      row.reference.startsWith('voice-usage-reversal:')
        ? 'REFUND'
        : row.reference.startsWith('billing-adjustment:')
          ? 'ADJUSTMENT'
          : row.amountMinor > 0n
            ? 'CREDIT'
            : 'DEBIT';
    return { ...row, type, status: 'COMPLETED' };
  }
  profile(organizationId: string) {
    return this.prisma.billingProfile.findUnique({
      where: { organizationId },
      select: { name: true, email: true, address: true },
    });
  }
  saveProfile(organizationId: string, profile: BillingProfile, actorUserId: string) {
    return this.prisma
      .$transaction(async (tx) => {
        await authorizeTenantWrite(tx, organizationId, actorUserId, 'billing:update');
        const before = await tx.billingProfile.findUnique({
          where: { organizationId },
          select: { name: true, email: true, address: true },
        });
        const beforeState = billingAuditState(before);
        const after = await tx.billingProfile.upsert({
          where: { organizationId },
          create: { organizationId, ...profile },
          update: profile,
          select: { name: true, email: true, address: true },
        });
        await writeMutationAudit(tx, {
          organizationId,
          actorUserId,
          action: 'billing.profile_updated',
          targetType: 'billing_profile',
          targetId: organizationId,
          before: beforeState,
          change: { fields: ['name', 'email', 'address'] },
          after: billingAuditState(after),
          reasonCode: 'billing_details_update',
        });
        return after;
      })
      .catch((error) =>
        mutationRefused(
          this.prisma,
          {
            organizationId: organizationId,
            actorUserId: actorUserId,
            action: 'billing.profile_updated',
            targetType: 'billing_profile',
            targetId: organizationId,
          },
          error,
        ),
      );
  }
  topUps(organizationId: string) {
    return this.prisma.topUpRequest.findMany({
      where: { organizationId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 50,
    });
  }
  async requestTopUp(input: {
    organizationId: string;
    createdById: string;
    amountMinor: bigint;
    idempotencyKey: string;
  }) {
    return this.prisma
      .$transaction(async (tx) => {
        await authorizeTenantWrite(tx, input.organizationId, input.createdById, 'billing:update');
        // Unique constraint arbitrates concurrent retries; never update an existing request's payload.
        const created = await tx.topUpRequest.createMany({
          data: [{ ...input, id: randomUUID(), currency: 'UGX' }],
          skipDuplicates: true,
        });
        const row = await tx.topUpRequest.findUniqueOrThrow({
          where: {
            organizationId_idempotencyKey: {
              organizationId: input.organizationId,
              idempotencyKey: input.idempotencyKey,
            },
          },
        });
        if (created.count === 1)
          await writeMutationAudit(tx, {
            organizationId: input.organizationId,
            actorUserId: input.createdById,
            action: 'billing.top_up_requested',
            targetType: 'top_up_request',
            targetId: row.id,
            before: null,
            change: { requestedMinor: input.amountMinor.toString(), currency: 'UGX' },
            after: { status: 'PENDING' },
            reasonCode: 'customer_top_up_request',
          });
        else if (row.amountMinor !== input.amountMinor || row.currency !== 'UGX')
          await writeMutationAudit(tx, {
            organizationId: input.organizationId,
            actorUserId: input.createdById,
            action: 'authorization.denied',
            targetType: 'top_up_request',
            targetId: row.id,
            before: null,
            change: { attemptedAction: 'billing.top_up_requested' },
            after: null,
            reasonCode: 'idempotency_conflict',
            outcome: 'DENIED',
          });
        return row;
      })
      .catch((error) =>
        mutationRefused(
          this.prisma,
          {
            organizationId: input.organizationId,
            actorUserId: input.createdById,
            action: 'billing.top_up_requested',
            targetType: 'top_up_request',
            targetId: input.idempotencyKey,
          },
          error,
        ),
      );
  }
}
