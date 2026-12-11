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

describe('PrismaContactStore listContacts filtering', () => {
  function listStore() {
    const findMany = vi.fn().mockResolvedValue([]);
    const store = new PrismaContactStore({
      contact: { findMany },
    } as never);
    return { findMany, store };
  }

  it('scopes every list query to the organization and applies status and consent filters', async () => {
    const { findMany, store } = listStore();

    await store.listContacts({
      organizationId: 'org-a',
      status: 'suppressed',
      consent: 'not_recorded',
      limit: 50,
    });

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          organizationId: 'org-a',
          suppressedAt: { not: null },
          voiceConsentAt: null,
        },
        orderBy: { id: 'asc' },
        take: 50,
      }),
    );
  });

  it('matches a Uganda-local phone search against the stored E.164 number', async () => {
    const { findMany, store } = listStore();

    await store.listContacts({
      organizationId: 'org-a',
      search: '0772 000',
      limit: 50,
    });

    const where = findMany.mock.calls[0]![0].where as Record<string, unknown> & {
      OR: Record<string, unknown>[];
    };
    const serialized = JSON.stringify(where.OR);
    expect(where.organizationId).toBe('org-a');
    expect(serialized).toContain('256772000');
    expect(serialized).toContain('"contains":"0772 000","mode":"insensitive"');
  });

  it('omits the search clause for a blank search', async () => {
    const { findMany, store } = listStore();

    await store.listContacts({ organizationId: 'org-a', search: '   ', limit: 10 });

    const where = findMany.mock.calls[0]![0].where as Record<string, unknown>;
    expect(where).toEqual({ organizationId: 'org-a' });
  });
});
