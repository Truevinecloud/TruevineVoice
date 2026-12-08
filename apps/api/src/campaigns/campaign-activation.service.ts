/**
 * Campaign activation for immediate or scheduled execution.
 *
 * Creates the execution record, enqueues the BullMQ job, and writes the
 * sensitive audit trail. The campaign must be a valid draft with audio,
 * eligible recipients, approved tariff, and sufficient wallet balance.
 */

import { randomUUID } from 'node:crypto';

import { ConflictException, Inject, Injectable } from '@nestjs/common';
import { Queue } from 'bullmq';
import type { PrismaClient } from '@truevine/database';

import { campaignNotFound, invalidCampaign } from '@truevine/auth';
import { authorizeTenantWrite } from '../auth/tenant-write.js';
import { AudioService } from '../audio/audio.service.js';
import { ContactsService } from '../contacts/contacts.service.js';

import { DATABASE_CLIENT, PRICING_RESOLVER } from '../tokens.js';
import type { PricingResolver } from '../pricing/pricing-resolver.service.js';
import { VoiceTariffService } from '../pricing/voice-tariff.service.js';

import {
  CAMPAIGN_ACTIVATION_STORE,
  CAMPAIGN_EXECUTION_QUEUE_CLIENT,
} from './tokens.js';
import type {
  CampaignActivationAttempt,
  CampaignActivationStore,
  NewCampaignActivationAttempt,
} from './campaign-activation.store.js';

const MAX_AUDIENCE_GROUPS = 20;
const MIN_SCHEDULE_LEAD_MS = 5 * 60 * 1000;
const MAX_SCHEDULE_HORIZON_MS = 365 * 24 * 60 * 60 * 1000;

export interface ActivationResult {
  readonly activation: CampaignActivationAttempt;
  readonly recipientCount: number;
}

@Injectable()
export class CampaignActivationService {
  constructor(
    @Inject(CAMPAIGN_ACTIVATION_STORE) private readonly activations: CampaignActivationStore,
    @Inject(CAMPAIGN_EXECUTION_QUEUE_CLIENT) private readonly queue: Queue,
    @Inject(ContactsService) private readonly contacts: ContactsService,
    @Inject(AudioService) private readonly audio: AudioService,
    @Inject(PRICING_RESOLVER) private readonly pricing: PricingResolver,
    @Inject(VoiceTariffService) private readonly tariffs: VoiceTariffService,
    @Inject(DATABASE_CLIENT) private readonly prisma: PrismaClient,
  ) {}

  /** Activates a draft campaign for immediate or future execution. */
  async activate(
    organizationId: string,
    actorUserId: string,
    campaignId: string,
    input: {
      readonly status: 'ACTIVE' | 'SCHEDULED';
      readonly scheduledAt?: Date | null;
    },
  ): Promise<ActivationResult> {
    const now = new Date();
    const status = input.status;

    await authorizeTenantWrite(this.prisma, organizationId, actorUserId, 'campaign:launch');

    // Fetch the campaign and validate it is a clean draft.
    const campaign = await this.findDraftCampaign(organizationId, campaignId);
    if (!campaign) throw campaignNotFound();
    if (campaign.status !== 'DRAFT' || campaign.emergencyStoppedAt) {
      throw new ConflictException({
        error: { code: 'campaign_not_draft', message: 'Only an unstopped draft can be activated.' },
      });
    }

    // Audio is required for activation.
    if (!campaign.audioAssetId) {
      throw new ConflictException({
        error: { code: 'audio_required', message: 'Select a message audio asset.' },
      });
    }
    const availableAssets = await this.audio.list(organizationId);
    const audioAvailable = availableAssets.some((asset) => asset.id === campaign.audioAssetId);
    if (!audioAvailable) {
      throw new ConflictException({
        error: { code: 'audio_unavailable', message: 'The selected audio asset is no longer available.' },
      });
    }

    // Audience groups must have eligible contacts.
    const groupIds = campaign.audienceGroupIds ?? [];
    if (groupIds.length === 0 || groupIds.length > MAX_AUDIENCE_GROUPS) {
      throw new ConflictException({
        error: { code: 'audience_required', message: `Select between 1 and ${MAX_AUDIENCE_GROUPS} contact groups.` },
      });
    }
    const recipients = await this.contacts.listEligibleForCampaign(organizationId, groupIds);
    if (recipients.length === 0) {
      throw new ConflictException({
        error: {
          code: 'no_eligible_contacts',
          message: 'The selected groups currently contain no consented, unsuppressed contacts.',
        },
      });
    }

    // Schedule validation.
    const scheduledAt = this.validateScheduledAt(input.scheduledAt, now, status === 'SCHEDULED');

    // Pricing and spending cap come from the server; client input is never trusted.
    const approvedTariff = await this.tariffs.findApprovedTariff(organizationId, now);
    if (!approvedTariff) {
      throw new ConflictException({
        error: {
          code: 'pricing_unavailable',
          message: 'Approved voice tariff, wallet balance, and spending cap are required for activation.',
        },
      });
    }
    const rated = await this.pricing.resolve(organizationId, recipients.length);
    if (!rated || rated.status !== 'estimated') {
      throw new ConflictException({
        error: {
          code: 'pricing_unavailable',
          message: 'Approved voice tariff, wallet balance, and spending cap are required for activation.',
        },
      });
    }
    // The immutable snapshot below is taken from `approvedTariff`, while the
    // reservation ceiling is rated separately. The pricing resolver versions
    // its rating with the tariff id it resolved, so a mismatch means the
    // approved tariff changed between the two reads; fail closed instead of
    // snapshotting one tariff against another tariff's ceiling.
    if (rated.version !== approvedTariff.id) {
      throw new ConflictException({
        error: {
          code: 'pricing_unavailable',
          message: 'Approved voice tariff, wallet balance, and spending cap are required for activation.',
        },
      });
    }
    if (rated.exceedsSpendingCap) {
      throw new ConflictException({
        error: {
          code: 'spending_cap_exceeded',
          message: 'Estimated campaign cost exceeds the organization spending cap.',
        },
      });
    }
    if (BigInt(rated.shortfallMinor) > 0n) {
      throw new ConflictException({
        error: {
          code: 'insufficient_funds',
          message: 'The organization wallet has insufficient funds for this campaign.',
        },
      });
    }
    const totalMinor = BigInt(rated.charges[0]?.amountMinor ?? 0n);
    const perAttemptMinor = recipients.length > 0 ? totalMinor / BigInt(recipients.length) : 0n;

    // Dispatch epoch for idempotent re-enqueue after pause/resume.
    const dispatchEpoch = campaign.dispatchEpoch ?? 0;

    // Idempotent mutation: a previous activation with this campaign returns the
    // stored execution instead of creating a second one.
    const existing = await this.activations.findActivation(organizationId, campaignId);
    if (existing) {
      if (existing.status === 'CANCELLED') {
        // Re-activate a cancelled campaign by creating a fresh execution.
      } else if (existing.status === 'PAUSED') {
        // Resume a paused campaign.
      } else {
        return { activation: existing, recipientCount: recipients.length };
      }
    }

    const executionId = randomUUID();
    const attempt: NewCampaignActivationAttempt = {
      organizationId,
      id: executionId,
      campaignId,
      status: scheduledAt ? 'ENQUEUED' : 'ENQUEUED',
      scheduledAt,
      dispatchEpoch,
      perAttemptMinor,
      policyVersion: rated.version,
      tariffId: approvedTariff.id,
      tariffCurrency: approvedTariff.currency,
      tariffRatePerSecondMinor: approvedTariff.ratePerSecondMinor,
      tariffFixedChargeMinor: approvedTariff.customerChargeMinor,
      billingIncrementSeconds: 1,
      roundingMode: 'CEIL',
      tariffProvider: approvedTariff.provider ?? 'africas-talking',
      actorUserId,
      recipients: recipients.map((recipient) => ({
        contactId: recipient.id,
        destination: recipient.phoneE164,
      })),
    };

    const activation = await this.activations.createActivation(attempt);

    // Enqueue the execution job for the worker.
    await this.queue.add(
      'execute-campaign',
      { organizationId, campaignId, dispatchEpoch },
      {
        jobId: executionId,
        ...(scheduledAt ? { delay: scheduledAt.getTime() - now.getTime() } : {}),
      },
    );

    return { activation, recipientCount: recipients.length };
  }

  private async findDraftCampaign(
    organizationId: string,
    campaignId: string,
  ): Promise<{
    id: string;
    status: string;
    audioAssetId: string | null;
    scheduledAt: Date | null;
    retryMaxAttempts: number;
    retryDelayMinutes: number;
    audienceGroupIds: readonly string[];
    emergencyStoppedAt: Date | null;
    dispatchEpoch: number;
    createdById: string;
  } | null> {
    const row = await this.prisma.campaign.findUnique({
      where: { organizationId_id: { organizationId, id: campaignId } },
      select: {
        id: true,
        status: true,
        audioAssetId: true,
        scheduledAt: true,
        retryMaxAttempts: true,
        retryDelayMinutes: true,
        emergencyStoppedAt: true,
        dispatchEpoch: true,
        createdById: true,
        audienceGroups: { select: { groupId: true } },
      },
    });
    if (!row) return null;
    return {
      id: row.id,
      status: row.status,
      audioAssetId: row.audioAssetId,
      scheduledAt: row.scheduledAt,
      retryMaxAttempts: row.retryMaxAttempts,
      retryDelayMinutes: row.retryDelayMinutes,
      audienceGroupIds: row.audienceGroups.map((g) => g.groupId),
      emergencyStoppedAt: row.emergencyStoppedAt,
      dispatchEpoch: row.dispatchEpoch ?? 0,
      createdById: row.createdById,
    };
  }

  private validateScheduledAt(
    value: Date | null | undefined,
    now: Date,
    required: boolean,
  ): Date | null {
    if (!required) return null;
    if (!value) {
      throw invalidCampaign('Schedule time is required for scheduled campaigns.');
    }
    const time = value.getTime();
    if (!Number.isFinite(time) || time < now.getTime() + MIN_SCHEDULE_LEAD_MS) {
      throw invalidCampaign('Schedule the campaign at least 5 minutes ahead.');
    }
    if (time > now.getTime() + MAX_SCHEDULE_HORIZON_MS) {
      throw invalidCampaign('Schedule the campaign within the next 365 days.');
    }
    return value;
  }
}