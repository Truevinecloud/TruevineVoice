import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { QueueOptions } from 'bullmq';
import { CAMPAIGN_EXECUTION_QUEUE, createCampaignExecutionQueue } from './campaign-execution.js';

let capturedOptions: QueueOptions | undefined;

vi.mock('bullmq', () => {
  class MockQueue {
    constructor(name: string, opts: QueueOptions) {
      this.name = name;
      capturedOptions = opts;
    }
    name = CAMPAIGN_EXECUTION_QUEUE;
  }
  return { Queue: MockQueue };
});

describe('campaign execution queue', () => {
  beforeEach(() => {
    capturedOptions = undefined;
  });

  it('uses a stable queue name', () => {
    expect(CAMPAIGN_EXECUTION_QUEUE).toBe('campaign-execution');
  });

  it('creates a queue with the supplied connection', () => {
    createCampaignExecutionQueue({ connection: { url: 'redis://localhost:6379' } as never });
    expect(capturedOptions).toBeDefined();
    expect(capturedOptions!.defaultJobOptions).toMatchObject({
      attempts: 3,
      backoff: { type: 'exponential', delay: 1_000 },
    });
  });

  it('supports an isolated queue name and explicit retry policy', () => {
    createCampaignExecutionQueue(
      { connection: { url: 'redis://localhost:56379' } as never },
      { queueName: 'w402-test-queue', maxAttempts: 4, retryBackoffMs: 250 },
    );

    expect(capturedOptions).toBeDefined();
    expect(capturedOptions!.defaultJobOptions).toMatchObject({
      attempts: 4,
      backoff: { type: 'exponential', delay: 250 },
    });
  });
});
