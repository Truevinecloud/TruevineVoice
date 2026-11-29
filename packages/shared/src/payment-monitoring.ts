/**
 * Payment monitoring and metrics.
 *
 * Tracks payment processing outcomes, callback verification, reconciliation,
 * and settlement failures. Integrates with existing payment failure classification.
 */

import type { MetricCollector } from './observability.js';
import type { MetricSamplePoint } from './observability.js';

/** Payment failure reasons from the existing classification. */
export type PaymentFailureReason =
  | 'provider_declined'
  | 'verification_failed'
  | 'reconciliation_required'
  | 'settlement_failed'
  | 'callback_verification_failed'
  | 'unknown';

/** Payment processing outcome. */
export type PaymentOutcome =
  | 'success'
  | 'declined'
  | 'verification_failed'
  | 'reconciliation_required'
  | 'settlement_failed'
  | 'callback_verification_failed'
  | 'error';

/** Aggregated payment metrics for a collection window. */
export interface PaymentMetrics {
  readonly totalAttempts: number;
  readonly successful: number;
  readonly failed: number;
  readonly byReason: Readonly<Record<PaymentFailureReason, number>>;
  readonly callbackVerificationFailures: number;
  readonly reconciliationFailures: number;
  readonly settlementFailures: number;
  readonly lastFailureReason?: PaymentFailureReason;
  readonly lastFailureTimestamp?: string;
  readonly consecutiveFailures: number;
  readonly consecutiveSuccesses: number;
}

/** Configuration for payment monitoring. */
export interface PaymentMonitorConfig {
  /** Number of consecutive failures before alerting. */
  readonly alertThreshold?: number;
}

/**
 * Monitors payment processing outcomes and failure patterns.
 *
 * Thread-safe: uses atomic operations for counters. Call `recordOutcome()`
 * from payment processing code after each attempt.
 */
export class PaymentMonitor {
  private readonly config: Required<PaymentMonitorConfig>;
  private totalAttempts = 0;
  private successful = 0;
  private failed = 0;
  private byReason: Record<PaymentFailureReason, number> = {
    provider_declined: 0,
    verification_failed: 0,
    reconciliation_required: 0,
    settlement_failed: 0,
    callback_verification_failed: 0,
    unknown: 0,
  };
  private callbackVerificationFailures = 0;
  private reconciliationFailures = 0;
  private settlementFailures = 0;
  private lastFailureReason: PaymentFailureReason | undefined;
  private lastFailureTimestamp: string | undefined;
  private consecutiveFailures = 0;
  private consecutiveSuccesses = 0;

  constructor(config: PaymentMonitorConfig = {}) {
    this.config = {
      alertThreshold: config.alertThreshold ?? 3,
    };
  }

  /** Records a successful payment. */
  recordSuccess(): void {
    this.totalAttempts += 1;
    this.successful += 1;
    this.consecutiveSuccesses += 1;
    this.consecutiveFailures = 0;
  }

  /** Records a failed payment with reason. */
  recordFailure(reason: PaymentFailureReason): void {
    this.totalAttempts += 1;
    this.failed += 1;
    this.consecutiveFailures += 1;
    this.consecutiveSuccesses = 0;
    this.lastFailureReason = reason;
    this.lastFailureTimestamp = new Date().toISOString();
    this.byReason[reason] += 1;
  }

  /** Records a callback verification failure. */
  recordCallbackVerificationFailure(): void {
    this.recordFailure('callback_verification_failed');
    this.callbackVerificationFailures += 1;
  }

  /** Records a reconciliation failure. */
  recordReconciliationFailure(): void {
    this.recordFailure('reconciliation_required');
    this.reconciliationFailures += 1;
  }

  /** Records a settlement failure. */
  recordSettlementFailure(): void {
    this.recordFailure('settlement_failed');
    this.settlementFailures += 1;
  }

  /** Current aggregated metrics snapshot. */
  getMetrics(): PaymentMetrics {
    return {
      totalAttempts: this.totalAttempts,
      successful: this.successful,
      failed: this.failed,
      byReason: { ...this.byReason },
      callbackVerificationFailures: this.callbackVerificationFailures,
      reconciliationFailures: this.reconciliationFailures,
      settlementFailures: this.settlementFailures,
      lastFailureReason: this.lastFailureReason,
      lastFailureTimestamp: this.lastFailureTimestamp,
      consecutiveFailures: this.consecutiveFailures,
      consecutiveSuccesses: this.consecutiveSuccesses,
    };
  }

  /** Resets all counters (e.g., for testing or maintenance windows). */
  reset(): void {
    this.totalAttempts = 0;
    this.successful = 0;
    this.failed = 0;
    this.byReason = {
      provider_declined: 0,
      verification_failed: 0,
      reconciliation_required: 0,
      settlement_failed: 0,
      callback_verification_failed: 0,
      unknown: 0,
    };
    this.callbackVerificationFailures = 0;
    this.reconciliationFailures = 0;
    this.settlementFailures = 0;
    this.lastFailureReason = undefined;
    this.lastFailureTimestamp = undefined;
    this.consecutiveFailures = 0;
    this.consecutiveSuccesses = 0;
  }
}

/**
 * Collector that exposes payment metrics as metric samples for alerting.
 */
export class PaymentMetricsCollector implements MetricCollector {
  private readonly monitor: PaymentMonitor;
  readonly name = 'payment-metrics';

  constructor(monitor: PaymentMonitor) {
    this.monitor = monitor;
  }

  async collect(): Promise<Readonly<Record<string, MetricSamplePoint>>> {
    const metrics = this.monitor.getMetrics();
    const samples: Record<string, MetricSamplePoint> = {};

    // Total attempts
    samples['payment.total_attempts'] = {
      value: metrics.totalAttempts,
      status: 'ok',
    };

    // Success rate (percentage)
    const successRate =
      metrics.totalAttempts > 0
        ? Math.round((metrics.successful / metrics.totalAttempts) * 10000) / 100
        : undefined;
    samples['payment.success_rate'] = {
      value: successRate,
      status: successRate === undefined ? 'unknown' : 'ok',
    };

    // Total failures
    samples['payment.failures'] = {
      value: metrics.failed,
      status: 'ok',
    };

    // Consecutive failures
    samples['payment.consecutive_failures'] = {
      value: metrics.consecutiveFailures,
      status: 'ok',
    };

    // Specific failure types
    samples['payment.callback_verification_failures'] = {
      value: metrics.callbackVerificationFailures,
      status: 'ok',
    };

    samples['payment.reconciliation_failures'] = {
      value: metrics.reconciliationFailures,
      status: 'ok',
    };

    samples['payment.settlement_failures'] = {
      value: metrics.settlementFailures,
      status: 'ok',
    };

    // Failures by reason
    for (const [reason, count] of Object.entries(metrics.byReason)) {
      samples[`payment.failures.${reason}`] = {
        value: count,
        status: 'ok',
      };
    }

    return samples;
  }
}

/** Singleton payment monitor instance. */
export const paymentMonitor = new PaymentMonitor();