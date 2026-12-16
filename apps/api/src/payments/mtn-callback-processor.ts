import {
  BadRequestException,
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import type { PrismaClient } from '@truevine/database';

import { DATABASE_CLIENT } from '../tokens.js';
import type { AuditStore } from '../auth/auth.store.js';
import { AUDIT_STORE } from '../auth/tokens.js';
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

interface MtnCredentialsResolved {
  readonly subscriptionKey: string;
  readonly apiUser: string;
  readonly apiKey: string;
}

@Injectable()
export class MtnCallbackProcessor {
  private readonly logger = new Logger(MtnCallbackProcessor.name);

  constructor(
    @Inject(PAYMENT_INTENT_STORE) private readonly paymentIntents: PaymentIntentStore,
    @Inject(PAYMENT_PROVIDER_STORE) private readonly providerStore: PaymentProviderStore,
    @Inject(PAYMENT_CREDENTIAL_CIPHER) private readonly cipher: CredentialCipher,
    @Inject(DATABASE_CLIENT) private readonly prisma: PrismaClient,
    @Inject(AUDIT_STORE) private readonly audit: AuditStore,
    @Inject(MtnMomoClient) private readonly mtnClient: MtnMomoClient,
    @Optional() @Inject(APP_CONFIG) private readonly config?: ApiConfig,
  ) {}

  /**
   * A callback is only a prompt to verify the provider resource. The body
   * never decides whether money was received. Ingress authentication remains
   * a separate deployment control because MTN's contracted callback signing
   * or source-IP contract is not verified in this release.
   */
  async processCallback(
    organizationId: string,
    callback: unknown,
  ): Promise<{ status: string; referenceId?: string; intentId?: string }> {
    const payload = this.requirePayload(callback);
    const externalId = payload.externalId as string;
    // Resolve only inside the tenant context established by callback
    // authentication/routing. A UUID idempotency key is unique per
    // organization, not globally, so a global lookup would create a
    // cross-tenant ambiguity.
    const intent = await this.paymentIntents.findByIdempotencyKey(organizationId, externalId);
    if (!intent) {
      throw new NotFoundException({
        error: { code: 'unknown_transaction', message: 'Transaction reference not found.' },
      });
    }

    // A committed settlement is the replay boundary. Do not spend provider
    // quota merely to process the same callback a second time.
    if (intent.status === 'SUCCEEDED') {
      return { status: 'already_resolved', referenceId: externalId, intentId: intent.id };
    }

    const environment = intent.environment;
    if (!isPaymentEnvironment(environment)) {
      await this.recordCallbackEvent(
        externalId,
        environment,
        intent.organizationId,
        intent.id,
        'INVALID_ENVIRONMENT',
        false,
      );
      throw new ServiceUnavailableException({
        error: {
          code: 'provider_environment_invalid',
          message: 'Payment environment cannot be verified.',
        },
      });
    }
    if (
      environment === 'SANDBOX' &&
      !isMtnSandboxOrganizationAllowed(this.config, intent.organizationId)
    ) {
      await this.recordCallbackEvent(
        externalId,
        environment,
        intent.organizationId,
        intent.id,
        'SANDBOX_ISOLATION_FAILED',
        false,
      );
      throw new ServiceUnavailableException({
        error: {
          code: 'sandbox_isolation_required',
          message: 'MTN sandbox settlement is restricted to the designated test organization.',
        },
      });
    }

    // Persist the authenticated ingress fact before contacting MTN. Later
    // verification outcomes use distinct deterministic event IDs, so a
    // retry cannot overwrite this evidence or another status transition.
    await this.recordCallbackEvent(
      externalId,
      environment,
      intent.organizationId,
      intent.id,
      'CALLBACK_RECEIVED',
      false,
    );

    const config = await this.providerStore.find(MTN_PROVIDER, environment);
    if (!hasUsableMtnCredentials(config) || !this.mtnClient.supportsEnvironment(environment)) {
      await this.recordCallbackEvent(
        externalId,
        environment,
        intent.organizationId,
        intent.id,
        'PROVIDER_NOT_READY',
        false,
      );
      throw new ServiceUnavailableException({
        error: {
          code: 'provider_not_ready',
          message: 'MTN Mobile Money is not ready for transaction verification.',
        },
      });
    }

    let credentials: MtnCredentialsResolved;
    try {
      const decrypted = this.cipher.decrypt(
        MTN_PROVIDER,
        environment,
        config.credentialsCiphertext,
      );
      credentials = {
        subscriptionKey: decrypted['subscriptionKey'] ?? '',
        apiUser: decrypted['apiUser'] ?? '',
        apiKey: decrypted['apiKey'] ?? '',
      };
    } catch {
      await this.recordCallbackEvent(
        externalId,
        environment,
        intent.organizationId,
        intent.id,
        'CREDENTIAL_DECRYPTION_FAILED',
        false,
      );
      throw new InternalServerErrorException({
        error: {
          code: 'credential_decryption_failed',
          message: 'Stored credentials cannot be opened. Payment cannot be verified.',
        },
      });
    }

    let accessToken: string;
    try {
      accessToken = (await this.mtnClient.getAccessToken(credentials, environment)).accessToken;
    } catch {
      await this.recordCallbackEvent(
        externalId,
        environment,
        intent.organizationId,
        intent.id,
        'PROVIDER_AUTH_FAILED',
        false,
      );
      throw new ServiceUnavailableException({
        error: { code: 'provider_auth_failed', message: 'MTN MoMo authentication failed.' },
      });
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
        intent.providerReference ?? externalId,
        environment,
      );
    } catch {
      await this.recordCallbackEvent(
        externalId,
        environment,
        intent.organizationId,
        intent.id,
        'PROVIDER_STATUS_FAILED',
        false,
      );
      throw new ServiceUnavailableException({
        error: {
          code: 'provider_status_failed',
          message: 'Could not verify transaction status with MTN.',
        },
      });
    }

    if (mtnStatus.externalId !== '' && mtnStatus.externalId !== externalId) {
      await this.recordObservation(
        intent,
        environment,
        'REFERENCE_MISMATCH',
        'RECONCILIATION_REQUIRED',
        {
          amount: mtnStatus.amount,
          currency: mtnStatus.currency,
          externalId: mtnStatus.externalId,
        },
      );
      throw new BadRequestException({
        error: {
          code: 'verification_failed',
          message: 'Provider transaction reference does not match.',
        },
      });
    }

    const transitionId = this.transitionId(
      intent.providerReference ?? externalId,
      mtnStatus.status,
      mtnStatus.amount,
      mtnStatus.currency,
    );
    const evidence = {
      amount: mtnStatus.amount,
      currency: mtnStatus.currency,
      status: mtnStatus.status,
      providerReference: intent.providerReference ?? externalId,
    };

    if (
      mtnStatus.amount !== intent.amountMinor.toString() ||
      mtnStatus.currency !== intent.currency
    ) {
      await this.recordObservation(
        intent,
        environment,
        transitionId,
        'RECONCILIATION_REQUIRED',
        evidence,
        'AMOUNT_CURRENCY_MISMATCH',
      );
      throw new BadRequestException({
        error: {
          code: 'verification_failed',
          message: 'Transaction amount or currency does not match.',
        },
      });
    }

    if (mtnStatus.status === 'SUCCESSFUL') {
      const settlement = this.paymentIntents.settleVerified;
      if (settlement) {
        const result = await settlement({
          organizationId: intent.organizationId,
          paymentIntentId: intent.id,
          provider: MTN_PROVIDER,
          environment,
          providerEventId: transitionId,
          providerReference: intent.providerReference ?? externalId,
          amountMinor: intent.amountMinor,
          currency: intent.currency,
          payloadRedacted: evidence,
          requestFingerprint: this.fingerprint(evidence),
        });
        return {
          status: result.outcome === 'ALREADY_RECONCILED' ? 'already_resolved' : 'SUCCESSFUL',
          referenceId: externalId,
          intentId: intent.id,
        };
      }

      // Compatibility for isolated unit fakes. The PostgreSQL implementation
      // always takes the atomic branch above.
      await this.paymentIntents.creditWallet(
        intent.amountMinor,
        intent.currency,
        `payment-topup:${MTN_PROVIDER}:${environment}:${intent.providerReference ?? externalId}`,
        intent.id,
        intent.organizationId,
      );
      await this.recordCallbackEvent(
        externalId,
        environment,
        intent.organizationId,
        intent.id,
        'SUCCESSFUL',
        true,
      );
      return { status: 'SUCCESSFUL', referenceId: externalId, intentId: intent.id };
    }

    await this.recordObservation(
      intent,
      environment,
      transitionId,
      mtnStatus.status === 'FAILED' ? 'FAILED' : 'VERIFYING',
      evidence,
    );
    return { status: mtnStatus.status, referenceId: externalId, intentId: intent.id };
  }

  private requirePayload(callback: unknown): Record<string, unknown> {
    if (callback === null || typeof callback !== 'object' || Array.isArray(callback)) {
      throw new BadRequestException({
        error: { code: 'invalid_payload', message: 'Callback payload must be a JSON object.' },
      });
    }
    const payload = callback as Record<string, unknown>;
    if (typeof payload['externalId'] !== 'string' || payload['externalId'].length === 0) {
      throw new BadRequestException({
        error: { code: 'missing_reference', message: 'Callback missing transaction reference.' },
      });
    }
    return payload;
  }

  private async recordObservation(
    intent: PaymentIntentRecord,
    environment: PaymentProviderEnvironment,
    providerEventId: string,
    nextStatus: 'VERIFYING' | 'FAILED' | 'RECONCILIATION_REQUIRED',
    evidence: Record<string, string>,
    status: string = nextStatus,
  ): Promise<void> {
    if (this.paymentIntents.recordProviderObservation) {
      await this.paymentIntents.recordProviderObservation({
        organizationId: intent.organizationId,
        paymentIntentId: intent.id,
        provider: MTN_PROVIDER,
        environment,
        providerEventId,
        status,
        nextIntentStatus: nextStatus,
        payloadRedacted: evidence,
        requestFingerprint: this.fingerprint(evidence),
      });
      return;
    }
    await this.paymentIntents.updateStatus(intent.organizationId, intent.id, nextStatus);
    await this.recordCallbackEvent(
      providerEventId,
      environment,
      intent.organizationId,
      intent.id,
      status,
      true,
    );
  }

  private transitionId(
    providerReference: string,
    status: string,
    amount: string,
    currency: string,
  ): string {
    return `mtn:${createHash('sha256')
      .update(`${providerReference}\n${status}\n${amount}\n${currency}`)
      .digest('hex')}`;
  }

  private fingerprint(evidence: Record<string, string>): string {
    return createHash('sha256').update(JSON.stringify(evidence)).digest('hex');
  }

  private async recordCallbackEvent(
    providerEventId: string,
    environment: string | null,
    organizationId: string | undefined,
    paymentIntentId: string | undefined,
    status: string,
    verified: boolean,
  ): Promise<void> {
    if (!isPaymentEnvironment(environment)) return;
    const eventId = `mtn:callback:${createHash('sha256')
      .update(`${providerEventId}\n${status}`)
      .digest('hex')}`;
    try {
      await this.prisma.paymentProviderEvent.upsert({
        where: {
          provider_environment_providerEventId: {
            provider: MTN_PROVIDER,
            environment,
            providerEventId: eventId,
          },
        },
        create: {
          id: randomUUID(),
          provider: MTN_PROVIDER,
          environment,
          providerEventId: eventId,
          status,
          verified,
          ...(organizationId !== undefined && { organizationId }),
          ...(paymentIntentId !== undefined && { paymentIntentId }),
          receivedAt: new Date(),
        },
        update: {
          status,
          verified,
          ...(organizationId !== undefined && { organizationId }),
          ...(paymentIntentId !== undefined && { paymentIntentId }),
        },
      });
    } catch (error) {
      this.logger.error('mtn_callback_event_record_failed', {
        status,
        message: error instanceof Error ? error.message : 'unknown',
      });
      throw new ServiceUnavailableException({
        error: {
          code: 'provider_event_persistence_failed',
          message: 'Payment evidence could not be recorded.',
        },
      });
    }
    void this.audit;
  }
}
