import { describe, expect, it } from 'vitest';

import {
  findActiveMtnConfiguration,
  hasUsableMtnCredentials,
} from './mtn-provider-resolution.js';
import type { PaymentProviderStore } from './payment-providers.store.js';
import type { PaymentProviderConfigurationRecord } from './payment-providers.store.js';

function configuration(
  environment: 'SANDBOX' | 'PRODUCTION',
  active: boolean,
): PaymentProviderConfigurationRecord {
  return {
    id: `${environment.toLowerCase()}-id`,
    provider: 'MTN_MOMO',
    environment,
    credentialsCiphertext: '{"encrypted":true}',
    credentialFields: ['subscriptionKey', 'apiUser', 'apiKey'],
    callbackUrl: 'https://voice.example.invalid/payments/mtn/callback',
    active,
    configuredAt: new Date(),
    activatedAt: active ? new Date() : null,
    deactivatedAt: null,
    version: 1,
    updatedAt: new Date(),
    updatedByUserId: 'owner',
    updatedByEmail: 'owner@example.invalid',
  };
}

function store(rows: Partial<Record<'SANDBOX' | 'PRODUCTION', PaymentProviderConfigurationRecord>>) {
  return {
    find: async (_provider: 'MTN_MOMO', environment: 'SANDBOX' | 'PRODUCTION') =>
      rows[environment],
  } as unknown as PaymentProviderStore;
}

describe('MTN active environment resolution', () => {
  it('returns the one active environment without falling back by preference', async () => {
    const result = await findActiveMtnConfiguration(
      store({ PRODUCTION: configuration('PRODUCTION', true) }),
    );
    expect(result?.environment).toBe('PRODUCTION');
  });

  it('fails closed when none or more than one environment is active', async () => {
    await expect(findActiveMtnConfiguration(store({}))).resolves.toBeNull();
    await expect(
      findActiveMtnConfiguration(
        store({
          SANDBOX: configuration('SANDBOX', true),
          PRODUCTION: configuration('PRODUCTION', true),
        }),
      ),
    ).resolves.toBeNull();
  });

  it('requires active encrypted credentials and the complete field set', () => {
    const ready = configuration('SANDBOX', true);
    expect(hasUsableMtnCredentials(ready)).toBe(true);
    expect(hasUsableMtnCredentials({ ...ready, active: false })).toBe(false);
    expect(hasUsableMtnCredentials({ ...ready, credentialFields: [] })).toBe(false);
    expect(hasUsableMtnCredentials({ ...ready, credentialsCiphertext: null })).toBe(false);
  });
});
