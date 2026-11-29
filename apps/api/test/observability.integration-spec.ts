import { describe, expect, it, vi } from 'vitest';
import type { ProviderMonitorRegistry } from '@truevine/shared';
import type { Redis } from 'ioredis';

import { ObservabilityService } from './observability.service.js';
import type { QueueMetricsService } from '../../worker/src/health/queue-metrics.service.js';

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

describe('ObservabilityController (integration)', () => {
  it('returns observability state with all expected fields', async () => {
    const service = new ObservabilityService(makeConfig(), stubRedis);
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
    const service = new ObservabilityService(makeConfig(), stubRedis);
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
    const service = new ObservabilityService(makeConfig(), stubRedis);
    await service.onModuleInit();

    service.recordPaymentFailure();

    const state = await service.collectOnce();
    await service.onModuleDestroy();

    expect(state.samples['payment.failures']?.value).toBe(1);
  });

  it('handles collection errors gracefully', async () => {
    const service = new ObservabilityService(makeConfig(), stubRedis);
    await service.onModuleInit();

    // Should not throw even if collection has issues
    const state = await service.collectOnce();
    await service.onModuleDestroy();

    expect(state).toBeDefined();
    expect(state.timestamp).toBeDefined();
  });

  it('isCollecting prevents overlapping cycles', async () => {
    const service = new ObservabilityService(makeConfig(), stubRedis);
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

describe('Worker ObservabilityService (integration)', () => {
  type QueueDepthSample = {
    queueName: string;
    timestamp: string;
    status: 'ok' | 'degraded' | 'unknown';
    waiting: number | undefined;
    active: number | undefined;
    delayed: number | undefined;
    failed: number | undefined;
    oldestWaitingAgeMs: number | undefined;
    stalled: number | undefined;
    retried: number | undefined;
    totalRetryAttempts: number | undefined;
    error?: string;
  };

  type QueueMetricsFake = {
    readonly initialize: ReturnType<typeof vi.fn>;
    readonly collect: ReturnType<typeof vi.fn>;
    readonly monitoredQueueCount: number;
  };

  const makeConfig = (overrides: Record<string, unknown> = {}) => ({
    environment: 'test',
    version: '0.1.0-test',
    redisUrl: 'redis://stub:6379',
    databaseUrl: 'postgresql://stub:5432/test',
    workerConcurrency: 1,
    maxRetryAttempts: 1,
    retryBackoffMs: 100,
    rateLimitMax: 1,
    rateLimitDurationMs: 1000,
    healthTimeoutMs: 50,
    serviceName: 'truevine-voice-worker',
    observabilityIntervalMs: 30_000,
    ...overrides,
  });

  const makeQueueMetrics = (samples: QueueDepthSample[] = []): QueueMetricsFake => ({
    initialize: vi.fn(async () => undefined),
    collect: vi.fn(async (): Promise<QueueDepthSample[]> => samples),
    monitoredQueueCount: samples.length,
  });

  const makeRedis = () => ({
    ping: vi.fn(async () => 'PONG'),
    disconnect: vi.fn(async () => undefined),
    hgetall: vi.fn(async () => ({})),
    hset: vi.fn(async () => undefined),
    expire: vi.fn(async () => undefined),
    del: vi.fn(async () => undefined),
    keys: vi.fn(async () => []),
  });

  it('collects queue and host resource metrics with new fields', async () => {
    const queueMetrics = makeQueueMetrics([
      {
        queueName: 'campaign-execution',
        timestamp: new Date().toISOString(),
        status: 'ok',
        waiting: 10,
        active: 3,
        delayed: 2,
        failed: 1,
        oldestWaitingAgeMs: 5000,
        stalled: 1,
        retried: 2,
        totalRetryAttempts: 5,
        error: undefined,
      },
    ]);
    const redis = makeRedis();

    // Dynamic import to avoid circular deps
    const { ObservabilityService: WorkerObservabilityService } = await import(
      '../../worker/src/health/observability.service.js'
    );

    const service = new WorkerObservabilityService(
      makeConfig(),
      queueMetrics as unknown as QueueMetricsService,
      redis as unknown as Redis,
      {
        getMonitor: vi.fn(),
        get: vi.fn(),
        getAll: vi.fn(),
        createCollector: vi.fn(),
      } as unknown as ProviderMonitorRegistry,
    );

    await service.onModuleInit();
    await service.collectOnce();

    const state = service.state;

    // Verify new queue metrics
    expect(state.samples['queue.waiting']?.value).toBe(10);
    expect(state.samples['queue.active']?.value).toBe(3);
    expect(state.samples['queue.delayed']?.value).toBe(2);
    expect(state.samples['queue.failed']?.value).toBe(1);
    expect(state.samples['queue.oldestWaitingAgeMs']?.value).toBe(5000);
    expect(state.samples['queue.stalled']?.value).toBe(1);
    expect(state.samples['queue.retried']?.value).toBe(2);
    expect(state.samples['queue.totalRetryAttempts']?.value).toBe(5);

    // Verify host resources
    expect(state.samples['host.cpuPercent']).toBeDefined();
    expect(state.samples['host.memoryUsedPercent']).toBeDefined();

    service.onModuleDestroy();
  });

  it('handles queue metrics collection failure gracefully', async () => {
    const queueMetrics = {
      initialize: vi.fn(async () => {
        throw new Error('redis down');
      }),
      collect: vi.fn(async () => {
        throw new Error('queue unavailable');
      }),
      monitoredQueueCount: 1,
    };
    const redis = makeRedis();

    const { ObservabilityService: WorkerObservabilityService } = await import(
      '../../worker/src/health/observability.service.js'
    );

    const service = new WorkerObservabilityService(
      makeConfig(),
      queueMetrics as unknown as QueueMetricsService,
      redis as unknown as Redis,
      {
        getMonitor: vi.fn(),
        get: vi.fn(),
        getAll: vi.fn(),
        createCollector: vi.fn(),
      } as unknown as ProviderMonitorRegistry,
    );

    // Should not throw even though initialize fails
    await expect(service.onModuleInit()).resolves.toBeUndefined();

    // Collection should still work (host resources available)
    const state = await service.collectOnce();
    expect(state).toBeDefined();

    service.onModuleDestroy();
  });
});