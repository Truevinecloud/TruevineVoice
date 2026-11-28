import { beforeEach, describe, expect, it, vi } from 'vitest';

import { CallbackWorker } from '../callback-worker.js';
import type { CallbackJobRunner, CallbackReceiptSource } from './callback-worker.tokens.js';

function fakes() {
  const receipts: CallbackReceiptSource = {
    due: vi.fn(async () => [] as string[]),
    process: vi.fn(async () => undefined),
  };
  const jobs: CallbackJobRunner = {
    enqueue: vi.fn(async () => undefined),
    close: vi.fn(async () => undefined),
  };
  return { receipts, jobs };
}

describe('CallbackWorker', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('stays inert when callback ingress is not configured', async () => {
    const worker = new CallbackWorker();

    worker.onApplicationBootstrap();

    await expect(worker.onApplicationShutdown()).resolves.toBeUndefined();
  });

  it('enqueues durable receipt IDs once per scan', async () => {
    const { receipts, jobs } = fakes();
    vi.mocked(receipts.due).mockResolvedValue(['receipt-1', 'receipt-2']);
    const worker = new CallbackWorker(jobs, receipts);

    worker.onApplicationBootstrap();

    await vi.waitFor(() => {
      expect(jobs.enqueue).toHaveBeenCalledWith(['receipt-1', 'receipt-2']);
    });
    await worker.onApplicationShutdown();
    expect(jobs.close).toHaveBeenCalledTimes(1);
  });

  it('does not enqueue when no receipt is due', async () => {
    const { receipts, jobs } = fakes();
    const worker = new CallbackWorker(jobs, receipts);

    worker.onApplicationBootstrap();

    await vi.waitFor(() => {
      expect(receipts.due).toHaveBeenCalledTimes(1);
    });
    expect(jobs.enqueue).not.toHaveBeenCalled();
    await worker.onApplicationShutdown();
  });

  it('survives a failed scan without calling the queue', async () => {
    const { receipts, jobs } = fakes();
    vi.mocked(receipts.due).mockRejectedValue(new Error('database unavailable'));
    const worker = new CallbackWorker(jobs, receipts);

    worker.onApplicationBootstrap();

    await vi.waitFor(() => {
      expect(receipts.due).toHaveBeenCalledTimes(1);
    });
    await expect(worker.onApplicationShutdown()).resolves.toBeUndefined();
    expect(jobs.enqueue).not.toHaveBeenCalled();
    expect(jobs.close).toHaveBeenCalledTimes(1);
  });
});
