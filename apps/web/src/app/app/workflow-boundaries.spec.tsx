// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import AudioError from './audio/error';
import AudioLoading from './audio/loading';
import CampaignsError from './campaigns/error';
import CampaignsLoading from './campaigns/loading';
import ContactGroupsError from './contact-groups/error';
import ContactGroupsLoading from './contact-groups/loading';
import ContactsError from './contacts/error';
import ContactsLoading from './contacts/loading';
import ReportsError from './reports/error';
import ReportsLoading from './reports/loading';

const loadingScreens = [
  ['Audio Library', AudioLoading, 'Loading Audio Library…'],
  ['Campaigns', CampaignsLoading, 'Loading campaigns…'],
  ['Contacts', ContactsLoading, 'Loading contacts…'],
  ['Contact Groups', ContactGroupsLoading, 'Loading contact groups…'],
  ['Reports', ReportsLoading, 'Loading reports…'],
] as const;

const errorScreens = [
  ['Audio Library unavailable', AudioError],
  ['Campaigns unavailable', CampaignsError],
  ['Contacts unavailable', ContactsError],
  ['Contact groups unavailable', ContactGroupsError],
  ['Reports unavailable', ReportsError],
] as const;

describe('core workflow loading and error boundaries', () => {
  it.each(loadingScreens)('announces a loading state for %s', (_screen, Loading, message) => {
    const html = renderToStaticMarkup(<Loading />);
    expect(html).toContain(message);
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-busy="true"');
  });

  it.each(errorScreens)('offers retry on %s without changing saved data', async (title, ErrorScreen) => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const reset = vi.fn();

    await act(async () => {
      root.render(<ErrorScreen reset={reset} />);
    });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(title);
    expect(host.textContent).toContain('unchanged');

    await act(async () => {
      host.querySelector<HTMLButtonElement>('button')?.click();
    });
    expect(reset).toHaveBeenCalledTimes(1);

    await act(async () => {
      root.unmount();
    });
    host.remove();
  });
});
