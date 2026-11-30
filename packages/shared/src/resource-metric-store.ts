/**
 * Historical resource metric retention using Redis lists.
 *
 * Stores compact resource snapshots as JSON strings in a Redis list
 * with automatic TTL-based expiration. Uses standard Redis commands
 * (LPUSH, LTRIM, EXPIRE) — no Redis modules required.
 */

export interface ResourceMetricSnapshot {
  readonly timestamp: string;
  readonly samples: Record<string, { value: number | undefined; status: string }>;
}

export interface ResourceMetricStoreOptions {
  readonly key?: string;
  readonly maxSamples?: number;
  readonly ttlSeconds?: number;
}

export class ResourceMetricStore {
  private readonly redis: any;
  private readonly key: string;
  private readonly maxSamples: number;
  private readonly ttlSeconds: number;

  constructor(redis: any, options: ResourceMetricStoreOptions = {}) {
    this.redis = redis;
    this.key = options.key ?? 'truevine:resource:metrics';
    this.maxSamples = options.maxSamples ?? 20160; // 7 days at 30s intervals
    this.ttlSeconds = options.ttlSeconds ?? 604800; // 7 days
  }

  async store(snapshot: ResourceMetricSnapshot): Promise<void> {
    if (!this.redis) return;
    try {
      const json = JSON.stringify(snapshot);
      await this.redis.lpush(this.key, json);
      await this.redis.ltrim(this.key, 0, this.maxSamples - 1);
      await this.redis.expire(this.key, this.ttlSeconds);
    } catch {
      // Redis failure — skip storage (fail-open)
    }
  }

  async getHistory(limit = 100, offset = 0): Promise<ResourceMetricSnapshot[]> {
    if (!this.redis) return [];
    try {
      const raw = await this.redis.lrange(this.key, offset, offset + limit - 1);
      if (!raw || !Array.isArray(raw)) return [];
      return raw
        .map((entry: string) => {
          try {
            return JSON.parse(entry) as ResourceMetricSnapshot;
          } catch {
            return null;
          }
        })
        .filter((s: ResourceMetricSnapshot | null): s is ResourceMetricSnapshot => s !== null);
    } catch {
      return [];
    }
  }

  async count(): Promise<number> {
    if (!this.redis) return 0;
    try {
      return await this.redis.llen(this.key);
    } catch {
      return 0;
    }
  }

  async clear(): Promise<void> {
    if (!this.redis) return;
    try {
      await this.redis.del(this.key);
    } catch {
      // ignore
    }
  }
}

export function createResourceMetricStore(
  redis: any,
  options?: ResourceMetricStoreOptions,
): ResourceMetricStore {
  return new ResourceMetricStore(redis, options);
}
