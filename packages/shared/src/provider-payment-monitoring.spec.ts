import { describe, expect, it, beforeEach } from 'vitest';
import { ProviderMonitor, ProviderMonitorRegistry } from './provider-monitoring.js';
import { PaymentMonitor, PaymentMetricsCollector } from './payment-monitoring.js';
import type { ProviderErrorClassification } from '@truevine/telephony';

describe('ProviderMonitor - real event recording', () => {
  let monitor: ProviderMonitor;

  beforeEach(() => {
    monitor = new ProviderMonitor({ providerName: 'africas-talking', unhealthyThreshold: 3, healthyThreshold: 2 });
  });

  it('records successful provider requests', () => {
    monitor.recordSuccess();
    monitor.recordSuccess();

    const metrics = monitor.getMetrics();

    expect(metrics.totalRequests).toBe(2);
    expect(metrics.successfulRequests).toBe(2);
    expect(metrics.failedRequests).toBe(0);
    expect(metrics.consecutiveSuccesses).toBe(2);
    expect(metrics.consecutiveFailures).toBe(0);
    expect(metrics.healthStatus).toBe('healthy');
    expect(metrics.lastSuccessTimestamp).toBeDefined();
  });

  it('records failed provider requests with classification', () => {
    const classification: ProviderErrorClassification = {
      kind: 'rate_limited',
      retryable: true,
      retryAfterMs: 5000,
      summary: 'Rate limit exceeded',
    };

    monitor.recordFailure(classification);

    const metrics = monitor.getMetrics();

    expect(metrics.totalRequests).toBe(1);
    expect(metrics.failedRequests).toBe(1);
    expect(metrics.errorsByKind.rate_limited).toBe(1);
    expect(metrics.consecutiveFailures).toBe(1);
    expect(metrics.lastError).toEqual(classification);
    expect(metrics.lastFailureTimestamp).toBeDefined();
  });

  it('tracks health status transitions: healthy -> degraded -> unhealthy -> healthy', () => {
    // Start healthy
    monitor.recordSuccess();
    monitor.recordSuccess();
    expect(monitor.getMetrics().healthStatus).toBe('healthy');

    // One failure - degraded (has failures, no consecutive successes)
    monitor.recordFailure({ kind: 'provider_unavailable', retryable: false, retryAfterMs: undefined, summary: 'down' });
    expect(monitor.getMetrics().healthStatus).toBe('degraded');

    // Second failure - still degraded
    monitor.recordFailure({ kind: 'provider_unavailable', retryable: false, retryAfterMs: undefined, summary: 'down' });
    expect(monitor.getMetrics().healthStatus).toBe('degraded');

    // Third failure - becomes unhealthy (threshold is 3)
    monitor.recordFailure({ kind: 'provider_unavailable', retryable: false, retryAfterMs: undefined, summary: 'down' });
    expect(monitor.getMetrics().healthStatus).toBe('unhealthy');
    expect(monitor.getMetrics().consecutiveFailures).toBe(3);

    // One success - degraded (consecutiveFailures reset, but not enough consecutive successes)
    monitor.recordSuccess();
    expect(monitor.getMetrics().healthStatus).toBe('degraded');

    // Second success - healthy (consecutiveSuccesses >= healthyThreshold)
    monitor.recordSuccess();
    expect(monitor.getMetrics().healthStatus).toBe('healthy');
    expect(monitor.getMetrics().consecutiveSuccesses).toBe(2);
  });

  it('records multiple error kinds separately', () => {
    monitor.recordFailure({ kind: 'rate_limited', retryable: true, retryAfterMs: 1000, summary: 'rate limited' });
    monitor.recordFailure({ kind: 'rate_limited', retryable: true, retryAfterMs: 1000, summary: 'rate limited' });
    monitor.recordFailure({ kind: 'unauthorized', retryable: false, retryAfterMs: undefined, summary: 'auth failed' });
    monitor.recordFailure({ kind: 'unknown', retryable: false, retryAfterMs: undefined, summary: 'unknown error' });

    const metrics = monitor.getMetrics();

    expect(metrics.errorsByKind.rate_limited).toBe(2);
    expect(metrics.errorsByKind.unauthorized).toBe(1);
    expect(metrics.errorsByKind.unknown).toBe(1);
    expect(metrics.errorsByKind.provider_unavailable).toBe(0);
  });

  it('calculates success rate correctly', () => {
    monitor.recordSuccess();
    monitor.recordSuccess();
    monitor.recordSuccess();
    monitor.recordFailure({ kind: 'unknown', retryable: false, retryAfterMs: undefined, summary: 'error' });

    const metrics = monitor.getMetrics();
    expect(metrics.totalRequests).toBe(4);
    expect(metrics.successfulRequests).toBe(3);
    expect(metrics.failedRequests).toBe(1);
  });

  it('resets all counters', () => {
    monitor.recordSuccess();
    monitor.recordFailure({ kind: 'unknown', retryable: false, retryAfterMs: undefined, summary: 'error' });

    monitor.reset();

    const metrics = monitor.getMetrics();
    expect(metrics.totalRequests).toBe(0);
    expect(metrics.successfulRequests).toBe(0);
    expect(metrics.failedRequests).toBe(0);
    expect(metrics.consecutiveFailures).toBe(0);
    expect(metrics.consecutiveSuccesses).toBe(0);
    expect(metrics.healthStatus).toBe('unknown');
  });
});

describe('ProviderMonitorRegistry - multi-provider management', () => {
  let registry: ProviderMonitorRegistry;

  beforeEach(() => {
    registry = new ProviderMonitorRegistry();
  });

  it('creates and retrieves monitors for different providers', () => {
    const atMonitor = registry.getMonitor('africas-talking', { unhealthyThreshold: 5 });
    const twilioMonitor = registry.getMonitor('twilio', { unhealthyThreshold: 3 });

    expect(atMonitor).toBeDefined();
    expect(twilioMonitor).toBeDefined();
    expect(atMonitor).not.toBe(twilioMonitor);

    // Getting same provider returns same instance
    expect(registry.getMonitor('africas-talking')).toBe(atMonitor);
  });

  it('collects metrics from all registered providers', async () => {
    const atMonitor = registry.getMonitor('africas-talking');
    const twilioMonitor = registry.getMonitor('twilio');

    atMonitor.recordSuccess();
    atMonitor.recordSuccess();
    twilioMonitor.recordFailure({ kind: 'rate_limited', retryable: true, retryAfterMs: 1000, summary: 'rate limited' });

    const collector = registry.createCollector();
    const samples = await collector.collect();

    expect(samples['provider.africas-talking.total_requests']?.value).toBe(2);
    expect(samples['provider.twilio.failures']?.value).toBe(1);
    expect(samples['provider.twilio.errors.rate_limited']?.value).toBe(1);
  });

  it('getAllMetrics returns metrics for all providers', () => {
    const atMonitor = registry.getMonitor('africas-talking');
    atMonitor.recordSuccess();

    const allMetrics = registry.getAllMetrics();
    expect(allMetrics.size).toBe(1);
    expect(allMetrics.get('africas-talking')?.successfulRequests).toBe(1);
  });
});

describe('PaymentMonitor - real event recording', () => {
  let monitor: PaymentMonitor;

  beforeEach(() => {
    monitor = new PaymentMonitor({ alertThreshold: 3 });
  });

  it('records successful payments', () => {
    monitor.recordSuccess();
    monitor.recordSuccess();

    const metrics = monitor.getMetrics();

    expect(metrics.totalAttempts).toBe(2);
    expect(metrics.successful).toBe(2);
    expect(metrics.failed).toBe(0);
    expect(metrics.consecutiveSuccesses).toBe(2);
    expect(metrics.consecutiveFailures).toBe(0);
  });

  it('records failed payments with reason', () => {
    monitor.recordFailure('provider_declined');
    monitor.recordFailure('verification_failed');

    const metrics = monitor.getMetrics();

    expect(metrics.totalAttempts).toBe(2);
    expect(metrics.failed).toBe(2);
    expect(metrics.byReason.provider_declined).toBe(1);
    expect(metrics.byReason.verification_failed).toBe(1);
    expect(metrics.consecutiveFailures).toBe(2);
    expect(metrics.lastFailureReason).toBe('verification_failed');
  });

  it('records callback verification failures', () => {
    monitor.recordCallbackVerificationFailure();
    monitor.recordCallbackVerificationFailure();

    const metrics = monitor.getMetrics();

    expect(metrics.callbackVerificationFailures).toBe(2);
    expect(metrics.byReason.callback_verification_failed).toBe(2);
    expect(metrics.failed).toBe(2);
  });

  it('records reconciliation failures', () => {
    monitor.recordReconciliationFailure();

    const metrics = monitor.getMetrics();

    expect(metrics.reconciliationFailures).toBe(1);
    expect(metrics.byReason.reconciliation_required).toBe(1);
  });

  it('records settlement failures', () => {
    monitor.recordSettlementFailure();
    monitor.recordSettlementFailure();

    const metrics = monitor.getMetrics();

    expect(metrics.settlementFailures).toBe(2);
    expect(metrics.byReason.settlement_failed).toBe(2);
  });

  it('tracks consecutive failures and successes correctly', () => {
    monitor.recordSuccess();
    monitor.recordSuccess();
    expect(monitor.getMetrics().consecutiveSuccesses).toBe(2);

    monitor.recordFailure('provider_declined');
    expect(monitor.getMetrics().consecutiveFailures).toBe(1);
    expect(monitor.getMetrics().consecutiveSuccesses).toBe(0);

    monitor.recordFailure('provider_declined');
    expect(monitor.getMetrics().consecutiveFailures).toBe(2);

    monitor.recordSuccess();
    expect(monitor.getMetrics().consecutiveSuccesses).toBe(1);
    expect(monitor.getMetrics().consecutiveFailures).toBe(0);
  });

  it('calculates success rate correctly', () => {
    monitor.recordSuccess();
    monitor.recordSuccess();
    monitor.recordSuccess();
    monitor.recordFailure('provider_declined');

    const metrics = monitor.getMetrics();
    expect(metrics.totalAttempts).toBe(4);
    expect(metrics.successful).toBe(3);
    expect(metrics.failed).toBe(1);
  });

  it('resets all counters', () => {
    monitor.recordSuccess();
    monitor.recordCallbackVerificationFailure();
    monitor.recordReconciliationFailure();
    monitor.recordSettlementFailure();

    monitor.reset();

    const metrics = monitor.getMetrics();
    expect(metrics.totalAttempts).toBe(0);
    expect(metrics.successful).toBe(0);
    expect(metrics.failed).toBe(0);
    expect(metrics.callbackVerificationFailures).toBe(0);
    expect(metrics.reconciliationFailures).toBe(0);
    expect(metrics.settlementFailures).toBe(0);
    expect(metrics.consecutiveFailures).toBe(0);
    expect(metrics.consecutiveSuccesses).toBe(0);
  });
});

describe('PaymentMetricsCollector - metric sample generation', () => {
  it('generates correct metric samples from payment monitor', async () => {
    const monitor = new PaymentMonitor();
    monitor.recordSuccess();
    monitor.recordSuccess();
    monitor.recordFailure('provider_declined');
    monitor.recordCallbackVerificationFailure();
    monitor.recordReconciliationFailure();
    monitor.recordSettlementFailure();

    const collector = new PaymentMetricsCollector(monitor);
    const samples = await collector.collect();

    // 2 successes + 4 failures = 6 total
    expect(samples['payment.total_attempts']?.value).toBe(6);
    expect(samples['payment.success_rate']?.value).toBeCloseTo(33.33, 1); // 2/6 = 33.33%
    expect(samples['payment.failures']?.value).toBe(4);
    expect(samples['payment.callback_verification_failures']?.value).toBe(1);
    expect(samples['payment.reconciliation_failures']?.value).toBe(1);
    expect(samples['payment.settlement_failures']?.value).toBe(1);
    expect(samples['payment.failures.provider_declined']?.value).toBe(1);
    expect(samples['payment.failures.callback_verification_failed']?.value).toBe(1);
    expect(samples['payment.failures.reconciliation_required']?.value).toBe(1);
    expect(samples['payment.failures.settlement_failed']?.value).toBe(1);
  });

  it('handles zero attempts gracefully', async () => {
    const monitor = new PaymentMonitor();
    const collector = new PaymentMetricsCollector(monitor);
    const samples = await collector.collect();

    expect(samples['payment.total_attempts']?.value).toBe(0);
    expect(samples['payment.success_rate']?.value).toBeUndefined();
    expect(samples['payment.failures']?.value).toBe(0);
  });
});

describe('End-to-end provider and payment event flow', () => {
  it('simulates real provider failure recording and metric collection', async () => {
    const registry = new ProviderMonitorRegistry();
    // Use custom threshold for this test
    const monitor = registry.getMonitor('africas-talking', { unhealthyThreshold: 3, healthyThreshold: 2 });

    // Simulate a series of provider interactions
    monitor.recordSuccess(); // Call placed successfully
    monitor.recordSuccess(); // DTMF collected
    monitor.recordFailure({ kind: 'rate_limited', retryable: true, retryAfterMs: 2000, summary: 'API rate limit' });
    monitor.recordSuccess(); // Retry succeeded
    monitor.recordFailure({ kind: 'provider_unavailable', retryable: true, retryAfterMs: 5000, summary: 'Provider down' });
    monitor.recordFailure({ kind: 'provider_unavailable', retryable: true, retryAfterMs: 5000, summary: 'Provider down' });
    monitor.recordFailure({ kind: 'provider_unavailable', retryable: true, retryAfterMs: 5000, summary: 'Provider down' });

    const collector = registry.createCollector();
    const samples = await collector.collect();

    // Verify all metric types are present
    expect(samples['provider.africas-talking.total_requests']?.value).toBe(7);
    expect(samples['provider.africas-talking.success_rate']?.value).toBeCloseTo(42.85, 1); // 3/7
    expect(samples['provider.africas-talking.failures']?.value).toBe(4);
    expect(samples['provider.africas-talking.consecutive_failures']?.value).toBe(3);
    expect(samples['provider.africas-talking.health_status']?.value).toBe(3); // unhealthy (threshold=3)
    expect(samples['provider.africas-talking.errors.rate_limited']?.value).toBe(1);
    expect(samples['provider.africas-talking.errors.provider_unavailable']?.value).toBe(3);
  });

  it('simulates real payment processing flow with callback verification', async () => {
    const monitor = new PaymentMonitor();

    // Simulate payment processing
    monitor.recordSuccess(); // Payment initiated
    monitor.recordSuccess(); // Payment confirmed
    monitor.recordCallbackVerificationFailure(); // Webhook signature invalid
    monitor.recordReconciliationFailure(); // Amount mismatch
    monitor.recordSettlementFailure(); // Settlement to bank failed

    const collector = new PaymentMetricsCollector(monitor);
    const samples = await collector.collect();

    expect(samples['payment.total_attempts']?.value).toBe(5);
    expect(samples['payment.success_rate']?.value).toBe(40); // 2/5
    expect(samples['payment.failures']?.value).toBe(3);
    expect(samples['payment.callback_verification_failures']?.value).toBe(1);
    expect(samples['payment.reconciliation_failures']?.value).toBe(1);
    expect(samples['payment.settlement_failures']?.value).toBe(1);
    expect(samples['payment.consecutive_failures']?.value).toBe(3);
  });
});