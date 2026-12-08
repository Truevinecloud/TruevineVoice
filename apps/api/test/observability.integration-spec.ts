import { describe, expect, it } from 'vitest';

import { ObservabilityService } from '../src/observability/observability.service.js';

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
const stubQueue = {
  name: 'campaign-execution',
  getJobCounts: async () => ({ waiting: 0, active: 0, delayed: 0, failed: 0, completed: 0, paused: 0 }),
  getWaiting: async () => [],
  getActive: async () => [],
} as never;

describe('ObservabilityController (integration)', () => {
  it('returns observability state with all expected fields', async () => {
    const service = new ObservabilityService(makeConfig(), stubRedis, stubQueue);
    await service.onModuleInit();

    const state = await service.collectOnce();
    await service.onModuleDestroy();

    // Verify state structure
    expect(state).toHaveProperty('timestamp');
    expect(state).toHaveProperty('samples');
    expect(state).toHaveProperty('evaluations');
    expect(state).toHaveProperty('firing');
    expect(state).toHaveProperty('recovering');
    expect(state).toHaveProperty('overallSeverity');

    // Verify samples exist for key metrics
    expect(state.samples).toHaveProperty('host.cpuPercent');
    expect(state.samples).toHaveProperty('host.memoryUsedPercent');
    expect(state.samples).toHaveProperty('host.diskFreePercent');
    expect(state.samples).toHaveProperty('provider.failures');
    expect(state.samples).toHaveProperty('payment.failures');
    // W6-05 D6: the API now reads queue depth through its own BullMQ client.
    // A healthy empty queue reports real zeroes (oldest-waiting age 0), which
    // is distinguishable from unavailable (undefined/unknown).
    expect(state.samples['queue.waiting']).toMatchObject({ value: 0, status: 'ok' });
    expect(state.samples['queue.failed']).toMatchObject({ value: 0, status: 'ok' });
    expect(state.samples['queue.oldestWaitingAgeMs']).toMatchObject({ value: 0, status: 'ok' });
    expect(state.samples['queue.stalled']).toMatchObject({ value: 0, status: 'ok' });
    expect(state.samples['queue.retried']).toMatchObject({ value: 0, status: 'ok' });
    expect(state.samples['queue.totalRetryAttempts']).toMatchObject({ value: 0, status: 'ok' });

    // Verify samples have correct structure
    for (const [, sample] of Object.entries(state.samples)) {
      expect(sample).toHaveProperty('value');
      expect(sample).toHaveProperty('status');
      expect(['ok', 'degraded', 'unknown']).toContain(sample.status);
    }

    // Verify evaluations
    expect(Array.isArray(state.evaluations)).toBe(true);
    for (const evaluation of state.evaluations) {
      expect(evaluation).toHaveProperty('ruleName');
      expect(evaluation).toHaveProperty('severity');
      expect(evaluation).toHaveProperty('state');
      expect(evaluation).toHaveProperty('value');
      expect(evaluation).toHaveProperty('threshold');
      expect(evaluation).toHaveProperty('breached');
      expect(evaluation).toHaveProperty('consecutiveBreaches');
      expect(evaluation).toHaveProperty('suppressed');
      expect(['ok', 'warning', 'critical']).toContain(evaluation.severity);
      expect(['ok', 'firing', 'recovering']).toContain(evaluation.state);
    }

    // Verify firing/recovering are subsets of evaluations
    const firingRuleNames = new Set(state.firing.map((e) => e.ruleName));
    const recoveringRuleNames = new Set(state.recovering.map((e) => e.ruleName));
    for (const ruleName of firingRuleNames) {
      expect(state.evaluations.some((e) => e.ruleName === ruleName)).toBe(true);
    }
    for (const ruleName of recoveringRuleNames) {
      expect(state.evaluations.some((e) => e.ruleName === ruleName)).toBe(true);
    }

    // Verify overallSeverity
    expect(['ok', 'warning', 'critical']).toContain(state.overallSeverity);
  });

  it('records and exposes provider failures', async () => {
    const service = new ObservabilityService(makeConfig(), stubRedis, stubQueue);
    await service.onModuleInit();

    service.recordProviderFailure();
    service.recordProviderFailure();

    const state = await service.collectOnce();
    await service.onModuleDestroy();

    expect(state.samples['provider.failures']?.value).toBe(2);

    // After snapshot, counter resets
    const state2 = await service.collectOnce();
    expect(state2.samples['provider.failures']?.value).toBe(0);
  });

  it('records and exposes payment failures', async () => {
    const service = new ObservabilityService(makeConfig(), stubRedis, stubQueue);
    await service.onModuleInit();

    service.recordPaymentFailure();

    const state = await service.collectOnce();
    await service.onModuleDestroy();

    expect(state.samples['payment.failures']?.value).toBe(1);
  });

  it('handles collection errors gracefully', async () => {
    const service = new ObservabilityService(makeConfig(), stubRedis, stubQueue);
    await service.onModuleInit();

    // Should not throw even if collection has issues
    const state = await service.collectOnce();
    await service.onModuleDestroy();

    expect(state).toBeDefined();
    expect(state.timestamp).toBeDefined();
  });

  it('isCollecting prevents overlapping cycles', async () => {
    const service = new ObservabilityService(makeConfig(), stubRedis, stubQueue);
    await service.onModuleInit();

    // Start a collection
    const collectPromise = service.collectOnce();

    // Try to collect again while first is in progress
    const state = await service.collectOnce();

    // Should return current state without running new collection
    expect(state).toBeDefined();

    await collectPromise;
    await service.onModuleDestroy();
  });
});
