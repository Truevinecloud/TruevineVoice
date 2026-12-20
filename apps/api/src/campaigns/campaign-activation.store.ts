/**
 * Narrow persistence contract for campaign activations.
 *
 * Declared structurally rather than taking a Prisma client, the same reason
 * `campaign.store.ts` is: services must be unit-testable without a database, and a
 * consumer gets the queries it needs, not the whole ORM surface.
 *
 * Every method that touches tenant data takes an explicit `organizationId`.
 * There is no method here that can be called without one, so a service cannot
 * accidentally build an unscoped query (AGENTS.md 5).
 */

/** An activation attempt record as the application sees it. */
export interface CampaignActivationAttempt {
  readonly organizationId: string;
  readonly id: string;
  readonly campaignId: string;
  /**
   * The durable key supplied for the activation request. Historical executions
   * may have no key because the column was added after the original execution
   * path shipped; those rows are still replay-only.
   */
  readonly idempotencyKey?: string | null;
  readonly status: 'ENQUEUED' | 'PROCESSING' | 'COMPLETED' | 'CANCELLED' | 'PAUSED';
  readonly scheduledAt: Date | null;
  readonly dispatchEpoch: number;
  readonly perAttemptMinor: bigint;
  readonly policyVersion: string;
  readonly tariffId: string | null;
  readonly tariffCurrency: string | null;
  readonly tariffRatePerSecondMinor: bigint | null;
  readonly tariffFixedChargeMinor: bigint | null;
  readonly billingIncrementSeconds: number | null;
  readonly roundingMode: string | null;
  readonly tariffProvider: string | null;
  readonly actorUserId: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/** Recipient snapshot for activation-time materialization. */
export interface ActivationRecipientSnapshot {
  readonly contactId: string;
  readonly destination: string;
}

/** What to create an activation attempt row with. */
export interface NewCampaignActivationAttempt {
  readonly organizationId: string;
  readonly id: string;
  readonly campaignId: string;
  readonly idempotencyKey: string;
  readonly status: 'ENQUEUED' | 'PROCESSING' | 'COMPLETED' | 'CANCELLED' | 'PAUSED';
  readonly scheduledAt: Date | null;
  readonly dispatchEpoch: number;
  readonly perAttemptMinor: bigint;
  readonly policyVersion: string;
  readonly tariffId: string;
  readonly tariffCurrency: string;
  readonly tariffRatePerSecondMinor: bigint;
  readonly tariffFixedChargeMinor: bigint;
  readonly billingIncrementSeconds: number;
  readonly roundingMode: string;
  readonly tariffProvider: string;
  readonly actorUserId: string;
  readonly recipients: readonly ActivationRecipientSnapshot[];
}

/** Persistence for tenant-owned campaign activation rows. */
export interface CampaignActivationStore {
  createActivation(attempt: NewCampaignActivationAttempt): Promise<CampaignActivationAttempt>;
  findActivation(organizationId: string, campaignId: string): Promise<CampaignActivationAttempt | undefined>;
  findActivationByIdempotencyKey(
    organizationId: string,
    idempotencyKey: string,
  ): Promise<CampaignActivationAttempt | undefined>;
  updateActivation(
    organizationId: string,
    campaignId: string,
    changes: Partial<CampaignActivationAttempt>,
  ): Promise<CampaignActivationAttempt | undefined>;
}
