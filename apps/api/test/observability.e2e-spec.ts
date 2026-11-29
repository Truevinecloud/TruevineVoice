import { describe, expect, it } from 'vitest';
import type { AlertRule, AlertSeverity } from '@truevine/shared';

import { evaluateAll, createTracker } from '@truevine/shared/alert.js';
import { DEFAULT_ALERT_RULES } from '@truevine/shared/metrics.js';

describe('Observability E2E: Alert Evaluation', () => {
  const createSample = (value: number | undefined, status: 'ok' | 'degraded' | 'unknown' = 'ok') => ({
    value,
    status,
  });

  it('queue_depth_high fires at critical threshold after sustained breach', async () => {
    const trackers = new Map<string, ReturnType<typeof createTracker>>();
    const rules = DEFAULT_ALERT_RULES.filter((r) => r.name === 'queue_depth_high');

    // First breach - warning
    let result = evaluateAll(rules, trackers, { 'queue.waiting': createSample(75) });
    expect(result.evaluations[0].state).toBe('ok');
    expect(result.evaluations[0].severity).toBe('warning');

    // Second consecutive breach - still ok (needs sustained)
    result = evaluateAll(rules, trackers, { 'queue.waiting': createSample(80) });
    expect(result.evaluations[0].state).toBe('ok');

    // Third consecutive breach with sustained time - should fire at warning
    result = evaluateAll(
      rules,
      trackers,
      { 'queue.waiting': createSample(85) },
      Date.now() + 70_000, // past sustainedForMs
    );
    expect(result.evaluations[0].state).toBe('firing');
    expect(result.evaluations[0].severity).toBe('warning');
  });

  it('queue_depth_critical fires immediately for failed jobs', async () => {
    const trackers = new Map<string, ReturnType<typeof createTracker>>();
    const rules = DEFAULT_ALERT_RULES.filter((r) => r.name === 'queue_depth_critical');

    // Failed jobs breach critical threshold immediately
    const result = evaluateAll(rules, trackers, { 'queue.failed': createSample(15) });
    expect(result.evaluations[0].state).toBe('firing');
    expect(result.evaluations[0].severity).toBe('critical');
  });

  it('host_cpu_high fires after sustained high CPU', async () => {
    const trackers = new Map<string, ReturnType<typeof createTracker>>();
    const rules = DEFAULT_ALERT_RULES.filter((r) => r.name === 'host_cpu_high');

    // Three consecutive breaches
    evaluateAll(rules, trackers, { 'host.cpuPercent': createSample(80) });
    evaluateAll(rules, trackers, { 'host.cpuPercent': createSample(85) });
    const result = evaluateAll(
      rules,
      trackers,
      { 'host.cpuPercent': createSample(92) },
      Date.now() + 130_000, // past sustainedForMs
    );

    expect(result.evaluations[0].state).toBe('firing');
    expect(result.evaluations[0].severity).toBe('critical');
  });

  it('host_disk_low fires when disk space is critically low', async () => {
    const trackers = new Map<string, ReturnType<typeof createTracker>>();
    const rules = DEFAULT_ALERT_RULES.filter((r) => r.name === 'host_disk_low');

    // Two consecutive breaches at critical
    evaluateAll(rules, trackers, { 'host.diskFreePercent': createSample(8) });
    const result = evaluateAll(
      rules,
      trackers,
      { 'host.diskFreePercent': createSample(5) },
      Date.now() + 310_000, // past sustainedForMs
    );

    expect(result.evaluations[0].state).toBe('firing');
    expect(result.evaluations[0].severity).toBe('critical');
  });

  it('provider_failures fires on first failure', async () => {
    const trackers = new Map<string, ReturnType<typeof createTracker>>();
    const rules = DEFAULT_ALERT_RULES.filter((r) => r.name === 'provider_failures');

    const result = evaluateAll(rules, trackers, { 'provider.failures': createSample(1) });
    expect(result.evaluations[0].state).toBe('firing');
    expect(result.evaluations[0].severity).toBe('warning');
  });

  it('payment_failures fires on first failure', async () => {
    const trackers = new Map<string, ReturnType<typeof createTracker>>();
    const rules = DEFAULT_ALERT_RULES.filter((r) => r.name === 'payment_failures');

    const result = evaluateAll(rules, trackers, { 'payment.failures': createSample(1) });
    expect(result.evaluations[0].state).toBe('firing');
    expect(result.evaluations[0].severity).toBe('warning');
  });

  it('provider_unhealthy fires when health status is unhealthy', async () => {
    const trackers = new Map<string, ReturnType<typeof createTracker>>();
    const rules = DEFAULT_ALERT_RULES.filter((r) => r.name === 'provider_unhealthy');

    const result = evaluateAll(rules, trackers, { 'provider.test.health_status': createSample(3) });
    expect(result.evaluations[0].state).toBe('firing');
    expect(result.evaluations[0].severity).toBe('critical');
  });

  it('provider_low_success_rate fires when success rate drops below threshold', async () => {
    const trackers = new Map<string, ReturnType<typeof createTracker>>();
    const rules = DEFAULT_ALERT_RULES.filter((r) => r.name === 'provider_low_success_rate');

    // Two consecutive breaches
    evaluateAll(rules, trackers, { 'provider.test.success_rate': createSample(94) });
    const result = evaluateAll(
      rules,
      trackers,
      { 'provider.test.success_rate': createSample(89) },
      Date.now() + 130_000,
    );

    expect(result.evaluations[0].state).toBe('firing');
    expect(result.evaluations[0].severity).toBe('critical');
  });

  it('queue_stalled_jobs fires when jobs are stalled', async () => {
    const trackers = new Map<string, ReturnType<typeof createTracker>>();
    const rules = DEFAULT_ALERT_RULES.filter((r) => r.name === 'queue_stalled_jobs');

    const result = evaluateAll(rules, trackers, { 'queue.stalled': createSample(3) });
    expect(result.evaluations[0].state).toBe('firing');
    expect(result.evaluations[0].severity).toBe('critical');
  });

  it('queue_retry_rate_high fires when retry rate is high', async () => {
    const trackers = new Map<string, ReturnType<typeof createTracker>>();
    const rules = DEFAULT_ALERT_RULES.filter((r) => r.name === 'queue_retry_rate_high');

    // Two consecutive breaches
    evaluateAll(rules, trackers, { 'queue.retried': createSample(15) });
    const result = evaluateAll(
      rules,
      trackers,
      { 'queue.retried': createSample(60) },
      Date.now() + 130_000,
    );

    expect(result.evaluations[0].state).toBe('firing');
    expect(result.evaluations[0].severity).toBe('critical');
  });

  it('queue_total_retries_high fires when total retries are high', async () => {
    const trackers = new Map<string, ReturnType<typeof createTracker>>();
    const rules = DEFAULT_ALERT_RULES.filter((r) => r.name === 'queue_total_retries_high');

    // Two consecutive breaches
    evaluateAll(rules, trackers, { 'queue.totalRetryAttempts': createSample(60) });
    const result = evaluateAll(
      rules,
      trackers,
      { 'queue.totalRetryAttempts': createSample(250) },
      Date.now() + 130_000,
    );

    expect(result.evaluations[0].state).toBe('firing');
    expect(result.evaluations[0].severity).toBe('critical');
  });

  it('payment_low_success_rate fires when payment success rate drops', async () => {
    const trackers = new Map<string, ReturnType<typeof createTracker>>();
    const rules = DEFAULT_ALERT_RULES.filter((r) => r.name === 'payment_low_success_rate');

    // Two consecutive breaches
    evaluateAll(rules, trackers, { 'payment.success_rate': createSample(94) });
    const result = evaluateAll(
      rules,
      trackers,
      { 'payment.success_rate': createSample(88) },
      Date.now() + 130_000,
    );

    expect(result.evaluations[0].state).toBe('firing');
    expect(result.evaluations[0].severity).toBe('critical');
  });

  it('payment_callback_verification_failures fires immediately', async () => {
    const trackers = new Map<string, ReturnType<typeof createTracker>>();
    const rules = DEFAULT_ALERT_RULES.filter((r) => r.name === 'payment_callback_verification_failures');

    const result = evaluateAll(rules, trackers, { 'payment.callback_verification_failures': createSample(1) });
    expect(result.evaluations[0].state).toBe('firing');
    expect(result.evaluations[0].severity).toBe('warning');
  });

  it('alert recovery transitions to recovering state', async () => {
    const trackers = new Map<string, ReturnType<typeof createTracker>>();
    const rules = DEFAULT_ALERT_RULES.filter((r) => r.name === 'provider_failures');

    // Fire the alert
    evaluateAll(rules, trackers, { 'provider.failures': createSample(5) });

    // Recovery - value drops below threshold
    const result = evaluateAll(rules, trackers, { 'provider.failures': createSample(0) });
    expect(result.evaluations[0].state).toBe('recovering');
  });

  it('cooldown suppresses repeated notifications', async () => {
    const trackers = new Map<string, ReturnType<typeof createTracker>>();
    const rules = DEFAULT_ALERT_RULES.filter((r) => r.name === 'provider_failures');

    // First fire
    const result1 = evaluateAll(rules, trackers, { 'provider.failures': createSample(5) });
    expect(result1.evaluations[0].suppressed).toBe(false);

    // Immediate second fire - should be suppressed by cooldown
    const result2 = evaluateAll(rules, trackers, { 'provider.failures': createSample(5) });
    expect(result2.evaluations[0].suppressed).toBe(true);
    expect(result2.evaluations[0].reason).toBe('cooldown');
  });

  it('unknown metric status is treated as warning but not a breach', async () => {
    const trackers = new Map<string, ReturnType<typeof createTracker>>();
    const rules = DEFAULT_ALERT_RULES.filter((r) => r.name === 'host_cpu_high');

    const result = evaluateAll(rules, trackers, { 'host.cpuPercent': { value: undefined, status: 'unknown' } });
    expect(result.evaluations[0].severity).toBe('warning');
    expect(result.evaluations[0].breached).toBe(false);
    expect(result.evaluations[0].state).toBe('ok');
  });

  it('evaluates all default rules without errors', async () => {
    const trackers = new Map<string, ReturnType<typeof createTracker>>();

    const samples = {
      'queue.waiting': createSample(10),
      'queue.failed': createSample(2),
      'queue.active': createSample(3),
      'queue.delayed': createSample(1),
      'queue.oldestWaitingAgeMs': createSample(5000),
      'queue.stalled': createSample(0),
      'queue.retried': createSample(2),
      'queue.totalRetryAttempts': createSample(5),
      'host.cpuPercent': createSample(45),
      'host.memoryUsedPercent': createSample(60),
      'host.diskFreePercent': createSample(40),
      'provider.failures': createSample(0),
      'payment.failures': createSample(0),
      'provider.test.health_status': createSample(1),
      'provider.test.success_rate': createSample(99),
      'provider.test.consecutive_failures': createSample(0),
      'provider.test.errors.unauthorized': createSample(0),
      'provider.test.errors.rate_limited': createSample(0),
      'payment.success_rate': createSample(98),
      'payment.consecutive_failures': createSample(0),
      'payment.callback_verification_failures': createSample(0),
      'payment.reconciliation_failures': createSample(0),
      'payment.settlement_failures': createSample(0),
    };

    const result = evaluateAll(DEFAULT_ALERT_RULES, trackers, samples);

    // All rules should evaluate without errors
    expect(result.evaluations.length).toBe(DEFAULT_ALERT_RULES.length);

    // All should be ok or firing based on thresholds
    for (const evaluation of result.evaluations) {
      expect(['ok', 'firing', 'recovering']).toContain(evaluation.state);
      expect(['ok', 'warning', 'critical']).toContain(evaluation.severity);
    }
  });
});