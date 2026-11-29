import { createHash } from 'node:crypto';

import { Injectable, Inject } from '@nestjs/common';
import { MAX_AUDIO_BYTES } from '@truevine/audio';
import { AuthError } from '@truevine/auth';
import { DATABASE_CLIENT } from '../../tokens.js';
import type { PrismaClient } from '@truevine/database';
import { TenantWriteSql } from '../../auth/tenant-write.js';

export const DEFAULT_AUDIO_TOTAL_BYTES = 50 * 1024 * 1024;
export const DEFAULT_AUDIO_MAX_FILES = 100;

export interface QuotaState {
  currentTotalBytes: number;
  currentFileCount: number;
  maxTotalBytes: number;
  maxSingleFileBytes: number;
  maxFiles: number;
}

/** Quota refusals are client-facing auth errors, not unhandled 500s. */
export class AudioQuotaExceededError extends AuthError {
  constructor(message: string) {
    super('audio_quota_exceeded', message, 413);
    this.name = 'AudioQuotaExceededError';
  }
}

export type QuotaTx = Pick<
  PrismaClient,
  'audioBlob' | 'organizationAudioQuota' | '$executeRaw'
> &
  TenantWriteSql;

@Injectable()
export class AudioQuotaGuard {
  constructor(@Inject(DATABASE_CLIENT) private readonly prisma: PrismaClient) {}

  async assertQuota(
    organizationId: string,
    newFileBytes: number,
    assetId: string,
  ): Promise<void> {
    await this.prisma.$transaction((tx) =>
      this.assertQuotaInTx(tx as QuotaTx, organizationId, newFileBytes, assetId),
    );
  }

  /**
   * Checks quota inside the caller's transaction. Audio creation needs the
   * quota decision, asset metadata and byte blob to commit or roll back together.
   */
  async assertQuotaInTx(
    tx: QuotaTx,
    organizationId: string,
    newFileBytes: number,
    assetId: string,
  ): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${this.quotaLockKey(organizationId)})`;

    const quota = await this.getQuota(tx, organizationId);
    const existingBlob = await tx.audioBlob.findUnique({
      where: { organizationId_assetId: { organizationId, assetId } },
      select: { byteSize: true },
    });
    const existingBlobBytes = existingBlob ? Number(existingBlob.byteSize) : 0;
    const deltaBytes = existingBlob ? newFileBytes - existingBlobBytes : newFileBytes;

    const usage = await tx.audioBlob.aggregate({
      where: { organizationId },
      _sum: { byteSize: true },
      _count: { id: true },
    });
    const currentTotalBytes = Number(usage._sum.byteSize ?? 0);
    const currentFileCount = usage._count.id ?? 0;

    if (newFileBytes > Number(quota.maxSingleFileBytes)) {
      throw new AudioQuotaExceededError(
        `File size ${newFileBytes} exceeds the limit for this organization.`,
      );
    }
    if (currentTotalBytes + deltaBytes > Number(quota.maxTotalBytes)) {
      throw new AudioQuotaExceededError('The organization audio storage quota is full.');
    }
    const finalFileCount = existingBlob ? currentFileCount : currentFileCount + 1;
    if (finalFileCount > quota.maxFiles) {
      throw new AudioQuotaExceededError('The organization audio file quota is full.');
    }
  }

  private getQuota(tx: QuotaTx, organizationId: string) {
    return tx.organizationAudioQuota.findUnique({
      where: { organizationId },
    }).then((q) => q ?? {
      maxTotalBytes: BigInt(DEFAULT_AUDIO_TOTAL_BYTES),
      maxSingleFileBytes: BigInt(MAX_AUDIO_BYTES),
      maxFiles: DEFAULT_AUDIO_MAX_FILES,
    });
  }

  private quotaLockKey(organizationId: string): number {
    // Deterministic hash of org UUID to 32-bit int for pg_advisory_xact_lock.
    return createHash('md5').update(organizationId).digest().readInt32BE(0);
  }
}
