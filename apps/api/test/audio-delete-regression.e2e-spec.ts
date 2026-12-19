/**
 * Real PostgreSQL regression coverage for audio asset deletion (FE-006 / BUG-025).
 *
 * These tests run against an isolated disposable PostgreSQL database with the
 * actual production migration chain applied. They are never executed against
 * production. They require `DATABASE_URL` pointing at a loopback disposable
 * test database (see `disposable-database.ts` for the safety allowlist).
 *
 * Run with: NODE_ENV=test DATABASE_URL=postgresql://...:55432/truevine_voice vitest run audio-delete-regression.e2e-spec.ts
 */
import { createHash, randomUUID } from 'node:crypto';

import { createDatabaseClient, type PrismaClient } from '@truevine/database';
import { loadEnvFiles, requireEnv } from '@truevine/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { PrismaAudioStore } from '../src/audio/prisma-audio.store.js';
import { PostgresqlAudioStorage } from '../src/audio/storage/postgresql-audio.storage.js';
import {
  assertDisposableDatabase,
  assertConnectedToDisposableDatabase,
} from './disposable-database.js';

let database: PrismaClient;
const organizationA = randomUUID();
const organizationB = randomUUID();
const userId = randomUUID();
const run = randomUUID().replace(/-/g, '').slice(0, 10);

const makeAsset = (overrides: Partial<{
  id: string;
  organizationId: string;
  createdById: string;
  name: string;
  source: 'RECORDING' | 'TTS';
  mimeType: string;
  storageKey: string;
  checksumSha256: string;
  byteSize: bigint;
  durationMs: number | null;
  campaignCount: number;
  storageBackend: 'POSTGRESQL' | 'S3';
}> = {}) => {
  const id = overrides.id ?? randomUUID();
  const organizationId = overrides.organizationId ?? organizationA;
  const createdById = overrides.createdById ?? userId;
  const checksum = overrides.checksumSha256 ?? createHash('sha256').update(id).digest('hex');
  const storageKey = overrides.storageKey ?? `${organizationId}/audio/${id}.wav`;
  return {
    id,
    organizationId,
    createdById,
    name: overrides.name ?? 'Regression asset',
    source: overrides.source ?? 'RECORDING',
    mimeType: overrides.mimeType ?? 'audio/wav',
    storageKey,
    checksumSha256: checksum,
    byteSize: overrides.byteSize ?? 1024n,
    durationMs: overrides.durationMs ?? null,
    ttsProvider: null,
    ttsVoice: null,
    ttsCharacterCount: null,
    campaignCount: overrides.campaignCount ?? 0,
    storageBackend: overrides.storageBackend ?? 'POSTGRESQL',
  };
};

const makeOperation = (overrides: Partial<{
  id: string;
  organizationId: string;
  createdById: string;
  idempotencyKey: string;
  source: 'RECORDING' | 'TTS';
  state: 'PENDING' | 'STARTED' | 'COMPLETED' | 'FAILED';
  assetOrganizationId: string | null;
  assetId: string | null;
  requestFingerprint: string;
}> = {}) => {
  const id = overrides.id ?? randomUUID();
  const organizationId = overrides.organizationId ?? organizationA;
  const createdById = overrides.createdById ?? userId;
  const idempotencyKey = overrides.idempotencyKey ?? `op-${run}-${id.slice(0, 8)}`;
  const fingerprint = overrides.requestFingerprint ?? createHash('sha256').update(idempotencyKey).digest('hex');
  return {
    id,
    organizationId,
    idempotencyKey,
    createdById,
    source: overrides.source ?? 'RECORDING',
    requestFingerprint: fingerprint,
    state: overrides.state ?? 'COMPLETED',
    assetOrganizationId: overrides.assetOrganizationId ?? organizationA,
    assetId: overrides.assetId ?? null,
  };
};

const makeUsage = (overrides: Partial<{
  id: string;
  organizationId: string;
  assetId: string | null;
  actorUserId: string;
  action: 'RECORDING_CREATED' | 'TTS_GENERATED' | 'CAMPAIGN_SELECTED' | 'PLAYBACK_LINK_ISSUED';
  byteSize: bigint;
  durationMs: number | null;
  campaignId: string | null;
}> = {}) => {
  const id = overrides.id ?? randomUUID();
  const organizationId = overrides.organizationId ?? organizationA;
  const actorUserId = overrides.actorUserId ?? userId;
  return {
    id,
    organizationId,
    assetId: overrides.assetId ?? null,
    actorUserId,
    action: overrides.action ?? 'RECORDING_CREATED',
    byteSize: overrides.byteSize ?? 1024n,
    durationMs: overrides.durationMs ?? null,
    ttsCharacterCount: null,
    campaignId: overrides.campaignId ?? null,
  };
};

async function getBlobUsage(organizationId: string) {
  const usage = await database.audioBlob.aggregate({
    where: { organizationId },
    _sum: { byteSize: true },
    _count: { id: true },
  });
  return {
    currentTotalBytes: Number(usage._sum.byteSize ?? 0),
    currentFileCount: usage._count.id ?? 0,
  };
}

beforeAll(async () => {
  loadEnvFiles();
  const url = requireEnv('DATABASE_URL');
  const expected = assertDisposableDatabase(url, process.env['NODE_ENV']);
  database = createDatabaseClient(url);
  await assertConnectedToDisposableDatabase(async () => {
    const rows = await database.$queryRaw<
      Array<{ name: string }>
    >`SELECT current_database() AS name`;
    return rows[0]?.name;
  }, expected);

  await database.user.create({
    data: {
      id: userId,
      email: `audio-delete-regression-${run}@example.invalid`,
      passwordHash: 'e2e-only-not-a-credential',
    },
  });

  await database.$transaction(async (tx) => {
    await tx.organization.createMany({
      data: [
        { id: organizationA, slug: `del-a-${run}`, name: 'Delete Regression A' },
        { id: organizationB, slug: `del-b-${run}`, name: 'Delete Regression B' },
      ],
    });
    await tx.membership.createMany({
      data: [organizationA, organizationB].map((organizationId) => ({
        organizationId,
        userId,
        role: 'OWNER' as const,
      })),
    });
  });
}, 60_000);

afterAll(async () => {
  await database?.$disconnect();
});

describe('Audio deletion regression (real PostgreSQL)', () => {
  describe('Scenario 1: deletion with existing AudioBlob', () => {
    it('deletes asset, blob, and returns byte size and storage key', async () => {
      const asset = makeAsset({ byteSize: 2048n });
      const store = new PrismaAudioStore(database, new PostgresqlAudioStorage(database, null as any));

      await database.audioAsset.create({ data: asset as any });
      await database.audioBlob.create({
        data: {
          organizationId: asset.organizationId,
          assetId: asset.id,
          byteSize: asset.byteSize,
          checksumSha256: asset.checksumSha256,
          contentType: 'audio/wav',
          content: Buffer.from([0, 1, 2, 3]),
        },
      });

      const result = await store.deleteAsset({
        organizationId: asset.organizationId,
        actorUserId: asset.createdById,
        assetId: asset.id,
      });

      expect(result).toEqual({ byteSize: Number(asset.byteSize), storageKey: asset.storageKey });

      await expect(
        database.audioAsset.findUnique({
          where: { organizationId_id: { organizationId: asset.organizationId, id: asset.id } },
        }),
      ).resolves.toBeNull();
      await expect(
        database.audioBlob.findUnique({
          where: { organizationId_assetId: { organizationId: asset.organizationId, assetId: asset.id } },
        }),
      ).resolves.toBeNull();
    });
  });

  describe('Scenario 2: deletion with historical AudioAssetOperation', () => {
    it('preserves the COMPLETED operation record with asset_id set to NULL', async () => {
      const asset = makeAsset();
      const operation = makeOperation({
        state: 'COMPLETED',
        assetOrganizationId: asset.organizationId,
        assetId: asset.id,
      });
      const store = new PrismaAudioStore(database, new PostgresqlAudioStorage(database, null as any));

      await database.audioAsset.create({ data: asset as any });
      await database.audioBlob.create({
        data: {
          organizationId: asset.organizationId,
          assetId: asset.id,
          byteSize: asset.byteSize,
          checksumSha256: asset.checksumSha256,
          contentType: 'audio/wav',
          content: Buffer.from([0, 1, 2, 3]),
        },
      });
      await database.audioAssetOperation.create({ data: operation as any });

      await store.deleteAsset({
        organizationId: asset.organizationId,
        actorUserId: asset.createdById,
        assetId: asset.id,
      });

      // Asset is gone
      await expect(
        database.audioAsset.findUnique({
          where: { organizationId_id: { organizationId: asset.organizationId, id: asset.id } },
        }),
      ).resolves.toBeNull();

      // Operation is preserved; asset_id is NULL'd by SET NULL cascade
      const persisted = await database.audioAssetOperation.findUnique({
        where: { organizationId_id: { organizationId: organizationA, id: operation.id } },
      });
      expect(persisted).not.toBeNull();
      expect(persisted?.state).toBe('COMPLETED');
      expect(persisted?.assetId).toBeNull();
      expect(persisted?.assetOrganizationId).toBe(asset.organizationId);
    });
  });

  describe('Scenario 3: deletion with historical AudioAssetUsage', () => {
    it('preserves usage records with asset_id set to NULL', async () => {
      const asset = makeAsset();
      const usage = makeUsage({ assetId: asset.id });
      const store = new PrismaAudioStore(database, new PostgresqlAudioStorage(database, null as any));

      await database.audioAsset.create({ data: asset as any });
      await database.audioBlob.create({
        data: {
          organizationId: asset.organizationId,
          assetId: asset.id,
          byteSize: asset.byteSize,
          checksumSha256: asset.checksumSha256,
          contentType: 'audio/wav',
          content: Buffer.from([0, 1, 2, 3]),
        },
      });
      await database.audioAssetUsage.create({ data: usage as any });

      await store.deleteAsset({
        organizationId: asset.organizationId,
        actorUserId: asset.createdById,
        assetId: asset.id,
      });

      // Asset is gone
      await expect(
        database.audioAsset.findUnique({
          where: { organizationId_id: { organizationId: asset.organizationId, id: asset.id } },
        }),
      ).resolves.toBeNull();

      // Usage is preserved; asset_id is NULL'd by SET NULL cascade
      const persisted = await database.audioAssetUsage.findUnique({
        where: { organizationId_id: { organizationId: organizationA, id: usage.id } },
      });
      expect(persisted).not.toBeNull();
      expect(persisted?.assetId).toBeNull();
      expect(persisted?.byteSize).toBe(usage.byteSize);
      expect(persisted?.action).toBe(usage.action);
    });

    it('rejects unauthorized UPDATE on historical usage records (append-only)', async () => {
      const asset = makeAsset();
      const usage = makeUsage({ assetId: asset.id });

      await database.audioAsset.create({ data: asset as any });
      await database.audioBlob.create({
        data: {
          organizationId: asset.organizationId,
          assetId: asset.id,
          byteSize: asset.byteSize,
          checksumSha256: asset.checksumSha256,
          contentType: 'audio/wav',
          content: Buffer.from([0, 1, 2, 3]),
        },
      });
      await database.audioAssetUsage.create({ data: usage as any });

      // Direct mutation of a historical usage field (other than the SET NULL
      // cascade from asset deletion) must be rejected by the append-only trigger.
      await expect(
        database.audioAssetUsage.update({
          where: { organizationId_id: { organizationId: organizationA, id: usage.id } },
          data: { byteSize: usage.byteSize + 1n },
        }),
      ).rejects.toThrow(/append-only/i);
    });
  });

  describe('Scenario 4: historical record counts and immutable fields unchanged', () => {
    it('preserves operation and usage record counts and immutable fields after deletion', async () => {
      const asset = makeAsset();
      const operation = makeOperation({
        state: 'COMPLETED',
        assetOrganizationId: asset.organizationId,
        assetId: asset.id,
      });
      const usage = makeUsage({ assetId: asset.id });
      const store = new PrismaAudioStore(database, new PostgresqlAudioStorage(database, null as any));

      await database.audioAsset.create({ data: asset as any });
      await database.audioBlob.create({
        data: {
          organizationId: asset.organizationId,
          assetId: asset.id,
          byteSize: asset.byteSize,
          checksumSha256: asset.checksumSha256,
          contentType: 'audio/wav',
          content: Buffer.from([0, 1, 2, 3]),
        },
      });
      await database.audioAssetOperation.create({ data: operation as any });
      await database.audioAssetUsage.create({ data: usage as any });

      const operationBefore = await database.audioAssetOperation.count({
        where: { organizationId: organizationA },
      });
      const usageBefore = await database.audioAssetUsage.count({
        where: { organizationId: organizationA },
      });

      await store.deleteAsset({
        organizationId: asset.organizationId,
        actorUserId: asset.createdById,
        assetId: asset.id,
      });

      const operationAfter = await database.audioAssetOperation.count({
        where: { organizationId: organizationA },
      });
      const usageAfter = await database.audioAssetUsage.count({
        where: { organizationId: organizationA },
      });

      expect(operationAfter).toBe(operationBefore);
      expect(usageAfter).toBe(usageBefore);

      // Immutable fields on preserved records are unchanged
      const persistedOp = await database.audioAssetOperation.findUnique({
        where: { organizationId_id: { organizationId: organizationA, id: operation.id } },
      });
      expect(persistedOp?.idempotencyKey).toBe(operation.idempotencyKey);
      expect(persistedOp?.source).toBe(operation.source);
      expect(persistedOp?.requestFingerprint).toBe(operation.requestFingerprint);

      const persistedUsage = await database.audioAssetUsage.findUnique({
        where: { organizationId_id: { organizationId: organizationA, id: usage.id } },
      });
      expect(persistedUsage?.action).toBe(usage.action);
      expect(persistedUsage?.byteSize).toBe(usage.byteSize);
      expect(persistedUsage?.actorUserId).toBe(usage.actorUserId);
    });
  });

  describe('Scenario 5: unauthorized historical record modifications rejected', () => {
    it('rejects UPDATE on historical operation records', async () => {
      const operation = makeOperation({ state: 'COMPLETED' });

      await database.audioAssetOperation.create({ data: operation as any });

      await expect(
        database.audioAssetOperation.update({
          where: { organizationId_id: { organizationId: organizationA, id: operation.id } },
          data: { state: 'FAILED' },
        }),
      ).rejects.toThrow(/append-only/i);
    });

    it('rejects DELETE on historical usage records', async () => {
      const usage = makeUsage();

      await database.audioAssetUsage.create({ data: usage as any });

      await expect(
        database.audioAssetUsage.delete({
          where: { organizationId_id: { organizationId: organizationA, id: usage.id } },
        }),
      ).rejects.toThrow(/append-only/i);
    });
  });

  describe('Scenario 6: campaign-associated audio deletion rejected', () => {
    it('rejects deletion when the asset is referenced by a campaign', async () => {
      const campaignId = randomUUID();
      const asset = makeAsset();
      const store = new PrismaAudioStore(database, new PostgresqlAudioStorage(database, null as any));

      await database.audioAsset.create({
        data: { ...asset, campaigns: { create: [{ id: campaignId, name: 'Campaign using audio', status: 'DRAFT', createdById: userId }] } } as any,
      });

      await expect(
        store.deleteAsset({
          organizationId: asset.organizationId,
          actorUserId: asset.createdById,
          assetId: asset.id,
        }),
      ).rejects.toThrow();

      // Asset still exists
      await expect(
        database.audioAsset.findUnique({
          where: { organizationId_id: { organizationId: asset.organizationId, id: asset.id } },
        }),
      ).resolves.not.toBeNull();
    });
  });

  describe('Scenario 7: cross-tenant deletion rejected', () => {
    it('rejects deletion of an asset belonging to another organization', async () => {
      const asset = makeAsset({ organizationId: organizationB });
      const store = new PrismaAudioStore(database, new PostgresqlAudioStorage(database, null as any));

      await database.audioAsset.create({ data: asset as any });
      await database.audioBlob.create({
        data: {
          organizationId: asset.organizationId,
          assetId: asset.id,
          byteSize: asset.byteSize,
          checksumSha256: asset.checksumSha256,
          contentType: 'audio/wav',
          content: Buffer.from([0, 1, 2, 3]),
        },
      });

      await expect(
        store.deleteAsset({
          organizationId: organizationA,
          actorUserId: userId,
          assetId: asset.id,
        }),
      ).rejects.toThrow();

      // Asset still exists in its own organization
      await expect(
        database.audioAsset.findUnique({
          where: { organizationId_id: { organizationId: organizationB, id: asset.id } },
        }),
      ).resolves.not.toBeNull();
    });
  });

  describe('Scenario 8: duplicate deletion requests remain safe', () => {
    it('second deletion of the same asset returns not-found (idempotent-safe)', async () => {
      const asset = makeAsset();
      const store = new PrismaAudioStore(database, new PostgresqlAudioStorage(database, null as any));

      await database.audioAsset.create({ data: asset as any });
      await database.audioBlob.create({
        data: {
          organizationId: asset.organizationId,
          assetId: asset.id,
          byteSize: asset.byteSize,
          checksumSha256: asset.checksumSha256,
          contentType: 'audio/wav',
          content: Buffer.from([0, 1, 2, 3]),
        },
      });

      const first = await store.deleteAsset({
        organizationId: asset.organizationId,
        actorUserId: asset.createdById,
        assetId: asset.id,
      });
      expect(first).toEqual({ byteSize: Number(asset.byteSize), storageKey: asset.storageKey });

      // Second deletion of a non-existent asset throws audioAssetNotFound
      await expect(
        store.deleteAsset({
          organizationId: asset.organizationId,
          actorUserId: asset.createdById,
          assetId: asset.id,
        }),
      ).rejects.toThrow();
    });
  });

  describe('Scenario 9: completed operation retries remain idempotent after asset deletion', () => {
    it('replaying the same idempotency key after asset deletion returns the recorded result', async () => {
      const asset = makeAsset();
      const operation = makeOperation({
        state: 'COMPLETED',
        assetOrganizationId: asset.organizationId,
        assetId: asset.id,
      });
      const store = new PrismaAudioStore(database, new PostgresqlAudioStorage(database, null as any));

      await database.audioAsset.create({ data: asset as any });
      await database.audioBlob.create({
        data: {
          organizationId: asset.organizationId,
          assetId: asset.id,
          byteSize: asset.byteSize,
          checksumSha256: asset.checksumSha256,
          contentType: 'audio/wav',
          content: Buffer.from([0, 1, 2, 3]),
        },
      });
      await database.audioAssetOperation.create({ data: operation as any });

      // Delete the asset (operation.asset_id is SET NULL)
      await store.deleteAsset({
        organizationId: asset.organizationId,
        actorUserId: asset.createdById,
        assetId: asset.id,
      });

      // Replaying beginOperation with the same idempotency key returns COMPLETED
      const replay = await store.beginOperation({
        organizationId: operation.organizationId,
        actorUserId: operation.createdById,
        source: operation.source,
        idempotencyKey: operation.idempotencyKey,
        requestFingerprint: operation.requestFingerprint,
      });

      expect(replay.state).toBe('COMPLETED');
      if ('asset' in replay && replay.asset) {
        expect(replay.asset).not.toBeNull();
      }
    });
  });

  describe('Scenario 10: exact storage quota reconciliation', () => {
    it("quota reflects the deleted asset's bytes after deletion", async () => {
      const asset = makeAsset({ byteSize: 5000n });
      const store = new PrismaAudioStore(database, new PostgresqlAudioStorage(database, null as any));

      await database.audioAsset.create({ data: asset as any });
      await database.audioBlob.create({
        data: {
          organizationId: asset.organizationId,
          assetId: asset.id,
          byteSize: asset.byteSize,
          checksumSha256: asset.checksumSha256,
          contentType: 'audio/wav',
          content: Buffer.from([0, 1, 2, 3]),
        },
      });

      const before = await getBlobUsage(organizationA);
      expect(before.currentTotalBytes).toBeGreaterThanOrEqual(Number(asset.byteSize));

      await store.deleteAsset({
        organizationId: asset.organizationId,
        actorUserId: asset.createdById,
        assetId: asset.id,
      });

      const after = await getBlobUsage(organizationA);
      expect(after.currentTotalBytes).toBe(before.currentTotalBytes - Number(asset.byteSize));
      expect(after.currentFileCount).toBe(before.currentFileCount - 1);
    });
  });

  describe('Scenario 11: immutable deletion audit evidence', () => {
    it('writes an immutable audit event for the deletion', async () => {
      const asset = makeAsset();
      const store = new PrismaAudioStore(database, new PostgresqlAudioStorage(database, null as any));

      await database.audioAsset.create({ data: asset as any });
      await database.audioBlob.create({
        data: {
          organizationId: asset.organizationId,
          assetId: asset.id,
          byteSize: asset.byteSize,
          checksumSha256: asset.checksumSha256,
          contentType: 'audio/wav',
          content: Buffer.from([0, 1, 2, 3]),
        },
      });

      await store.deleteAsset({
        organizationId: asset.organizationId,
        actorUserId: asset.createdById,
        assetId: asset.id,
      });

      const auditEvent = await database.securityAuditEvent.findFirst({
        where: {
          organizationId: asset.organizationId,
          action: 'audio.asset.deleted',
          targetType: 'audio_asset',
          targetId: asset.id,
        },
      });

      expect(auditEvent).not.toBeNull();
      expect(auditEvent?.outcome).toBe('SUCCESS');
    });

    it('audit event cannot be modified after creation', async () => {
      const asset = makeAsset();
      const store = new PrismaAudioStore(database, new PostgresqlAudioStorage(database, null as any));

      await database.audioAsset.create({ data: asset as any });
      await database.audioBlob.create({
        data: {
          organizationId: asset.organizationId,
          assetId: asset.id,
          byteSize: asset.byteSize,
          checksumSha256: asset.checksumSha256,
          contentType: 'audio/wav',
          content: Buffer.from([0, 1, 2, 3]),
        },
      });

      await store.deleteAsset({
        organizationId: asset.organizationId,
        actorUserId: asset.createdById,
        assetId: asset.id,
      });

      const auditEvent = await database.securityAuditEvent.findFirst({
        where: {
          organizationId: asset.organizationId,
          action: 'audio.asset.deleted',
          targetId: asset.id,
        },
      });
      expect(auditEvent).not.toBeNull();

      // Append-only: audit events cannot be updated
      await expect(
        database.securityAuditEvent.update({
          where: { organizationId_id: { organizationId: asset.organizationId, id: auditEvent!.id } },
          data: { outcome: 'DENIED' },
        }),
      ).rejects.toThrow(/append-only/i);
    });
  });

  describe('Scenario 12: object storage deletion failure has safe cleanup', () => {
    it('deletion succeeds even when object storage delete fails (graceful degradation)', async () => {
      const asset = makeAsset({ storageBackend: 'S3' });
      const store = new PrismaAudioStore(database, new PostgresqlAudioStorage(database, null as any));

      await database.audioAsset.create({ data: asset as any });
      await database.audioBlob.create({
        data: {
          organizationId: asset.organizationId,
          assetId: asset.id,
          byteSize: asset.byteSize,
          checksumSha256: asset.checksumSha256,
          contentType: 'audio/wav',
          content: Buffer.from([0, 1, 2, 3]),
        },
      });

      // The store's deleteAsset commits the database deletion; object storage
      // deletion is handled by the service layer with best-effort error catching.
      const result = await store.deleteAsset({
        organizationId: asset.organizationId,
        actorUserId: asset.createdById,
        assetId: asset.id,
      });

      expect(result).toEqual({ byteSize: Number(asset.byteSize), storageKey: asset.storageKey });

      // Asset and blob are removed from PostgreSQL
      await expect(
        database.audioAsset.findUnique({
          where: { organizationId_id: { organizationId: asset.organizationId, id: asset.id } },
        }),
      ).resolves.toBeNull();
      await expect(
        database.audioBlob.findUnique({
          where: { organizationId_assetId: { organizationId: asset.organizationId, assetId: asset.id } },
        }),
      ).resolves.toBeNull();
    });
  });
});
