import { randomUUID, createHash } from 'node:crypto';

import { Injectable, Inject } from '@nestjs/common';

import { AudioQuotaGuard, type QuotaTx } from '../quota/quota-guard.js';
import { DATABASE_CLIENT } from '../../tokens.js';
import type { PrismaClient } from '@truevine/database';
import type { AudioObjectStore, AudioMimeType } from '@truevine/audio';

export interface PutObjectInput {
  readonly key: string;
  readonly body: Uint8Array;
  readonly contentType: AudioMimeType;
}

@Injectable()
export class PostgresqlAudioStorage implements AudioObjectStore {
  readonly backend = 'POSTGRESQL' as const;

  constructor(
    @Inject(DATABASE_CLIENT) private readonly prisma: PrismaClient,
    @Inject(AudioQuotaGuard) private readonly quota: AudioQuotaGuard,
  ) {}

  async putObject(input: PutObjectInput): Promise<void> {
    await this.prisma.$transaction((tx) => this.putObjectInTransaction(tx as QuotaTx, input));
  }

  /**
   * Writes the blob inside the caller's transaction so audio metadata and bytes
   * cannot be committed separately.
   */
  async putObjectInTransaction(tx: QuotaTx, { key, body, contentType }: PutObjectInput): Promise<void> {
    const { organizationId, assetId } = this.parseKey(key);
    await this.quota.assertQuotaInTx(tx, organizationId, body.byteLength, assetId);
    await tx.audioBlob.upsert({
      where: { organizationId_assetId: { organizationId, assetId } },
      create: {
        organizationId,
        id: randomUUID(),
        assetId,
        content: body as Uint8Array<ArrayBuffer>,
        contentType,
        byteSize: BigInt(body.byteLength),
        checksumSha256: createHash('sha256').update(body).digest('hex'),
      },
      update: {
        content: body as Uint8Array<ArrayBuffer>,
        contentType,
        byteSize: BigInt(body.byteLength),
        checksumSha256: createHash('sha256').update(body).digest('hex'),
      },
    });
  }

  async getObject(key: string): Promise<{ body: Uint8Array; contentType: AudioMimeType }> {
    const { organizationId, assetId } = this.parseKey(key);

    const blob = await this.prisma.audioBlob.findUnique({
      where: { organizationId_assetId: { organizationId, assetId } },
    });

    if (!blob) throw new Error('Object not found');
    return { body: blob.content, contentType: blob.contentType as AudioMimeType };
  }

  async deleteObject(key: string): Promise<void> {
    const { organizationId, assetId } = this.parseKey(key);

    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${this.quotaLockKey(organizationId)})`;

      const existingBlob = await tx.audioBlob.findUnique({
        where: { organizationId_assetId: { organizationId, assetId } },
        select: { byteSize: true },
      });
      if (!existingBlob) return; // Idempotent: already deleted.

      await tx.audioBlob.delete({
        where: { organizationId_assetId: { organizationId, assetId } },
      });
      await tx.audioAsset.update({
        where: { organizationId_id: { organizationId, id: assetId } },
        data: { storageBackend: 'POSTGRESQL' },
      });
    });
  }

  async createPlaybackUrl(key: string): Promise<string> {
    const { organizationId, assetId } = this.parseKey(key);
    return `/organizations/${organizationId}/audio-assets/${assetId}/content`;
  }

  async close(): Promise<void> {
    // No persistent connections to close for PostgreSQL.
  }

  private parseKey(key: string): { organizationId: string; assetId: string } {
    const parts = key.split('/');
    const organizationId = parts[0]!;
    // Keys are `organizationId/audio/<assetId>.<ext>`; only the final segment
    // identifies the blob, the `audio` segment is a directory.
    const fileName = parts[parts.length - 1]!;
    const assetId = fileName.replace(/\.[^.]+$/, '');
    return { organizationId, assetId };
  }

  private quotaLockKey(organizationId: string): number {
    return createHash('md5').update(organizationId).digest().readInt32BE(0);
  }
}
