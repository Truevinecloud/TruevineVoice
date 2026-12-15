import { ConflictException } from '@nestjs/common';
import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@truevine/database';
import { DATABASE_CLIENT } from '../tokens.js';
import { authorizeTenantWrite } from '../auth/tenant-write.js';

import type {
  CreatePaymentIntentInput,
  PaymentAttemptStatus,
  PaymentIntentRecord,
  PaymentIntentStatus,
  PaymentIntentStore,
  ProviderObservationInput,
  ReconciliationClaimInput,
  VerifiedSettlementInput,
  VerifiedSettlementResult,
} from './payment-intents.store.js';

type PaymentTx = Pick<
  PrismaClient,
  'paymentIntent' | 'walletEntry' | 'paymentAttempt' | 'paymentProviderEvent' | '$queryRaw'
>;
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
      where: { organizationId_id: { organizationId, id } },
      data: { status },
    });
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
      where: { organizationId_id: { organizationId, id } },
      data: { provider, environment, providerReference },
    });
    return this.toRecord(updated);
  }

  async ensureProviderReference(
    organizationId: string,
    id: string,
    provider: string,
    environment: string,
    providerReference: string,
  ): Promise<{ readonly intent: PaymentIntentRecord; readonly created: boolean }> {
    return this.prisma.$transaction(async (tx) => {
      // Prisma's updateMany cannot express "only when provider_reference IS
      // NULL" while returning the existing row. Lock the intent first so two
      // concurrent retries cannot allocate two MTN references.
      await tx.$queryRaw`
        SELECT 1
        FROM payment_intents
        WHERE organization_id = ${organizationId}::uuid
          AND id = ${id}::uuid
        FOR UPDATE
      `;
      const current = await tx.paymentIntent.findUnique({
        where: { organizationId_id: { organizationId, id } },
      });
      if (!current) throw new ConflictException({
        error: { code: 'payment_intent_not_found', message: 'Payment intent not found.' },
      });
      if (current.providerReference !== null) {
        return { intent: this.toRecord(current), created: false };
      }
      const updated = await tx.paymentIntent.update({
        where: { organizationId_id: { organizationId, id } },
        data: { provider, environment, providerReference },
      });
      return { intent: this.toRecord(updated), created: true };
    });
  }

  async recordAttempt(input: {
    readonly organizationId: string;
    readonly paymentIntentId: string;
    readonly provider: string;
    readonly environment: string;
    readonly providerReference: string | null;
    readonly status: PaymentAttemptStatus;
    readonly requestFingerprint: string;
  }): Promise<number> {
    return this.prisma.$transaction(async (tx) => {
      await tx.paymentIntent.update({
        where: {
          organizationId_id: {
            organizationId: input.organizationId,
            id: input.paymentIntentId,
          },
        },
        data: { updatedAt: new Date() },
      });

      if (input.providerReference !== null) {
        const existing = await tx.paymentAttempt.findFirst({
          where: {
            organizationId: input.organizationId,
            paymentIntentId: input.paymentIntentId,
            provider: input.provider,
            environment: input.environment,
            providerReference: input.providerReference,
          },
          select: { attemptNo: true },
        });
        if (existing) return existing.attemptNo;
      }

      const last = await tx.paymentAttempt.findFirst({
        where: {
          organizationId: input.organizationId,
          paymentIntentId: input.paymentIntentId,
        },
        orderBy: { attemptNo: 'desc' },
        select: { attemptNo: true },
      });
      const attemptNo = (last?.attemptNo ?? 0) + 1;
      await tx.paymentAttempt.create({
        data: {
          id: randomUUID(),
          paymentIntentId: input.paymentIntentId,
          organizationId: input.organizationId,
          attemptNo,
          provider: input.provider,
          environment: input.environment,
          providerReference: input.providerReference,
          status: input.status,
          requestFingerprint: input.requestFingerprint,
          createdAt: new Date(),
        },
      });
      return attemptNo;
    });
  }

  async findAttemptFingerprint(
    organizationId: string,
    paymentIntentId: string,
  ): Promise<string | null> {
    const attempt = await this.prisma.paymentAttempt.findFirst({
      where: { organizationId, paymentIntentId, providerReference: { not: null } },
      orderBy: { attemptNo: 'asc' },
      select: { requestFingerprint: true },
    });
    return attempt?.requestFingerprint ?? null;
  }

  async recordProviderObservation(input: ProviderObservationInput): Promise<PaymentIntentRecord> {
    return this.prisma.$transaction(async (tx) => {
      const intent = await tx.paymentIntent.update({
        where: {
          organizationId_id: {
            organizationId: input.organizationId,
            id: input.paymentIntentId,
          },
        },
        data: { updatedAt: new Date() },
      });

      const event = await tx.paymentProviderEvent.findUnique({
        where: {
          provider_environment_providerEventId: {
            provider: input.provider,
            environment: input.environment,
            providerEventId: input.providerEventId,
          },
        },
      });
      if (event && event.paymentIntentId !== null && event.paymentIntentId !== input.paymentIntentId) {
        throw new ConflictException({
          error: { code: 'provider_event_conflict', message: 'Provider evidence belongs to another payment.' },
        });
      }

      const eventData = {
        provider: input.provider,
        environment: input.environment,
        providerEventId: input.providerEventId,
        status: input.status,
        verified: true,
        payloadRedacted: input.payloadRedacted as Prisma.InputJsonValue,
        organizationId: input.organizationId,
        paymentIntentId: input.paymentIntentId,
      };
      if (event) {
        await tx.paymentProviderEvent.update({
          where: { id: event.id },
          data: {
            status: event.status === 'SUCCESSFUL' ? event.status : eventData.status,
            verified: true,
            organizationId: input.organizationId,
            paymentIntentId: input.paymentIntentId,
            payloadRedacted: event.payloadRedacted ?? eventData.payloadRedacted,
          },
        });
      } else {
        await tx.paymentProviderEvent.create({
          data: { id: randomUUID(), ...eventData, receivedAt: new Date() },
        });
      }

      const nextStatus =
        intent.status === 'SUCCEEDED' ? 'SUCCEEDED' : input.nextIntentStatus;
      const updated =
        nextStatus === intent.status
          ? intent
          : await tx.paymentIntent.update({
              where: {
                organizationId_id: {
                  organizationId: input.organizationId,
                  id: input.paymentIntentId,
                },
              },
              data: { status: nextStatus, updatedAt: new Date() },
            });

      if (input.attemptNo !== undefined) {
        await tx.paymentAttempt.updateMany({
          where: {
            organizationId: input.organizationId,
            paymentIntentId: input.paymentIntentId,
            attemptNo: input.attemptNo,
          },
          data: {
            status: input.status === 'FAILED' ? 'FAILED' : 'RECONCILIATION_ATTEMPT',
            completedAt: new Date(),
          },
        });
      } else {
        const last = await tx.paymentAttempt.findFirst({
          where: {
            organizationId: input.organizationId,
            paymentIntentId: input.paymentIntentId,
          },
          orderBy: { attemptNo: 'desc' },
          select: { attemptNo: true },
        });
        await tx.paymentAttempt.create({
          data: {
            id: randomUUID(),
            paymentIntentId: input.paymentIntentId,
            organizationId: input.organizationId,
            attemptNo: (last?.attemptNo ?? 0) + 1,
            provider: input.provider,
            environment: input.environment,
            providerReference: null,
            status: input.status === 'FAILED' ? 'FAILED' : 'RECONCILIATION_ATTEMPT',
            requestFingerprint: input.requestFingerprint,
            createdAt: new Date(),
            completedAt: new Date(),
          },
        });
      }
      return this.toRecord(updated);
    });
  }

  async settleVerified(input: VerifiedSettlementInput): Promise<VerifiedSettlementResult> {
    return this.prisma.$transaction(async (tx) => {
      const intent = await tx.paymentIntent.update({
        where: {
          organizationId_id: {
            organizationId: input.organizationId,
            id: input.paymentIntentId,
          },
        },
        data: { updatedAt: new Date() },
      });
      if (
        intent.purpose !== 'WALLET_TOP_UP' ||
        intent.amountMinor !== input.amountMinor ||
        intent.currency !== input.currency ||
        intent.provider !== input.provider ||
        intent.environment !== input.environment ||
        intent.providerReference !== input.providerReference
      ) {
        throw new ConflictException({
          error: {
            code: 'payment_credit_mismatch',
            message: 'Verified provider evidence does not match the payment intent.',
          },
        });
      }

      const event = await tx.paymentProviderEvent.findUnique({
        where: {
          provider_environment_providerEventId: {
            provider: input.provider,
            environment: input.environment,
            providerEventId: input.providerEventId,
          },
        },
      });
      if (event && event.paymentIntentId !== null && event.paymentIntentId !== input.paymentIntentId) {
        throw new ConflictException({
          error: { code: 'provider_event_conflict', message: 'Provider evidence belongs to another payment.' },
        });
      }

      const reference =
        input.reference ??
        `payment-topup:${input.provider}:${input.environment}:${input.providerReference}`;
      const existing = await tx.walletEntry.findUnique({
        where: {
          organizationId_paymentIntentId: {
            organizationId: input.organizationId,
            paymentIntentId: input.paymentIntentId,
          },
        },
        select: { id: true, amountMinor: true, currency: true, reference: true },
      });
      if (existing) {
        if (
          existing.amountMinor !== input.amountMinor ||
          existing.currency !== input.currency ||
          existing.reference !== reference
        ) {
          throw new ConflictException({
            error: {
              code: 'payment_credit_mismatch',
              message: 'Existing wallet credit does not match the verified payment.',
            },
          });
        }
        if (event) {
          await tx.paymentProviderEvent.update({
            where: { id: event.id },
            data: { verified: true, status: 'SUCCESSFUL' },
          });
        } else {
          await tx.paymentProviderEvent.create({
            data: {
              id: randomUUID(),
              provider: input.provider,
              environment: input.environment,
              providerEventId: input.providerEventId,
              status: 'SUCCESSFUL',
              verified: true,
              organizationId: input.organizationId,
              paymentIntentId: input.paymentIntentId,
              payloadRedacted: input.payloadRedacted as Prisma.InputJsonValue,
              receivedAt: new Date(),
            },
          });
        }
        const succeeded =
          intent.status === 'SUCCEEDED'
            ? intent
            : await tx.paymentIntent.update({
                where: {
                  organizationId_id: {
                    organizationId: input.organizationId,
                    id: input.paymentIntentId,
                  },
                },
                data: { status: 'SUCCEEDED', updatedAt: new Date() },
              });
        return {
          outcome: 'ALREADY_RECONCILED',
          intent: this.toRecord(succeeded),
          walletEntryId: existing.id,
        };
      }

      if (event) {
        await tx.paymentProviderEvent.update({
          where: { id: event.id },
          data: {
            status: 'SUCCESSFUL',
            verified: true,
            organizationId: input.organizationId,
            paymentIntentId: input.paymentIntentId,
            payloadRedacted: event.payloadRedacted ?? (input.payloadRedacted as Prisma.InputJsonValue),
          },
        });
      } else {
        await tx.paymentProviderEvent.create({
          data: {
            id: randomUUID(),
            provider: input.provider,
            environment: input.environment,
            providerEventId: input.providerEventId,
            status: 'SUCCESSFUL',
            verified: true,
            organizationId: input.organizationId,
            paymentIntentId: input.paymentIntentId,
            payloadRedacted: input.payloadRedacted as Prisma.InputJsonValue,
            receivedAt: new Date(),
          },
        });
      }

      const attemptNo = input.attemptNo ?? (await this.nextAttemptNo(tx, input));
      if (input.attemptNo !== undefined) {
        await tx.paymentAttempt.updateMany({
          where: {
            organizationId: input.organizationId,
            paymentIntentId: input.paymentIntentId,
            attemptNo: input.attemptNo,
          },
          data: { status: 'SUCCEEDED', completedAt: new Date() },
        });
      } else {
        await tx.paymentAttempt.create({
          data: {
            id: randomUUID(),
            paymentIntentId: input.paymentIntentId,
            organizationId: input.organizationId,
            attemptNo,
            provider: input.provider,
            environment: input.environment,
            providerReference: null,
            status: 'SUCCEEDED',
            requestFingerprint: input.requestFingerprint,
            createdAt: new Date(),
            completedAt: new Date(),
          },
        });
      }

      const walletEntry = await tx.walletEntry.create({
        data: {
          organizationId: input.organizationId,
          paymentIntentId: input.paymentIntentId,
          amountMinor: input.amountMinor,
          currency: input.currency,
          reference,
          description: 'Verified mobile-money wallet top-up',
        },
        select: { id: true },
      });
      const succeeded = await tx.paymentIntent.update({
        where: {
          organizationId_id: {
            organizationId: input.organizationId,
            id: input.paymentIntentId,
          },
        },
        data: { status: 'SUCCEEDED', updatedAt: new Date() },
      });
      return {
        outcome: 'CREDITED',
        intent: this.toRecord(succeeded),
        walletEntryId: walletEntry.id,
      };
    });
  }

  async claimReconciliationAttempt(
    input: ReconciliationClaimInput,
  ): Promise<{ claimed: boolean; attemptNo: number | null }> {
    return this.prisma.$transaction(async (tx) => {
      await tx.paymentIntent.update({
        where: {
          organizationId_id: {
            organizationId: input.organizationId,
            id: input.paymentIntentId,
          },
        },
        data: { updatedAt: new Date() },
      });
      const activeSince = new Date(Date.now() - 5 * 60_000);
      const active = await tx.paymentAttempt.findFirst({
        where: {
          organizationId: input.organizationId,
          paymentIntentId: input.paymentIntentId,
          status: 'RECONCILIATION_IN_PROGRESS',
          createdAt: { gte: activeSince },
        },
        select: { attemptNo: true },
      });
      if (active) return { claimed: false, attemptNo: active.attemptNo };

      const last = await tx.paymentAttempt.findFirst({
        where: {
          organizationId: input.organizationId,
          paymentIntentId: input.paymentIntentId,
        },
        orderBy: { attemptNo: 'desc' },
        select: { attemptNo: true },
      });
      const attemptNo = (last?.attemptNo ?? 0) + 1;
      if (attemptNo > input.maxAttempts) return { claimed: false, attemptNo: null };
      await tx.paymentAttempt.create({
        data: {
          id: randomUUID(),
          paymentIntentId: input.paymentIntentId,
          organizationId: input.organizationId,
          attemptNo,
          provider: input.provider,
          environment: input.environment,
          providerReference: null,
          status: 'RECONCILIATION_IN_PROGRESS',
          requestFingerprint: input.requestFingerprint,
          createdAt: new Date(),
        },
      });
      return { claimed: true, attemptNo };
    });
  }

  async completeReconciliationAttempt(
    organizationId: string,
    paymentIntentId: string,
    attemptNo: number,
    status: PaymentAttemptStatus,
  ): Promise<void> {
    await this.prisma.paymentAttempt.updateMany({
      where: { organizationId, paymentIntentId, attemptNo },
      data: { status, completedAt: new Date() },
    });
  }

  private async nextAttemptNo(
    tx: PaymentTx,
    input: Pick<VerifiedSettlementInput, 'organizationId' | 'paymentIntentId'>,
  ): Promise<number> {
    const last = await tx.paymentAttempt.findFirst({
      where: {
        organizationId: input.organizationId,
        paymentIntentId: input.paymentIntentId,
      },
      orderBy: { attemptNo: 'desc' },
      select: { attemptNo: true },
    });
    return (last?.attemptNo ?? 0) + 1;
  }

  async creditWallet(
    amountMinor: bigint,
    currency: string,
    reference: string,
    paymentIntentId: string,
    organizationId: string,
  ): Promise<PaymentIntentRecord> {
    return this.prisma.$transaction(async (tx) => {
      // Lock the intent row before checking for an existing credit. This
      // serializes concurrent callbacks/reconciliation attempts for the same
      // payment intent, so the unique ledger key is a final invariant rather
      // than the only duplicate-prevention mechanism.
      const intent = await tx.paymentIntent.update({
        where: { organizationId_id: { organizationId, id: paymentIntentId } },
        data: { updatedAt: new Date() },
      });
      if (intent.purpose !== 'WALLET_TOP_UP' || intent.amountMinor !== amountMinor || intent.currency !== currency) {
        throw new ConflictException({
          error: { code: 'payment_credit_mismatch', message: 'Payment intent cannot credit this wallet.' },
        });
      }
      const existing = await tx.walletEntry.findUnique({
        where: {
          organizationId_paymentIntentId: {
            organizationId,
            paymentIntentId,
          },
        },
      });
      if (existing) {
        if (existing.amountMinor !== amountMinor || existing.currency !== currency) {
          throw new ConflictException({
            error: { code: 'payment_credit_mismatch', message: 'Existing wallet credit does not match the payment.' },
          });
        }
        const succeeded = await tx.paymentIntent.update({
          where: { organizationId_id: { organizationId, id: paymentIntentId } },
          data: { status: 'SUCCEEDED' },
        });
        return this.toRecord(succeeded);
      }
      await tx.walletEntry.create({
        data: {
          organizationId,
          paymentIntentId,
          amountMinor,
          currency,
          reference,
          description: 'Verified mobile-money wallet top-up',
        },
      });
      const succeeded = await tx.paymentIntent.update({
        where: { organizationId_id: { organizationId, id: paymentIntentId } },
        data: { status: 'SUCCEEDED' },
      });
      return this.toRecord(succeeded);
    });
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
