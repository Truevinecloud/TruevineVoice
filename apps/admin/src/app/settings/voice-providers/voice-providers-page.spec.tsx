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

async function chooseProduction() {
  const select = host.querySelector('select')!;
  await act(async () => {
    select.value = 'PRODUCTION';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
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
  it('shows an accessible loading state before the configuration is available', async () => {
    mockApi.mockImplementation(() => new Promise(() => {}));
    await mount();

    expect(host.querySelector('[role="status"]')?.textContent).toContain(
      'Loading voice provider configuration',
    );
    expect(host.textContent).toContain('Settings');
    expect(host.textContent).toContain('Configure and manage your platform voice integrations.');
  });

  it('presents an unconfigured provider with unavailable actions explained', async () => {
    mockApi.mockResolvedValue(configurations);
    await mount();

    expect(host.querySelector('[aria-label="Breadcrumb"]')).not.toBeNull();
    expect(host.textContent).toContain('Not configured');
    expect(host.textContent).toContain('Untested');
    expect(host.textContent).toContain('Callback and event URLs');
    expect(host.textContent).toContain('HTTPS callback handling is not available in this release.');
    expect(host.textContent).toContain('encrypted at rest with AES-256-GCM');
    expect(button('Save Configuration').disabled).toBe(false);
    expect(button('Test Connection').disabled).toBe(true);
    expect(button('Activate Provider').disabled).toBe(true);
    expect(host.textContent).toContain('Save an API key before testing the connection.');
    expect(host.textContent).toContain('Provider activation is withheld in this release');

    await act(async () => button('Activate Provider').click());
    expect(mockApi.mock.calls.some(([path]) => String(path).includes('/activation'))).toBe(false);
  });

  it('shows configured values without exposing the saved API key and keeps activation blocked', async () => {
    mockApi.mockResolvedValue(configurations);
    await mount();
    await chooseProduction();

    expect(host.querySelector('[aria-label="Current configuration"]')).toBeNull();
    expect(host.textContent).toContain('Configured, disabled');
    expect(host.textContent).toContain('prod-user');
    expect(host.textContent).toContain('+256700000000');
    expect(host.textContent).toContain('Successfully verified');
    expect(host.textContent).toContain('Last verification');
    expect(host.textContent).toContain('Replace API key');
    expect((host.querySelector('#vp-api-key') as HTMLInputElement).value).toBe('');
    expect((host.querySelector('#vp-api-key') as HTMLInputElement).type).toBe('password');
    expect(button('Test Connection').disabled).toBe(false);
    expect(button('Activate Provider').disabled).toBe(true);

    await act(async () => button('Activate Provider').click());
    expect(mockApi.mock.calls.some(([path]) => String(path).endsWith('/activation'))).toBe(false);
  });

  it('clears the API key field after saving the selected environment', async () => {
    mockApi
      .mockResolvedValueOnce(configurations)
      .mockResolvedValueOnce({ ...configurations[1], keyPresent: true });
    await mount();
    await chooseProduction();

    const apiKey = host.querySelector('#vp-api-key') as HTMLInputElement;
    await act(async () => {
      apiKey.value = 'example-api-key';
      apiKey.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    expect(apiKey.value).toBe('');
    expect(mockApi).toHaveBeenLastCalledWith(
      '/platform/voice-providers/PRODUCTION',
      expect.objectContaining({
        method: 'PUT',
        body: expect.stringContaining('example-api-key'),
      }),
    );
    expect(host.textContent).toContain('API key saved. The field was cleared for safety');
  });

  it('tests the selected environment without calling the activation endpoint', async () => {
    mockApi
      .mockResolvedValueOnce(configurations)
      .mockResolvedValueOnce({ ...configurations[1], checkResult: 'verified' });
    await mount();
    await chooseProduction();
    await act(async () => button('Test Connection').click());

    expect(mockApi).toHaveBeenLastCalledWith(
      '/platform/voice-providers/PRODUCTION/connection',
      expect.objectContaining({ method: 'PUT' }),
    );
    expect(mockApi.mock.calls.some(([path]) => String(path).endsWith('/activation'))).toBe(false);
    expect(host.textContent).toContain('Connection check completed.');
  });

  it('shows field-level validation messages for invalid credentials', async () => {
    mockApi.mockResolvedValue(configurations);
    await mount();
    await chooseProduction();

    const apiKey = host.querySelector('#vp-api-key') as HTMLInputElement;
    await act(async () => {
      apiKey.dispatchEvent(new Event('invalid', { bubbles: true }));
    });

    expect(host.textContent).toContain('Enter the API key issued by Africa’s Talking');
    expect(apiKey.getAttribute('aria-invalid')).toBe('true');
    expect(apiKey.getAttribute('aria-describedby')).toContain('vp-api-key-error');
  });
});
