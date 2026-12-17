import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  assertKnownAuditAction,
  isKnownAuditAction,
  isSafeAuditMetadata,
  type PlatformRole,
} from '@truevine/auth';

import type { AuditStore } from '../auth/auth.store.js';
import { mutationAudit } from '../auth/sensitive-audit.js';
import { AUDIT_STORE } from '../auth/tokens.js';
import type { AuditorAuditEventRecord, AuditorStore } from '../audit/audit.store.js';
import { AUDITOR_STORE } from '../audit/tokens.js';
import { BILLING_ADMIN_STORE } from './tokens.js';
import type {
  BillingAdminStore,
  BillingAdminWalletEntryFilters,
  BillingAdminVoiceUsage,
} from './billing-admin.store.js';

const PAGE_SIZE = 50;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function invalid(code: string, message: string): never {
  throw new BadRequestException({ error: { code, message } });
}

@Injectable()
export class BillingAdminService {
  constructor(
    @Inject(BILLING_ADMIN_STORE) private readonly store: BillingAdminStore,
    @Inject(AUDIT_STORE) private readonly audit: AuditStore,
    @Inject(AUDITOR_STORE) private readonly auditorStore: AuditorStore,
  ) {}

  operatorContext(platformRole: PlatformRole | null) {
    return { platformRole };
  }

  async overview(actorUserId: string) {
    // This is a platform-wide aggregate, not a directory page. The store
    // computes it directly from the financial tables so organizations beyond
    // the directory page size cannot disappear from the headline totals.
    const summary = await this.store.overview();

    await this.recordIdentity(actorUserId, 'platform.billing.overview_viewed', {
      organizationCount: summary.organizationCount,
    });

    return {
      organizations: { total: summary.organizationCount },
      walletTotals: summary.walletTotals.map((total) => ({
        currency: total.currency,
        amountMinor: total.amountMinor.toString(),
        availableMinor: (total.availableMinor ?? total.amountMinor).toString(),
        reservedMinor: (total.reservedMinor ?? 0n).toString(),
        entryCount: total.entryCount,
      })),
      topUpRequests: {
        total: summary.topUpRequests.reduce((count, total) => count + total.requestCount, 0),
        totals: summary.topUpRequests.map((total) => ({
          currency: total.currency,
          requestCount: total.requestCount,
          totalRequestedMinor: total.totalRequestedMinor.toString(),
        })),
      },
      notAvailable: ['subscriptions', 'reconciliation', 'invoices'] as const,
    };
  }

  async listOrganizations(
    actorUserId: string,
    query: { q?: string; status?: string; cursor?: string },
  ) {
    const status =
      query.status === undefined || query.status === ''
        ? undefined
        : query.status === 'ACTIVE' || query.status === 'SUSPENDED'
          ? query.status
          : (invalid('invalid_status', 'Status must be ACTIVE or SUSPENDED.'), undefined);
    const search = query.q?.trim();
    if (search !== undefined && (search.length < 1 || search.length > 200 || /[\\%_]/.test(search))) {
      invalid('invalid_query', 'Enter between 1 and 200 characters without wildcards.');
    }
    const afterSlug = query.cursor;
    const organizations = await this.store.listOrganizations({
      query: search,
      status,
      afterSlug,
      limit: PAGE_SIZE + 1,
    });
    const page = organizations.slice(0, PAGE_SIZE);

    await this.recordIdentity(actorUserId, 'platform.billing.organizations_viewed', {
      count: page.length,
      ...(status === undefined ? {} : { status }),
    });

    return {
      organizations: page.map((organization) => this.toOrganizationView(organization)),
      nextCursor: organizations.length > PAGE_SIZE ? page.at(-1)?.slug ?? null : null,
    };
  }

  async organization(actorUserId: string, rawOrganizationId: unknown) {
    const organizationId = this.requireUuid(rawOrganizationId, 'organization');
    const organization = await this.store.findOrganization(organizationId);
    if (!organization) throw new NotFoundException();

    await this.recordIdentity(actorUserId, 'platform.billing.organization_viewed', {
      organizationId,
    });

    return this.toOrganizationView(organization);
  }

  async walletEntries(
    actorUserId: string,
    rawOrganizationId: unknown,
    cursor: string | undefined,
    query: { type?: string; from?: string; to?: string } = {},
  ) {
    const organizationId = this.requireUuid(rawOrganizationId, 'organization');
    if (cursor !== undefined) this.requireUuid(cursor, 'transaction');
    const organization = await this.store.findOrganization(organizationId);
    if (!organization) throw new NotFoundException();

    const entries = await this.store.walletEntries(
      organizationId,
      cursor,
      PAGE_SIZE + 1,
      this.walletEntryFilters(query),
    );
    const page = entries.slice(0, PAGE_SIZE);

    await this.recordIdentity(actorUserId, 'platform.billing.transactions_viewed', {
      organizationId,
      count: page.length,
    });

    return {
      organization: { id: organization.id, name: organization.name, slug: organization.slug },
      entries: page.map((entry) => ({
        id: entry.id,
        amountMinor: entry.amountMinor.toString(),
        currency: entry.currency,
        reference: entry.reference,
        description: entry.description,
        createdAt: entry.createdAt.toISOString(),
      })),
      nextCursor: entries.length > PAGE_SIZE ? page.at(-1)?.id ?? null : null,
    };
  }
  async walletEntry(actorUserId: string, rawOrganizationId: unknown, rawEntryId: unknown) {
    const organizationId = this.requireUuid(rawOrganizationId, 'organization');
    const entryId = this.requireUuid(rawEntryId, 'transaction');
    const organization = await this.store.findOrganization(organizationId);
    if (!organization) throw new NotFoundException();
    const entry = await this.store.walletEntry(organizationId, entryId);
    if (!entry) throw new NotFoundException();
    await this.recordIdentity(actorUserId, 'platform.billing.transactions_viewed', {
      organizationId,
      transactionId: entryId,
    });
    return {
      organization: { id: organization.id, name: organization.name, slug: organization.slug },
      entry: {
        id: entry.id,
        amountMinor: entry.amountMinor.toString(),
        currency: entry.currency,
        reference: entry.reference,
        description: entry.description,
        createdAt: entry.createdAt.toISOString(),
      },
    };
  }

  async voiceUsage(
    actorUserId: string,
    rawOrganizationId: unknown,
    query: { cursor?: string; from?: string; to?: string } = {},
  ) {
    const organizationId =
      rawOrganizationId === undefined || rawOrganizationId === null || rawOrganizationId === ''
        ? undefined
        : this.requireUuid(rawOrganizationId, 'organization');
    if (query.cursor !== undefined) this.requireUuid(query.cursor, 'usage');
    const from = this.dateFilter(query.from, 'from');
    const to = this.dateFilter(query.to, 'to');
    if (from && to && from >= to)
      invalid('invalid_date_range', 'The start date must be before the end date.');
    const rows = await this.store.voiceUsage({
      organizationId,
      cursor: query.cursor,
      from,
      to,
      limit: PAGE_SIZE + 1,
    });
    const page = rows.slice(0, PAGE_SIZE);
    await this.recordIdentity(actorUserId, 'platform.billing.transactions_viewed', {
      count: page.length,
      ...(organizationId === undefined ? {} : { organizationId }),
      resource: 'voice_usage',
    });
    return {
      events: page.map((event) => this.voiceUsageView(event)),
      nextCursor: rows.length > PAGE_SIZE ? page.at(-1)?.id ?? null : null,
    };
  }

  async payments(
    actorUserId: string,
    rawOrganizationId: unknown,
    cursor?: string,
    limit = PAGE_SIZE,
  ) {
    const organizationId =
      rawOrganizationId === undefined || rawOrganizationId === null || rawOrganizationId === ''
        ? undefined
        : this.requireUuid(rawOrganizationId, 'organization');
    if (cursor !== undefined) this.requireUuid(cursor, 'payment request');
    const requests = await this.store.topUpRequests({
      organizationId,
      cursor,
      limit: Math.min(limit + 1, 101),
    });
    const page = requests.slice(0, limit);

    await this.recordIdentity(actorUserId, 'platform.billing.payments_viewed', {
      count: page.length,
      ...(organizationId === undefined ? {} : { organizationId }),
    });

    return {
      payments: page.map((request) => ({
        id: request.id,
        organizationId: request.organizationId,
        organizationName: request.organizationName,
        organizationSlug: request.organizationSlug,
        amountMinor: request.amountMinor.toString(),
        currency: request.currency,
        createdById: request.createdById,
        createdAt: request.createdAt.toISOString(),
        paymentIntentId: request.paymentIntentId ?? null,
        status: request.paymentStatus ?? 'PENDING',
        provider: request.provider ?? null,
        environment: request.environment ?? null,
        providerReference: request.providerReference ?? null,
      })),
      nextCursor: requests.length > limit ? page.at(-1)?.id ?? null : null,
    };
  }

  async reconciliation(actorUserId: string) {
    const negativeWallets = await this.store.negativeWallets();
    const alerts = negativeWallets.map((wallet) => ({
      organizationId: wallet.organizationId,
      organizationName: wallet.organizationName,
      currency: wallet.currency,
      reason: 'negative_wallet_balance',
    }));

    const paymentAlerts = this.store.paymentReconciliation
      ? await this.store.paymentReconciliation()
      : [];
    const voiceAlerts = this.store.voiceReconciliation
      ? await this.store.voiceReconciliation()
      : [];

    await this.recordIdentity(actorUserId, 'platform.billing.reconciliation_viewed', {
      alertCount: alerts.length,
      paymentAlertCount: paymentAlerts.length,
      voiceAlertCount: voiceAlerts.length,
    });

    return {
      alerts,
      paymentAlerts: paymentAlerts.map((payment) => ({
        paymentIntentId: payment.paymentIntentId,
        organizationId: payment.organizationId,
        organizationName: payment.organizationName,
        organizationSlug: payment.organizationSlug,
        amountMinor: payment.amountMinor.toString(),
        currency: payment.currency,
        status: payment.status,
        provider: payment.provider,
        environment: payment.environment,
        providerReference: payment.providerReference,
        updatedAt: payment.updatedAt.toISOString(),
      })),
      voiceAlerts: voiceAlerts.map((alert) => ({
        id: alert.id,
        organizationId: alert.organizationId,
        organizationName: alert.organizationName,
        organizationSlug: alert.organizationSlug,
        attemptId: alert.attemptId,
        source: alert.source,
        sessionId: alert.sessionId,
        receiptEventKey: alert.receiptEventKey,
        reasonCode: alert.reasonCode,
        status: alert.status,
        attempts: alert.attempts,
        lastError: alert.lastError,
        updatedAt: alert.updatedAt.toISOString(),
      })),
      unmatchedTransactions: [] as const,
      notAvailable: ['provider_settlement_source', 'subscriptions', 'invoices'] as const,
    };
  }

  async auditTrail(actorUserId: string, query: { action?: string; cursor?: string }) {
    const action =
      query.action === undefined || query.action === ''
        ? undefined
        : isKnownAuditAction(query.action)
          ? query.action
          : (invalid('invalid_action', 'Unknown audit action.'), undefined);
    const after =
      query.cursor === undefined
        ? undefined
        : this.requireCursor(query.cursor);

    const events = await this.auditorStore.platformAuditEvents({
      action,
      after,
      limit: PAGE_SIZE + 1,
    });
    const page = events.slice(0, PAGE_SIZE);

    await this.recordIdentity(actorUserId, 'platform.billing.audit_viewed', {
      ...(action === undefined ? {} : { action }),
    });

    return {
      events: page.map((event: AuditorAuditEventRecord) => ({
        id: event.id,
        trail: event.trail,
        action: event.action,
        outcome: event.outcome,
        scope: event.scope,
        targetType: event.targetType,
        targetId: event.targetId,
        occurredAt: event.occurredAt.toISOString(),
        actor: { userId: event.actorUserId, email: event.actorEmail },
        metadata: event.metadata,
      })),
      nextCursor:
        events.length > PAGE_SIZE ? `${page.at(-1)!.trail}:${page.at(-1)!.id}` : null,
    };
  }

  async adjustWallet(
    actorUserId: string,
    rawOrganizationId: unknown,
    rawBody: unknown,
  ) {
    const organizationId = this.requireUuid(rawOrganizationId, 'organization');
    const organization = await this.store.findOrganization(organizationId);
    if (!organization) throw new NotFoundException();

    if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
      invalid('invalid_request', 'Adjustment details are required.');
    }
    const body = rawBody as Record<string, unknown>;
    const idempotencyKey = this.requireUuid(body.idempotencyKey, 'idempotency key');
    const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
    if (reason.length < 3 || reason.length > 500) {
      invalid('invalid_reason', 'Enter a reason between 3 and 500 characters.');
    }
    if (typeof body.currency !== 'string' || !/^[A-Z]{3}$/.test(body.currency)) {
      invalid('invalid_currency', 'Currency must be a three-letter code.');
    }
    const currency = body.currency;
    if (typeof body.amountMinor !== 'string' || !/^-?[1-9][0-9]{0,18}$/.test(body.amountMinor)) {
      invalid('invalid_amount', 'Enter a nonzero whole amount as text.');
    }
    const amountMinor = BigInt(body.amountMinor);
    if (amountMinor === 0n) invalid('invalid_amount', 'Adjustment amount cannot be zero.');

    let result: Awaited<ReturnType<BillingAdminStore['adjustWallet']>>;
    try {
      result = await this.store.adjustWallet({
        organizationId,
        actorUserId,
        amountMinor,
        currency,
        reason,
        idempotencyKey,
      });
    } catch (error) {
      if (error instanceof BadRequestException) {
        const response = error.getResponse();
        const code =
          typeof response === 'object' && response !== null && 'error' in response
            ? (response as { error?: { code?: string } }).error?.code
            : undefined;
        if (code === 'insufficient_wallet_balance') {
          // The ledger transaction rolled back, so this refusal is written
          // afterwards. A failed denial write must not mask the original
          // refusal, but it is still attempted so the trail records the try.
          await this.recordRefusedAdjustment(
            actorUserId,
            organizationId,
            amountMinor,
            currency,
            reason,
            'insufficient_wallet_balance',
          );
        }
      }
      throw error;
    }

    // The store writes the success evidence for a newly created entry inside
    // the ledger transaction. An idempotent replay deliberately writes nothing,
    // so a retry cannot look like a second adjustment.
    return {
      entry: {
        id: result.entry.id,
        amountMinor: result.entry.amountMinor.toString(),
        currency: result.entry.currency,
        reference: result.entry.reference,
        description: result.entry.description,
        createdAt: result.entry.createdAt.toISOString(),
      },
      created: result.created,
    };
  }

  private async recordRefusedAdjustment(
    actorUserId: string,
    organizationId: string,
    amountMinor: bigint,
    currency: string,
    reason: string,
    reasonCode: string,
  ): Promise<void> {
    const metadata = mutationAudit({
      targetType: 'wallet',
      targetId: organizationId,
      before: null,
      change: { amountMinor: amountMinor.toString(), currency, reason },
      after: null,
      reasonCode,
    });
    try {
      await this.audit.recordIdentity({
        actorUserId,
        action: 'platform.billing.wallet_adjusted',
        outcome: 'DENIED',
        metadata,
      });
      await this.audit.record({
        organizationId,
        actorUserId,
        action: 'platform.billing.wallet_adjusted',
        scope: 'PLATFORM',
        outcome: 'DENIED',
        targetType: 'wallet',
        targetId: organizationId,
        metadata,
      });
    } catch {
      // A refusal that was not recorded is still a refusal. Keep the original
      // error visible and report the audit outage on stderr.
      process.stderr.write('[audit] Refused wallet adjustment recording unavailable.\n');
    }
  }

  private toOrganizationView(organization: {
    id: string;
    name: string;
    slug: string;
    status: 'PENDING_ACTIVATION' | 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED';
    createdAt: Date;
    memberCount: number;
    campaignCount: number;
    billingProfilePresent: boolean;
    walletBalances: readonly {
      currency: string;
      amountMinor: bigint;
      availableMinor?: bigint;
      reservedMinor?: bigint;
      entryCount: number;
      lastEntryAt: Date | null;
    }[];
    topUpRequests: readonly { currency: string; requestCount: number; totalRequestedMinor: bigint; lastRequestedAt: Date | null }[];
  }) {
    return {
      id: organization.id,
      name: organization.name,
      slug: organization.slug,
      status: organization.status,
      createdAt: organization.createdAt.toISOString(),
      memberCount: organization.memberCount,
      campaignCount: organization.campaignCount,
      billingProfilePresent: organization.billingProfilePresent,
      walletBalances: organization.walletBalances.map((balance) => ({
        currency: balance.currency,
        amountMinor: balance.amountMinor.toString(),
        availableMinor: (balance.availableMinor ?? balance.amountMinor).toString(),
        reservedMinor: (balance.reservedMinor ?? 0n).toString(),
        entryCount: balance.entryCount,
        lastEntryAt: balance.lastEntryAt?.toISOString() ?? null,
      })),
      topUpRequests: organization.topUpRequests.map((topUp) => ({
        currency: topUp.currency,
        requestCount: topUp.requestCount,
        totalRequestedMinor: topUp.totalRequestedMinor.toString(),
        lastRequestedAt: topUp.lastRequestedAt?.toISOString() ?? null,
      })),
    };
  }

  private voiceUsageView(event: BillingAdminVoiceUsage) {
    return {
      id: event.id,
      organizationId: event.organizationId,
      organizationName: event.organizationName,
      organizationSlug: event.organizationSlug,
      attemptId: event.attemptId,
      sessionId: event.sessionId,
      billedSeconds: event.billedSeconds,
      ratePerSecondMinor: event.ratePerSecondMinor.toString(),
      fixedChargeMinor: event.fixedChargeMinor.toString(),
      customerChargeMinor: event.customerChargeMinor.toString(),
      currency: event.currency,
      pricingVersion: event.pricingVersion,
      occurredAt: event.occurredAt.toISOString(),
      createdAt: event.createdAt.toISOString(),
      reversed: event.reversed,
    };
  }

  private requireUuid(value: unknown, what: string): string {
    if (typeof value !== 'string' || !UUID.test(value)) {
      invalid('invalid_request', `A valid ${what} is required.`);
    }
    return value;
  }
  private walletEntryFilters(query: { type?: string; from?: string; to?: string }): BillingAdminWalletEntryFilters {
    const type =
      query.type === undefined || query.type === ''
        ? undefined
        : ['CREDIT', 'DEBIT', 'REFUND', 'ADJUSTMENT'].includes(query.type)
          ? (query.type as BillingAdminWalletEntryFilters['type'])
          : invalid('invalid_transaction_type', 'Transaction type is not supported.');
    const from = this.dateFilter(query.from, 'from');
    const to = this.dateFilter(query.to, 'to');
    if (from && to && from >= to)
      invalid('invalid_date_range', 'The start date must be before the end date.');
    return { type, from, to };
  }
  private dateFilter(value: string | undefined, label: string): Date | undefined {
    if (!value) return undefined;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) invalid('invalid_date', `The ${label} date is invalid.`);
    if (label === 'to' && /^\d{4}-\d{2}-\d{2}$/.test(value)) date.setUTCDate(date.getUTCDate() + 1);
    return date;
  }

  private requireCursor(value: unknown): { trail: 'identity' | 'security'; eventId: string } {
    if (typeof value !== 'string') invalid('invalid_cursor', 'That position is not valid.');
    const separator = value.indexOf(':');
    const trail = separator === -1 ? '' : value.slice(0, separator);
    const eventId = separator === -1 ? '' : value.slice(separator + 1);
    if ((trail !== 'identity' && trail !== 'security') || !UUID.test(eventId)) {
      invalid('invalid_cursor', 'That position is not valid.');
    }
    return { trail, eventId };
  }

  private async recordIdentity(
    actorUserId: string,
    action:
      | 'platform.billing.overview_viewed'
      | 'platform.billing.organizations_viewed'
      | 'platform.billing.organization_viewed'
      | 'platform.billing.wallets_viewed'
      | 'platform.billing.transactions_viewed'
      | 'platform.billing.payments_viewed'
      | 'platform.billing.reconciliation_viewed'
      | 'platform.billing.audit_viewed'
      | 'platform.billing.wallet_adjusted',
    metadata: Readonly<Record<string, unknown>> = {},
  ): Promise<void> {
    assertKnownAuditAction(action);
    if (!isSafeAuditMetadata(metadata)) {
      throw new Error('Refusing to write audit metadata containing a credential-shaped key.');
    }
    await this.audit.recordIdentity({ actorUserId, action, outcome: 'SUCCESS', metadata });
  }
}
