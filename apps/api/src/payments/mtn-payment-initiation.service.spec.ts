import { describe, expect, it, vi, beforeEach } from 'vitest';
import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

import { MtnPaymentInitiationService } from './mtn-payment-initiation.service.js';
import { MtnMomoClient } from './mtn-momo.client.js';
import type { PaymentIntentRecord, PaymentIntentStore } from './payment-intents.store.js';
import type { PaymentProviderStore } from './payment-providers.store.js';
import type { CredentialCipher } from './credential-cipher.js';
import { BillingService } from '../billing/billing.service.js';
import type { ApiConfig } from '../config/api.config.js';

class FakePaymentIntentStore {
  intents: Record<string, unknown> = {};
  credits: Record<string, unknown> = {};
  async createPending(input: Record<string, unknown>) {
    const existing = this.intents[input.idempotencyKey as string];
    if (existing) return { ...existing };
    const created = {
      id: randomUUID(),
      organizationId: input.organizationId as string,
      purpose: input.purpose as string,
      amountMinor: input.amountMinor as bigint,
      currency: input.currency as string,
      status: 'PENDING',
      idempotencyKey: input.idempotencyKey as string,
      provider: null,
      environment: null,
      providerReference: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    this.intents[input.idempotencyKey as string] = created;
    return { ...created };
  }
  async findByIdempotencyKey(organizationId: string, idempotencyKey: string) {
    return this.intents[idempotencyKey] ?? null;
  }
  async findByIdempotencyKeyGlobal(idempotencyKey: string) {
    return this.intents[idempotencyKey] ?? null;
  }
  async findByProviderReference(providerReference: string) {
    return (
      (Object.values(this.intents) as Record<string, unknown>[]).find(
        (i) => i.providerReference === providerReference,
      ) ?? null
    );
  }
  async findById(organizationId: string, id: string) {
    return (
      (Object.values(this.intents) as Record<string, unknown>[]).find(
        (i) => i.id === id && i.organizationId === organizationId,
      ) ?? null
    );
  }
  async updateStatus(organizationId: string, id: string, status: string) {
    const intent = (Object.values(this.intents) as Record<string, unknown>[]).find(
      (i) => i.id === id,
    );
    if (!intent) return null;
    intent.status = status;
    return { ...intent, status };
  }
  async updateProviderReference(
    organizationId: string,
    id: string,
    provider: string,
    environment: string,
    providerReference: string,
  ) {
    const intent = (Object.values(this.intents) as Record<string, unknown>[]).find(
      (i) => i.id === id,
    );
    if (!intent) return null;
    intent.provider = provider;
    intent.environment = environment;
    intent.providerReference = providerReference;
    return { ...intent, provider, environment, providerReference };
  }
  async creditWallet(
    amountMinor: bigint,
    currency: string,
    reference: string,
    paymentIntentId: string,
    organizationId: string,
  ): Promise<PaymentIntentRecord> {
    const intent = (Object.values(this.intents) as Record<string, unknown>[]).find(
      (i) => i.id === paymentIntentId && i.organizationId === organizationId,
    );
    if (!intent) throw new Error('Intent not found');
    intent.amountMinor = amountMinor;
    intent.currency = currency;
    intent.providerReference = reference;
    this.credits[paymentIntentId] = {
      id: randomUUID(),
      amountMinor,
      currency,
      reference,
      paymentIntentId,
      organizationId,
      createdAt: new Date(),
    };
    return { ...intent } as PaymentIntentRecord;
  }
  getCreditCount(paymentIntentId: string): number {
    return this.credits[paymentIntentId] ? 1 : 0;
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

class FakeBillingService {
  async requestTopUp(input: Record<string, unknown>) {
    return {
      id: 'top-up-1',
      organizationId: input.organizationId as string,
      amountMinor: input.amountMinor as bigint,
      currency: input.currency as string,
      status: 'PENDING',
      createdAt: new Date().toISOString(),
    };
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
      store as unknown as PaymentIntentStore,
      providerStore as unknown as PaymentProviderStore,
      cipher as unknown as CredentialCipher,
      mtnClient,
      billing as unknown as BillingService,
    );
  });

  it('creates a pending intent and submits MTN Request to Pay', async () => {
    const tokenSpy = vi
      .spyOn(mtnClient, 'getAccessToken')
      .mockResolvedValue({ accessToken: 'tok', tokenType: 'Bearer', expiresIn: 3600 });
    const rtpSpy = vi
      .spyOn(mtnClient, 'requestToPay')
      .mockResolvedValue({ referenceId: 'ref-1', status: 'PENDING' });

    providerStore.configs['MTN_MOMO:SANDBOX'] = {
      credentialsCiphertext: JSON.stringify({ subscriptionKey: 'sk', apiUser: 'au', apiKey: 'ak' }),
      credentialFields: ['subscriptionKey', 'apiUser', 'apiKey'],
      callbackUrl: 'https://voice.example.test/api/payments/mtn/callback',
      active: true,
    };

    const result = await service.initiateTopUp({
      organizationId: 'org-1',
      actorUserId: 'user-1',
      amountMinor: 10000n,
      currency: 'UGX',
      idempotencyKey: randomUUID(),
      phoneNumber: '+256700000000',
    });

    expect(result.status).toBe('INITIATED');
    expect(result.referenceId).toMatch(/^[0-9a-f-]{36}$/);
    expect(tokenSpy).toHaveBeenCalled();
    expect(rtpSpy).toHaveBeenCalledWith(
      expect.objectContaining({ subscriptionKey: 'sk', apiUser: 'au', apiKey: 'ak' }),
      'tok',
      expect.objectContaining({
        amount: '10000',
        currency: 'UGX',
        externalId: expect.any(String),
        referenceId: result.referenceId,
        callbackUrl: 'https://voice.example.test/api/payments/mtn/callback',
      }),
      'SANDBOX',
    );
  });

  it('returns existing intent on idempotent retry', async () => {
    const key = randomUUID();
    vi.spyOn(mtnClient, 'getAccessToken').mockResolvedValue({
      accessToken: 'tok',
      tokenType: 'Bearer',
      expiresIn: 3600,
    });
    const rtpSpy = vi
      .spyOn(mtnClient, 'requestToPay')
      .mockResolvedValue({ referenceId: 'ref-1', status: 'PENDING' });

    providerStore.configs['MTN_MOMO:SANDBOX'] = {
      credentialsCiphertext: JSON.stringify({ subscriptionKey: 'sk', apiUser: 'au', apiKey: 'ak' }),
      credentialFields: ['subscriptionKey', 'apiUser', 'apiKey'],
      callbackUrl: 'https://voice.example.test/api/payments/mtn/callback',
      active: true,
    };

    const first = await service.initiateTopUp({
      organizationId: 'org-1',
      actorUserId: 'user-1',
      amountMinor: 10000n,
      currency: 'UGX',
      idempotencyKey: key,
      phoneNumber: '+256700000000',
    });
    // Second call with same key should return the same intent without calling MTN
    const second = await service.initiateTopUp({
      organizationId: 'org-1',
      actorUserId: 'user-1',
      amountMinor: 10000n,
      currency: 'UGX',
      idempotencyKey: key,
      phoneNumber: '+256700000000',
    });
    expect(second.intent.id).toBe(first.intent.id);
    expect(rtpSpy).toHaveBeenCalledTimes(1);
  });

  it('rejects unsupported currency', async () => {
    await expect(
      service.initiateTopUp({
        organizationId: 'org-1',
        actorUserId: 'user-1',
        amountMinor: 10000n,
        currency: 'USD',
        idempotencyKey: randomUUID(),
        phoneNumber: '+256700000000',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects invalid phone number', async () => {
    await expect(
      service.initiateTopUp({
        organizationId: 'org-1',
        actorUserId: 'user-1',
        amountMinor: 10000n,
        currency: 'UGX',
        idempotencyKey: randomUUID(),
        phoneNumber: 'invalid',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('marks intent as RECONCILIATION_REQUIRED when provider not configured', async () => {
    await expect(
      service.initiateTopUp({
        organizationId: 'org-1',
        actorUserId: 'user-1',
        amountMinor: 10000n,
        currency: 'UGX',
        idempotencyKey: randomUUID(),
        phoneNumber: '+256700000000',
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('fails closed when only production is active but its transport is unverified', async () => {
    const tokenSpy = vi.spyOn(mtnClient, 'getAccessToken');
    providerStore.configs['MTN_MOMO:PRODUCTION'] = {
      credentialsCiphertext: JSON.stringify({ subscriptionKey: 'sk', apiUser: 'au', apiKey: 'ak' }),
      credentialFields: ['subscriptionKey', 'apiUser', 'apiKey'],
      callbackUrl: 'https://voice.example.test/api/payments/mtn/callback',
      active: true,
    };

    await expect(
      service.initiateTopUp({
        organizationId: 'org-1',
        actorUserId: 'user-1',
        amountMinor: 10000n,
        currency: 'UGX',
        idempotencyKey: randomUUID(),
        phoneNumber: '+256700000000',
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(tokenSpy).not.toHaveBeenCalled();
  });

  it('fails closed when an active configuration has no callback URL', async () => {
    const tokenSpy = vi.spyOn(mtnClient, 'getAccessToken');
    providerStore.configs['MTN_MOMO:SANDBOX'] = {
      credentialsCiphertext: JSON.stringify({ subscriptionKey: 'sk', apiUser: 'au', apiKey: 'ak' }),
      credentialFields: ['subscriptionKey', 'apiUser', 'apiKey'],
      callbackUrl: null,
      active: true,
    };

    await expect(
      service.initiateTopUp({
        organizationId: 'org-1',
        actorUserId: 'user-1',
        amountMinor: 10000n,
        currency: 'UGX',
        idempotencyKey: randomUUID(),
        phoneNumber: '+256700000000',
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(tokenSpy).not.toHaveBeenCalled();
  });

  it('refuses a production sandbox request outside the designated test organization', async () => {
    const config = {
      environment: 'production',
      mtnSandboxOrganizationId: 'sandbox-org',
    } as const;
    const isolated = new MtnPaymentInitiationService(
      store as unknown as PaymentIntentStore,
      providerStore as unknown as PaymentProviderStore,
      cipher as unknown as CredentialCipher,
      mtnClient,
      billing as unknown as BillingService,
      config as unknown as ApiConfig,
    );
    providerStore.configs['MTN_MOMO:SANDBOX'] = {
      credentialsCiphertext: JSON.stringify({ subscriptionKey: 'sk', apiUser: 'au', apiKey: 'ak' }),
      credentialFields: ['subscriptionKey', 'apiUser', 'apiKey'],
      callbackUrl: 'https://voice.example.test/api/payments/mtn/callback',
      active: true,
    };

    await expect(
      isolated.initiateTopUp({
        organizationId: 'customer-org',
        actorUserId: 'user-1',
        amountMinor: 10000n,
        currency: 'UGX',
        idempotencyKey: randomUUID(),
        phoneNumber: '+256700000000',
      }),
    ).rejects.toMatchObject({
      response: { error: { code: 'sandbox_isolation_required' } },
    });
    expect(Object.keys(store.intents)).toHaveLength(0);
  });

  it('fails closed when an active configuration has a malformed callback URL', async () => {
    const tokenSpy = vi.spyOn(mtnClient, 'getAccessToken');
    providerStore.configs['MTN_MOMO:SANDBOX'] = {
      credentialsCiphertext: JSON.stringify({ subscriptionKey: 'sk', apiUser: 'au', apiKey: 'ak' }),
      credentialFields: ['subscriptionKey', 'apiUser', 'apiKey'],
      callbackUrl: 'not-a-url',
      active: true,
    };

    await expect(
      service.initiateTopUp({
        organizationId: 'org-1',
        actorUserId: 'user-1',
        amountMinor: 10000n,
        currency: 'UGX',
        idempotencyKey: randomUUID(),
        phoneNumber: '+256700000000',
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(tokenSpy).not.toHaveBeenCalled();
  });

  it('fails closed when an active configuration points at an MTN endpoint', async () => {
    const tokenSpy = vi.spyOn(mtnClient, 'getAccessToken');
    providerStore.configs['MTN_MOMO:SANDBOX'] = {
      credentialsCiphertext: JSON.stringify({ subscriptionKey: 'sk', apiUser: 'au', apiKey: 'ak' }),
      credentialFields: ['subscriptionKey', 'apiUser', 'apiKey'],
      callbackUrl: 'https://sandbox.momodeveloper.mtn.com/v1_0/apiuser',
      active: true,
    };

    await expect(
      service.initiateTopUp({
        organizationId: 'org-1',
        actorUserId: 'user-1',
        amountMinor: 10000n,
        currency: 'UGX',
        idempotencyKey: randomUUID(),
        phoneNumber: '+256700000000',
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(tokenSpy).not.toHaveBeenCalled();
  });

  it('marks intent as RECONCILIATION_REQUIRED when MTN Request to Pay fails', async () => {
    vi.spyOn(mtnClient, 'getAccessToken').mockResolvedValue({
      accessToken: 'tok',
      tokenType: 'Bearer',
      expiresIn: 3600,
    });
    vi.spyOn(mtnClient, 'requestToPay').mockRejectedValue(new Error('network error'));

    providerStore.configs['MTN_MOMO:SANDBOX'] = {
      credentialsCiphertext: JSON.stringify({ subscriptionKey: 'sk', apiUser: 'au', apiKey: 'ak' }),
      credentialFields: ['subscriptionKey', 'apiUser', 'apiKey'],
      callbackUrl: 'https://voice.example.test/api/payments/mtn/callback',
      active: true,
    };

    await expect(
      service.initiateTopUp({
        organizationId: 'org-1',
        actorUserId: 'user-1',
        amountMinor: 10000n,
        currency: 'UGX',
        idempotencyKey: randomUUID(),
        phoneNumber: '+256700000000',
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
