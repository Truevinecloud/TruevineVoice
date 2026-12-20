/**
 * Unit tests for campaign activation.
 *
 * Backed by in-memory fakes, not PostgreSQL, as AGENTS.md 13 requires. Every
 * store call is scoped to the organization id and recorded, so tenant isolation
 * is an assertion rather than a comment.
 */

import { isKnownAuditAction } from '@truevine/auth';
import { describe, expect, it, vi } from 'vitest';

import { CampaignActivationService } from './campaign-activation.service.js';
import type { CampaignActivationStore } from './campaign-activation.store.js';
import type { CampaignActivationAttempt } from './campaign-activation.store.js';
import type { CampaignPricing } from '@truevine/pricing';
import type { PricingResolver } from '../pricing/pricing-resolver.service.js';
import type { PrismaClient } from '@truevine/database';

const ORG = 'org-123';
const ACTOR = 'actor-1';
const CAMPAIGN = 'campaign-1';

async function expectError<T extends Error>(promise: Promise<unknown>): Promise<T> {
  let err: unknown;
  try {
    await promise;
    throw new Error('expected an error to be thrown');
  } catch (e) {
    err = e;
  }
  return err as T;
}

function detail(err: unknown): string {
  const response = (err as { getResponse?: () => unknown })?.getResponse?.();
  const error = response && typeof response === 'object' && 'error' in response ? (response as { error: unknown }).error : null;
  return error && typeof error === 'object' && 'message' in error ? String((error as { message: unknown }).message) : String(err);
}

const FULL_PRICING: CampaignPricing = {
  status: 'estimated',
  version: 'tariff-1',
  expiresAt: new Date('2027-01-01T00:00:00Z').toISOString(),
  currency: 'UGX',
  charges: [{ label: 'voice', amountMinor: '1000' }],
  totalMinor: '1000',
  shortfallMinor: '0',
  spendingCapMinor: '50000',
  exceedsSpendingCap: false,
};

const FULL_ACTIVATION: CampaignActivationAttempt = {
  organizationId: ORG,
  id: 'campaign-1-exec',
  campaignId: CAMPAIGN,
  idempotencyKey: 'replay-1',
  status: 'ENQUEUED',
  scheduledAt: null,
  dispatchEpoch: 0,
  perAttemptMinor: 1000n,
  policyVersion: 'tariff-1',
  tariffId: 'tariff-1',
  tariffCurrency: 'UGX',
  tariffRatePerSecondMinor: 2n,
  tariffFixedChargeMinor: 50n,
  billingIncrementSeconds: 1,
  roundingMode: 'CEIL',
  tariffProvider: 'africas-talking',
  actorUserId: ACTOR,
  createdAt: new Date('2026-12-01T00:00:00Z'),
  updatedAt: new Date('2026-12-01T00:00:00Z'),
};

function baseCampaign() {
  return {
    id: CAMPAIGN,
    status: 'DRAFT' as const,
    emergencyStoppedAt: null,
    audioAssetId: 'audio-1',
    scheduledAt: null,
    retryMaxAttempts: 1,
    retryDelayMinutes: 60,
    audienceGroupIds: ['group-1'],
    dispatchEpoch: 0,
    createdById: ACTOR,
    audienceGroups: [{ groupId: 'group-1' }],
  };
}

function storeFactory(
  failCreateWith?: CampaignActivationAttempt,
): CampaignActivationStore & { calls: string[]; activation: CampaignActivationAttempt | undefined } {
  const calls: string[] = [];
  const state = { activation: undefined as CampaignActivationAttempt | undefined };
  return {
    calls,
    get activation() { return state.activation; },
    set activation(v) { state.activation = v; },
    findActivation: vi.fn(async (organizationId: string, campaignId: string) => {
      calls.push(`findActivation:${organizationId}:${campaignId}`);
      return state.activation;
    }),
    findActivationByIdempotencyKey: vi.fn(async (organizationId: string, idempotencyKey: string) => {
      calls.push(`findActivationByIdempotencyKey:${organizationId}:${idempotencyKey}`);
      return state.activation?.idempotencyKey === idempotencyKey ? state.activation : undefined;
    }),
    createActivation: vi.fn(async (attempt) => {
      if (failCreateWith) {
        state.activation = failCreateWith;
        throw { code: 'P2002' };
      }
      calls.push(`createActivation:${attempt.organizationId}`);
      state.activation = attempt;
      return attempt;
    }),
    updateActivation: vi.fn(async (organizationId: string, campaignId: string, changes: Partial<CampaignActivationAttempt>) => {
      calls.push(`updateActivation:${organizationId}:${campaignId}`);
      if (!state.activation) return undefined;
      state.activation = { ...state.activation, ...changes, updatedAt: new Date() };
      return state.activation;
    }),
  } as CampaignActivationStore & { calls: string[]; activation: CampaignActivationAttempt | undefined };
}

function serviceFactory(overrides: {
  store?: ReturnType<typeof storeFactory>;
  pricing?: PricingResolver;
  recipients?: readonly { readonly id: string; readonly phoneE164: string }[];
  audio?: readonly { readonly id: string }[];
  queueAdd?: ReturnType<typeof vi.fn>;
  prisma?: Partial<PrismaClient>;
  failCreateWith?: CampaignActivationAttempt;
} = {}) {
  const store = overrides.store ?? storeFactory(overrides.failCreateWith);
  const recipients = overrides.recipients ?? [{ id: 'contact-1', phoneE164: '+256700000001' }];
  const audio = overrides.audio ?? [{ id: 'audio-1' }];
  const queueAdd = overrides.queueAdd ?? vi.fn().mockResolvedValue(undefined);
  const pricing = overrides.pricing ?? { resolve: async () => FULL_PRICING };
  const tariffs = {
    findApprovedTariff: vi.fn().mockResolvedValue({
      id: 'tariff-1',
      name: 'Default',
      currency: 'UGX',
      ratePerSecondMinor: 2n,
      customerChargeMinor: 50n,
      effectiveFrom: new Date('2026-01-01T00:00:00Z'),
      effectiveUntil: null,
      provider: 'africas-talking',
    }),
  };

  const baseCampaignMock = {
    findUnique: vi.fn().mockResolvedValue(baseCampaign()),
    findUniqueOrThrow: vi.fn().mockResolvedValue(baseCampaign()),
    findFirst: vi.fn().mockResolvedValue(baseCampaign()),
    findFirstOrThrow: vi.fn().mockResolvedValue(baseCampaign()),
    findMany: vi.fn().mockResolvedValue([baseCampaign()]),
    create: vi.fn().mockResolvedValue(baseCampaign()),
    update: vi.fn().mockResolvedValue(baseCampaign()),
    delete: vi.fn().mockResolvedValue(baseCampaign()),
    upsert: vi.fn().mockResolvedValue(baseCampaign()),
    count: vi.fn().mockResolvedValue(1),
    aggregate: vi.fn().mockResolvedValue({}),
    groupBy: vi.fn().mockResolvedValue([]),
  };

  const campaignMock = {
    ...baseCampaignMock,
    ...(overrides.prisma?.campaign ?? {}),
  };

  const mockPrisma = {
    campaign: campaignMock,
    $transaction: vi.fn(async (work: (tx: unknown) => Promise<unknown>) => work({})),
    $queryRaw: vi.fn().mockResolvedValue([{ role: 'OWNER' }]),
    $queryRawUnsafe: vi.fn(),
  } as unknown as PrismaClient;

  const service = new CampaignActivationService(
    store,
    { add: queueAdd } as never,
    { listEligibleForCampaign: vi.fn().mockResolvedValue(recipients) } as never,
    { list: vi.fn().mockResolvedValue(audio) } as never,
    pricing,
    tariffs as never,
    mockPrisma,
  );
  return { service, store, queueAdd, mockPrisma };
}

describe('CampaignActivationService', () => {
  it('activates a draft campaign for immediate execution', async () => {
    const { service, queueAdd, store } = serviceFactory();
    const result = await service.activate(ORG, ACTOR, CAMPAIGN, {
      status: 'ACTIVE',
      idempotencyKey: 'activation-1',
    });
    expect(result.activation).toBeDefined();
    expect(result.activation.campaignId).toBe(CAMPAIGN);
    expect(result.activation.status).toBe('ENQUEUED');
    expect(result.recipientCount).toBe(1);
    expect(store.calls).toContain(`createActivation:${ORG}`);
    expect(store.createActivation).toHaveBeenCalledWith(
      expect.objectContaining({
        perAttemptMinor: 1000n,
        policyVersion: 'tariff-1',
        tariffId: 'tariff-1',
        tariffCurrency: 'UGX',
        tariffRatePerSecondMinor: 2n,
        tariffFixedChargeMinor: 50n,
        billingIncrementSeconds: 1,
        roundingMode: 'CEIL',
        tariffProvider: 'africas-talking',
      }),
    );
    expect(queueAdd).toHaveBeenCalledTimes(1);
  });

  it('schedules a future campaign', async () => {
    const { service, queueAdd } = serviceFactory();
    const future = new Date(Date.now() + 10 * 60 * 1000);
    const result = await service.activate(ORG, ACTOR, CAMPAIGN, {
      status: 'SCHEDULED',
      scheduledAt: future,
      idempotencyKey: 'schedule-1',
    });
    expect(result.activation.scheduledAt).toEqual(future);
    const delay = (queueAdd.mock.calls[0]![2] as { delay?: number }).delay;
    expect(delay).toBeGreaterThan(0);
  });

  it('replays an existing activation instead of creating twice', async () => {
    const { service, store, queueAdd } = serviceFactory();
    // Pre-create an activation
    store.calls = [];
    store.activation = FULL_ACTIVATION;
    
    const result = await service.activate(ORG, ACTOR, CAMPAIGN, {
      status: 'ACTIVE',
      idempotencyKey: 'replay-1',
    });
    expect(result.activation.id).toBe(FULL_ACTIVATION.id);
    expect(result.replayed).toBe(true);
    expect(queueAdd).toHaveBeenCalledWith(
      'execute-campaign',
      { organizationId: ORG, campaignId: CAMPAIGN, dispatchEpoch: 0 },
      { jobId: FULL_ACTIVATION.id },
    );
  });

  it('refuses a different key for an already activated campaign', async () => {
    const { service, store, queueAdd } = serviceFactory();
    store.activation = FULL_ACTIVATION;

    const err = await expectError(
      service.activate(ORG, ACTOR, CAMPAIGN, {
        status: 'ACTIVE',
        idempotencyKey: 'a-different-key',
      }),
    );

    expect(detail(err)).toContain('same idempotency key');
    expect(queueAdd).not.toHaveBeenCalled();
  });

  it('rejects reuse of a key by another campaign in the same organization', async () => {
    const store = storeFactory();
    store.activation = { ...FULL_ACTIVATION, campaignId: 'another-campaign' };
    const { service, queueAdd } = serviceFactory({ store });

    const err = await expectError(
      service.activate(ORG, ACTOR, CAMPAIGN, {
        status: 'ACTIVE',
        idempotencyKey: 'replay-1',
      }),
    );

    expect(detail(err)).toContain('different idempotency key');
    expect(queueAdd).not.toHaveBeenCalled();
  });

  it('does not restart a closed execution', async () => {
    const { service, store, queueAdd } = serviceFactory();
    store.activation = { ...FULL_ACTIVATION, status: 'PAUSED' };

    const err = await expectError(
      service.activate(ORG, ACTOR, CAMPAIGN, {
        status: 'ACTIVE',
        idempotencyKey: 'replay-1',
      }),
    );

    expect(detail(err)).toContain('closed execution');
    expect(queueAdd).not.toHaveBeenCalled();
  });

  it.each(['PROCESSING', 'COMPLETED'] as const)(
    'does not enqueue duplicate work for a %s execution',
    async (status) => {
      const { service, store, queueAdd } = serviceFactory();
      store.activation = { ...FULL_ACTIVATION, status };

      const result = await service.activate(ORG, ACTOR, CAMPAIGN, {
        status: 'ACTIVE',
        idempotencyKey: 'replay-1',
      });

      expect(result.replayed).toBe(true);
      expect(queueAdd).not.toHaveBeenCalled();
    },
  );

  it('replays the winner when a concurrent create hits the durable unique constraint', async () => {
    const raced = { ...FULL_ACTIVATION, idempotencyKey: 'race-1' };
    const { service, queueAdd } = serviceFactory({ failCreateWith: raced });

    const result = await service.activate(ORG, ACTOR, CAMPAIGN, {
      status: 'ACTIVE',
      idempotencyKey: 'race-1',
    });

    expect(result.replayed).toBe(true);
    expect(result.activation.id).toBe(raced.id);
    expect(queueAdd).toHaveBeenCalledWith(
      'execute-campaign',
      { organizationId: ORG, campaignId: CAMPAIGN, dispatchEpoch: 0 },
      { jobId: raced.id },
    );
  });

  it('blocks activation of a non-draft campaign', async () => {
    const store = storeFactory();
    const { service } = serviceFactory({
      store,
      prisma: {
        campaign: {
          findUnique: vi.fn().mockResolvedValue({
            ...baseCampaign(),
            status: 'ACTIVE',
          }),
        } as unknown as PrismaClient['campaign'],
      },
    });
    const err = await expectError(
      service.activate(ORG, ACTOR, CAMPAIGN, {
        status: 'ACTIVE',
        idempotencyKey: 'blocked-non-draft',
      }),
    );
    expect(detail(err)).toContain('cannot be launched in its current state');
  });

  it('blocks activation when pricing is unavailable', async () => {
    const { service } = serviceFactory({
      pricing: { resolve: async () => null },
    });
    const err = await expectError(
      service.activate(ORG, ACTOR, CAMPAIGN, {
        status: 'ACTIVE',
        idempotencyKey: 'pricing-unavailable',
      }),
    );
    expect(detail(err)).toContain('A cost estimate');
  });

  it('blocks activation when the rated tariff differs from the snapshot tariff', async () => {
    const { service, store } = serviceFactory({
      pricing: { resolve: async () => ({ ...FULL_PRICING, version: 'tariff-2' }) },
    });
    const err = await expectError(
      service.activate(ORG, ACTOR, CAMPAIGN, {
        status: 'ACTIVE',
        idempotencyKey: 'pricing-mismatch',
      }),
    );
    expect(detail(err)).toContain('A cost estimate');
    expect(store.calls).not.toContain(`createActivation:${ORG}`);
  });

  it('blocks activation when the spending cap is exceeded', async () => {
    const { service } = serviceFactory({
      pricing: { resolve: async () => ({ ...FULL_PRICING, exceedsSpendingCap: true }) },
    });
    const err = await expectError(
      service.activate(ORG, ACTOR, CAMPAIGN, {
        status: 'ACTIVE',
        idempotencyKey: 'cap-exceeded',
      }),
    );
    expect(detail(err)).toContain('spending limit');
  });

  it('blocks activation with no eligible contacts', async () => {
    const { service } = serviceFactory({ recipients: [] });
    const err = await expectError(
      service.activate(ORG, ACTOR, CAMPAIGN, {
        status: 'ACTIVE',
        idempotencyKey: 'no-recipients',
      }),
    );
    expect(detail(err)).toContain('No eligible recipients');
  });

  it('blocks activation with no audio asset', async () => {
    const { service } = serviceFactory({ audio: [] });
    const err = await expectError(
      service.activate(ORG, ACTOR, CAMPAIGN, {
        status: 'ACTIVE',
        idempotencyKey: 'no-audio',
      }),
    );
    expect(detail(err)).toContain('voice message');
  });

  it('scopes every store call to the organization', async () => {
    const { service, store } = serviceFactory();
    await service.activate(ORG, ACTOR, CAMPAIGN, {
      status: 'ACTIVE',
      idempotencyKey: 'scope-1',
    });
    expect(store.calls.every((call) => call.includes(ORG))).toBe(true);
  });

  it('validates scheduledAt is at least 5 minutes ahead', async () => {
    const { service } = serviceFactory();
    const tooSoon = new Date(Date.now() + 60 * 1000); // 1 minute
    const err = await expectError(
      service.activate(ORG, ACTOR, CAMPAIGN, {
        status: 'SCHEDULED',
        scheduledAt: tooSoon,
        idempotencyKey: 'too-soon',
      }),
    );
    expect(detail(err)).toContain('5 minutes');
  });

  it('validates scheduledAt is within 365 days', async () => {
    const { service } = serviceFactory();
    const tooFar = new Date(Date.now() + 400 * 24 * 60 * 60 * 1000); // 400 days
    const err = await expectError(
      service.activate(ORG, ACTOR, CAMPAIGN, {
        status: 'SCHEDULED',
        scheduledAt: tooFar,
        idempotencyKey: 'too-far',
      }),
    );
    expect(detail(err)).toContain('365 days');
  });

  it('rejects scheduled status without scheduledAt', async () => {
    const { service } = serviceFactory();
    const err = await expectError(
      service.activate(ORG, ACTOR, CAMPAIGN, {
        status: 'SCHEDULED',
        scheduledAt: undefined,
        idempotencyKey: 'missing-schedule',
      }),
    );
    expect(detail(err)).toContain('Schedule time is required');
  });
});

describe('campaign activation audit action registration', () => {
  it('registers the audit action emitted by campaign activation', () => {
    expect(isKnownAuditAction('campaign.activation.created')).toBe(true);
  });
});
