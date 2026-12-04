import { describe, expect, it, vi } from 'vitest';

import { CAMPAIGN_EXECUTION_QUEUE, createCampaignExecutionQueue } from './campaign-execution.js';

vi.mock('bullmq', () => {
  class MockQueue {
    constructor(name: string, opts: unknown) {
      this.name = name;
      this.opts = opts;
    }
    name = CAMPAIGN_EXECUTION_QUEUE;
    opts = {
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 1_000 },
      },
    };
  }
  return { Queue: MockQueue };
});

describe('campaign execution queue', () => {
  it('uses a stable queue name', () => {
    expect(CAMPAIGN_EXECUTION_QUEUE).toBe('campaign-execution');
  });

  it('creates a queue with the supplied connection', () => {
    const queue = createCampaignExecutionQueue({ connection: { url: 'redis://localhost:6379' } as never });
    expect(queue.name).toBe(CAMPAIGN_EXECUTION_QUEUE);
    expect(queue.opts.defaultJobOptions).toMatchObject({
      attempts: 3,
      backoff: { type: 'exponential', delay: 1_000 },
    });
  });

  it('supports an isolated queue name and explicit retry policy', () => {
    const queue = createCampaignExecutionQueue(
      { connection: { url: 'redis://localhost:56379' } as never },
      { queueName: 'w402-test-queue', maxAttempts: 4, retryBackoffMs: 250 },
    );

    expect(queue.name).toBe('w402-test-queue');
    expect(queue.opts.defaultJobOptions).toMatchObject({
      attempts: 4,
      backoff: { type: 'exponential', delay: 250 },
    });
  });
});