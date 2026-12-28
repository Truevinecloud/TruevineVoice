import { describe, expect, it, vi } from 'vitest';

import type { OrganizationRole } from '@truevine/auth';

import { PrismaAudioStore } from './prisma-audio.store.js';

function fakeDatabase(options: {
  role?: OrganizationRole | null;
  campaigns?: readonly { id: string }[];
  asset?: object | null;
} = {}) {
  const tx = {
    audioAsset: {
      findUnique: vi.fn().mockResolvedValue(
        options.asset === undefined
          ? {
              id: 'asset-1',
              name: 'Synthetic recording',
              source: 'RECORDING',
              byteSize: 46n,
              storageKey: 'org-1/audio/asset-1.wav',
              campaigns: options.campaigns ?? [],
            }
          : options.asset,
      ),
      delete: vi.fn().mockResolvedValue({}),
    },
    audioBlob: { delete: vi.fn().mockResolvedValue({}) },
    securityAuditEvent: { create: vi.fn().mockResolvedValue({}) },
    $queryRaw: vi.fn().mockResolvedValue(options.role === null ? [] : [{ role: options.role ?? 'OWNER' }]),
  };
  return {
    ...tx,
    $transaction: async (work: (client: typeof tx) => Promise<unknown>) => work(tx),
  };
}

function storeFor(database: ReturnType<typeof fakeDatabase>) {
  return new PrismaAudioStore(database as never, {} as never);
}

const input = {
  organizationId: 'org-1',
  actorUserId: 'user-1',
  assetId: 'asset-1',
};

describe('PrismaAudioStore.deleteAsset', () => {
  it('refuses to delete audio referenced by a campaign without removing bytes or metadata', async () => {
    const database = fakeDatabase({ campaigns: [{ id: 'campaign-1' }] });
    const store = storeFor(database);

    await expect(store.deleteAsset(input)).rejects.toMatchObject({
      code: 'invalid_audio',
      status: 400,
      message: 'Audio is used by one or more campaigns and cannot be deleted.',
    });

    expect(database.audioAsset.findUnique).toHaveBeenCalledWith({
      where: { organizationId_id: { organizationId: 'org-1', id: 'asset-1' } },
      include: { campaigns: { select: { id: true } } },
    });
    expect(database.audioBlob.delete).not.toHaveBeenCalled();
    expect(database.audioAsset.delete).not.toHaveBeenCalled();
    expect(database.securityAuditEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ outcome: 'DENIED', action: 'authorization.denied' }),
      }),
    );
  });

  it.each(['OWNER', 'ADMIN', 'CAMPAIGN_MANAGER'] as const)(
    'allows %s to delete an unreferenced organization-scoped asset',
    async (role) => {
      const database = fakeDatabase({ role, campaigns: [] });
      const store = storeFor(database);

      await expect(store.deleteAsset(input)).resolves.toEqual({
        byteSize: 46,
        storageKey: 'org-1/audio/asset-1.wav',
      });
      expect(database.audioBlob.delete).toHaveBeenCalledWith({
        where: { organizationId_assetId: { organizationId: 'org-1', assetId: 'asset-1' } },
      });
      expect(database.audioAsset.delete).toHaveBeenCalledWith({
        where: { organizationId_id: { organizationId: 'org-1', id: 'asset-1' } },
      });
      expect(database.securityAuditEvent.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ action: 'audio.asset.deleted', outcome: 'SUCCESS' }),
        }),
      );
    },
  );

  it.each(['BILLING', 'VIEWER', null] as const)(
    'refuses deletion for %s before reading any asset',
    async (role) => {
      const database = fakeDatabase({ role, campaigns: [] });
      const store = storeFor(database);

      await expect(store.deleteAsset(input)).rejects.toMatchObject({
        code: 'permission_denied',
        status: 403,
      });
      expect(database.audioAsset.findUnique).not.toHaveBeenCalled();
      expect(database.audioBlob.delete).not.toHaveBeenCalled();
      expect(database.audioAsset.delete).not.toHaveBeenCalled();
    },
  );

  it('conceals a foreign or missing asset within the organization scope', async () => {
    const database = fakeDatabase({ asset: null });
    const store = storeFor(database);

    await expect(store.deleteAsset(input)).rejects.toMatchObject({
      code: 'audio_asset_not_found',
      status: 404,
    });
    expect(database.audioBlob.delete).not.toHaveBeenCalled();
  });
});
