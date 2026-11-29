import { ProviderMonitorRegistry, type QueueDepthSample } from '@truevine/shared';
import { describe, expect, it, vi } from 'vitest';

import type { WorkerConfig } from '../config/worker.config.js';
import { ObservabilityService } from './observability.service.js';
import type { QueueMetricsService } from './queue-metrics.service.js';

const makeConfig = (overrides: Partial<WorkerConfig> = {}): WorkerConfig => ({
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
  ...overrides,
});

type QueueMetricsFake = {
  readonly initialize: QueueMetricsService['initialize'];
  readonly collect: QueueMetricsService['collect'];
  readonly monitoredQueueCount: number;
};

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

describe('Worker ObservabilityService (integration)', () => {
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

    const service = new ObservabilityService(
      makeConfig(),
      queueMetrics as unknown as QueueMetricsService,
      redis as never,
      new ProviderMonitorRegistry(),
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

    const service = new ObservabilityService(
      makeConfig(),
      queueMetrics as unknown as QueueMetricsService,
      redis as never,
      new ProviderMonitorRegistry(),
    );

    // Should not throw even though initialize fails
    await expect(service.onModuleInit()).resolves.toBeUndefined();

    // Collection should still work (host resources available)
    const state = await service.collectOnce();
    expect(state).toBeDefined();

    service.onModuleDestroy();
  });
});
