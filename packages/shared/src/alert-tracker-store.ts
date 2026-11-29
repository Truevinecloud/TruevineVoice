/**
 * Redis-backed alert state persistence for multi-instance deduplication.
 *
 * Stores alert rule trackers in Redis so that multiple application instances
 * share alert state and don't send duplicate notifications. Uses Redis hashes
 * with TTL for automatic cleanup.
 */

import type { AlertRuleTracker } from './alert.js';
import {
  buildLogEntry,
  generateCorrelationId,
  serializeLogEntry,
} from './logging.js';

/** Minimal Redis hash surface needed for alert tracker persistence. */
export interface AlertTrackerRedisClient {
  hgetall(key: string): Promise<Record<string, string>>;
  del(key: string): Promise<number>;
  keys(pattern: string): Promise<string[]>;
  pipeline(): AlertTrackerRedisPipeline;
}

/** Minimal Redis pipeline surface needed for alert tracker writes. */
export interface AlertTrackerRedisPipeline {
  hset(key: string, value: Record<string, string>): unknown;
  expire(key: string, seconds: number): unknown;
  exec(): Promise<unknown>;
}

/** Redis key prefix for alert trackers. */
const ALERT_TRACKER_PREFIX = 'alert:tracker:';

/** Default TTL for alert tracker keys (7 days). */
const DEFAULT_TRACKER_TTL_SECONDS = 7 * 24 * 60 * 60;

/**
 * Interface for persisting alert rule trackers.
 */
export interface AlertTrackerStore {
  /** Get a tracker by rule name. */
  get(ruleName: string): Promise<AlertRuleTracker | undefined>;

  /** Set a tracker for a rule name. */
  set(ruleName: string, tracker: AlertRuleTracker): Promise<void>;

  /** Delete a tracker. */
  delete(ruleName: string): Promise<void>;

  /** Get all trackers. */
  getAll(): Promise<Map<string, AlertRuleTracker>>;

  /** Close the store. */
  close(): Promise<void>;
}

/**
 * In-memory alert tracker store (for single-instance or testing).
 */
export class InMemoryAlertTrackerStore implements AlertTrackerStore {
  private readonly trackers = new Map<string, AlertRuleTracker>();

  async get(ruleName: string): Promise<AlertRuleTracker | undefined> {
    return this.trackers.get(ruleName);
  }

  async set(ruleName: string, tracker: AlertRuleTracker): Promise<void> {
    this.trackers.set(ruleName, tracker);
  }

  async delete(ruleName: string): Promise<void> {
    this.trackers.delete(ruleName);
  }

  async getAll(): Promise<Map<string, AlertRuleTracker>> {
    return new Map(this.trackers);
  }

  async close(): Promise<void> {
    this.trackers.clear();
  }
}

/**
 * Redis-backed alert tracker store for multi-instance deployments.
 *
 * Uses Redis hashes to store tracker state with automatic TTL expiration.
 * All operations are best-effort: failures are logged but don't throw,
 * so alert evaluation continues with local state if Redis is unavailable.
 */
export class RedisAlertTrackerStore implements AlertTrackerStore {
  private readonly redis: AlertTrackerRedisClient;
  private readonly prefix: string;
  private readonly ttlSeconds: number;

  constructor(
    redis: AlertTrackerRedisClient,
    options: { prefix?: string; ttlSeconds?: number } = {},
  ) {
    this.redis = redis;
    this.prefix = options.prefix ?? ALERT_TRACKER_PREFIX;
    this.ttlSeconds = options.ttlSeconds ?? DEFAULT_TRACKER_TTL_SECONDS;
  }

  private key(ruleName: string): string {
    return `${this.prefix}${ruleName}`;
  }

  private logFailure(outcome: string, error: unknown): void {
    const entry = buildLogEntry(
      'truevine-voice-observability',
      'warn',
      'Alert tracker operation failed; continuing with local state',
      generateCorrelationId(),
      {
        event: 'alert_tracker',
        outcome,
        reason: error instanceof Error ? error.name : 'unknown_error',
      },
    );
    process.stdout.write(`${serializeLogEntry(entry)}\n`);
  }

  async get(ruleName: string): Promise<AlertRuleTracker | undefined> {
    try {
      const data = await this.redis.hgetall(this.key(ruleName));
      if (!data || Object.keys(data).length === 0) {
        return undefined;
      }
      return this.deserializeTracker(data);
    } catch (error) {
      this.logFailure('read_failed', error);
      return undefined;
    }
  }

  async set(ruleName: string, tracker: AlertRuleTracker): Promise<void> {
    try {
      const serialized = this.serializeTracker(tracker);
      const pipeline = this.redis.pipeline();
      pipeline.hset(this.key(ruleName), serialized);
      pipeline.expire(this.key(ruleName), this.ttlSeconds);
      await pipeline.exec();
    } catch (error) {
      this.logFailure('write_failed', error);
    }
  }

  async delete(ruleName: string): Promise<void> {
    try {
      await this.redis.del(this.key(ruleName));
    } catch (error) {
      this.logFailure('delete_failed', error);
    }
  }

  async getAll(): Promise<Map<string, AlertRuleTracker>> {
    const trackers = new Map<string, AlertRuleTracker>();
    try {
      const keys = await this.redis.keys(`${this.prefix}*`);
      for (const key of keys) {
        const data = await this.redis.hgetall(key);
        if (data && Object.keys(data).length > 0) {
          const ruleName = key.slice(this.prefix.length);
          const tracker = this.deserializeTracker(data);
          trackers.set(ruleName, tracker);
        }
      }
    } catch (error) {
      this.logFailure('read_all_failed', error);
    }
    return trackers;
  }

  async close(): Promise<void> {
    // No persistent connections to close; Redis client is managed externally
  }

  private serializeTracker(tracker: AlertRuleTracker): Record<string, string> {
    return {
      name: tracker.name,
      consecutiveBreaches: String(tracker.consecutiveBreaches),
      breachStartTime: tracker.breachStartTime !== undefined ? String(tracker.breachStartTime) : '',
      lastNotificationTime: tracker.lastNotificationTime !== undefined ? String(tracker.lastNotificationTime) : '',
      state: tracker.state,
      lastValue: tracker.lastValue !== undefined ? String(tracker.lastValue) : '',
    };
  }

  private deserializeTracker(data: Record<string, string>): AlertRuleTracker {
    return {
      name: data.name ?? '',
      consecutiveBreaches: Number(data.consecutiveBreaches) || 0,
      breachStartTime: data.breachStartTime ? Number(data.breachStartTime) : undefined,
      lastNotificationTime: data.lastNotificationTime ? Number(data.lastNotificationTime) : undefined,
      state: data.state as AlertRuleTracker['state'],
      lastValue: data.lastValue ? Number(data.lastValue) : undefined,
    };
  }
}

/**
 * Creates an alert tracker store based on configuration.
 *
 * If Redis is provided and enabled, returns a RedisAlertTrackerStore.
 * Otherwise returns an InMemoryAlertTrackerStore.
 */
export function createAlertTrackerStore(
  redis: AlertTrackerRedisClient | undefined,
  options: { enabled?: boolean; prefix?: string; ttlSeconds?: number } = {},
): AlertTrackerStore {
  const enabled = options.enabled ?? true;
  if (enabled && redis) {
    return new RedisAlertTrackerStore(redis, {
      prefix: options.prefix,
      ttlSeconds: options.ttlSeconds,
    });
  }
  return new InMemoryAlertTrackerStore();
}