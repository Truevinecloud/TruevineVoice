import {
  BadRequestException,
  Inject,
  Injectable,
  InternalServerErrorException,
  ServiceUnavailableException,
} from '@nestjs/common';

import { BillingService } from '../billing/billing.service.js';
import type { PaymentIntentRecord, PaymentIntentStatus } from './payment-intents.store.js';
import { PAYMENT_INTENT_STORE } from './payment-intents.tokens.js';
import type { PaymentIntentStore } from './payment-intents.store.js';
import type { CredentialCipher } from './credential-cipher.js';
import { MtnMomoClient, type MtnRequestToPayParams } from './mtn-momo.client.js';
import type { PaymentProviderStore } from './payment-providers.store.js';
import { PAYMENT_CREDENTIAL_CIPHER, PAYMENT_PROVIDER_STORE } from './tokens.js';

const MTN_PROVIDER = 'MTN_MOMO' as const;
const SANDBOX_ENVIRONMENT = 'SANDBOX' as const;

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
        error: { code: 'invalid_phone_number', message: 'Enter a valid Ugandan MTN phone number (e.g. +256700000000).' },
      });
    }

    // Check idempotency - return existing intent if already created
    const existing = await this.paymentIntents.findByIdempotencyKey(input.organizationId, input.idempotencyKey);
    if (existing) {
      return {
        intent: existing,
        referenceId: existing.providerReference ?? existing.idempotencyKey,
        status: existing.status,
      };
    }

    // Create pending payment intent
    const intent = await this.paymentIntents.createPending({
      organizationId: input.organizationId,
      actorUserId: input.actorUserId,
      purpose: 'WALLET_TOP_UP',
      amountMinor: input.amountMinor,
      currency: input.currency,
      idempotencyKey: input.idempotencyKey,
    });

    // Get MTN credentials from provider store
    const config = await this.providerStore.find(MTN_PROVIDER, SANDBOX_ENVIRONMENT);
    if (!config || !config.credentialsCiphertext || config.credentialFields.length === 0) {
      // Mark intent as requiring reconciliation since we can't initiate
      await this.paymentIntents.updateStatus(input.organizationId, intent.id, 'RECONCILIATION_REQUIRED');
      throw new ServiceUnavailableException({
        error: {
          code: 'provider_not_configured',
          message: 'MTN Mobile Money is not configured. Payment cannot be initiated.',
        },
      });
    }

    let credentials: MtnCredentialsResolved;
    try {
      if (!config.credentialsCiphertext) {
        throw new Error('No credential ciphertext');
      }
      const decrypted = this.cipher.decrypt(MTN_PROVIDER, SANDBOX_ENVIRONMENT, config.credentialsCiphertext!);
      credentials = {
        subscriptionKey: decrypted['subscriptionKey'] ?? '',
        apiUser: decrypted['apiUser'] ?? '',
        apiKey: decrypted['apiKey'] ?? '',
      };
    } catch {
      await this.paymentIntents.updateStatus(input.organizationId, intent.id, 'RECONCILIATION_REQUIRED');
      throw new InternalServerErrorException({
        error: {
          code: 'credential_decryption_failed',
          message: 'Stored credentials cannot be decrypted. Payment cannot be initiated.',
        },
      });
    }

    // Get access token
    let accessToken: string;
    try {
      const token = await this.mtnClient.getAccessToken(credentials);
      accessToken = token.accessToken;
    } catch {
      await this.paymentIntents.updateStatus(input.organizationId, intent.id, 'RECONCILIATION_REQUIRED');
      throw new ServiceUnavailableException({
        error: {
          code: 'provider_auth_failed',
          message: 'MTN MoMo authentication failed. Payment cannot be initiated.',
        },
      });
    }

    // Submit Request to Pay
    const phoneNumber = input.phoneNumber.startsWith('+') ? input.phoneNumber.slice(1) : input.phoneNumber;
    const params: MtnRequestToPayParams = {
      amount: input.amountMinor.toString(),
      currency: input.currency,
      externalId: input.idempotencyKey,
      payer: { partyIdType: 'MSISDN', partyId: phoneNumber },
      payerMessage: 'Wallet top-up',
      payeeNote: 'TruevineVoice wallet funding',
    };

    let mtnResult: { referenceId: string; status: 'PENDING' | 'SUCCESSFUL' | 'FAILED' };
    try {
      mtnResult = await this.mtnClient.requestToPay(credentials, accessToken, params);
    } catch {
      // Ambiguous response: we don't know if MTN received the request.
      // Mark as RECONCILIATION_REQUIRED so background reconciliation can check.
      await this.paymentIntents.updateStatus(input.organizationId, intent.id, 'RECONCILIATION_REQUIRED');
      throw new ServiceUnavailableException({
        error: {
          code: 'provider_request_failed',
          message: 'MTN MoMo payment request could not be completed. The transaction is pending reconciliation.',
        },
      });
    }

    // Update intent with provider reference and mark as INITIATED
    await this.paymentIntents.updateProviderReference(
      input.organizationId,
      intent.id,
      MTN_PROVIDER,
      SANDBOX_ENVIRONMENT,
      mtnResult.referenceId,
    );

    await this.paymentIntents.updateStatus(input.organizationId, intent.id, 'INITIATED');

    const finalIntent = await this.paymentIntents.findById(input.organizationId, intent.id);

    return {
      intent: finalIntent!,
      referenceId: mtnResult.referenceId,
      status: 'INITIATED',
    };
  }

  async getIntentStatus(organizationId: string, intentId: string): Promise<PaymentIntentRecord['status'] | null> {
    const intent = await this.paymentIntents.findById(organizationId, intentId);
    return intent ? intent.status : null;
  }
}
