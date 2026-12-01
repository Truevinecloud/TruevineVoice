/**
 * Redis-backed alert state persistence for multi-instance deduplication.
 *
 * Stores alert rule trackers in Redis so that multiple application instances
 * share alert state and don't send duplicate notifications. Uses Redis hashes
 * with TTL for automatic cleanup.
 */

import type { AlertRuleTracker } from './alert.js';
import type { AlertSeverity } from './metrics.js';
import {
  buildLogEntry,
  generateCorrelationId,
  serializeLogEntry,
  type StructuredLogger,
  consoleStructuredLogger,
} from './logging.js';

/** Minimal Redis hash surface needed for alert tracker persistence. */
export interface AlertTrackerRedisClient {
  hgetall(key: string): Promise<Record<string, string>>;
  del(key: string): Promise<number>;
  keys(pattern: string): Promise<string[]>;
  pipeline(): AlertTrackerRedisPipeline;
  set(key: string, value: string, ...args: (string | number)[]): Promise<string | null>;
  eval(script: string, numKeys: number, ...args: (string | number)[]): Promise<unknown>;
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

  /**
   * Atomically attempt to claim notification ownership for a rule.
   * Returns true if this instance acquired the claim, false otherwise.
   * Claims expire after the specified TTL to allow stale claim recovery.
   */
  tryClaim(ruleName: string, claimId: string, ttlMs: number): Promise<boolean>;

  /**
   * Release a previously acquired notification claim.
   * Only releases if the claim ID matches (prevents stale owners from
   * releasing newer claims).
   */
  releaseClaim(ruleName: string, claimId: string): Promise<void>;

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

  private readonly claims = new Map<string, { claimId: string; expiresAt: number }>();

  async tryClaim(ruleName: string, claimId: string, ttlMs: number): Promise<boolean> {
    const now = Date.now();
    const existing = this.claims.get(ruleName);
    if (existing && existing.expiresAt > now && existing.claimId !== claimId) {
      return false;
    }
    this.claims.set(ruleName, { claimId, expiresAt: now + ttlMs });
    return true;
  }

  async releaseClaim(ruleName: string, claimId: string): Promise<void> {
    const existing = this.claims.get(ruleName);
    if (existing && existing.claimId === claimId) {
      this.claims.delete(ruleName);
    }
  }

  async close(): Promise<void> {
    this.trackers.clear();
    this.claims.clear();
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
  /** Default TTL for alert tracker keys (7 days). */
  private readonly ttlSeconds: number;
  /** Redis key prefix for notification claims. */
  private readonly claimPrefix: string;
  /** Structured logger for diagnostic output. */
  private readonly logger: StructuredLogger;

  constructor(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
    redis: any,
    options: { prefix?: string; ttlSeconds?: number; claimPrefix?: string; logger?: StructuredLogger } = {},
  ) {
    this.redis = redis as AlertTrackerRedisClient;
    this.prefix = options.prefix ?? ALERT_TRACKER_PREFIX;
    this.ttlSeconds = options.ttlSeconds ?? DEFAULT_TRACKER_TTL_SECONDS;
    this.claimPrefix = options.claimPrefix ?? 'alert:claim:';
    this.logger = options.logger ?? consoleStructuredLogger;
  }

  private claimKey(ruleName: string): string {
    return `${this.claimPrefix}${ruleName}`;
  }

  async tryClaim(ruleName: string, claimId: string, ttlMs: number): Promise<boolean> {
    try {
      // Atomic SET NX EX: only succeeds if the key doesn't exist
      // TTL is in seconds, so convert ms to seconds (minimum 1 second)
      const ttlSeconds = Math.max(1, Math.ceil(ttlMs / 1000));
      const result = await this.redis.set(
        this.claimKey(ruleName),
        claimId,
        'NX',
        'EX',
        ttlSeconds,
      );
      return result === 'OK';
    } catch (_error) {
      // On Redis failure, allow the operation to proceed (fail-open for availability)
      return true;
    }
  }

  async releaseClaim(ruleName: string, claimId: string): Promise<void> {
    try {
      // Only delete if the claim ID matches (prevents stale owners from
      // releasing newer claims)
      await this.redis.eval(
        `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end`,
        1,
        this.claimKey(ruleName),
        claimId,
      );
    } catch (_error) {
      // ignore
    }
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
      // Handle both old format (direct fields) and new format (JSON in 'data' field)
      if (data.data) {
        const parsed = JSON.parse(data.data) as Record<string, string>;
        return this.deserializeTracker(parsed);
      }
      return this.deserializeTracker(data);
    } catch (_error) {
      this.logFailure('read_failed', _error);
      return undefined;
    }
  }

  async set(ruleName: string, tracker: AlertRuleTracker): Promise<void> {
    try {
      const serialized = this.serializeTracker(tracker);
      const json = JSON.stringify(serialized);
      // Atomic set using Lua script: sets all fields and TTL in a single operation
      // This prevents partial writes and ensures TTL is always set
      await this.redis.eval(
        `redis.call('DEL', KEYS[1]); redis.call('HSET', KEYS[1], 'data', ARGV[1]); redis.call('EXPIRE', KEYS[1], ARGV[2]); return 'OK'`,
        1,
        this.key(ruleName),
        json,
        String(this.ttlSeconds),
      );
    } catch (_error) {
      this.logFailure('write_failed', _error);
    }
  }

  async delete(ruleName: string): Promise<void> {
    try {
      await this.redis.del(this.key(ruleName));
    } catch (_error) {
      this.logFailure('delete_failed', _error);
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
          // Handle both old format and new format
          let tracker: AlertRuleTracker;
          if (data.data) {
            const parsed = JSON.parse(data.data) as Record<string, string>;
            tracker = this.deserializeTracker(parsed);
          } else {
            tracker = this.deserializeTracker(data);
          }
          trackers.set(ruleName, tracker);
        }
      }
    } catch (_error) {
      this.logFailure('read_all_failed', _error);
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
      lastSeverity: tracker.lastSeverity,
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
      lastSeverity: (data.lastSeverity as AlertSeverity) ?? 'ok',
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
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  redis: any,
  options: { enabled?: boolean; prefix?: string; ttlSeconds?: number; logger?: StructuredLogger } = {},
): AlertTrackerStore {
  const enabled = options.enabled ?? true;
  if (enabled && redis) {
    return new RedisAlertTrackerStore(redis, {
      prefix: options.prefix,
      ttlSeconds: options.ttlSeconds,
      logger: options.logger,
    });
  }
  return new InMemoryAlertTrackerStore();
}



