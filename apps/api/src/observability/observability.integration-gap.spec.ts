import { describe, expect, it } from 'vitest';

import { ObservabilityService } from './observability.service.js';

function makeConfig() {
  return {
    host: 'localhost',
    port: 3001,
    environment: 'test',
    version: '0.1.0-test',
    databaseUrl: 'postgresql://stub:5432/test',
    redisUrl: 'redis://stub:6379',
    healthTimeoutMs: 50,
    serviceName: 'truevine-voice-api',
  } as never;
}

const stubRedis = {} as never;

const healthyQueue = {
  name: 'campaign-execution',
  getJobCounts: async () => ({ waiting: 0, active: 0, delayed: 0, failed: 0, completed: 0, paused: 0 }),
  getWaiting: async () => [],
  getActive: async () => [],
} as never;

const failingQueue = {
  name: 'campaign-execution',
  getJobCounts: async () => {
    throw new Error('redis unavailable');
  },
  getWaiting: async () => {
    throw new Error('redis unavailable');
  },
  getActive: async () => {
    throw new Error('redis unavailable');
  },
} as never;

/**
 * W6-05 D6: the API previously never collected queue depth (the worker's
 * in-memory samples were invisible to it), so the operations dashboard
 * permanently showed N/A with WARNING severity. The API now reads the same
 * BullMQ queue through its own client. A healthy empty queue reports real
 * zeroes; a failed read reports unknown/undefined — never fabricated zeroes.
 */
describe('API queue depth observability (W6-05 D6)', () => {
  it('collects real queue depth from the injected BullMQ client', async () => {
    const apiService = new ObservabilityService(makeConfig(), stubRedis, healthyQueue);
    const state = await apiService.collectOnce();

    expect(state.samples['queue.waiting']).toMatchObject({ value: 0, status: 'ok' });
    expect(state.samples['queue.failed']).toMatchObject({ value: 0, status: 'ok' });
    expect(state.samples['queue.oldestWaitingAgeMs']).toMatchObject({ value: 0, status: 'ok' });
  });

  it('reports degraded/undefined (not zero) when the queue read fails', async () => {
    const apiService = new ObservabilityService(makeConfig(), stubRedis, failingQueue);
    const state = await apiService.collectOnce();

    // collectQueueDepth degrades gracefully per-read: fields stay undefined
    // with a degraded status, so "unavailable" remains distinguishable from
    // a healthy queue that happens to be empty.
    expect(state.samples['queue.waiting']?.value).toBeUndefined();
    expect(state.samples['queue.waiting']?.status).toBe('degraded');
    expect(state.samples['queue.failed']?.value).toBeUndefined();
    expect(state.samples['queue.oldestWaitingAgeMs']?.value).toBeUndefined();
  });

  it('API and Worker observability services are independent (no shared memory)', async () => {
    const serviceA = new ObservabilityService(makeConfig(), stubRedis, healthyQueue);
    const serviceB = new ObservabilityService(makeConfig(), stubRedis, healthyQueue);

    serviceA.recordProviderFailure();
    serviceA.recordProviderFailure();

    // serviceB should NOT see serviceA's counter
    const stateB = await serviceB.collectOnce();
    expect(stateB.samples['provider.failures']?.value).toBe(0);

    // serviceA sees its own counter
    const stateA = await serviceA.collectOnce();
    expect(stateA.samples['provider.failures']?.value).toBe(2);
  });
});
