/**
 * Operational metric types shared by the API and worker.
 *
 * These types are dependency-free so any package can reference them without
 * pulling in BullMQ, NestJS, or an HTTP framework.
 *
 * All metrics are read-only snapshots: they are collected for observability,
 * never used to make business decisions. Unavailable metrics are represented
 * as `unknown`, never as zero.
 */

/** Status of a single metric sample. */
export type MetricStatus = 'ok' | 'degraded' | 'unknown';

/** Base shape for every metric sample. */
export interface MetricSample {
  readonly status: MetricStatus;
  /** ISO-8601 timestamp when the sample was taken. */
  readonly timestamp: string;
  /** Human-readable error when status is not `ok`. Safe to log. */
  readonly error?: string;
}

/** Queue depth sample from BullMQ. */
export interface QueueDepthSample extends MetricSample {
  readonly queueName: string;
  /** Number of jobs waiting to be processed. */
  readonly waiting: number | undefined;
  /** Number of jobs currently being processed. */
  readonly active: number | undefined;
  /** Number of jobs delayed for future processing. */
  readonly delayed: number | undefined;
  /** Number of jobs that have failed all retry attempts. */
  readonly failed: number | undefined;
  /** Age in milliseconds of the oldest waiting job, when supported. */
  readonly oldestWaitingAgeMs: number | undefined;
  /** Number of stalled jobs (active but not progressing), when supported. */
  readonly stalled: number | undefined;
  /** Number of jobs that have been retried at least once, when supported. */
  readonly retried: number | undefined;
  /** Total number of retry attempts across all jobs, when supported. */
  readonly totalRetryAttempts: number | undefined;
}

/** A snapshot of all queue metrics collected at one moment. */
export interface QueueMetricsSnapshot {
  readonly timestamp: string;
  readonly queues: Readonly<Record<string, QueueDepthSample>>;
}

/** A snapshot of host resource metrics collected at one moment. */
export interface HostResourceSnapshot {
  readonly timestamp: string;
  readonly cpuPercent: number | undefined;
  readonly memoryTotalBytes: number | undefined;
  readonly memoryFreeBytes: number | undefined;
  readonly memoryUsedBytes: number | undefined;
  readonly diskTotalBytes: number | undefined;
  readonly diskFreeBytes: number | undefined;
}

/** Result of evaluating a metric against a threshold. */
export interface ThresholdResult {
  readonly metric: string;
  readonly value: number | undefined;
  readonly status: MetricStatus;
  readonly severity: 'ok' | 'warning' | 'critical';
  readonly breached: boolean;
}

/** Severity classification for an alert. */
export type AlertSeverity = 'ok' | 'warning' | 'critical';

/** Current state of an alert rule. */
export type AlertState = 'ok' | 'firing' | 'recovering';

/**
 * An alert rule definition. Thresholds are evaluated sequentially: if a value
 * breaches `critical`, severity is `critical`; otherwise if it breaches
 * `warning`, severity is `warning`.
 */
export interface AlertRule {
  readonly name: string;
  readonly metric: string;
  /** Whether the rule breaches above (default) or below its thresholds. */
  readonly comparison?: 'above' | 'below';
  /** Threshold crossed by a warning breach. */
  readonly warningThreshold?: number;
  /** Threshold crossed by a critical breach. */
  readonly criticalThreshold?: number;
  /** Number of consecutive breaches required before firing. */
  readonly consecutiveBreaches?: number;
  /** Minimum duration in ms the breach must be sustained before firing. */
  readonly sustainedForMs?: number;
  /** Cooldown in ms between repeated notifications for the same alert. */
  readonly cooldownMs?: number;
}

/** The result of evaluating a single alert rule against a metric sample. */
export interface AlertEvaluation {
  readonly ruleName: string;
  /** Concrete sample key used for wildcard rules, when applicable. */
  readonly metricKey?: string;
  readonly severity: AlertSeverity;
  readonly state: AlertState;
  readonly value: number | undefined;
  readonly threshold: number | undefined;
  readonly breached: boolean;
  readonly consecutiveBreaches: number;
  readonly suppressed: boolean;
  readonly reason?: string;
  /** Previous severity before this evaluation (for recovery events). */
  readonly previousSeverity?: AlertSeverity;
  /** Resolution information for recovery events. */
  readonly resolutionInfo?: string;
}

/**
 * Default alert rules for observability.
 *
 * These thresholds are starting points for an isolated MVP deployment. They
 * are not activated by default: notification delivery is a no-op until
 * explicitly configured.
 */
export const DEFAULT_ALERT_RULES: Readonly<AlertRule[]> = Object.freeze([
  {
    name: 'queue_depth_high',
    metric: 'queue.waiting',
    warningThreshold: 50,
    criticalThreshold: 100,
    consecutiveBreaches: 2,
    sustainedForMs: 60_000,
    cooldownMs: 300_000,
  },
  {
    name: 'queue_depth_critical',
    // Evaluates queue.failed (failed jobs), NOT queue.waiting (backlog).
    // Failed jobs are evaluated independently of queue depth: a queue can be
    // empty (waiting=0) while still having failed jobs that need attention.
    metric: 'queue.failed',
    warningThreshold: 5,
    criticalThreshold: 10,
    consecutiveBreaches: 1,
    sustainedForMs: 0,
    cooldownMs: 600_000,
  },
  {
    name: 'host_cpu_high',
    metric: 'host.cpuPercent',
    warningThreshold: 75,
    criticalThreshold: 90,
    consecutiveBreaches: 3,
    sustainedForMs: 120_000,
    cooldownMs: 300_000,
  },
  {
    name: 'host_memory_high',
    metric: 'host.memoryUsedPercent',
    warningThreshold: 80,
    criticalThreshold: 90,
    consecutiveBreaches: 3,
    sustainedForMs: 120_000,
    cooldownMs: 300_000,
  },
  {
    name: 'host_disk_low',
    metric: 'host.diskFreePercent',
    comparison: 'below',
    warningThreshold: 20,
    criticalThreshold: 10,
    consecutiveBreaches: 2,
    sustainedForMs: 300_000,
    cooldownMs: 600_000,
  },
  {
    name: 'queue_oldest_waiting_age',
    metric: 'queue.oldestWaitingAgeMs',
    warningThreshold: 300_000,
    criticalThreshold: 900_000,
    consecutiveBreaches: 2,
    sustainedForMs: 60_000,
    cooldownMs: 300_000,
  },
  {
    name: 'provider_failures',
    metric: 'provider.failures',
    warningThreshold: 1,
    criticalThreshold: 5,
    consecutiveBreaches: 1,
    sustainedForMs: 0,
    cooldownMs: 300_000,
  },
  {
    name: 'payment_failures',
    metric: 'payment.failures',
    warningThreshold: 1,
    criticalThreshold: 5,
    consecutiveBreaches: 1,
    sustainedForMs: 0,
    cooldownMs: 300_000,
  },
  // Provider-specific alert rules (apply to all registered providers)
  {
    name: 'provider_unhealthy',
    metric: 'provider.*.health_status',
    warningThreshold: 2, // degraded
    criticalThreshold: 3, // unhealthy
    consecutiveBreaches: 1,
    sustainedForMs: 0,
    cooldownMs: 300_000,
  },
  {
    name: 'provider_low_success_rate',
    metric: 'provider.*.success_rate',
    comparison: 'below',
    warningThreshold: 95, // below 95%
    criticalThreshold: 90, // below 90%
    consecutiveBreaches: 2,
    sustainedForMs: 120_000,
    cooldownMs: 600_000,
  },
  {
    name: 'provider_consecutive_failures',
    metric: 'provider.*.consecutive_failures',
    warningThreshold: 3,
    criticalThreshold: 5,
    consecutiveBreaches: 1,
    sustainedForMs: 0,
    cooldownMs: 300_000,
  },
  {
    name: 'provider_unauthorized_errors',
    metric: 'provider.*.errors.unauthorized',
    warningThreshold: 1,
    criticalThreshold: 5,
    consecutiveBreaches: 1,
    sustainedForMs: 0,
    cooldownMs: 600_000,
  },
  {
    name: 'provider_rate_limited',
    metric: 'provider.*.errors.rate_limited',
    warningThreshold: 10,
    criticalThreshold: 50,
    consecutiveBreaches: 2,
    sustainedForMs: 60_000,
    cooldownMs: 300_000,
  },
  // Queue stalled and retry alert rules
  {
    name: 'queue_stalled_jobs',
    metric: 'queue.stalled',
    warningThreshold: 1,
    criticalThreshold: 5,
    consecutiveBreaches: 1,
    sustainedForMs: 0,
    cooldownMs: 300_000,
  },
  {
    name: 'queue_retry_rate_high',
    metric: 'queue.retried',
    warningThreshold: 10,
    criticalThreshold: 50,
    consecutiveBreaches: 2,
    sustainedForMs: 120_000,
    cooldownMs: 300_000,
  },
  {
    name: 'queue_total_retries_high',
    metric: 'queue.totalRetryAttempts',
    warningThreshold: 50,
    criticalThreshold: 200,
    consecutiveBreaches: 2,
    sustainedForMs: 120_000,
    cooldownMs: 300_000,
  },
  // Payment-specific alert rules
  {
    name: 'payment_low_success_rate',
    metric: 'payment.success_rate',
    comparison: 'below',
    warningThreshold: 95, // below 95%
    criticalThreshold: 90, // below 90%
    consecutiveBreaches: 2,
    sustainedForMs: 120_000,
    cooldownMs: 600_000,
  },
  {
    name: 'payment_consecutive_failures',
    metric: 'payment.consecutive_failures',
    warningThreshold: 3,
    criticalThreshold: 5,
    consecutiveBreaches: 1,
    sustainedForMs: 0,
    cooldownMs: 300_000,
  },
  {
    name: 'payment_callback_verification_failures',
    metric: 'payment.callback_verification_failures',
    warningThreshold: 1,
    criticalThreshold: 5,
    consecutiveBreaches: 1,
    sustainedForMs: 0,
    cooldownMs: 600_000,
  },
  {
    name: 'payment_reconciliation_failures',
    metric: 'payment.reconciliation_failures',
    warningThreshold: 1,
    criticalThreshold: 5,
    consecutiveBreaches: 1,
    sustainedForMs: 0,
    cooldownMs: 600_000,
  },
  {
    name: 'payment_settlement_failures',
    metric: 'payment.settlement_failures',
    warningThreshold: 1,
    criticalThreshold: 5,
    consecutiveBreaches: 1,
    sustainedForMs: 0,
    cooldownMs: 600_000,
  },
] as const);

/**
 * Computes memory used percentage from total and free bytes.
 */
export function memoryUsedPercent(
  totalBytes: number | undefined,
  freeBytes: number | undefined,
): number | undefined {
  if (totalBytes === undefined || freeBytes === undefined || totalBytes <= 0) return undefined;
  return Math.round(((totalBytes - freeBytes) / totalBytes) * 100);
}

/**
 * Computes disk free percentage from total and free bytes.
 */
export function diskFreePercent(
  totalBytes: number | undefined,
  freeBytes: number | undefined,
): number | undefined {
  if (totalBytes === undefined || freeBytes === undefined || totalBytes <= 0) return undefined;
  return Math.round((freeBytes / totalBytes) * 100);
}
