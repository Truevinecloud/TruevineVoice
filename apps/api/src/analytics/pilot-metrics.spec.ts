import { describe, expect, it } from 'vitest';

import {
  PilotMetricsError,
  buildPilotMetricsReport,
  serializePilotMetricsReport,
  type PilotMetricsErrorCode,
  type PilotMetricsInput,
  type PilotOrganizationRecord,
} from './pilot-metrics.js';

const FROM = '2026-12-01T00:00:00Z';
const TO = '2026-12-02T00:00:00Z';

function org(
  organizationId: string,
  evidenceClass: PilotOrganizationRecord['evidenceClass'] = 'GENUINE_PILOT',
  onboardingCompletedAt: string | null = '2026-11-30T08:00:00Z',
): PilotOrganizationRecord {
  return {
    organizationId,
    evidenceClass,
    eligible: true,
    onboardingCompletedAt,
    cohort: null,
  };
}

function baseInput(): PilotMetricsInput {
  return {
    reportGeneratedAt: '2026-12-02T01:00:00Z',
    reportingPeriod: { from: FROM, to: TO, timezone: 'Africa/Kampala' },
    organizations: [
      org('org-a', 'GENUINE_PILOT', '2026-11-30T08:00:00Z'),
      org('org-b', 'GENUINE_PILOT', '2026-11-30T09:00:00Z'),
      org('org-c', 'SYNTHETIC'),
    ],
    callAttempts: [
      {
        organizationId: 'org-a',
        campaignId: 'campaign-a',
        attemptId: 'attempt-1',
        occurredAt: '2026-12-01T01:00:00Z',
      },
      {
        organizationId: 'org-a',
        campaignId: 'campaign-b',
        attemptId: 'attempt-2',
        occurredAt: '2026-12-01T05:00:00Z',
      },
      {
        organizationId: 'org-b',
        campaignId: 'campaign-c',
        attemptId: 'attempt-3',
        occurredAt: '2026-12-01T10:00:00Z',
      },
      {
        organizationId: 'org-c',
        campaignId: 'campaign-synthetic',
        attemptId: 'attempt-synthetic',
        occurredAt: '2026-12-01T11:00:00Z',
      },
    ],
    reachedContacts: [
      {
        organizationId: 'org-a',
        campaignId: 'campaign-a',
        attemptId: 'attempt-1',
        recipientRef: 'recipient-1',
        reachedAt: '2026-12-01T01:05:00Z',
        outcomeComplete: true,
      },
      {
        organizationId: 'org-a',
        campaignId: 'campaign-b',
        attemptId: 'attempt-2',
        recipientRef: 'recipient-1',
        reachedAt: '2026-12-01T05:05:00Z',
        outcomeComplete: true,
      },
      {
        organizationId: 'org-b',
        campaignId: 'campaign-c',
        attemptId: 'attempt-3',
        recipientRef: 'recipient-2',
        reachedAt: '2026-12-01T10:30:00Z',
        outcomeComplete: true,
      },
      {
        organizationId: 'org-c',
        campaignId: 'campaign-synthetic',
        attemptId: 'attempt-synthetic',
        recipientRef: 'recipient-synthetic',
        reachedAt: '2026-12-01T11:05:00Z',
        outcomeComplete: true,
      },
    ],
    spend: [
      {
        organizationId: 'org-a',
        campaignId: 'campaign-a',
        usageEventId: 'usage-1',
        customerChargeMinor: 1_000n,
        currency: 'UGX',
        occurredAt: '2026-12-01T01:06:00Z',
        reversed: false,
        providerCostMinor: 600n,
        providerCostCurrency: 'UGX',
      },
      {
        organizationId: 'org-a',
        campaignId: 'campaign-b',
        usageEventId: 'usage-2',
        customerChargeMinor: 500n,
        currency: 'UGX',
        occurredAt: '2026-12-01T05:06:00Z',
        reversed: true,
        providerCostMinor: 300n,
        providerCostCurrency: 'UGX',
      },
      {
        organizationId: 'org-b',
        campaignId: 'campaign-c',
        usageEventId: 'usage-3',
        customerChargeMinor: 250n,
        currency: 'UGX',
        occurredAt: '2026-12-01T10:31:00Z',
        reversed: false,
        providerCostMinor: 100n,
        providerCostCurrency: 'UGX',
      },
      {
        organizationId: 'org-c',
        campaignId: 'campaign-synthetic',
        usageEventId: 'usage-synthetic',
        customerChargeMinor: 999n,
        currency: 'UGX',
        occurredAt: '2026-12-01T11:06:00Z',
        reversed: false,
        providerCostMinor: 999n,
        providerCostCurrency: 'UGX',
      },
    ],
    topUps: [
      {
        organizationId: 'org-a',
        requestId: 'topup-a1',
        evidenceClass: 'GENUINE_PILOT',
        status: 'COMPLETED',
        initiatedAt: '2026-12-01T02:00:00Z',
        settledAt: '2026-12-01T02:05:00Z',
        reversesRequestId: null,
      },
      {
        organizationId: 'org-a',
        requestId: 'topup-a2',
        evidenceClass: 'GENUINE_PILOT',
        status: 'FAILED',
        initiatedAt: '2026-12-01T02:10:00Z',
        settledAt: null,
        reversesRequestId: null,
      },
      {
        organizationId: 'org-a',
        requestId: 'topup-a3',
        evidenceClass: 'GENUINE_PILOT',
        status: 'COMPLETED',
        initiatedAt: '2026-12-01T06:00:00Z',
        settledAt: '2026-12-01T06:05:00Z',
        reversesRequestId: null,
      },
      {
        organizationId: 'org-b',
        requestId: 'topup-b1',
        evidenceClass: 'GENUINE_PILOT',
        status: 'COMPLETED',
        initiatedAt: '2026-12-01T03:00:00Z',
        settledAt: '2026-12-01T03:05:00Z',
        reversesRequestId: null,
      },
      {
        organizationId: 'org-b',
        requestId: 'topup-b-reversal',
        evidenceClass: 'GENUINE_PILOT',
        status: 'REVERSED',
        initiatedAt: '2026-12-01T04:00:00Z',
        settledAt: null,
        reversesRequestId: 'topup-b1',
      },
      {
        organizationId: 'org-b',
        requestId: 'topup-b-abandoned',
        evidenceClass: 'GENUINE_PILOT',
        status: 'ABANDONED',
        initiatedAt: '2026-12-01T04:30:00Z',
        settledAt: null,
        reversesRequestId: null,
      },
      {
        organizationId: 'org-c',
        requestId: 'topup-synthetic',
        evidenceClass: 'SYNTHETIC',
        status: 'COMPLETED',
        initiatedAt: '2026-12-01T12:00:00Z',
        settledAt: '2026-12-01T12:05:00Z',
        reversesRequestId: null,
      },
    ],
    supportRequests: [
      {
        organizationId: 'org-a',
        requestId: 'support-a1',
        evidenceClass: 'GENUINE_PILOT',
        category: 'campaigns',
        status: 'resolved',
        openedAt: '2026-12-01T01:30:00Z',
        resolvedAt: '2026-12-01T02:30:00Z',
      },
      {
        organizationId: 'org-a',
        requestId: 'support-a2',
        evidenceClass: 'GENUINE_PILOT',
        category: 'billing',
        status: 'in_progress',
        openedAt: '2026-12-01T03:00:00Z',
        resolvedAt: null,
      },
      {
        organizationId: 'org-b',
        requestId: 'support-b1',
        evidenceClass: 'GENUINE_PILOT',
        category: 'campaigns',
        status: 'closed',
        openedAt: '2026-12-01T11:00:00Z',
        resolvedAt: '2026-12-01T11:30:00Z',
      },
      {
        organizationId: 'org-c',
        requestId: 'support-synthetic',
        evidenceClass: 'SYNTHETIC',
        category: 'campaigns',
        status: 'resolved',
        openedAt: '2026-12-01T12:00:00Z',
        resolvedAt: '2026-12-01T12:10:00Z',
      },
    ],
  };
}

function expectPilotError(code: PilotMetricsErrorCode, operation: () => unknown): void {
  expect(operation).toThrowError(PilotMetricsError);
  try {
    operation();
  } catch (error) {
    expect((error as PilotMetricsError).code).toBe(code);
  }
}

describe('buildPilotMetricsReport', () => {
  it('returns a safe, labelled template for an empty period', () => {
    const input = baseInput();
    const report = buildPilotMetricsReport({
      ...input,
      organizations: [],
      callAttempts: [],
      reachedContacts: [],
      spend: [],
      topUps: [],
      supportRequests: [],
    });

    expect(report.completeness.status).toBe('INCOMPLETE');
    expect(report.acceptance).toEqual({
      status: 'AWAITING_PILOT_EVIDENCE',
      signedBy: null,
      signedAt: null,
    });
    expect(report.metrics.activation.activationRate.value).toBeNull();
    expect(report.metrics.topUpConversion.conversionRate.value).toBeNull();
    expect(report.metrics.supportBurden.perActiveOrganization.value).toBeNull();
    expect(report.metrics.costPerReachedContact.customerMinorUnitsPerContact).toBeNull();
    expect(report.metrics.spend.total).toEqual({ amountMinor: '0', currency: 'UGX' });

    const markdown = serializePilotMetricsReport(report);
    expect(markdown).toContain('# W7-02 Pilot Metrics Report');
    expect(markdown).toContain('not accepted and signs no gate');
    expect(markdown).toContain('Signed by: none');
  });

  it('uses null rather than zero for zero denominators', () => {
    const input = baseInput();
    const report = buildPilotMetricsReport({
      ...input,
      organizations: [org('org-a')],
      callAttempts: [],
      reachedContacts: [],
      spend: [],
      topUps: [],
      supportRequests: [],
    });

    expect(report.metrics.activation.eligibleOrganizations).toBe(1);
    expect(report.metrics.activation.activationRate).toEqual({
      numerator: 0,
      denominator: 1,
      value: 0,
    });
    expect(report.metrics.timeToValue.medianMs).toBeNull();
    expect(report.metrics.topUpConversion.conversionRate.value).toBe(0);
    expect(report.metrics.supportBurden.perActiveOrganization.value).toBeNull();
    expect(report.metrics.costPerReachedContact.reachedContacts).toBe(0);
    expect(report.metrics.costPerReachedContact.customerMinorUnitsPerContact).toBeNull();
  });

  it('computes every metric from genuine pilot evidence and rejects no valid record', () => {
    const report = buildPilotMetricsReport(baseInput());
    const m = report.metrics;

    expect(report.participatingOrganizations).toEqual(['org-a', 'org-b']);
    expect(m.activation).toMatchObject({
      eligibleOrganizations: 2,
      onboardedOrganizations: 2,
      activatedOrganizations: 2,
      activationRate: { numerator: 2, denominator: 2, value: 1 },
    });
    expect(m.timeToValue).toMatchObject({
      measuredOrganizations: 2,
      medianMs: 76_650_000,
      p90Ms: 91_800_000,
      pendingOrganizationIds: [],
    });
    expect(m.topUpConversion).toMatchObject({
      eligibleOrganizations: 2,
      initiatedOrganizations: 2,
      completedOrganizations: 1,
      conversionRate: { numerator: 1, denominator: 2, value: 0.5 },
      failedRequests: 1,
      abandonedRequests: 1,
      reversedRequests: 1,
      repeatTopUpOrganizations: 1,
      genuineRequests: 6,
    });
    expect(m.topUpConversion.firstSuccessfulTopUps).toEqual([
      {
        organizationId: 'org-a',
        requestId: 'topup-a1',
        settledAt: '2026-12-01T02:05:00.000Z',
      },
    ]);
    expect(m.repeatUse).toMatchObject({
      repeatCampaignOrganizations: 1,
      repeatExecutionOrganizations: 0,
    });
    expect(m.repeatUse.usageFrequency).toEqual([
      { organizationId: 'org-a', campaignsWithReachedContacts: 2, activeUtcDays: 1 },
      { organizationId: 'org-b', campaignsWithReachedContacts: 1, activeUtcDays: 1 },
    ]);
    expect(m.repeatUse.cohorts).toEqual([
      {
        cohort: '2026-11',
        eligibleOrganizations: 2,
        activatedOrganizations: 2,
        repeatUseOrganizations: 1,
      },
    ]);
    expect(m.spend).toMatchObject({
      total: { amountMinor: '1250', currency: 'UGX' },
      reversals: { amountMinor: '500', currency: 'UGX' },
      reversedEvents: 1,
      billableEvents: 2,
      providerCost: { amountMinor: '700', currency: 'UGX' },
      providerCostAvailable: true,
    });
    expect(m.spend.byOrganization).toEqual([
      { organizationId: 'org-a', spend: { amountMinor: '1000', currency: 'UGX' } },
      { organizationId: 'org-b', spend: { amountMinor: '250', currency: 'UGX' } },
    ]);
    expect(m.costPerReachedContact).toMatchObject({
      attempts: 3,
      reachedContacts: 3,
      attemptsWithoutOutcome: 0,
      incompleteOutcomeRecords: 0,
      retries: 0,
      customerMinorUnitsPerContact: '416666667',
      providerMinorUnitsPerContact: '233333333',
    });
    expect(m.supportBurden).toMatchObject({
      requests: 3,
      perActiveOrganization: { numerator: 3, denominator: 2, value: 1.5 },
      openRequests: 1,
      resolvedRequests: 2,
      cancelledRequests: 0,
      medianResolutionMs: 2_700_000,
      p90ResolutionMs: 3_600_000,
      recurringCategories: ['campaigns'],
    });
    expect(report.completeness.status).toBe('COMPLETE_FOR_PILOT_PERIOD');
    expect(report.acceptance.status).toBe('AWAITING_MANUAL_ACCEPTANCE');
  });

  it('excludes synthetic, development-test and production-test evidence', () => {
    const input = baseInput();
    const report = buildPilotMetricsReport({
      ...input,
      organizations: [
        ...input.organizations,
        org('org-dev', 'DEVELOPMENT_TEST'),
        org('org-prod-test', 'PRODUCTION_TEST'),
      ],
    });

    expect(report.participatingOrganizations).toEqual(['org-a', 'org-b']);
    expect(report.metrics.activation.eligibleOrganizations).toBe(2);
    expect(report.dataClassification.excludedOrganizations).toBe(3);
    expect(report.dataClassification.excludedRecords).toEqual({
      GENUINE_PILOT: 0,
      SYNTHETIC: 6,
      DEVELOPMENT_TEST: 1,
      PRODUCTION_TEST: 1,
    });
  });

  it('rejects duplicate records instead of double counting them', () => {
    const input = baseInput();
    expectPilotError('DUPLICATE_RECORD', () =>
      buildPilotMetricsReport({
        ...input,
        organizations: [...input.organizations, input.organizations[0]!],
      }),
    );
    expectPilotError('DUPLICATE_RECORD', () =>
      buildPilotMetricsReport({
        ...input,
        callAttempts: [...input.callAttempts, input.callAttempts[0]!],
      }),
    );
    expectPilotError('DUPLICATE_RECORD', () =>
      buildPilotMetricsReport({
        ...input,
        reachedContacts: [...input.reachedContacts, input.reachedContacts[0]!],
      }),
    );
    expectPilotError('DUPLICATE_RECORD', () =>
      buildPilotMetricsReport({ ...input, spend: [...input.spend, input.spend[0]!] }),
    );
    expectPilotError('DUPLICATE_RECORD', () =>
      buildPilotMetricsReport({ ...input, topUps: [...input.topUps, input.topUps[0]!] }),
    );
    expectPilotError('DUPLICATE_RECORD', () =>
      buildPilotMetricsReport({
        ...input,
        supportRequests: [...input.supportRequests, input.supportRequests[0]!],
      }),
    );
  });

  it('rejects records from outside the pilot register and evidence-class mismatches', () => {
    const input = baseInput();
    expectPilotError('UNKNOWN_ORGANIZATION', () =>
      buildPilotMetricsReport({
        ...input,
        callAttempts: [
          ...input.callAttempts.map((row, index) =>
            index === 0 ? { ...row, organizationId: 'org-outside' } : row,
          ),
        ],
      }),
    );
    expectPilotError('EVIDENCE_CLASS_MISMATCH', () =>
      buildPilotMetricsReport({
        ...input,
        topUps: input.topUps.map((row, index) =>
          index === 0 ? { ...row, evidenceClass: 'SYNTHETIC' } : row,
        ),
      }),
    );
    expectPilotError('ORPHAN_RECORD', () =>
      buildPilotMetricsReport({
        ...input,
        reachedContacts: input.reachedContacts.map((row, index) =>
          index === 0 ? { ...row, attemptId: 'attempt-missing' } : row,
        ),
      }),
    );
  });

  it('excludes failed, abandoned and reversed top-ups from conversion revenue', () => {
    const report = buildPilotMetricsReport(baseInput());
    expect(report.metrics.topUpConversion.completedOrganizations).toBe(1);
    expect(report.metrics.topUpConversion.repeatTopUpOrganizations).toBe(1);
    expect(report.metrics.topUpConversion.reversedRequests).toBe(1);
    expect(report.metrics.topUpConversion.firstSuccessfulTopUps).toHaveLength(1);
  });

  it('honours inclusive lower and exclusive upper period boundaries across offsets', () => {
    const input = baseInput();
    const report = buildPilotMetricsReport({
      ...input,
      organizations: [org('org-a')],
      reportingPeriod: {
        from: '2026-12-01T00:00:00Z',
        to: '2026-12-01T01:00:00Z',
        timezone: 'Africa/Kampala',
      },
      callAttempts: [
        {
          organizationId: 'org-a',
          campaignId: 'campaign-a',
          attemptId: 'attempt-inclusive',
          occurredAt: '2026-12-01T03:00:00+03:00',
        },
        {
          organizationId: 'org-a',
          campaignId: 'campaign-b',
          attemptId: 'attempt-exclusive',
          occurredAt: '2026-12-01T04:00:00+03:00',
        },
      ],
      reachedContacts: [],
      spend: [],
      topUps: [],
      supportRequests: [],
    });

    expect(report.metrics.costPerReachedContact.attempts).toBe(1);
    expect(report.metrics.activation.activatedOrganizations).toBe(0);
  });

  it('reports incomplete provider cost and excluded outcomes without inventing a rate', () => {
    const input = baseInput();
    const report = buildPilotMetricsReport({
      ...input,
      reachedContacts: input.reachedContacts.map((row, index) =>
        index === 0 ? { ...row, outcomeComplete: false } : row,
      ),
      spend: input.spend.map((row) =>
        row.organizationId === 'org-b' ? { ...row, providerCostMinor: null } : row,
      ),
    });
    const cost = report.metrics.costPerReachedContact;

    expect(cost.reachedContacts).toBe(2);
    expect(cost.incompleteOutcomeRecords).toBe(1);
    expect(report.metrics.spend.providerCostAvailable).toBe(false);
    expect(report.metrics.spend.providerCost).toBeNull();
    expect(cost.providerMinorUnitsPerContact).toBeNull();
    expect(cost.customerMinorUnitsPerContact).toBe('625000000');
    expect(cost.unavailableReasons).toContain('Provider cost is unavailable or incomplete for the period.');
    expect(cost.unavailableReasons).toContain('Some provider outcome records are incomplete and were excluded.');
  });

  it('deduplicates retries per recipient within a campaign', () => {
    const input = baseInput();
    const report = buildPilotMetricsReport({
      ...input,
      callAttempts: [
        ...input.callAttempts,
        {
          organizationId: 'org-a',
          campaignId: 'campaign-a',
          attemptId: 'attempt-retry',
          occurredAt: '2026-12-01T01:30:00Z',
        },
      ],
      reachedContacts: [
        ...input.reachedContacts,
        {
          organizationId: 'org-a',
          campaignId: 'campaign-a',
          attemptId: 'attempt-retry',
          recipientRef: 'recipient-1',
          reachedAt: '2026-12-01T01:35:00Z',
          outcomeComplete: true,
        },
      ],
    });
    expect(report.metrics.costPerReachedContact.attempts).toBe(4);
    expect(report.metrics.costPerReachedContact.reachedContacts).toBe(3);
    expect(report.metrics.costPerReachedContact.retries).toBe(1);
  });

  it('handles a large reporting dataset without precision loss', () => {
    const input = baseInput();
    const size = 5_000;
    const callAttempts = Array.from({ length: size }, (_, index) => ({
      organizationId: 'org-a',
      campaignId: `campaign-${index % 10}`,
      attemptId: `attempt-large-${index}`,
      occurredAt: new Date(Date.parse(FROM) + index * 1_000).toISOString(),
    }));
    const reachedContacts = callAttempts.map((attempt, index) => ({
      organizationId: 'org-a',
      campaignId: attempt.campaignId,
      attemptId: attempt.attemptId,
      recipientRef: `recipient-large-${index}`,
      reachedAt: new Date(Date.parse(attempt.occurredAt) + 500).toISOString(),
      outcomeComplete: true,
    }));
    const spend = callAttempts.map((attempt, index) => ({
      organizationId: 'org-a',
      campaignId: attempt.campaignId,
      usageEventId: `usage-large-${index}`,
      customerChargeMinor: 1n,
      currency: 'UGX',
      occurredAt: new Date(Date.parse(attempt.occurredAt) + 1_000).toISOString(),
      reversed: false,
      providerCostMinor: 1n,
      providerCostCurrency: 'UGX',
    }));

    const report = buildPilotMetricsReport({
      ...input,
      organizations: [org('org-a')],
      callAttempts,
      reachedContacts,
      spend,
      topUps: [],
      supportRequests: [],
    });

    expect(report.metrics.costPerReachedContact.attempts).toBe(size);
    expect(report.metrics.costPerReachedContact.reachedContacts).toBe(size);
    expect(report.metrics.spend.total).toEqual({ amountMinor: String(size), currency: 'UGX' });
    expect(report.metrics.repeatUse.repeatCampaignOrganizations).toBe(1);
  });
});
