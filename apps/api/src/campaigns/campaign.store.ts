/**
 * Narrow persistence contract for campaigns.
 *
 * Declared structurally rather than taking a Prisma client, the same reason
 * `auth.store.ts` is: services must be unit-testable without a database, and a
 * consumer gets the queries it needs, not the whole ORM surface.
 *
 * Every method that touches tenant data takes an explicit `organizationId`.
 * There is no method here that can be called without one, so a service cannot
 * accidentally build an unscoped query (AGENTS.md 5).
 */

/**
 * Lifecycle states of a campaign.
 *
 * A string union rather than the generated enum so the contract stays
 * independent of the ORM; `prisma-campaign.store.ts` ties the two together.
 */
export type CampaignStatus = 'DRAFT' | 'ACTIVE' | 'COMPLETED';

/** Every value {@link CampaignStatus} admits. */
export const CAMPAIGN_STATUSES: readonly CampaignStatus[] = ['DRAFT', 'ACTIVE', 'COMPLETED'];

/** A campaign row as the application sees it. */
export interface CampaignRecord {
  readonly organizationId: string;
  readonly id: string;
  readonly name: string;
  readonly status: CampaignStatus;
  readonly dispatchState?: 'IDLE' | 'RUNNING' | 'PAUSED' | 'CANCELLED';
  readonly pausedAt?: Date | null;
  readonly cancelledAt?: Date | null;
  readonly audioAssetId?: string | null;
  readonly scheduledAt?: Date | null;
  readonly retryMaxAttempts?: number;
  readonly retryDelayMinutes?: number;
  readonly audienceGroupIds?: readonly string[];
  readonly emergencyStoppedAt?: Date | null;
  readonly createdById: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/** What to create a campaign row with. */
export interface NewCampaign {
  readonly organizationId: string;
  readonly id: string;
  readonly name: string;
  readonly status: CampaignStatus;
  readonly createdById: string;
  readonly audioAssetId?: string | null;
  readonly scheduledAt?: Date | null;
  readonly retryMaxAttempts?: number;
  readonly retryDelayMinutes?: number;
  readonly audienceGroupIds?: readonly string[];
}

/** Draft configuration fields. Campaign state changes are not campaign preparation. */
export interface CampaignChanges {
  readonly name?: string;
  readonly audioAssetId?: string | null;
  readonly scheduledAt?: Date | null;
  readonly retryMaxAttempts?: number;
  readonly retryDelayMinutes?: number;
  readonly audienceGroupIds?: readonly string[];
}

export class CampaignNotEditableError extends Error {
  constructor() {
    super('Only draft campaigns can be edited.');
    this.name = 'CampaignNotEditableError';
  }
}

export interface CampaignLifecycleChange {
  readonly status: CampaignStatus;
  readonly emergencyStoppedAt?: Date | null;
  readonly action?: 'pause' | 'resume' | 'cancel' | 'emergency_stop';
  readonly auditAction?: string;
  readonly reasonCode?: string;
}

/** Persistence for tenant-owned campaign rows. */
export interface CampaignStore {
  createCampaign(campaign: NewCampaign): Promise<CampaignRecord>;
  listCampaigns(organizationId: string): Promise<readonly CampaignRecord[]>;
  findCampaign(organizationId: string, campaignId: string): Promise<CampaignRecord | undefined>;
  updateCampaign(
    organizationId: string,
    campaignId: string,
    changes: CampaignChanges,
    actorUserId: string,
  ): Promise<CampaignRecord | undefined>;
  setCampaignLifecycle(
    organizationId: string,
    campaignId: string,
    change: CampaignLifecycleChange,
    actorUserId: string,
  ): Promise<CampaignRecord | undefined>;
  deleteCampaign(organizationId: string, campaignId: string, actorUserId: string): Promise<boolean>;
}
