import { describe, expect, it, vi } from 'vitest';
import { submitMtnTopUp } from './mtn-top-up';

function storage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
    removeItem: (key: string) => {
      values.delete(key);
    },
  };
}

const result = {
  intentId: 'intent-1',
  organizationId: 'org',
  amountMinor: '1000',
  currency: 'UGX',
  status: 'PENDING',
  referenceId: 'ref-1',
  provider: null,
  environment: null,
};

describe('MTN top-up retry identity', () => {
  it('reuses the persisted key after an ambiguous network result and reload', async () => {
    const saved = storage();
    const send = vi
      .fn()
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValue(result);
    await expect(
      submitMtnTopUp('org', '1000', '+256700000000', saved, send),
    ).rejects.toThrow('timeout');
    await expect(
      submitMtnTopUp('org', '1000', '+256700000000', saved, send),
    ).resolves.toEqual(result);
    expect(send.mock.calls[0]).toEqual(send.mock.calls[1]);
    expect(saved.getItem('tv:mtn-top-up:org')).toBeNull();
  });

  it('refuses a changed amount or phone after an ambiguous result and isolates tenants', async () => {
    const saved = storage();
    const send = vi
      .fn()
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValue(result);
    await expect(
      submitMtnTopUp('a', '1000', '+256700000000', saved, send),
    ).rejects.toThrow('timeout');
    await expect(
      submitMtnTopUp('a', '2000', '+256700000000', saved, send),
    ).rejects.toThrow('Retry the previous MTN payment request');
    await expect(
      submitMtnTopUp('a', '1000', '+256700000001', saved, send),
    ).rejects.toThrow('Retry the previous MTN payment request');
    await submitMtnTopUp('b', '1000', '+256700000000', saved, send);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[0]?.[1].idempotencyKey).not.toBe(
      send.mock.calls[1]?.[1].idempotencyKey,
    );
  });

  it.each(['1.5', '-1', '0', '9223372036854775808'])(
    'does not send invalid amount %s',
    async (amount) => {
      const send = vi.fn();
      await expect(
        submitMtnTopUp('a', amount, '+256700000000', storage(), send),
      ).rejects.toThrow('positive whole UGX');
      expect(send).not.toHaveBeenCalled();
    },
  );

  it('does not send an invalid phone number', async () => {
    const send = vi.fn();
    await expect(
      submitMtnTopUp('a', '1000', '0700000000', storage(), send),
    ).rejects.toThrow('valid Ugandan MTN phone number');
    expect(send).not.toHaveBeenCalled();
  });
});
