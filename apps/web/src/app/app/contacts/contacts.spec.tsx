// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ContactsView } from './ContactsView';

const contact = {
  id: 'contact-1',
  phone: '+256772000001',
  name: 'Synthetic Ada',
  email: 'ada@example.invalid',
  voiceConsent: 'NOT_RECORDED',
  voiceConsentAt: null,
  suppressed: false,
  suppressedAt: null,
  createdAt: '2026-10-24T00:00:00Z',
  updatedAt: '2026-10-24T00:00:00Z',
};
let root: Root;
let host: HTMLDivElement;
let fetchMock: ReturnType<typeof vi.fn>;

function reply(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}
function button(label: string): HTMLButtonElement {
  const element =
    [...host.querySelectorAll('button')].find((entry) => entry.textContent?.trim() === label) ??
    [...document.body.querySelectorAll('button')].find(
      (entry) => entry.textContent?.trim() === label,
    );
  if (!element) throw new Error(`Missing button: ${label}`);
  return element;
}
async function click(label: string) {
  await act(async () => {
    button(label).click();
  });
}
async function openActions(index = 0) {
  await act(async () => {
    host.querySelectorAll<HTMLButtonElement>('button[aria-label^="Actions for"]')[index]!.click();
  });
}
async function clickMenu(label: string) {
  await act(async () => {
    const element = [
      ...host.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]'),
      ...document.body.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]'),
    ].find((entry) => entry.textContent?.trim() === label);
    if (!element) throw new Error(`Missing menu item: ${label}`);
    element.click();
  });
}
function menuItem(label: string): HTMLButtonElement {
  const element = [
    ...host.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]'),
    ...document.body.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]'),
  ].find((entry) => entry.textContent?.includes(label));
  if (!element) throw new Error(`Missing menu item: ${label}`);
  return element;
}
async function clickIn(selector: string, label: string) {
  await act(async () => {
    const scope = host.querySelector(selector) ?? document.body.querySelector(selector)!;
    const element = [...scope.querySelectorAll<HTMLButtonElement>('button')].find(
      (entry) => entry.textContent?.trim() === label,
    );
    if (!element) throw new Error(`Missing button ${label} in ${selector}`);
    element.click();
  });
}
async function fill(id: string, value: string) {
  await act(async () => {
    const input = host.querySelector<HTMLInputElement>(`#${id}`)!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function fillSelect(id: string, value: string) {
  await act(async () => {
    const input = host.querySelector<HTMLSelectElement>(`#${id}`)!;
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(
      input,
      value,
    );
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
async function submit(id: string) {
  await act(async () => {
    host.querySelector(id)!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
}
/** Last fetch call matching a URL fragment (and method); stats refresh calls excluded by fragment. */
function lastCallTo(
  fragment: string,
  method?: string,
): [string, { method?: string; body: string }] | undefined {
  const calls = fetchMock.mock.calls as [string, { method?: string; body: string }][];
  const matches = calls.filter(
    ([url, options]) => String(url).includes(fragment) && (!method || options?.method === method),
  );
  return matches[matches.length - 1];
}
async function mount(canCreate = true, canUpdate = true, canImport = false) {
  await act(async () => {
    root.render(
      <ContactsView
        organizationId="org-a"
        organizationName="Synthetic Tenant"
        canCreate={canCreate}
        canUpdate={canUpdate}
        canImport={canImport}
      />,
    );
  });
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.cookie = 'tv_csrf=synthetic-csrf; path=/';
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  fetchMock = vi
    .fn()
    .mockImplementation(async (path: string) =>
      String(path).includes('/contacts/stats')
        ? reply({ total: 1, active: 1, suppressed: 0, consented: 0 })
        : reply({ items: [contact], nextCursor: null }),
    );
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  host.remove();
  vi.unstubAllGlobals();
});

describe('Contacts interactive integration through the same-origin API client', () => {
  it('saves a corrected phone and renders the normalized server result', async () => {
    await mount();
    await openActions();
    await clickMenu('View contact');
    await click('Edit Contact');
    await fill('contact-phone', '0772 000 002');
    fetchMock.mockResolvedValueOnce(reply({ ...contact, phone: '+256772000002' }));
    await submit('.contact-editor-form');
    expect(JSON.parse(lastCallTo('/contacts', 'PATCH')![1].body)).toMatchObject({ phone: '0772 000 002' });
    expect(lastCallTo('/contacts', 'PATCH')).toBeTruthy();
    expect(host.querySelector('.contacts-list')!.textContent).toContain('+256772000002');
    expect(host.textContent).toContain('Contact updated.');
  });

  it.each([
    ['invalid_contact', 400, 'Enter a valid international number or Uganda-local phone number.'],
    ['contact_exists', 409, 'A contact with this phone number already exists in the organization.'],
    [
      'contact_phone_change_restricted',
      409,
      'Phone cannot be changed because this contact has campaign history.',
    ],
    [
      'contact_update_conflict',
      409,
      'The contact changed concurrently. Refresh contacts and try again.',
    ],
  ])('shows %s without changing the saved contact', async (code, status, message) => {
    await mount();
    await openActions();
    await clickMenu('View contact');
    await click('Edit Contact');
    await fill('contact-phone', '0772000002');
    fetchMock.mockResolvedValueOnce(reply({ error: { code, message } }, status));
    await submit('.contact-editor-form');
    expect(host.querySelector('[role="alert"]')!.textContent).toContain(message);
    expect(host.querySelector<HTMLInputElement>('#contact-phone')!.value).toBe('0772000002');
    expect(host.querySelector('.contacts-list')!.textContent).toContain(contact.phone);
    expect(host.textContent).not.toContain('Contact updated.');
  });

  it.each([{ suppressed: true }, { voiceConsent: 'RECORDED' }])(
    'keeps the phone disabled for known restricted state %j but permits name editing',
    async (state) => {
      fetchMock.mockResolvedValueOnce(
        reply({ items: [{ ...contact, ...state }], nextCursor: null }),
      );
      await mount();
      await openActions();
    await clickMenu('View contact');
      await click('Edit Contact');
      expect(host.querySelector<HTMLInputElement>('#contact-phone')!.disabled).toBe(true);
      expect(host.textContent).toContain('Consent never transfers');
      await fill('contact-name', 'Corrected name');
      fetchMock.mockResolvedValueOnce(reply({ ...contact, ...state, name: 'Corrected name' }));
      await submit('.contact-editor-form');
      expect(JSON.parse(lastCallTo('/contacts', 'PATCH')![1].body)).toEqual({
        name: 'Corrected name',
      });
      expect(host.textContent).toContain('Contact updated.');
    },
  );
  it('submits blank optional fields as text accepted by the create API', async () => {
    await mount();
    await click('Add Contact');
    await fill('contact-phone', '0772 000 001');
    fetchMock.mockResolvedValueOnce(reply(contact, 201));
    await submit('.contact-editor-form');
    expect(JSON.parse(lastCallTo('/contacts', 'POST')![1].body)).toEqual({
      phone: '0772 000 001',
      name: '',
      email: '',
    });
    expect(host.textContent).toContain('Contact added.');
  });
  it('lists, creates with CSRF, shows server E.164, views, edits and deletes an eligible synthetic contact', async () => {
    await mount();
    expect(host.textContent).toContain(contact.phone);
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/organizations/org-a/contacts?limit=50');
    await click('Add Contact');
    await fill('contact-phone', '0772 000 002');
    await fill('contact-name', 'Synthetic Bea');
    await fill('contact-email', 'bea@example.invalid');
    const created = {
      ...contact,
      id: 'contact-2',
      phone: '+256772000002',
      name: 'Synthetic Bea',
      email: 'bea@example.invalid',
    };
    fetchMock.mockResolvedValueOnce(reply(created, 201));
    await submit('.contact-editor-form');
    expect(lastCallTo('/contacts', 'POST')).toEqual([
      '/api/organizations/org-a/contacts',
      expect.objectContaining({
        method: 'POST',
        credentials: 'same-origin',
        headers: expect.objectContaining({ 'x-truevine-csrf': 'synthetic-csrf' }),
        body: JSON.stringify({
          name: 'Synthetic Bea',
          phone: '0772 000 002',
          email: 'bea@example.invalid',
        }),
      }),
    ]);
    expect(host.textContent).toContain('Contact added.');
    expect(host.querySelector('.contacts-list')!.textContent).toContain('+256772000002');
    await openActions();
    await clickMenu('Edit contact');
    expect(host.querySelector<HTMLInputElement>('#contact-phone')!.disabled).toBe(false);
    await fill('contact-name', 'Synthetic Bea Updated');
    fetchMock.mockResolvedValueOnce(reply({ ...created, name: 'Synthetic Bea Updated' }));
    await submit('.contact-editor-form');
    expect(JSON.parse(lastCallTo('/contacts', 'PATCH')![1].body)).toEqual({
      name: 'Synthetic Bea Updated',
    });
    expect(lastCallTo('/contacts', 'PATCH')).toBeTruthy();
    expect(host.textContent).toContain('Contact updated.');
    await openActions();
    await clickMenu('Delete contact');
    expect(document.body.textContent).toContain('cannot be deleted');
    fetchMock.mockResolvedValueOnce(reply({ deleted: true }));
    await clickIn('.dialog', 'Delete contact');
    expect(lastCallTo('/contacts/contact-2', 'DELETE')![1].method).toBe('DELETE');
    expect(host.textContent).toContain('Contact deleted.');
    expect(host.textContent).not.toContain('Synthetic Bea Updated');
    await openActions(0);
    await clickMenu('View contact');
    expect(host.querySelector('.contact-drawer')!.textContent).toContain('Synthetic Ada');
  });

  it('searches on the server and renders no matches separately from an empty organization', async () => {
    await mount();
    await fill('contact-search', 'bea');
    fetchMock.mockResolvedValueOnce(
      reply({
        items: [{ ...contact, id: 'contact-2', name: 'Synthetic Bea' }],
        nextCursor: null,
      }),
    );
    await submit('.contacts-toolbar');
    expect(lastCallTo('search=bea')![0]).toContain('search=bea');
    expect(host.textContent).toContain('Synthetic Bea');
    expect(host.textContent).not.toContain('Synthetic Ada');
    await fill('contact-search', 'missing');
    fetchMock.mockResolvedValueOnce(reply({ items: [], nextCursor: null }));
    await submit('.contacts-toolbar');
    expect(host.textContent).toContain('No contacts match your search');
    fetchMock.mockResolvedValueOnce(reply({ items: [], nextCursor: null }));
    await click('Clear filters');
    expect(host.textContent).toContain('No contacts yet');
  });

  it('sends status and consent filters to the server', async () => {
    await mount();
    fetchMock.mockResolvedValueOnce(reply({ items: [], nextCursor: null }));
    await fillSelect('contact-status-filter', 'suppressed');
    expect(lastCallTo('status=suppressed')![0]).toContain('status=suppressed');
    expect(host.textContent).toContain('Filters active:');
    expect(host.textContent).toContain('No contacts match these filters');
    fetchMock.mockResolvedValueOnce(reply({ items: [contact], nextCursor: null }));
    await fillSelect('contact-consent-filter', 'recorded');
    expect(lastCallTo('consent=recorded')![0]).toContain('consent=recorded');
    expect(lastCallTo('status=suppressed')![0]).toContain('status=suppressed');
    expect(host.textContent).toContain('Consent recorded');
  });

  it('shows loading and allows retry after a list/network error', async () => {
    let reject!: (value: unknown) => void;
    fetchMock.mockReturnValueOnce(
      new Promise((_resolve, fail) => {
        reject = fail;
      }),
    );
    await mount();
    expect(host.querySelector('.contact-skeleton')).not.toBeNull();
    await act(async () => {
      reject(new Error('offline'));
    });
    expect(host.querySelector('[role="alert"]')).not.toBeNull();
    await click('Refresh');
    expect(host.textContent).toContain('Synthetic Ada');
  });

  it.each([
    [400, 'invalid_contact', 'Phone number is invalid.'],
    [409, 'contact_exists', 'A contact with this phone number already exists.'],
    [403, 'permission_denied', 'You do not have permission.'],
    [401, 'unauthenticated', 'Session ended.'],
    [403, 'terms_acceptance_required', 'Accept current terms.'],
    [500, 'unexpected_error', 'Please try again.'],
  ])('retains form input on API failure %s %s', async (status, code, message) => {
    await mount();
    await click('Add Contact');
    await fill('contact-phone', 'invalid');
    fetchMock.mockResolvedValueOnce(reply({ error: { code, message } }, status));
    await submit('.contact-editor-form');
    expect(host.querySelector('[role="alert"]')!.textContent).toContain(message);
    expect(host.querySelector<HTMLInputElement>('#contact-phone')!.value).toBe('invalid');
    expect(host.textContent).not.toContain('Contact added.');
    if (status === 401) expect(host.querySelector('a[href^="/sign-in"]')).not.toBeNull();
    if (code === 'terms_acceptance_required')
      expect(host.querySelector('a[href="/accept-terms"]')).not.toBeNull();
  });

  it('retains campaign-referenced contacts when the backend refuses deletion', async () => {
    await mount();
    await openActions();
    await clickMenu('View contact');
    await click('Delete contact');
    fetchMock.mockResolvedValueOnce(
      reply(
        {
          error: {
            code: 'contact_has_campaign_history',
            message: 'Contacts referenced by campaign history cannot be deleted.',
          },
        },
        409,
      ),
    );
    await clickIn('.dialog', 'Delete contact');
    expect(
      (host.querySelector('[role="alert"]') ?? document.querySelector('[role="alert"]'))!
        .textContent,
    ).toContain('cannot be deleted');
    expect(host.textContent).toContain('Synthetic Ada');
  });

  it('disables suppressed deletion and hides writes without their specific permissions', async () => {
    fetchMock.mockResolvedValueOnce(
      reply({ items: [{ ...contact, suppressed: true }], nextCursor: null }),
    );
    await mount();
    await openActions();
    expect(menuItem('Delete contact').disabled).toBe(true);
    expect(menuItem('Delete contact').title).toContain('Suppressed contacts are retained');
    await act(async () => {
      root.render(
        <ContactsView
          organizationId="org-a"
          organizationName="Synthetic Tenant"
          canCreate={false}
          canUpdate={false}
          canImport={false}
        />,
      );
    });
    expect(host.textContent).not.toContain('Add Contact');
    expect(host.textContent).not.toContain('Import contacts');
    // The menu stayed open across the re-render; only open it when closed.
    // Menu is rendered in a portal, so check document.body as well.
    if (!host.querySelector('[role="menu"]') && !document.body.querySelector('[role="menu"]')) await openActions();
    expect(menuItem('Edit contact').disabled).toBe(true);
    expect(menuItem('Delete contact').disabled).toBe(true);
    expect(menuItem('Edit contact').title).toContain('You do not have permission to edit contacts');
  });
});
