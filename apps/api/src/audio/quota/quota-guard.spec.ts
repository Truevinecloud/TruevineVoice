import { describe, expect, it, vi } from 'vitest';

import { AudioQuotaGuard, DEFAULT_AUDIO_TOTAL_BYTES } from './quota-guard.js';

function fakeTx(maxSingleFileBytes = 10 * 1024 * 1024) {
  return {
    $executeRaw: vi.fn().mockResolvedValue(undefined),
    organizationAudioQuota: {
      findUnique: vi.fn().mockResolvedValue(null),
    },
    audioBlob: {
      findUnique: vi.fn().mockResolvedValue(null),
      aggregate: vi.fn().mockResolvedValue({ _sum: { byteSize: 0n }, _count: { id: 0 } }),
    },
    maxSingleFileBytes,
  };
}

describe('AudioQuotaGuard', () => {
  const guard = new AudioQuotaGuard({} as never);

  it('uses the documented 10 MiB default per-file limit', async () => {
    await expect(
      guard.assertQuotaInTx(fakeTx() as never, 'org', 10 * 1024 * 1024, 'asset'),
    ).resolves.toBeUndefined();
  });

  it('maps an oversized file to a client-facing quota error', async () => {
    await expect(
      guard.assertQuotaInTx(fakeTx() as never, 'org', 10 * 1024 * 1024 + 1, 'asset'),
    ).rejects.toMatchObject({ code: 'audio_quota_exceeded', status: 413 });
  });

  it('keeps the documented organization total default', () => {
    expect(DEFAULT_AUDIO_TOTAL_BYTES).toBe(50 * 1024 * 1024);
  });
});
