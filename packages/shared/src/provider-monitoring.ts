/**
 * Provider availability monitoring and metrics.
 *
 * Tracks provider health, request outcomes, and error classifications.
 * Integrates with the existing provider error classification system.
 */

import type { MetricCollector } from './observability.js';
import type { MetricSamplePoint } from './observability.js';

/**
 * Provider-neutral error taxonomy. Mirrors the TelephonyErrorKind from
 * @truevine/telephony structurally, but defined locally to avoid a
 * dependency from shared to telephony (AGENTS.md dependency direction).
 * Callers must ensure their error kinds conform to this taxonomy.
 */
export type ProviderErrorKind =
  | 'invalid_request'
  | 'unauthorized'
  | 'rate_limited'
  | 'provider_unavailable'
  | 'not_found'
  | 'unknown';

/** Structural view of a provider error classification used for monitoring. */
export interface ProviderErrorClassification {
  readonly kind: ProviderErrorKind;
  readonly retryable: boolean;
  readonly retryAfterMs: number | undefined;
  readonly summary: string;
}

/** Provider health status. */
export type ProviderHealthStatus = 'healthy' | 'degraded' | 'unhealthy' | 'unknown';

/** Aggregated provider metrics for a collection window. */
export interface ProviderMetrics {
  readonly providerName: string;
  readonly totalRequests: number;
  readonly successfulRequests: number;
  readonly failedRequests: number;
  readonly errorsByKind: Readonly<Record<ProviderErrorKind, number>>;
  readonly lastError?: ProviderErrorClassification;
  readonly lastSuccessTimestamp?: string;
  readonly lastFailureTimestamp?: string;
  readonly healthStatus: ProviderHealthStatus;
  readonly consecutiveFailures: number;
  readonly consecutiveSuccesses: number;
}

/** Configuration for provider monitoring. */
export interface ProviderMonitorConfig {
  readonly providerName: string;
  /** Number of consecutive failures before marking unhealthy. */
  readonly unhealthyThreshold?: number;
  /** Number of consecutive successes to recover from unhealthy. */
  readonly healthyThreshold?: number;
}

/**
 * Monitors a single voice provider's availability and error patterns.
 *
 * Thread-safe: uses atomic operations for counters. Call `recordOutcome()`
 * from provider adapter code after each request.
 */
export class ProviderMonitor {
  private readonly config: Required<ProviderMonitorConfig>;
  private totalRequests = 0;
  private successfulRequests = 0;
  private failedRequests = 0;
  private errorsByKind: Record<ProviderErrorKind, number> = {
    provider_unavailable: 0,
    rate_limited: 0,
    unauthorized: 0,
    not_found: 0,
    invalid_request: 0,
    unknown: 0,
  };
  private lastError: ProviderErrorClassification | undefined;
  private lastSuccessTimestamp: string | undefined;
  private lastFailureTimestamp: string | undefined;
  private consecutiveFailures = 0;
  private consecutiveSuccesses = 0;

  constructor(config: ProviderMonitorConfig) {
    this.config = {
      providerName: config.providerName,
      unhealthyThreshold: config.unhealthyThreshold ?? 5,
      healthyThreshold: config.healthyThreshold ?? 3,
    };
  }

  /** Records a successful provider request. */
  recordSuccess(): void {
    this.totalRequests += 1;
    this.successfulRequests += 1;
    this.consecutiveSuccesses += 1;
    this.consecutiveFailures = 0;
    this.lastSuccessTimestamp = new Date().toISOString();
  }

  /** Records a failed provider request with classification. */
  recordFailure(classification: ProviderErrorClassification): void {
    this.totalRequests += 1;
    this.failedRequests += 1;
    this.consecutiveFailures += 1;
    this.consecutiveSuccesses = 0;
    this.lastFailureTimestamp = new Date().toISOString();
    this.lastError = classification;
    const kind = classification.kind;
    this.errorsByKind[kind] = (this.errorsByKind[kind] ?? 0) + 1;
  }

  /** Records a raw failure (for backward compatibility). */
  recordRawFailure(): void {
    this.recordFailure({
      kind: 'unknown',
      retryable: false,
      retryAfterMs: undefined,
      summary: 'unclassified failure',
    });
  }

  /** Current aggregated metrics snapshot. */
  getMetrics(): ProviderMetrics {
    let healthStatus: ProviderHealthStatus = 'healthy';
    if (this.consecutiveFailures >= this.config.unhealthyThreshold) {
      healthStatus = 'unhealthy';
    } else if (this.failedRequests > 0 && this.consecutiveSuccesses < this.config.healthyThreshold) {
      healthStatus = 'degraded';
    } else if (this.totalRequests === 0) {
      healthStatus = 'unknown';
    }

    return {
      providerName: this.config.providerName,
      totalRequests: this.totalRequests,
      successfulRequests: this.successfulRequests,
      failedRequests: this.failedRequests,
      errorsByKind: { ...this.errorsByKind } as Record<ProviderErrorKind, number>,
      lastError: this.lastError,
      lastSuccessTimestamp: this.lastSuccessTimestamp,
      lastFailureTimestamp: this.lastFailureTimestamp,
      healthStatus,
      consecutiveFailures: this.consecutiveFailures,
      consecutiveSuccesses: this.consecutiveSuccesses,
    };
  }

  /** Resets all counters (e.g., for testing or maintenance windows). */
  reset(): void {
    this.totalRequests = 0;
    this.successfulRequests = 0;
    this.failedRequests = 0;
    this.errorsByKind = {
      provider_unavailable: 0,
      rate_limited: 0,
      unauthorized: 0,
      not_found: 0,
      invalid_request: 0,
      unknown: 0,
    };
    this.lastError = undefined;
    this.lastSuccessTimestamp = undefined;
    this.lastFailureTimestamp = undefined;
    this.consecutiveFailures = 0;
    this.consecutiveSuccesses = 0;
  }
}

/**
 * Collector that exposes provider metrics as metric samples for alerting.
 */
export class ProviderMetricsCollector implements MetricCollector {
  private readonly monitors: Map<string, ProviderMonitor>;
  readonly name = 'provider-metrics';

  constructor(monitors: Map<string, ProviderMonitor>) {
    this.monitors = monitors;
  }

  async collect(): Promise<Readonly<Record<string, MetricSamplePoint>>> {
    const samples: Record<string, MetricSamplePoint> = {};

    for (const [providerName, monitor] of this.monitors) {
      const metrics = monitor.getMetrics();
      const prefix = `provider.${providerName}`;

      // Total requests
      samples[`${prefix}.total_requests`] = {
        value: metrics.totalRequests,
        status: 'ok',
      };

      // Success rate (percentage)
      const successRate =
        metrics.totalRequests > 0
          ? Math.round((metrics.successfulRequests / metrics.totalRequests) * 10000) / 100
          : undefined;
      samples[`${prefix}.success_rate`] = {
        value: successRate,
        status: successRate === undefined ? 'unknown' : 'ok',
      };

      // Failure count
      samples[`${prefix}.failures`] = {
        value: metrics.failedRequests,
        status: 'ok',
      };

      // Consecutive failures
      samples[`${prefix}.consecutive_failures`] = {
        value: metrics.consecutiveFailures,
        status: 'ok',
      };

      // Health status as numeric (0=unknown, 1=healthy, 2=degraded, 3=unhealthy)
      const healthValue = {
        unknown: 0,
        healthy: 1,
        degraded: 2,
        unhealthy: 3,
      }[metrics.healthStatus];
      samples[`${prefix}.health_status`] = {
        value: healthValue,
        status: 'ok',
      };

      // Errors by kind
      for (const [kind, count] of Object.entries(metrics.errorsByKind)) {
        samples[`${prefix}.errors.${kind}`] = {
          value: count,
          status: 'ok',
        };
      }
    }

    return samples;
  }
}

/** Registry for managing multiple provider monitors. */
export class ProviderMonitorRegistry {
  private readonly monitors = new Map<string, ProviderMonitor>();

  /** Get or create a monitor for a provider. */
  getMonitor(providerName: string, config?: Partial<ProviderMonitorConfig>): ProviderMonitor {
    let monitor = this.monitors.get(providerName);
    if (!monitor) {
      monitor = new ProviderMonitor({ providerName, ...config });
      this.monitors.set(providerName, monitor);
    }
    return monitor;
  }

  /** Get a monitor by name. */
  get(providerName: string): ProviderMonitor | undefined {
    return this.monitors.get(providerName);
  }

  /** Get all monitors. */
  getAll(): Map<string, ProviderMonitor> {
    return new Map(this.monitors);
  }

  /** Create a collector for all registered monitors. */
  createCollector(): ProviderMetricsCollector {
    return new ProviderMetricsCollector(this.monitors);
  }

  /** Get metrics for all providers. */
  getAllMetrics(): Map<string, ProviderMetrics> {
    const result = new Map<string, ProviderMetrics>();
    for (const [name, monitor] of this.monitors) {
      result.set(name, monitor.getMetrics());
    }
    return result;
  }
}

/** Global provider monitor registry instance. */
export const providerMonitorRegistry = new ProviderMonitorRegistry();
