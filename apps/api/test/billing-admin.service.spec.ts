import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';

import { BillingAdminService } from '../src/billing-admin/billing-admin.service.js';
import { BILLING_ADMIN_STORE } from '../src/billing-admin/tokens.js';
import type {
  BillingAdminNegativeWallet,
  BillingAdminOverview,
  BillingAdminStore,
  BillingAdminVoiceUsage,
  BillingAdminWalletEntry,
} from '../src/billing-admin/billing-admin.store.js';
import { AUDIT_STORE } from '../src/auth/tokens.js';
import { AUDITOR_STORE } from '../src/audit/tokens.js';
import { FakeAuditStore } from './fakes/auth.fakes.js';
const ORG_ID = '11111111-1111-1111-1111-111111111111';

class FakeBillingAdminStore implements BillingAdminStore {
  organizations = [
    {
      id: ORG_ID,
      name: 'Org One',
      slug: 'org-one',
      status: 'ACTIVE' as const,
      createdAt: new Date('2026-01-01T00:00:00Z'),
      memberCount: 1,
      campaignCount: 0,
      billingProfilePresent: true,
      walletBalances: [],
      topUpRequests: [],
    },
  ];
  private entries = new Map<string, BillingAdminWalletEntry>();
  negativeWalletsResult: BillingAdminNegativeWallet[] = [];
  voiceUsageResult: BillingAdminVoiceUsage[] = [];

  async overview(): Promise<BillingAdminOverview> {
    return { organizationCount: this.organizations.length, walletTotals: [], topUpRequests: [] };
  }
  async negativeWallets() {
    return this.negativeWalletsResult;
  }
  async listOrganizations() {
    return this.organizations;
  }
  async findOrganization(id: string) {
    return this.organizations.find((organization) => organization.id === id);
  }
  async walletEntries() {
    return [];
  }
  async walletEntry(_organizationId: string, entryId: string) {
    return this.entries.get(entryId);
  }
  async voiceUsage() {
    return this.voiceUsageResult;
  }
  async topUpRequests() {
    return [];
  }
  async adjustWallet(input: {
    organizationId: string;
    actorUserId: string;
    amountMinor: bigint;
    currency: string;
    reason: string;
    idempotencyKey: string;
  }) {
    const reference = `billing-adjustment:${input.idempotencyKey}`;
    const existing = [...this.entries.values()].find((entry) => entry.reference === reference);
    if (existing) {
      if (existing.amountMinor !== input.amountMinor || existing.currency !== input.currency) {
        throw new Error('idempotency_conflict');
      }
      return { entry: existing, created: false };
    }
    const entry: BillingAdminWalletEntry = {
      id: randomUUID(),
      amountMinor: input.amountMinor,
      currency: input.currency,
      reference,
      description: input.reason,
      createdAt: new Date(),
    };
    this.entries.set(entry.id, entry);
    return { entry, created: true };
  }
}

describe('BillingAdminService adjustments', () => {
  it('does not cap reconciliation alerts at the organization directory page size', async () => {
    const store = new FakeBillingAdminStore();
    store.negativeWalletsResult = [
      {
        organizationId: ORG_ID,
        organizationName: 'Org One',
        currency: 'UGX',
        amountMinor: -1n,
      },
    ];
    const audit = new FakeAuditStore();
    const module = await Test.createTestingModule({
      providers: [
        BillingAdminService,
        { provide: BILLING_ADMIN_STORE, useValue: store },
        { provide: AUDIT_STORE, useValue: audit },
        { provide: AUDITOR_STORE, useValue: { platformAuditEvents: async () => [] } },
      ],
    }).compile();

    const result = await module.get(BillingAdminService).reconciliation('user-1');

    expect(result.alerts).toEqual([
      {
        organizationId: ORG_ID,
        organizationName: 'Org One',
        currency: 'UGX',
        reason: 'negative_wallet_balance',
      },
    ]);
  });

  it('returns platform-wide totals from the aggregate store, including pending amounts', async () => {
    const store = new FakeBillingAdminStore();
    store.overview = async () => ({
      organizationCount: 600,
      walletTotals: [
        {
          currency: 'UGX',
          amountMinor: 5000n,
          availableMinor: 4000n,
          reservedMinor: 1000n,
          entryCount: 2,
          lastEntryAt: null,
        },
      ],
      topUpRequests: [
        {
          currency: 'UGX',
          requestCount: 2,
          totalRequestedMinor: 60900n,
          lastRequestedAt: null,
        },
      ],
    });
    const audit = new FakeAuditStore();
    const module = await Test.createTestingModule({
      providers: [
        BillingAdminService,
        { provide: BILLING_ADMIN_STORE, useValue: store },
        { provide: AUDIT_STORE, useValue: audit },
        { provide: AUDITOR_STORE, useValue: { platformAuditEvents: async () => [] } },
      ],
    }).compile();

    const result = await module.get(BillingAdminService).overview('user-1');

    expect(result.organizations.total).toBe(600);
    expect(result.walletTotals).toEqual([
      {
        currency: 'UGX',
        amountMinor: '5000',
        availableMinor: '4000',
        reservedMinor: '1000',
        entryCount: 2,
      },
    ]);
    expect(result.topUpRequests).toEqual({
      total: 2,
      totals: [{ currency: 'UGX', requestCount: 2, totalRequestedMinor: '60900' }],
    });
  });

  it('returns the created entry and leaves success evidence to the store transaction', async () => {
    const store = new FakeBillingAdminStore();
    const audit = new FakeAuditStore();
    const auditor = { platformAuditEvents: async () => [] };
    const module = await Test.createTestingModule({
      providers: [
        BillingAdminService,
        { provide: BILLING_ADMIN_STORE, useValue: store },
        { provide: AUDIT_STORE, useValue: audit },
        { provide: AUDITOR_STORE, useValue: auditor },
      ],
    }).compile();
    const service = module.get(BillingAdminService);

    const result = await service.adjustWallet('user-1', ORG_ID, {
      amountMinor: '5000',
      currency: 'UGX',
      reason: 'Correction',
      idempotencyKey: randomUUID(),
    });

    expect(result.created).toBe(true);
    expect(result.entry.amountMinor).toBe('5000');
    // A successful adjustment writes its evidence in the ledger transaction.
    // The service must not write a second, post-commit record.
    expect(audit.identityEvents).toHaveLength(0);
    expect(audit.events).toHaveLength(0);
  });

  it('serializes exact platform voice usage without converting minor units to numbers', async () => {
    const store = new FakeBillingAdminStore();
    store.voiceUsageResult = [
      {
        id: randomUUID(),
        organizationId: ORG_ID,
        organizationName: 'Org One',
        organizationSlug: 'org-one',
        attemptId: randomUUID(),
        sessionId: 'ATVId_usage',
        billedSeconds: 12,
        ratePerSecondMinor: 5n,
        fixedChargeMinor: 50n,
        customerChargeMinor: 110n,
        currency: 'UGX',
        pricingVersion: 'tariff-v1',
        occurredAt: new Date('2026-12-17T10:00:00.000Z'),
        createdAt: new Date('2026-12-17T10:00:00.000Z'),
        reversed: false,
      },
    ];
    const audit = new FakeAuditStore();
    const module = await Test.createTestingModule({
      providers: [
        BillingAdminService,
        { provide: BILLING_ADMIN_STORE, useValue: store },
        { provide: AUDIT_STORE, useValue: audit },
        { provide: AUDITOR_STORE, useValue: { platformAuditEvents: async () => [] } },
      ],
    }).compile();

    const result = await module.get(BillingAdminService).voiceUsage('user-1', ORG_ID);

    expect(result.events[0]).toMatchObject({
      customerChargeMinor: '110',
      fixedChargeMinor: '50',
      ratePerSecondMinor: '5',
      pricingVersion: 'tariff-v1',
      reversed: false,
    });
  });

  it('rejects an unknown organization before mutating', async () => {
    const store = new FakeBillingAdminStore();
    const audit = new FakeAuditStore();
    const auditor = { platformAuditEvents: async () => [] };
    const module = await Test.createTestingModule({
      providers: [
        BillingAdminService,
        { provide: BILLING_ADMIN_STORE, useValue: store },
        { provide: AUDIT_STORE, useValue: audit },
        { provide: AUDITOR_STORE, useValue: auditor },
      ],
    }).compile();
    const service = module.get(BillingAdminService);

    await expect(
      service.adjustWallet('user-1', randomUUID(), {
        amountMinor: '5000',
        currency: 'UGX',
        reason: 'Correction',
        idempotencyKey: randomUUID(),
      }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('returns the original entry for a duplicate idempotency key', async () => {
    const store = new FakeBillingAdminStore();
    const audit = new FakeAuditStore();
    const auditor = { platformAuditEvents: async () => [] };
    const module = await Test.createTestingModule({
      providers: [
        BillingAdminService,
        { provide: BILLING_ADMIN_STORE, useValue: store },
        { provide: AUDIT_STORE, useValue: audit },
        { provide: AUDITOR_STORE, useValue: auditor },
      ],
    }).compile();
    const service = module.get(BillingAdminService);
    const key = randomUUID();

    const first = await service.adjustWallet('user-1', ORG_ID, {
      amountMinor: '5000',
      currency: 'UGX',
      reason: 'Correction',
      idempotencyKey: key,
    });
    const second = await service.adjustWallet('user-1', ORG_ID, {
      amountMinor: '5000',
      currency: 'UGX',
      reason: 'Correction',
      idempotencyKey: key,
    });

    expect(second.created).toBe(false);
    expect(second.entry.id).toBe(first.entry.id);
    // A retry must not produce a second audit record for the same entry.
    expect(audit.identityEvents).toHaveLength(0);
    expect(audit.events).toHaveLength(0);
  });
});
