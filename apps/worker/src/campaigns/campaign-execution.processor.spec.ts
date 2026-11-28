import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  CampaignExecutionProcessor,
  type CampaignExecutionMode,
} from './campaign-execution.processor.js';

const bullmq = vi.hoisted(() => ({
  workerNames: [] as string[],
}));

vi.mock('bullmq', () => ({
  Queue: class {
    on(): void {}
    async close(): Promise<void> {}
  },
  Worker: class {
    constructor(name: string) {
      bullmq.workerNames.push(name);
    }
    on(): void {}
    async close(): Promise<void> {}
    async waitUntilReady(): Promise<void> {}
  },
}));

function makePrisma(
  execution: unknown,
  campaign: Record<string, unknown> = {
    status: 'ACTIVE',
    dispatchState: 'RUNNING',
    dispatchEpoch: 1,
    emergencyStoppedAt: null,
  },
  recipients: Array<{ id: string }> = [],
) {
  const executionFind = vi.fn(async () => execution);
  const campaignFind = vi.fn(async () => campaign);
  return {
    prisma: {
      campaignExecution: { findUnique: executionFind },
      campaign: { findUnique: campaignFind },
      campaignRecipient: {
        findMany: vi.fn(async () => recipients),
      },
    } as never,
    executionFind,
    campaignFind,
  };
}

function makeProcessor(
  execution: unknown,
  campaign?: Record<string, unknown>,
  options: {
    mode?: CampaignExecutionMode;
    config?: unknown;
    callInitiation?: { initiate: ReturnType<typeof vi.fn> };
    recipients?: Array<{ id: string }>;
  } = {},
) {
  const fixture = makePrisma(execution, campaign, options.recipients);
  const callInitiation = options.callInitiation ?? { initiate: vi.fn(async () => ({ status: 'initiated' })) };
  const processor = new CampaignExecutionProcessor(
    {} as never,
    fixture.prisma,
    options.config as never,
    callInitiation as never,
    options.mode ?? 'local',
  );
  return { ...fixture, callInitiation, processor };
}

const job = { organizationId: 'org', campaignId: 'camp' };

describe('CampaignExecutionProcessor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    bullmq.workerNames.length = 0;
  });

  it('registers no BullMQ worker and performs no work when execution is disabled', async () => {
    const { processor, executionFind, callInitiation } = makeProcessor(
      { status: 'QUEUED' },
      undefined,
      { mode: 'disabled' },
    );

    processor.onApplicationBootstrap();

    expect(bullmq.workerNames).toEqual([]);
    await expect(processor.waitUntilReady()).rejects.toThrow('campaign_execution_worker_not_started');
    await expect(processor.process(job)).resolves.toEqual({ status: 'disabled' });
    expect(executionFind).not.toHaveBeenCalled();
    expect(callInitiation.initiate).not.toHaveBeenCalled();
  });

  it('returns missing for absent execution', async () => {
    const { processor } = makeProcessor(null);
    await expect(processor.process(job)).resolves.toEqual({ status: 'missing' });
  });

  it('returns already_completed for completed execution', async () => {
    const { processor } = makeProcessor({ status: 'COMPLETED', completedAt: new Date() });
    await expect(processor.process(job)).resolves.toEqual({ status: 'already_completed' });
  });

  it('returns cancelled for cancelled execution', async () => {
    const { processor } = makeProcessor({ status: 'CANCELLED' });
    await expect(processor.process(job)).resolves.toEqual({ status: 'cancelled' });
  });

  it('returns paused for paused execution', async () => {
    const { processor } = makeProcessor({ status: 'PAUSED' });
    await expect(processor.process(job)).resolves.toEqual({ status: 'paused' });
  });

  it('does not initiate calls for an isolated execution without recipients', async () => {
    const { processor, callInitiation } = makeProcessor({ status: 'QUEUED' });
    await expect(processor.process(job)).resolves.toEqual({ status: 'no_recipients' });
    expect(callInitiation.initiate).not.toHaveBeenCalled();
  });

  it('keeps an emergency stop effective even when execution mode is enabled', async () => {
    const { processor, callInitiation } = makeProcessor(
      { status: 'QUEUED' },
      {
        status: 'ACTIVE',
        dispatchState: 'RUNNING',
        dispatchEpoch: 1,
        emergencyStoppedAt: new Date('2026-11-28T00:00:00Z'),
      },
      {
        recipients: [{ id: 'recipient-1' }],
      },
    );

    await expect(processor.process(job)).resolves.toEqual({ status: 'cancelled' });
    expect(callInitiation.initiate).not.toHaveBeenCalled();
  });

  it('refuses W402 execution unless all isolated targets and the unique queue are configured', async () => {
    const callInitiation = { initiate: vi.fn() };
    const processor = new CampaignExecutionProcessor(
      {} as never,
      makePrisma(null).prisma,
      {
        environment: 'test',
        databaseUrl: 'postgresql://localhost:55432/truevine_voice',
        redisUrl: 'redis://localhost:56379',
      } as never,
      callInitiation as never,
      'w402-test',
    );

    await expect(processor.process(job)).rejects.toThrow(
      'w402-test execution requires the local truevine_w402_integration_test database, Redis on port 56379, and a unique w402-* queue.',
    );
    expect(callInitiation.initiate).not.toHaveBeenCalled();
  });

  it('refuses W6-01 execution unless the dedicated database, Redis and queue are configured', async () => {
    const callInitiation = { initiate: vi.fn() };
    const processor = new CampaignExecutionProcessor(
      {} as never,
      makePrisma(null).prisma,
      {
        environment: 'test',
        databaseUrl: 'postgresql://localhost:55432/truevine_w402_integration_test',
        redisUrl: 'redis://localhost:56379',
      } as never,
      callInitiation as never,
      'w601-test',
    );

    await expect(processor.process(job)).rejects.toThrow(
      'w601-test execution requires the local truevine_w601_qa database, Redis on port 56382, and a unique w601-* queue.',
    );
    expect(callInitiation.initiate).not.toHaveBeenCalled();
  });

  it('throws on invalid payload when execution is enabled', async () => {
    const { processor } = makeProcessor({ status: 'QUEUED' });
    await expect(processor.process({ organizationId: '', campaignId: 'camp' })).rejects.toThrow();
  });
});
