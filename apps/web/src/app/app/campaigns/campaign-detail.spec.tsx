// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Campaign } from '../../../lib/org-api';
import { CampaignDetail } from './campaign-detail';

type Recorded = { url: string; method: string };
let root: Root;
let host: HTMLDivElement;
let requests: Recorded[];
let respond: ((url: string, method: string) => Response | undefined) | undefined;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function campaign(overrides: Partial<Campaign> = {}): Campaign {
  return {
    id: 'camp-1',
    name: 'Draft campaign',
    status: 'DRAFT',
    audioAssetId: 'aud-1',
    scheduledAt: null,
    retryMaxAttempts: 1,
    retryDelayMinutes: 60,
    audienceGroupIds: ['g1'],
    createdAt: '2026-10-01T00:00:00.000Z',
    updatedAt: '2026-10-02T00:00:00.000Z',
    ...overrides,
  };
}

function button(label: string): HTMLButtonElement {
  const element = [...host.querySelectorAll('button')].find(
    (entry) => entry.textContent?.trim() === label,
  );
  if (!element) throw new Error(`Missing button: ${label}`);
  return element;
}

async function click(label: string): Promise<void> {
  await act(async () => {
    button(label).dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

async function settle(): Promise<void> {
  for (let index = 0; index < 10; index += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

async function mount(canLaunch = true): Promise<void> {
  await act(async () => {
    root.render(
      <CampaignDetail
        organizationId="org-a"
        campaign={campaign()}
        groups={[{ id: 'g1', name: 'Group 1' }]}
        assets={[{ id: 'aud-1', name: 'Audio 1' }]}
        canUpdate
        canDelete={false}
        canLaunch={canLaunch}
        canReadReports={false}
        onEdit={vi.fn()}
        onDeleted={vi.fn()}
        onClose={vi.fn()}
      />,
    );
  });
  await settle();
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.cookie = 'tv_csrf=synthetic-csrf; path=/';
  requests = [];
  respond = undefined;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      requests.push({ url, method });
      const hit = respond?.(url, method);
      if (hit) return hit;
      if (url.endsWith('/preflight')) {
        return json({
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
            spendingCapMinor: '1000',
            exceedsSpendingCap: false,
          },
          issues: [],
        });
      }
      return json({});
    }),
  );
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  host.remove();
  vi.unstubAllGlobals();
});

describe('CampaignDetail migration-free release boundary', () => {
  it('does not offer launch controls without launch permission', async () => {
    await mount(false);

    expect(host.textContent).toContain(
      'You do not have permission to launch or schedule campaigns.',
    );
    expect(host.querySelector('button[disabled]')).toBeNull();
    expect(
      [...host.querySelectorAll('button')].map((entry) => entry.textContent?.trim()),
    ).not.toEqual(expect.arrayContaining(['Start now', 'Schedule campaign', 'Confirm launch']));
  });

  it('renders launch controls disabled behind the migration-free boundary', async () => {
    await mount();

    expect(host.textContent).toContain('Activation is temporarily unavailable in this release.');
    expect(host.textContent).toContain('no confirmation, execution, call, recipient snapshot');
    expect(button('Start now').disabled).toBe(true);
    expect(button('Schedule campaign').disabled).toBe(true);
    expect(button('Confirm launch').disabled).toBe(true);
    expect(host.querySelector('input[type="datetime-local"]')).not.toBeNull();
  });

  it('keeps readiness checks informational and never calls activation endpoints', async () => {
    await mount();
    await click('Check readiness');
    await settle();

    expect(host.textContent).toContain('Ready for review');
    expect(host.textContent).toContain('Activation is temporarily unavailable in this release.');
    expect(requests.some((request) => request.url.endsWith('/preflight'))).toBe(true);
    expect(requests.some((request) => request.url.endsWith('/activate'))).toBe(false);
    expect(requests.some((request) => request.url.endsWith('/schedule'))).toBe(false);
  });

  it('keeps cost warnings visible without turning them into launch actions', async () => {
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

    await mount();
    await click('Check readiness');
    await settle();

    expect(host.textContent).toContain('The estimated cost is over the spending limit.');
    expect(button('Start now').disabled).toBe(true);
    expect(button('Schedule campaign').disabled).toBe(true);
    expect(button('Confirm launch').disabled).toBe(true);
    expect(requests.some((request) => request.url.endsWith('/activate'))).toBe(false);
  });
});
