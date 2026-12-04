/**
 * Persistence for campaign activation: executions, recipient snapshots,
 * dispatch attempts and pre-paid reservations, all inside one transaction.
 *
 * Every method takes an explicit transaction client and an organization id, so
 * no call can escape its tenant scope (AGENTS.md 5). Audit writes are appended
 * in the same transaction so activation evidence is atomic with the rows it
 * describes.
 */

import { randomUUID } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@truevine/database';

import { authorizeTenantWrite, type TenantWriteSql } from '../auth/tenant-write.js';
import { writeMutationAudit } from '../auth/sensitive-audit.js';
import { DATABASE_CLIENT } from '../tokens.js';

type ActivationClient = Pick<
  PrismaClient,
  | 'campaign'
  | 'campaignExecution'
  | 'campaignRecipient'
  | 'callAttempt'
  | 'campaignDispatchReservation'
  | 'securityAuditEvent'
> &
  TenantWriteSql;
type ActivationDatabase = ActivationClient & {
  $transaction<T>(work: (tx: ActivationClient) => Promise<T>): Promise<T>;
};

export interface CampaignExecutionRecord {
  readonly organizationId: string;
  readonly id: string;
  readonly campaignId: string;
  readonly status: string;
  readonly scheduledAt: Date | null;
  readonly createdAt: Date;
}

export interface CampaignRecipientSnapshot {
  readonly contactId: string;
  readonly destination: string;
}

export interface CampaignActivationAttempt {
  readonly recipientId: string;
  readonly destination: string;
  readonly id: string;
}

export interface CreateExecutionInput {
  readonly organizationId: string;
  readonly campaignId: string;
  readonly id: string;
  readonly scheduledAt: Date | null;
  readonly status: 'ACTIVE' | 'SCHEDULED';
  readonly actorUserId: string;
}

export interface CreateRecipientsInput {
  readonly organizationId: string;
  readonly campaignId: string;
  readonly recipients: readonly CampaignRecipientSnapshot[];
  readonly actorUserId: string;
}

export interface CreateAttemptsAndReservationsInput {
  readonly organizationId: string;
  readonly campaignId: string;
  readonly executionId: string;
  readonly attempts: readonly CampaignActivationAttempt[];
  readonly perAttemptMinor: bigint;
  readonly policyVersion: string;
  readonly actorUserId: string;
}

export interface CampaignActivationStore {
  findCampaignForActivation(
    tx: ActivationClient,
    organizationId: string,
    campaignId: string,
  ): Promise<{
    readonly id: string;
    readonly status: string;
    readonly emergencyStoppedAt: Date | null;
    readonly audioAssetId: string | null;
    readonly scheduledAt: Date | null;
    readonly retryMaxAttempts: number | null;
    readonly retryDelayMinutes: number | null;
    readonly audienceGroupIds: readonly string[];
  } | undefined>;

  findExecution(
    tx: ActivationClient,
    organizationId: string,
    campaignId: string,
  ): Promise<CampaignExecutionRecord | undefined>;

  createExecution(tx: ActivationClient, input: CreateExecutionInput): Promise<CampaignExecutionRecord>;

  createRecipients(tx: ActivationClient, input: CreateRecipientsInput): Promise<void>;

  createAttemptsAndReservations(tx: ActivationClient, input: CreateAttemptsAndReservationsInput): Promise<void>;
}

@Injectable()
export class PrismaCampaignActivationStore implements CampaignActivationStore {
  constructor(@Inject(DATABASE_CLIENT) private readonly prisma: ActivationDatabase) {}

  async findCampaignForActivation(
    tx: ActivationClient,
    organizationId: string,
    campaignId: string,
  ) {
    const row = await tx.campaign.findUnique({
      where: { organizationId_id: { organizationId, id: campaignId } },
      select: {
        id: true,
        status: true,
        emergencyStoppedAt: true,
        audioAssetId: true,
        scheduledAt: true,
        retryMaxAttempts: true,
        retryDelayMinutes: true,
        audienceGroups: { select: { groupId: true } },
      },
    });
    if (!row) return undefined;
    return {
      id: row.id,
      status: row.status,
      emergencyStoppedAt: row.emergencyStoppedAt,
      audioAssetId: row.audioAssetId,
      scheduledAt: row.scheduledAt,
      retryMaxAttempts: row.retryMaxAttempts,
      retryDelayMinutes: row.retryDelayMinutes,
      audienceGroupIds: row.audienceGroups.map(({ groupId }) => groupId),
    };
  }

  async findExecution(
    tx: ActivationClient,
    organizationId: string,
    campaignId: string,
  ): Promise<CampaignExecutionRecord | undefined> {
    const row = await tx.campaignExecution.findUnique({
      where: { organizationId_campaignId: { organizationId, campaignId } },
      select: { organizationId: true, id: true, campaignId: true, status: true, scheduledAt: true, createdAt: true },
    });
    if (!row) return undefined;
    return {
      organizationId: row.organizationId,
      id: row.id,
      campaignId: row.campaignId,
      status: row.status,
      scheduledAt: row.scheduledAt ?? null,
      createdAt: row.createdAt,
    };
  }

  async createExecution(tx: ActivationClient, input: CreateExecutionInput): Promise<CampaignExecutionRecord> {
    const { organizationId, campaignId, id, scheduledAt, status, actorUserId } = input;
    await authorizeTenantWrite(tx, organizationId, actorUserId, 'campaign:launch');
    await tx.campaignExecution.create({
      data: {
        organizationId,
        id,
        campaignId,
        status,
        scheduledAt: scheduledAt ?? null,
      },
    });
    await writeMutationAudit(tx, {
      organizationId,
      actorUserId,
      action: 'campaign.activated',
      targetType: 'campaign_execution',
      targetId: id,
      before: null,
      change: { campaignId, scheduledAt: scheduledAt?.toISOString() ?? null, status },
      after: { campaignId, scheduledAt: scheduledAt?.toISOString() ?? null, status },
      reasonCode: 'campaign_activation',
      legacy: { organizationId, campaignId },
    });
    const row = await tx.campaignExecution.findUniqueOrThrow({
      where: { organizationId_campaignId: { organizationId, campaignId } },
      select: { organizationId: true, id: true, campaignId: true, status: true, scheduledAt: true, createdAt: true },
    });
    return {
      organizationId: row.organizationId,
      id: row.id,
      campaignId: row.campaignId,
      status: row.status,
      scheduledAt: row.scheduledAt ?? null,
      createdAt: row.createdAt,
    };
  }

  async createRecipients(tx: ActivationClient, input: CreateRecipientsInput): Promise<void> {
    const { organizationId, campaignId, recipients, actorUserId } = input;
    await authorizeTenantWrite(tx, organizationId, actorUserId, 'campaign:launch');
    if (recipients.length === 0) return;
    await tx.campaignRecipient.createMany({
      data: recipients.map((recipient) => ({
        organizationId,
        campaignId,
        contactId: recipient.contactId,
        destination: recipient.destination,
      })),
    });
    await writeMutationAudit(tx, {
      organizationId,
      actorUserId,
      action: 'campaign.recipients_snapshotted',
      targetType: 'campaign_execution',
      targetId: campaignId,
      before: null,
      change: { recipientCount: recipients.length },
      after: { recipientCount: recipients.length },
      reasonCode: 'campaign_recipient_snapshot',
      legacy: { organizationId, campaignId },
    });
  }

  async createAttemptsAndReservations(tx: ActivationClient, input: CreateAttemptsAndReservationsInput): Promise<void> {
    const { organizationId, campaignId, executionId, attempts, perAttemptMinor, policyVersion, actorUserId } = input;
    await authorizeTenantWrite(tx, organizationId, actorUserId, 'campaign:launch');
    if (attempts.length === 0) return;
    await tx.callAttempt.createMany({
      data: attempts.map((attempt) => ({
        organizationId,
        campaignId,
        executionId,
        recipientId: attempt.recipientId,
        destination: attempt.destination,
        attemptNumber: 1,
        state: 'QUEUED',
      })),
    });
    for (const attempt of attempts) {
      await tx.campaignDispatchReservation.create({
        data: {
          organizationId,
          id: randomUUID(),
          attemptId: attempt.id,
          amountMinor: perAttemptMinor,
          currency: 'UGX',
          state: 'HELD',
          policyVersion,
        },
      });
    }
    await writeMutationAudit(tx, {
      organizationId,
      actorUserId,
      action: 'campaign.reservations_held',
      targetType: 'campaign_execution',
      targetId: executionId,
      before: null,
      change: { attemptCount: attempts.length, amountMinor: perAttemptMinor.toString(), currency: 'UGX' },
      after: { attemptCount: attempts.length, amountMinor: perAttemptMinor.toString(), currency: 'UGX', state: 'HELD' },
      reasonCode: 'campaign_reservation_held',
      legacy: { organizationId, campaignId },
    });
  }
}
