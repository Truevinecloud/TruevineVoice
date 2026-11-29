/** PostgreSQL constraints for audio tenancy and immutable usage evidence. */
import { createHash, randomUUID } from 'node:crypto';

import { createDatabaseClient, type PrismaClient } from '@truevine/database';
import { loadEnvFiles, requireEnv } from '@truevine/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaAudioStore } from '../src/audio/prisma-audio.store.js';
import { AudioQuotaGuard } from '../src/audio/quota/quota-guard.js';
import { PostgresqlAudioStorage } from '../src/audio/storage/postgresql-audio.storage.js';
import {
  assertDisposableDatabase,
  assertConnectedToDisposableDatabase,
} from './disposable-database.js';

let database: PrismaClient;
const organizationA = randomUUID();
const organizationB = randomUUID();
const userId = randomUUID();
const assetId = randomUUID();
const run = randomUUID().replace(/-/g, '').slice(0, 10);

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
      email: `audio-${run}@example.invalid`,
      passwordHash: 'e2e-only-not-a-credential',
    },
  });
  await database.$transaction(async (tx) => {
    await tx.organization.createMany({
      data: [
        { id: organizationA, slug: `audio-a-${run}`, name: 'Audio E2E A' },
        { id: organizationB, slug: `audio-b-${run}`, name: 'Audio E2E B' },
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
  await database.audioAsset.create({
    data: {
      organizationId: organizationA,
      id: assetId,
      createdById: userId,
      name: 'Synthetic recording',
      source: 'RECORDING',
      mimeType: 'audio/webm',
      storageKey: `${organizationA}/audio/${assetId}.webm`,
      checksumSha256: 'a'.repeat(64),
      byteSize: 4n,
    },
  });
}, 60_000);

afterAll(async () => {
  await database?.$disconnect();
});

describe('audio PostgreSQL constraints', () => {
  it('scopes asset reads by the composite organization key', async () => {
    expect(
      await database.audioAsset.findUnique({
        where: { organizationId_id: { organizationId: organizationB, id: assetId } },
      }),
    ).toBeNull();
    expect(
      await database.audioAsset.findUnique({
        where: { organizationId_id: { organizationId: organizationA, id: assetId } },
      }),
    ).not.toBeNull();
  });

  it('rejects a campaign reference that crosses organization boundaries', async () => {
    await expect(
      database.campaign.create({
        data: {
          organizationId: organizationB,
          id: randomUUID(),
          name: 'Foreign audio reference',
          status: 'DRAFT',
          createdById: userId,
          audioOrganizationId: organizationA,
          audioAssetId: assetId,
        },
      }),
    ).rejects.toThrow();
  });

  it('rejects usage records with a mismatched tenant and prevents usage mutation', async () => {
    await expect(
      database.audioAssetUsage.create({
        data: {
          organizationId: organizationB,
          assetId,
          actorUserId: userId,
          action: 'RECORDING_CREATED',
          byteSize: 4n,
        },
      }),
    ).rejects.toThrow();
    const usage = await database.audioAssetUsage.create({
      data: {
        organizationId: organizationA,
        assetId,
        actorUserId: userId,
        action: 'RECORDING_CREATED',
        byteSize: 4n,
      },
    });
    await expect(
      database.audioAssetUsage.update({
        where: { organizationId_id: { organizationId: organizationA, id: usage.id } },
        data: { byteSize: 5n },
      }),
    ).rejects.toThrow(/append-only/);
  });

  it('commits asset metadata and PostgreSQL bytes in one transaction', async () => {
    const quota = new AudioQuotaGuard(database);
    const store = new PrismaAudioStore(database, new PostgresqlAudioStorage(database, quota));
    const operationKey = `atomic-${run}`;
    const assetId = randomUUID();
    const bytes = Uint8Array.from([1, 2, 3, 4]);
    const checksum = createHash('sha256').update(bytes).digest('hex');
    await database.audioAssetOperation.create({
      data: {
        organizationId: organizationA,
        idempotencyKey: operationKey,
        createdById: userId,
        source: 'RECORDING',
        requestFingerprint: 'a'.repeat(64),
      },
    });

    const asset = await store.completeOperation(
      {
        organizationId: organizationA,
        id: assetId,
        actorUserId: userId,
        name: 'Atomic recording',
        source: 'RECORDING',
        mimeType: 'audio/wav',
        storageKey: `${organizationA}/audio/${assetId}.wav`,
        checksumSha256: checksum,
        byteSize: bytes.byteLength,
        durationMs: null,
        ttsProvider: null,
        ttsVoice: null,
        ttsCharacterCount: null,
        idempotencyKey: operationKey,
        requestFingerprint: 'a'.repeat(64),
        storageBackend: 'POSTGRESQL',
      },
      { body: bytes, contentType: 'audio/wav' },
    );

    expect(asset.storageBackend).toBe('POSTGRESQL');
    await expect(
      database.audioBlob.findUnique({
        where: { organizationId_assetId: { organizationId: organizationA, assetId } },
      }),
    ).resolves.toMatchObject({ byteSize: 4n, checksumSha256: checksum });
    await expect(
      database.audioAssetOperation.findUnique({
        where: {
          organizationId_idempotencyKey: {
            organizationId: organizationA,
            idempotencyKey: operationKey,
          },
        },
      }),
    ).resolves.toMatchObject({ state: 'COMPLETED' });
  });

  it('leaves no asset or operation when the quota refuses the blob', async () => {
    const quota = new AudioQuotaGuard(database);
    const store = new PrismaAudioStore(database, new PostgresqlAudioStorage(database, quota));
    const operationKey = `quota-${run}`;
    const assetId = randomUUID();
    const bytes = Uint8Array.from([1, 2, 3, 4]);
    const checksum = createHash('sha256').update(bytes).digest('hex');
    await database.organizationAudioQuota.create({
      data: { organizationId: organizationB, maxSingleFileBytes: 2n },
    });
    await database.audioAssetOperation.create({
      data: {
        organizationId: organizationB,
        idempotencyKey: operationKey,
        createdById: userId,
        source: 'RECORDING',
        requestFingerprint: 'b'.repeat(64),
      },
    });

    await expect(
      store.completeOperation(
        {
          organizationId: organizationB,
          id: assetId,
          actorUserId: userId,
          name: 'Rejected recording',
          source: 'RECORDING',
          mimeType: 'audio/wav',
          storageKey: `${organizationB}/audio/${assetId}.wav`,
          checksumSha256: checksum,
          byteSize: bytes.byteLength,
          durationMs: null,
          ttsProvider: null,
          ttsVoice: null,
          ttsCharacterCount: null,
          idempotencyKey: operationKey,
          requestFingerprint: 'b'.repeat(64),
          storageBackend: 'POSTGRESQL',
        },
        { body: bytes, contentType: 'audio/wav' },
      ),
    ).rejects.toMatchObject({ code: 'audio_quota_exceeded', status: 413 });

    await expect(
      database.audioAsset.findUnique({
        where: { organizationId_id: { organizationId: organizationB, id: assetId } },
      }),
    ).resolves.toBeNull();
    await expect(
      database.audioBlob.findUnique({
        where: { organizationId_assetId: { organizationId: organizationB, assetId } },
      }),
    ).resolves.toBeNull();
    await expect(
      database.audioAssetOperation.findUnique({
        where: {
          organizationId_idempotencyKey: {
            organizationId: organizationB,
            idempotencyKey: operationKey,
          },
        },
      }),
    ).resolves.toMatchObject({ state: 'PENDING' });
  });
});
