import { randomUUID } from 'node:crypto';
import { createDatabaseClient, type PrismaClient } from '@truevine/database';
import { loadEnvFiles, requireEnv } from '@truevine/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertConnectedToDisposableDatabase, assertDisposableDatabase } from './disposable-database.js';
import { PrismaPaymentIntentStore } from '../src/payments/prisma-payment-intents.store.js';

describe('Payment intents PostgreSQL foundation', () => {
  let database: PrismaClient;
  const ORG_A = randomUUID();
  const ORG_B = randomUUID();
  const ACTOR = randomUUID();
  const RUN = randomUUID().replace(/-/g, '').slice(0, 8);

  beforeAll(async () => {
    loadEnvFiles();
    const url = requireEnv('DATABASE_URL');
    const expected = assertDisposableDatabase(url, process.env['NODE_ENV']);
    if (process.env['CI'] !== 'true' && process.env['BILLING_ADMIN_E2E_DISPOSABLE'] !== '1') {
      throw new Error('Payment intents E2E requires BILLING_ADMIN_E2E_DISPOSABLE=1 outside CI.');
    }
    database = createDatabaseClient(url);
    await assertConnectedToDisposableDatabase(
      async () => (await database.$queryRawUnsafe<{ current_database: string }[]>('select current_database()'))[0]?.current_database,
      expected,
    );
    await database.$transaction(async (tx) => {
      await tx.user.create({ data: { id: ACTOR, email: `pi-${RUN}@example.invalid`, passwordHash: 'not-a-real-password-hash', status: 'ACTIVE' } });
      await tx.organization.createMany({ data: [{ id: ORG_A, slug: `pi-a-${RUN}`, name: 'PI test A' }, { id: ORG_B, slug: `pi-b-${RUN}`, name: 'PI test B' }] });
      await tx.membership.createMany({ data: [{ organizationId: ORG_A, userId: ACTOR, role: 'OWNER' }, { organizationId: ORG_B, userId: ACTOR, role: 'OWNER' }] });
    });
  });

  afterAll(async () => {
    await database?.$disconnect();
  });

  it('creates a pending intent', async () => {
    const intent = await database.paymentIntent.create({
      data: { organizationId: ORG_A, purpose: 'WALLET_TOP_UP', amountMinor: 5000n, currency: 'UGX', status: 'PENDING', idempotencyKey: randomUUID() },
    });
    expect(intent.status).toBe('PENDING');
  });

  it('enforces idempotency uniqueness', async () => {
    const key = randomUUID();
    await database.paymentIntent.create({ data: { organizationId: ORG_A, purpose: 'WALLET_TOP_UP', amountMinor: 5000n, currency: 'UGX', status: 'PENDING', idempotencyKey: key } });
    await expect(database.paymentIntent.create({ data: { organizationId: ORG_A, purpose: 'WALLET_TOP_UP', amountMinor: 5000n, currency: 'UGX', status: 'PENDING', idempotencyKey: key } })).rejects.toBeDefined();
  });

  it('enforces composite FK for wallet credit', async () => {
    const intent = await database.paymentIntent.create({ data: { organizationId: ORG_A, purpose: 'WALLET_TOP_UP', amountMinor: 5000n, currency: 'UGX', status: 'PENDING', idempotencyKey: randomUUID() } });
    await database.walletEntry.create({ data: { organizationId: ORG_A, amountMinor: 5000n, currency: 'UGX', reference: `pi-${randomUUID()}`, description: 'credit', paymentIntentId: intent.id } });
    await expect(database.walletEntry.create({ data: { organizationId: ORG_A, amountMinor: 5000n, currency: 'UGX', reference: `pi2-${randomUUID()}`, description: 'dup', paymentIntentId: intent.id } })).rejects.toBeDefined();
    await expect(database.walletEntry.create({ data: { organizationId: ORG_B, amountMinor: 5000n, currency: 'UGX', reference: `pi3-${randomUUID()}`, description: 'mismatch', paymentIntentId: intent.id } })).rejects.toBeDefined();
  });

  it('prevents payment attempt org mismatch', async () => {
    const intent = await database.paymentIntent.create({ data: { organizationId: ORG_A, purpose: 'WALLET_TOP_UP', amountMinor: 5000n, currency: 'UGX', status: 'PENDING', idempotencyKey: randomUUID() } });
    await expect(database.paymentAttempt.create({ data: { paymentIntentId: intent.id, organizationId: ORG_B, attemptNo: 1, provider: 'MTN_MOMO', environment: 'SANDBOX', status: 'INITIATING', requestFingerprint: 'fp' } })).rejects.toBeDefined();
  });

  it('concurrent identical idempotency requests create one intent', async () => {
    const key = randomUUID();
    const results = await Promise.allSettled([
      database.paymentIntent.create({ data: { organizationId: ORG_A, purpose: 'WALLET_TOP_UP', amountMinor: 5000n, currency: 'UGX', status: 'PENDING', idempotencyKey: key } }),
      database.paymentIntent.create({ data: { organizationId: ORG_A, purpose: 'WALLET_TOP_UP', amountMinor: 5000n, currency: 'UGX', status: 'PENDING', idempotencyKey: key } }),
    ]);
    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled.length + rejected.length).toBe(2);
    const rows = await database.paymentIntent.findMany({ where: { organizationId: ORG_A, idempotencyKey: key } });
    expect(rows).toHaveLength(1);
  });

  it('settles verified provider evidence and wallet credit exactly once under replay', async () => {
    const idempotencyKey = randomUUID();
    const providerReference = randomUUID();
    const providerEventId = `mtn:test:${randomUUID()}`;
    const intent = await database.paymentIntent.create({
      data: {
        organizationId: ORG_A,
        purpose: 'WALLET_TOP_UP',
        amountMinor: 7000n,
        currency: 'UGX',
        status: 'INITIATED',
        idempotencyKey,
        provider: 'MTN_MOMO',
        environment: 'SANDBOX',
        providerReference,
      },
    });
    await database.paymentAttempt.create({
      data: {
        paymentIntentId: intent.id,
        organizationId: ORG_A,
        attemptNo: 1,
        provider: 'MTN_MOMO',
        environment: 'SANDBOX',
        providerReference,
        status: 'INITIATED',
        requestFingerprint: 'e2e-fingerprint',
      },
    });

    const store = new PrismaPaymentIntentStore(database);
    const settlement = {
      organizationId: ORG_A,
      paymentIntentId: intent.id,
      provider: 'MTN_MOMO',
      environment: 'SANDBOX',
      providerEventId,
      providerReference,
      amountMinor: 7000n,
      currency: 'UGX',
      payloadRedacted: { status: 'SUCCESSFUL', amount: '7000', currency: 'UGX' },
      requestFingerprint: 'e2e-fingerprint',
      attemptNo: 1,
    } as const;

    const results = await Promise.all([
      store.settleVerified(settlement),
      store.settleVerified(settlement),
    ]);
    expect(results.map((result) => result.outcome).sort()).toEqual([
      'ALREADY_RECONCILED',
      'CREDITED',
    ]);
    expect(
      await database.walletEntry.count({
        where: { organizationId: ORG_A, paymentIntentId: intent.id },
      }),
    ).toBe(1);
    expect(
      await database.paymentProviderEvent.count({
        where: {
          provider: 'MTN_MOMO',
          environment: 'SANDBOX',
          providerEventId,
          paymentIntentId: intent.id,
          verified: true,
        },
      }),
    ).toBe(1);
    expect(
      await database.paymentIntent.findUnique({ where: { id: intent.id } }),
    ).toMatchObject({ status: 'SUCCEEDED' });
  });

  it('does not credit failed, pending, or reconciliation-required observations', async () => {
    const store = new PrismaPaymentIntentStore(database);
    const cases = [
      { providerStatus: 'FAILED', intentStatus: 'FAILED' as const },
      { providerStatus: 'PENDING', intentStatus: 'VERIFYING' as const },
      { providerStatus: 'RECONCILIATION_REQUIRED', intentStatus: 'RECONCILIATION_REQUIRED' as const },
    ];

    for (const [index, testCase] of cases.entries()) {
      const intent = await database.paymentIntent.create({
        data: {
          organizationId: ORG_A,
          purpose: 'WALLET_TOP_UP',
          amountMinor: 5000n,
          currency: 'UGX',
          status: 'INITIATED',
          idempotencyKey: randomUUID(),
          provider: 'MTN_MOMO',
          environment: 'SANDBOX',
          providerReference: randomUUID(),
        },
      });
      await store.recordProviderObservation({
        organizationId: ORG_A,
        paymentIntentId: intent.id,
        provider: 'MTN_MOMO',
        environment: 'SANDBOX',
        providerEventId: `mtn:no-credit:${RUN}:${index}`,
        status: testCase.providerStatus,
        nextIntentStatus: testCase.intentStatus,
        payloadRedacted: {
          status: testCase.providerStatus,
          amount: '5000',
          currency: 'UGX',
        },
        requestFingerprint: `no-credit-${index}`,
      });

      expect(
        await database.walletEntry.count({
          where: { organizationId: ORG_A, paymentIntentId: intent.id },
        }),
      ).toBe(0);
      expect(
        await database.paymentIntent.findUnique({ where: { id: intent.id } }),
      ).toMatchObject({ status: testCase.intentStatus });
    }

    const unverifiedIntent = await database.paymentIntent.create({
      data: {
        organizationId: ORG_A,
        purpose: 'WALLET_TOP_UP',
        amountMinor: 5000n,
        currency: 'UGX',
        status: 'INITIATED',
        idempotencyKey: randomUUID(),
        provider: 'MTN_MOMO',
        environment: 'SANDBOX',
        providerReference: randomUUID(),
      },
    });
    await database.paymentProviderEvent.create({
      data: {
        provider: 'MTN_MOMO',
        environment: 'SANDBOX',
        providerEventId: `mtn:unverified:${RUN}`,
        status: 'SUCCESSFUL',
        verified: false,
        organizationId: ORG_A,
        paymentIntentId: unverifiedIntent.id,
        payloadRedacted: { status: 'SUCCESSFUL' },
      },
    });
    expect(
      await database.walletEntry.count({
        where: { organizationId: ORG_A, paymentIntentId: unverifiedIntent.id },
      }),
    ).toBe(0);
  });

  it('rejects amount and currency mismatches without crediting, then recovers on valid evidence', async () => {
    const providerReference = randomUUID();
    const intent = await database.paymentIntent.create({
      data: {
        organizationId: ORG_A,
        purpose: 'WALLET_TOP_UP',
        amountMinor: 9000n,
        currency: 'UGX',
        status: 'INITIATED',
        idempotencyKey: randomUUID(),
        provider: 'MTN_MOMO',
        environment: 'SANDBOX',
        providerReference,
      },
    });
    const store = new PrismaPaymentIntentStore(database);
    const invalidEvidence = {
      organizationId: ORG_A,
      paymentIntentId: intent.id,
      provider: 'MTN_MOMO',
      environment: 'SANDBOX',
      providerEventId: `mtn:mismatch:${RUN}`,
      providerReference,
      amountMinor: 9001n,
      currency: 'USD',
      payloadRedacted: { status: 'SUCCESSFUL', amount: '9001', currency: 'USD' },
      requestFingerprint: 'mismatch',
    } as const;

    await expect(store.settleVerified(invalidEvidence)).rejects.toBeDefined();
    expect(
      await database.walletEntry.count({
        where: { organizationId: ORG_A, paymentIntentId: intent.id },
      }),
    ).toBe(0);
    expect(
      await database.paymentIntent.findUnique({ where: { id: intent.id } }),
    ).toMatchObject({ status: 'INITIATED' });

    const result = await store.settleVerified({
      ...invalidEvidence,
      providerEventId: `mtn:mismatch-recovery:${RUN}`,
      amountMinor: 9000n,
      currency: 'UGX',
      payloadRedacted: { status: 'SUCCESSFUL', amount: '9000', currency: 'UGX' },
      requestFingerprint: 'valid-after-mismatch',
    });
    expect(result.outcome).toBe('CREDITED');
    expect(
      await database.walletEntry.count({
        where: { organizationId: ORG_A, paymentIntentId: intent.id },
      }),
    ).toBe(1);
  });

  it('rolls back a conflicting settlement and remains recoverable', async () => {
    const conflictingIntent = await database.paymentIntent.create({
      data: {
        organizationId: ORG_A,
        purpose: 'WALLET_TOP_UP',
        amountMinor: 6000n,
        currency: 'UGX',
        status: 'INITIATED',
        idempotencyKey: randomUUID(),
        provider: 'MTN_MOMO',
        environment: 'SANDBOX',
        providerReference: randomUUID(),
      },
    });
    const target = await database.paymentIntent.create({
      data: {
        organizationId: ORG_A,
        purpose: 'WALLET_TOP_UP',
        amountMinor: 6000n,
        currency: 'UGX',
        status: 'INITIATED',
        idempotencyKey: randomUUID(),
        provider: 'MTN_MOMO',
        environment: 'SANDBOX',
        providerReference: randomUUID(),
      },
    });
    const conflictingEventId = `mtn:conflict:${RUN}`;
    await database.paymentProviderEvent.create({
      data: {
        provider: 'MTN_MOMO',
        environment: 'SANDBOX',
        providerEventId: conflictingEventId,
        status: 'SUCCESSFUL',
        verified: true,
        organizationId: ORG_A,
        paymentIntentId: conflictingIntent.id,
        payloadRedacted: { status: 'SUCCESSFUL' },
      },
    });

    const store = new PrismaPaymentIntentStore(database);
    await expect(
      store.settleVerified({
        organizationId: ORG_A,
        paymentIntentId: target.id,
        provider: 'MTN_MOMO',
        environment: 'SANDBOX',
        providerEventId: conflictingEventId,
        providerReference: target.providerReference!,
        amountMinor: 6000n,
        currency: 'UGX',
        payloadRedacted: { status: 'SUCCESSFUL', amount: '6000', currency: 'UGX' },
        requestFingerprint: 'conflicting-settlement',
      }),
    ).rejects.toBeDefined();

    expect(
      await database.paymentIntent.findUnique({ where: { id: target.id } }),
    ).toMatchObject({ status: 'INITIATED' });
    expect(
      await database.walletEntry.count({
        where: { organizationId: ORG_A, paymentIntentId: target.id },
      }),
    ).toBe(0);

    const recovered = await store.settleVerified({
      organizationId: ORG_A,
      paymentIntentId: target.id,
      provider: 'MTN_MOMO',
      environment: 'SANDBOX',
      providerEventId: `mtn:conflict-recovery:${RUN}`,
      providerReference: target.providerReference!,
      amountMinor: 6000n,
      currency: 'UGX',
      payloadRedacted: { status: 'SUCCESSFUL', amount: '6000', currency: 'UGX' },
      requestFingerprint: 'recovered-settlement',
    });
    expect(recovered.outcome).toBe('CREDITED');
  });

  it('preserves tenant ownership, historical ledger rows, and balance projection', async () => {
    const historical = await database.walletEntry.create({
      data: {
        organizationId: ORG_A,
        amountMinor: 1200n,
        currency: 'UGX',
        reference: `historical:${RUN}`,
        description: 'Historical fixture credit',
      },
    });
    const before = await database.walletEntry.aggregate({
      where: { organizationId: ORG_A },
      _sum: { amountMinor: true },
    });
    const intent = await database.paymentIntent.create({
      data: {
        organizationId: ORG_A,
        purpose: 'WALLET_TOP_UP',
        amountMinor: 8000n,
        currency: 'UGX',
        status: 'INITIATED',
        idempotencyKey: randomUUID(),
        provider: 'MTN_MOMO',
        environment: 'SANDBOX',
        providerReference: randomUUID(),
      },
    });
    const store = new PrismaPaymentIntentStore(database);

    await expect(
      store.settleVerified({
        organizationId: ORG_B,
        paymentIntentId: intent.id,
        provider: 'MTN_MOMO',
        environment: 'SANDBOX',
        providerEventId: `mtn:wrong-tenant:${RUN}`,
        providerReference: intent.providerReference!,
        amountMinor: 8000n,
        currency: 'UGX',
        payloadRedacted: { status: 'SUCCESSFUL', amount: '8000', currency: 'UGX' },
        requestFingerprint: 'wrong-tenant',
      }),
    ).rejects.toBeDefined();
    expect(
      await database.walletEntry.count({
        where: { organizationId: ORG_B, paymentIntentId: intent.id },
      }),
    ).toBe(0);

    await store.settleVerified({
      organizationId: ORG_A,
      paymentIntentId: intent.id,
      provider: 'MTN_MOMO',
      environment: 'SANDBOX',
      providerEventId: `mtn:balance:${RUN}`,
      providerReference: intent.providerReference!,
      amountMinor: 8000n,
      currency: 'UGX',
      payloadRedacted: { status: 'SUCCESSFUL', amount: '8000', currency: 'UGX' },
      requestFingerprint: 'balance-projection',
    });

    const after = await database.walletEntry.aggregate({
      where: { organizationId: ORG_A },
      _sum: { amountMinor: true },
    });
    expect(after._sum.amountMinor).toBe((before._sum.amountMinor ?? 0n) + 8000n);
    expect(
      await database.walletEntry.findUnique({
        where: { organizationId_id: { organizationId: ORG_A, id: historical.id } },
      }),
    ).toMatchObject({
      amountMinor: 1200n,
      currency: 'UGX',
      reference: `historical:${RUN}`,
      description: 'Historical fixture credit',
    });
  });
});
