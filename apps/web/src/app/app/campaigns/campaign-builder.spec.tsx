// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { localDateTimeValue } from '../../../lib/datetime';
import type { Campaign } from '../../../lib/org-api';
import { CampaignBuilder } from './campaign-builder';

const baseCampaign: Campaign = {
  id: 'campaign-id',
  name: 'QA call',
  status: 'DRAFT',
  audioAssetId: 'asset-1',
  scheduledAt: '2026-11-05T14:30:00.000Z',
  retryMaxAttempts: 2,
  retryDelayMinutes: 30,
  audienceGroupIds: ['group-1'],
  createdAt: '2026-10-01T00:00:00.000Z',
  updatedAt: '2026-10-02T00:00:00.000Z',
};

const groups = [{ id: 'group-1', name: 'Members', memberCount: 3 }];
const assets = [{ id: 'asset-1', name: 'Welcome message', durationMs: 9000 }];

function setInputValue(input: HTMLInputElement, value: string): void {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('CampaignBuilder', () => {
  let root: Root | undefined;
  let host: HTMLDivElement | undefined;
  const onSaved = vi.fn();
  const onCancel = vi.fn();

  afterEach(() => {
    if (root) act(() => root?.unmount());
    host?.remove();
    root = undefined;
    host = undefined;
    onSaved.mockReset();
    onCancel.mockReset();
    vi.unstubAllGlobals();
  });

  async function mount(campaign: Campaign | null = null): Promise<void> {
    document.cookie = 'tv_csrf=test-token';
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
      root?.render(
        <CampaignBuilder
          organizationId="org-id"
          campaign={campaign}
          groups={groups}
          assets={assets}
          onSaved={onSaved}
          onCancel={onCancel}
        />,
      );
    });
  }

  function captureRequests(): Array<{ readonly url: string; readonly body: unknown }> {
    const requests: Array<{ readonly url: string; readonly body: unknown }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        requests.push({
          url: String(input),
          body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
        });
        return new Response(JSON.stringify({ ...baseCampaign, name: 'QA call' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }),
    );
    return requests;
  }

  it('renders the draft sections and never offers a launch action', async () => {
    await mount();

    expect(host!.querySelector('[aria-label="Campaign setup steps"]')).not.toBeNull();
    expect(host!.textContent).toContain('Draft workspace');
    expect(host!.textContent).toContain('No outbound activity');
    for (const section of [
      'Campaign details',
      'Message audio',
      'Target audience',
      'Schedule & retry settings',
      'Review before saving',
    ]) {
      expect(host!.textContent).toContain(section);
    }
    expect(host!.textContent).toContain('Welcome message');
    expect(host!.textContent).toContain('Members');
    expect(host!.querySelector('button[type="submit"]')?.textContent).toBe('Save draft');
    expect(host!.textContent?.toLowerCase()).not.toContain('launch');
    for (const href of [
      '/app/audio?organization=org-id',
      '/app/contacts?organization=org-id',
      '/app/contact-groups?organization=org-id',
    ]) {
      expect(host!.querySelector(`a[href="${href}"]`)).not.toBeNull();
    }
  });

  it('shows an empty audience and audio state without requesting them', async () => {
    document.cookie = 'tv_csrf=test-token';
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      root?.render(
        <CampaignBuilder
          organizationId="org-id"
          campaign={null}
          groups={[]}
          assets={[]}
          onSaved={onSaved}
          onCancel={onCancel}
        />,
      );
    });

    expect(host.textContent).toContain('No audio assets yet');
    expect(host.textContent).toContain('No contact groups available');
    // The workspace owns these lists; the editor must not fetch per row.
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('advances one visible step at a time and previews saved audio through the private route', async () => {
    await mount(baseCampaign);
    function visibleStep(): string | null {
      return host!.querySelector('form section[aria-labelledby]:not([hidden]) h3')!.textContent;
    }
    async function click(label: string): Promise<void> {
      const button = [...host!.querySelectorAll('button')].find(
        (item) => item.textContent === label,
      )!;
      await act(async () => button.click());
    }
    expect(visibleStep()).toBe('Campaign details');
    await click('Continue');
    expect(visibleStep()).toBe('Message audio');
    expect(host!.querySelector('audio')?.getAttribute('src')).toBe(
      '/api/organizations/org-id/audio-assets/asset-1/content',
    );
    await click('Continue');
    expect(visibleStep()).toBe('Target audience');
    expect(host!.textContent).toContain('3 contacts');
    await click('Back');
    expect(visibleStep()).toBe('Message audio');
    expect(host!.querySelector<HTMLSelectElement>('#campaign-audio')?.value).toBe('asset-1');
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('displays a stored instant in local time and submits an offset-bearing instant', async () => {
    const requests = captureRequests();
    await mount(baseCampaign);

    const schedule = host!.querySelector<HTMLInputElement>('#campaign-scheduled-at')!;
    // Regression for the UTC-in-a-local-control bug. The helper's own spec
    // proves it uses local getters; here the editor must simply display the
    // helper's value. Under a UTC runner local and UTC clocks legitimately
    // coincide, so comparing against a hard-coded UTC string would be wrong.
    expect(schedule.value).toBe(localDateTimeValue(baseCampaign.scheduledAt));

    await act(async () => {
      setInputValue(schedule, '2026-12-24T09:15');
    });

    const form = host!.querySelector('form')!;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    const patch = requests.find((request) => request.url.endsWith('/campaigns/campaign-id'));
    expect(patch).toBeDefined();
    const body = patch!.body as { scheduledAt: string; audienceGroupIds: string[] };
    expect(body.scheduledAt).toBe(new Date('2026-12-24T09:15').toISOString());
    expect(body.scheduledAt).toMatch(/Z$/);
    expect(body.audienceGroupIds).toEqual(['group-1']);
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it('creates a draft and clears the schedule when the operator removes it', async () => {
    const requests = captureRequests();
    await mount(null);

    const name = host!.querySelector<HTMLInputElement>('#campaign-name')!;
    await act(async () => {
      setInputValue(name, 'New member call');
    });

    const form = host!.querySelector('form')!;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    const post = requests.find((request) => request.url.endsWith('/campaigns'));
    expect(post).toBeDefined();
    const body = post!.body as { name: string; scheduledAt: string | null };
    expect(body.name).toBe('New member call');
    expect(body.scheduledAt).toBeNull();
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it('reports a save failure without claiming the draft was saved', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        return new Response(
          JSON.stringify({
            error: { code: 'campaign_not_editable', message: 'Only drafts can be edited.' },
          }),
          { status: 409, headers: { 'content-type': 'application/json' } },
        );
      }),
    );
    await mount(baseCampaign);

    const form = host!.querySelector('form')!;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    const alert = host!.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain('Only drafts can be edited.');
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('displays the estimate nested in the preflight response', async () => {
    // Regression: the builder cast the whole preflight view to PriceInfo, so
    // `status` was undefined and an issued estimate never displayed.
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        const body = (data: unknown) =>
          new Response(JSON.stringify(data), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        if (url.includes('/wallet')) return body({ currency: 'UGX', amountMinor: '1000' });
        if (url.endsWith('/preflight') && method === 'POST') {
          return body({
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
        return body({ ...baseCampaign, name: 'QA call' });
      }),
    );
    await mount(baseCampaign);
    async function click(label: string): Promise<void> {
      const el = [...host!.querySelectorAll('button')].find((item) => item.textContent === label)!;
      await act(async () => el.click());
    }
    await click('Continue');
    await click('Continue');
    await click('Continue');
    await click('Continue');
    await click('Calculate estimated cost');
    for (let i = 0; i < 20; i += 1) {
      await act(async () => {
        await Promise.resolve();
      });
    }
    expect(host!.textContent).toContain('Total: UGX 100');
    expect(host!.textContent).toContain('Voice: UGX 100');
  });

  it('refuses to save an audience of more than 20 groups without sending', async () => {
    const manyGroups = Array.from({ length: 21 }, (_, i) => ({
      id: `group-${i + 1}`,
      name: `Group ${i + 1}`,
    }));
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify(baseCampaign), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    document.cookie = 'tv_csrf=test-token';
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
      root?.render(
        <CampaignBuilder
          organizationId="org-id"
          campaign={null}
          groups={manyGroups}
          assets={assets}
          onSaved={onSaved}
          onCancel={onCancel}
        />,
      );
    });
    const name = host!.querySelector<HTMLInputElement>('#campaign-name')!;
    await act(async () => {
      setInputValue(name, 'Big audience');
    });
    for (const box of host!.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')) {
      await act(async () => {
        box.click();
      });
    }
    const form = host!.querySelector('form')!;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    const alert = host!.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain('at most 20 contact groups');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
  });

  function visibleStepTitle(): string | null {
    return (
      host!.querySelector('form section[aria-labelledby]:not([hidden]) h3')?.textContent ?? null
    );
  }

  async function clickButton(label: string): Promise<void> {
    const el = [...host!.querySelectorAll('button')].find((item) => item.textContent === label)!;
    await act(async () => el.click());
  }

  async function settlePromises(): Promise<void> {
    for (let i = 0; i < 10; i += 1) {
      await act(async () => {
        await Promise.resolve();
      });
    }
  }

  it('lands on the Audience step when estimating cost without an audience', async () => {
    // Regression: the estimate guard always jumped back to Step 1 (Details),
    // even when the only missing input was the audience on Step 3.
    const sent: Array<{ url: string; method: string }> = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      sent.push({ url: String(input), method: init?.method ?? 'GET' });
      return new Response(JSON.stringify(baseCampaign), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    await mount(null);
    await act(async () => {
      setInputValue(host!.querySelector<HTMLInputElement>('#campaign-name')!, 'Estimate QA');
    });
    const audio = host!.querySelector<HTMLSelectElement>('#campaign-audio')!;
    const audioSetter = Object.getOwnPropertyDescriptor(
      window.HTMLSelectElement.prototype,
      'value',
    )!.set!;
    await act(async () => {
      audioSetter.call(audio, 'asset-1');
      audio.dispatchEvent(new Event('input', { bubbles: true }));
      audio.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await clickButton('Continue');
    await clickButton('Continue');
    await clickButton('Continue');
    await clickButton('Continue');
    expect(visibleStepTitle()).toBe('Review before saving');

    await clickButton('Calculate estimated cost');
    await settlePromises();

    expect(host!.querySelector('[role="alert"]')?.textContent).toContain(
      'Complete details, audience, and audio before estimating cost.',
    );
    expect(visibleStepTitle()).toBe('Target audience');
    expect(sent.some((r) => r.url.includes('/preflight'))).toBe(false);
    expect(sent.some((r) => r.method === 'POST' || r.method === 'PATCH')).toBe(false);
  });

  it('lands on the Message step when estimating cost without audio', async () => {
    const sent: Array<{ url: string; method: string }> = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      sent.push({ url: String(input), method: init?.method ?? 'GET' });
      return new Response(JSON.stringify(baseCampaign), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    await mount(null);
    await act(async () => {
      setInputValue(host!.querySelector<HTMLInputElement>('#campaign-name')!, 'Estimate QA');
    });
    const box = host!.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    await act(async () => {
      box.click();
    });
    await clickButton('Continue');
    await clickButton('Continue');
    await clickButton('Continue');
    await clickButton('Continue');
    expect(visibleStepTitle()).toBe('Review before saving');

    await clickButton('Calculate estimated cost');
    await settlePromises();

    expect(host!.querySelector('[role="alert"]')?.textContent).toContain(
      'Complete details, audience, and audio before estimating cost.',
    );
    expect(visibleStepTitle()).toBe('Message audio');
    expect(sent.some((r) => r.url.includes('/preflight'))).toBe(false);
    expect(sent.some((r) => r.method === 'POST' || r.method === 'PATCH')).toBe(false);
  });
});
