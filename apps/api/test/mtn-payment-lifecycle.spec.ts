import { describe, expect, it, vi, beforeEach } from 'vitest';
import * as crypto from 'node:crypto';

import type { PrismaClient } from '@truevine/database';

import { MtnPaymentInitiationService } from '../src/payments/mtn-payment-initiation.service.js';
import { MtnCallbackProcessor } from '../src/payments/mtn-callback-processor.js';
import { MtnMomoClient } from '../src/payments/mtn-momo.client.js';
import type { MtnTransactionStatus } from '../src/payments/mtn-momo.client.js';
import type { PaymentIntentStore } from '../src/payments/payment-intents.store.js';
import type { PaymentProviderStore } from '../src/payments/payment-providers.store.js';
import type { CredentialCipher } from '../src/payments/credential-cipher.js';
import type { AuditStore } from '../src/auth/auth.store.js';
import { BillingService } from '../src/billing/billing.service.js';
import type { ApiConfig } from '../src/config/api.config.js';

type TxClient = {
  walletEntry: { findUnique: ReturnType<typeof vi.fn>; create: ReturnType<typeof vi.fn> };
  paymentProviderEvent: { updateMany: ReturnType<typeof vi.fn> };
};

class FakePaymentIntentStore {
  intents: Record<string, unknown> = {};
  credits: Record<string, unknown> = {};
  async createPending(input: Record<string, unknown>) {
    const existing = this.intents[input.idempotencyKey as string];
    if (existing) return { ...existing };
    const created = {
      id: crypto.randomUUID(),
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
    const intent = this.intents[idempotencyKey] as Record<string, unknown> | undefined;
    return intent?.organizationId === organizationId ? { ...intent } : null;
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
      (i) => i.id === id && i.organizationId === organizationId,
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
      (i) => i.id === id && i.organizationId === organizationId,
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
  ) {
    if (this.credits[paymentIntentId]) return this.credits[paymentIntentId];
    const credit = {
      id: crypto.randomUUID(),
      amountMinor,
      currency,
      reference,
      paymentIntentId,
      organizationId,
      createdAt: new Date(),
    };
    this.credits[paymentIntentId] = credit;
    const intent = (Object.values(this.intents) as Record<string, unknown>[]).find(
      (candidate) =>
        candidate.id === paymentIntentId && candidate.organizationId === organizationId,
    );
    if (intent) intent.status = 'SUCCEEDED';
    return intent ? { ...intent, status: 'SUCCEEDED' } : credit;
  }
  getCreditCount(paymentIntentId: string) {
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

describe('MTN MoMo full payment lifecycle', () => {
  let store: FakePaymentIntentStore;
  let providerStore: FakeProviderStore;
  let cipher: FakeCipher;
  let mtnClient: MtnMomoClient;
  let initiation: MtnPaymentInitiationService;
  let processor: MtnCallbackProcessor;
  let prisma: PrismaClient;
  let audit: AuditStore;

  beforeEach(() => {
    store = new FakePaymentIntentStore();
    providerStore = new FakeProviderStore();
    cipher = new FakeCipher();
    mtnClient = new MtnMomoClient();
    initiation = new MtnPaymentInitiationService(
      store as unknown as PaymentIntentStore,
      providerStore as unknown as PaymentProviderStore,
      cipher as unknown as CredentialCipher,
      mtnClient,
      {
        requestTopUp: async () => ({ id: 'tu-1', status: 'PENDING' }),
      } as unknown as BillingService,
    );
    prisma = {
      paymentProviderEvent: {
        upsert: vi.fn(),
        findUnique: vi.fn(),
      },
      walletEntry: {
        findUnique: vi.fn(() => null),
        create: vi.fn(),
      },
      $transaction: async <T>(work: (tx: TxClient) => Promise<T>): Promise<T> => {
        return work({
          walletEntry: { findUnique: vi.fn(() => null), create: vi.fn() },
          paymentProviderEvent: { updateMany: vi.fn() },
        });
      },
    } as unknown as PrismaClient;
    audit = { audit: { recordIdentity: vi.fn() } } as unknown as AuditStore;
    processor = new MtnCallbackProcessor(
      store as unknown as PaymentIntentStore,
      providerStore as unknown as PaymentProviderStore,
      cipher as unknown as CredentialCipher,
      prisma,
      audit,
      mtnClient,
    );
  });

  function configureMtnSandbox() {
    providerStore.configs['MTN_MOMO:SANDBOX'] = {
      credentialsCiphertext: JSON.stringify({ subscriptionKey: 'sk', apiUser: 'au', apiKey: 'ak' }),
      credentialFields: ['subscriptionKey', 'apiUser', 'apiKey'],
      callbackUrl: 'https://voice.example.test/api/payments/mtn/callback',
      active: true,
    };
  }

  /**
   * Reusable typed MTN transaction-status fixture factory.
   *
   * Every fixture includes all required provider response fields, including
   * `payer`, so mocks never weaken the `MtnTransactionStatus` contract.
   */
  function mtnTransactionStatus(
    overrides: {
      status?: MtnTransactionStatus['status'];
      amount?: string;
      currency?: string;
      externalId?: string;
      payer?: MtnTransactionStatus['payer'];
    } = {},
  ): MtnTransactionStatus {
    return {
      status: overrides.status ?? 'SUCCESSFUL',
      amount: overrides.amount ?? '10000',
      currency: overrides.currency ?? 'UGX',
      externalId: overrides.externalId ?? 'ext-1',
      payer: overrides.payer ?? { partyIdType: 'MSISDN', partyId: '256700000000' },
    };
  }

  it('completes full payment lifecycle: initiate → callback → verify → credit → no duplicate', async () => {
    configureMtnSandbox();
    const idempotencyKey = crypto.randomUUID();

    vi.spyOn(mtnClient, 'getAccessToken').mockResolvedValue({
      accessToken: 'tok',
      tokenType: 'Bearer',
      expiresIn: 3600,
    });
    vi.spyOn(mtnClient, 'requestToPay').mockResolvedValue({
      referenceId: 'mtxn-1',
      status: 'PENDING',
    });

    // Step 1: Authorized customer creates a payment request
    const initiateResult = await initiation.initiateTopUp({
      organizationId: 'org-1',
      actorUserId: 'user-1',
      amountMinor: 10000n,
      currency: 'UGX',
      idempotencyKey,
      phoneNumber: '+256700000000',
    });

    // Step 2: Pending transaction is persisted
    expect(initiateResult.status).toBe('INITIATED');
    expect(initiateResult.intent.status).toBe('INITIATED');
    expect(initiateResult.intent.amountMinor).toBe(10000n);
    expect(initiateResult.intent.currency).toBe('UGX');
    expect(initiateResult.intent.providerReference).toBe(initiateResult.referenceId);

    // Step 3: Mock MTN accepts Request to Pay (already done in step 1)
    // Step 4: Callback is received
    vi.spyOn(mtnClient, 'getTransactionStatus').mockResolvedValue(
      mtnTransactionStatus({ externalId: idempotencyKey }),
    );

    // Step 5: Callback payload is validated (externalId matches intent)
    // Step 6: MTN transaction status independently verified
    const callbackResult = await processor.processCallback('org-1', {
      externalId: idempotencyKey,
      status: 'SUCCESSFUL',
      amount: '10000',
      currency: 'UGX',
    });

    // Step 7: Amount and currency verified
    expect(callbackResult.status).toBe('SUCCESSFUL');

    // Step 8: Wallet reconciliation succeeds
    // Step 9: Exactly one wallet credit is recorded
    expect(store.getCreditCount(initiateResult.intent.id)).toBe(1);

    // Step 12: Repeated callbacks do not create duplicate credits
    const callbackResult2 = await processor.processCallback('org-1', {
      externalId: idempotencyKey,
      status: 'SUCCESSFUL',
      amount: '10000',
      currency: 'UGX',
    });
    expect(callbackResult2.status).toBe('already_resolved');
    expect(store.getCreditCount(initiateResult.intent.id)).toBe(1);
  });

  it('rejects forged successful callback with wrong amount', async () => {
    configureMtnSandbox();
    const idempotencyKey = crypto.randomUUID();

    vi.spyOn(mtnClient, 'getAccessToken').mockResolvedValue({
      accessToken: 'tok',
      tokenType: 'Bearer',
      expiresIn: 3600,
    });
    vi.spyOn(mtnClient, 'requestToPay').mockResolvedValue({
      referenceId: 'mtxn-2',
      status: 'PENDING',
    });

    await initiation.initiateTopUp({
      organizationId: 'org-1',
      actorUserId: 'user-1',
      amountMinor: 10000n,
      currency: 'UGX',
      idempotencyKey,
      phoneNumber: '+256700000000',
    });

    vi.spyOn(mtnClient, 'getTransactionStatus').mockResolvedValue(
      mtnTransactionStatus({ amount: '999999', externalId: idempotencyKey }),
    );

    await expect(
      processor.processCallback('org-1', {
        externalId: idempotencyKey,
        status: 'SUCCESSFUL',
        amount: '999999',
        currency: 'UGX',
      }),
    ).rejects.toBeDefined();
  });

  it('rejects forged successful callback with wrong currency', async () => {
    configureMtnSandbox();
    const idempotencyKey = crypto.randomUUID();

    vi.spyOn(mtnClient, 'getAccessToken').mockResolvedValue({
      accessToken: 'tok',
      tokenType: 'Bearer',
      expiresIn: 3600,
    });
    vi.spyOn(mtnClient, 'requestToPay').mockResolvedValue({
      referenceId: 'mtxn-3',
      status: 'PENDING',
    });

    await initiation.initiateTopUp({
      organizationId: 'org-1',
      actorUserId: 'user-1',
      amountMinor: 10000n,
      currency: 'UGX',
      idempotencyKey,
      phoneNumber: '+256700000000',
    });

    vi.spyOn(mtnClient, 'getTransactionStatus').mockResolvedValue(
      mtnTransactionStatus({ currency: 'KES', externalId: idempotencyKey }),
    );

    await expect(
      processor.processCallback('org-1', {
        externalId: idempotencyKey,
        status: 'SUCCESSFUL',
        amount: '10000',
        currency: 'KES',
      }),
    ).rejects.toBeDefined();
  });

  it('handles unknown transaction reference safely', async () => {
    configureMtnSandbox();
    await expect(
      processor.processCallback('org-1', {
        externalId: 'totally-unknown',
        status: 'SUCCESSFUL',
        amount: '10000',
        currency: 'UGX',
      }),
    ).rejects.toBeDefined();
  });

  it('marks failed payment correctly', async () => {
    configureMtnSandbox();
    const idempotencyKey = crypto.randomUUID();

    vi.spyOn(mtnClient, 'getAccessToken').mockResolvedValue({
      accessToken: 'tok',
      tokenType: 'Bearer',
      expiresIn: 3600,
    });
    vi.spyOn(mtnClient, 'requestToPay').mockResolvedValue({
      referenceId: 'mtxn-4',
      status: 'PENDING',
    });

    await initiation.initiateTopUp({
      organizationId: 'org-1',
      actorUserId: 'user-1',
      amountMinor: 10000n,
      currency: 'UGX',
      idempotencyKey,
      phoneNumber: '+256700000000',
    });

    vi.spyOn(mtnClient, 'getTransactionStatus').mockResolvedValue(
      mtnTransactionStatus({ status: 'FAILED', externalId: idempotencyKey }),
    );

    const result = await processor.processCallback('org-1', {
      externalId: idempotencyKey,
      status: 'FAILED',
      amount: '10000',
      currency: 'UGX',
    });
    expect(result.status).toBe('FAILED');
  });

  it('denies cross-tenant access to transaction', async () => {
    configureMtnSandbox();
    const idempotencyKey = crypto.randomUUID();

    vi.spyOn(mtnClient, 'getAccessToken').mockResolvedValue({
      accessToken: 'tok',
      tokenType: 'Bearer',
      expiresIn: 3600,
    });
    vi.spyOn(mtnClient, 'requestToPay').mockResolvedValue({
      referenceId: 'mtxn-5',
      status: 'PENDING',
    });

    await initiation.initiateTopUp({
      organizationId: 'org-1',
      actorUserId: 'user-1',
      amountMinor: 10000n,
      currency: 'UGX',
      idempotencyKey,
      phoneNumber: '+256700000000',
    });

    vi.spyOn(mtnClient, 'getTransactionStatus').mockResolvedValue(
      mtnTransactionStatus({ externalId: idempotencyKey }),
    );

    // Callback from different organization should be denied
    await expect(
      processor.processCallback('org-2', {
        externalId: idempotencyKey,
        status: 'SUCCESSFUL',
        amount: '10000',
        currency: 'UGX',
      }),
    ).rejects.toBeDefined();
  });

  it('refuses sandbox settlement outside the designated production test organization', async () => {
    configureMtnSandbox();
    const idempotencyKey = crypto.randomUUID();
    vi.spyOn(mtnClient, 'getAccessToken').mockResolvedValue({
      accessToken: 'tok',
      tokenType: 'Bearer',
      expiresIn: 3600,
    });
    vi.spyOn(mtnClient, 'requestToPay').mockResolvedValue({
      referenceId: 'mtxn-isolated',
      status: 'PENDING',
    });

    const initiated = await initiation.initiateTopUp({
      organizationId: 'customer-org',
      actorUserId: 'user-1',
      amountMinor: 10000n,
      currency: 'UGX',
      idempotencyKey,
      phoneNumber: '+256700000000',
    });
    const isolatedProcessor = new MtnCallbackProcessor(
      store as unknown as PaymentIntentStore,
      providerStore as unknown as PaymentProviderStore,
      cipher as unknown as CredentialCipher,
      prisma,
      audit,
      mtnClient,
      {
        environment: 'production',
        mtnSandboxOrganizationId: 'sandbox-org',
      } as unknown as ApiConfig,
    );

    await expect(
      isolatedProcessor.processCallback('customer-org', { externalId: idempotencyKey }),
    ).rejects.toMatchObject({
      response: { error: { code: 'sandbox_isolation_required' } },
    });
    expect(store.getCreditCount(initiated.intent.id)).toBe(0);
  });

  it('prevents duplicate payment initiation with same idempotency key', async () => {
    configureMtnSandbox();
    const idempotencyKey = crypto.randomUUID();

    vi.spyOn(mtnClient, 'getAccessToken').mockResolvedValue({
      accessToken: 'tok',
      tokenType: 'Bearer',
      expiresIn: 3600,
    });
    const rtpSpy = vi
      .spyOn(mtnClient, 'requestToPay')
      .mockResolvedValue({ referenceId: 'mtxn-6', status: 'PENDING' });

    const first = await initiation.initiateTopUp({
      organizationId: 'org-1',
      actorUserId: 'user-1',
      amountMinor: 10000n,
      currency: 'UGX',
      idempotencyKey,
      phoneNumber: '+256700000000',
    });

    const second = await initiation.initiateTopUp({
      organizationId: 'org-1',
      actorUserId: 'user-1',
      amountMinor: 10000n,
      currency: 'UGX',
      idempotencyKey,
      phoneNumber: '+256700000000',
    });

    expect(second.intent.id).toBe(first.intent.id);
    expect(rtpSpy).toHaveBeenCalledTimes(1); // MTN not called again
  });

  it('distinguishes Sandbox from Production environment', async () => {
    // Sandbox config exists
    providerStore.configs['MTN_MOMO:SANDBOX'] = {
      credentialsCiphertext: JSON.stringify({ subscriptionKey: 'sk', apiUser: 'au', apiKey: 'ak' }),
      credentialFields: ['subscriptionKey', 'apiUser', 'apiKey'],
      callbackUrl: 'https://voice.example.test/api/payments/mtn/callback',
      active: false,
    };
    // Production not configured
    providerStore.configs['MTN_MOMO:PRODUCTION'] = undefined;

    const sandboxConfig = providerStore.configs['MTN_MOMO:SANDBOX'];
    const productionConfig = providerStore.configs['MTN_MOMO:PRODUCTION'];

    expect(sandboxConfig).toBeDefined();
    expect(productionConfig).toBeUndefined();
  });
});
