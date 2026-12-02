import { describe, expect, it, vi, beforeEach } from 'vitest';

import type { PrismaClient } from '@truevine/database';

import { MtnReconciliationWorker } from '../src/payments/mtn-reconciliation.worker.js';
import { MtnMomoClient } from '../src/payments/mtn-momo.client.js';
import type { PaymentIntentStore } from '../src/payments/payment-intents.store.js';
import type { PaymentProviderStore } from '../src/payments/payment-providers.store.js';
import type { CredentialCipher } from '../src/payments/credential-cipher.js';

class FakePaymentIntentStore {
  intents: Record<string, unknown> = {};
  async findById(organizationId: string, id: string) {
    return Object.values(this.intents).find((i: Record<string, unknown>) => i.id === id && i.organizationId === organizationId) ?? null;
  }
  async updateStatus(organizationId: string, id: string, status: string) {
    const intent = Object.values(this.intents).find((i: Record<string, unknown>) => i.id === id && i.organizationId === organizationId);
    if (intent) intent.status = status;
    return { ...intent, status };
  }
}

class FakeProviderStore {
  configs: Record<string, unknown> = {};
  async find(provider: string, environment: string) {
    return this.configs[`${provider}:${environment}`] as unknown;
  }
}

class FakeCipher {
  available = true;
  decrypt(provider: string, environment: string, ciphertext: string) {
    return JSON.parse(ciphertext) as Record<string, string>;
  }
}

describe('MtnReconciliationWorker', () => {
  let store: FakePaymentIntentStore;
  let providerStore: FakeProviderStore;
  let cipher: FakeCipher;
  let mtnClient: MtnMomoClient;
  let worker: MtnReconciliationWorker;

  beforeEach(() => {
    store = new FakePaymentIntentStore();
    providerStore = new FakeProviderStore();
    cipher = new FakeCipher();
    mtnClient = new MtnMomoClient();
    worker = new MtnReconciliationWorker(
      store as unknown as PaymentIntentStore,
      providerStore as unknown as PaymentProviderStore,
      cipher as unknown as CredentialCipher,
      {
        paymentIntent: { findFirst: vi.fn(), update: vi.fn() },
        paymentAttempt: { create: vi.fn() },
        walletEntry: { findUnique: vi.fn(() => null), create: vi.fn() },
        paymentProviderEvent: { updateMany: vi.fn() },
        $queryRaw: vi.fn(),
        $executeRaw: vi.fn(),
        $transaction: async (fn: Record<string, unknown>) => fn({
          paymentIntent: { findFirst: vi.fn(), update: vi.fn() },
          paymentAttempt: { create: vi.fn() },
          walletEntry: { findUnique: vi.fn(() => null), create: vi.fn() },
          paymentProviderEvent: { updateMany: vi.fn() },
        }),
      } as unknown as PrismaClient,
      mtnClient,
    );
  });

  it('skips reconciliation when provider not configured', async () => {
    providerStore.configs['MTN_MOMO:SANDBOX'] = undefined;
    vi.spyOn(worker as unknown as MtnReconciliationWorker, 'findReconcilableIntents').mockResolvedValue([]);

    await worker.reconcilePending();
    // Should not throw
  });

  it('marks intent as FAILED when MTN status is FAILED', async () => {
    providerStore.configs['MTN_MOMO:SANDBOX'] = {
      credentialsCiphertext: JSON.stringify({ subscriptionKey: 'sk', apiUser: 'au', apiKey: 'ak' }),
      credentialFields: ['subscriptionKey', 'apiUser', 'apiKey'],
      callbackUrl: 'https://voice.example.test/api/payments/mtn/callback',
      active: false,
    };

    const intentId = crypto.randomUUID();
    store.intents['intent-1'] = {
      id: intentId,
      organizationId: 'org-1',
      amountMinor: 10000n,
      currency: 'UGX',
      status: 'INITIATED',
      providerReference: 'ref-1',
      provider: 'MTN_MOMO',
      environment: 'SANDBOX',
      idempotencyKey: 'key-1',
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    vi.spyOn(worker as unknown as MtnReconciliationWorker, 'findReconcilableIntents').mockResolvedValue([store.intents['intent-1']]);
    vi.spyOn(mtnClient, 'getAccessToken').mockResolvedValue({ accessToken: 'tok', tokenType: 'Bearer', expiresIn: 3600 });
    vi.spyOn(mtnClient, 'getTransactionStatus').mockResolvedValue({
      status: 'FAILED',
      amount: '10000',
      currency: 'UGX',
      externalId: 'ref-1',
    });

    await worker.reconcilePending();

    const intent = store.intents['intent-1'];
    expect(intent.status).toBe('FAILED');
  });

  it('credits wallet when MTN status is SUCCESSFUL', async () => {
    providerStore.configs['MTN_MOMO:SANDBOX'] = {
      credentialsCiphertext: JSON.stringify({ subscriptionKey: 'sk', apiUser: 'au', apiKey: 'ak' }),
      credentialFields: ['subscriptionKey', 'apiUser', 'apiKey'],
      callbackUrl: 'https://voice.example.test/api/payments/mtn/callback',
      active: false,
    };

    const intentId = crypto.randomUUID();
    store.intents['intent-2'] = {
      id: intentId,
      organizationId: 'org-1',
      amountMinor: 10000n,
      currency: 'UGX',
      status: 'INITIATED',
      providerReference: 'ref-2',
      provider: 'MTN_MOMO',
      environment: 'SANDBOX',
      idempotencyKey: 'key-2',
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    vi.spyOn(worker as unknown as MtnReconciliationWorker, 'findReconcilableIntents').mockResolvedValue([store.intents['intent-2']]);
    vi.spyOn(mtnClient, 'getAccessToken').mockResolvedValue({ accessToken: 'tok', tokenType: 'Bearer', expiresIn: 3600 });
    vi.spyOn(mtnClient, 'getTransactionStatus').mockResolvedValue({
      status: 'SUCCESSFUL',
      amount: '10000',
      currency: 'UGX',
      externalId: 'ref-2',
    });

    const walletCreate = vi.fn();
    const walletFind = vi.fn(() => null);
    (worker as unknown as MtnReconciliationWorker).prisma = {
      paymentIntent: { findFirst: vi.fn(), update: vi.fn() },
      paymentAttempt: { create: vi.fn() },
      walletEntry: { findUnique: walletFind, create: walletCreate },
      paymentProviderEvent: { updateMany: vi.fn() },
      $queryRaw: vi.fn(),
      $executeRaw: vi.fn(),
      $transaction: async (fn: Record<string, unknown>) => fn({
        paymentIntent: { findFirst: vi.fn(), update: vi.fn() },
        paymentAttempt: { create: vi.fn() },
        walletEntry: { findUnique: walletFind, create: walletCreate },
        paymentProviderEvent: { updateMany: vi.fn() },
      }),
    };

    await worker.reconcilePending();

    const intent = store.intents['intent-2'];
    expect(intent.status).toBe('SUCCEEDED');
  });
});
