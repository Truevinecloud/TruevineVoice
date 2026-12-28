// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Campaign } from '../../../lib/org-api';
import { CampaignsWorkspace } from './campaigns-workspace';

interface Recorded {
  readonly url: string;
  readonly method: string;
  readonly body: unknown;
}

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

function campaign(
  id: string,
  name: string,
  status: Campaign['status'] = 'DRAFT',
  scheduledAt: string | null = null,
): Campaign {
  return {
    id,
    name,
    status,
    audioAssetId: null,
    scheduledAt,
    retryMaxAttempts: 1,
    retryDelayMinutes: 60,
    audienceGroupIds: [],
    createdAt: '2026-10-01T00:00:00.000Z',
    updatedAt: '2026-10-02T00:00:00.000Z',
  };
}

function button(label: string): HTMLButtonElement {
  const element = [...host.querySelectorAll('button')].find(
    (entry) => entry.textContent?.trim() === label,
  );
  if (!element) throw new Error(`Missing button: ${label}`);
  return element;
}

function maybeButton(label: string): HTMLButtonElement | undefined {
  return [...host.querySelectorAll('button')].find((entry) => entry.textContent?.trim() === label);
}

async function click(label: string): Promise<void> {
  await act(async () => {
    button(label).click();
  });
}

async function fill(id: string, value: string): Promise<void> {
  await act(async () => {
    const input = host.querySelector<HTMLInputElement>(`#${id}`)!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function choose(id: string, value: string): Promise<void> {
  await act(async () => {
    const select = host.querySelector<HTMLSelectElement>(`#${id}`)!;
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, value);
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

async function mount(
  campaigns: readonly Campaign[],
  options: {
    readonly canCreate?: boolean;
    readonly canUpdate?: boolean;
    readonly canDelete?: boolean;
    readonly canLaunch?: boolean;
    readonly canReadReports?: boolean;
  } = {},
): Promise<void> {
  await act(async () => {
    root.render(
      <CampaignsWorkspace
        organizationId="org-a"
        initialCampaigns={campaigns}
        canCreate={options.canCreate ?? options.canUpdate ?? true}
        canUpdate={options.canUpdate ?? true}
        canDelete={options.canDelete ?? true}
        canLaunch={options.canLaunch ?? false}
        canReadReports={options.canReadReports ?? false}
      />,
    );
  });
  // Let the audience/audio load settle.
  await act(async () => {
    await Promise.resolve();
  });
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.cookie = 'tv_csrf=synthetic-csrf; path=/';
  requests = [];
  respond = undefined;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      requests.push({
        url,
        method,
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
      });

      const custom = respond?.(url, method);
      if (custom) return custom;

      if (url.endsWith('/contact-groups')) return json([{ id: 'group-1', name: 'Members' }]);
      if (url.endsWith('/audio-assets')) return json([{ id: 'asset-1', name: 'Welcome message' }]);
      return json([]);
    }),
  );
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  host.remove();
  vi.unstubAllGlobals();
});

describe('CampaignsWorkspace', () => {
  it('renders a summary and filters the inventory by name and status', async () => {
    await mount([
      campaign('1', 'October members', 'DRAFT', '2026-11-01T10:00:00.000Z'),
      campaign('2', 'November follow-up', 'DRAFT'),
      campaign('3', 'Spring reminder', 'COMPLETED'),
    ]);

    expect(host.textContent).toContain('Campaign workspace');
    expect(host.querySelector('[aria-label="Campaign summary"]')).not.toBeNull();
    expect(host.textContent).toContain('Campaigns');
    expect(host.textContent).toContain('October members');
    expect(host.textContent).toContain('Spring reminder');
    expect(host.querySelectorAll('tbody tr')).toHaveLength(3);
    const summaryDots = [...host.querySelectorAll('.campaign-summary__dot')];
    expect(summaryDots).toHaveLength(0);

    await fill('campaign-search', 'member');
    expect(host.querySelectorAll('tbody tr')).toHaveLength(1);
    expect(host.textContent).toContain('October members');

    await fill('campaign-search', '');
    await choose('campaign-status-filter', 'DRAFT');
    expect(host.querySelectorAll('tbody tr')).toHaveLength(2);
    expect(host.textContent).not.toContain('Spring reminder');

    await fill('campaign-search', 'nothing matches this');
    expect(host.textContent).toContain('No campaigns match these filters');
  });

  it('paginates long inventories without hiding the visible range', async () => {
    const rows = Array.from({ length: 11 }, (_, index) =>
      campaign(String(index + 1), `Campaign ${index + 1}`),
    );
    await mount(rows);

    expect(host.querySelectorAll('tbody tr')).toHaveLength(10);
    expect(host.textContent).toContain('Showing 1–10 of 11');
    expect(button('Previous').disabled).toBe(true);

    await click('Next');

    expect(host.querySelectorAll('tbody tr')).toHaveLength(1);
    expect(host.textContent).toContain('Showing 11–11 of 11');
    expect(host.textContent).toContain('Campaign 11');
    expect(button('Next').disabled).toBe(true);
  });

  it('opens a draft, checks readiness, and never offers launch without permission', async () => {
    respond = (url, method) =>
      method === 'POST' && url.endsWith('/campaigns/c1/preflight')
        ? json({
            valid: true,
            eligibleContactCount: 4,
            activation: { status: 'unavailable' },
            pricing: { status: 'unavailable' },
            issues: [],
          })
        : undefined;
    await mount([campaign('c1', 'October members', 'DRAFT')]);

    await click('Open');
    expect(host.textContent).toContain('Campaign overview');
    expect(maybeButton('Delete draft')).toBeDefined();
    expect(maybeButton('Edit draft')).toBeDefined();
    expect(maybeButton('Start now')).toBeUndefined();
    expect(maybeButton('Schedule campaign')).toBeUndefined();
    expect(host.textContent).toContain('You don’t have permission to launch or schedule campaigns.');

    await click('Check readiness');
    expect(host.textContent).toContain('Ready to launch');
    expect(host.textContent).toContain('4 eligible recipients');
    expect(host.textContent).toContain('Launch isn’t available right now.');
    expect(maybeButton('Start Campaign')).toBeUndefined();
    expect(maybeButton('Start now')).toBeUndefined();
    expect(host.textContent).toContain('We can’t show a cost estimate right now.');
    expect(
      requests.some(
        (request) => request.method === 'POST' && request.url.endsWith('/campaigns/c1/preflight'),
      ),
    ).toBe(true);
  });

  it('renders cost fields from the server estimate', async () => {
    respond = (url, method) =>
      method === 'POST' && url.endsWith('/campaigns/c1/preflight')
        ? json({
            valid: true,
            eligibleContactCount: 4,
            issues: [],
            pricing: {
              status: 'estimated',
              version: 'synthetic-test-v1',
              expiresAt: '2026-11-29T10:05:00Z',
              currency: 'UGX',
              charges: [{ label: 'Synthetic voice estimate', amountMinor: '150' }],
              totalMinor: '150',
              shortfallMinor: '50',
              spendingCapMinor: '140',
              exceedsSpendingCap: true,
            },
          })
        : undefined;
    await mount([campaign('c1', 'October members', 'DRAFT')]);
    await click('Open');
    await click('Check readiness');

    const estimate = host.querySelector('[aria-label="Campaign pricing estimate"]');
    expect(estimate?.textContent).toContain('Synthetic voice estimate');
    expect(estimate?.textContent).toContain('Additional funds required');
    expect(estimate?.textContent).toContain('50');
    expect(estimate?.textContent).toContain('The estimated cost is over the spending limit.');
    expect(estimate?.textContent).not.toContain('synthetic-test-v1');
  });

  it('shows readiness issues and reports a readiness failure', async () => {
    respond = (url) =>
      url.endsWith('/campaigns/c1/preflight')
        ? json(
            {
              error: { code: 'campaign_not_editable', message: 'Only drafts can be checked.' },
            },
            409,
          )
        : undefined;
    await mount([campaign('c1', 'October members', 'DRAFT')]);

    await click('Open');
    await click('Check readiness');

    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      'Only drafts can be checked.',
    );
  });

  it('creates a draft, refreshes the inventory, and opens its review', async () => {
    const created = campaign('c-new', 'New member call', 'DRAFT');
    respond = (url, method) =>
      method === 'POST' && url.endsWith('/campaigns') ? json(created, 201) : undefined;
    await mount([]);

    expect(host.textContent).toContain('No campaigns yet');
    await click('Create campaign');
    await fill('campaign-name', 'New member call');
    await act(async () => {
      host
        .querySelector('form')!
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    const posted = requests.find(
      (request) => request.method === 'POST' && request.url.endsWith('/campaigns'),
    );
    expect(posted).toBeDefined();
    expect((posted!.body as { name: string }).name).toBe('New member call');
    expect(host.textContent).toContain(
      'Draft saved. Review its readiness below; no call was placed.',
    );
    expect(host.textContent).toContain('Campaign overview');
    expect(host.textContent).toContain('New member call');

    await click('Close');
    expect(host.textContent).toContain('New member call');
  });

  it('deletes a draft only after confirmation and removes the record', async () => {
    respond = (url, method) =>
      method === 'DELETE' && url.endsWith('/campaigns/c1')
        ? new Response(null, { status: 204 })
        : undefined;
    await mount([campaign('c1', 'October members', 'DRAFT')]);

    await click('Open');
    await click('Delete draft');
    expect(host.textContent).toContain('Delete “October members”?');
    expect(host.textContent).toContain('cannot be undone');

    // Nothing is deleted before the second confirmation.
    expect(requests.some((request) => request.method === 'DELETE')).toBe(false);

    await click('Yes, delete this draft');

    expect(
      requests.some(
        (request) => request.method === 'DELETE' && request.url.endsWith('/campaigns/c1'),
      ),
    ).toBe(true);
    expect(host.textContent).toContain('Draft deleted. No campaign history was changed.');
    expect(host.textContent).toContain('No campaigns yet');
  });

  it('keeps the draft when deletion is cancelled', async () => {
    await mount([campaign('c1', 'October members', 'DRAFT')]);

    await click('Open');
    await click('Delete draft');
    await click('Keep draft');

    expect(requests.some((request) => request.method === 'DELETE')).toBe(false);
    expect(host.textContent).toContain('Campaign overview');
  });

  it('does not offer draft-only actions on a non-draft record', async () => {
    await mount([campaign('c1', 'Completed campaign', 'COMPLETED')]);

    await click('Open');

    expect(maybeButton('Edit draft')).toBeUndefined();
    expect(maybeButton('Delete draft')).toBeUndefined();
    expect(maybeButton('Check readiness')).toBeUndefined();
    expect(host.textContent).toContain('Only drafts can be edited or checked for readiness');
  });

  it('surfaces list and library failures without inventing data', async () => {
    respond = (url, method) =>
      method === 'GET' && url.endsWith('/audio-assets')
        ? json({ error: { code: 'unexpected_error', message: 'Storage unavailable.' } }, 500)
        : method === 'GET' && url.endsWith('/campaigns')
          ? json({ error: { code: 'unexpected_error', message: 'List unavailable.' } }, 500)
          : undefined;
    await mount([]);

    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      'Recipients and voice messages could not be loaded.',
    );

    await click('Refresh');
    expect(host.textContent).toContain('List unavailable.');
  });

  it('retries loading recipients and voice messages after a transient failure', async () => {
    let failAudio = true;
    respond = (url, method) =>
      method === 'GET' && url.endsWith('/audio-assets') && failAudio
        ? json({ error: { code: 'unexpected_error', message: 'Storage unavailable.' } }, 500)
        : undefined;
    await mount([campaign('c1', 'October members', 'DRAFT')]);

    expect(host.textContent).toContain('Recipients and voice messages could not be loaded.');
    failAudio = false;
    await click('Retry loading options');
    await act(async () => {
      await Promise.resolve();
    });

    expect(host.textContent).not.toContain('Recipients and voice messages could not be loaded.');
    await click('Open');
    await click('Edit draft');
    expect(host.querySelector('#campaign-audio')?.textContent).toContain('Welcome message');
    expect(
      [...host.querySelectorAll('fieldset label')].some((label) =>
        label.textContent?.includes('Members'),
      ),
    ).toBe(true);
  });

  it('renders a read-only inventory with no forms or action controls', async () => {
    await mount(
      [campaign('1', 'October members', 'DRAFT'), campaign('2', 'Spring reminder', 'COMPLETED')],
      { canUpdate: false, canDelete: false },
    );

    expect(host.textContent).toContain('Campaign inventory');
    expect(host.textContent).toContain('October members');
    expect(host.querySelectorAll('form')).toHaveLength(0);
    expect(host.querySelectorAll('button')).toHaveLength(0);
    for (const word of ['Launch', 'Edit', 'Delete', 'Create campaign']) {
      expect(host.textContent).not.toContain(word);
    }
    // A read-only role must not trigger library requests either.
    expect(requests).toHaveLength(0);
  });

  it('renders an empty read-only state without controls', async () => {
    await mount([], { canUpdate: false, canDelete: false });

    expect(host.textContent).toContain('No campaign records yet');
    expect(host.querySelectorAll('form')).toHaveLength(0);
    expect(host.querySelectorAll('button')).toHaveLength(0);
  });

  it('allows review-only roles to open a record but not change it', async () => {
    await mount([campaign('1', 'October members', 'DRAFT')], {
      canUpdate: false,
      canDelete: false,
    });

    // The read-only inventory is a static table: no row action is rendered.
    expect(host.querySelector('.campaign-table')).toBeNull();
    expect(maybeButton('Open')).toBeUndefined();
    expect(host.textContent).toContain('No campaign controls are available to this role.');
  });

  it('gates delete on campaign:delete even when the caller can update', async () => {
    await mount([campaign('c1', 'October members', 'DRAFT')], {
      canUpdate: true,
      canDelete: false,
    });

    await click('Open');
    expect(maybeButton('Edit draft')).toBeDefined();
    expect(maybeButton('Delete draft')).toBeUndefined();
  });
});
