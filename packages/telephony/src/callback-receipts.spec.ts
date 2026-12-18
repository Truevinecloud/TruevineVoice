import type { CallDatabase } from './call-event-persistence.js';
import { CallPersistenceError } from './call-contract.js';
import { CallbackReceipts } from './callback-receipts.js';
import { describe, expect, it, vi } from 'vitest';

const EVENT_KEY = 'a'.repeat(64);

function database() {
  return {
    $queryRaw: vi.fn(async () => []),
    $executeRaw: vi.fn(async () => 1),
    $transaction: vi.fn(async (body: (tx: unknown) => Promise<unknown>) => body({})),
  } as unknown as CallDatabase;
}

describe('CallbackReceipts timestamp validation', () => {
  it.each([
    ['receivedAt', { receivedAt: new Date('invalid') }],
    ['occurredAt', { occurredAt: new Date('invalid') }],
    ['receivedAt missing', { receivedAt: undefined }],
    ['occurredAt missing', { occurredAt: undefined }],
  ])('rejects %s before writing a receipt', async (_label, overrides) => {
    const db = database();
    const receipts = new CallbackReceipts(db);
    const validAt = new Date('2026-12-18T10:00:00.000Z');

    await expect(
      receipts.receive({
        source: 'fake',
        sessionId: 'session-1',
        eventKey: EVENT_KEY,
        state: 'COMPLETED',
        receivedAt: validAt,
        occurredAt: validAt,
        ...overrides,
      } as never),
    ).rejects.toBeInstanceOf(CallPersistenceError);
    expect(db.$executeRaw).not.toHaveBeenCalled();
  });
});
