/**
 * Campaign activation orchestration.
 *
 * Activation is a single tenant-scoped transaction: replay check, preflight,
 * approved-pricing and spending-cap validation, execution creation, recipient
 * snapshots, queue publication and the pre-paid reservation commit together.
 * Production execution remains fail-closed: without an approved tariff pricing
 * resolves to `unavailable` and activation is refused before any reservation or
 * job is published.
 */

import { ConflictException, Inject, Injectable } from '@nestjs/common';
import type { Queue } from 'bullmq';
import type { PrismaClient } from '@truevine/database';
import { randomUUID } from 'node:crypto';

import { CAMPAIGN_EXECUTION_QUEUE } from '@truevine/queue';
import { campaignNotFound, invalidCampaign } from '@truevine/auth';
import { AudioService } from '../audio/audio.service.js';
import { ContactsService } from '../contacts/contacts.service.js';
import { DATABASE_CLIENT, PRICING_RESOLVER } from '../tokens.js';
import type { PricingResolver } from '../pricing/pricing-resolver.service.js';

import {
  CAMPAIGN_ACTIVATION_STORE,
  CAMPAIGN_EXECUTION_QUEUE_CLIENT,
} from './tokens.js';
import type {
  CampaignActivationAttempt,
  CampaignActivationStore,
  CampaignExecutionRecord,
  CampaignRecipientSnapshot,
} from './campaign-activation.store.js';

const MIN_SCHEDULE_LEAD_MS = 5 * 60 * 1000;
const MAX_SCHEDULE_HORIZON_MS = 365 * 24 * 60 * 60 * 1000;

export interface CampaignActivationInput {
  readonly idempotencyKey: string;
  readonly scheduledAt?: string | null;
}

export interface CampaignActivationView {
  readonly executionId: string;
  readonly campaignId: string;
  readonly status: 'ACTIVE' | 'SCHEDULED';
  readonly scheduledAt: string | null;
  readonly recipientCount: number;
  readonly reservedMinor: string;
  readonly currency: string;
  readonly replayed: boolean;
}

@Injectable()
export class CampaignActivationService {
  constructor(
    @Inject(CAMPAIGN_ACTIVATION_STORE) private readonly activation: CampaignActivationStore,
    @Inject(DATABASE_CLIENT) private readonly prisma: PrismaClient,
    @Inject(CAMPAIGN_EXECUTION_QUEUE_CLIENT) private readonly queue: Queue,
    @Inject(ContactsService) private readonly contacts: ContactsService,
    @Inject(AudioService) private readonly audio: AudioService,
    @Inject(PRICING_RESOLVER) private readonly pricing: PricingResolver,
  ) {}

  /** Activates a draft campaign for immediate or future execution. */
  async activate(
    organizationId: string,
    actorUserId: string,
    campaignId: string,
    input: CampaignActivationInput,
  ): Promise<CampaignActivationView> {
    return this.executeActivation(organizationId, actorUserId, campaignId, input, 'ACTIVE');
  }

  /** Commits a draft campaign to a future scheduled execution. */
  async schedule(
    organizationId: string,
    actorUserId: string,
    campaignId: string,
    input: CampaignActivationInput,
  ): Promise<CampaignActivationView> {
    return this.executeActivation(organizationId, actorUserId, campaignId, input, 'SCHEDULED');
  }

  private async executeActivation(
    organizationId: string,
    actorUserId: string,
    campaignId: string,
    input: CampaignActivationInput,
    status: 'ACTIVE' | 'SCHEDULED',
  ): Promise<CampaignActivationView> {
    const now = new Date();

    // Lock the campaign and read the full preparation record under the tenant
    // advisory key so a concurrent stop or mutation serializes here.
    const campaign = await this.prisma.$transaction(async (tx) =>
      this.activation.findCampaignForActivation(tx, organizationId, campaignId),
    );
    if (!campaign) throw campaignNotFound();
    if (campaign.status !== 'DRAFT') {
      throw new ConflictException({
        error: { code: 'campaign_not_draft', message: 'Only a draft campaign can be activated.' },
      });
    }
    if (campaign.emergencyStoppedAt) {
      throw new ConflictException({
        error: {
          code: 'campaign_emergency_stopped',
          message: 'The campaign is emergency-stopped and cannot be activated.',
        },
      });
    }

    // Recheck consent and suppression immediately before snapshotting.
    const recipients = await this.contacts.recipientsForExecution(
      organizationId,
      campaign.audienceGroupIds,
    );
    if (recipients.length === 0) {
      throw new ConflictException({
        error: {
          code: 'no_eligible_contacts',
          message: 'The selected groups currently contain no consented, unsuppressed contacts.',
        },
      });
    }

    const audioAvailable =
      campaign.audioAssetId !== null &&
      (await this.audio.list(organizationId)).some((asset) => asset.id === campaign.audioAssetId);
    if (!campaign.audioAssetId) {
      throw new ConflictException({
        error: { code: 'audio_required', message: 'Select a message audio asset.' },
      });
    }
    if (!audioAvailable) {
      throw new ConflictException({
        error: {
          code: 'audio_unavailable',
          message: 'The selected audio asset is no longer available. Choose another one.',
        },
      });
    }

    const scheduledAt = this.validateScheduledAt(input.scheduledAt, now, status === 'SCHEDULED');

    // Pricing and spending cap come from the server; client input is never trusted.
    const rated = await this.pricing.resolve(organizationId, recipients.length);
    if (!rated || rated.status !== 'estimated') {
      throw new ConflictException({
        error: {
          code: 'pricing_unavailable',
          message: 'No approved tariff is available for this organization. Activation is blocked.',
        },
      });
    }
    if (rated.exceedsSpendingCap) {
      throw new ConflictException({
        error: {
          code: 'spending_cap_exceeded',
          message: 'The estimated campaign cost exceeds the organization spending cap.',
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

    // Idempotent mutation: a previous activation with this campaign returns the
    // stored execution instead of creating a second one.
    const { view, replayed } = await this.prisma.$transaction<{
      view: CampaignActivationView;
      replayed: boolean;
    }>(async (tx) => {
      const existing = await this.activation.findExecution(tx, organizationId, campaignId);
      if (existing) {
        return { view: this.toView(existing, recipients.length, totalMinor, true), replayed: true };
      }

      const executionId = randomUUID();
      const execution = await this.activation.createExecution(tx, {
        organizationId,
        campaignId,
        id: executionId,
        scheduledAt,
        status,
        actorUserId,
      });

      const snapshots: CampaignRecipientSnapshot[] = recipients.map((recipient) => ({
        contactId: recipient.id,
        destination: recipient.phoneE164,
      }));
      await this.activation.createRecipients(tx, {
        organizationId,
        campaignId,
        recipients: snapshots,
        actorUserId,
      });

      const perAttemptMinor = this.divideReservation(totalMinor, recipients.length);
      const attempts: CampaignActivationAttempt[] = recipients.map((recipient) => ({
        id: randomUUID(),
        recipientId: recipient.id,
        destination: recipient.phoneE164,
      }));
      await this.activation.createAttemptsAndReservations(tx, {
        organizationId,
        campaignId,
        executionId,
        attempts,
        perAttemptMinor,
        policyVersion: rated.version,
        actorUserId,
      });

      return { view: this.toView(execution, recipients.length, totalMinor, false), replayed: false };
    });

    // Durable publication after commit. Publish exactly once per activation; a
    // replayed activation does not republish. The job id is the idempotency key
    // so BullMQ also deduplicates re-publication of the same activation.
    if (!replayed) {
      await this.queue.add(
        CAMPAIGN_EXECUTION_QUEUE,
        { organizationId, campaignId, dispatchEpoch: 0 },
        { jobId: input.idempotencyKey, ...(scheduledAt ? { delay: scheduledAt.getTime() - now.getTime() } : {}) },
      );
    }
    return view;
  }

  private validateScheduledAt(
    value: string | null | undefined,
    now: Date,
    required: boolean,
  ): Date | null {
    if (value === undefined || value === null) {
      if (required) {
        throw new ConflictException({
          error: { code: 'schedule_required', message: 'Choose a future schedule time.' },
        });
      }
      return null;
    }
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) {
      throw invalidCampaign('Schedule time must be an ISO-8601 timestamp with a timezone.');
    }
    const date = new Date(value);
    if (!Number.isFinite(date.getTime()) || date.getTime() < now.getTime() + MIN_SCHEDULE_LEAD_MS) {
      throw new ConflictException({
        error: {
          code: 'schedule_too_soon',
          message: 'Schedule the campaign at least 5 minutes ahead.',
        },
      });
    }
    if (date.getTime() > now.getTime() + MAX_SCHEDULE_HORIZON_MS) {
      throw new ConflictException({
        error: { code: 'schedule_too_far', message: 'Schedule the campaign within the next 365 days.' },
      });
    }
    return date;
  }

  private divideReservation(totalMinor: bigint, count: number): bigint {
    if (count <= 0) return 0n;
    return totalMinor / BigInt(count);
  }

  private toView(
    execution: CampaignExecutionRecord,
    recipientCount: number,
    reservedMinor: bigint,
    replayed: boolean,
  ): CampaignActivationView {
    return {
      executionId: execution.id,
      campaignId: execution.campaignId,
      status: execution.status as 'ACTIVE' | 'SCHEDULED',
      scheduledAt: execution.scheduledAt?.toISOString() ?? null,
      recipientCount,
      reservedMinor: reservedMinor.toString(),
      currency: 'UGX',
      replayed,
    };
  }
}
