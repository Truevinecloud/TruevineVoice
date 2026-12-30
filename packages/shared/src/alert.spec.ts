import { describe, expect, it } from 'vitest';

import { evaluateAll, evaluateRule, type AlertRuleTracker } from './alert.js';
import { DEFAULT_ALERT_RULES } from './metrics.js';

function makeTracker(): AlertRuleTracker {
  return {
    name: 'test',
    consecutiveBreaches: 0,
    breachStartTime: undefined,
    lastSeverity: 'ok',
    lastNotificationTime: undefined,
    state: 'ok',
    lastValue: undefined,
  };
}

function ruleNamed(name: string) {
  const rule = DEFAULT_ALERT_RULES.find((candidate) => candidate.name === name);
  if (!rule) throw new Error(`Missing default alert rule: ${name}`);
  return rule;
}

describe('alert evaluation', () => {
  it('breaches below-threshold rules when a value falls below a threshold', () => {
    const rule = ruleNamed('host_disk_low');

    const critical = evaluateRule(rule, makeTracker(), 8, 'ok', 1_000);
    expect(critical.evaluation.severity).toBe('critical');
    expect(critical.evaluation.breached).toBe(true);

    const warning = evaluateRule(rule, makeTracker(), 15, 'ok', 1_000);
    expect(warning.evaluation.severity).toBe('warning');
    expect(warning.evaluation.breached).toBe(true);

    const healthy = evaluateRule(rule, makeTracker(), 40, 'ok', 1_000);
    expect(healthy.evaluation.breached).toBe(false);
    expect(healthy.evaluation.severity).toBe('ok');
  });

  it('applies below-threshold rules to low success rates', () => {
    const rule = ruleNamed('provider_low_success_rate');

    const unhealthy = evaluateRule(rule, makeTracker(), 89, 'ok', 1_000);
    expect(unhealthy.evaluation.severity).toBe('critical');
    expect(unhealthy.evaluation.breached).toBe(true);

    const healthy = evaluateRule(rule, makeTracker(), 99, 'ok', 1_000);
    expect(healthy.evaluation.breached).toBe(false);
  });

  it('distinguishes stalled-job warning and critical thresholds', () => {
    const rule = ruleNamed('queue_stalled_jobs');

    const warning = evaluateRule(rule, makeTracker(), 3, 'ok', 1_000);
    expect(warning.evaluation.breached).toBe(true);
    expect(warning.evaluation.severity).toBe('warning');

    const critical = evaluateRule(rule, makeTracker(), 5, 'ok', 1_000);
    expect(critical.evaluation.breached).toBe(true);
    expect(critical.evaluation.severity).toBe('critical');
  });

  it('resolves wildcard provider metrics to concrete samples', () => {
    const result = evaluateAll(
      DEFAULT_ALERT_RULES,
      new Map<string, AlertRuleTracker>(),
      { 'provider.sms.health_status': { value: 3, status: 'ok' } },
      1_000,
    );

    const evaluation = result.evaluations.find(
      (candidate) => candidate.ruleName === 'provider_unhealthy',
    );
    expect(evaluation?.severity).toBe('critical');
    expect(evaluation?.breached).toBe(true);
  });

  it('keeps wildcard provider trackers independent', () => {
    const rule = ruleNamed('provider_unhealthy');
    const trackers = new Map<string, AlertRuleTracker>();

    const result = evaluateAll(
      [rule],
      trackers,
      {
        'provider.alpha.health_status': { value: 3, status: 'ok' },
        'provider.bravo.health_status': { value: 3, status: 'ok' },
      },
      1_000,
    );

    expect(result.evaluations).toHaveLength(2);
    expect(result.evaluations.map((evaluation) => evaluation.metricKey)).toEqual([
      'provider.alpha.health_status',
      'provider.bravo.health_status',
    ]);
    expect([...trackers.keys()]).toEqual([
      'provider_unhealthy:provider.alpha.health_status',
      'provider_unhealthy:provider.bravo.health_status',
    ]);
  });

  it('does not treat an unavailable firing metric as recovered', () => {
    const rule = ruleNamed('provider_failures');
    const fired = evaluateRule(rule, makeTracker(), 1, 'ok', 1_000);

    const unavailable = evaluateRule(rule, fired.tracker, undefined, 'unknown', 2_000);

    expect(unavailable.evaluation.state).toBe('firing');
    expect(unavailable.evaluation.breached).toBe(false);
    expect(unavailable.evaluation.previousSeverity).toBeUndefined();
  });

  it('settles a recovery event back to ok on the next healthy sample', () => {
    const rule = ruleNamed('provider_failures');
    const fired = evaluateRule(rule, makeTracker(), 1, 'ok', 1_000);
    const recovering = evaluateRule(rule, fired.tracker, 0, 'ok', 2_000);
    const healthy = evaluateRule(rule, recovering.tracker, 0, 'ok', 3_000);

    expect(recovering.evaluation.state).toBe('recovering');
    expect(recovering.evaluation.previousSeverity).toBe('warning');
    expect(healthy.evaluation.state).toBe('ok');
    expect(healthy.tracker.lastSeverity).toBe('ok');
  });
});
