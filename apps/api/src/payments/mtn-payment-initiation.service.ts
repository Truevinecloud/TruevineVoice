import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  InternalServerErrorException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';

import { BillingService } from '../billing/billing.service.js';
import { APP_CONFIG } from '../config/app-config.module.js';
import type { ApiConfig } from '../config/api.config.js';
import type { PaymentIntentRecord, PaymentIntentStatus } from './payment-intents.store.js';
import { PAYMENT_INTENT_STORE } from './payment-intents.tokens.js';
import type { PaymentIntentStore } from './payment-intents.store.js';
import type { CredentialCipher } from './credential-cipher.js';
import { MtnMomoClient, type MtnRequestToPayParams } from './mtn-momo.client.js';
import type { PaymentProviderStore } from './payment-providers.store.js';
import { PAYMENT_CREDENTIAL_CIPHER, PAYMENT_PROVIDER_STORE } from './tokens.js';
import { findActiveMtnConfiguration, hasUsableMtnCredentials } from './mtn-provider-resolution.js';
import { isProviderOwnedCallbackHost } from './payment-callback-url.js';
import { isMtnSandboxOrganizationAllowed } from './mtn-sandbox-policy.js';

const MTN_PROVIDER = 'MTN_MOMO' as const;

function isUsableCallbackUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0) return false;
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    return (
      url.protocol === 'https:' &&
      url.username.length === 0 &&
      url.password.length === 0 &&
      url.search.length === 0 &&
      url.hash.length === 0 &&
      !value.includes('?') &&
      !value.includes('#') &&
      url.hostname.length > 0 &&
      !isProviderOwnedCallbackHost(host)
    );
  } catch {
    return false;
  }
}

interface MtnCredentialsResolved {
  subscriptionKey: string;
  apiUser: string;
  apiKey: string;
}

interface InitiateTopUpInput {
  readonly organizationId: string;
  readonly actorUserId: string;
  readonly amountMinor: bigint;
  readonly currency: string;
  readonly idempotencyKey: string;
  readonly phoneNumber: string;
}

export interface InitiateTopUpResult {
  readonly intent: PaymentIntentRecord;
  readonly referenceId: string;
  readonly status: PaymentIntentStatus;
}

@Injectable()
export class MtnPaymentInitiationService {
  constructor(
    @Inject(PAYMENT_INTENT_STORE) private readonly paymentIntents: PaymentIntentStore,
    @Inject(PAYMENT_PROVIDER_STORE) private readonly providerStore: PaymentProviderStore,
    @Inject(PAYMENT_CREDENTIAL_CIPHER) private readonly cipher: CredentialCipher,
    @Inject(MtnMomoClient) private readonly mtnClient: MtnMomoClient,
    @Inject(BillingService) private readonly billing: BillingService,
    @Optional() @Inject(APP_CONFIG) private readonly config?: ApiConfig,
  ) {}

  async initiateTopUp(input: InitiateTopUpInput): Promise<InitiateTopUpResult> {
    // Validate currency is supported for MTN MoMo
    if (input.currency !== 'UGX') {
      throw new BadRequestException({
        error: { code: 'invalid_currency', message: 'Only UGX is supported for MTN Mobile Money.' },
      });
    }

    // Validate phone number format (E.164 MSISDN for MTN)
    if (!/^\+?256[0-9]{9}$/.test(input.phoneNumber)) {
      throw new BadRequestException({
        error: {
          code: 'invalid_phone_number',
          message: 'Enter a valid Ugandan MTN phone number (e.g. +256700000000).',
        },
      });
    }

    const phoneNumber = input.phoneNumber.startsWith('+')
      ? input.phoneNumber.slice(1)
      : input.phoneNumber;
    const requestFingerprint = createHash('sha256')
      .update(`${input.amountMinor.toString()}\n${input.currency}\n${phoneNumber}`)
      .digest('hex');

    // Resolve the active environment before creating a durable customer
    // request. A production API must never create or settle a sandbox payment
    // against an ordinary customer organization.
    const activeBeforePersistence = await findActiveMtnConfiguration(this.providerStore);
    if (
      activeBeforePersistence?.environment === 'SANDBOX' &&
      !isMtnSandboxOrganizationAllowed(this.config, input.organizationId)
    ) {
      throw new ServiceUnavailableException({
        error: {
          code: 'sandbox_isolation_required',
          message: 'MTN sandbox payments are restricted to the designated test organization.',
        },
      });
    }

    // Check idempotency before any provider lookup or outbound work. The
    // original request fingerprint is durable in payment_attempts.
    const existing = await this.paymentIntents.findByIdempotencyKey(
      input.organizationId,
      input.idempotencyKey,
    );
    if (existing) {
      const originalFingerprint = await this.paymentIntents.findAttemptFingerprint?.(
        input.organizationId,
        existing.id,
      );
      if (
        originalFingerprint !== null &&
        originalFingerprint !== undefined &&
        originalFingerprint !== requestFingerprint
      ) {
        throw new ConflictException({
          error: {
            code: 'idempotency_conflict',
            message: 'This request identifier was already used for different payment details.',
          },
        });
      }
      if (
        existing.providerReference !== null ||
        existing.status === 'SUCCEEDED' ||
        existing.status === 'FAILED' ||
        existing.status === 'EXPIRED'
      ) {
        return {
          intent: existing,
          referenceId: existing.providerReference ?? existing.idempotencyKey,
          status: existing.status,
        };
      }
    }

    // Keep the customer request and payment intent durable before the first
    // provider call. A pending request is not a wallet credit.
    await this.billing.requestTopUp(input.organizationId, input.actorUserId, {
      amountMinor: input.amountMinor.toString(),
      currency: input.currency,
      idempotencyKey: input.idempotencyKey,
    });

    const intent = await this.paymentIntents.createPending({
      organizationId: input.organizationId,
      actorUserId: input.actorUserId,
      purpose: 'WALLET_TOP_UP',
      amountMinor: input.amountMinor,
      currency: input.currency,
      idempotencyKey: input.idempotencyKey,
    });

    if (intent.providerReference !== null) {
      return {
        intent,
        referenceId: intent.providerReference,
        status: intent.status,
      };
    }

    const active = activeBeforePersistence;
    const callbackUrl = active?.configuration.callbackUrl;
    if (
      !active ||
      !hasUsableMtnCredentials(active.configuration) ||
      !this.mtnClient.supportsEnvironment(active.environment) ||
      !isUsableCallbackUrl(callbackUrl)
    ) {
      // Mark intent as requiring reconciliation since we can't initiate
      await this.paymentIntents.updateStatus(
        input.organizationId,
        intent.id,
        'RECONCILIATION_REQUIRED',
      );
      throw new ServiceUnavailableException({
        error: {
          code: 'provider_not_configured',
          message: 'MTN Mobile Money is not configured. Payment cannot be initiated.',
        },
      });
    }

    const environment = active.environment;
    let credentials: MtnCredentialsResolved;
    try {
      const decrypted = this.cipher.decrypt(
        MTN_PROVIDER,
        environment,
        active.configuration.credentialsCiphertext,
      );
      credentials = {
        subscriptionKey: decrypted['subscriptionKey'] ?? '',
        apiUser: decrypted['apiUser'] ?? '',
        apiKey: decrypted['apiKey'] ?? '',
      };
    } catch {
      await this.paymentIntents.updateStatus(
        input.organizationId,
        intent.id,
        'RECONCILIATION_REQUIRED',
      );
      throw new InternalServerErrorException({
        error: {
          code: 'credential_decryption_failed',
          message: 'Stored credentials cannot be decrypted. Payment cannot be initiated.',
        },
      });
    }

    // MTN requires a unique UUID reference. Persist it before authentication
    // and Request to Pay so an ambiguous timeout can be reconciled without
    // generating a second provider operation.
    const requestedReferenceId = randomUUID();
    let referenceId: string = requestedReferenceId;
    if (this.paymentIntents.ensureProviderReference) {
      const ensured = await this.paymentIntents.ensureProviderReference(
        input.organizationId,
        intent.id,
        MTN_PROVIDER,
        environment,
        requestedReferenceId,
      );
      referenceId = ensured.intent.providerReference ?? requestedReferenceId;
      if (!ensured.created) {
        return {
          intent: ensured.intent,
          referenceId,
          status: ensured.intent.status,
        };
      }
    } else {
      await this.paymentIntents.updateProviderReference(
        input.organizationId,
        intent.id,
        MTN_PROVIDER,
        environment,
        referenceId,
      );
    }
    const attemptNo = await this.paymentIntents.recordAttempt?.({
      organizationId: input.organizationId,
      paymentIntentId: intent.id,
      provider: MTN_PROVIDER,
      environment,
      providerReference: referenceId,
      status: 'INITIATING',
      requestFingerprint,
    });

    // Get access token
    let accessToken: string;
    try {
      const token = await this.mtnClient.getAccessToken(credentials, environment);
      accessToken = token.accessToken;
    } catch {
      if (attemptNo !== undefined) {
        await this.paymentIntents.completeReconciliationAttempt?.(
          input.organizationId,
          intent.id,
          attemptNo,
          'AUTH_FAILED',
        );
      }
      await this.paymentIntents.updateStatus(
        input.organizationId,
        intent.id,
        'RECONCILIATION_REQUIRED',
      );
      throw new ServiceUnavailableException({
        error: {
          code: 'provider_auth_failed',
          message: 'MTN MoMo authentication failed. Payment cannot be initiated.',
        },
      });
    }

    // Submit Request to Pay
    const params: MtnRequestToPayParams = {
      amount: input.amountMinor.toString(),
      currency: input.currency,
      externalId: input.idempotencyKey,
      referenceId,
      callbackUrl,
      payer: { partyIdType: 'MSISDN', partyId: phoneNumber },
      payerMessage: 'Wallet top-up',
      payeeNote: 'TruevineVoice wallet funding',
    };

    try {
      await this.mtnClient.requestToPay(credentials, accessToken, params, environment);
    } catch {
      // Ambiguous response: we don't know if MTN received the request.
      // Mark as RECONCILIATION_REQUIRED so background reconciliation can check.
      if (attemptNo !== undefined) {
        await this.paymentIntents.completeReconciliationAttempt?.(
          input.organizationId,
          intent.id,
          attemptNo,
          'PROVIDER_REQUEST_FAILED',
        );
      }
      await this.paymentIntents.updateStatus(
        input.organizationId,
        intent.id,
        'RECONCILIATION_REQUIRED',
      );
      throw new ServiceUnavailableException({
        error: {
          code: 'provider_request_failed',
          message:
            'MTN MoMo payment request could not be completed. The transaction is pending reconciliation.',
        },
      });
    }

    await this.paymentIntents.updateStatus(input.organizationId, intent.id, 'INITIATED');
    if (attemptNo !== undefined) {
      await this.paymentIntents.completeReconciliationAttempt?.(
        input.organizationId,
        intent.id,
        attemptNo,
        'INITIATED',
      );
    }

    const finalIntent = await this.paymentIntents.findById(input.organizationId, intent.id);

    return {
      intent: finalIntent!,
      referenceId,
      status: 'INITIATED',
    };
  }

  async getIntentStatus(
    organizationId: string,
    intentId: string,
  ): Promise<PaymentIntentRecord['status'] | null> {
    const intent = await this.paymentIntents.findById(organizationId, intentId);
    return intent ? intent.status : null;
  }
}
