import { afterEach, describe, expect, it, vi } from 'vitest';
import { searchContacts, type Contact } from './contacts';
import { filterGroups, pageOfGroups, type ContactGroup } from './contact-groups';

/**
 * FE-004 performance harness (synthetic data only).
 *
 * Measures the exact client paths the groups UI uses at a realistic upper
 * scale: the membership picker (`searchContacts`, server-filtered and
 * cursor-paged) and the groups directory filter (`filterGroups`). The fetch
 * stub reproduces the API's contract — filter first, then slice by cursor —
 * so page counts and the 20-page truncation are what the browser would see.
 * Timings are reported to the test log; assertions cover correctness and a
 * generous responsiveness bound, not machine-specific speed.
 */

const TOTAL = 10_000;

function syntheticContacts(): Contact[] {
  return Array.from({ length: TOTAL }, (_, index) => ({
    id: `20000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    name: `Synthetic Person ${index}`,
    phone: `+256700${String(index).padStart(6, '0')}`,
    email: null,
    voiceConsent: 'NOT_RECORDED' as const,
    voiceConsentAt: null,
    suppressed: false,
    suppressedAt: null,
    groups: [],
    createdAt: '2026-10-24T00:00:00Z',
    updatedAt: '2026-10-24T00:00:00Z',
  }));
}

function syntheticGroups(): ContactGroup[] {
  return Array.from({ length: TOTAL }, (_, index) => ({
    id: `10000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    name: `Audience ${index}`,
    createdAt: '2026-10-24T00:00:00Z',
    updatedAt: '2026-10-24T00:00:00Z',
    memberCount: index % 7,
  }));
}

describe('FE-004 scale harness: 10,000 synthetic contacts and groups', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('finds one contact at the end of a 10,000-contact organization in a single filtered page', async () => {
    const contacts = syntheticContacts();
    let calls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (path: string) => {
        calls += 1;
        const url = new URL(path, 'https://test.invalid');
        const search = url.searchParams.get('search') ?? '';
        const limit = Number(url.searchParams.get('limit') ?? '50');
        const cursor = url.searchParams.get('cursor');
        const matches = contacts.filter((contact) =>
          (contact.name ?? '').toLowerCase().includes(search.toLowerCase()),
        );
        const start = cursor ? matches.findIndex((contact) => contact.id === cursor) + 1 : 0;
        const items = matches.slice(start, start + limit);
        return new Response(
          JSON.stringify({
            items,
            nextCursor: items.length === limit ? items.at(-1)!.id : null,
          }),
          { status: 200 },
        );
      }),
    );
    const started = performance.now();
    const result = await searchContacts('org-a', 'Person 9999');
    const elapsed = performance.now() - started;
    process.stdout.write(
      `[fe-004-perf] targeted search over ${TOTAL} contacts: ${elapsed.toFixed(1)}ms, ${calls} request(s), ${result.items.length} match(es)\n`,
    );
    expect(result.items.map((contact) => contact.name)).toEqual(['Synthetic Person 9999']);
    expect(result.truncated).toBe(false);
    expect(calls).toBe(1);
    expect(elapsed).toBeLessThan(15_000);
  });

  it('caps a broad 10,000-match search at 20 pages and reports truncation instead of omitting silently', async () => {
    const contacts = syntheticContacts();
    let calls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (path: string) => {
        calls += 1;
        const url = new URL(path, 'https://test.invalid');
        const limit = Number(url.searchParams.get('limit') ?? '50');
        const cursor = url.searchParams.get('cursor');
        const start = cursor ? contacts.findIndex((contact) => contact.id === cursor) + 1 : 0;
        const items = contacts.slice(start, start + limit);
        return new Response(
          JSON.stringify({
            items,
            nextCursor: items.length === limit ? items.at(-1)!.id : null,
          }),
          { status: 200 },
        );
      }),
    );
    const started = performance.now();
    const result = await searchContacts('org-a', 'Synthetic');
    const elapsed = performance.now() - started;
    process.stdout.write(
      `[fe-004-perf] broad search over ${TOTAL} contacts: ${elapsed.toFixed(1)}ms, ${calls} request(s), ${result.items.length} items, truncated=${result.truncated}\n`,
    );
    expect(calls).toBe(20);
    expect(result.items).toHaveLength(1_000);
    expect(result.truncated).toBe(true);
    expect(elapsed).toBeLessThan(15_000);
  });

  it('filters and paginates 10,000 groups for the directory search', () => {
    const groups = syntheticGroups();
    const started = performance.now();
    const matches = filterGroups(groups, 'audience 999');
    const page = pageOfGroups(matches, 25);
    const elapsed = performance.now() - started;
    process.stdout.write(
      `[fe-004-perf] filterGroups over ${TOTAL} groups: ${elapsed.toFixed(1)}ms, ${matches.length} match(es)\n`,
    );
    expect(matches.map((group) => group.name)).toEqual(
      expect.arrayContaining(['Audience 999', 'Audience 9990', 'Audience 9999']),
    );
    expect(page).toHaveLength(Math.min(25, matches.length));
    expect(elapsed).toBeLessThan(15_000);

    const all = filterGroups(groups, '');
    expect(all).toHaveLength(TOTAL);
    expect(pageOfGroups(all, 50)).toHaveLength(50);
  });
});
