import { describe, expect, it, beforeAll, afterAll, beforeEach } from 'vitest';
import { Redis } from 'ioredis';
import { RedisAlertTrackerStore } from './alert-tracker-store.js';
import type { AlertRuleTracker } from './alert.js';

/**
 * Test isolation: Require explicit REDIS_URL for test execution.
 * No localhost fallback - tests must be run against an explicitly configured
 * isolated test Redis instance.
 */
const REDIS_URL = process.env['REDIS_URL'];
if (!REDIS_URL) {
  throw new Error(
    'REDIS_URL environment variable is required for Redis concurrency tests. ' +
    'Set REDIS_URL to an isolated test Redis instance (e.g., redis://test-redis:6379).'
  );
}

/**
 * Test isolation: Use a unique namespace per test run to prevent
 * interference with other developers' test data or production Redis.
 * The namespace includes a random suffix to ensure uniqueness.
 */
const TEST_RUN_ID = `w602-test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

describe('Redis Alert Tracker Concurrency', () => {
  let redis1: Redis;
  let redis2: Redis;
  let store1: RedisAlertTrackerStore;
  let store2: RedisAlertTrackerStore;

  beforeAll(async () => {
    // Fail fast if REDIS_URL points to production
    if (REDIS_URL.includes('production') || REDIS_URL.includes('prod') || REDIS_URL.includes('truevinecloud')) {
      throw new Error('REDIS_URL appears to point to production. Set REDIS_URL to a test instance.');
    }

    redis1 = new Redis(REDIS_URL, {
      maxRetriesPerRequest: 3,
      retryStrategy: (times) => times > 3 ? null : Math.min(times * 100, 2000),
      connectTimeout: 10000,
      lazyConnect: true,
    });
    redis2 = new Redis(REDIS_URL, {
      maxRetriesPerRequest: 3,
      retryStrategy: (times) => times > 3 ? null : Math.min(times * 100, 2000),
      connectTimeout: 10000,
      lazyConnect: true,
    });

    // Verify connectivity before starting tests
    try {
      await Promise.all([redis1.connect(), redis2.connect()]);
      await Promise.all([redis1.ping(), redis2.ping()]);
    } catch (error) {
      await Promise.all([redis1.quit(), redis2.quit()]);
      throw new Error(
        `Failed to connect to Redis at ${REDIS_URL}: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      );
    }

    store1 = new RedisAlertTrackerStore(redis1, { prefix: `test:${TEST_RUN_ID}:alert:tracker:`, ttlSeconds: 60 });
    store2 = new RedisAlertTrackerStore(redis2, { prefix: `test:${TEST_RUN_ID}:alert:tracker:`, ttlSeconds: 60 });
  });

  afterAll(async () => {
    // Clean up only keys created by THIS test run using the unique namespace
    try {
      const keys1 = await redis1.keys(`test:${TEST_RUN_ID}:alert:*`);
      if (keys1.length > 0) { for (const k of keys1) await redis1.del(k); }
      const keys2 = await redis2.keys(`test:${TEST_RUN_ID}:alert:*`);
      if (keys2.length > 0) { for (const k of keys2) await redis2.del(k); }
    } finally {
      await redis1.quit();
      await redis2.quit();
    }
  });

  beforeEach(async () => {
    // Additional cleanup between tests to ensure isolation
    const keys1 = await redis1.keys(`test:${TEST_RUN_ID}:alert:*`);
    if (keys1.length > 0) { for (const k of keys1) await redis1.del(k); }
    const keys2 = await redis2.keys(`test:${TEST_RUN_ID}:alert:*`);
    if (keys2.length > 0) { for (const k of keys2) await redis2.del(k); }
  });

  it('only one process acquires notification ownership for the same alert', async () => {
    const ruleName = `test-rule-${Date.now()}`;
    const claimId1 = 'instance-1';
    const claimId2 = 'instance-2';

    const [result1, result2] = await Promise.all([
      store1.tryClaim(ruleName, claimId1, 5000),
      store2.tryClaim(ruleName, claimId2, 5000),
    ]);

    // Exactly one should succeed
    expect(result1 !== result2).toBe(true);
    expect(result1 || result2).toBe(true);
  });

  it('independent alert rules do not block each other', async () => {
    const rule1 = `rule-a-${Date.now()}`;
    const rule2 = `rule-b-${Date.now()}`;

    const [claim1, claim2] = await Promise.all([
      store1.tryClaim(rule1, 'instance-1', 5000),
      store2.tryClaim(rule2, 'instance-2', 5000),
    ]);

    expect(claim1).toBe(true);
    expect(claim2).toBe(true);
  });

  it('expired claims can be safely recovered', async () => {
    const ruleName = `expired-rule-${Date.now()}`
    const claimId1 = 'instance-1';

    const first = await store1.tryClaim(ruleName, claimId1, 1000);
    expect(first).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 1500));

    // Wait for expiry
    await new Promise((resolve) => setTimeout(resolve, 500));

    // Another instance should be able to claim
    const second = await store2.tryClaim(ruleName, 'instance-2', 5000);
    expect(second).toBe(true);
  });

  it('stale claim owners cannot release newer claims', async () => {
    const ruleName = `stale-rule-${Date.now()}`
    // Instance 1 claims with short TTL
    const first = await store1.tryClaim(ruleName, 'instance-1', 1000);
    expect(first).toBe(true);

    // Wait for expiry
    await new Promise((resolve) => setTimeout(resolve, 1500));

    // Instance 2 claims after expiry
    const second = await store2.tryClaim(ruleName, 'instance-2', 5000);
    expect(second).toBe(true);

    // Stale owner (instance-1) tries to release (should not release instance-2's claim)
    await store1.releaseClaim(ruleName, 'instance-1');

    // Instance 2's claim should still be active
    const canClaim = await store1.tryClaim(ruleName, 'instance-3', 5000);
    expect(canClaim).toBe(false);
  });

  it('tracker state persists and is readable across instances', async () => {
    const ruleName = 'tracker-rule-' + Date.now();
    const tracker: AlertRuleTracker = {
      name: ruleName,
      consecutiveBreaches: 3,
      breachStartTime: Date.now(),
      lastNotificationTime: Date.now(),
      state: 'firing',
      lastValue: 42,
      lastSeverity: 'critical',
    };

    await store1.set(ruleName, tracker);
    const retrieved = await store2.get(ruleName);

    expect(retrieved).toBeDefined();
    expect(retrieved?.consecutiveBreaches).toBe(3);
    expect(retrieved?.state).toBe('firing');
    expect(retrieved?.lastValue).toBe(42);
    expect(retrieved?.lastSeverity).toBe('critical');
  });

  it('existing serialized tracker records remain readable', async () => {
    const ruleName = 'legacy-rule-' + Date.now();
    // Write in old format (direct fields, no 'data' wrapper)
    await redis1.hset(`test:${TEST_RUN_ID}:alert:tracker:` + ruleName, {
      name: ruleName,
      consecutiveBreaches: '2',
      breachStartTime: String(Date.now()),
      lastNotificationTime: '',
      state: 'firing',
      lastValue: '10',
      lastSeverity: 'warning',
    });

    const retrieved = await store2.get(ruleName);
    expect(retrieved).toBeDefined();
    expect(retrieved?.consecutiveBreaches).toBe(2);
    expect(retrieved?.state).toBe('firing');
  });
});