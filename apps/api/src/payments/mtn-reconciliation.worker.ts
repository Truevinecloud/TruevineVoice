import {
  Inject,
  Injectable,
  Logger,
  Optional,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { PrismaClient } from '@truevine/database';

import { DATABASE_CLIENT } from '../tokens.js';
import type { PaymentIntentRecord, PaymentIntentStore } from './payment-intents.store.js';
import { PAYMENT_INTENT_STORE } from './payment-intents.tokens.js';
import type { CredentialCipher } from './credential-cipher.js';
import { MtnMomoClient } from './mtn-momo.client.js';
import type { PaymentProviderStore } from './payment-providers.store.js';
import { PAYMENT_CREDENTIAL_CIPHER, PAYMENT_PROVIDER_STORE } from './tokens.js';
import { hasUsableMtnCredentials } from './mtn-provider-resolution.js';
import {
  isPaymentEnvironment,
  type PaymentProviderEnvironment,
} from './payment-provider.contracts.js';
import { APP_CONFIG } from '../config/app-config.module.js';
import type { ApiConfig } from '../config/api.config.js';
import { isMtnSandboxOrganizationAllowed } from './mtn-sandbox-policy.js';

const MTN_PROVIDER = 'MTN_MOMO' as const;
const MAX_RECONCILIATION_ATTEMPTS = 5;
const SCAN_INTERVAL_MS = 30_000;

interface MtnCredentialsResolved {
  readonly subscriptionKey: string;
  readonly apiUser: string;
  readonly apiKey: string;
}

export interface ReconcilableIntent extends PaymentIntentRecord {
  attemptCount: number;
}

@Injectable()
export class MtnReconciliationWorker implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(MtnReconciliationWorker.name);
  private timer?: NodeJS.Timeout;
  private scan?: Promise<void>;

  constructor(
    @Inject(PAYMENT_INTENT_STORE) private readonly paymentIntents: PaymentIntentStore,
    @Inject(PAYMENT_PROVIDER_STORE) private readonly providerStore: PaymentProviderStore,
    @Inject(PAYMENT_CREDENTIAL_CIPHER) private readonly cipher: CredentialCipher,
    @Inject(DATABASE_CLIENT) private readonly prisma: PrismaClient,
    @Inject(MtnMomoClient) private readonly mtnClient: MtnMomoClient,
    @Optional() @Inject(APP_CONFIG) private readonly config?: ApiConfig,
  ) {}

  onApplicationBootstrap(): void {
    const dispatch = (): void => {
      if (this.scan) return;
      this.scan = this.reconcilePending()
        .catch((error) => {
          this.logger.warn('mtn_reconciliation_scan_failed', {
            message: error instanceof Error ? error.message : 'unknown',
          });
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

    for (const intent of intents) {
      try {
        // Exponential backoff is derived from durable attempts and updatedAt,
        // so restarting a process cannot reset the retry horizon.
        if (this.notDue(intent)) continue;
        await this.reconcileOne(intent);
      } catch (error) {
        this.logger.warn('mtn_reconciliation_item_failed', {
          intentId: intent.id,
          message: error instanceof Error ? error.message : 'unknown',
        });
      }
    }
  }

  private notDue(intent: ReconcilableIntent): boolean {
    if (intent.attemptCount === 0) return false;
    const delay = Math.min(4 * 60_000, 30_000 * 2 ** Math.max(0, intent.attemptCount - 1));
    return Date.now() - intent.updatedAt.getTime() < delay;
  }

  private async findReconcilableIntents(): Promise<ReconcilableIntent[]> {
    const rows = await this.prisma.$queryRaw<ReconcilableIntent[]>`
      SELECT
        pi.id::text AS "id",
        pi.organization_id::text AS "organizationId",
        pi.purpose,
        pi.amount_minor::bigint AS "amountMinor",
        pi.currency,
        pi.status::text,
        pi.idempotency_key::text AS "idempotencyKey",
        pi.provider,
        pi.environment,
        pi.provider_reference::text AS "providerReference",
        pi.created_at AS "createdAt",
        pi.updated_at AS "updatedAt",
        COUNT(pa.id)::int AS "attemptCount"
      FROM payment_intents pi
      LEFT JOIN payment_attempts pa
        ON pa.payment_intent_id = pi.id
       AND pa.organization_id = pi.organization_id
      WHERE pi.provider = ${MTN_PROVIDER}
        AND pi.status IN ('PENDING', 'INITIATED', 'VERIFYING', 'RECONCILIATION_REQUIRED')
      GROUP BY pi.id, pi.organization_id, pi.purpose, pi.amount_minor, pi.currency,
               pi.status, pi.idempotency_key, pi.provider, pi.environment,
               pi.provider_reference, pi.created_at, pi.updated_at
      HAVING COUNT(pa.id) <= ${MAX_RECONCILIATION_ATTEMPTS}
      ORDER BY pi.created_at ASC
      LIMIT 50
    `;

    return (rows ?? []).map((row) => ({
      ...row,
      attemptCount: Number(row.attemptCount),
    }));
  }

  private async reconcileOne(intent: ReconcilableIntent): Promise<void> {
    if (
      intent.environment === 'SANDBOX' &&
      !isMtnSandboxOrganizationAllowed(this.config, intent.organizationId)
    ) {
      this.logger.error('mtn_reconciliation_isolation_refused', {
        intentId: intent.id,
        organizationId: intent.organizationId,
      });
      return;
    }
    if (!intent.provider || !isPaymentEnvironment(intent.environment)) {
      await this.paymentIntents.updateStatus(
        intent.organizationId,
        intent.id,
        'RECONCILIATION_REQUIRED',
      );
      return;
    }
    if (!intent.providerReference) {
      await this.paymentIntents.updateStatus(intent.organizationId, intent.id, 'FAILED');
      return;
    }

    const config = await this.providerStore.find(MTN_PROVIDER, intent.environment);
    if (
      !hasUsableMtnCredentials(config) ||
      !this.mtnClient.supportsEnvironment(intent.environment)
    ) {
      return;
    }

    if (intent.attemptCount >= MAX_RECONCILIATION_ATTEMPTS) {
      await this.recordExhaustion(intent, intent.environment);
      return;
    }

    const requestFingerprint = this.fingerprint({
      providerReference: intent.providerReference,
      amount: intent.amountMinor.toString(),
      currency: intent.currency,
    });
    const claim = await this.paymentIntents.claimReconciliationAttempt?.({
      organizationId: intent.organizationId,
      paymentIntentId: intent.id,
      provider: MTN_PROVIDER,
      environment: intent.environment,
      providerReference: intent.providerReference,
      requestFingerprint,
      maxAttempts: MAX_RECONCILIATION_ATTEMPTS,
    });
    if (claim && !claim.claimed) return;
    const attemptNo = claim?.attemptNo ?? null;

    let credentials: MtnCredentialsResolved;
    try {
      const decrypted = this.cipher.decrypt(
        MTN_PROVIDER,
        intent.environment,
        config.credentialsCiphertext,
      );
      credentials = {
        subscriptionKey: decrypted['subscriptionKey'] ?? '',
        apiUser: decrypted['apiUser'] ?? '',
        apiKey: decrypted['apiKey'] ?? '',
      };
    } catch {
      await this.completeAttempt(intent, attemptNo, 'AUTH_FAILED');
      return;
    }

    let accessToken: string;
    try {
      accessToken = (await this.mtnClient.getAccessToken(credentials, intent.environment))
        .accessToken;
    } catch {
      await this.completeAttempt(intent, attemptNo, 'AUTH_FAILED');
      return;
    }

    let mtnStatus: {
      status: 'SUCCESSFUL' | 'FAILED' | 'PENDING';
      amount: string;
      currency: string;
      externalId: string;
    };
    try {
      mtnStatus = await this.mtnClient.getTransactionStatus(
        credentials,
        accessToken,
        intent.providerReference,
        intent.environment,
      );
    } catch {
      await this.completeAttempt(intent, attemptNo, 'RECONCILIATION_ATTEMPT');
      return;
    }

    const evidence = {
      providerReference: intent.providerReference,
      status: mtnStatus.status,
      amount: mtnStatus.amount,
      currency: mtnStatus.currency,
    };
    const transitionId = this.transitionId(evidence);

    if (
      mtnStatus.externalId !== '' &&
      mtnStatus.externalId !== intent.idempotencyKey &&
      mtnStatus.externalId !== intent.providerReference
    ) {
      await this.recordObservation(
        intent,
        intent.environment,
        transitionId,
        'RECONCILIATION_REQUIRED',
        evidence,
        attemptNo,
        'REFERENCE_MISMATCH',
      );
      return;
    }

    if (
      mtnStatus.amount !== intent.amountMinor.toString() ||
      mtnStatus.currency !== intent.currency
    ) {
      await this.recordObservation(
        intent,
        intent.environment,
        transitionId,
        'RECONCILIATION_REQUIRED',
        evidence,
        attemptNo,
        'AMOUNT_CURRENCY_MISMATCH',
      );
      return;
    }

    if (mtnStatus.status === 'SUCCESSFUL') {
      const settlement = this.paymentIntents.settleVerified;
      if (settlement) {
        await settlement({
          organizationId: intent.organizationId,
          paymentIntentId: intent.id,
          provider: MTN_PROVIDER,
          environment: intent.environment,
          providerEventId: transitionId,
          providerReference: intent.providerReference,
          amountMinor: intent.amountMinor,
          currency: intent.currency,
          payloadRedacted: evidence,
          requestFingerprint,
          attemptNo: attemptNo ?? undefined,
        });
      } else {
        await this.paymentIntents.creditWallet(
          intent.amountMinor,
          intent.currency,
          `payment-topup:${MTN_PROVIDER}:${intent.environment}:${intent.providerReference}`,
          intent.id,
          intent.organizationId,
        );
        await this.prisma.paymentProviderEvent.updateMany({
          where: {
            provider: MTN_PROVIDER,
            environment: intent.environment,
            providerEventId: transitionId,
            paymentIntentId: intent.id,
          },
          data: { verified: true },
        });
      }
      return;
    }

    await this.recordObservation(
      intent,
      intent.environment,
      transitionId,
      mtnStatus.status === 'FAILED' ? 'FAILED' : 'VERIFYING',
      evidence,
      attemptNo,
    );
  }

  private async recordObservation(
    intent: ReconcilableIntent,
    environment: PaymentProviderEnvironment,
    providerEventId: string,
    nextIntentStatus: 'VERIFYING' | 'FAILED' | 'RECONCILIATION_REQUIRED',
    evidence: Record<string, string>,
    attemptNo: number | null = null,
    status: string = nextIntentStatus,
  ): Promise<void> {
    if (this.paymentIntents.recordProviderObservation) {
      await this.paymentIntents.recordProviderObservation({
        organizationId: intent.organizationId,
        paymentIntentId: intent.id,
        provider: MTN_PROVIDER,
        environment,
        providerEventId,
        status,
        nextIntentStatus,
        payloadRedacted: evidence,
        requestFingerprint: this.fingerprint(evidence),
        attemptNo: attemptNo ?? undefined,
      });
      return;
    }
    await this.paymentIntents.updateStatus(intent.organizationId, intent.id, nextIntentStatus);
    await this.completeAttempt(
      intent,
      attemptNo,
      nextIntentStatus === 'FAILED' ? 'FAILED' : 'RECONCILIATION_ATTEMPT',
    );
  }

  private async recordExhaustion(
    intent: ReconcilableIntent,
    environment: PaymentProviderEnvironment,
  ): Promise<void> {
    const evidence = {
      providerReference: intent.providerReference ?? '',
      status: 'RECONCILIATION_EXHAUSTED',
      attempts: String(intent.attemptCount),
    };
    if (this.paymentIntents.recordProviderObservation) {
      await this.paymentIntents.recordProviderObservation({
        organizationId: intent.organizationId,
        paymentIntentId: intent.id,
        provider: MTN_PROVIDER,
        environment,
        providerEventId: this.transitionId(evidence),
        status: 'RECONCILIATION_EXHAUSTED',
        nextIntentStatus: 'RECONCILIATION_REQUIRED',
        payloadRedacted: evidence,
        requestFingerprint: this.fingerprint(evidence),
      });
    } else {
      await this.paymentIntents.updateStatus(
        intent.organizationId,
        intent.id,
        'RECONCILIATION_REQUIRED',
      );
    }
    this.logger.error('mtn_reconciliation_exhausted', {
      intentId: intent.id,
      attemptCount: intent.attemptCount,
    });
  }

  private async completeAttempt(
    intent: ReconcilableIntent,
    attemptNo: number | null,
    status: 'AUTH_FAILED' | 'RECONCILIATION_ATTEMPT' | 'FAILED',
  ): Promise<void> {
    if (attemptNo !== null) {
      await this.paymentIntents.completeReconciliationAttempt?.(
        intent.organizationId,
        intent.id,
        attemptNo,
        status,
      );
    }
  }

  private transitionId(evidence: Record<string, string>): string {
    return `mtn:${createHash('sha256').update(JSON.stringify(evidence)).digest('hex')}`;
  }

  private fingerprint(evidence: Record<string, string>): string {
    return createHash('sha256').update(JSON.stringify(evidence)).digest('hex');
  }
}
