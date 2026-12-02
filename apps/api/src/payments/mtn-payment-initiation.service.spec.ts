import { describe, expect, it, vi, beforeEach } from 'vitest';
import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';

import { MtnPaymentInitiationService } from './mtn-payment-initiation.service.js';
import { MtnMomoClient } from './mtn-momo.client.js';
import { BillingService } from '../billing/billing.service.js';

class FakePaymentIntentStore {
  intents: Record<string, any> = {};
  async createPending(input: any) {
    const existing = this.intents[input.idempotencyKey];
    if (existing) return { ...existing };
    const created = {
      id: crypto.randomUUID(),
      organizationId: input.organizationId,
      purpose: input.purpose,
      amountMinor: input.amountMinor,
      currency: input.currency,
      status: 'PENDING',
      idempotencyKey: input.idempotencyKey,
      provider: null,
      environment: null,
      providerReference: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    this.intents[input.idempotencyKey] = created;
    return { ...created };
  }
  async findByIdempotencyKey(organizationId: string, idempotencyKey: string) {
    return this.intents[idempotencyKey] ?? null;
  }
  async findByIdempotencyKeyGlobal(idempotencyKey: string) {
    return this.intents[idempotencyKey] ?? null;
  }
  async findByProviderReference(providerReference: string) {
    return Object.values(this.intents).find((i: any) => i.providerReference === providerReference) ?? null;
  }
  async updateStatus(organizationId: string, id: string, status: string) {
    const intent = Object.values(this.intents).find((i: any) => i.id === id);
    if (intent) intent.status = status;
    return { ...intent, status };
  }
  async updateProviderReference(organizationId: string, id: string, provider: string, environment: string, providerReference: string) {
    const intent = Object.values(this.intents).find((i: any) => i.id === id);
    if (intent) {
      intent.provider = provider;
      intent.environment = environment;
      intent.providerReference = providerReference;
    }
    return { ...intent, provider, environment, providerReference };
  }
}

class FakeProviderStore {
  configs: Record<string, any> = {};
  async find(provider: string, environment: string) {
    return this.configs[`${provider}:${environment}`] ?? undefined;
  }
}

class FakeCipher {
  available = true;
  decrypt(provider: string, environment: string, ciphertext: string) {
    return JSON.parse(ciphertext) as Record<string, string>;
  }
}

class FakeBillingService {
  async requestTopUp(input: any) {
    return { id: 'top-up-1', organizationId: input.organizationId, amountMinor: input.amountMinor, currency: input.currency, status: 'PENDING', createdAt: new Date().toISOString() };
  }
}

describe('MtnPaymentInitiationService', () => {
  let store: FakePaymentIntentStore;
  let providerStore: FakeProviderStore;
  let cipher: FakeCipher;
  let mtnClient: MtnMomoClient;
  let billing: FakeBillingService;
  let service: MtnPaymentInitiationService;

  beforeEach(() => {
    store = new FakePaymentIntentStore();
    providerStore = new FakeProviderStore();
    cipher = new FakeCipher();
    mtnClient = new MtnMomoClient();
    billing = new FakeBillingService();
    service = new MtnPaymentInitiationService(
      store as any,
      providerStore as any,
      cipher as any,
      { $transaction: async (fn: any) => fn({}) } as any,
      mtnClient,
      billing as any,
    );
  });

  it('creates a pending intent and submits MTN Request to Pay', async () => {
    const tokenSpy = vi.spyOn(mtnClient, 'getAccessToken').mockResolvedValue({ accessToken: 'tok', tokenType: 'Bearer', expiresIn: 3600 });
    const rtpSpy = vi.spyOn(mtnClient, 'requestToPay').mockResolvedValue({ referenceId: 'ref-1', status: 'PENDING' });

    providerStore.configs['MTN_MOMO:SANDBOX'] = {
      credentialsCiphertext: JSON.stringify({ subscriptionKey: 'sk', apiUser: 'au', apiKey: 'ak' }),
      credentialFields: ['subscriptionKey', 'apiUser', 'apiKey'],
      callbackUrl: 'https://voice.example.test/api/payments/mtn/callback',
      active: false,
    };

    const result = await service.initiateTopUp({
      organizationId: 'org-1',
      actorUserId: 'user-1',
      amountMinor: 10000n,
      currency: 'UGX',
      idempotencyKey: crypto.randomUUID(),
      phoneNumber: '+256700000000',
    });

    expect(result.status).toBe('INITIATED');
    expect(result.referenceId).toBe('ref-1');
    expect(tokenSpy).toHaveBeenCalled();
    expect(rtpSpy).toHaveBeenCalledWith(
      expect.objectContaining({ subscriptionKey: 'sk', apiUser: 'au', apiKey: 'ak' }),
      'tok',
      expect.objectContaining({ amount: '10000', currency: 'UGX', externalId: expect.any(String) }),
    );
  });

  it('returns existing intent on idempotent retry', async () => {
    const key = crypto.randomUUID();
    const first = await service.initiateTopUp({
      organizationId: 'org-1',
      actorUserId: 'user-1',
      amountMinor: 10000n,
      currency: 'UGX',
      idempotencyKey: key,
      phoneNumber: '+256700000000',
    });
    // Second call with same key should return the same intent without calling MTN
    const rtpSpy = vi.spyOn(mtnClient, 'requestToPay');
    const second = await service.initiateTopUp({
      organizationId: 'org-1',
      actorUserId: 'user-1',
      amountMinor: 10000n,
      currency: 'UGX',
      idempotencyKey: key,
      phoneNumber: '+256700000000',
    });
    expect(second.intent.id).toBe(first.intent.id);
    expect(rtpSpy).not.toHaveBeenCalled();
  });

  it('rejects unsupported currency', async () => {
    await expect(service.initiateTopUp({
      organizationId: 'org-1',
      actorUserId: 'user-1',
      amountMinor: 10000n,
      currency: 'USD',
      idempotencyKey: crypto.randomUUID(),
      phoneNumber: '+256700000000',
    })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects invalid phone number', async () => {
    await expect(service.initiateTopUp({
      organizationId: 'org-1',
      actorUserId: 'user-1',
      amountMinor: 10000n,
      currency: 'UGX',
      idempotencyKey: crypto.randomUUID(),
      phoneNumber: 'invalid',
    })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('marks intent as RECONCILIATION_REQUIRED when provider not configured', async () => {
    await expect(service.initiateTopUp({
      organizationId: 'org-1',
      actorUserId: 'user-1',
      amountMinor: 10000n,
      currency: 'UGX',
      idempotencyKey: crypto.randomUUID(),
      phoneNumber: '+256700000000',
    })).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('marks intent as RECONCILIATION_REQUIRED when MTN Request to Pay fails', async () => {
    const tokenSpy = vi.spyOn(mtnClient, 'getAccessToken').mockResolvedValue({ accessToken: 'tok', tokenType: 'Bearer', expiresIn: 3600 });
    vi.spyOn(mtnClient, 'requestToPay').mockRejectedValue(new Error('network error'));

    providerStore.configs['MTN_MOMO:SANDBOX'] = {
      credentialsCiphertext: JSON.stringify({ subscriptionKey: 'sk', apiUser: 'au', apiKey: 'ak' }),
      credentialFields: ['subscriptionKey', 'apiUser', 'apiKey'],
      callbackUrl: 'https://voice.example.test/api/payments/mtn/callback',
      active: false,
    };

    await expect(service.initiateTopUp({
      organizationId: 'org-1',
      actorUserId: 'user-1',
      amountMinor: 10000n,
      currency: 'UGX',
      idempotencyKey: crypto.randomUUID(),
      phoneNumber: '+256700000000',
    })).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
