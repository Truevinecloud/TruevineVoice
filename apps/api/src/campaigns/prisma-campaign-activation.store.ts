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
  status: string;
  scheduledAt: Date | null;
  dispatchEpoch: number;
  perAttemptMinor: bigint;
  policyVersion: string;
  actorUserId: string;
  createdAt: Date;
  updatedAt: Date;
};

function toRecord(row: CampaignExecutionRow): CampaignActivationAttempt {
  return {
    organizationId: row.organizationId,
    id: row.id,
    campaignId: row.campaignId,
    status: row.status as CampaignActivationAttempt['status'],
    scheduledAt: row.scheduledAt,
    dispatchEpoch: row.dispatchEpoch,
    perAttemptMinor: row.perAttemptMinor,
    policyVersion: row.policyVersion,
    actorUserId: row.actorUserId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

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
          'campaign:update',
        );
        const row = await tx.campaignExecution.create({
          data: {
            organizationId: attempt.organizationId,
            id: attempt.id,
            campaignId: attempt.campaignId,
            status: attempt.status,
            scheduledAt: attempt.scheduledAt,
            dispatchEpoch: attempt.dispatchEpoch,
            perAttemptMinor: attempt.perAttemptMinor,
            policyVersion: attempt.policyVersion,
            actorUserId: attempt.actorUserId,
          },
          select: {
            organizationId: true,
            id: true,
            campaignId: true,
            status: true,
            scheduledAt: true,
            dispatchEpoch: true,
            perAttemptMinor: true,
            policyVersion: true,
            actorUserId: true,
            createdAt: true,
            updatedAt: true,
          },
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
          },
          after: {
            id: row.id,
            campaignId: attempt.campaignId,
            status: attempt.status,
            scheduledAt: attempt.scheduledAt?.toISOString() ?? null,
            dispatchEpoch: attempt.dispatchEpoch,
            perAttemptMinor: attempt.perAttemptMinor.toString(),
            policyVersion: attempt.policyVersion,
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
      select: {
        organizationId: true,
        id: true,
        campaignId: true,
        status: true,
        scheduledAt: true,
        dispatchEpoch: true,
        perAttemptMinor: true,
        policyVersion: true,
        actorUserId: true,
        createdAt: true,
        updatedAt: true,
      },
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
        if (Object.hasOwn(changes, 'perAttemptMinor')) data.perAttemptMinor = changes.perAttemptMinor;
        if (Object.hasOwn(changes, 'policyVersion')) data.policyVersion = changes.policyVersion;
        if (Object.hasOwn(changes, 'actorUserId')) data.actorUserId = changes.actorUserId;

        await tx.campaignExecution.update({
          where: { organizationId_campaignId: { organizationId, campaignId } },
          data,
        });

        const afterRow = await tx.campaignExecution.findUniqueOrThrow({
          where: { organizationId_campaignId: { organizationId, campaignId } },
          select: {
            organizationId: true,
            id: true,
            campaignId: true,
            status: true,
            scheduledAt: true,
            dispatchEpoch: true,
            perAttemptMinor: true,
            policyVersion: true,
            actorUserId: true,
            createdAt: true,
            updatedAt: true,
          },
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