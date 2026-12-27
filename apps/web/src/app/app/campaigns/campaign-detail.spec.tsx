// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Campaign } from '../../../lib/org-api';
import { localDateTimeValue } from '../../../lib/datetime';
import { CampaignDetail } from './campaign-detail';

type Recorded = { url: string; method: string; body: unknown; headers: Record<string, string> };
let root: Root;
let host: HTMLDivElement;
let requests: Recorded[];
let respond: ((url: string, method: string) => Response | Promise<Response> | undefined) | undefined;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}
function campaign(overrides: Partial<Campaign> = {}): Campaign {
  return {
    id: 'camp-1', name: 'Draft campaign', status: 'DRAFT', audioAssetId: 'aud-1',
    scheduledAt: null, retryMaxAttempts: 1, retryDelayMinutes: 60, audienceGroupIds: ['g1'],
    createdAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-10-02T00:00:00.000Z', ...overrides,
  };
}
function button(label: string): HTMLButtonElement {
  const el = [...document.querySelectorAll('button')].find((e) => e.textContent?.trim() === label);
  if (!el) throw new Error(`Missing button: ${label}`);
  return el;
}
async function click(label: string): Promise<void> {
  await act(async () => { button(label).dispatchEvent(new MouseEvent('click', { bubbles: true })); });
}
async function settle(): Promise<void> { for (let i = 0; i < 10; i += 1) { await act(async () => { await Promise.resolve(); }); } }
async function mount(canLaunch = true, onUpdated = vi.fn()): Promise<{ onUpdated: ReturnType<typeof vi.fn> }> {
  await act(async () => {
    root.render(<CampaignDetail organizationId="org-a" campaign={campaign()} groups={[{ id: 'g1', name: 'Group 1' }]} assets={[{ id: 'aud-1', name: 'Audio 1' }]} canUpdate={true} canDelete={false} canLaunch={canLaunch} canReadReports={false} onEdit={vi.fn()} onUpdated={onUpdated} onDeleted={vi.fn()} onClose={vi.fn()} />);
  });
  await settle();
  return { onUpdated };
}
function setSchedule(value: string): void {
  const input = host.querySelector('input[type="datetime-local"]') as HTMLInputElement | null;
  if (!input) throw new Error('Missing schedule input');
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
  act(() => {
    const tracker = (input as HTMLInputElement & {
      _valueTracker?: { setValue(value: string): void };
    })._valueTracker;
    tracker?.setValue(input.value);
    setter?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const FIXED_NOW = new Date('2026-12-06T10:00:00.000Z');
const VALID_SCHEDULE_LOCAL = localDateTimeValue(new Date(FIXED_NOW.getTime() + 2 * 60 * 60_000).toISOString());

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(FIXED_NOW);
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.cookie = 'tv_csrf=synthetic-csrf; path=/';
  requests = []; respond = undefined;
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input); const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    requests.push({ url, method, body, headers });
    const hit = respond?.(url, method);
    if (hit) return hit;
    if (url.endsWith('/preflight')) return json({ valid: true, eligibleContactCount: 2, pricing: { status: 'estimated', version: 'v1', expiresAt: '2027-01-01T00:00:00.000Z', currency: 'UGX', charges: [{ label: 'Voice', amountMinor: '100' }], totalMinor: '100', shortfallMinor: '0', spendingCapMinor: '1000', exceedsSpendingCap: false }, issues: [] });
    if (url.endsWith('/campaigns/camp-1') && method === 'GET') return json(campaign({ status: 'ACTIVE', scheduledAt: '2026-12-06T09:00:00.000Z' }));
    if (url.endsWith('/schedule')) return json({ executionId: 'e1', campaignId: 'camp-1', status: 'SCHEDULED', scheduledAt: '2026-12-06T09:00:00.000Z', recipientCount: 2, reservedMinor: '100', currency: 'UGX', replayed: false });
    if (url.endsWith('/activate')) return json({ executionId: 'e2', campaignId: 'camp-1', status: 'ACTIVE', scheduledAt: null, recipientCount: 2, reservedMinor: '100', currency: 'UGX', replayed: false });
    return json({});
  }));
});
afterEach(async () => { await act(async () => { root.unmount(); }); host.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('CampaignDetail activation/scheduling', () => {
  it('keeps launch disabled until readiness is verified', async () => {
    await mount(true);
    expect(button('Start now').disabled).toBe(true);
    expect(button('Schedule campaign').disabled).toBe(true);
  });

  it('hides launch controls for unauthorized users', async () => {
    await mount(false);
    expect(host.textContent).toContain('You don’t have permission to launch or schedule campaigns.');
    expect([...host.querySelectorAll('button')].map((b) => b.textContent?.trim())).not.toContain('Start now');
  });

  it('disables launch controls when readiness says activation is unavailable', async () => {
    respond = (url, method) =>
      url.endsWith('/preflight') && method === 'POST'
        ? json({
            valid: true,
            eligibleContactCount: 2,
            activation: { status: 'unavailable' },
            pricing: { status: 'unavailable' },
            issues: [],
          })
        : undefined;
    await mount(true);
    await click('Check readiness');
    await settle();
    expect(host.textContent).toContain('Launch isn’t available right now.');
    expect(button('Start now').disabled).toBe(true);
    expect(button('Schedule campaign').disabled).toBe(true);
  });

  it('disables launch controls when the estimate exceeds the spending limit', async () => {
    respond = (url, method) =>
      url.endsWith('/preflight') && method === 'POST'
        ? json({
            valid: true,
            eligibleContactCount: 2,
            activation: { status: 'ready' },
            pricing: {
              status: 'estimated',
              version: 'v1',
              expiresAt: '2027-01-01T00:00:00.000Z',
              currency: 'UGX',
              charges: [{ label: 'Voice', amountMinor: '100' }],
              totalMinor: '100',
              shortfallMinor: '0',
              spendingCapMinor: '50',
              exceedsSpendingCap: true,
            },
            issues: [],
          })
        : undefined;
    await mount(true);
    await click('Check readiness');
    await settle();
    expect(host.textContent).toContain('The estimated cost is over the spending limit.');
    expect(button('Start now').disabled).toBe(true);
    expect(button('Schedule campaign').disabled).toBe(true);
  });

  it('keeps launch controls enabled after a clean readiness check', async () => {
    await mount(true);
    await click('Check readiness');
    await settle();
    expect(button('Start now').disabled).toBe(false);
    expect(button('Schedule campaign').disabled).toBe(false);
  });

  it('cancels confirmation without sending request', async () => {
    await mount(true);
    await click('Check readiness');
    await settle();
    setSchedule(VALID_SCHEDULE_LOCAL);
    await click('Schedule campaign');
    expect(document.body.textContent).toContain('Confirm schedule');
    await click('Cancel');
    expect(requests.some((r) => r.url.endsWith('/schedule'))).toBe(false);
  });

  it('sends schedule request with idempotency key and UTC payload, then refreshes state', async () => {
    const onUpdated = vi.fn();
    await mount(true, onUpdated);
    await click('Check readiness');
    await settle();
    setSchedule(VALID_SCHEDULE_LOCAL);
    await click('Schedule campaign');
    await click('Confirm schedule');
    await settle();
    const req = requests.find((r) => r.url.endsWith('/campaigns/camp-1/schedule') && r.method === 'POST');
    expect(req).toBeTruthy();
    expect(req?.headers['idempotency-key']).toMatch(/.+/);
    expect(req?.body).toEqual({ scheduledAt: new Date(VALID_SCHEDULE_LOCAL).toISOString() });
    expect(requests.some((r) => r.url.endsWith('/campaigns/camp-1') && r.method === 'GET')).toBe(true);
    expect(onUpdated).toHaveBeenCalled();
    expect(document.body.textContent).toContain('Campaign scheduled');
  });

  it('keeps same idempotency key when retrying same failed request', async () => {
    let attempts = 0;
    respond = (url, method) => {
      if (url.endsWith('/activate') && method === 'POST') {
        attempts += 1;
        if (attempts === 1) return json({ error: { code: 'temporary', message: 'Try again' } }, 503);
        return json({ executionId: 'e2', campaignId: 'camp-1', status: 'ACTIVE', scheduledAt: null, recipientCount: 2, reservedMinor: '100', currency: 'UGX', replayed: false });
      }
      return undefined;
    };
    await mount(true);
    await click('Check readiness');
    await settle();
    await click('Start now');
    await click('Confirm launch');
    await settle();
    const first = requests.filter((r) => r.url.endsWith('/activate'));
    expect(first).toHaveLength(1);
    expect(document.body.textContent).toContain('Try again');
    // Retry same confirmation (same attempt/key)
    await click('Confirm launch');
    await settle();
    const all = requests.filter((r) => r.url.endsWith('/activate'));
    expect(all).toHaveLength(2);
    expect(all[0]?.headers['idempotency-key']).toBe(all[1]?.headers['idempotency-key']);
  });

  it('shows backend rejection and does not claim success', async () => {
    respond = (url, method) => (url.endsWith('/schedule') && method === 'POST')
      ? json({ error: { code: 'campaign_not_ready', message: 'Campaign is not ready.' } }, 409)
      : undefined;
    await mount(true);
    await click('Check readiness');
    await settle();
    setSchedule(VALID_SCHEDULE_LOCAL);
    await click('Schedule campaign');
    await click('Confirm schedule');
    await settle();
    expect(document.body.textContent).toContain('Campaign is not ready.');
    expect(document.querySelector('[role="dialog"] [role="alert"]')?.textContent).toBe('Campaign is not ready.');
    expect(document.body.textContent).not.toContain('Campaign scheduled');
  });
});

