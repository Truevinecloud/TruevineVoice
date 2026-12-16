import { describe, expect, it } from 'vitest';

import type { ApiConfig } from '../config/api.config.js';
import type { PaymentIntentStore } from './payment-intents.store.js';
import {
  DisabledMtnCallbackAuthenticator,
  SandboxMtnCallbackAuthenticator,
} from './mtn-callback-auth.js';

const SANDBOX_ORGANIZATION_ID = 'a0000000-0000-4000-8000-000000000001';

function config(environment: string, organizationId: string | null): ApiConfig {
  return {
    environment,
    mtnSandboxOrganizationId: organizationId,
  } as unknown as ApiConfig;
}

function intent(overrides: Record<string, unknown> = {}) {
  return {
    id: 'b0000000-0000-4000-8000-000000000001',
    organizationId: SANDBOX_ORGANIZATION_ID,
    purpose: 'WALLET_TOP_UP',
    amountMinor: 10000n,
    currency: 'UGX',
    status: 'INITIATED',
    idempotencyKey: 'c0000000-0000-4000-8000-000000000001',
    provider: 'MTN_MOMO',
    environment: 'SANDBOX',
    providerReference: 'd0000000-0000-4000-8000-000000000001',
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

describe('MTN callback authentication boundary', () => {
  it('keeps the disabled authenticator fail-closed', () => {
    expect(
      new DisabledMtnCallbackAuthenticator().authenticate({}, { externalId: 'anything' }),
    ).toBeNull();
  });

  it('routes only a known sandbox intent in the designated organization', async () => {
    const store = {
      findByIdempotencyKey: async (organizationId: string, key: string) =>
        organizationId === SANDBOX_ORGANIZATION_ID && key === 'c0000000-0000-4000-8000-000000000001'
          ? intent()
          : null,
    } as unknown as PaymentIntentStore;
    const authenticator = new SandboxMtnCallbackAuthenticator(
      store,
      config('production', SANDBOX_ORGANIZATION_ID),
    );

    await expect(
      authenticator.authenticate(
        {},
        {
          externalId: 'c0000000-0000-4000-8000-000000000001',
        },
      ),
    ).resolves.toBe(SANDBOX_ORGANIZATION_ID);

    await expect(
      authenticator.authenticate(
        {},
        {
          externalId: 'c0000000-0000-4000-8000-000000000002',
        },
      ),
    ).resolves.toBeNull();
  });

  it('rejects production intents and an unbound production process', async () => {
    const store = {
      findByIdempotencyKey: async () => intent({ environment: 'PRODUCTION' }),
    } as unknown as PaymentIntentStore;
    const authenticator = new SandboxMtnCallbackAuthenticator(
      store,
      config('production', SANDBOX_ORGANIZATION_ID),
    );
    await expect(
      authenticator.authenticate(
        {},
        {
          externalId: 'c0000000-0000-4000-8000-000000000001',
        },
      ),
    ).resolves.toBeNull();

    const unbound = new SandboxMtnCallbackAuthenticator(store, config('production', null));
    await expect(
      unbound.authenticate(
        {},
        {
          externalId: 'c0000000-0000-4000-8000-000000000001',
        },
      ),
    ).resolves.toBeNull();
  });
});
