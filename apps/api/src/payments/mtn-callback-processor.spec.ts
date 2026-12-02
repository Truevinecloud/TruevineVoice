/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { NotFoundException, BadRequestException } from '@nestjs/common';

import type { PrismaClient } from '@truevine/database';

import { MtnCallbackProcessor } from './mtn-callback-processor.js';
import { MtnMomoClient } from './mtn-momo.client.js';
import type { PaymentIntentStore } from './payment-intents.store.js';
import type { PaymentProviderStore } from './payment-providers.store.js';
import type { CredentialCipher } from './credential-cipher.js';
import type { AuditStore } from '../auth/auth.store.js';

interface TestIntentRecord {
  id: string;
  organizationId: string;
  amountMinor: bigint;
  currency: string;
  status: string;
  providerReference: string;
  provider: string;
  environment: string;
}

class FakePaymentIntentStore {
  intents: Record<string, TestIntentRecord> = {};
  async findByIdempotencyKeyGlobal(idempotencyKey: string) {
    return this.intents[idempotencyKey] ?? null;
  }
  async findById(organizationId: string, id: string) {
    return Object.values(this.intents).find((i) => i.id === id && i.organizationId === organizationId) ?? null;
  }
  async findByProviderReference(providerReference: string) {
    return Object.values(this.intents).find((i) => i.providerReference === providerReference) ?? null;
  }
  async updateStatus(organizationId: string, id: string, status: string) {
    const intent = Object.values(this.intents).find((i) => i.id === id && i.organizationId === organizationId);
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

describe('MtnCallbackProcessor', () => {
  let store: FakePaymentIntentStore;
  let providerStore: FakeProviderStore;
  let cipher: FakeCipher;
  let mtnClient: MtnMomoClient;
  let processor: MtnCallbackProcessor;

  beforeEach(() => {
    store = new FakePaymentIntentStore();
    providerStore = new FakeProviderStore();
    cipher = new FakeCipher();
    mtnClient = new MtnMomoClient();
    processor = new MtnCallbackProcessor(
      store as unknown as PaymentIntentStore,
      providerStore as unknown as PaymentProviderStore,
      cipher as unknown as CredentialCipher,
      {
        paymentProviderEvent: {
          upsert: vi.fn(),
          findUnique: vi.fn(),
        },
        walletEntry: {
          findUnique: vi.fn(),
          create: vi.fn(),
        },
        $transaction: async (fn: Record<string, unknown>) => fn({
          walletEntry: { findUnique: vi.fn(), create: vi.fn() },
          paymentProviderEvent: { updateMany: vi.fn() },
        }),
      } as unknown as PrismaClient,
      { audit: { recordIdentity: vi.fn() } } as unknown as AuditStore,
      mtnClient,
    );
  });

  it('rejects invalid payload', async () => {
    await expect(processor.processCallback('org-1', null)).rejects.toBeInstanceOf(BadRequestException);
    await expect(processor.processCallback('org-1', [1, 2])).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects missing externalId', async () => {
    await expect(processor.processCallback('org-1', { status: 'SUCCESSFUL' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('returns unknown transaction for unknown reference', async () => {
    await expect(processor.processCallback('org-1', { externalId: 'unknown-ext' })).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rejects callback for organization that does not own the transaction', async () => {
    store.intents['ext-1'] = {
      id: 'intent-1',
      organizationId: 'org-2',
      amountMinor: 10000n,
      currency: 'UGX',
      status: 'PENDING',
      providerReference: 'ref-1',
      provider: 'MTN_MOMO',
      environment: 'SANDBOX',
    };

    await expect(processor.processCallback('org-1', { externalId: 'ext-1' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('processes successful callback and credits wallet', async () => {
    const intentId = crypto.randomUUID();
    store.intents['ext-1'] = {
      id: intentId,
      organizationId: 'org-1',
      amountMinor: 10000n,
      currency: 'UGX',
      status: 'PENDING',
      providerReference: 'ref-1',
      provider: 'MTN_MOMO',
      environment: 'SANDBOX',
    };

    providerStore.configs['MTN_MOMO:SANDBOX'] = {
      credentialsCiphertext: JSON.stringify({ subscriptionKey: 'sk', apiUser: 'au', apiKey: 'ak' }),
      credentialFields: ['subscriptionKey', 'apiUser', 'apiKey'],
      callbackUrl: 'https://voice.example.test/api/payments/mtn/callback',
      active: false,
    };

    vi.spyOn(mtnClient, 'getAccessToken').mockResolvedValue({ accessToken: 'tok', tokenType: 'Bearer', expiresIn: 3600 });
    vi.spyOn(mtnClient, 'getTransactionStatus').mockResolvedValue({
      status: 'SUCCESSFUL',
      amount: '10000',
      currency: 'UGX',
      externalId: 'ext-1',
    });

    const result = await processor.processCallback('org-1', { externalId: 'ext-1' });

    expect(result.status).toBe('SUCCESSFUL');
    expect(result.intentId).toBe(intentId);
  });

  it('rejects callback with incorrect amount', async () => {
    const intentId = crypto.randomUUID();
    store.intents['ext-2'] = {
      id: intentId,
      organizationId: 'org-1',
      amountMinor: 10000n,
      currency: 'UGX',
      status: 'PENDING',
      providerReference: 'ref-2',
      provider: 'MTN_MOMO',
      environment: 'SANDBOX',
    };

    providerStore.configs['MTN_MOMO:SANDBOX'] = {
      credentialsCiphertext: JSON.stringify({ subscriptionKey: 'sk', apiUser: 'au', apiKey: 'ak' }),
      credentialFields: ['subscriptionKey', 'apiUser', 'apiKey'],
      callbackUrl: 'https://voice.example.test/api/payments/mtn/callback',
      active: false,
    };

    vi.spyOn(mtnClient, 'getAccessToken').mockResolvedValue({ accessToken: 'tok', tokenType: 'Bearer', expiresIn: 3600 });
    vi.spyOn(mtnClient, 'getTransactionStatus').mockResolvedValue({
      status: 'SUCCESSFUL',
      amount: '20000',
      currency: 'UGX',
      externalId: 'ext-2',
    });

    await expect(processor.processCallback('org-1', { externalId: 'ext-2' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects callback with incorrect currency', async () => {
    const intentId = crypto.randomUUID();
    store.intents['ext-3'] = {
      id: intentId,
      organizationId: 'org-1',
      amountMinor: 10000n,
      currency: 'UGX',
      status: 'PENDING',
      providerReference: 'ref-3',
      provider: 'MTN_MOMO',
      environment: 'SANDBOX',
    };

    providerStore.configs['MTN_MOMO:SANDBOX'] = {
      credentialsCiphertext: JSON.stringify({ subscriptionKey: 'sk', apiUser: 'au', apiKey: 'ak' }),
      credentialFields: ['subscriptionKey', 'apiUser', 'apiKey'],
      callbackUrl: 'https://voice.example.test/api/payments/mtn/callback',
      active: false,
    };

    vi.spyOn(mtnClient, 'getAccessToken').mockResolvedValue({ accessToken: 'tok', tokenType: 'Bearer', expiresIn: 3600 });
    vi.spyOn(mtnClient, 'getTransactionStatus').mockResolvedValue({
      status: 'SUCCESSFUL',
      amount: '10000',
      currency: 'KES',
      externalId: 'ext-3',
    });

    await expect(processor.processCallback('org-1', { externalId: 'ext-3' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('marks failed payment as FAILED', async () => {
    const intentId = crypto.randomUUID();
    store.intents['ext-4'] = {
      id: intentId,
      organizationId: 'org-1',
      amountMinor: 10000n,
      currency: 'UGX',
      status: 'PENDING',
      providerReference: 'ref-4',
      provider: 'MTN_MOMO',
      environment: 'SANDBOX',
    };

    providerStore.configs['MTN_MOMO:SANDBOX'] = {
      credentialsCiphertext: JSON.stringify({ subscriptionKey: 'sk', apiUser: 'au', apiKey: 'ak' }),
      credentialFields: ['subscriptionKey', 'apiUser', 'apiKey'],
      callbackUrl: 'https://voice.example.test/api/payments/mtn/callback',
      active: false,
    };

    vi.spyOn(mtnClient, 'getAccessToken').mockResolvedValue({ accessToken: 'tok', tokenType: 'Bearer', expiresIn: 3600 });
    vi.spyOn(mtnClient, 'getTransactionStatus').mockResolvedValue({
      status: 'FAILED',
      amount: '10000',
      currency: 'UGX',
      externalId: 'ext-4',
    });

    const result = await processor.processCallback('org-1', { externalId: 'ext-4' });
    expect(result.status).toBe('FAILED');
  });

  it('prevents duplicate credits on repeated callbacks', async () => {
    const intentId = crypto.randomUUID();
    store.intents['ext-5'] = {
      id: intentId,
      organizationId: 'org-1',
      amountMinor: 10000n,
      currency: 'UGX',
      status: 'SUCCEEDED',
      providerReference: 'ref-5',
      provider: 'MTN_MOMO',
      environment: 'SANDBOX',
    };

    providerStore.configs['MTN_MOMO:SANDBOX'] = {
      credentialsCiphertext: JSON.stringify({ subscriptionKey: 'sk', apiUser: 'au', apiKey: 'ak' }),
      credentialFields: ['subscriptionKey', 'apiUser', 'apiKey'],
      callbackUrl: 'https://voice.example.test/api/payments/mtn/callback',
      active: false,
    };

    vi.spyOn(mtnClient, 'getAccessToken').mockResolvedValue({ accessToken: 'tok', tokenType: 'Bearer', expiresIn: 3600 });
    vi.spyOn(mtnClient, 'getTransactionStatus').mockResolvedValue({
      status: 'SUCCESSFUL',
      amount: '10000',
      currency: 'UGX',
      externalId: 'ext-5',
    });

    const result = await processor.processCallback('org-1', { externalId: 'ext-5' });
    expect(result.status).toBe('already_resolved');
  });
});
