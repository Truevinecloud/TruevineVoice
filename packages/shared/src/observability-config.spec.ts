import { afterEach, describe, expect, it, vi } from 'vitest';

import { createAlertRulesFromEnv } from './observability-config.js';
import { DEFAULT_ALERT_RULES } from './metrics.js';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('observability configuration', () => {
  it('ignores non-numeric threshold overrides instead of disabling a rule with NaN', () => {
    vi.stubEnv('OBSERVABILITY_ALERT_PROVIDER_FAILURES', 'warning=not-a-number,critical=5');

    const rule = createAlertRulesFromEnv(DEFAULT_ALERT_RULES).find(
      (candidate) => candidate.name === 'provider_failures',
    );

    expect(rule?.warningThreshold).toBe(1);
    expect(rule?.criticalThreshold).toBe(5);
  });
});
