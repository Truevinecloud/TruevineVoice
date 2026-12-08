// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { api, ApiError } from '../../../lib/api';
import VoiceProvidersPage from './page';

vi.mock('../../../lib/api', async (original) => ({
  ...(await original<typeof import('../../../lib/api')>()),
  api: vi.fn(),
}));

const mockApi = vi.mocked(api);
let root: Root;
let host: HTMLDivElement;

const BASE = '/platform/voice-providers';

const sandboxReadiness = {
  ready: false,
  configured: false,
  keyDecryptable: false,
  verified: false,
  verificationTimePresent: false,
  voiceNumberValid: false,
  enabled: false,
  productionAuthorized: true,
  emergencyStop: false,
  reasons: [{ code: 'NOT_CONFIGURED', message: 'Save the provider configuration first.' }],
};

const productionReadiness = {
  ready: true,
  configured: true,
  keyDecryptable: true,
  verified: true,
  verificationTimePresent: true,
  voiceNumberValid: true,
  enabled: false,
  productionAuthorized: true,
  emergencyStop: false,
  reasons: [],
};

const configurations = [
  {
    environment: 'SANDBOX',
    username: 'sandbox',
    voiceNumber: '',
    enabled: false,
    keyPresent: false,
    checkedAt: null,
    checkResult: null,
    version: 0,
    voiceReady: false,
    readiness: sandboxReadiness,
  },
  {
    environment: 'PRODUCTION',
    username: 'prod-user',
    voiceNumber: '+256700000000',
    enabled: false,
    keyPresent: true,
    checkedAt: '2026-11-29T06:00:00.000Z',
    checkResult: 'verified',
    version: 4,
    voiceReady: true,
    readiness: productionReadiness,
  },
] as const;

const historyEvent = {
  occurredAt: '2026-11-29T06:00:00.000Z',
  actorUserId: '00000000-0000-4000-8000-000000000001',
  action: 'platform.voice_provider.credentials_rotated',
  outcome: 'SUCCESS',
  metadata: {
    environment: 'PRODUCTION',
    credentialsReplaced: true,
    keyFingerprint: 'abcd1234',
    reason: 'credential_rotation',
    apiKey: 'must-not-render',
    ciphertext: 'ciphertext-must-not-render',
  },
};

function responseFor(path: string, enabledProduction: boolean): unknown {
  if (path === BASE) {
    return enabledProduction
      ? configurations.map((item) => item.environment === 'PRODUCTION'
        ? { ...item, enabled: true, voiceReady: true, readiness: { ...productionReadiness, enabled: true } }
        : item)
      : configurations;
  }
  if (path.endsWith('/readiness')) {
    return path.includes('PRODUCTION')
      ? { ...productionReadiness, enabled: enabledProduction }
      : sandboxReadiness;
  }
  if (path.endsWith('/history')) return path.includes('PRODUCTION') ? [historyEvent] : [];
  if (path.endsWith('/activation')) {
    return {
      ...configurations[1],
      enabled: path.includes('activation'),
      readiness: { ...productionReadiness, enabled: true },
    };
  }
  return { ...configurations[1] };
}

function installApi(options: { enabledProduction?: boolean } = {}) {
  const enabledProduction = options.enabledProduction ?? false;
  mockApi.mockImplementation(((path: string) =>
    Promise.resolve(responseFor(path, enabledProduction)) as never));
}

async function mount() {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<VoiceProvidersPage />));
}

/** React tracks `value`; use the native setter so controlled inputs see changes. */
function setNativeValue(element: HTMLInputElement | HTMLSelectElement, value: string) {
  const prototype = element instanceof HTMLSelectElement
    ? HTMLSelectElement.prototype
    : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, 'value')?.set?.call(element, value);
}

async function chooseProduction() {
  const select = host.querySelector('select')!;
  await act(async () => {
    setNativeValue(select, 'PRODUCTION');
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

async function setValue(input: HTMLInputElement, value: string) {
  await act(async () => {
    setNativeValue(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function submit(form: HTMLFormElement) {
  await act(async () => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
}

function initFor(path: string): RequestInit | undefined {
  return mockApi.mock.calls.filter(([actual]) => actual === path).at(-1)?.[1];
}

afterEach(() => {
  if (root) act(() => root.unmount());
  host?.remove();
  vi.resetAllMocks();
});

describe('Voice Providers page governance', () => {
  it('shows an accessible loading state before the configuration is available', async () => {
    mockApi.mockImplementation(() => new Promise(() => {}));
    await mount();

    expect(host.querySelector('[role="status"]')?.textContent).toContain(
      'Loading voice provider configuration',
    );
    expect(host.textContent).toContain('Settings');
    expect(host.textContent).toContain('Platform Owner access to voice-provider');
  });

  it('shows readiness reasons and sanitized history with no stale unavailable copy', async () => {
    installApi();
    await mount();

    expect(host.querySelector('[aria-label="Breadcrumb"]')).not.toBeNull();
    expect(host.textContent).toContain('Not configured');
    expect(host.textContent).toContain('Untested');
    expect(host.textContent).toContain('NOT_CONFIGURED');
    expect(host.textContent).toContain('No provider changes have been recorded.');
    expect(host.textContent).toContain('Callback and event URLs');
    expect(host.textContent).not.toContain('withheld in this release');
    expect(host.textContent).not.toContain('unavailable in this release');
    expect(host.textContent).toContain('encrypted at rest with AES-256-GCM');
    expect(button('Save Configuration').disabled).toBe(false);
    expect(button('Test Connection').disabled).toBe(true);
    expect(button('Activate Provider').disabled).toBe(true);
    expect(host.textContent).toContain('Save an API key before testing the connection.');

    await act(async () => button('Activate Provider').click());
    expect(mockApi.mock.calls.some(([path]) => String(path).includes('/activation'))).toBe(false);
  });

  it('shows configured values, connection status and sanitized history without the saved key', async () => {
    installApi();
    await mount();
    await chooseProduction();

    expect(host.querySelector('[aria-label="Current configuration"]')).toBeNull();
    expect(host.textContent).toContain('Configured, disabled');
    expect(host.textContent).toContain('prod-user');
    expect(host.textContent).toContain('+256700000000');
    expect(host.textContent).toContain('Connection status');
    expect(host.textContent).toContain('Successfully verified');
    expect(host.textContent).toContain('Last verification');
    expect(host.textContent).toContain('Replace API key');
    expect(host.textContent).toContain('Ready');
    expect(host.textContent).toContain('All recorded activation conditions are satisfied.');
    expect(host.textContent).toContain('platform.voice_provider.credentials_rotated');
    expect(host.textContent).toContain('abcd1234');
    expect(host.textContent).not.toContain('must-not-render');
    expect(host.textContent).not.toContain('ciphertext-must-not-render');
    expect((host.querySelector('#vp-api-key') as HTMLInputElement).value).toBe('');
    expect((host.querySelector('#vp-api-key') as HTMLInputElement).type).toBe('password');
    expect(button('Test Connection').disabled).toBe(false);
    expect(button('Activate Provider').disabled).toBe(false);
  });

  it('allows activation when the only readiness blocker is the disabled state', async () => {
    mockApi.mockImplementation(((path: string) => {
      if (path === BASE) return Promise.resolve(configurations);
      if (path.endsWith('/readiness')) {
        return path.includes('PRODUCTION')
          ? Promise.resolve({
            ...productionReadiness,
            ready: false,
            reasons: [{ code: 'DISABLED', message: 'The selected environment is disabled.' }],
          })
          : Promise.resolve(sandboxReadiness);
      }
      if (path.endsWith('/history')) return Promise.resolve([]);
      return Promise.resolve(configurations[1]);
    }) as never);
    await mount();
    await chooseProduction();

    expect(host.textContent).toContain('DISABLED');
    expect(button('Activate Provider').disabled).toBe(false);
  });

  it('requires the explicit word ACTIVATE before calling the activation endpoint', async () => {
    installApi();
    await mount();
    await chooseProduction();

    await act(async () => button('Activate Provider').click());
    expect(host.textContent).toContain('Confirm activation');
    expect(button('Confirm ACTIVATE').disabled).toBe(true);

    await setValue(host.querySelector('#vp-confirmation-value') as HTMLInputElement, 'activate');
    expect(button('Confirm ACTIVATE').disabled).toBe(true);

    await setValue(host.querySelector('#vp-confirmation-value') as HTMLInputElement, 'ACTIVATE');
    await act(async () => button('Confirm ACTIVATE').click());

    expect(initFor(`${BASE}/PRODUCTION/activation`)).toEqual(expect.objectContaining({
      method: 'PUT',
      body: JSON.stringify({
        enabled: true,
        authorization: 'PLATFORM_OWNER_ACTIVATION',
      }),
    }));
  });

  it('requires the explicit word DEACTIVATE and records the disabled state', async () => {
    installApi({ enabledProduction: true });
    await mount();
    await chooseProduction();

    await act(async () => button('Deactivate Provider').click());
    await setValue(host.querySelector('#vp-confirmation-value') as HTMLInputElement, 'DEACTIVATE');
    await act(async () => button('Confirm DEACTIVATE').click());

    expect(initFor(`${BASE}/PRODUCTION/activation`)).toEqual(expect.objectContaining({
      method: 'PUT',
      body: JSON.stringify({
        enabled: false,
        authorization: 'PLATFORM_OWNER_ACTIVATION',
      }),
    }));
  });

  it('rotates with a write-only key and clears the field immediately', async () => {
    installApi();
    await mount();
    await chooseProduction();

    const rotationKey = host.querySelector('#vp-rotation-key') as HTMLInputElement;
    await setValue(rotationKey, 'replacement-secret');
    await submit(host.querySelectorAll('form')[1]!);

    expect(rotationKey.value).toBe('');
    expect(host.textContent).not.toContain('replacement-secret');
    expect(initFor(`${BASE}/PRODUCTION/rotation`)).toEqual(expect.objectContaining({
      method: 'PUT',
      body: JSON.stringify({ apiKey: 'replacement-secret' }),
    }));
    expect(host.textContent).toContain('Verification was cleared and the environment was disabled.');
  });

  it('confirms re-encryption without accepting or displaying a secret', async () => {
    installApi();
    await mount();
    await chooseProduction();

    await act(async () => button('Re-encrypt credential').click());
    expect(host.textContent).toContain('Confirm re-encryption');
    await act(async () => button('Confirm re-encryption').click());

    expect(initFor(`${BASE}/PRODUCTION/reencryption`)).toEqual(expect.objectContaining({
      method: 'PUT',
      body: '{}',
    }));
    expect(host.textContent).not.toContain('replacement-secret');
  });

  it('tests the selected environment without calling the activation endpoint', async () => {
    installApi();
    await mount();
    await chooseProduction();
    await act(async () => button('Test Connection').click());

    expect(initFor(`${BASE}/PRODUCTION/connection`)).toEqual(expect.objectContaining({
      method: 'PUT',
    }));
    expect(mockApi.mock.calls.some(([path]) => String(path).endsWith('/activation'))).toBe(false);
    expect(host.textContent).toContain('Connection check completed.');
  });

  it('clears the API key field after saving the selected environment', async () => {
    installApi();
    await mount();
    await chooseProduction();

    const apiKey = host.querySelector('#vp-api-key') as HTMLInputElement;
    await setValue(apiKey, 'example-api-key');
    await submit(host.querySelector('form')!);

    expect(apiKey.value).toBe('');
    expect(initFor(`${BASE}/PRODUCTION`)).toEqual(expect.objectContaining({
      method: 'PUT',
      body: expect.stringContaining('example-api-key'),
    }));
    expect(host.textContent).toContain('API key saved. The field was cleared for safety');
  });

  it('shows field-level validation messages for invalid credentials', async () => {
    installApi();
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

  it('keeps credential patterns valid under the v flag with unchanged semantics', async () => {
    installApi();
    await mount();

    const username = host.querySelector('#vp-username') as HTMLInputElement;
    const voiceNumber = host.querySelector('#vp-voice-number') as HTMLInputElement;
    // Chrome compiles the HTML pattern attribute with the v (unicodeSets)
    // flag. The username pattern's unescaped hyphen ([A-Za-z0-9_-]) is a
    // SyntaxError there ("Invalid character in character class"), silently
    // disabling pattern validation; the hyphen is now escaped.
    expect(username.getAttribute('pattern')).toBe('[A-Za-z0-9_\\-]{1,128}');
    expect(voiceNumber.getAttribute('pattern')).toBe('\\+[1-9][0-9]{7,14}');
    for (const input of [username, voiceNumber]) {
      const pattern = input.getAttribute('pattern')!;
      expect(() => new RegExp(pattern, 'v')).not.toThrow();
      expect(() => new RegExp(pattern, 'u')).not.toThrow();
    }

    // HTML pattern matching is implicitly anchored; exercise the same
    // compiled forms to prove the accepted charset/length is unchanged.
    const usernamePattern = new RegExp(`^(?:${username.getAttribute('pattern')})$`, 'v');
    for (const valid of ['sandbox', 'prod-user', 'User_123-abc', 'a', 'x'.repeat(128)]) {
      expect(usernamePattern.test(valid)).toBe(true);
    }
    for (const invalid of ['', 'has space', 'bad!char', 'with.dot', 'éclair', 'x'.repeat(129)]) {
      expect(usernamePattern.test(invalid)).toBe(false);
    }

    const voiceNumberPattern = new RegExp(`^(?:${voiceNumber.getAttribute('pattern')})$`, 'v');
    for (const valid of ['+256700000000', '+12345678']) {
      expect(voiceNumberPattern.test(valid)).toBe(true);
    }
    for (const invalid of ['256700000000', '+012345678', '+256 700 000']) {
      expect(voiceNumberPattern.test(invalid)).toBe(false);
    }
  });

  it('saves Sandbox credentials without a voice number', async () => {
    installApi();
    await mount();

    const apiKey = host.querySelector('#vp-api-key') as HTMLInputElement;
    await setValue(apiKey, 'sandbox-secret');
    await submit(host.querySelector('form')!);

    expect(apiKey.value).toBe('');
    expect(initFor(`${BASE}/SANDBOX`)).toEqual(expect.objectContaining({
      method: 'PUT',
      body: expect.stringContaining('sandbox-secret'),
    }));
    expect(host.textContent).toContain('API key saved. The field was cleared for safety');
  });

  it('shows a sanitized 503 message when credential encryption is unavailable', async () => {
    mockApi.mockImplementation(((path: string) => {
      if (path === `${BASE}/SANDBOX`) {
        return Promise.reject(new ApiError(503, undefined, 'Voice credential encryption is unavailable.'));
      }
      return Promise.resolve(responseFor(path, false));
    }) as never);
    await mount();

    const apiKey = host.querySelector('#vp-api-key') as HTMLInputElement;
    await setValue(apiKey, 'sandbox-secret');
    await submit(host.querySelector('form')!);

    expect(host.textContent).toContain('Voice provider configuration is temporarily unavailable.');
    expect(host.textContent).not.toContain('Voice credential encryption is unavailable.');
    expect(host.textContent).not.toContain('sandbox-secret');
  });

  it('shows the backend validation message for a 400 rejection', async () => {
    mockApi.mockImplementation(((path: string) => {
      if (path === `${BASE}/SANDBOX`) {
        return Promise.reject(new ApiError(400, undefined, 'Enter a valid sandbox application username, API key and optional voice number.'));
      }
      return Promise.resolve(responseFor(path, false));
    }) as never);
    await mount();

    const apiKey = host.querySelector('#vp-api-key') as HTMLInputElement;
    await setValue(apiKey, 'sandbox-secret');
    await submit(host.querySelector('form')!);

    expect(host.textContent).toContain('Enter a valid sandbox application username, API key and optional voice number.');
  });

  it('shows a session-expired message for a 401 rejection', async () => {
    mockApi.mockImplementation(((path: string) => {
      if (path === `${BASE}/SANDBOX`) {
        return Promise.reject(new ApiError(401));
      }
      return Promise.resolve(responseFor(path, false));
    }) as never);
    await mount();

    const apiKey = host.querySelector('#vp-api-key') as HTMLInputElement;
    await setValue(apiKey, 'sandbox-secret');
    await submit(host.querySelector('form')!);

    expect(host.textContent).toContain('Your Platform Owner session has expired. Please sign in again.');
  });

  it('shows a connection message for a non-ApiError failure', async () => {
    mockApi.mockImplementation(((path: string) => {
      if (path === `${BASE}/SANDBOX`) {
        return Promise.reject(new TypeError('Failed to fetch'));
      }
      return Promise.resolve(responseFor(path, false));
    }) as never);
    await mount();

    const apiKey = host.querySelector('#vp-api-key') as HTMLInputElement;
    await setValue(apiKey, 'sandbox-secret');
    await submit(host.querySelector('form')!);

    expect(host.textContent).toContain('The request could not be completed. Please check your connection and try again.');
  });
});
