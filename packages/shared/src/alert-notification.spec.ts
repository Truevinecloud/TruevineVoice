import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  NotificationService,
  createNotificationServiceFromEnv,
  type AlertEvaluation,
} from './index.js';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const evaluation: AlertEvaluation = {
  ruleName: 'queue_depth_high',
  metricKey: 'queue.waiting',
  severity: 'warning',
  state: 'firing',
  value: 120,
  threshold: 50,
  breached: true,
  consecutiveBreaches: 2,
  suppressed: false,
};

describe('alert notification delivery', () => {
  it('includes safe alert identity and metric values in webhook payloads', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    const service = new NotificationService({
      destinations: [
        {
          name: 'synthetic-webhook',
          channel: 'webhook',
          url: 'https://alerts.example.test/hook',
          minSeverity: 'warning',
          enabled: true,
          retry: { attempts: 0, backoffMs: 0 },
        },
      ],
      defaultWebhookTimeoutMs: 1_000,
      defaultWebhookRetries: 0,
      defaultWebhookBackoffMs: 0,
    });

    await service.notify(evaluation);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const request = (fetchMock.mock.calls[0] as [unknown, RequestInit])[1];
    const payload = JSON.parse(String(request?.body)) as Record<string, unknown>;
    expect(payload).toMatchObject({
      ruleName: 'queue_depth_high',
      state: 'firing',
      metric: 'queue.waiting',
      value: 120,
      threshold: 50,
      breached: true,
    });
  });

  it('routes recovery notifications using the severity of the alert that recovered', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    const service = new NotificationService({
      destinations: [
        {
          name: 'critical-webhook',
          channel: 'webhook',
          url: 'https://alerts.example.test/recovery',
          minSeverity: 'critical',
          enabled: true,
          retry: { attempts: 0, backoffMs: 0 },
        },
      ],
      defaultWebhookTimeoutMs: 1_000,
      defaultWebhookRetries: 0,
      defaultWebhookBackoffMs: 0,
    });

    await service.notify({
      ...evaluation,
      severity: 'ok',
      state: 'recovering',
      value: 0,
      breached: false,
      previousSeverity: 'critical',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('accepts the documented OBSERVABILITY destination names', () => {
    vi.stubEnv('OBSERVABILITY_WEBHOOK_URL', 'https://alerts.example.test/documented');
    const service = createNotificationServiceFromEnv();

    expect(service).toBeInstanceOf(NotificationService);
  });
});
