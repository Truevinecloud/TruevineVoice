import { UGX, money, type Money } from '@truevine/domain';

/**
 * W7-02 pilot metrics and pilot report builder.
 *
 * This is a pure, tenant-safe calculation boundary. It does not query a
 * database, expose HTTP, sign a release gate or claim that §33 has been met.
 * Authoritative §33 text is not available in this repository, so every
 * definition below is explicitly provisional and derived from the workplan row
 * and the W7-02 assignment. An authorized evidence adapter must supply records
 * from the authoritative systems and an owner must accept the resulting report.
 *
 * Money stays in integer minor units. Rates are ratios of counts, not money.
 * All timestamps are ISO-8601 instants with an explicit UTC offset; the named
 * reporting timezone is metadata, so a period boundary is unambiguous even
 * across daylight-saving changes.
 */

export const PILOT_METRICS_SCHEMA_VERSION = 'w7-02-v1';

const MAX_DATE_RANGE_MS = 366 * 24 * 60 * 60 * 1000;
const MICRO_SCALE = 1_000_000n;
const EVIDENCE_CLASSES = [
  'GENUINE_PILOT',
  'SYNTHETIC',
  'DEVELOPMENT_TEST',
  'PRODUCTION_TEST',
] as const;
const TOP_UP_STATUSES = ['INITIATED', 'FAILED', 'ABANDONED', 'COMPLETED', 'REVERSED'] as const;
const SUPPORT_STATUSES = [
  'new',
  'triaged',
  'in_progress',
  'waiting_customer',
  'waiting_platform',
  'resolved',
  'closed',
  'cancelled',
] as const;
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

export type PilotEvidenceClass = (typeof EVIDENCE_CLASSES)[number];
export type PilotTopUpStatus = (typeof TOP_UP_STATUSES)[number];
export type PilotSupportStatus = (typeof SUPPORT_STATUSES)[number];

export type PilotMetricsErrorCode =
  | 'INVALID_REQUEST'
  | 'DUPLICATE_RECORD'
  | 'UNKNOWN_ORGANIZATION'
  | 'EVIDENCE_CLASS_MISMATCH'
  | 'ORPHAN_RECORD'
  | 'CURRENCY_MISMATCH';

export class PilotMetricsError extends Error {
  readonly code: PilotMetricsErrorCode;

  constructor(code: PilotMetricsErrorCode, message: string) {
    super(message);
    this.name = 'PilotMetricsError';
    this.code = code;
  }
}

export interface MoneyDto {
  readonly amountMinor: string;
  readonly currency: 'UGX';
}

export interface RatioDto {
  readonly numerator: number;
  readonly denominator: number;
  /** Null when the denominator is zero; never coerced to zero. */
  readonly value: number | null;
}

export interface PilotOrganizationRecord {
  readonly organizationId: string;
  readonly evidenceClass: PilotEvidenceClass;
  /** A pilot organization that was eligible to participate in the period. */
  readonly eligible: boolean;
  /** ISO instant at which onboarding finished. Null when never completed. */
  readonly onboardingCompletedAt: string | null;
  /** Optional explicit cohort label; otherwise the onboarding UTC month is used. */
  readonly cohort?: string | null;
}

export interface PilotCallAttemptRecord {
  readonly organizationId: string;
  readonly campaignId: string;
  readonly attemptId: string;
  readonly occurredAt: string;
}

export interface PilotReachedContactRecord {
  readonly organizationId: string;
  readonly campaignId: string;
  readonly attemptId: string;
  /** Opaque, non-personal key used only to deduplicate retries per recipient. */
  readonly recipientRef: string;
  readonly reachedAt: string;
  /** False when the provider outcome is missing, ambiguous or synthetic. */
  readonly outcomeComplete: boolean;
}

export interface PilotSpendRecord {
  readonly organizationId: string;
  readonly campaignId: string;
  readonly usageEventId: string;
  readonly customerChargeMinor: bigint;
  readonly currency: string;
  readonly occurredAt: string;
  readonly reversed: boolean;
  readonly providerCostMinor: bigint | null;
  readonly providerCostCurrency: string | null;
}

export interface PilotTopUpRecord {
  readonly organizationId: string;
  readonly requestId: string;
  readonly evidenceClass: PilotEvidenceClass;
  readonly status: PilotTopUpStatus;
  readonly initiatedAt: string;
  /** Required for COMPLETED; null otherwise. */
  readonly settledAt: string | null;
  /** Present on a REVERSED record that compensates an earlier completed request. */
  readonly reversesRequestId?: string | null;
}

export interface PilotSupportRequestRecord {
  readonly organizationId: string;
  readonly requestId: string;
  readonly evidenceClass: PilotEvidenceClass;
  readonly category: string;
  readonly status: PilotSupportStatus;
  readonly openedAt: string;
  readonly resolvedAt: string | null;
}

export interface PilotReportingPeriod {
  /** Inclusive lower bound. */
  readonly from: string;
  /** Exclusive upper bound. */
  readonly to: string;
  /** IANA timezone label for presentation; instants remain UTC-normalised. */
  readonly timezone: string;
}

export interface PilotMetricsInput {
  readonly reportGeneratedAt: string;
  readonly reportingPeriod: PilotReportingPeriod;
  readonly organizations: readonly PilotOrganizationRecord[];
  readonly callAttempts: readonly PilotCallAttemptRecord[];
  readonly reachedContacts: readonly PilotReachedContactRecord[];
  readonly spend: readonly PilotSpendRecord[];
  readonly topUps: readonly PilotTopUpRecord[];
  readonly supportRequests: readonly PilotSupportRequestRecord[];
}

export interface PilotMetricDefinition {
  readonly id: string;
  readonly provisionalDefinition: string;
  readonly source: string;
  readonly authoritativeDefinitionAvailable: false;
}

export interface ActivationMetricDto {
  readonly eligibleOrganizations: number;
  readonly onboardedOrganizations: number;
  readonly activatedOrganizations: number;
  readonly notActivatedOrganizations: number;
  readonly activationRate: RatioDto;
  readonly activations: readonly {
    readonly organizationId: string;
    readonly activatedAt: string;
    readonly firstMeaningfulActivity: 'VALIDATED_REACHED_CONTACT';
  }[];
}

export interface TimeToValueMetricDto {
  readonly measuredOrganizations: number;
  readonly medianMs: number | null;
  readonly p90Ms: number | null;
  readonly pendingOrganizationIds: readonly string[];
  readonly durationsMs: readonly { readonly organizationId: string; readonly durationMs: number }[];
}

export interface TopUpMetricDto {
  readonly eligibleOrganizations: number;
  readonly initiatedOrganizations: number;
  readonly completedOrganizations: number;
  readonly conversionRate: RatioDto;
  readonly firstSuccessfulTopUps: readonly {
    readonly organizationId: string;
    readonly requestId: string;
    readonly settledAt: string;
  }[];
  readonly failedRequests: number;
  readonly abandonedRequests: number;
  readonly reversedRequests: number;
  readonly repeatTopUpOrganizations: number;
  readonly genuineRequests: number;
}

export interface RepeatUseMetricDto {
  readonly repeatCampaignOrganizations: number;
  readonly repeatExecutionOrganizations: number;
  readonly usageFrequency: readonly {
    readonly organizationId: string;
    readonly campaignsWithReachedContacts: number;
    readonly activeUtcDays: number;
  }[];
  readonly cohorts: readonly {
    readonly cohort: string;
    readonly eligibleOrganizations: number;
    readonly activatedOrganizations: number;
    readonly repeatUseOrganizations: number;
  }[];
}

export interface SpendMetricDto {
  readonly total: MoneyDto;
  readonly byOrganization: readonly { readonly organizationId: string; readonly spend: MoneyDto }[];
  readonly byCampaign: readonly { readonly campaignId: string; readonly spend: MoneyDto }[];
  readonly reversals: MoneyDto;
  readonly reversedEvents: number;
  readonly billableEvents: number;
  readonly providerCost: MoneyDto | null;
  readonly providerCostAvailable: boolean;
}

export interface CostPerReachedContactMetricDto {
  readonly attempts: number;
  readonly reachedContacts: number;
  readonly attemptsWithoutOutcome: number;
  readonly incompleteOutcomeRecords: number;
  readonly retries: number;
  /**
   * Integer micro-minor units per reached contact, half-up rounded once to six
   * decimal places. Null when reachedContacts is zero. Never a float.
   */
  readonly customerMinorUnitsPerContact: string | null;
  readonly providerMinorUnitsPerContact: string | null;
  readonly unavailableReasons: readonly string[];
}

export interface SupportBurdenMetricDto {
  readonly requests: number;
  readonly perActiveOrganization: RatioDto;
  readonly byCategory: Readonly<Record<string, number>>;
  readonly openRequests: number;
  readonly resolvedRequests: number;
  readonly cancelledRequests: number;
  readonly medianResolutionMs: number | null;
  readonly p90ResolutionMs: number | null;
  readonly recurringCategories: readonly string[];
  readonly byOrganization: readonly { readonly organizationId: string; readonly requests: number }[];
}

export interface PilotMetricsDto {
  readonly activation: ActivationMetricDto;
  readonly timeToValue: TimeToValueMetricDto;
  readonly topUpConversion: TopUpMetricDto;
  readonly repeatUse: RepeatUseMetricDto;
  readonly spend: SpendMetricDto;
  readonly costPerReachedContact: CostPerReachedContactMetricDto;
  readonly supportBurden: SupportBurdenMetricDto;
}

export interface PilotMetricsReport {
  readonly schemaVersion: typeof PILOT_METRICS_SCHEMA_VERSION;
  readonly reportGeneratedAt: string;
  readonly reportingPeriod: {
    readonly from: string;
    readonly to: string;
    readonly timezone: string;
  };
  readonly participatingOrganizations: readonly string[];
  readonly metrics: PilotMetricsDto;
  readonly definitions: readonly PilotMetricDefinition[];
  readonly dataSources: readonly {
    readonly metric: string;
    readonly source: string;
    readonly authoritativeLedgerOrRecord: boolean;
  }[];
  readonly dataClassification: {
    readonly genuinePilotOrganizations: number;
    readonly excludedOrganizations: number;
    readonly excludedRecords: Readonly<Record<PilotEvidenceClass, number>>;
    readonly policy: string;
  };
  readonly completeness: {
    readonly status: 'COMPLETE_FOR_PILOT_PERIOD' | 'INCOMPLETE';
    readonly missing: readonly string[];
  };
  readonly limitations: readonly string[];
  readonly operationalFindings: readonly string[];
  readonly recommendations: readonly string[];
  readonly acceptance: {
    readonly status: 'AWAITING_PILOT_EVIDENCE' | 'AWAITING_MANUAL_ACCEPTANCE';
    readonly signedBy: null;
    readonly signedAt: null;
  };
}

interface ValidatedInput {
  readonly period: { readonly fromMs: number; readonly toMs: number };
  readonly organizations: readonly PilotOrganizationRecord[];
  readonly organizationsById: ReadonlyMap<string, PilotOrganizationRecord>;
  readonly callAttempts: readonly PilotCallAttemptRecord[];
  readonly reachedContacts: readonly PilotReachedContactRecord[];
  readonly spend: readonly PilotSpendRecord[];
  readonly topUps: readonly PilotTopUpRecord[];
  readonly supportRequests: readonly PilotSupportRequestRecord[];
  readonly excluded: Record<PilotEvidenceClass, number>;
}

function fail(code: PilotMetricsErrorCode, message: string): never {
  throw new PilotMetricsError(code, message);
}

function requiredString(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    fail('INVALID_REQUEST', `${label} must be a non-empty string.`);
  }
  return value;
}

function assertArray(value: unknown, label: string): readonly unknown[] {
  if (!Array.isArray(value)) fail('INVALID_REQUEST', `${label} must be an array.`);
  return value as readonly unknown[];
}

function parseInstant(value: unknown, label: string): number {
  const text = requiredString(value, label);
  if (!INSTANT.test(text)) {
    fail('INVALID_REQUEST', `${label} must be an ISO instant with an explicit UTC offset.`);
  }
  const parsed = Date.parse(text);
  if (!Number.isFinite(parsed)) fail('INVALID_REQUEST', `${label} is not a valid date.`);
  return parsed;
}

function iso(milliseconds: number): string {
  return new Date(milliseconds).toISOString();
}

function assertEvidenceClass(value: unknown, label: string): PilotEvidenceClass {
  if (!(EVIDENCE_CLASSES as readonly string[]).includes(String(value))) {
    fail('INVALID_REQUEST', `${label} has an unknown evidence class.`);
  }
  return value as PilotEvidenceClass;
}

function assertMinor(value: unknown, label: string): bigint {
  if (typeof value !== 'bigint' || value < 0n) {
    fail('INVALID_REQUEST', `${label} must be a non-negative bigint of minor units.`);
  }
  return value;
}

function assertUgx(value: unknown, label: string): void {
  if (value !== UGX) fail('CURRENCY_MISMATCH', `${label} must use ${UGX}.`);
}

function moneyDto(amountMinor: bigint): MoneyDto {
  const amount: Money = money(amountMinor, UGX);
  return { amountMinor: amount.amountMinor.toString(), currency: 'UGX' };
}

function ratio(numerator: number, denominator: number): RatioDto {
  return {
    numerator,
    denominator,
    value: denominator === 0 ? null : numerator / denominator,
  };
}

function perUnitMicro(amountMinor: bigint, denominator: number): string | null {
  if (denominator <= 0) return null;
  const divisor = BigInt(denominator);
  return ((amountMinor * MICRO_SCALE + divisor / 2n) / divisor).toString();
}

function percentile(sorted: readonly number[], fraction: number): number | null {
  if (sorted.length === 0) return null;
  const index = Math.max(0, Math.ceil(sorted.length * fraction) - 1);
  return sorted[index] ?? null;
}

function median(sorted: readonly number[]): number | null {
  if (sorted.length === 0) return null;
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle] ?? null;
  const lower = sorted[middle - 1];
  const upper = sorted[middle];
  if (lower === undefined || upper === undefined) return null;
  return (lower + upper) / 2;
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function sortIds(ids: Iterable<string>): string[] {
  return [...ids].sort(compareStrings);
}

function inPeriod(milliseconds: number, fromMs: number, toMs: number): boolean {
  return milliseconds >= fromMs && milliseconds < toMs;
}

function isGenuineOrganization(data: ValidatedInput, organizationId: string): boolean {
  return data.organizationsById.get(organizationId)?.evidenceClass === 'GENUINE_PILOT';
}

function utcDayKey(milliseconds: number): string {
  return iso(milliseconds).slice(0, 10);
}

function cohortKey(milliseconds: number | null): string | null {
  return milliseconds === null ? null : utcDayKey(milliseconds).slice(0, 7);
}

function validateInput(input: PilotMetricsInput): ValidatedInput {
  if (input === null || typeof input !== 'object') {
    fail('INVALID_REQUEST', 'A pilot metrics input object is required.');
  }
  parseInstant(input.reportGeneratedAt, 'reportGeneratedAt');

  const period = input.reportingPeriod;
  const fromMs = parseInstant(period?.from, 'reportingPeriod.from');
  const toMs = parseInstant(period?.to, 'reportingPeriod.to');
  requiredString(period?.timezone, 'reportingPeriod.timezone');
  if (fromMs >= toMs) fail('INVALID_REQUEST', 'reportingPeriod.from must be earlier than to.');
  if (toMs - fromMs > MAX_DATE_RANGE_MS) {
    fail('INVALID_REQUEST', 'The reporting period may not exceed 366 days.');
  }

  const organizationsById = new Map<string, PilotOrganizationRecord>();
  const organizations: PilotOrganizationRecord[] = [];
  for (const value of assertArray(input.organizations, 'organizations')) {
    const organization = value as PilotOrganizationRecord;
    const organizationId = requiredString(organization?.organizationId, 'organization.organizationId');
    if (organizationsById.has(organizationId)) {
      fail('DUPLICATE_RECORD', 'Duplicate pilot organization.');
    }
    const evidenceClass = assertEvidenceClass(
      organization.evidenceClass,
      'organization.evidenceClass',
    );
    const onboardingCompletedAt =
      organization.onboardingCompletedAt === null
        ? null
        : iso(parseInstant(organization.onboardingCompletedAt, 'organization.onboardingCompletedAt'));
    const cohort =
      organization.cohort === undefined || organization.cohort === null
        ? null
        : requiredString(organization.cohort, 'organization.cohort');
    const normalized: PilotOrganizationRecord = {
      organizationId,
      evidenceClass,
      eligible: organization.eligible === true,
      onboardingCompletedAt,
      cohort,
    };
    organizationsById.set(organizationId, normalized);
    organizations.push(normalized);
  }

  const excluded: Record<PilotEvidenceClass, number> = {
    GENUINE_PILOT: 0,
    SYNTHETIC: 0,
    DEVELOPMENT_TEST: 0,
    PRODUCTION_TEST: 0,
  };

  function organizationFor(value: { readonly organizationId?: unknown }, label: string): PilotOrganizationRecord {
    const organizationId = requiredString(value.organizationId, `${label}.organizationId`);
    const organization = organizationsById.get(organizationId);
    if (!organization) {
      fail('UNKNOWN_ORGANIZATION', `${label} refers to an organization outside the pilot register.`);
    }
    if (organization.evidenceClass !== 'GENUINE_PILOT') {
      excluded[organization.evidenceClass] += 1;
    }
    return organization;
  }

  function dedupe<T>(rows: readonly T[], id: (row: T) => string, label: string): void {
    const seen = new Set<string>();
    for (const row of rows) {
      const key = id(row);
      if (seen.has(key)) fail('DUPLICATE_RECORD', `Duplicate ${label}.`);
      seen.add(key);
    }
  }

  const callAttempts: PilotCallAttemptRecord[] = [];
  for (const value of assertArray(input.callAttempts, 'callAttempts')) {
    const attempt = value as PilotCallAttemptRecord;
    const organization = organizationFor(attempt, 'callAttempt');
    callAttempts.push({
      organizationId: organization.organizationId,
      campaignId: requiredString(attempt.campaignId, 'callAttempt.campaignId'),
      attemptId: requiredString(attempt.attemptId, 'callAttempt.attemptId'),
      occurredAt: iso(parseInstant(attempt.occurredAt, 'callAttempt.occurredAt')),
    });
  }
  dedupe(callAttempts, (row) => row.attemptId, 'call attempt');

  const reachedContacts: PilotReachedContactRecord[] = [];
  for (const value of assertArray(input.reachedContacts, 'reachedContacts')) {
    const contact = value as PilotReachedContactRecord;
    const organization = organizationFor(contact, 'reachedContact');
    if (typeof contact.outcomeComplete !== 'boolean') {
      fail('INVALID_REQUEST', 'reachedContact.outcomeComplete must be a boolean.');
    }
    reachedContacts.push({
      organizationId: organization.organizationId,
      campaignId: requiredString(contact.campaignId, 'reachedContact.campaignId'),
      attemptId: requiredString(contact.attemptId, 'reachedContact.attemptId'),
      recipientRef: requiredString(contact.recipientRef, 'reachedContact.recipientRef'),
      reachedAt: iso(parseInstant(contact.reachedAt, 'reachedContact.reachedAt')),
      outcomeComplete: contact.outcomeComplete,
    });
  }
  dedupe(reachedContacts, (row) => `${row.attemptId}|${row.recipientRef}`, 'reached contact evidence');

  const spend: PilotSpendRecord[] = [];
  for (const value of assertArray(input.spend, 'spend')) {
    const row = value as PilotSpendRecord;
    const organization = organizationFor(row, 'spend');
    assertUgx(row.currency, 'spend.currency');
    if (row.providerCostCurrency !== null && row.providerCostCurrency !== undefined) {
      assertUgx(row.providerCostCurrency, 'spend.providerCostCurrency');
    }
    spend.push({
      organizationId: organization.organizationId,
      campaignId: requiredString(row.campaignId, 'spend.campaignId'),
      usageEventId: requiredString(row.usageEventId, 'spend.usageEventId'),
      customerChargeMinor: assertMinor(row.customerChargeMinor, 'spend.customerChargeMinor'),
      currency: UGX,
      occurredAt: iso(parseInstant(row.occurredAt, 'spend.occurredAt')),
      reversed: row.reversed === true,
      providerCostMinor:
        row.providerCostMinor === null || row.providerCostMinor === undefined
          ? null
          : assertMinor(row.providerCostMinor, 'spend.providerCostMinor'),
      providerCostCurrency: row.providerCostCurrency ?? null,
    });
  }
  dedupe(spend, (row) => row.usageEventId, 'voice usage event');

  const topUps: PilotTopUpRecord[] = [];
  for (const value of assertArray(input.topUps, 'topUps')) {
    const row = value as PilotTopUpRecord;
    const organization = organizationFor(row, 'topUp');
    const evidenceClass = assertEvidenceClass(row.evidenceClass, 'topUp.evidenceClass');
    if (evidenceClass !== organization.evidenceClass) {
      fail('EVIDENCE_CLASS_MISMATCH', 'Top-up evidence class disagrees with its organization.');
    }
    if (!(TOP_UP_STATUSES as readonly string[]).includes(String(row.status))) {
      fail('INVALID_REQUEST', 'topUp.status is unknown.');
    }
    const status = row.status;
    const settledAt =
      status === 'COMPLETED'
        ? iso(parseInstant(row.settledAt, 'topUp.settledAt'))
        : null;
    topUps.push({
      organizationId: organization.organizationId,
      requestId: requiredString(row.requestId, 'topUp.requestId'),
      evidenceClass,
      status,
      initiatedAt: iso(parseInstant(row.initiatedAt, 'topUp.initiatedAt')),
      settledAt,
      reversesRequestId: row.reversesRequestId ?? null,
    });
  }
  dedupe(topUps, (row) => row.requestId, 'top-up request');

  const topUpIds = new Set(topUps.map((row) => row.requestId));
  for (const row of topUps) {
    if (row.reversesRequestId === null) continue;
    const target = topUps.find((candidate) => candidate.requestId === row.reversesRequestId);
    if (!target || target.organizationId !== row.organizationId || !topUpIds.has(target.requestId)) {
      fail('ORPHAN_RECORD', 'A top-up reversal refers to an unknown request in its organization.');
    }
  }

  const supportRequests: PilotSupportRequestRecord[] = [];
  for (const value of assertArray(input.supportRequests, 'supportRequests')) {
    const row = value as PilotSupportRequestRecord;
    const organization = organizationFor(row, 'supportRequest');
    const evidenceClass = assertEvidenceClass(
      row.evidenceClass,
      'supportRequest.evidenceClass',
    );
    if (evidenceClass !== organization.evidenceClass) {
      fail('EVIDENCE_CLASS_MISMATCH', 'Support evidence class disagrees with its organization.');
    }
    if (!(SUPPORT_STATUSES as readonly string[]).includes(String(row.status))) {
      fail('INVALID_REQUEST', 'supportRequest.status is unknown.');
    }
    const openedAt = parseInstant(row.openedAt, 'supportRequest.openedAt');
    const resolvedAt = row.resolvedAt === null ? null : parseInstant(row.resolvedAt, 'supportRequest.resolvedAt');
    if (resolvedAt !== null && resolvedAt < openedAt) {
      fail('INVALID_REQUEST', 'supportRequest.resolvedAt cannot precede openedAt.');
    }
    supportRequests.push({
      organizationId: organization.organizationId,
      requestId: requiredString(row.requestId, 'supportRequest.requestId'),
      evidenceClass,
      category: requiredString(row.category, 'supportRequest.category'),
      status: row.status,
      openedAt: iso(openedAt),
      resolvedAt: resolvedAt === null ? null : iso(resolvedAt),
    });
  }
  dedupe(supportRequests, (row) => row.requestId, 'support request');

  for (const organization of organizations) {
    if (organization.evidenceClass !== 'GENUINE_PILOT') {
      excluded[organization.evidenceClass] += 1;
    }
  }

  return {
    period: { fromMs, toMs },
    organizations,
    organizationsById,
    callAttempts,
    reachedContacts,
    spend,
    topUps,
    supportRequests,
    excluded,
  };
}

function buildActivation(
  data: ValidatedInput,
): { readonly metric: ActivationMetricDto; readonly activationByOrganization: ReadonlyMap<string, number> } {
  const eligible = data.organizations.filter(
    (organization) => organization.eligible && organization.evidenceClass === 'GENUINE_PILOT',
  );
  const activationByOrganization = new Map<string, number>();

  for (const contact of data.reachedContacts) {
    if (!isGenuineOrganization(data, contact.organizationId)) continue;
    if (!contact.outcomeComplete) continue;
    const occurredAt = Date.parse(contact.reachedAt);
    if (!inPeriod(occurredAt, data.period.fromMs, data.period.toMs)) continue;
    const previous = activationByOrganization.get(contact.organizationId);
    if (previous === undefined || occurredAt < previous) {
      activationByOrganization.set(contact.organizationId, occurredAt);
    }
  }

  const activations = sortIds(activationByOrganization.keys())
    .filter((organizationId) => eligible.some((organization) => organization.organizationId === organizationId))
    .map((organizationId) => {
      const organization = data.organizationsById.get(organizationId);
      const activatedAt = activationByOrganization.get(organizationId);
      if (!organization || activatedAt === undefined) {
        fail('INVALID_REQUEST', 'Activation evidence disappeared during aggregation.');
      }
      const onboardingMs =
        organization.onboardingCompletedAt === null
          ? null
          : Date.parse(organization.onboardingCompletedAt);
      if (onboardingMs !== null && activatedAt < onboardingMs) {
        fail('INVALID_REQUEST', 'Activation precedes onboarding completion.');
      }
      return {
        organizationId,
        activatedAt: iso(activatedAt),
        firstMeaningfulActivity: 'VALIDATED_REACHED_CONTACT' as const,
      };
    });

  const activatedOrganizations = activations.length;
  const onboardedOrganizations = eligible.filter(
    (organization) => organization.onboardingCompletedAt !== null,
  ).length;

  return {
    activationByOrganization,
    metric: {
      eligibleOrganizations: eligible.length,
      onboardedOrganizations,
      activatedOrganizations,
      notActivatedOrganizations: eligible.length - activatedOrganizations,
      activationRate: ratio(activatedOrganizations, eligible.length),
      activations,
    },
  };
}

function buildTimeToValue(
  data: ValidatedInput,
  activationByOrganization: ReadonlyMap<string, number>,
): TimeToValueMetricDto {
  const durations: { organizationId: string; durationMs: number }[] = [];
  const pendingOrganizationIds: string[] = [];

  for (const organizationId of sortIds(activationByOrganization.keys())) {
    const organization = data.organizationsById.get(organizationId);
    if (!organization || !organization.eligible || organization.evidenceClass !== 'GENUINE_PILOT') {
      continue;
    }
    const activatedAt = activationByOrganization.get(organizationId);
    const onboardingAt =
      organization.onboardingCompletedAt === null
        ? null
        : Date.parse(organization.onboardingCompletedAt);
    if (activatedAt === undefined || onboardingAt === null) {
      pendingOrganizationIds.push(organizationId);
      continue;
    }
    durations.push({ organizationId, durationMs: activatedAt - onboardingAt });
  }

  for (const organization of data.organizations) {
    if (!organization.eligible || organization.evidenceClass !== 'GENUINE_PILOT') continue;
    if (activationByOrganization.has(organization.organizationId)) continue;
    if (!pendingOrganizationIds.includes(organization.organizationId)) {
      pendingOrganizationIds.push(organization.organizationId);
    }
  }

  const sorted = durations.map((row) => row.durationMs).sort((a, b) => a - b);
  return {
    measuredOrganizations: durations.length,
    medianMs: median(sorted),
    p90Ms: percentile(sorted, 0.9),
    pendingOrganizationIds: pendingOrganizationIds.sort(compareStrings),
    durationsMs: durations.sort((a, b) => compareStrings(a.organizationId, b.organizationId)),
  };
}

function buildTopUpConversion(data: ValidatedInput, eligibleOrganizations: number): TopUpMetricDto {
  const inPeriodTopUps = data.topUps.filter((row) =>
    inPeriod(Date.parse(row.initiatedAt), data.period.fromMs, data.period.toMs),
  );
  const reversedRequests = new Set(
    inPeriodTopUps
      .filter((row) => row.status === 'REVERSED' && row.reversesRequestId !== null)
      .map((row) => row.reversesRequestId as string),
  );

  const initiatedOrganizations = new Set<string>();
  const completedByOrganization = new Map<string, { requestId: string; settledAt: string }[]>();
  let failedRequests = 0;
  let abandonedRequests = 0;

  for (const row of inPeriodTopUps) {
    if (row.evidenceClass !== 'GENUINE_PILOT') continue;
    initiatedOrganizations.add(row.organizationId);
    if (row.status === 'FAILED') failedRequests += 1;
    if (row.status === 'ABANDONED') abandonedRequests += 1;
    // Reversed targets are counted through `reversedRequests`; no separate accumulator is needed.

    if (row.status !== 'COMPLETED' || row.settledAt === null) continue;
    if (reversedRequests.has(row.requestId)) continue;
    const completed = completedByOrganization.get(row.organizationId) ?? [];
    completed.push({ requestId: row.requestId, settledAt: row.settledAt });
    completedByOrganization.set(row.organizationId, completed);
  }

  const firstSuccessfulTopUps = sortIds(completedByOrganization.keys()).map((organizationId) => {
    const entries = completedByOrganization.get(organizationId) ?? [];
    const first = [...entries].sort(
      (a, b) => Date.parse(a.settledAt) - Date.parse(b.settledAt) || compareStrings(a.requestId, b.requestId),
    )[0];
    if (!first) fail('INVALID_REQUEST', 'Completed top-up evidence disappeared during aggregation.');
    return { organizationId, requestId: first.requestId, settledAt: first.settledAt };
  });
  const completedOrganizations = completedByOrganization.size;
  const repeatTopUpOrganizations = [...completedByOrganization.values()].filter(
    (entries) => entries.length >= 2,
  ).length;

  return {
    eligibleOrganizations,
    initiatedOrganizations: initiatedOrganizations.size,
    completedOrganizations,
    conversionRate: ratio(completedOrganizations, eligibleOrganizations),
    firstSuccessfulTopUps,
    failedRequests,
    abandonedRequests,
    reversedRequests: reversedRequests.size,
    repeatTopUpOrganizations,
    genuineRequests: inPeriodTopUps.filter((row) => row.evidenceClass === 'GENUINE_PILOT').length,
  };
}

function buildRepeatUse(
  data: ValidatedInput,
  activationByOrganization: ReadonlyMap<string, number>,
): RepeatUseMetricDto {
  const eligible = data.organizations.filter(
    (organization) => organization.eligible && organization.evidenceClass === 'GENUINE_PILOT',
  );
  const campaignSets = new Map<string, Set<string>>();
  const activeDays = new Map<string, Set<string>>();

  for (const contact of data.reachedContacts) {
    if (!isGenuineOrganization(data, contact.organizationId)) continue;
    if (!contact.outcomeComplete) continue;
    const reachedAt = Date.parse(contact.reachedAt);
    if (!inPeriod(reachedAt, data.period.fromMs, data.period.toMs)) continue;
    const activationAt = activationByOrganization.get(contact.organizationId);
    if (activationAt === undefined || reachedAt < activationAt) continue;
    const campaigns = campaignSets.get(contact.organizationId) ?? new Set<string>();
    campaigns.add(contact.campaignId);
    campaignSets.set(contact.organizationId, campaigns);
    const days = activeDays.get(contact.organizationId) ?? new Set<string>();
    days.add(utcDayKey(reachedAt));
    activeDays.set(contact.organizationId, days);
  }

  const eligibleIds = new Set(eligible.map((organization) => organization.organizationId));
  const repeatCampaignOrganizations = sortIds(campaignSets.keys()).filter((organizationId) => {
    return eligibleIds.has(organizationId) && (campaignSets.get(organizationId)?.size ?? 0) >= 2;
  });
  const repeatExecutionOrganizations = sortIds(activeDays.keys()).filter((organizationId) => {
    return eligibleIds.has(organizationId) && (activeDays.get(organizationId)?.size ?? 0) >= 2;
  });

  const cohorts = new Map<string, { eligibleOrganizations: number; activatedOrganizations: number; repeatUseOrganizations: number }>();
  for (const organization of eligible) {
    const key = organization.cohort ?? cohortKey(
      organization.onboardingCompletedAt === null
        ? null
        : Date.parse(organization.onboardingCompletedAt),
    ) ?? 'UNKNOWN';
    const row = cohorts.get(key) ?? {
      eligibleOrganizations: 0,
      activatedOrganizations: 0,
      repeatUseOrganizations: 0,
    };
    row.eligibleOrganizations += 1;
    if (activationByOrganization.has(organization.organizationId)) row.activatedOrganizations += 1;
    if (repeatCampaignOrganizations.includes(organization.organizationId)) {
      row.repeatUseOrganizations += 1;
    }
    cohorts.set(key, row);
  }

  return {
    repeatCampaignOrganizations: repeatCampaignOrganizations.length,
    repeatExecutionOrganizations: repeatExecutionOrganizations.length,
    usageFrequency: sortIds(campaignSets.keys())
      .filter((organizationId) => eligibleIds.has(organizationId))
      .map((organizationId) => ({
        organizationId,
        campaignsWithReachedContacts: campaignSets.get(organizationId)?.size ?? 0,
        activeUtcDays: activeDays.get(organizationId)?.size ?? 0,
      })),
    cohorts: [...cohorts.entries()]
      .sort(([a], [b]) => compareStrings(a, b))
      .map(([cohort, values]) => ({ cohort, ...values })),
  };
}

function buildSpend(data: ValidatedInput): { readonly metric: SpendMetricDto; readonly total: bigint } {
  const billable = data.spend.filter(
    (row) =>
      isGenuineOrganization(data, row.organizationId) &&
      !row.reversed &&
      inPeriod(Date.parse(row.occurredAt), data.period.fromMs, data.period.toMs),
  );
  const reversed = data.spend.filter(
    (row) =>
      isGenuineOrganization(data, row.organizationId) &&
      row.reversed &&
      inPeriod(Date.parse(row.occurredAt), data.period.fromMs, data.period.toMs),
  );

  let total = 0n;
  let reversals = 0n;
  const byOrganization = new Map<string, bigint>();
  const byCampaign = new Map<string, bigint>();

  for (const row of billable) {
    total += row.customerChargeMinor;
    byOrganization.set(
      row.organizationId,
      (byOrganization.get(row.organizationId) ?? 0n) + row.customerChargeMinor,
    );
    byCampaign.set(
      row.campaignId,
      (byCampaign.get(row.campaignId) ?? 0n) + row.customerChargeMinor,
    );
  }
  for (const row of reversed) {
    reversals += row.customerChargeMinor;
  }

  const providerCostComplete = billable.every(
    (row) =>
      row.providerCostMinor !== null &&
      row.providerCostCurrency === UGX,
  );
  const providerCostMinor = providerCostComplete
    ? billable.reduce((sum, row) => sum + (row.providerCostMinor ?? 0n), 0n)
    : null;

  return {
    total,
    metric: {
      total: moneyDto(total),
      byOrganization: sortIds(byOrganization.keys()).map((organizationId) => ({
        organizationId,
        spend: moneyDto(byOrganization.get(organizationId) ?? 0n),
      })),
      byCampaign: sortIds(byCampaign.keys()).map((campaignId) => ({
        campaignId,
        spend: moneyDto(byCampaign.get(campaignId) ?? 0n),
      })),
      reversals: moneyDto(reversals),
      reversedEvents: reversed.length,
      billableEvents: billable.length,
      providerCost: providerCostMinor === null ? null : moneyDto(providerCostMinor),
      providerCostAvailable: providerCostMinor !== null,
    },
  };
}

function buildCostPerReachedContact(
  data: ValidatedInput,
  spend: SpendMetricDto,
): CostPerReachedContactMetricDto {
  const attempts = data.callAttempts.filter(
    (row) =>
      isGenuineOrganization(data, row.organizationId) &&
      inPeriod(Date.parse(row.occurredAt), data.period.fromMs, data.period.toMs),
  );
  const attemptIds = new Set(attempts.map((row) => row.attemptId));
  const inPeriodContacts = data.reachedContacts.filter(
    (row) =>
      isGenuineOrganization(data, row.organizationId) &&
      inPeriod(Date.parse(row.reachedAt), data.period.fromMs, data.period.toMs),
  );
  const incompleteOutcomeRecords = inPeriodContacts.filter((row) => !row.outcomeComplete).length;

  const recipientKeys = new Set<string>();
  const reachedAttemptIds = new Set<string>();
  const attemptsPerRecipient = new Map<string, number>();
  for (const row of inPeriodContacts) {
    if (!attemptIds.has(row.attemptId)) {
      fail('ORPHAN_RECORD', 'Reached contact evidence has no call attempt in the period.');
    }
    if (!row.outcomeComplete) continue;
    if (reachedAttemptIds.has(row.attemptId)) {
      fail('DUPLICATE_RECORD', 'A call attempt has more than one reached-contact outcome.');
    }
    reachedAttemptIds.add(row.attemptId);
    const key = `${row.organizationId}|${row.campaignId}|${row.recipientRef}`;
    attemptsPerRecipient.set(key, (attemptsPerRecipient.get(key) ?? 0) + 1);
    if (recipientKeys.has(key)) continue;
    recipientKeys.add(key);
  }

  const retries = [...attemptsPerRecipient.values()].reduce((sum, count) => sum + count - 1, 0);
  const reachedContacts = recipientKeys.size;
  const unavailableReasons: string[] = [];
  if (reachedContacts === 0) unavailableReasons.push('No validated reached contacts in the period.');
  if (incompleteOutcomeRecords > 0) {
    unavailableReasons.push('Some provider outcome records are incomplete and were excluded.');
  }
  if (!spend.providerCostAvailable) {
    unavailableReasons.push('Provider cost is unavailable or incomplete for the period.');
  }

  return {
    attempts: attempts.length,
    reachedContacts,
    attemptsWithoutOutcome: attempts.filter((row) => !reachedAttemptIds.has(row.attemptId)).length,
    incompleteOutcomeRecords,
    retries,
    customerMinorUnitsPerContact: perUnitMicro(BigInt(spend.total.amountMinor), reachedContacts),
    providerMinorUnitsPerContact:
      spend.providerCost === null
        ? null
        : perUnitMicro(BigInt(spend.providerCost.amountMinor), reachedContacts),
    unavailableReasons,
  };
}

function buildSupportBurden(
  data: ValidatedInput,
  activatedOrganizations: number,
): SupportBurdenMetricDto {
  const requests = data.supportRequests.filter((row) =>
    inPeriod(Date.parse(row.openedAt), data.period.fromMs, data.period.toMs),
  );
  const genuine = requests.filter((row) => row.evidenceClass === 'GENUINE_PILOT');
  const byCategory: Record<string, number> = {};
  const byOrganization = new Map<string, number>();
  const resolutions: number[] = [];

  let openRequests = 0;
  let resolvedRequests = 0;
  let cancelledRequests = 0;

  for (const row of genuine) {
    byCategory[row.category] = (byCategory[row.category] ?? 0) + 1;
    byOrganization.set(row.organizationId, (byOrganization.get(row.organizationId) ?? 0) + 1);
    if (row.status === 'cancelled') cancelledRequests += 1;
    else if (row.status === 'resolved' || row.status === 'closed') resolvedRequests += 1;
    else openRequests += 1;
    if (row.resolvedAt !== null) {
      resolutions.push(Date.parse(row.resolvedAt) - Date.parse(row.openedAt));
    }
  }

  resolutions.sort((a, b) => a - b);
  const recurringCategories = sortIds(
    Object.entries(byCategory)
      .filter(([, count]) => count >= 2)
      .map(([category]) => category),
  );

  return {
    requests: genuine.length,
    perActiveOrganization: ratio(genuine.length, activatedOrganizations),
    byCategory,
    openRequests,
    resolvedRequests,
    cancelledRequests,
    medianResolutionMs: median(resolutions),
    p90ResolutionMs: percentile(resolutions, 0.9),
    recurringCategories,
    byOrganization: sortIds(byOrganization.keys()).map((organizationId) => ({
      organizationId,
      requests: byOrganization.get(organizationId) ?? 0,
    })),
  };
}

const DEFINITIONS: readonly PilotMetricDefinition[] = Object.freeze([
  {
    id: 'activation',
    provisionalDefinition:
      'An eligible genuine-pilot organization is activated at its first validated reached contact in the period. Account creation and sign-in do not count.',
    source: 'W7-02 assignment; pilot acceptance register',
    authoritativeDefinitionAvailable: false,
  },
  {
    id: 'time-to-value',
    provisionalDefinition:
      'Elapsed time from onboarding completion to the first validated reached contact. Median and nearest-rank p90 use integer milliseconds; organizations without value are listed separately.',
    source: 'W7-02 assignment',
    authoritativeDefinitionAvailable: false,
  },
  {
    id: 'top-up-conversion',
    provisionalDefinition:
      'Distinct eligible organizations with a successful, non-reversed top-up divided by eligible organizations. Pending, failed, abandoned, duplicated and reversed requests are excluded.',
    source: 'W7-02 assignment; durable payment intents and wallet ledger',
    authoritativeDefinitionAvailable: false,
  },
  {
    id: 'repeat-use',
    provisionalDefinition:
      'Repeat use is a second campaign with a validated reached contact, or reached contacts on a second UTC day, after activation. Sign-ins never count.',
    source: 'W7-02 assignment; call attempts and validated outcomes',
    authoritativeDefinitionAvailable: false,
  },
  {
    id: 'spend',
    provisionalDefinition:
      'Customer usage spend is the sum of unreversed voice usage charges from the authoritative ledger, in integer UGX minor units, reconciled by usage event.',
    source: 'W5-03 analytics; immutable wallet ledger and usage settlement',
    authoritativeDefinitionAvailable: false,
  },
  {
    id: 'cost-per-reached-contact',
    provisionalDefinition:
      'Billable spend divided by distinct validated recipient outcomes per campaign, with retries deduplicated. Zero reached contacts yields null, never zero or infinity.',
    source: 'W7-02 assignment; W5-03 analytics; usage settlement',
    authoritativeDefinitionAvailable: false,
  },
  {
    id: 'support-burden',
    provisionalDefinition:
      'Genuine pilot support requests, categories, open/resolved state and resolution times from the external pilot support log. Synthetic examples are excluded.',
    source: 'W7-01 pilot support log template; external support register',
    authoritativeDefinitionAvailable: false,
  },
]);

const DATA_SOURCES: readonly {
  readonly metric: string;
  readonly source: string;
  readonly authoritativeLedgerOrRecord: boolean;
}[] = Object.freeze([
  {
    metric: 'activation, time-to-value, repeat use',
    source: 'Pilot register, campaign call attempts and validated recipient outcomes',
    authoritativeLedgerOrRecord: true,
  },
  {
    metric: 'top-up conversion',
    source: 'Durable payment intents and compensating reversals',
    authoritativeLedgerOrRecord: true,
  },
  {
    metric: 'spend, cost per reached contact',
    source: 'Append-only wallet ledger, voice usage events and usage reversals',
    authoritativeLedgerOrRecord: true,
  },
  {
    metric: 'support burden',
    source: 'External access-controlled pilot support log',
    authoritativeLedgerOrRecord: true,
  },
  {
    metric: 'provider cost',
    source: 'Provider cost evidence on voice usage events; unavailable until complete',
    authoritativeLedgerOrRecord: false,
  },
]);

/**
 * Builds a pilot report. The report is a capability demonstration and evidence
 * container; it never signs or completes W7-02 on behalf of a human approver.
 */
export function buildPilotMetricsReport(input: PilotMetricsInput): PilotMetricsReport {
  const data = validateInput(input);
  const activation = buildActivation(data);
  const timeToValue = buildTimeToValue(data, activation.activationByOrganization);
  const topUpConversion = buildTopUpConversion(data, activation.metric.eligibleOrganizations);
  const repeatUse = buildRepeatUse(data, activation.activationByOrganization);
  const spend = buildSpend(data);
  const costPerReachedContact = buildCostPerReachedContact(data, spend.metric);
  const supportBurden = buildSupportBurden(data, activation.metric.activatedOrganizations);

  const genuineOrganizations = data.organizations.filter(
    (organization) => organization.evidenceClass === 'GENUINE_PILOT',
  );
  const missing: string[] = [];
  if (genuineOrganizations.length === 0) {
    missing.push('No genuine pilot organizations were supplied.');
  }
  if (activation.metric.activatedOrganizations === 0) {
    missing.push('No organization achieved the provisional activation outcome.');
  }
  if (timeToValue.measuredOrganizations === 0) {
    missing.push('Time-to-value has no measurable organization/onboarding pair.');
  }
  if (topUpConversion.completedOrganizations === 0) {
    missing.push('No successful top-up was evidenced.');
  }
  if (costPerReachedContact.reachedContacts === 0) {
    missing.push('No validated reached contact was evidenced.');
  }
  if (!spend.metric.providerCostAvailable) {
    missing.push('Provider cost evidence is unavailable or incomplete.');
  }
  if (costPerReachedContact.incompleteOutcomeRecords > 0) {
    missing.push('Some provider outcome records are incomplete.');
  }
  if (supportBurden.requests === 0) {
    missing.push('No genuine support request was evidenced.');
  }

  const limitations: readonly string[] = [
    'Authoritative §33 text is unavailable locally; every definition here is provisional and must be revalidated against it.',
    'Synthetic, development-test and production-test records are excluded from every primary metric and counted separately.',
    'No approved production tariff is evidenced, so provider cost per reached contact may be unavailable.',
    'Support burden depends on an external access-controlled log; repository templates and examples are not evidence.',
    'No payment provider live collection is evidenced, so top-up conversion may legitimately be not measured for a pilot.',
    'This artifact records no business acceptance and does not sign any release gate.',
  ];

  const operationalFindings: string[] = [];
  if (genuineOrganizations.length === 0) {
    operationalFindings.push('No genuine pilot activity was supplied; this report is a labelled template.');
  }
  if (costPerReachedContact.incompleteOutcomeRecords > 0) {
    operationalFindings.push(
      `${costPerReachedContact.incompleteOutcomeRecords} incomplete provider outcome record(s) were excluded.`,
    );
  }
  if (topUpConversion.failedRequests + topUpConversion.abandonedRequests > 0) {
    operationalFindings.push(
      `${topUpConversion.failedRequests} failed and ${topUpConversion.abandonedRequests} abandoned top-up request(s) were observed but excluded from revenue conversion.`,
    );
  }
  if (supportBurden.recurringCategories.length > 0) {
    operationalFindings.push(
      `Recurring support categories: ${supportBurden.recurringCategories.join(', ')}.`,
    );
  }
  if (operationalFindings.length === 0) {
    operationalFindings.push('No additional operational finding was derived from the supplied evidence.');
  }

  const recommendations: readonly string[] = [
    'Obtain authoritative §33 definitions and revalidate every provisional metric before acceptance.',
    'Run and accept real W7-01 pilot activity; do not substitute synthetic evidence.',
    'Approve a production tariff and provider cost source before claiming cost per reached contact.',
    'Use the approved external support log and resolve recurring categories.',
    'Have Product/Data and the authorized owner accept the final report manually.',
  ];

  return {
    schemaVersion: PILOT_METRICS_SCHEMA_VERSION,
    reportGeneratedAt: iso(parseInstant(input.reportGeneratedAt, 'reportGeneratedAt')),
    reportingPeriod: {
      from: iso(Date.parse(input.reportingPeriod.from)),
      to: iso(Date.parse(input.reportingPeriod.to)),
      timezone: input.reportingPeriod.timezone,
    },
    participatingOrganizations: sortIds(
      genuineOrganizations.map((organization) => organization.organizationId),
    ),
    metrics: {
      activation: activation.metric,
      timeToValue,
      topUpConversion,
      repeatUse,
      spend: spend.metric,
      costPerReachedContact,
      supportBurden,
    },
    definitions: DEFINITIONS,
    dataSources: DATA_SOURCES,
    dataClassification: {
      genuinePilotOrganizations: genuineOrganizations.length,
      excludedOrganizations: data.organizations.length - genuineOrganizations.length,
      excludedRecords: data.excluded,
      policy:
        'Only GENUINE_PILOT organizations and records are included in primary metrics. Other classes are counted but excluded.',
    },
    completeness: {
      status: missing.length === 0 ? 'COMPLETE_FOR_PILOT_PERIOD' : 'INCOMPLETE',
      missing,
    },
    limitations,
    operationalFindings,
    recommendations,
    acceptance: {
      status: genuineOrganizations.length === 0 ? 'AWAITING_PILOT_EVIDENCE' : 'AWAITING_MANUAL_ACCEPTANCE',
      signedBy: null,
      signedAt: null,
    },
  };
}

/** Deterministic Markdown rendering of the report, safe to store outside the repository. */
export function serializePilotMetricsReport(report: PilotMetricsReport): string {
  const m = report.metrics;
  const lines: string[] = [
    '# W7-02 Pilot Metrics Report',
    '',
    `Schema: \`${report.schemaVersion}\``,
    `Reporting period: ${report.reportingPeriod.from} (inclusive) to ${report.reportingPeriod.to} (exclusive), ${report.reportingPeriod.timezone}`,
    `Generated at: ${report.reportGeneratedAt}`,
    '',
    '> Provisional definitions only. Authoritative §33 text is unavailable locally. This report is not accepted and signs no gate.',
    '',
    '## Data classification',
    '',
    `Genuine pilot organizations: ${report.dataClassification.genuinePilotOrganizations}`,
    `Excluded organizations: ${report.dataClassification.excludedOrganizations}`,
    `Excluded records: ${JSON.stringify(report.dataClassification.excludedRecords)}`,
    '',
    '## Metrics',
    '',
    `| Metric | Value |`,
    `| --- | --- |`,
    `| Activation | ${m.activation.activatedOrganizations}/${m.activation.eligibleOrganizations} (${formatRatio(m.activation.activationRate)}) |`,
    `| Time-to-value median / p90 | ${formatMs(m.timeToValue.medianMs)} / ${formatMs(m.timeToValue.p90Ms)} |`,
    `| Top-up conversion | ${m.topUpConversion.completedOrganizations}/${m.topUpConversion.eligibleOrganizations} (${formatRatio(m.topUpConversion.conversionRate)}) |`,
    `| Repeat-use organizations | ${m.repeatUse.repeatCampaignOrganizations} campaign / ${m.repeatUse.repeatExecutionOrganizations} day |`,
    `| Spend | ${m.spend.total.amountMinor} ${m.spend.total.currency} |`,
    `| Reversals | ${m.spend.reversals.amountMinor} ${m.spend.reversals.currency} |`,
    `| Reached contacts | ${m.costPerReachedContact.reachedContacts} from ${m.costPerReachedContact.attempts} attempts |`,
    `| Customer minor units/contact | ${m.costPerReachedContact.customerMinorUnitsPerContact ?? 'unavailable'} |`,
    `| Provider minor units/contact | ${m.costPerReachedContact.providerMinorUnitsPerContact ?? 'unavailable'} |`,
    `| Support requests | ${m.supportBurden.requests} (${formatRatio(m.supportBurden.perActiveOrganization)} per active organization) |`,
    '',
    '## Definitions',
    '',
    ...report.definitions.flatMap((definition) => [
      `- **${definition.id}**: ${definition.provisionalDefinition} (source: ${definition.source})`,
    ]),
    '',
    '## Data sources',
    '',
    ...report.dataSources.map(
      (source) => `- ${source.metric}: ${source.source} (authoritative: ${source.authoritativeLedgerOrRecord})`,
    ),
    '',
    '## Completeness',
    '',
    `Status: ${report.completeness.status}`,
    ...report.completeness.missing.map((item) => `- Missing: ${item}`),
    '',
    '## Limitations',
    '',
    ...report.limitations.map((item) => `- ${item}`),
    '',
    '## Operational findings',
    '',
    ...report.operationalFindings.map((item) => `- ${item}`),
    '',
    '## Recommendations',
    '',
    ...report.recommendations.map((item) => `- ${item}`),
    '',
    `## Acceptance: ${report.acceptance.status}`,
    '',
    'Signed by: none. Signed at: none. Owner acceptance remains outstanding.',
    '',
  ];
  return lines.join('\n');
}

function formatRatio(value: RatioDto): string {
  return value.value === null ? 'n/a (zero denominator)' : value.value.toFixed(6);
}

function formatMs(value: number | null): string {
  return value === null ? 'not measured' : `${value} ms`;
}
