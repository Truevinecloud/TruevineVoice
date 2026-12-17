import { createHash } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';
import type { AudioMimeType } from '@truevine/audio';
import {
  audioOperationConflict,
  audioAssetNotFound,
  audioProviderUnavailable,
  invalidAudio,
} from '@truevine/auth';
import type { PrismaClient } from '@truevine/database';

import { mutationRefused, writeMutationAudit } from '../auth/sensitive-audit.js';
import { authorizeTenantWrite, type TenantWriteSql } from '../auth/tenant-write.js';
import { DATABASE_CLIENT } from '../tokens.js';

import { PostgresqlAudioStorage } from './storage/postgresql-audio.storage.js';
import type {
  AudioAssetRecord,
  AudioStore,
  BeginAudioOperationResult,
  NewAudioAsset,
} from './audio.store.js';

type AudioTx = Pick<
  PrismaClient,
  | 'audioAsset'
  | 'audioAssetOperation'
  | 'audioAssetUsage'
  | 'audioBlob'
  | 'organizationAudioQuota'
  | 'securityAuditEvent'
  | '$executeRaw'
> &
  TenantWriteSql;
type AudioDatabase = AudioTx & {
  $transaction<T>(work: (tx: AudioTx) => Promise<T>): Promise<T>;
};

@Injectable()
export class PrismaAudioStore implements AudioStore {
  constructor(
    @Inject(DATABASE_CLIENT) private readonly prisma: AudioDatabase,
    @Inject(PostgresqlAudioStorage) private readonly postgres: PostgresqlAudioStorage,
  ) {}

  async beginOperation(input: {
    organizationId: string;
    actorUserId: string;
    source: 'RECORDING' | 'TTS';
    idempotencyKey: string;
    requestFingerprint: string;
  }): Promise<BeginAudioOperationResult> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await authorizeTenantWrite(tx, input.organizationId, input.actorUserId, 'audio:create');
        const existing = await tx.audioAssetOperation.findUnique({
          where: {
            organizationId_idempotencyKey: {
              organizationId: input.organizationId,
              idempotencyKey: input.idempotencyKey,
            },
          },
          include: { asset: true },
        });
        if (existing) {
          if (
            existing.source !== input.source ||
            existing.requestFingerprint !== input.requestFingerprint
          ) {
            return { state: 'CONFLICT' };
          }
          if (existing.state === 'COMPLETED' && existing.asset) {
            return { state: 'COMPLETED', asset: this.toRecord(existing.asset, 0) };
          }
          return { state: existing.state as 'PENDING' | 'FAILED' };
        }

        const operation = await tx.audioAssetOperation.create({
          data: {
            organizationId: input.organizationId,
            idempotencyKey: input.idempotencyKey,
            createdById: input.actorUserId,
            source: input.source,
            requestFingerprint: input.requestFingerprint,
          },
        });
        await writeMutationAudit(tx, {
          organizationId: input.organizationId,
          actorUserId: input.actorUserId,
          action: 'audio.operation.started',
          targetType: 'audio_asset_operation',
          targetId: operation.id,
          before: null,
          change: { source: input.source },
          after: { source: input.source, state: 'PENDING' },
          reasonCode: 'audio_operation_started',
        });
        return { state: 'STARTED' };
      });
    } catch (error) {
      return mutationRefused(
        this.prisma,
        {
          organizationId: input.organizationId,
          actorUserId: input.actorUserId,
          action: 'audio.operation.started',
          targetType: 'audio_asset_operation',
          targetId: createHash('sha256').update(input.idempotencyKey).digest('hex'),
        },
        error,
      );
    }
  }

  async completeOperation(
    input: NewAudioAsset,
    bytes?: { readonly body: Uint8Array; readonly contentType: AudioMimeType },
  ): Promise<AudioAssetRecord> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await authorizeTenantWrite(tx, input.organizationId, input.actorUserId, 'audio:create');
        const operation = await tx.audioAssetOperation.findUnique({
          where: {
            organizationId_idempotencyKey: {
              organizationId: input.organizationId,
              idempotencyKey: input.idempotencyKey,
            },
          },
        });
        if (
          !operation ||
          operation.state !== 'PENDING' ||
          operation.createdById !== input.actorUserId ||
          operation.requestFingerprint !== input.requestFingerprint ||
          operation.source !== input.source
        ) {
          throw audioOperationConflict();
        }

        // Validate the durable bytes before creating their metadata row. S3 has
        // already written the object before this call and is compensated by the
        // service if metadata cannot commit.
        if (input.storageBackend === 'POSTGRESQL') {
          if (!bytes) throw audioProviderUnavailable();
          if (this.sha256(bytes.body) !== input.checksumSha256) {
            throw invalidAudio('Audio checksum mismatch.');
          }
        } else if (bytes) {
          throw audioProviderUnavailable();
        }

        // The asset row satisfies the blob's tenant-scoped foreign key. Nothing
        // is visible outside this transaction until the blob is also committed.
        const asset = await tx.audioAsset.create({
          data: {
            organizationId: input.organizationId,
            id: input.id,
            createdById: input.actorUserId,
            name: input.name,
            description: input.description ?? null,
            source: input.source,
            mimeType: input.mimeType,
            storageKey: input.storageKey,
            checksumSha256: input.checksumSha256,
            byteSize: BigInt(input.byteSize),
            durationMs: input.durationMs,
            ttsProvider: input.ttsProvider,
            ttsVoice: input.ttsVoice,
            ttsCharacterCount: input.ttsCharacterCount,
            storageBackend: input.storageBackend,
          },
        });

        if (bytes) {
          await this.postgres.putObjectInTransaction(tx, {
            key: input.storageKey,
            body: bytes.body,
            contentType: bytes.contentType,
          });
        }
        await tx.audioAssetUsage.create({
          data: {
            organizationId: input.organizationId,
            assetId: input.id,
            actorUserId: input.actorUserId,
            action: input.source === 'TTS' ? 'TTS_GENERATED' : 'RECORDING_CREATED',
            byteSize: BigInt(input.byteSize),
            durationMs: input.durationMs,
            ttsCharacterCount: input.ttsCharacterCount,
          },
        });
        await tx.audioAssetOperation.update({
          where: {
            organizationId_idempotencyKey: {
              organizationId: input.organizationId,
              idempotencyKey: input.idempotencyKey,
            },
          },
          data: {
            state: 'COMPLETED',
            assetOrganizationId: input.organizationId,
            assetId: input.id,
            completedAt: new Date(),
          },
        });
        await writeMutationAudit(tx, {
          organizationId: input.organizationId,
          actorUserId: input.actorUserId,
          action: 'audio.asset.created',
          targetType: 'audio_asset',
          targetId: input.id,
          before: null,
          change: {
            source: input.source,
            description: input.description ?? null,
            mimeType: input.mimeType,
            byteSize: input.byteSize,
            durationMs: input.durationMs,
            ttsCharacterCount: input.ttsCharacterCount,
          },
          after: {
            source: input.source,
            description: input.description ?? null,
            mimeType: input.mimeType,
            byteSize: input.byteSize,
            durationMs: input.durationMs,
            ttsProvider: input.ttsProvider,
            ttsVoice: input.ttsVoice,
            ttsCharacterCount: input.ttsCharacterCount,
          },
          reasonCode: 'audio_asset_created',
        });
        if (input.source === 'TTS') {
          await writeMutationAudit(tx, {
            organizationId: input.organizationId,
            actorUserId: input.actorUserId,
            action: 'audio.tts.synthesized',
            targetType: 'audio_asset',
            targetId: input.id,
            before: null,
            change: {
              provider: input.ttsProvider,
              voice: input.ttsVoice,
              characterCount: input.ttsCharacterCount,
            },
            after: {
              source: 'TTS',
              mimeType: input.mimeType,
              byteSize: input.byteSize,
              durationMs: input.durationMs,
            },
            reasonCode: 'audio_tts_synthesized',
          });
        }
        return this.toRecord(asset, 0);
      });
    } catch (error) {
      return mutationRefused(
        this.prisma,
        {
          organizationId: input.organizationId,
          actorUserId: input.actorUserId,
          action: 'audio.asset.created',
          targetType: 'audio_asset',
          targetId: input.id,
        },
        error,
      );
    }
  }

  async failOperation(input: {
    organizationId: string;
    actorUserId: string;
    idempotencyKey: string;
  }): Promise<void> {
    try {
      await this.prisma.$transaction(async (tx) => {
        await authorizeTenantWrite(tx, input.organizationId, input.actorUserId, 'audio:create');
        const operation = await tx.audioAssetOperation.findUnique({
          where: {
            organizationId_idempotencyKey: {
              organizationId: input.organizationId,
              idempotencyKey: input.idempotencyKey,
            },
          },
        });
        if (
          !operation ||
          operation.state !== 'PENDING' ||
          operation.createdById !== input.actorUserId
        ) {
          return;
        }
        await tx.audioAssetOperation.update({
          where: {
            organizationId_idempotencyKey: {
              organizationId: input.organizationId,
              idempotencyKey: input.idempotencyKey,
            },
          },
          data: { state: 'FAILED', completedAt: new Date() },
        });
        await writeMutationAudit(tx, {
          organizationId: input.organizationId,
          actorUserId: input.actorUserId,
          action: 'audio.operation.failed',
          targetType: 'audio_asset_operation',
          targetId: operation.id,
          before: { state: 'PENDING' },
          change: { failed: true },
          after: { state: 'FAILED' },
          reasonCode: 'audio_operation_failed',
        });
      });
    } catch {
      process.stderr.write('[audio] Failed operation audit or status update unavailable.\n');
    }
  }

  async listAssets(organizationId: string): Promise<readonly AudioAssetRecord[]> {
    const rows = await this.prisma.audioAsset.findMany({
      where: { organizationId },
      include: { _count: { select: { campaigns: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    return rows.map((row) => this.toRecord(row, row._count.campaigns));
  }

  async findPlaybackTarget(
    organizationId: string,
    assetId: string,
  ): Promise<AudioAssetRecord | undefined> {
    const row = await this.prisma.audioAsset.findUnique({
      where: { organizationId_id: { organizationId, id: assetId } },
    });
    return row ? this.toRecord(row, 0) : undefined;
  }

  async recordPlaybackLink(input: {
    organizationId: string;
    actorUserId: string;
    assetId: string;
  }): Promise<void> {
    try {
      await this.prisma.$transaction(async (tx) => {
        await authorizeTenantWrite(tx, input.organizationId, input.actorUserId, 'audio:read');
        const asset = await tx.audioAsset.findUnique({
          where: { organizationId_id: { organizationId: input.organizationId, id: input.assetId } },
        });
        if (!asset) throw audioAssetNotFound();
        await tx.audioAssetUsage.create({
          data: {
            organizationId: input.organizationId,
            assetId: asset.id,
            actorUserId: input.actorUserId,
            action: 'PLAYBACK_LINK_ISSUED',
            byteSize: asset.byteSize,
            durationMs: asset.durationMs,
            ttsCharacterCount: asset.ttsCharacterCount,
          },
        });
        await writeMutationAudit(tx, {
          organizationId: input.organizationId,
          actorUserId: input.actorUserId,
          action: 'audio.asset.playback_link_issued',
          targetType: 'audio_asset',
          targetId: asset.id,
          before: null,
          change: { access: 'playback_link' },
          after: { byteSize: Number(asset.byteSize), durationMs: asset.durationMs },
          reasonCode: 'audio_playback_link_issued',
        });
      });
    } catch (error) {
      return mutationRefused(
        this.prisma,
        {
          organizationId: input.organizationId,
          actorUserId: input.actorUserId,
          action: 'audio.asset.playback_link_issued',
          targetType: 'audio_asset',
          targetId: input.assetId,
        },
        error,
      );
    }
  }

  async getQuota(organizationId: string): Promise<{
    readonly currentTotalBytes: number;
    readonly currentFileCount: number;
    readonly maxTotalBytes: number;
    readonly maxSingleFileBytes: number;
    readonly maxFiles: number;
  }> {
    const quota = await this.prisma.organizationAudioQuota.findUnique({
      where: { organizationId },
    });
    const usage = await this.prisma.audioBlob.aggregate({
      where: { organizationId },
      _sum: { byteSize: true },
      _count: { id: true },
    });
    const currentTotalBytes = Number(usage._sum.byteSize ?? 0);
    const currentFileCount = usage._count.id ?? 0;
    return {
      currentTotalBytes,
      currentFileCount,
      maxTotalBytes: quota ? Number(quota.maxTotalBytes) : 50 * 1024 * 1024,
      maxSingleFileBytes: 10 * 1024 * 1024,
      maxFiles: quota ? quota.maxFiles : 100,
    };
  }

  async deleteAsset(input: {
    organizationId: string;
    actorUserId: string;
    assetId: string;
  }): Promise<{ readonly byteSize: number; readonly storageKey: string }> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await authorizeTenantWrite(tx, input.organizationId, input.actorUserId, 'audio:delete');
        const asset = await tx.audioAsset.findUnique({
          where: { organizationId_id: { organizationId: input.organizationId, id: input.assetId } },
          include: { campaigns: { select: { id: true } } },
        });
        if (!asset) throw audioAssetNotFound();
        if (asset.campaigns.length > 0) {
          throw invalidAudio('Audio is used by one or more campaigns and cannot be deleted.');
        }

        const byteSize = Number(asset.byteSize);
        const storageKey = asset.storageKey;

        await tx.audioBlob.delete({
          where: { organizationId_assetId: { organizationId: input.organizationId, assetId: input.assetId } },
        });

        await tx.audioAsset.delete({
          where: { organizationId_id: { organizationId: input.organizationId, id: input.assetId } },
        });

        await writeMutationAudit(tx, {
          organizationId: input.organizationId,
          actorUserId: input.actorUserId,
          action: 'audio.asset.deleted',
          targetType: 'audio_asset',
          targetId: input.assetId,
          before: { name: asset.name, source: asset.source, byteSize: byteSize },
          change: { deleted: true },
          after: { name: asset.name },
          reasonCode: 'audio_asset_deleted',
        });

        return { byteSize, storageKey };
      });
    } catch (error) {
      return mutationRefused(
        this.prisma,
        {
          organizationId: input.organizationId,
          actorUserId: input.actorUserId,
          action: 'audio.asset.deleted',
          targetType: 'audio_asset',
          targetId: input.assetId,
        },
        error,
      );
    }
  }

  async updateAsset(input: {
    organizationId: string;
    actorUserId: string;
    assetId: string;
    name?: string;
    description?: string | null;
  }): Promise<AudioAssetRecord> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await authorizeTenantWrite(tx, input.organizationId, input.actorUserId, 'audio:update');
        const asset = await tx.audioAsset.findUnique({
          where: { organizationId_id: { organizationId: input.organizationId, id: input.assetId } },
        });
        if (!asset) throw audioAssetNotFound();

        const updateData: { name?: string; description?: string | null } = {};
        if (input.name !== undefined) {
          if (typeof input.name !== 'string' || input.name.trim().length < 1 || input.name.trim().length > 120 || [...input.name].some((char) => char.charCodeAt(0) < 32)) {
            throw invalidAudio('Audio name must be 1 to 120 printable characters.');
          }
          updateData.name = input.name.trim();
        }
        if (input.description !== undefined) {
          if (input.description !== null && (input.description.length > 500 || [...input.description].some((char) => char.charCodeAt(0) < 32))) {
            throw invalidAudio('Description must be 500 printable characters or fewer.');
          }
          updateData.description = input.description?.trim() || null;
        }

        if (Object.keys(updateData).length === 0) {
          return this.toRecord(asset, 0);
        }

        const before = { name: asset.name, description: asset.description };
        const updated = await tx.audioAsset.update({
          where: { organizationId_id: { organizationId: input.organizationId, id: input.assetId } },
          data: updateData,
        });

        await writeMutationAudit(tx, {
          organizationId: input.organizationId,
          actorUserId: input.actorUserId,
          action: 'audio.asset.updated',
          targetType: 'audio_asset',
          targetId: input.assetId,
          before,
          change: updateData,
          after: { name: updated.name, description: updated.description },
          reasonCode: 'audio_asset_updated',
        });

        return this.toRecord(updated, 0);
      });
    } catch (error) {
      return mutationRefused(
        this.prisma,
        {
          organizationId: input.organizationId,
          actorUserId: input.actorUserId,
          action: 'audio.asset.updated',
          targetType: 'audio_asset',
          targetId: input.assetId,
        },
        error,
      );
    }
  }

  private sha256(value: Uint8Array): string {
    return createHash('sha256').update(value).digest('hex');
  }

  private toRecord(
    row: {
      id: string;
      name: string;
      description: string | null;
      source: 'RECORDING' | 'TTS';
      mimeType: string;
      storageBackend: 'POSTGRESQL' | 'S3';
      storageKey: string;
      checksumSha256: string;
      byteSize: bigint;
      durationMs: number | null;
      ttsProvider: string | null;
      ttsVoice: string | null;
      ttsCharacterCount: number | null;
      createdAt: Date;
    },
    campaignCount: number,
  ): AudioAssetRecord {
    return {
      ...row,
      source: row.source,
      mimeType: row.mimeType as AudioAssetRecord['mimeType'],
      campaignCount,
    };
  }
}
