import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { APP_CONFIG } from '../config/app-config.module.js';
import type { ApiConfig } from '../config/api.config.js';
import { PaymentProvidersService } from '../payments/payment-providers.service.js';
import {
  BILLING_STORE,
  type BillingProfile,
  type BillingStore,
  type LedgerRecord,
  type TopUpRecord,
  type VoiceUsageRecord,
} from './billing.store.js';

function invalid(message: string, code = 'invalid_billing'): never {
  throw new BadRequestException({ error: { code, message } });
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function requireUuid(value: unknown): string {
  if (typeof value !== 'string' || !UUID.test(value))
    invalid('A valid request identifier is required.');
  return value;
}
@Injectable()
export class BillingService {
  constructor(
    @Inject(BILLING_STORE) private readonly store: BillingStore,
    @Optional()
    @Inject(PaymentProvidersService)
    private readonly paymentProviders?: PaymentProvidersService,
    @Optional() @Inject(APP_CONFIG) private readonly config?: ApiConfig,
  ) {}

  async wallet(organizationId: string) {
    const summary = await this.store.walletSummary(organizationId);
    return {
      currency: summary.currency,
      amountMinor: summary.balanceMinor.toString(),
      reservedMinor: summary.reservedMinor.toString(),
      availableMinor: summary.availableMinor.toString(),
    };
  }
  async transactions(
    organizationId: string,
    cursor?: string,
    query: { type?: string; status?: string; from?: string; to?: string } = {},
  ) {
    if (cursor !== undefined) requireUuid(cursor);
    const filters = this.ledgerFilters(query);
    const rows = await this.store.transactions(organizationId, cursor, filters);
    const entries = rows.slice(0, 50);
    return {
      entries: entries.map((row) => this.ledgerView(row)),
      nextCursor: rows.length > 50 ? entries.at(-1)!.id : null,
    };
  }
  async transaction(organizationId: string, transactionId: string) {
    requireUuid(transactionId);
    const row = await this.store.transaction(organizationId, transactionId);
    if (!row)
      throw new NotFoundException({
        error: { code: 'transaction_not_found', message: 'Transaction not found.' },
      });
    return this.ledgerView(row);
  }
  async voiceUsage(
    organizationId: string,
    cursor?: string,
    query: { from?: string; to?: string } = {},
  ) {
    if (cursor !== undefined) requireUuid(cursor);
    const filters = this.usageFilters(query);
    const rows = await this.store.voiceUsage(organizationId, cursor, filters);
    const events = rows.slice(0, 50);
    return {
      events: events.map((row) => this.voiceUsageView(row)),
      nextCursor: rows.length > 50 ? events.at(-1)!.id : null,
    };
  }
  async billing(organizationId: string) {
    const [profile, topUps, collection] = await Promise.all([
      this.store.profile(organizationId),
      this.store.topUps(organizationId),
      this.collectionStatus(organizationId),
    ]);
    return {
      profile,
      topUps: topUps.map((row) => this.topUpView(row)),
      collectionAvailable: collection.collectionAvailable,
      collectionMessage: collection.collectionMessage,
    };
  }

  private async collectionStatus(
    organizationId: string,
  ): Promise<{ collectionAvailable: boolean; collectionMessage: string | null }> {
    try {
      if (!this.paymentProviders) {
        // Fail closed: never expose collection action when readiness cannot be confirmed.
        return {
          collectionAvailable: false,
          collectionMessage: 'MTN Mobile Money collection is not available right now.',
        };
      }
      const sandbox = this.config?.mtnSandboxOrganizationId === organizationId;
      const environment = sandbox ? 'SANDBOX' : 'PRODUCTION';
      const environmentLabel = sandbox ? 'sandbox' : 'production';
      const mtn = await this.paymentProviders.getCollectionReadiness(environment);
      if (!mtn)
        return {
          collectionAvailable: false,
          collectionMessage: 'MTN Mobile Money collection is not available right now.',
        };
      const ready =
        mtn.status === 'ACTIVE' &&
        mtn.environment === environment &&
        mtn.active &&
        mtn.configured &&
        mtn.credentialsVerified &&
        mtn.callbackUrlConfigured &&
        mtn.callbackRouteAvailable &&
        mtn.transactionVerificationOperational &&
        (sandbox ? mtn.sandboxReady : mtn.productionReady);
      if (ready) return { collectionAvailable: true, collectionMessage: null };
      if (mtn.status === 'NOT_CONFIGURED') {
        return {
          collectionAvailable: false,
          collectionMessage: `MTN Mobile Money is not configured for ${environmentLabel}. No payment can be submitted.`,
        };
      }
      return {
        collectionAvailable: false,
        collectionMessage: `MTN Mobile Money is not ready for ${environmentLabel} collection. No payment was submitted.`,
      };
    } catch {
      // Fail closed: never expose collection action when readiness cannot be confirmed.
      return {
        collectionAvailable: false,
        collectionMessage: 'MTN Mobile Money collection is not available right now.',
      };
    }
  }
  async saveProfile(organizationId: string, input: unknown, actorUserId: string) {
    if (!input || typeof input !== 'object') invalid('Billing details are required.');
    const body = input as Record<string, unknown>;
    const profile: BillingProfile = {
      name: this.text(body.name, 200, 'Billing name'),
      email: this.text(body.email, 254, 'Billing email'),
      address: this.text(body.address, 500, 'Billing address'),
    };
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(profile.email))
      invalid('A valid billing email is required.');
    return this.store.saveProfile(organizationId, profile, actorUserId);
  }
  async requestTopUp(organizationId: string, createdById: string, input: unknown) {
    if (!input || typeof input !== 'object') invalid('Top-up details are required.');
    const body = input as Record<string, unknown>;
    // Strings avoid JSON number precision loss. Currency is fixed, never supplied by the caller.
    if (
      body.currency !== 'UGX' ||
      typeof body.amountMinor !== 'string' ||
      !/^[1-9][0-9]{0,18}$/.test(body.amountMinor)
    )
      invalid('Enter a positive whole UGX amount as text.');
    const amountMinor = BigInt(body.amountMinor);
    if (amountMinor > 9223372036854775807n) invalid('Top-up amount exceeds the supported limit.');
    const idempotencyKey = requireUuid(body.idempotencyKey);
    const row = await this.store.requestTopUp({
      organizationId,
      createdById,
      amountMinor,
      idempotencyKey,
    });
    if (row.amountMinor !== amountMinor || row.currency !== 'UGX')
      throw new ConflictException({
        error: {
          code: 'idempotency_conflict',
          message: 'This request identifier was already used for a different amount.',
        },
      });
    return this.topUpView(row);
  }
  private topUpView(row: TopUpRecord) {
    return {
      id: row.id,
      amountMinor: row.amountMinor.toString(),
      currency: row.currency,
      status: 'PENDING' as const,
      createdAt: row.createdAt.toISOString(),
    };
  }
  private ledgerView(row: LedgerRecord) {
    return {
      id: row.id,
      amountMinor: row.amountMinor.toString(),
      currency: row.currency,
      reference: row.reference,
      description: row.description,
      type: row.type,
      status: row.status,
      createdAt: row.createdAt.toISOString(),
    };
  }
  private voiceUsageView(row: VoiceUsageRecord) {
    return {
      id: row.id,
      attemptId: row.attemptId,
      sessionId: row.sessionId,
      billedSeconds: row.billedSeconds,
      ratePerSecondMinor: row.ratePerSecondMinor.toString(),
      fixedChargeMinor: row.fixedChargeMinor.toString(),
      customerChargeMinor: row.customerChargeMinor.toString(),
      currency: row.currency,
      pricingVersion: row.pricingVersion,
      state: row.state,
      occurredAt: row.occurredAt.toISOString(),
      createdAt: row.createdAt.toISOString(),
      reversed: row.reversed,
    };
  }
  private usageFilters(query: { from?: string; to?: string }) {
    const from = this.dateFilter(query.from, 'from');
    const to = this.dateFilter(query.to, 'to');
    if (from && to && from >= to)
      invalid('The start date must be before the end date.', 'invalid_date_range');
    return { from, to };
  }
  private ledgerFilters(query: { type?: string; status?: string; from?: string; to?: string }) {
    const type =
      query.type === undefined || query.type === ''
        ? undefined
        : ['CREDIT', 'DEBIT', 'REFUND', 'ADJUSTMENT'].includes(query.type)
          ? (query.type as LedgerRecord['type'])
          : invalid('Transaction type is not supported.', 'invalid_transaction_type');
    const status =
      query.status === undefined || query.status === ''
        ? undefined
        : query.status === 'COMPLETED'
          ? ('COMPLETED' as const)
          : invalid('Transaction status is not supported.', 'invalid_transaction_status');
    const from = this.dateFilter(query.from, 'from');
    const to = this.dateFilter(query.to, 'to');
    if (from && to && from >= to)
      invalid('The start date must be before the end date.', 'invalid_date_range');
    return { type, status, from, to };
  }
  private dateFilter(value: string | undefined, label: string): Date | undefined {
    if (!value) return undefined;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) invalid(`The ${label} date is invalid.`, 'invalid_date');
    if (label === 'to' && /^\d{4}-\d{2}-\d{2}$/.test(value)) date.setUTCDate(date.getUTCDate() + 1);
    return date;
  }
  private text(value: unknown, limit: number, label: string): string {
    if (typeof value !== 'string' || !value.trim() || value.trim().length > limit)
      invalid(`${label} is required and must be at most ${limit} characters.`);
    return value.trim();
  }
}
