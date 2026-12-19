// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError } from '../lib/api';
import { PlatformShell } from './PlatformShell';

const router = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ usePathname: () => '/technical', useRouter: () => router }));
vi.mock('../lib/api', async (original) => ({
  ...(await original<typeof import('../lib/api')>()),
  api: vi.fn(),
}));
const mockApi = vi.mocked(api);
let root: Root;
let host: HTMLDivElement;
async function mount() {
  mockApi.mockResolvedValue({ platformRole: 'TECHNICAL_ADMIN' });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <PlatformShell>
        <p>Technical workspace</p>
      </PlatformShell>,
    ),
  );
}
function signOutButton() {
  return host.querySelector<HTMLButtonElement>('.platform-shell-signout')!;
}
afterEach(() => {
  if (root) act(() => root.unmount());
  host?.remove();
  vi.resetAllMocks();
});
describe('platform session logout', () => {
  it('keeps the session visible on failure and lets the user retry', async () => {
    await mount();
    mockApi.mockRejectedValueOnce(new ApiError(503));
    await act(async () => signOutButton().click());
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      'session may still be active',
    );
    expect(signOutButton().disabled).toBe(false);
    expect(router.replace).not.toHaveBeenCalled();
    mockApi.mockResolvedValue(undefined);
    await act(async () => signOutButton().click());
    expect(mockApi).toHaveBeenCalledWith('/auth/sign-out', { method: 'POST' });
    expect(router.replace).toHaveBeenCalledWith('/');
    expect(router.refresh).toHaveBeenCalledOnce();
    expect(host.querySelector('.platform-shell-signout')).toBeNull();
  });

  it('focuses and traps the mobile navigation, then restores the menu trigger', async () => {
    await mount();
    const toggle = host.querySelector<HTMLButtonElement>('.platform-shell-toggle')!;
    act(() => toggle.click());
    expect(host.querySelector('[role="dialog"]')).not.toBeNull();
    const close = host.querySelector<HTMLButtonElement>('.platform-sidebar-close')!;
    expect(document.activeElement).toBe(close);

    const sidebar = host.querySelector<HTMLElement>('#platform-sidebar')!;
    const focusable = Array.from(
      sidebar.querySelectorAll<HTMLElement>('a[href], button:not(:disabled)'),
    );
    const first = focusable[0]!;
    const last = focusable.at(-1)!;
    last.focus();
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }));
    });
    expect(document.activeElement).toBe(first);
    first.focus();
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true }));
    });
    expect(document.activeElement).toBe(last);

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(toggle);
  });
});
