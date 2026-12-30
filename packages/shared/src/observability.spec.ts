import { describe, expect, it, vi } from 'vitest';

import { InMemoryAlertTrackerStore } from './alert-tracker-store.js';
import { AlertEvaluationService } from './observability.js';
import type { AlertRuleTracker } from './alert.js';

const rule = {
  name: 'synthetic_failure',
  metric: 'synthetic.failures',
  warningThreshold: 1,
  criticalThreshold: 5,
  consecutiveBreaches: 1,
  sustainedForMs: 0,
  cooldownMs: 30_000,
} as const;

function collector(value: number | undefined, status: 'ok' | 'unknown' = 'ok') {
  return {
    name: 'synthetic',
    collect: vi.fn(async () => ({
      'synthetic.failures': { value, status },
    })),
  };
}

describe('AlertEvaluationService', () => {
  it('does not re-notify an already firing alert after tracker restoration', async () => {
    const store = new InMemoryAlertTrackerStore();
    const tracker: AlertRuleTracker = {
      name: rule.name,
      consecutiveBreaches: 1,
      breachStartTime: Date.now() - 1_000,
      lastNotificationTime: Date.now() - 1_000,
      state: 'firing',
      lastValue: 5,
      lastSeverity: 'critical',
    };
    await store.set(rule.name, tracker);
    const notifier = { notify: vi.fn(async () => undefined) };
    const service = new AlertEvaluationService(
      { collectionIntervalMs: 60_000, rules: [rule] },
      [collector(6)],
      notifier,
      store,
    );

    await service.start();
    const result = await service.collectOnce();

    expect(result.firing[0]?.state).toBe('firing');
    expect(notifier.notify).not.toHaveBeenCalled();
    await service.stop();
  });

  it('holds a successful claim for the claim window across instances', async () => {
    const store = new InMemoryAlertTrackerStore();
    const firstNotifier = { notify: vi.fn(async () => undefined) };
    const secondNotifier = { notify: vi.fn(async () => undefined) };
    const first = new AlertEvaluationService(
      { collectionIntervalMs: 60_000, rules: [rule] },
      [collector(6)],
      firstNotifier,
      store,
    );
    const second = new AlertEvaluationService(
      { collectionIntervalMs: 60_000, rules: [rule] },
      [collector(6)],
      secondNotifier,
      store,
    );

    await first.start();
    await second.start();
    await first.collectOnce();
    await second.collectOnce();

    expect(firstNotifier.notify).toHaveBeenCalledTimes(1);
    expect(secondNotifier.notify).not.toHaveBeenCalled();
    await first.stop();
    await second.stop();
  });

  it('keeps the dashboard timestamp tied to the latest completed collection', async () => {
    const service = new AlertEvaluationService(
      { collectionIntervalMs: 60_000, rules: [rule] },
      [collector(0)],
      { notify: vi.fn(async () => undefined) },
    );

    const result = await service.collectOnce();
    const firstRead = service.state;
    await new Promise((resolve) => setTimeout(resolve, 5));
    const secondRead = service.state;

    expect(result.timestamp).toBe(firstRead.timestamp);
    expect(secondRead.timestamp).toBe(firstRead.timestamp);
  });
});
