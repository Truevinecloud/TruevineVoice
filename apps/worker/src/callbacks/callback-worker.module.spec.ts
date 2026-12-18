import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ObservabilityService } from '../health/observability.service.js';
import { UsageSettlement } from '../usage-settlement/usage-settlement.js';
import {
  createCallbackJobRunner,
  createCallbackReceiptSource,
  loadCallbackDatabaseClient,
  loadCallbackSettlement,
} from './callback-worker.module.js';

const mocks = vi.hoisted(() => ({
  createDatabaseClient: vi.fn(() => ({})),
  createBullConnection: vi.fn(() => ({ connection: {} })),
  startCallbackJobs: vi.fn(
    (
      _connection: unknown,
      _processReceipt: (receiptId: string) => Promise<void>,
      _onFailure: () => void,
    ) => ({
      enqueue: vi.fn(async () => undefined),
      close: vi.fn(async () => undefined),
    }),
  ),
}));

vi.mock('@truevine/database', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@truevine/database')>();
  return { ...actual, createDatabaseClient: mocks.createDatabaseClient };
});

vi.mock('@truevine/queue', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@truevine/queue')>();
  return {
    ...actual,
    createBullConnection: mocks.createBullConnection,
    startCallbackJobs: mocks.startCallbackJobs,
  };
});

function observability() {
  return {
    recordProviderFailure: vi.fn(),
    recordPaymentFailure: vi.fn(),
  } as unknown as ObservabilityService;
}

const receipts = {
  due: vi.fn(async () => [] as string[]),
  process: vi.fn(async () => undefined),
};

describe('callback worker composition gates', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('opens no callback database when the URL is absent', () => {
    expect(loadCallbackDatabaseClient({})).toBeUndefined();
    expect(mocks.createDatabaseClient).not.toHaveBeenCalled();
  });

  it('opens only the separately configured callback database', () => {
    expect(loadCallbackDatabaseClient({ VOICE_CALLBACK_DATABASE_URL: '' })).toBeUndefined();
    expect(mocks.createDatabaseClient).not.toHaveBeenCalled();
    expect(
      loadCallbackDatabaseClient({ VOICE_CALLBACK_DATABASE_URL: 'postgresql://local/cb' }),
    ).toBeDefined();
    expect(mocks.createDatabaseClient).toHaveBeenCalledTimes(1);
  });

  it('creates settlement only when charging is explicitly authorized', () => {
    expect(loadCallbackSettlement({})).toBeUndefined();
    expect(loadCallbackSettlement({ VOICE_USAGE_BILLING_AUTHORIZED: 'false' })).toBeUndefined();
    expect(loadCallbackSettlement({ VOICE_USAGE_BILLING_AUTHORIZED: 'true' })).toBeInstanceOf(
      UsageSettlement,
    );
  });

  it('creates neither a receipt source nor a queue while ingress is disabled', () => {
    const obs = observability();

    expect(createCallbackReceiptSource(undefined, undefined, obs)).toBeUndefined();
    expect(createCallbackJobRunner({} as never, undefined, undefined, obs)).toBeUndefined();
    expect(mocks.startCallbackJobs).not.toHaveBeenCalled();
    expect(obs.recordProviderFailure).not.toHaveBeenCalled();
    expect(obs.recordPaymentFailure).not.toHaveBeenCalled();
  });

  it('reports queue failures as payment failures only when charging is authorized', () => {
    const obs = observability();
    const runner = createCallbackJobRunner({} as never, receipts, new UsageSettlement(), obs);

    expect(runner).toBeDefined();
    expect(mocks.startCallbackJobs).toHaveBeenCalledTimes(1);
    const reportFailure = mocks.startCallbackJobs.mock.calls[0]?.[2];
    reportFailure?.();
    expect(obs.recordPaymentFailure).toHaveBeenCalledTimes(1);
    expect(obs.recordProviderFailure).not.toHaveBeenCalled();
  });

  it('reports queue failures as provider failures when charging is disabled', () => {
    const obs = observability();

    createCallbackJobRunner({} as never, receipts, undefined, obs);

    const reportFailure = mocks.startCallbackJobs.mock.calls[0]?.[2];
    reportFailure?.();
    expect(obs.recordProviderFailure).toHaveBeenCalledTimes(1);
    expect(obs.recordPaymentFailure).not.toHaveBeenCalled();
  });

  it('delegates durable reconciliation through the observed settlement wrapper', async () => {
    const obs = observability();
    const row = {
      organization_id: '00000000-0000-4000-8000-000000000001',
      attempt_id: '00000000-0000-4000-8000-000000000002',
      source: 'fake',
      session_id: 'session-1',
      receipt_event_key: 'a'.repeat(64),
      requested_state: 'COMPLETED',
      provider_duration_seconds: 2,
      occurred_at: new Date('2026-11-23T10:00:00.000Z'),
    };
    const stub = {
      settle: vi.fn(async () => 'SETTLED' as const),
      dueReconciliations: vi.fn(async () => [row]),
      reconcile: vi.fn(async (_tx: unknown, _input: unknown) => 'SETTLED' as const),
      seedReconciliationsFromReceipts: vi.fn(async () => 0),
    };
    const tx = {};
    const db = {
      $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(tx)),
    };

    const receipts = createCallbackReceiptSource(db as never, stub as never, obs);

    await expect(receipts?.processReconciliations?.()).resolves.toBe(1);
    expect(stub.seedReconciliationsFromReceipts).toHaveBeenCalledTimes(1);
    expect(stub.dueReconciliations).toHaveBeenCalledTimes(1);
    expect(stub.reconcile).toHaveBeenCalledTimes(1);
    expect(stub.reconcile.mock.calls[0]?.[1]).toEqual(row);
  });

  it('rejects receipt processing failures instead of silently acknowledging work', async () => {
    const obs = observability();
    receipts.process.mockRejectedValueOnce(new Error('settlement failed'));

    createCallbackJobRunner({} as never, receipts, undefined, obs);

    const processReceipt = mocks.startCallbackJobs.mock.calls[0]?.[1];
    await expect(processReceipt?.('receipt-1')).rejects.toThrow(
      'voice_callback_processing_unavailable',
    );
    expect(obs.recordProviderFailure).toHaveBeenCalledTimes(1);
  });
});
