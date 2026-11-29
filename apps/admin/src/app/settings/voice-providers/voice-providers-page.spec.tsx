// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { api } from '../../../lib/api';
import VoiceProvidersPage from './page';

vi.mock('../../../lib/api', async (original) => ({
  ...(await original<typeof import('../../../lib/api')>()),
  api: vi.fn(),
}));

const mockApi = vi.mocked(api);
let root: Root;
let host: HTMLDivElement;

const configurations = [
  {
    environment: 'SANDBOX',
    username: 'sandbox',
    voiceNumber: '',
    enabled: false,
    keyPresent: false,
    checkedAt: null,
    checkResult: null,
  },
  {
    environment: 'PRODUCTION',
    username: 'prod-user',
    voiceNumber: '+256700000000',
    enabled: false,
    keyPresent: true,
    checkedAt: '2026-11-29T06:00:00.000Z',
    checkResult: 'verified',
  },
] as const;

async function mount() {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<VoiceProvidersPage />));
}

function button(label: string): HTMLButtonElement {
  const found = Array.from(host.querySelectorAll('button')).find(
    (item) => item.textContent === label,
  );
  if (!found) throw new Error(`Button not found: ${label}`);
  return found;
}

afterEach(() => {
  if (root) act(() => root.unmount());
  host?.remove();
  vi.resetAllMocks();
});

describe('Voice Providers page', () => {
  it('shows a loading state before the configuration is available', async () => {
    mockApi.mockImplementation(() => new Promise(() => {}));
    await mount();
    expect(host.textContent).toContain('Loading voice provider configuration');
  });

  it('presents a readable configuration summary and credential form', async () => {
    mockApi.mockResolvedValue(configurations);
    await mount();

    await act(async () => {
      const select = host.querySelector('select')!;
      select.value = 'PRODUCTION';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });

    expect(host.querySelector('[aria-label="Current configuration"]')).not.toBeNull();
    expect(host.textContent).toContain('Configured, disabled');
    expect(host.textContent).toContain('prod-user');
    expect(host.textContent).toContain('+256700000000');
    expect(host.textContent).toContain('verified');
    expect(host.querySelectorAll('form label')).toHaveLength(3);
    expect(button('Test Connection').disabled).toBe(false);
  });

  it('tests the selected environment without calling the activation endpoint', async () => {
    mockApi
      .mockResolvedValueOnce(configurations)
      .mockResolvedValueOnce({ ...configurations[1], checkResult: 'verified' });
    await mount();

    await act(async () => {
      const select = host.querySelector('select')!;
      select.value = 'PRODUCTION';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await act(async () => button('Test Connection').click());

    expect(mockApi).toHaveBeenLastCalledWith(
      '/platform/voice-providers/PRODUCTION/connection',
      expect.objectContaining({ method: 'PUT' }),
    );
    expect(mockApi.mock.calls.some(([path]) => String(path).endsWith('/activation'))).toBe(false);
  });
});
