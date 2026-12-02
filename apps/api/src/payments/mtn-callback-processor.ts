import {
  BadRequestException,
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { PrismaClient } from '@truevine/database';

import { DATABASE_CLIENT } from '../tokens.js';
import type { PaymentIntentRecord } from './payment-intents.store.js';
import { PAYMENT_INTENT_STORE } from './payment-intents.tokens.js';
import type { PaymentIntentStore } from './payment-intents.store.js';
import type { PaymentProvider, PaymentProviderEnvironment } from './payment-provider.contracts.js';
import { PaymentCredentialDecryptionError, type CredentialCipher } from './credential-cipher.js';
import { MtnMomoClient, type MtnMomoCredentials } from './mtn-momo.client.js';
import type { PaymentProviderConfigurationRecord, PaymentProviderStore } from './payment-providers.store.js';
import { PAYMENT_CREDENTIAL_CIPHER, PAYMENT_PROVIDER_STORE } from './tokens.js';
import type { AuditStore } from '../auth/auth.store.js';
import { AUDIT_STORE } from '../auth/tokens.js';
import { assertKnownAuditAction, isSafeAuditMetadata } from '@truevine/auth';

const MTN_PROVIDER = 'MTN_MOMO' as const;
const SANDBOX_ENVIRONMENT = 'SANDBOX' as const;

interface MtnCredentialsResolved {
  subscriptionKey: string;
  apiUser: string;
  apiKey: string;
}

interface CallbackVerificationResult {
  readonly intent: PaymentIntentRecord;
  readonly transactionStatus: 'SUCCESSFUL' | 'FAILED' | 'PENDING';
  readonly amountVerified: boolean;
  readonly currencyVerified: boolean;
  readonly walletCredited: boolean;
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
    private readonly mtnClient: MtnMomoClient,
  ) {}

  async processCallback(
    organizationId: string,
    callback: unknown,
  ): Promise<{ status: string; referenceId?: string; intentId?: string }> {
    if (callback === null || typeof callback !== 'object' || Array.isArray(callback)) {
      throw new BadRequestException({
        error: { code: 'invalid_payload', message: 'Callback payload must be a JSON object.' },
      });
    }

    const payload = callback as Record<string, unknown>;
    const externalId = typeof payload['externalId'] === 'string' ? payload['externalId'] : null;
    if (!externalId) {
      throw new BadRequestException({
        error: { code: 'missing_reference', message: 'Callback missing transaction reference.' },
      });
    }

    // Check for duplicate processing - idempotent by provider event ID
    const existingEvent = await this.prisma.paymentProviderEvent.findUnique({
      where: {
        provider_environment_providerEventId: {
          provider: MTN_PROVIDER,
          environment: SANDBOX_ENVIRONMENT,
          providerEventId: externalId,
        },
      },
    });

    if (existingEvent?.verified === true) {
      return {
        status: 'already_processed',
        referenceId: externalId,
        intentId: existingEvent.paymentIntentId ?? undefined,
      };
    }

    // Find the payment intent by provider reference (externalId from MTN callback)
    const intent = await this.paymentIntents.findByProviderReference(externalId);
    if (!intent) {
      // Unknown transaction reference - record but don't credit
      await this.recordCallbackEvent(externalId, null, null, 'UNKNOWN_REFERENCE', false);
      throw new NotFoundException({
        error: { code: 'unknown_transaction', message: 'Transaction reference not found.' },
      });
    }

    // Verify transaction ownership (tenant isolation)
    if (intent.organizationId !== organizationId) {
      await this.recordCallbackEvent(externalId, intent.organizationId, intent.id, 'OWNERSHIP_MISMATCH', false);
      throw new BadRequestException({
        error: { code: 'access_denied', message: 'Transaction does not belong to this organization.' },
      });
    }

    // Get MTN credentials and independently verify transaction status
    const config = await this.providerStore.find(MTN_PROVIDER, SANDBOX_ENVIRONMENT);
    if (!config || !config.credentialsCiphertext || config.credentialFields.length === 0) {
      await this.recordCallbackEvent(externalId, intent.organizationId, intent.id, 'PROVIDER_NOT_CONFIGURED', false);
      throw new ServiceUnavailableException({
        error: { code: 'provider_not_configured', message: 'MTN MoMo is not configured.' },
      });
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
      await this.recordCallbackEvent(externalId, intent.organizationId, intent.id, 'CREDENTIAL_DECRYPTION_FAILED', false);
      throw new InternalServerErrorException({
        error: { code: 'credential_decryption_failed', message: 'Credentials cannot be decrypted.' },
      });
    }

    let accessToken: string;
    try {
      const token = await this.mtnClient.getAccessToken(credentials);
      accessToken = token.accessToken;
    } catch {
      await this.recordCallbackEvent(externalId, intent.organizationId, intent.id, 'PROVIDER_AUTH_FAILED', false);
      throw new ServiceUnavailableException({
        error: { code: 'provider_auth_failed', message: 'MTN MoMo authentication failed.' },
      });
    }

    let mtnStatus: { status: string; amount: string; currency: string; externalId: string };
    try {
      mtnStatus = await this.mtnClient.getTransactionStatus(credentials, accessToken, externalId);
    } catch (error) {
      // Cannot verify with MTN - mark for reconciliation
      await this.recordCallbackEvent(externalId, intent.organizationId, intent.id, 'PROVIDER_STATUS_FAILED', false);
      throw new ServiceUnavailableException({
        error: { code: 'provider_status_failed', message: 'Could not verify transaction status with MTN.' },
      });
    }

    // Verify amount and currency match the original intent
    const amountVerified = mtnStatus.amount === intent.amountMinor.toString();
    const currencyVerified = mtnStatus.currency === intent.currency;

    if (!amountVerified || !currencyVerified) {
      await this.recordCallbackEvent(
        externalId,
        intent.organizationId,
        intent.id,
        'AMOUNT_CURRENCY_MISMATCH',
        false,
      );
      await this.paymentIntents.updateStatus(organizationId, intent.id, 'RECONCILIATION_REQUIRED');
      throw new BadRequestException({
        error: { code: 'verification_failed', message: 'Transaction amount or currency does not match.' },
      });
    }

    // Determine final status from MTN's authoritative response
    const mtmStatus = mtnStatus.status as 'SUCCESSFUL' | 'FAILED' | 'PENDING';

    // Record callback evidence durably
    await this.recordCallbackEvent(externalId, intent.organizationId, intent.id, mtmStatus, true);

    // Only credit wallet on authoritative SUCCESSFUL status
    let walletCredited = false;
    if (mtmStatus === 'SUCCESSFUL') {
      // Prevent out-of-order state regression: only credit if intent is not already terminal
      const currentStatus = intent.status;
      if (currentStatus === 'SUCCEEDED' || currentStatus === 'FAILED' || currentStatus === 'EXPIRED') {
        // Already resolved - idempotent, no duplicate credit
        return {
          status: 'already_resolved',
          referenceId: externalId,
          intentId: intent.id,
        };
      }

      walletCredited = await this.creditWallet(intent);
      await this.paymentIntents.updateStatus(organizationId, intent.id, 'SUCCEEDED');
    } else if (mtmStatus === 'FAILED') {
      await this.paymentIntents.updateStatus(organizationId, intent.id, 'FAILED');
    } else {
      // PENDING - leave for reconciliation
      await this.paymentIntents.updateStatus(organizationId, intent.id, 'VERIFYING');
    }

    return {
      status: mtmStatus,
      referenceId: externalId,
      intentId: intent.id,
    };
  }

  private async creditWallet(intent: PaymentIntentRecord): Promise<boolean> {
    // Use the wallet_entries unique constraint on (organization_id, payment_intent_id)
    // as the idempotency guard - one credit per intent
    const existingCredit = await this.prisma.walletEntry.findUnique({
      where: {
        organizationId_paymentIntentId: {
          organizationId: intent.organizationId,
          paymentIntentId: intent.id,
        },
      },
    });

    if (existingCredit) {
      return false; // Already credited
    }

    const reference = `payment-topup:${intent.id}`;
    await this.prisma.$transaction(async (tx) => {
      // Double-check within transaction for concurrent safety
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
          reference,
          description: 'MTN Mobile Money wallet top-up',
          paymentIntentId: intent.id,
        },
      });

      await tx.paymentProviderEvent.updateMany({
        where: {
          provider: MTN_PROVIDER,
          environment: SANDBOX_ENVIRONMENT,
          providerEventId: intent.providerReference ?? '',
          paymentIntentId: intent.id,
        },
        data: { verified: true },
      });
    });

    return true;
  }

  private async recordCallbackEvent(
    providerEventId: string,
    organizationId: string | null,
    paymentIntentId: string | null,
    status: string,
    verified: boolean,
  ): Promise<void> {
    await this.prisma.paymentProviderEvent.upsert({
      where: {
        provider_environment_providerEventId: {
          provider: MTN_PROVIDER,
          environment: SANDBOX_ENVIRONMENT,
          providerEventId,
        },
      },
      create: {
        provider: MTN_PROVIDER,
        environment: SANDBOX_ENVIRONMENT,
        providerEventId,
        status,
        verified,
        organizationId,
        paymentIntentId,
        receivedAt: new Date(),
      },
      update: {
        status,
        verified,
        organizationId,
        paymentIntentId,
      },
    });
  }
}
