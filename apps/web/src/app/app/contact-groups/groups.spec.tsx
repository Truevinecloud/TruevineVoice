// @vitest-environment happy-dom
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GroupsView } from './GroupsView';
import type { ContactGroup } from '../../../lib/contact-groups';
import type { Contact } from '../../../lib/contacts';

const initial: ContactGroup = {
  id: 'group-1',
  name: 'Customers',
  memberCount: 0,
  createdAt: '2026-10-24T00:00:00Z',
  updatedAt: '2026-10-25T00:00:00Z',
};
const contact: Contact = {
  id: 'contact-1',
  name: 'Synthetic Ada',
  phone: '+12025550101',
  email: null,
  voiceConsent: 'NOT_RECORDED',
  voiceConsentAt: null,
  suppressed: false,
  suppressedAt: null,
  groups: [],
  createdAt: initial.createdAt,
  updatedAt: initial.createdAt,
};
const secondContact: Contact = {
  ...contact,
  id: 'contact-2',
  name: 'Synthetic Bea',
  phone: '+12025550102',
};

let root: Root;
let host: HTMLDivElement;
let fetchMock: ReturnType<typeof vi.fn>;
let groups: ContactGroup[];
let members: Contact[];
const base = '/api/organizations/org-a/contact-groups';

function reply(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}
function button(label: string) {
  const found =
    [...host.querySelectorAll('button')].find((entry) => entry.textContent?.trim() === label) ??
    [...document.body.querySelectorAll('button')].find(
      (entry) => entry.textContent?.trim() === label,
    );
  if (!found) throw new Error('Missing button ' + label);
  return found;
}
async function click(label: string) {
  await act(async () => {
    button(label).click();
  });
}
async function fill(id: string, value: string) {
  await act(async () => {
    const input = host.querySelector<HTMLInputElement>('#' + CSS.escape(id))!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function submit(selector: string) {
  await act(async () => {
    host
      .querySelector(selector)!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
}
async function submitFormOf(id: string) {
  await submit(
    '#' +
      CSS.escape(id) +
      ' form, form:has(> #' +
      CSS.escape(id) +
      '), form:has(#' +
      CSS.escape(id) +
      ')',
  );
}
async function mount(canCreate = true, canUpdate = true) {
  await act(async () => {
    root.render(
      <GroupsView
        organizationId="org-a"
        organizationName="Synthetic QA tenant"
        canCreate={canCreate}
        canUpdate={canUpdate}
      />,
    );
  });
}
function menuButton(label: string) {
  const found = host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  if (!found) throw new Error('Missing menu button ' + label);
  return found;
}
async function openMenu(groupName = 'Customers') {
  await act(async () => {
    menuButton(`Actions for ${groupName}`).click();
  });
}
async function viewGroup(groupName = 'Customers') {
  await openMenu(groupName);
  await click('View group');
}
function drawer() {
  return [...host.querySelectorAll<HTMLElement>('[role="dialog"]')].find((entry) =>
    (entry.getAttribute('aria-label') ?? '').startsWith('Group details for'),
  );
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.cookie = 'tv_csrf=synthetic-csrf; path=/';
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  groups = [{ ...initial }];
  members = [];
  fetchMock = vi
    .fn()
    .mockImplementation(async (path: string, options: { method: string; body?: string }) => {
      const url = new URL(path, 'https://test.invalid');
      const method = options.method;
      if (url.pathname === base && method === 'GET') return reply(groups);
      if (url.pathname === base && method === 'POST') {
        const added: ContactGroup = {
          ...initial,
          id: 'group-2',
          name: JSON.parse(options.body!).name,
        };
        groups.push(added);
        return reply(added, 201);
      }
      if (/^\/api\/organizations\/org-a\/contact-groups\/[^/]+$/.test(url.pathname)) {
        const found = groups.find((group) => url.pathname.endsWith('/' + group.id))!;
        if (method === 'PATCH') {
          groups = groups.map((group) =>
            group.id === found.id ? { ...group, name: JSON.parse(options.body!).name } : group,
          );
          return reply(groups.find((group) => group.id === found.id));
        }
        if (method === 'DELETE') {
          groups = groups.filter((group) => group.id !== found.id);
          return reply({ deleted: true });
        }
        return reply(found);
      }
      if (
        url.pathname.endsWith('/contacts/contact-1') ||
        url.pathname.endsWith('/contacts/contact-2')
      ) {
        const contactId = url.pathname.split('/').at(-1)!;
        if (method === 'POST') {
          if (!members.some((entry) => entry.id === contactId))
            members = [...members, contactId === 'contact-1' ? contact : secondContact];
        } else {
          members = members.filter((entry) => entry.id !== contactId);
        }
        groups = groups.map((group) =>
          group.id === 'group-1' ? { ...group, memberCount: members.length } : group,
        );
        return reply({ member: method === 'POST', changed: true }, method === 'POST' ? 201 : 200);
      }
      if (url.pathname.includes('/contact-groups/') && url.pathname.endsWith('/contacts'))
        return reply({ items: members, nextCursor: null });
      if (url.pathname === '/api/organizations/org-a/contacts')
        return reply({ items: [contact, secondContact], nextCursor: null });
      throw new Error('Unexpected request ' + method + ' ' + path);
    });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe('Contact groups directory, drawer and dialogs', () => {
  it('creates a group from the modal dialog and refreshes the directory', async () => {
    await mount();
    expect(host.textContent).toContain('Customers');
    await click('Create group');
    expect(host.querySelector('.group-editor-form')).not.toBeNull();
    await fill('group-name', 'New segment');
    await submit('.group-editor-form');
    expect(host.textContent).toContain('Group created.');
    expect(fetchMock.mock.calls).toContainEqual([
      base,
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ name: 'New segment' }),
        headers: expect.objectContaining({ 'x-truevine-csrf': 'synthetic-csrf' }),
      }),
    ]);
    expect(host.textContent).toContain('New segment');
  });

  it('validates the group name before any request and preserves the values', async () => {
    await mount();
    await click('Create group');
    await fill('group-name', '   ');
    const callsBefore = fetchMock.mock.calls.length;
    await submit('.group-editor-form');
    expect(host.textContent).toContain('Group name is required.');
    expect(fetchMock.mock.calls.length).toBe(callsBefore);
    await fill('group-name', 'a'.repeat(121));
    await submit('.group-editor-form');
    expect(host.textContent).toContain('Group name must be 1 to 120 characters.');
    expect(fetchMock.mock.calls.length).toBe(callsBefore);
  });

  it('shows the three-dot menu with only the actions the permissions allow', async () => {
    await mount();
    await openMenu();
    // Menu is rendered in a portal (document.body), check both host and document.body
    const menuText = host.textContent + document.body.textContent;
    for (const label of ['View group', 'Edit group', 'Manage members', 'Delete group']) {
      expect(menuText).toContain(label);
    }
    await act(async () => {
      menuButton('Actions for Customers').click();
    });
    await mount(false, false);
    await openMenu();
    // Check document.body for portal-rendered menu
    const menuText2 = host.textContent + document.body.textContent;
    expect(menuText2).toContain('View group');
    expect(menuText2).not.toContain('Edit group');
    expect(menuText2).not.toContain('Manage members');
    expect(menuText2).not.toContain('Delete group');
    expect(menuText2).not.toContain('Create group');
  });

  it('edits from the drawer with a discard confirmation, then returns to the drawer', async () => {
    await mount();
    await viewGroup();
    expect(drawer()).not.toBeUndefined();
    expect(drawer()!.textContent).toContain('This group has no contacts.');
    await click('Edit group');
    expect(host.querySelector<HTMLInputElement>('#group-name')!.value).toBe('Customers');
    await fill('group-name', 'Renamed segment');
    await click('Cancel');
    expect(host.textContent).toContain('Discard your changes?');
    await click('Keep editing');
    expect(host.querySelector<HTMLInputElement>('#group-name')!.value).toBe('Renamed segment');
    await submit('.group-editor-form');
    expect(drawer()).not.toBeUndefined();
    expect(drawer()!.textContent).toContain('Renamed segment');
    expect(drawer()!.textContent).toContain('Group renamed.');
    expect(
      fetchMock.mock.calls.some(
        ([path, options]) =>
          path === base + '/group-1' && (options as { method: string }).method === 'PATCH',
      ),
    ).toBe(true);
  });

  it('discarding an edit restores the drawer with the original group', async () => {
    await mount();
    await viewGroup();
    await click('Edit group');
    await fill('group-name', 'Unsaved name');
    await click('Cancel');
    await click('Discard changes');
    expect(drawer()).not.toBeUndefined();
    expect(drawer()!.textContent).toContain('Customers');
    expect(drawer()!.textContent).not.toContain('Unsaved name');
    expect(
      fetchMock.mock.calls.some(
        ([, options]) => (options as { method: string }).method === 'PATCH',
      ),
    ).toBe(false);
  });

  it('deletes only after confirmation, explains membership and campaign effects, and keeps contacts', async () => {
    await mount();
    await viewGroup();
    await click('Delete group');
    expect(document.body.textContent).toContain('Delete “Customers”?');
    expect(document.body.textContent).toContain('campaign history are kept');
    expect(document.body.textContent).toContain('cannot be undone');
    await click('Cancel');
    expect(
      fetchMock.mock.calls.some(
        ([, options]) => (options as { method: string }).method === 'DELETE',
      ),
    ).toBe(false);
    expect(drawer()).not.toBeUndefined();
    await click('Delete group');
    const confirm = [...document.body.querySelectorAll('button')].find(
      (entry) => entry.textContent?.trim() === 'Delete group',
    )!;
    await act(async () => confirm.click());
    expect(host.textContent).toContain('Group deleted. Contacts were kept.');
    expect(
      fetchMock.mock.calls
        .filter(([, options]) => (options as { method: string }).method === 'DELETE')
        .map(([path]) => path),
    ).toEqual([base + '/group-1']);
  });

  it('renders the delete confirmation in a viewport portal with Escape, focus and scroll lock', async () => {
    await mount();
    await viewGroup();
    await click('Delete group');
    const backdrop = document.body.querySelector('.dialog-backdrop');
    expect(backdrop).not.toBeNull();
    expect(host.contains(backdrop)).toBe(false);
    expect(document.body.querySelector('[aria-labelledby="confirm-dialog-title"]')).not.toBeNull();
    expect(document.body.style.overflow).toBe('hidden');
    expect(document.activeElement?.textContent?.trim()).toBe('Cancel');
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(document.body.querySelector('[aria-labelledby="confirm-dialog-title"]')).toBeNull();
    // The details drawer underneath still owns the scroll lock.
    expect(document.body.style.overflow).toBe('hidden');
    expect(
      fetchMock.mock.calls.some(([, options]) => (options as { method: string }).method === 'DELETE'),
    ).toBe(false);
    await act(async () => {
      host.querySelector<HTMLButtonElement>('button[aria-label="Close group details"]')!.click();
    });
    expect(document.body.style.overflow).toBe('');
  });

  it('finds contacts, adds several at once, marks duplicates, and removes without deleting the contact', async () => {
    await mount();
    await viewGroup();
    await fill('group-contact-search', 'Synthetic');
    await submitFormOf('group-contact-search');
    expect(host.textContent).toContain('Synthetic Ada');
    expect(host.textContent).toContain('Synthetic Bea');
    const checkboxes = [
      ...host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'),
    ].filter((entry) => entry.getAttribute('aria-label')?.startsWith('Select'));
    expect(checkboxes).toHaveLength(2);
    for (const box of checkboxes)
      await act(async () => {
        box.click();
      });
    await click('Add selected contacts (2)');
    expect(drawer()!.textContent).toContain('Added 2 contacts to the group.');
    expect(drawer()!.textContent).toContain('2 contacts');
    expect(host.textContent).toContain('In group');
    const disabled = [...host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].filter(
      (entry) => entry.disabled,
    );
    expect(disabled.length).toBeGreaterThanOrEqual(2);
    await act(async () => {
      host
        .querySelector<HTMLButtonElement>('button[aria-label="Remove Synthetic Ada from group"]')!
        .click();
    });
    expect(drawer()!.textContent).toContain('Contact removed from group. The contact was kept.');
    expect(
      fetchMock.mock.calls
        .filter(([, options]) => (options as { method: string }).method === 'DELETE')
        .map(([path]) => path),
    ).toEqual([base + '/group-1/contacts/contact-1']);
  });

  it.each([
    ['contact_group_exists', 409, 'A group with this name already exists.'],
    ['invalid_contact', 400, 'Group name must be 1 to 120 characters.'],
    ['permission_denied', 403, 'Permission denied.'],
    ['contact_group_not_found', 404, 'Group not found.'],
    ['server_error', 500, 'Unable to save group.'],
    ['unauthenticated', 401, 'Sign in again.'],
    ['terms_acceptance_required', 403, 'Review terms.'],
  ])('shows %s and retains the submitted editor values', async (code, status, message) => {
    await mount();
    await viewGroup();
    await click('Edit group');
    await fill('group-name', 'Correction');
    fetchMock.mockResolvedValueOnce(reply({ error: { code, message } }, status));
    await submit('.group-editor-form');
    expect(host.querySelector('[role="alert"]')!.textContent).toContain(message);
    expect(host.querySelector<HTMLInputElement>('#group-name')!.value).toBe('Correction');
    expect(host.textContent).not.toContain('Group renamed.');
    if (status === 401) expect(host.querySelector('a[href^="/sign-in"]')).not.toBeNull();
    if (code === 'terms_acceptance_required')
      expect(host.querySelector('a[href="/accept-terms"]')).not.toBeNull();
  });

  it('shows a campaign dependency refusal inside the delete confirmation and keeps the group', async () => {
    await mount();
    await viewGroup();
    await click('Delete group');
    fetchMock.mockResolvedValueOnce(
      reply(
        {
          error: {
            code: 'contact_group_in_use',
            message: 'This group is used by one or more campaigns.',
          },
        },
        409,
      ),
    );
    const confirm = [...document.body.querySelectorAll('button')].find(
      (entry) => entry.textContent?.trim() === 'Delete group',
    )!;
    await act(async () => confirm.click());
    expect(document.querySelector('[aria-labelledby="confirm-dialog-title"]')).not.toBeNull();
    expect(document.body.textContent).toContain('used by one or more campaigns');
    await click('Cancel');
    expect(drawer()).not.toBeUndefined();
    expect(host.querySelector('tbody')!.textContent).toContain('Customers');
  });

  it('hides every write for read-only members while retaining viewing', async () => {
    await mount(false, false);
    expect(host.textContent).not.toContain('Create group');
    await viewGroup();
    expect(drawer()).not.toBeUndefined();
    expect(host.textContent).not.toContain('Edit group');
    expect(host.textContent).not.toContain('Add existing contacts');
    expect(host.textContent).not.toContain('Delete group');
    expect(
      fetchMock.mock.calls.every(([, options]) => (options as { method: string }).method === 'GET'),
    ).toBe(true);
  });

  it('preserves the directory search after closing the drawer', async () => {
    groups = [{ ...initial }, { ...initial, id: 'group-9', name: 'Vendors' }];
    await mount();
    await fill('group-search', 'vend');
    await submitFormOf('group-search');
    expect(host.querySelector('tbody')!.textContent).toContain('Vendors');
    expect(host.querySelector('tbody')!.textContent).not.toContain('Customers');
    await act(async () => viewGroup('Vendors'));
    expect(drawer()).not.toBeUndefined();
    await act(async () => {
      host.querySelector<HTMLButtonElement>('button[aria-label="Close group details"]')!.click();
    });
    expect(drawer()).toBeUndefined();
    expect(host.querySelector<HTMLInputElement>('#group-search')!.value).toBe('vend');
    expect(host.querySelector('tbody')!.textContent).toContain('Vendors');
  });

  it('paginates the directory and summarizes what is shown', async () => {
    groups = Array.from({ length: 30 }, (_, index) => ({
      ...initial,
      id: `group-${index + 1}`,
      name: `Group ${String(index + 1).padStart(2, '0')}`,
    }));
    await mount();
    await act(async () => {
      const select = host.querySelector<HTMLSelectElement>('#group-page-size')!;
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(
        select,
        '25',
      );
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(host.querySelector('tbody')!.textContent).toContain('Group 25');
    expect(host.querySelector('tbody')!.textContent).not.toContain('Group 26');
    expect(host.textContent).toContain('Showing 25 of 30 groups');
    await click('Load more groups');
    expect(host.querySelector('tbody')!.textContent).toContain('Group 30');
    expect(host.textContent).toContain('Showing 30 of 30 groups');
  });

  it('searches members inside the drawer and loads further member pages', async () => {
    await mount();
    fetchMock
      .mockResolvedValueOnce(reply(initial))
      .mockResolvedValueOnce(reply({ items: [contact], nextCursor: 'contact-1' }));
    await viewGroup();
    fetchMock.mockResolvedValueOnce(reply({ items: [{ ...secondContact }], nextCursor: null }));
    await click('Load more group contacts');
    expect(fetchMock.mock.lastCall![0]).toBe(base + '/group-1/contacts?limit=50&cursor=contact-1');
    expect(drawer()!.textContent).toContain('Synthetic Ada');
    expect(drawer()!.textContent).toContain('Synthetic Bea');
    await fill('group-member-search', 'Ada');
    await submitFormOf('group-member-search');
    await act(async () => undefined);
    expect(String(fetchMock.mock.lastCall![0])).toContain('search=Ada');
  });

  it('shows empty, loading and load-failure states with retry', async () => {
    let release!: (value: Response) => void;
    fetchMock.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          release = resolve;
        }),
    );
    await mount();
    expect(host.querySelector('.contact-skeleton')).not.toBeNull();
    await act(async () => {
      release(reply({ error: { code: 'server_error', message: 'Unavailable' } }, 500));
    });
    expect(host.querySelector('[role="alert"]')!.textContent).toContain('Unavailable');
    groups = [];
    await click('Try again');
    expect(host.textContent).toContain('No groups yet');
  });

  it('tells the user when a broad candidate search is capped instead of silently omitting matches', async () => {
    await mount();
    await viewGroup();
    fetchMock.mockImplementation(async (path: string) => {
      const url = new URL(path, 'https://test.invalid');
      if (url.pathname === '/api/organizations/org-a/contacts') {
        const cursor = url.searchParams.get('cursor');
        const page = cursor ? Number(cursor.split('-')[1]) + 1 : 1;
        return reply({
          items: [{ ...contact, id: `contact-${page}`, groups: [] }],
          nextCursor: `cursor-${page}`,
        });
      }
      throw new Error('Unexpected request ' + path);
    });
    await fill('group-contact-search', 'Ada');
    await submitFormOf('group-contact-search');
    await act(async () => undefined);
    const searchCalls = fetchMock.mock.calls.filter(([path]) =>
      String(path).includes('/organizations/org-a/contacts?'),
    );
    expect(searchCalls).toHaveLength(20);
    expect(host.textContent).toContain('Refine your search to see other matches');
    expect(host.textContent).toContain('Showing the first 20 matching contacts');
  });

  it('BUG-008: exposes short mobile metric labels alongside the full labels', async () => {
    await mount();
    const metrics = host.querySelector('.contact-metrics--three');
    expect(metrics).not.toBeNull();
    const short = [...metrics!.querySelectorAll('.contact-metrics__label--short')].map(
      (entry) => entry.textContent,
    );
    expect(short).toEqual(['Groups', 'Members', 'Empty']);
    const terms = [...metrics!.querySelectorAll('dt')].map((entry) =>
      entry.getAttribute('aria-label'),
    );
    expect(terms).toEqual(['Total groups', 'Group memberships', 'Empty groups']);
  });

  it('BUG-012: Escape in a dirty edit dialog shows the discard confirmation and preserves the values', async () => {
    await mount();
    await viewGroup();
    await click('Edit group');
    await fill('group-name', 'Unsaved name');
    const input = host.querySelector<HTMLInputElement>('#group-name')!;
    await act(async () => {
      input.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
    });
    expect(host.textContent).toContain('Discard your changes?');
    expect(host.querySelector<HTMLInputElement>('#group-name')!.value).toBe('Unsaved name');
    await click('Discard changes');
    expect(drawer()).not.toBeUndefined();
    expect(drawer()!.textContent).toContain('Customers');
  });

  it('BUG-012: Escape cannot cancel the delete confirmation while the delete is in flight', async () => {
    await mount();
    await viewGroup();
    await click('Delete group');
    let release!: (value: Response) => void;
    fetchMock.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          release = resolve;
        }),
    );
    const confirm = [...document.body.querySelectorAll('button')].find(
      (entry) => entry.textContent?.trim() === 'Delete group',
    )!;
    await act(async () => {
      confirm.click();
    });
    const focused = document.activeElement as HTMLElement;
    await act(async () => {
      focused.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
    });
    expect(document.body.querySelector('[aria-labelledby="confirm-dialog-title"]')).not.toBeNull();
    await act(async () => {
      release(reply({ deleted: true }));
    });
    expect(host.textContent).toContain('Group deleted. Contacts were kept.');
  });
});

describe('FE-004 final QA CSS contracts (BUG-008 to BUG-013)', () => {
  const cssPath = [
    join(process.cwd(), 'apps/web/src/app/globals.css'),
    join(process.cwd(), 'src/app/globals.css'),
  ].find((candidate) => existsSync(candidate))!;
  const css = readFileSync(cssPath, 'utf8');

  function lastBlock(selector: string): string {
    const pattern = new RegExp(
      selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\{([^}]*)\\}',
      'g',
    );
    const blocks = [...css.matchAll(pattern)].map((match) => match[1]!);
    return blocks.at(-1) ?? '';
  }

  it('BUG-009/013: standalone danger buttons carry the shared button metrics and icon gap', () => {
    const danger = lastBlock('.button-danger');
    expect(danger).toContain('display: inline-flex');
    expect(danger).toContain('min-height: 2.75rem');
    expect(danger).toContain('padding: 0.6rem 1.2rem');
    expect(danger).toContain('border-radius: 0.5rem');
    expect(danger).toContain('gap: 0.45rem');
    expect(danger).toContain('color: #ffffff');
    expect(lastBlock('.button-secondary')).toContain('min-height: 2.75rem');
    expect(css).toMatch(/\.button-primary \{[^}]*gap: 0\.45rem;/);
    expect(css).toMatch(/\.button-secondary \{[^}]*gap: 0\.45rem;/);
  });

  it('BUG-008: metric terms never break mid-word and short labels swap in on small screens', () => {
    const term = lastBlock('.contact-metrics dt');
    expect(term).toContain('overflow-wrap: normal');
    expect(term).toContain('word-break: normal');
    expect(css).toMatch(
      /@media \(max-width: 480px\) \{[\s\S]*?\.contact-metrics__label--short \{\s*display: inline;/,
    );
  });

  it('BUG-010: toolbar fields carry no bottom margin and controls share one height', () => {
    expect(css).toMatch(/\.app-shell \.contacts-toolbar \.field \{[^}]*margin-bottom: 0;/);
    expect(css).toMatch(
      /\.app-shell \.contacts-toolbar \.field :is\(input, select\),\s*\.app-shell \.contacts-toolbar > button \{[^}]*min-height: 2\.75rem;/,
    );
  });

  it('BUG-011: desktop table layouts fit their container instead of forcing page overflow', () => {
    // FE005-BUG-008 widened this from the old 901-1600px band to every
    // desktop width, with defined column widths and a contacts-scoped
    // wider page container; the fit-without-overflow guarantee is kept.
    expect(css).toMatch(
      /@media \(min-width: 901px\) \{[\s\S]*?\.contacts-directory-table \{\s*table-layout: fixed;/,
    );
    expect(css).toMatch(/@media \(min-width: 901px\) \{[\s\S]*?white-space: normal;/);
    expect(css).toMatch(
      /\.app-main:has\(\.contacts-directory-table\) > \.page-content \{[^}]*max-width: min\(96rem, 100%\);/,
    );
    expect(css).toMatch(/\.contacts-list \{[^}]*overflow-x: auto;/);
  });

  it('BUG-012: dialog and drawer backdrops do not scroll; only the panel does', () => {
    expect(lastBlock('.dialog-backdrop')).toContain('overflow: hidden');
    expect(css).toMatch(/\.contact-dialog-backdrop \{[^}]*overflow: hidden;/);
    expect(lastBlock('.contact-drawer')).toContain('overflow-y: auto');
    expect(lastBlock('.dialog')).toContain('overflow-y: auto');
  });
});
