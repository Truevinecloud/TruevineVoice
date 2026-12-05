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
import type { CampaignExecutionRecord } from './campaign-activation.store.js';
import type { CampaignPricing } from '@truevine/pricing';
import type { PricingResolver } from '../pricing/pricing-resolver.service.js';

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

const FULL_EXECUTION: CampaignExecutionRecord = {
  organizationId: ORG,
  id: 'campaign-1-exec',
  campaignId: CAMPAIGN,
  status: 'ACTIVE',
  scheduledAt: null,
  createdAt: new Date('2026-12-01T00:00:00Z'),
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
  };
}

function storeFactory(): CampaignActivationStore & { calls: string[] } {
  const calls: string[] = [];
  let execution: CampaignExecutionRecord | undefined;
  return {
    calls,
    findCampaignForActivation: vi.fn(async (_tx: unknown, organizationId: string) => {
      calls.push(`findCampaignForActivation:${organizationId}`);
      return baseCampaign();
    }),
    findExecution: vi.fn(async (_tx: unknown, organizationId: string) => {
      calls.push(`findExecution:${organizationId}`);
      return execution;
    }),
    createExecution: vi.fn(async (_tx: unknown, input: { organizationId: string; campaignId: string; scheduledAt: Date | null; status: 'ACTIVE' | 'SCHEDULED' }) => {
      calls.push(`createExecution:${input.organizationId}`);
      execution = { ...FULL_EXECUTION, organizationId: input.organizationId, campaignId: input.campaignId, id: input.campaignId + '-exec', scheduledAt: input.scheduledAt, status: input.status };
      return execution!;
    }),
    createRecipients: vi.fn(async (_tx: unknown, input: { organizationId: string; recipients: readonly { contactId: string; destination: string }[] }) => {
      calls.push(`createRecipients:${input.organizationId}:${input.recipients.length}`);
    }),
    createAttemptsAndReservations: vi.fn(async (_tx: unknown, input: { organizationId: string; attempts: readonly { id: string }[] }) => {
      calls.push(`createAttemptsAndReservations:${input.organizationId}:${input.attempts.length}`);
    }),
  } as unknown as CampaignActivationStore & { calls: string[] };
}

function serviceFactory(overrides: {
  store?: ReturnType<typeof storeFactory>;
  pricing?: PricingResolver;
  recipients?: readonly { readonly id: string; readonly phoneE164: string }[];
  audio?: readonly { readonly id: string }[];
  queueAdd?: ReturnType<typeof vi.fn>;
} = {}) {
  const store = overrides.store ?? storeFactory();
  const recipients = overrides.recipients ?? [{ id: 'contact-1', phoneE164: '+256700000001' }];
  const audio = overrides.audio ?? [{ id: 'audio-1' }];
  const queueAdd = overrides.queueAdd ?? vi.fn().mockResolvedValue(undefined);
  const service = new CampaignActivationService(
    store as unknown as CampaignActivationStore,
    {
      $transaction: <T>(work: (tx: unknown) => Promise<T>): Promise<T> => work({}),
    } as never,
    { add: queueAdd } as never,
    { recipientsForExecution: vi.fn().mockResolvedValue(recipients) } as never,
    { list: vi.fn().mockResolvedValue(audio) } as never,
    overrides.pricing ?? { resolve: async () => FULL_PRICING },
  );
  return { service, store, queueAdd };
}

describe('CampaignActivationService', () => {
  it('activates a draft campaign and reserves once per recipient', async () => {
    const { service, queueAdd, store } = serviceFactory();
    const view = await service.activate(ORG, ACTOR, CAMPAIGN, { idempotencyKey: 'key-1' });
    expect(view.replayed).toBe(false);
    expect(view.executionId).toBe('campaign-1-exec');
    expect(view.status).toBe('ACTIVE');
    expect(view.recipientCount).toBe(1);
    expect(view.reservedMinor).toBe('1000');
    expect(store.calls).toContain(`createRecipients:${ORG}:1`);
    expect(store.calls).toContain(`createAttemptsAndReservations:${ORG}:1`);
    expect(queueAdd).toHaveBeenCalledTimes(1);
    expect((queueAdd.mock.calls[0]![0] as string)).toBe('campaign-execution');
    expect((queueAdd.mock.calls[0]![2] as { jobId: string }).jobId).toBe('key-1');
  });

  it('schedules a future campaign', async () => {
    const { service, queueAdd } = serviceFactory();
    const future = new Date(Date.now() + 10 * 60 * 1000).toISOString();
    const view = await service.schedule(ORG, ACTOR, CAMPAIGN, { idempotencyKey: 'key-2', scheduledAt: future });
    expect(view.status).toBe('SCHEDULED');
    expect(view.scheduledAt).toBe(future);
    const delay = (queueAdd.mock.calls[0]![2] as { delay?: number }).delay;
    expect(delay).toBeGreaterThan(0);
  });

  it('replays an existing activation instead of creating twice', async () => {
    const { service, store, queueAdd } = serviceFactory();
    await service.activate(ORG, ACTOR, CAMPAIGN, { idempotencyKey: 'key-3' });
    const replayed = await service.activate(ORG, ACTOR, CAMPAIGN, { idempotencyKey: 'key-3' });
    expect(replayed.replayed).toBe(true);
    expect(store.calls.filter((c) => c.startsWith('createExecution'))).toHaveLength(1);
    expect(queueAdd).toHaveBeenCalledTimes(1);
  });

  it('blocks activation of a non-draft campaign', async () => {
    const base = storeFactory();
    const store = {
      ...base,
      calls: base.calls,
      findCampaignForActivation: vi.fn(async (_tx: unknown, organizationId: string) => {
        base.calls.push(`findCampaignForActivation:${organizationId}`);
        return { ...baseCampaign(), status: 'ACTIVE' as const };
      }),
    } as unknown as CampaignActivationStore & { calls: string[] };
    const { service } = serviceFactory({ store });
    const err = await expectError(service.activate(ORG, ACTOR, CAMPAIGN, { idempotencyKey: 'key-4' }));
    expect(detail(err)).toContain('Only a draft campaign');
  });

  it('blocks activation when pricing is unavailable', async () => {
    const { service } = serviceFactory({ pricing: { resolve: async () => null } });
    const err = await expectError(service.activate(ORG, ACTOR, CAMPAIGN, { idempotencyKey: 'key-5' }));
    expect(detail(err)).toContain('No approved tariff');
  });

  it('blocks activation when the spending cap is exceeded', async () => {
    const { service } = serviceFactory({
      pricing: {
        resolve: async () => ({
          ...FULL_PRICING,
          charges: [{ label: 'voice', amountMinor: '90000' }],
          exceedsSpendingCap: true,
        }),
      },
    });
    const err = await expectError(service.activate(ORG, ACTOR, CAMPAIGN, { idempotencyKey: 'key-6' }));
    expect(detail(err)).toContain('spending cap');
  });

  it('blocks activation with no eligible contacts', async () => {
    const { service } = serviceFactory({ recipients: [] });
    const err = await expectError(service.activate(ORG, ACTOR, CAMPAIGN, { idempotencyKey: 'key-7' }));
    expect(detail(err)).toContain('no consented');
  });

  it('blocks activation with no audio asset', async () => {
    const { service } = serviceFactory({ audio: [] });
    const err = await expectError(service.activate(ORG, ACTOR, CAMPAIGN, { idempotencyKey: 'key-8' }));
    expect(detail(err)).toContain('audio');
  });

  it('scopes every store call to the organization', async () => {
    const { service, store } = serviceFactory();
    await service.activate('org-other', ACTOR, CAMPAIGN, { idempotencyKey: 'key-9' });
    expect(store.calls.every((c) => c.includes('org-other'))).toBe(true);
    expect(store.calls.some((c) => c.includes(ORG))).toBe(false);
  });
});


describe('campaign activation audit action registration', () => {
  it('registers the audit action emitted by campaign activation', () => {
    expect(isKnownAuditAction('campaign.activation.created')).toBe(true);
  });
});
