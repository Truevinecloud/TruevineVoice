import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import type { PrismaClient } from '@truevine/database';

import { DATABASE_CLIENT } from '../tokens.js';
import type { PaymentIntentRecord, PaymentIntentStatus } from './payment-intents.store.js';
import { PAYMENT_INTENT_STORE } from './payment-intents.tokens.js';
import type { PaymentIntentStore } from './payment-intents.store.js';
import type { PaymentProvider, PaymentProviderEnvironment } from './payment-provider.contracts.js';
import { PaymentCredentialDecryptionError, type CredentialCipher } from './credential-cipher.js';
import { MtnMomoClient, type MtnMomoCredentials } from './mtn-momo.client.js';
import type { PaymentProviderConfigurationRecord, PaymentProviderStore } from './payment-providers.store.js';
import { PAYMENT_CREDENTIAL_CIPHER, PAYMENT_PROVIDER_STORE } from './tokens.js';

const MTN_PROVIDER = 'MTN_MOMO' as const;
const SANDBOX_ENVIRONMENT = 'SANDBOX' as const;

const MAX_RECONCILIATION_ATTEMPTS = 5;
const SCAN_INTERVAL_MS = 30_000;

interface MtnCredentialsResolved {
  subscriptionKey: string;
  apiUser: string;
  apiKey: string;
}

interface ReconcilableIntent extends PaymentIntentRecord {
  attemptCount: number;
}

@Injectable()
export class MtnReconciliationWorker implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(MtnReconciliationWorker.name);
  private timer?: NodeJS.Timeout;
  private scan?: Promise<void> | undefined;

  constructor(
    @Inject(PAYMENT_INTENT_STORE) private readonly paymentIntents: PaymentIntentStore,
    @Inject(PAYMENT_PROVIDER_STORE) private readonly providerStore: PaymentProviderStore,
    @Inject(PAYMENT_CREDENTIAL_CIPHER) private readonly cipher: CredentialCipher,
    @Inject(DATABASE_CLIENT) private readonly prisma: PrismaClient,
    private readonly mtnClient: MtnMomoClient,
  ) {}

  onApplicationBootstrap(): void {
    const dispatch = (): void => {
      if (this.scan) return;
      this.scan = this.reconcilePending()
        .catch((error) => {
          this.logger.warn('mtn_reconciliation_scan_failed', { message: String(error) });
        })
        .finally(() => {
          this.scan = undefined;
        });
    };

    this.timer = setInterval(dispatch, SCAN_INTERVAL_MS);
    this.timer.unref?.();
    dispatch();
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    try {
      await this.scan;
    } catch {
      this.logger.warn('mtn_reconciliation_shutdown_failed');
    }
  }

  async reconcilePending(): Promise<void> {
    const intents = await this.findReconcilableIntents();
    if (intents.length === 0) return;

    this.logger.log('mtn_reconciliation_scan_started', { count: intents.length });

    for (const intent of intents) {
      try {
        await this.reconcileOne(intent);
      } catch (error) {
        this.logger.warn('mtn_reconciliation_item_failed', {
          intentId: intent.id,
          message: String(error),
        });
      }
    }
  }

  private async findReconcilableIntents(): Promise<ReconcilableIntent[]> {
    const rows = await this.prisma.$queryRaw<ReconcilableIntent[]>`
      SELECT
        pi.id::text,
        pi.organization_id::text,
        pi.purpose,
        pi.amount_minor::bigint,
        pi.currency,
        pi.status::text,
        pi.idempotency_key::text,
        pi.provider,
        pi.environment,
        pi.provider_reference::text,
        pi.created_at,
        pi.updated_at,
        COUNT(pa.id) AS attempt_count
      FROM payment_intents pi
      LEFT JOIN payment_attempts pa ON pa.payment_intent_id = pi.id AND pa.organization_id = pi.organization_id
      WHERE pi.provider = ${MTN_PROVIDER}
        AND pi.environment = ${SANDBOX_ENVIRONMENT}
        AND pi.status IN ('PENDING', 'INITIATED', 'VERIFYING', 'RECONCILIATION_REQUIRED')
      GROUP BY pi.id, pi.organization_id, pi.purpose, pi.amount_minor, pi.currency, pi.status,
               pi.idempotency_key, pi.provider, pi.environment, pi.provider_reference,
               pi.created_at, pi.updated_at
      HAVING COUNT(pa.id) < ${MAX_RECONCILIATION_ATTEMPTS}
      ORDER BY pi.created_at ASC
      LIMIT 50
    `;

    return rows.map((row) => ({
      ...row,
      attemptCount: Number(row.attemptCount),
    }));
  }

  private async reconcileOne(intent: ReconcilableIntent): Promise<void> {
    if (!intent.providerReference) {
      // No provider reference means the Request to Pay was never submitted.
      // Mark as FAILED since we can't reconcile without it.
      await this.paymentIntents.updateStatus(intent.organizationId, intent.id, 'FAILED');
      return;
    }

    // Get MTN credentials
    const config = await this.providerStore.find(MTN_PROVIDER, SANDBOX_ENVIRONMENT);
    if (!config || !config.credentialsCiphertext || config.credentialFields.length === 0) {
      // Provider not configured - leave for next scan
      return;
    }

    let credentials: MtnCredentialsResolved;
    try {
      const decrypted = this.cipher.decrypt(MTN_PROVIDER, SANDBOX_ENVIRONMENT, config.credentialsCiphertext);
      credentials = {
        subscriptionKey: decrypted['subscriptionKey'] ?? '',
        apiUser: decrypted['apiUser'] ?? '',
        apiKey: decrypted['apiKey'] ?? '',
      };
    } catch {
      return;
    }

    let accessToken: string;
    try {
      const token = await this.mtnClient.getAccessToken(credentials);
      accessToken = token.accessToken;
    } catch {
      return;
    }

    // Query MTN transaction status
    let mtnStatus: { status: string; amount: string; currency: string };
    try {
      mtnStatus = await this.mtnClient.getTransactionStatus(
        credentials,
        accessToken,
        intent.providerReference,
      );
    } catch {
      // Transient failure - leave for next scan, attempt will be counted
      await this.recordAttempt(intent);
      return;
    }

    // Verify amount and currency
    const amountVerified = mtnStatus.amount === intent.amountMinor.toString();
    const currencyVerified = mtnStatus.currency === intent.currency;

    if (!amountVerified || !currencyVerified) {
      await this.paymentIntents.updateStatus(intent.organizationId, intent.id, 'RECONCILIATION_REQUIRED');
      await this.recordAttempt(intent);
      return;
    }

    const mtmStatus = mtnStatus.status as 'SUCCESSFUL' | 'FAILED' | 'PENDING';

    if (mtmStatus === 'SUCCESSFUL') {
      // Credit wallet (idempotent via unique constraint on payment_intent_id)
      const existingCredit = await this.prisma.walletEntry.findUnique({
        where: {
          organizationId_paymentIntentId: {
            organizationId: intent.organizationId,
            paymentIntentId: intent.id,
          },
        },
      });

      if (!existingCredit) {
        await this.prisma.$transaction(async (tx) => {
          const creditCheck = await tx.walletEntry.findUnique({
            where: {
              organizationId_paymentIntentId: {
                organizationId: intent.organizationId,
                paymentIntentId: intent.id,
              },
            },
          });
          if (creditCheck) return;

          await tx.walletEntry.create({
            data: {
              organizationId: intent.organizationId,
              amountMinor: intent.amountMinor,
              currency: intent.currency,
              reference: `payment-topup:${intent.id}`,
              description: 'MTN Mobile Money wallet top-up (reconciliation)',
              paymentIntentId: intent.id,
            },
          });

          await tx.paymentProviderEvent.updateMany({
            where: {
              provider: MTN_PROVIDER,
              environment: SANDBOX_ENVIRONMENT,
              providerEventId: intent.providerReference,
              paymentIntentId: intent.id,
            },
            data: { verified: true },
          });
        });
      }

      await this.paymentIntents.updateStatus(intent.organizationId, intent.id, 'SUCCEEDED');
      await this.recordAttempt(intent, 'SUCCEEDED');
    } else if (mtmStatus === 'FAILED') {
      await this.paymentIntents.updateStatus(intent.organizationId, intent.id, 'FAILED');
      await this.recordAttempt(intent, 'FAILED');
    } else {
      // PENDING - record attempt and leave for next scan
      await this.paymentIntents.updateStatus(intent.organizationId, intent.id, 'VERIFYING');
      await this.recordAttempt(intent);
    }
  }

  private async recordAttempt(
    intent: ReconcilableIntent,
    status: string = 'RECONCILIATION_ATTEMPT',
  ): Promise<void> {
    const [next] = await this.prisma.$queryRaw<Array<{ attempt_no: number }>>`
      SELECT COALESCE(MAX(attempt_no), 0) + 1 AS attempt_no
      FROM payment_attempts
      WHERE organization_id = ${intent.organizationId}::uuid
        AND payment_intent_id = ${intent.id}::uuid`;
    await this.prisma.paymentAttempt.create({
      data: {
        paymentIntentId: intent.id,
        organizationId: intent.organizationId,
        attemptNo: next?.attempt_no ?? 1,
        provider: MTN_PROVIDER,
        environment: SANDBOX_ENVIRONMENT,
        providerReference: intent.providerReference ?? null,
        status,
        requestFingerprint: `reconciliation:${intent.id}`,
        createdAt: new Date(),
        completedAt: new Date(),
      },
    });
  }
}
