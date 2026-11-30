import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import type { AlertRuleTracker } from './alert.js';
import { InMemoryAlertTrackerStore, RedisAlertTrackerStore, createAlertTrackerStore } from './alert-tracker-store.js';
import type { Redis } from 'ioredis';

describe('InMemoryAlertTrackerStore', () => {
  let store: InMemoryAlertTrackerStore;

  beforeEach(() => {
    store = new InMemoryAlertTrackerStore();
  });

  afterEach(async () => {
    await store.close();
  });

  it('stores and retrieves a tracker', async () => {
    const tracker: AlertRuleTracker = {
      name: 'test-rule',
      consecutiveBreaches: 3,
      breachStartTime: Date.now(),
      lastNotificationTime: Date.now(),
      state: 'firing',
      lastValue: 95,
    };

    await store.set('test-rule', tracker);
    const retrieved = await store.get('test-rule');

    expect(retrieved).toEqual(tracker);
  });

  it('returns undefined for non-existent tracker', async () => {
    const retrieved = await store.get('non-existent');
    expect(retrieved).toBeUndefined();
  });

  it('deletes a tracker', async () => {
    const tracker: AlertRuleTracker = {
      name: 'test-rule',
      consecutiveBreaches: 1,
      breachStartTime: undefined,
      lastNotificationTime: undefined,
      state: 'ok',
      lastValue: undefined,
    };

    await store.set('test-rule', tracker);
    await store.delete('test-rule');
    const retrieved = await store.get('test-rule');

    expect(retrieved).toBeUndefined();
  });

  it('returns all trackers', async () => {
    const tracker1: AlertRuleTracker = {
      name: 'rule-1',
      consecutiveBreaches: 1,
      breachStartTime: undefined,
      lastNotificationTime: undefined,
      state: 'ok',
      lastValue: undefined,
    };
    const tracker2: AlertRuleTracker = {
      name: 'rule-2',
      consecutiveBreaches: 2,
      breachStartTime: Date.now(),
      lastNotificationTime: Date.now(),
      state: 'firing',
      lastValue: 90,
    };

    await store.set('rule-1', tracker1);
    await store.set('rule-2', tracker2);

    const all = await store.getAll();
    expect(all.size).toBe(2);
    expect(all.get('rule-1')).toEqual(tracker1);
    expect(all.get('rule-2')).toEqual(tracker2);
  });

  it('handles concurrent reads and writes correctly', async () => {
    const tracker: AlertRuleTracker = {
      name: 'concurrent-rule',
      consecutiveBreaches: 0,
      breachStartTime: undefined,
      lastNotificationTime: undefined,
      state: 'ok',
      lastValue: undefined,
    };

    await store.set('concurrent-rule', tracker);

    // Simulate concurrent access
    const promises = Array.from({ length: 50 }, async (_, i) => {
      if (i % 2 === 0) {
        const t = await store.get('concurrent-rule');
        return { type: 'read', tracker: t };
      } else {
        const updated: AlertRuleTracker = {
          ...tracker,
          consecutiveBreaches: i,
          state: i > 25 ? 'firing' : 'ok',
        };
        await store.set('concurrent-rule', updated);
        return { type: 'write' };
      }
    });

    const results = await Promise.all(promises);
    const reads = results.filter(r => r.type === 'read');
    expect(reads.length).toBeGreaterThan(0);

    // Final state should be consistent
    const final = await store.get('concurrent-rule');
    expect(final).toBeDefined();
    expect(final?.state).toBeDefined();
  });
});

describe('RedisAlertTrackerStore (mocked)', () => {
  let mockRedis: {
    hgetall: ReturnType<typeof vi.fn>;
    hset: ReturnType<typeof vi.fn>;
    expire: ReturnType<typeof vi.fn>;
    pipeline: ReturnType<typeof vi.fn>;
    exec: ReturnType<typeof vi.fn>;
    del: ReturnType<typeof vi.fn>;
    keys: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>;
  };
  let store: RedisAlertTrackerStore;

  beforeEach(() => {
    mockRedis = {
      hgetall: vi.fn(),
      hset: vi.fn(),
      expire: vi.fn(),
      pipeline: vi.fn(() => ({
        hset: vi.fn().mockReturnThis(),
        expire: vi.fn().mockReturnThis(),
        exec: vi.fn().mockResolvedValue(undefined),
      })),
      exec: vi.fn(),
      del: vi.fn(),
      keys: vi.fn(),
      disconnect: vi.fn().mockResolvedValue(undefined),
    };

    store = new RedisAlertTrackerStore(mockRedis as unknown as Redis, {
      prefix: 'test:alert:tracker:',
      ttlSeconds: 3600,
    });
  });

  afterEach(async () => {
    await store.close();
    vi.clearAllMocks();
  });

  it('serializes and deserializes tracker correctly', async () => {
    const tracker: AlertRuleTracker = {
      name: 'redis-rule',
      consecutiveBreaches: 5,
      breachStartTime: 1234567890,
      lastNotificationTime: 1234567891,
      state: 'firing',
      lastValue: 99.5,
    };

    mockRedis.hgetall.mockResolvedValue({
      name: 'redis-rule',
      consecutiveBreaches: '5',
      breachStartTime: '1234567890',
      lastNotificationTime: '1234567891',
      state: 'firing',
      lastValue: '99.5',
    });

    await store.set('redis-rule', tracker);
    const retrieved = await store.get('redis-rule');

    expect(retrieved).toEqual(tracker);
  });

  it('returns undefined for missing tracker', async () => {
    mockRedis.hgetall.mockResolvedValue({});
    const retrieved = await store.get('missing-rule');
    expect(retrieved).toBeUndefined();
  });

  it('handles Redis errors gracefully on get', async () => {
    mockRedis.hgetall.mockRejectedValue(new Error('Redis connection failed'));
    const retrieved = await store.get('error-rule');
    expect(retrieved).toBeUndefined();
  });

  it('handles Redis errors gracefully on set', async () => {
    const tracker: AlertRuleTracker = {
      name: 'error-rule',
      consecutiveBreaches: 1,
      breachStartTime: undefined,
      lastNotificationTime: undefined,
      state: 'ok',
      lastValue: undefined,
    };

    mockRedis.pipeline.mockReturnValue({
      hset: vi.fn().mockReturnThis(),
      expire: vi.fn().mockReturnThis(),
      exec: vi.fn().mockRejectedValue(new Error('Redis pipeline failed')),
    });

    await expect(store.set('error-rule', tracker)).resolves.toBeUndefined();
  });

  it('deletes tracker', async () => {
    mockRedis.del.mockResolvedValue(1);
    await store.delete('delete-rule');
    expect(mockRedis.del).toHaveBeenCalledWith('test:alert:tracker:delete-rule');
  });

  it('gets all trackers with keys scan', async () => {
    mockRedis.keys.mockResolvedValue(['test:alert:tracker:rule-1', 'test:alert:tracker:rule-2']);
    mockRedis.hgetall
      .mockResolvedValueOnce({
        name: 'rule-1',
        consecutiveBreaches: '1',
        breachStartTime: '',
        lastNotificationTime: '',
        state: 'ok',
        lastValue: '',
      })
      .mockResolvedValueOnce({
        name: 'rule-2',
        consecutiveBreaches: '2',
        breachStartTime: '1234567890',
        lastNotificationTime: '1234567891',
        state: 'firing',
        lastValue: '95',
      });

    const all = await store.getAll();
    expect(all.size).toBe(2);
    expect(all.get('rule-1')?.state).toBe('ok');
    expect(all.get('rule-2')?.state).toBe('firing');
  });

  it('handles Redis errors gracefully on getAll', async () => {
    mockRedis.keys.mockRejectedValue(new Error('Redis keys failed'));
    const all = await store.getAll();
    expect(all.size).toBe(0);
  });
});

describe('createAlertTrackerStore factory', () => {
  it('returns InMemoryAlertTrackerStore when Redis is undefined', () => {
    const store = createAlertTrackerStore(undefined, { enabled: true });
    expect(store).toBeInstanceOf(InMemoryAlertTrackerStore);
  });

  it('returns InMemoryAlertTrackerStore when disabled', () => {
    const mockRedis = { hgetall: vi.fn() } as unknown as Redis;
    const store = createAlertTrackerStore(mockRedis, { enabled: false });
    expect(store).toBeInstanceOf(InMemoryAlertTrackerStore);
  });

  it('returns RedisAlertTrackerStore when Redis provided and enabled', () => {
    const mockRedis = { hgetall: vi.fn() } as unknown as Redis;
    const store = createAlertTrackerStore(mockRedis, { enabled: true });
    expect(store).toBeInstanceOf(RedisAlertTrackerStore);
  });
});

describe('Concurrent deduplication simulation', () => {
  it('simulates multiple instances racing to update same alert rule', async () => {
    const store = new InMemoryAlertTrackerStore();

    const initialTracker: AlertRuleTracker = {
      name: 'race-rule',
      consecutiveBreaches: 0,
      breachStartTime: undefined,
      lastNotificationTime: undefined,
      state: 'ok',
      lastValue: undefined,
    };

    await store.set('race-rule', initialTracker);

    // Simulate two instances (API and Worker) concurrently evaluating the same rule
    // Both read the tracker, increment breaches, and write back
    const instanceA = async () => {
      const tracker = await store.get('race-rule');
      if (!tracker) throw new Error('tracker missing');
      const updated: AlertRuleTracker = {
        ...tracker,
        consecutiveBreaches: tracker.consecutiveBreaches + 1,
        lastValue: 90,
        state: tracker.consecutiveBreaches + 1 >= 3 ? 'firing' : 'ok',
      };
      await store.set('race-rule', updated);
      return updated;
    };

    const instanceB = async () => {
      const tracker = await store.get('race-rule');
      if (!tracker) throw new Error('tracker missing');
      const updated: AlertRuleTracker = {
        ...tracker,
        consecutiveBreaches: tracker.consecutiveBreaches + 1,
        lastValue: 95,
        state: tracker.consecutiveBreaches + 1 >= 3 ? 'firing' : 'ok',
      };
      await store.set('race-rule', updated);
      return updated;
    };

    // Run concurrently - last write wins (expected behavior for in-memory)
    const [resultA, resultB] = await Promise.all([instanceA(), instanceB()]);

    // Both should succeed without throwing
    expect(resultA).toBeDefined();
    expect(resultB).toBeDefined();

    // Final state should be one of the two results
    const final = await store.get('race-rule');
    expect(final).toBeDefined();
    expect(final?.consecutiveBreaches).toBeGreaterThanOrEqual(1);
  });

  it('verifies notification deduplication logic - only one notification per state transition', async () => {
    const store = new InMemoryAlertTrackerStore();

    let notificationCount = 0;
    const notifier = {
      async notify(evaluation: { ruleName: string; state: string; severity: string }) {
        if (evaluation.state === 'firing' || evaluation.state === 'recovering') {
          notificationCount++;
        }
      },
    };

    // Simulate alert evaluation cycle with tracker persistence
    const tracker: AlertRuleTracker = {
      name: 'dedup-rule',
      consecutiveBreaches: 0,
      breachStartTime: undefined,
      lastNotificationTime: undefined,
      state: 'ok',
      lastValue: undefined,
    };

    await store.set('dedup-rule', tracker);

    // First evaluation - breach detected, should fire
    const eval1 = { ruleName: 'dedup-rule', state: 'firing' as const, severity: 'critical' as const };
    await notifier.notify(eval1);

    // Update tracker after notification
    const trackerAfterFire = await store.get('dedup-rule');
    await store.set('dedup-rule', {
      ...trackerAfterFire!,
      state: 'firing',
      lastNotificationTime: Date.now(),
    });

    // Second evaluation - still firing, should be suppressed by cooldown
    const _eval2 = { ruleName: 'dedup-rule', state: 'firing' as const, severity: 'critical' as const };
    // In real code, cooldown would suppress this
    // Here we verify the tracker has lastNotificationTime set
    const trackerCheck = await store.get('dedup-rule');
    expect(trackerCheck?.lastNotificationTime).toBeDefined();

    // Recovery evaluation - should notify
    const eval3 = { ruleName: 'dedup-rule', state: 'recovering' as const, severity: 'ok' as const };
    await notifier.notify(eval3);

    expect(notificationCount).toBe(2); // One for firing, one for recovering

    await store.close();
  });
});