import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { FakeBillingStore } from '../../test/fakes/billing.fakes.js';
import type { ApiConfig } from '../config/api.config.js';
import { BillingService } from './billing.service.js';

function fakePaymentProviders(overrides: Record<string, unknown> = {}) {
  return {
    getCollectionReadiness: async () => ({
      provider: 'MTN_MOMO',
      environment: 'PRODUCTION',
      environmentLabel: 'Production',
      status: 'NOT_CONFIGURED',
      configured: false,
      active: false,
      credentialsPresent: false,
      credentialsConfigured: false,
      credentialFields: [],
      credentialsVerified: false,
      callbackUrlConfigured: false,
      callbackRouteAvailable: true,
      transactionVerificationOperational: false,
      walletReconciliationOperational: true,
      sandboxReady: false,
      productionReady: false,

      configuredAt: null,
      activatedAt: null,
      deactivatedAt: null,
      updatedAt: null,
      updatedBy: null,
      activationBlockedReason: 'credentials_required',
      callbackUrl: null,
      ...overrides,
    }),
  } as unknown as import('../payments/payment-providers.service.js').PaymentProvidersService;
}

describe('billing money and requests', () => {
  it('sums signed integer ledger entries without losing precision', async () => {
    const store = new FakeBillingStore();
    store.entries.set('a', [
      {
        id: randomUUID(),
        amountMinor: 9007199254740993n,
        currency: 'UGX',
        description: 'Confirmed',
        createdAt: new Date(),
      },
      {
        id: randomUUID(),
        amountMinor: -2n,
        currency: 'UGX',
        description: 'Correction',
        createdAt: new Date(),
      },
    ]);
    const service = new BillingService(store, fakePaymentProviders());
    expect(await service.wallet('a')).toEqual({
      currency: 'UGX',
      amountMinor: '9007199254740991',
      reservedMinor: '0',
      availableMinor: '9007199254740991',
    });
    expect(await service.wallet('b')).toEqual({
      currency: 'UGX',
      amountMinor: '0',
      reservedMinor: '0',
      availableMinor: '0',
    });
    expect(JSON.stringify(await service.transactions('a'))).toContain('9007199254740993');
  });
  it('deduplicates concurrent requests without adding wallet credit', async () => {
    const store = new FakeBillingStore();
    const service = new BillingService(store, fakePaymentProviders());
    const body = { amountMinor: '10000', currency: 'UGX', idempotencyKey: randomUUID() };
    const [first, replay] = await Promise.all([
      service.requestTopUp('a', 'u', body),
      service.requestTopUp('a', 'u', body),
    ]);
    expect(first).toEqual(replay);
    expect(first.status).toBe('PENDING');
    expect(store.requests).toHaveLength(1);
    expect(await service.wallet('a')).toEqual({
      amountMinor: '0',
      currency: 'UGX',
      reservedMinor: '0',
      availableMinor: '0',
    });
    await expect(
      service.requestTopUp('a', 'u', { ...body, amountMinor: '20000' }),
    ).rejects.toMatchObject({ status: 409 });
    expect((await service.requestTopUp('b', 'u', body)).id).not.toBe(first.id);
  });
  it.each(['0', '-1', '1.2', '1e3', '01', '9223372036854775808', 123, null, ''])(
    'rejects unsafe amount %s',
    async (amountMinor) => {
      const store = new FakeBillingStore();
      await expect(
        new BillingService(store, fakePaymentProviders()).requestTopUp('a', 'u', {
          amountMinor,
          currency: 'UGX',
          idempotencyKey: randomUUID(),
        }),
      ).rejects.toMatchObject({ status: 400 });
      expect(store.requests).toHaveLength(0);
    },
  );
  it('rejects unsupported currency and missing request identifiers', async () => {
    const service = new BillingService(new FakeBillingStore(), fakePaymentProviders());
    await expect(
      service.requestTopUp('a', 'u', {
        amountMinor: '1',
        currency: 'USD',
        idempotencyKey: randomUUID(),
      }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      service.requestTopUp('a', 'u', { amountMinor: '1', currency: 'UGX' }),
    ).rejects.toMatchObject({ status: 400 });
  });
  it('validates and scopes billing details, ignoring client tenant claims', async () => {
    const store = new FakeBillingStore();
    const service = new BillingService(store, fakePaymentProviders());
    await service.saveProfile(
      'a',
      {
        name: ' Company ',
        email: 'billing@example.com',
        address: ' Kampala ',
        organizationId: 'b',
      },
      'actor',
    );
    expect(store.profiles.get('a')?.name).toBe('Company');
    expect(store.profiles.has('b')).toBe(false);
    await expect(
      service.saveProfile('a', { name: 'Name', email: 'invalid', address: 'Address' }, 'actor'),
    ).rejects.toMatchObject({ status: 400 });
    expect((await service.billing('a')).collectionAvailable).toBe(false);
  });
  it('uses sandbox readiness only for the deployment-bound organization', async () => {
    const getCollectionReadiness = vi.fn(async (environment: 'SANDBOX' | 'PRODUCTION') => ({
      status: 'ACTIVE',
      environment,
      active: true,
      configured: true,
      credentialsVerified: true,
      callbackUrlConfigured: true,
      callbackRouteAvailable: true,
      transactionVerificationOperational: true,
      sandboxReady: environment === 'SANDBOX',
      productionReady: false,
    }));
    const service = new BillingService(
      new FakeBillingStore(),
      {
        getCollectionReadiness,
      } as unknown as import('../payments/payment-providers.service.js').PaymentProvidersService,
      {
        environment: 'production',
        mtnSandboxOrganizationId: 'a0000000-0000-4000-8000-000000000001',
      } as ApiConfig,
    );

    expect(
      (await service.billing('a0000000-0000-4000-8000-000000000001')).collectionAvailable,
    ).toBe(true);
    expect((await service.billing('ordinary-organization')).collectionAvailable).toBe(false);
    expect(getCollectionReadiness).toHaveBeenNthCalledWith(1, 'SANDBOX');
    expect(getCollectionReadiness).toHaveBeenNthCalledWith(2, 'PRODUCTION');
  });
  it('paginates transaction history and validates cursor identifiers', async () => {
    const store = new FakeBillingStore();
    store.entries.set(
      'a',
      Array.from({ length: 51 }, () => ({
        id: randomUUID(),
        amountMinor: 1n,
        currency: 'UGX',
        description: 'Entry',
        createdAt: new Date(),
      })),
    );
    const service = new BillingService(store, fakePaymentProviders());
    const result = await service.transactions('a');
    expect(result.entries).toHaveLength(50);
    expect(result.nextCursor).toBe(result.entries[49]?.id);
    await expect(service.transactions('a', 'invalid')).rejects.toMatchObject({ status: 400 });
  });
  it('serializes exact settled voice usage and validates its cursor', async () => {
    const store = new FakeBillingStore();
    store.usage.set('a', [
      {
        id: randomUUID(),
        attemptId: randomUUID(),
        sessionId: 'ATVId_usage',
        billedSeconds: 12,
        ratePerSecondMinor: 5n,
        fixedChargeMinor: 50n,
        customerChargeMinor: 110n,
        currency: 'UGX',
        pricingVersion: 'tariff-v1',
        state: 'COMPLETED',
        occurredAt: new Date('2026-12-17T10:00:00.000Z'),
        createdAt: new Date('2026-12-17T10:00:00.000Z'),
        reversed: false,
      },
    ]);
    const result = await new BillingService(store, fakePaymentProviders()).voiceUsage('a');
    expect(result.events[0]).toMatchObject({
      billedSeconds: 12,
      ratePerSecondMinor: '5',
      fixedChargeMinor: '50',
      customerChargeMinor: '110',
      pricingVersion: 'tariff-v1',
      reversed: false,
    });
    await expect(new BillingService(store, fakePaymentProviders()).voiceUsage('a', 'invalid'))
      .rejects.toMatchObject({ status: 400 });
  });
});
