import { describe, expect, it, vi } from 'vitest';

import { updateSpendingCapMinor, type OrganizationSpendingCap } from './org-api';

vi.mock('next/headers', () => ({
  cookies: vi.fn(async () => ({ get: () => undefined })),
}));

const view: OrganizationSpendingCap = {
  organizationId: 'tenant-a',
  spendingCapMinor: '100000',
  currency: 'UGX',
};

describe('updateSpendingCapMinor', () => {
  it('sends the exact PATCH path and minor-unit string body', async () => {
    const calls: Array<{ path: string; body: unknown }> = [];
    const send = async (path: string, body: unknown): Promise<OrganizationSpendingCap> => {
      calls.push({ path, body });
      return view;
    };

    await expect(updateSpendingCapMinor('tenant-a', '100000', send)).resolves.toEqual(view);
    expect(calls).toEqual([
      {
        path: '/organizations/tenant-a/spending-cap',
        body: { spendingCapMinor: '100000' },
      },
    ]);
  });

  it('url-encodes the organization segment', async () => {
    const calls: Array<{ path: string; body: unknown }> = [];
    const send = async (path: string, body: unknown): Promise<OrganizationSpendingCap> => {
      calls.push({ path, body });
      return view;
    };

    await updateSpendingCapMinor('a/b', '0', send);
    expect(calls[0]?.path).toBe('/organizations/a%2Fb/spending-cap');
  });

  it.each(['0', '1', '9223372036854775807'])('accepts boundary amount %s', async (amount) => {
    const send = vi.fn(async () => view);
    await expect(updateSpendingCapMinor('tenant-a', amount, send)).resolves.toEqual(view);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it.each(['', '1.5', '-1', '01', '1e3', ' 100', '100 ', 'abc'])(
    'rejects malformed amount %j without sending',
    async (amount) => {
      const send = vi.fn(async () => view);
      await expect(updateSpendingCapMinor('tenant-a', amount, send)).rejects.toThrow(
        'Spending cap must be a whole UGX minor-unit amount as text.',
      );
      expect(send).not.toHaveBeenCalled();
    },
  );

  it('rejects amounts beyond the supported bigint limit without sending', async () => {
    const send = vi.fn(async () => view);
    await expect(
      updateSpendingCapMinor('tenant-a', '9223372036854775808', send),
    ).rejects.toThrow('Spending cap exceeds the supported limit.');
    expect(send).not.toHaveBeenCalled();
  });
});
