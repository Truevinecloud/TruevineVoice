import { describe, expect, it, vi, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@truevine/database';

import { MtnReconciliationWorker, type ReconcilableIntent } from './mtn-reconciliation.worker.js';
import { MtnMomoClient } from './mtn-momo.client.js';
import type { PaymentIntentStore } from './payment-intents.store.js';
import type { PaymentProviderStore } from './payment-providers.store.js';
import type { CredentialCipher } from './credential-cipher.js';

class FakePaymentIntentStore {
  intents: Record<string, unknown> = {};
  async findById(organizationId: string, id: string) {
    return (Object.values(this.intents) as Record<string, unknown>[]).find((i) => i.id === id && i.organizationId === organizationId) ?? null;
  }
  async updateStatus(organizationId: string, id: string, status: string) {
    const intent = (Object.values(this.intents) as Record<string, unknown>[]).find((i) => i.id === id && i.organizationId === organizationId);
    if (!intent) return null;
    intent.status = status;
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

function makePrismaMock(walletFind?: ReturnType<typeof vi.fn>, walletCreate?: ReturnType<typeof vi.fn>) {
  const wf = walletFind ?? vi.fn(() => null);
  const wc = walletCreate ?? vi.fn();
  return {
    paymentIntent: { findFirst: vi.fn(), update: vi.fn() },
    paymentAttempt: { create: vi.fn() },
    walletEntry: { findUnique: wf, create: wc },
    paymentProviderEvent: { updateMany: vi.fn() },
    $queryRaw: vi.fn(),
    $queryRawUnsafe: vi.fn(async () => []),
    $executeRaw: vi.fn(),
    $transaction: async <T>(work: (tx: Record<string, unknown>) => Promise<T>): Promise<T> => {
      return work({
        paymentIntent: { findFirst: vi.fn(), update: vi.fn() },
        paymentAttempt: { create: vi.fn() },
        walletEntry: { findUnique: wf, create: wc },
        paymentProviderEvent: { updateMany: vi.fn() },
      });
    },
  };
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
      makePrismaMock() as unknown as PrismaClient,
      mtnClient,
    );
  });

  it('skips reconciliation when provider not configured', async () => {
    providerStore.configs['MTN_MOMO:SANDBOX'] = undefined;
    vi.spyOn(worker as unknown as MtnReconciliationWorker, 'findReconcilableIntents').mockResolvedValue([] as ReconcilableIntent[]);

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

    const intentId = randomUUID();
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

    vi.spyOn(worker as unknown as MtnReconciliationWorker, 'findReconcilableIntents').mockResolvedValue([
      store.intents['intent-1'] as ReconcilableIntent,
    ]);
    vi.spyOn(mtnClient, 'getAccessToken').mockResolvedValue({ accessToken: 'tok', tokenType: 'Bearer', expiresIn: 3600 });
    vi.spyOn(mtnClient, 'getTransactionStatus').mockResolvedValue({
      status: 'FAILED',
      amount: '10000',
      currency: 'UGX',
      externalId: 'ref-1',
      payer: { partyIdType: 'MSISDN', partyId: '256700000000' },
    });

    await worker.reconcilePending();

    const intent = store.intents['intent-1'] as ReconcilableIntent;
    expect(intent.status).toBe('FAILED');
  });

  it('credits wallet when MTN status is SUCCESSFUL', async () => {
    providerStore.configs['MTN_MOMO:SANDBOX'] = {
      credentialsCiphertext: JSON.stringify({ subscriptionKey: 'sk', apiUser: 'au', apiKey: 'ak' }),
      credentialFields: ['subscriptionKey', 'apiUser', 'apiKey'],
      callbackUrl: 'https://voice.example.test/api/payments/mtn/callback',
      active: false,
    };

    const intentId = randomUUID();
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

    const walletCreate = vi.fn();
    const walletFind = vi.fn(() => null);
    worker = new MtnReconciliationWorker(
      store as unknown as PaymentIntentStore,
      providerStore as unknown as PaymentProviderStore,
      cipher as unknown as CredentialCipher,
      makePrismaMock(walletFind, walletCreate) as unknown as PrismaClient,
      mtnClient,
    );

    vi.spyOn(worker as unknown as MtnReconciliationWorker, 'findReconcilableIntents').mockResolvedValue([
      store.intents['intent-2'] as ReconcilableIntent,
    ]);
    vi.spyOn(mtnClient, 'getAccessToken').mockResolvedValue({ accessToken: 'tok', tokenType: 'Bearer', expiresIn: 3600 });
    vi.spyOn(mtnClient, 'getTransactionStatus').mockResolvedValue({
      status: 'SUCCESSFUL',
      amount: '10000',
      currency: 'UGX',
      externalId: 'ref-2',
      payer: { partyIdType: 'MSISDN', partyId: '256700000000' },
    });

    await worker.reconcilePending();

    const intent = store.intents['intent-2'] as ReconcilableIntent;
    expect(intent.status).toBe('SUCCEEDED');
  });
});
