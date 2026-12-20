import { Inject, Injectable } from '@nestjs/common';
import type { Prisma, PrismaClient } from '@truevine/database';

import { DATABASE_CLIENT } from '../tokens.js';
import { authorizeTenantWrite, type TenantWriteSql } from '../auth/tenant-write.js';
import { writeMutationAudit } from '../auth/sensitive-audit.js';
import {
  type CampaignActivationAttempt,
  type CampaignActivationStore,
  type NewCampaignActivationAttempt,
} from './campaign-activation.store.js';

type ActivationClient = Pick<
  PrismaClient,
  'campaign' | 'campaignExecution' | 'campaignRecipient' | 'securityAuditEvent'
> &
  TenantWriteSql;
type ActivationDatabase = ActivationClient & {
  $transaction<T>(work: (tx: ActivationClient) => Promise<T>): Promise<T>;
};

type CampaignExecutionRow = {
  organizationId: string;
  id: string;
  campaignId: string;
  idempotencyKey: string | null;
  status: string;
  scheduledAt: Date | null;
  dispatchEpoch: number;
  perAttemptMinor: bigint;
  policyVersion: string;
  tariffId: string | null;
  tariffCurrency: string | null;
  tariffRatePerSecondMinor: bigint | null;
  tariffFixedChargeMinor: bigint | null;
  billingIncrementSeconds: number | null;
  roundingMode: string | null;
  tariffProvider: string | null;
  actorUserId: string;
  createdAt: Date;
  updatedAt: Date;
};

function toRecord(row: CampaignExecutionRow): CampaignActivationAttempt {
  return {
    organizationId: row.organizationId,
    id: row.id,
    campaignId: row.campaignId,
    idempotencyKey: row.idempotencyKey ?? null,
    status: row.status as CampaignActivationAttempt['status'],
    scheduledAt: row.scheduledAt,
    dispatchEpoch: row.dispatchEpoch,
    perAttemptMinor: row.perAttemptMinor,
    policyVersion: row.policyVersion,
    tariffId: row.tariffId ?? null,
    tariffCurrency: row.tariffCurrency ?? null,
    tariffRatePerSecondMinor: row.tariffRatePerSecondMinor ?? null,
    tariffFixedChargeMinor: row.tariffFixedChargeMinor ?? null,
    billingIncrementSeconds: row.billingIncrementSeconds ?? null,
    roundingMode: row.roundingMode ?? null,
    tariffProvider: row.tariffProvider ?? null,
    actorUserId: row.actorUserId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

const EXECUTION_SELECT = {
  organizationId: true,
  id: true,
  campaignId: true,
  idempotencyKey: true,
  status: true,
  scheduledAt: true,
  dispatchEpoch: true,
  perAttemptMinor: true,
  policyVersion: true,
  tariffId: true,
  tariffCurrency: true,
  tariffRatePerSecondMinor: true,
  tariffFixedChargeMinor: true,
  billingIncrementSeconds: true,
  roundingMode: true,
  tariffProvider: true,
  actorUserId: true,
  createdAt: true,
  updatedAt: true,
} as const;

@Injectable()
export class PrismaCampaignActivationStore implements CampaignActivationStore {
  constructor(@Inject(DATABASE_CLIENT) private readonly prisma: ActivationDatabase) {}

  async createActivation(attempt: NewCampaignActivationAttempt): Promise<CampaignActivationAttempt> {
    return this.prisma
      .$transaction(async (tx) => {
        await authorizeTenantWrite(
          tx,
          attempt.organizationId,
          attempt.actorUserId,
          'campaign:launch',
        );
        const row = await tx.campaignExecution.create({
          data: {
            organizationId: attempt.organizationId,
            id: attempt.id,
            campaignId: attempt.campaignId,
            idempotencyKey: attempt.idempotencyKey,
            status: attempt.status,
            scheduledAt: attempt.scheduledAt,
            dispatchEpoch: attempt.dispatchEpoch,
            perAttemptMinor: attempt.perAttemptMinor,
            policyVersion: attempt.policyVersion,
            tariffId: attempt.tariffId,
            tariffCurrency: attempt.tariffCurrency,
            tariffRatePerSecondMinor: attempt.tariffRatePerSecondMinor,
            tariffFixedChargeMinor: attempt.tariffFixedChargeMinor,
            billingIncrementSeconds: attempt.billingIncrementSeconds,
            roundingMode: attempt.roundingMode,
            tariffProvider: attempt.tariffProvider,
            actorUserId: attempt.actorUserId,
          },
          select: EXECUTION_SELECT,
        });
        const scheduledForFuture =
          attempt.scheduledAt instanceof Date && attempt.scheduledAt.getTime() > Date.now();
        await tx.campaign.update({
          where: { organizationId_id: { organizationId: attempt.organizationId, id: attempt.campaignId } },
          data: {
            status: 'ACTIVE',
            dispatchState: scheduledForFuture ? 'SCHEDULED' : 'RUNNING',
            dispatchEpoch: attempt.dispatchEpoch,
            ...(scheduledForFuture ? { scheduledAt: attempt.scheduledAt } : {}),
          },
        });
        if (attempt.recipients.length > 0) {
          await tx.campaignRecipient.createMany({
            data: attempt.recipients.map((recipient) => ({
              organizationId: attempt.organizationId,
              campaignId: attempt.campaignId,
              contactId: recipient.contactId,
              destination: recipient.destination,
            })),
            skipDuplicates: true,
          });
        }
        await writeMutationAudit(tx, {
          organizationId: attempt.organizationId,
          actorUserId: attempt.actorUserId,
          action: 'campaign.activation.created',
          targetType: 'campaign_execution',
          targetId: row.id,
          before: null,
          change: {
            campaignId: attempt.campaignId,
            status: attempt.status,
            scheduledAt: attempt.scheduledAt?.toISOString() ?? null,
            dispatchEpoch: attempt.dispatchEpoch,
            perAttemptMinor: attempt.perAttemptMinor.toString(),
            policyVersion: attempt.policyVersion,
            tariffId: attempt.tariffId,
            tariffCurrency: attempt.tariffCurrency,
          },
          after: {
            id: row.id,
            campaignId: attempt.campaignId,
            status: attempt.status,
            scheduledAt: attempt.scheduledAt?.toISOString() ?? null,
            dispatchEpoch: attempt.dispatchEpoch,
            perAttemptMinor: attempt.perAttemptMinor.toString(),
            policyVersion: attempt.policyVersion,
            tariffId: attempt.tariffId,
            tariffCurrency: attempt.tariffCurrency,
          },
          reasonCode: 'campaign_activation_created',
          legacy: { organizationId: attempt.organizationId, campaignId: attempt.campaignId },
        });
        return toRecord(row);
      })
      .catch((error) =>
        (async () => {
          throw error;
        })(),
      );
  }

  async findActivation(
    organizationId: string,
    campaignId: string,
  ): Promise<CampaignActivationAttempt | undefined> {
    const row = await this.prisma.campaignExecution.findUnique({
      where: { organizationId_campaignId: { organizationId, campaignId } },
      select: EXECUTION_SELECT,
    });
    return row ? toRecord(row) : undefined;
  }

  async findActivationByIdempotencyKey(
    organizationId: string,
    idempotencyKey: string,
  ): Promise<CampaignActivationAttempt | undefined> {
    const row = await this.prisma.campaignExecution.findFirst({
      where: { organizationId, idempotencyKey },
      select: EXECUTION_SELECT,
    });
    return row ? toRecord(row) : undefined;
  }

  async updateActivation(
    organizationId: string,
    campaignId: string,
    changes: Partial<CampaignActivationAttempt>,
  ): Promise<CampaignActivationAttempt | undefined> {
    return this.prisma
      .$transaction(async (tx) => {
        const beforeRow = await tx.campaignExecution.findUnique({
          where: { organizationId_campaignId: { organizationId, campaignId } },
        });
        if (!beforeRow) return undefined;

        const data: Prisma.CampaignExecutionUpdateInput = {} as Prisma.CampaignExecutionUpdateInput;
        if (Object.hasOwn(changes, 'status') && changes.status) data.status = changes.status;
        if (Object.hasOwn(changes, 'scheduledAt')) data.scheduledAt = changes.scheduledAt;
        if (Object.hasOwn(changes, 'dispatchEpoch')) data.dispatchEpoch = changes.dispatchEpoch;
        // Immutable pricing/identity fields are intentionally not mutable.

        await tx.campaignExecution.update({
          where: { organizationId_campaignId: { organizationId, campaignId } },
          data,
        });

        const afterRow = await tx.campaignExecution.findUniqueOrThrow({
          where: { organizationId_campaignId: { organizationId, campaignId } },
          select: EXECUTION_SELECT,
        });
        return toRecord(afterRow);
      })
      .catch((error) =>
        (async () => {
          throw error;
        })(),
      );
  }
}
