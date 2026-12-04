import { ConflictException } from '@nestjs/common';
import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@truevine/database';
import { DATABASE_CLIENT } from '../tokens.js';
import { authorizeTenantWrite } from '../auth/tenant-write.js';

import type { PaymentIntentStore, CreatePaymentIntentInput, PaymentIntentRecord, PaymentIntentStatus } from './payment-intents.store.js';

type PaymentTx = Pick<PrismaClient, 'paymentIntent' | 'walletEntry' | '$queryRaw'>;
type PaymentDatabase = PaymentTx & {
  $transaction<T>(work: (tx: PaymentTx) => Promise<T>): Promise<T>;
};

@Injectable()
export class PrismaPaymentIntentStore implements PaymentIntentStore {
  constructor(@Inject(DATABASE_CLIENT) private readonly prisma: PaymentDatabase) {}

  async createPending(input: CreatePaymentIntentInput): Promise<PaymentIntentRecord> {
    return this.prisma.$transaction(async (tx) => {
      // Serialize with membership changes, including retries of accepted intents.
      await authorizeTenantWrite(tx, input.organizationId, input.actorUserId, 'billing:update');
      const existing = await tx.paymentIntent.findUnique({
        where: {
          organizationId_idempotencyKey: {
            organizationId: input.organizationId,
            idempotencyKey: input.idempotencyKey,
          },
        },
      });
      if (existing) {
        if (
          existing.amountMinor !== input.amountMinor ||
          existing.currency !== input.currency ||
          existing.purpose !== input.purpose
        ) {
          throw new ConflictException({ error: {
            code: 'idempotency_conflict',
            message: 'This request identifier was already used for a different payment intent.',
          } });
        }
        return this.toRecord(existing);
      }
      const created = await tx.paymentIntent.create({
        data: {
          organizationId: input.organizationId,
          purpose: input.purpose,
          amountMinor: input.amountMinor,
          currency: input.currency,
          status: 'PENDING',
          idempotencyKey: input.idempotencyKey,
        },
      });
      return this.toRecord(created);
    });
  }

  async findById(organizationId: string, id: string): Promise<PaymentIntentRecord | null> {
    const row = await this.prisma.paymentIntent.findFirst({ where: { id, organizationId } });
    return row ? this.toRecord(row) : null;
  }

  async findByIdempotencyKey(organizationId: string, idempotencyKey: string): Promise<PaymentIntentRecord | null> {
    const row = await this.prisma.paymentIntent.findUnique({
      where: { organizationId_idempotencyKey: { organizationId, idempotencyKey } },
    });
    return row ? this.toRecord(row) : null;
  }

  async findByIdempotencyKeyGlobal(idempotencyKey: string): Promise<PaymentIntentRecord | null> {
    const row = await this.prisma.paymentIntent.findFirst({
      where: { idempotencyKey },
    });
    return row ? this.toRecord(row) : null;
  }

  async findByProviderReference(providerReference: string): Promise<PaymentIntentRecord | null> {
    const row = await this.prisma.paymentIntent.findFirst({
      where: { providerReference },
    });
    return row ? this.toRecord(row) : null;
  }

  async updateStatus(organizationId: string, id: string, status: PaymentIntentStatus): Promise<PaymentIntentRecord> {
    const updated = await this.prisma.paymentIntent.update({
      where: { id },
      data: { status },
    });
    if (updated.organizationId !== organizationId) {
      throw new Error('payment intent organization mismatch');
    }
    return this.toRecord(updated);
  }

  async updateProviderReference(
    organizationId: string,
    id: string,
    provider: string,
    environment: string,
    providerReference: string,
  ): Promise<PaymentIntentRecord> {
    const updated = await this.prisma.paymentIntent.update({
      where: { id },
      data: { provider, environment, providerReference },
    });
    if (updated.organizationId !== organizationId) {
      throw new Error('payment intent organization mismatch');
    }
    return this.toRecord(updated);
  }

  async creditWallet(
    amountMinor: bigint,
    currency: string,
    reference: string,
    paymentIntentId: string,
    organizationId: string,
  ): Promise<PaymentIntentRecord> {
    const updated = await this.prisma.walletEntry.create({
      data: {
        organizationId,
        paymentIntentId,
        amountMinor,
        currency,
        reference,
        description: 'MTN MoMo wallet top-up',
      },
    });
    const intent = await this.prisma.paymentIntent.update({
      where: { id: paymentIntentId },
      data: { status: 'SUCCEEDED' },
    });
    if (updated.organizationId !== organizationId) {
      throw new Error('wallet entry organization mismatch');
    }
    return this.toRecord(intent);
  }

  private toRecord(row: {
    id: string;
    organizationId: string;
    purpose: string;
    amountMinor: bigint;
    currency: string;
    status: string;
    idempotencyKey: string;
    provider: string | null;
    environment: string | null;
    providerReference: string | null;
    createdAt: Date;
    updatedAt: Date;
  }): PaymentIntentRecord {
    return {
      id: row.id,
      organizationId: row.organizationId,
      purpose: row.purpose,
      amountMinor: row.amountMinor,
      currency: row.currency,
      status: row.status as PaymentIntentStatus,
      idempotencyKey: row.idempotencyKey,
      provider: row.provider,
      environment: row.environment,
      providerReference: row.providerReference,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }
}
