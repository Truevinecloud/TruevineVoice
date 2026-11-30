/**
 * Historical resource metric retention using Redis lists.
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

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type RedisLike = any;

export class ResourceMetricStore {
  private readonly redis: RedisLike;
  private readonly key: string;
  private readonly maxSamples: number;
  private readonly ttlSeconds: number;

  constructor(redis: RedisLike, options: ResourceMetricStoreOptions = {}) {
    this.redis = redis;
    this.key = options.key ?? 'truevine:resource:metrics';
    this.maxSamples = options.maxSamples ?? 20160;
    this.ttlSeconds = options.ttlSeconds ?? 604800;
  }

  async store(snapshot: ResourceMetricSnapshot): Promise<void> {
    if (!this.redis) return;
    try {
      const json = JSON.stringify(snapshot);
      await this.redis.lpush(this.key, json);
      await this.redis.ltrim(this.key, 0, this.maxSamples - 1);
      await this.redis.expire(this.key, this.ttlSeconds);
    } catch {
      // Redis failure - skip storage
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
  redis: RedisLike,
  options?: ResourceMetricStoreOptions,
): ResourceMetricStore {
  return new ResourceMetricStore(redis, options);
}
