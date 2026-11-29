import { describe, expect, it, vi } from 'vitest';

import type { ProcessImportBatchInput } from './contact.store.js';
import { PrismaContactStore } from './prisma-contact.store.js';

const input: ProcessImportBatchInput = {
  organizationId: 'org-a',
  actorUserId: 'user-a',
  importId: 'import-a',
  batchNumber: 0,
  payloadHash: 'a'.repeat(64),
  rows: [],
  resolvedMapping: {},
};

const conflict = Object.assign(new Error('write conflict'), { code: 'P2034' });

function storeWith(transaction: ReturnType<typeof vi.fn>) {
  return new PrismaContactStore({ $transaction: transaction } as never);
}

describe('PrismaContactStore import batch retry', () => {
  it('retries a serializable write conflict and returns the committed report', async () => {
    const result = { rows: [], summary: { importId: 'import-a' } };
    const transaction = vi.fn().mockRejectedValueOnce(conflict).mockResolvedValueOnce(result);

    await expect(storeWith(transaction).processImportBatch(input)).resolves.toEqual(result);
    expect(transaction).toHaveBeenCalledTimes(2);
    expect(transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: 'Serializable',
    });
  });

  it('does not retry a non-serialization failure', async () => {
    const failure = Object.assign(new Error('unique constraint'), { code: 'P2002' });
    const transaction = vi.fn().mockRejectedValue(failure);

    await expect(storeWith(transaction).processImportBatch(input)).rejects.toBe(failure);
    expect(transaction).toHaveBeenCalledTimes(1);
  });

  it('stops after three serializable write conflicts', async () => {
    const transaction = vi.fn().mockRejectedValue(conflict);

    await expect(storeWith(transaction).processImportBatch(input)).rejects.toBe(conflict);
    expect(transaction).toHaveBeenCalledTimes(3);
  });
});
