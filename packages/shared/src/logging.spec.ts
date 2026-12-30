import { afterEach, describe, expect, it } from 'vitest';

import { buildLogEntry, CorrelationIdContext, redactRecord } from './logging.js';

afterEach(() => {
  CorrelationIdContext.instance.clear();
});

describe('structured logging', () => {
  it('keeps operational alert fields while dropping secrets and unknown fields', () => {
    const result = redactRecord({
      event: 'alert_evaluation',
      ruleName: 'queue_depth_high',
      state: 'firing',
      metric: 'queue.waiting',
      value: 120,
      threshold: 100,
      breached: true,
      consecutiveBreaches: 2,
      suppressed: false,
      apiKey: 'synthetic-secret-value',
      customerPhone: '+256700000000',
    });

    expect(result).toMatchObject({
      event: 'alert_evaluation',
      ruleName: 'queue_depth_high',
      state: 'firing',
      metric: 'queue.waiting',
      value: 120,
      threshold: 100,
      breached: true,
      consecutiveBreaches: 2,
      suppressed: false,
    });
    expect(result).not.toHaveProperty('apiKey');
    expect(result).not.toHaveProperty('customerPhone');
  });

  it('uses the async-local request correlation ID when none is supplied', () => {
    const entry = CorrelationIdContext.instance.run('request-correlation-id', () =>
      buildLogEntry('test', 'log', 'message', undefined, { event: 'test' }),
    );

    expect(entry.correlationId).toBe('request-correlation-id');
  });
});
