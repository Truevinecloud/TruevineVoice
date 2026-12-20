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

import { CAMPAIGN_ACTIVATION_STORE, CAMPAIGN_EXECUTION_QUEUE_CLIENT } from './tokens.js';
import type {
  CampaignActivationAttempt,
  CampaignActivationStore,
  NewCampaignActivationAttempt,
} from './campaign-activation.store.js';

const MAX_AUDIENCE_GROUPS = 20;
const MIN_SCHEDULE_LEAD_MS = 5 * 60 * 1000;
const MAX_SCHEDULE_HORIZON_MS = 365 * 24 * 60 * 60 * 1000;
const MAX_IDEMPOTENCY_KEY_LENGTH = 200;

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { readonly code?: unknown }).code === 'P2002'
  );
}

export interface ActivationResult {
  readonly activation: CampaignActivationAttempt;
  readonly recipientCount: number;
  readonly replayed: boolean;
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
      readonly idempotencyKey: string;
    },
  ): Promise<ActivationResult> {
    const now = new Date();
    const status = input.status;
    const idempotencyKey = this.validateIdempotencyKey(input.idempotencyKey);
    if (status !== 'ACTIVE' && status !== 'SCHEDULED') {
      throw invalidCampaign('Activation status must be ACTIVE or SCHEDULED.');
    }

    await authorizeTenantWrite(this.prisma, organizationId, actorUserId, 'campaign:launch');

    // Resolve the durable request key before doing paid-operation work. A key
    // cannot be reused for another campaign in the same organization.
    const keyedActivation = await this.activations.findActivationByIdempotencyKey(
      organizationId,
      idempotencyKey,
    );
    if (keyedActivation && keyedActivation.campaignId !== campaignId) {
      throw new ConflictException({
        error: {
          code: 'idempotency_key_conflict',
          message: 'Use a different idempotency key for this campaign.',
        },
      });
    }

    // Fetch the campaign. An existing execution is checked before lifecycle
    // validation so a replay after activation is still safe and observable.
    const campaign = await this.findDraftCampaign(organizationId, campaignId);
    if (!campaign) throw campaignNotFound();

    // The campaign is the business execution identity in this MVP. A durable
    // key is still required so a retry can prove it is the original request;
    // a different key is refused rather than silently becoming a second paid
    // operation.
    const existing =
      keyedActivation ?? (await this.activations.findActivation(organizationId, campaignId));
    if (existing) {
      if (existing.idempotencyKey && existing.idempotencyKey !== idempotencyKey) {
        throw new ConflictException({
          error: {
            code: 'idempotency_key_conflict',
            message: 'Retry this campaign with the same idempotency key.',
          },
        });
      }
      if (existing.status === 'CANCELLED' || existing.status === 'PAUSED') {
        throw new ConflictException({
          error: {
            code: 'campaign_execution_closed',
            message: 'This campaign already has a closed execution and cannot be started again.',
          },
        });
      }
      // An in-flight or completed execution already owns its side effect. Only
      // an enqueued execution needs a recovery enqueue on a safe retry; sending
      // another job for PROCESSING/COMPLETED would create duplicate work.
      if (existing.status === 'ENQUEUED') {
        await this.enqueue(existing, organizationId, campaignId, now);
      }
      const recipients = await this.contacts.listEligibleForCampaign(
        organizationId,
        campaign.audienceGroupIds ?? [],
      );
      return { activation: existing, recipientCount: recipients.length, replayed: true };
    }

    if (campaign.status !== 'DRAFT' || campaign.emergencyStoppedAt) {
      throw new ConflictException({
        error: {
          code: 'campaign_not_draft',
          message: 'This campaign cannot be launched in its current state.',
        },
      });
    }

    // Audio is required for activation.
    if (!campaign.audioAssetId) {
      throw new ConflictException({
        error: { code: 'audio_required', message: 'Choose a voice message.' },
      });
    }
    const availableAssets = await this.audio.list(organizationId);
    const audioAvailable = availableAssets.some((asset) => asset.id === campaign.audioAssetId);
    if (!audioAvailable) {
      throw new ConflictException({
        error: {
          code: 'audio_unavailable',
          message: 'The selected voice message is no longer available.',
        },
      });
    }

    // Audience groups must have eligible contacts.
    const groupIds = campaign.audienceGroupIds ?? [];
    if (groupIds.length === 0 || groupIds.length > MAX_AUDIENCE_GROUPS) {
      throw new ConflictException({
        error: {
          code: 'audience_required',
          message: `Choose between 1 and ${MAX_AUDIENCE_GROUPS} contact groups for your recipients.`,
        },
      });
    }
    const recipients = await this.contacts.listEligibleForCampaign(organizationId, groupIds);
    if (recipients.length === 0) {
      throw new ConflictException({
        error: {
          code: 'no_eligible_contacts',
          message:
            'No eligible recipients were found. Check consent and suppression for the selected groups.',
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
          message:
            'A cost estimate, available balance, and spending limit are required before launch.',
        },
      });
    }
    const rated = await this.pricing.resolve(organizationId, recipients.length);
    if (!rated || rated.status !== 'estimated') {
      throw new ConflictException({
        error: {
          code: 'pricing_unavailable',
          message:
            'A cost estimate, available balance, and spending limit are required before launch.',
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
          message:
            'A cost estimate, available balance, and spending limit are required before launch.',
        },
      });
    }
    if (rated.exceedsSpendingCap) {
      throw new ConflictException({
        error: {
          code: 'spending_cap_exceeded',
          message: 'The estimated campaign cost is over the organization spending limit.',
        },
      });
    }
    if (BigInt(rated.shortfallMinor) > 0n) {
      throw new ConflictException({
        error: {
          code: 'insufficient_funds',
          message: 'There is not enough balance to launch this campaign.',
        },
      });
    }
    const totalMinor = BigInt(rated.charges[0]?.amountMinor ?? 0n);
    const perAttemptMinor = recipients.length > 0 ? totalMinor / BigInt(recipients.length) : 0n;

    // Dispatch epoch for idempotent re-enqueue after pause/resume.
    const dispatchEpoch = campaign.dispatchEpoch ?? 0;

    const executionId = randomUUID();
    const attempt: NewCampaignActivationAttempt = {
      organizationId,
      id: executionId,
      campaignId,
      idempotencyKey,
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

    let activation: CampaignActivationAttempt;
    try {
      activation = await this.activations.createActivation(attempt);
    } catch (error) {
      // The durable campaign and key uniqueness constraints serialize
      // concurrent activations. If another request won the race with this
      // exact key, return its execution and repeat only the idempotent enqueue.
      // A key collision on another campaign remains a conflict.
      if (!isUniqueConstraintError(error)) throw error;
      const racedByKey = await this.activations.findActivationByIdempotencyKey(
        organizationId,
        idempotencyKey,
      );
      if (racedByKey && racedByKey.campaignId === campaignId) {
        await this.enqueue(racedByKey, organizationId, campaignId, now);
        return {
          activation: racedByKey,
          recipientCount: recipients.length,
          replayed: true,
        };
      }
      const racedByCampaign = await this.activations.findActivation(organizationId, campaignId);
      if (racedByCampaign) {
        throw new ConflictException({
          error: {
            code: 'campaign_already_activated',
            message: 'This campaign has already been started. Retry with its original request.',
          },
        });
      }
      throw new ConflictException({
        error: {
          code: 'idempotency_key_conflict',
          message: 'Use a different idempotency key for this campaign.',
        },
      });
    }

    // Enqueue the execution job for the worker.
    await this.queue.add(
      'execute-campaign',
      { organizationId, campaignId, dispatchEpoch },
      {
        jobId: executionId,
        ...(scheduledAt ? { delay: scheduledAt.getTime() - now.getTime() } : {}),
      },
    );

    return { activation, recipientCount: recipients.length, replayed: false };
  }

  private async enqueue(
    activation: CampaignActivationAttempt,
    organizationId: string,
    campaignId: string,
    now: Date,
  ): Promise<void> {
    const delay =
      activation.scheduledAt && activation.scheduledAt.getTime() > now.getTime()
        ? activation.scheduledAt.getTime() - now.getTime()
        : undefined;
    await this.queue.add(
      'execute-campaign',
      { organizationId, campaignId, dispatchEpoch: activation.dispatchEpoch },
      {
        jobId: activation.id,
        ...(delay === undefined ? {} : { delay }),
      },
    );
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

  private validateIdempotencyKey(value: unknown): string {
    if (
      typeof value !== 'string' ||
      value.trim().length === 0 ||
      value.trim().length > MAX_IDEMPOTENCY_KEY_LENGTH
    ) {
      throw new ConflictException({
        error: {
          code: 'idempotency_key_invalid',
          message: 'The idempotency key must be 1 to 200 characters.',
        },
      });
    }
    return value.trim();
  }
}
