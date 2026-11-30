import { BadRequestException, Inject, Injectable } from '@nestjs/common';

import { buildPilotMetricsReport, serializePilotMetricsReport, type PilotMetricsInput, type PilotSpendRecord } from '../analytics/pilot-metrics.js';
import {
  PrismaAnalyticsReadAdapter,
  type AnalyticsDatabase,
} from '../analytics/analytics-read-adapter.js';
import { DATABASE_CLIENT } from '../tokens.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_DATE_RANGE_MS = 366 * 24 * 60 * 60 * 1000;

interface Query {
  readonly from?: unknown;
  readonly to?: unknown;
  readonly timezone?: unknown;
  readonly organizationIds?: unknown;
  readonly format?: unknown;
}

interface PilotMetricsDatabase {
  organization: {
    findMany(args: unknown): Promise<Array<{ readonly id: string; readonly createdAt: Date }>>;
  };
  callAttempt: {
    findMany(args: unknown): Promise<
      Array<{
        readonly organizationId: string;
        readonly id: string;
        readonly campaignId: string;
        readonly recipientId: string;
        readonly createdAt: Date;
        readonly state: string;
      }>
    >;
  };
  voiceUsageEvent: {
    findMany(args: unknown): Promise<
      Array<{
        readonly id: string;
        readonly organizationId: string;
        readonly attemptId: string;
        readonly customerChargeMinor: bigint;
        readonly currency: string;
        readonly occurredAt: Date;
        readonly providerCostMinor: bigint | null;
        readonly providerCostCurrency: string | null;
      }>
    >;
  };
  voiceUsageReversal: {
    findMany(args: unknown): Promise<Array<{ readonly usageEventId: string }>>;
  };
  paymentIntent: {
    findMany(args: unknown): Promise<
      Array<{
        readonly organizationId: string;
        readonly id: string;
        readonly status: string;
        readonly createdAt: Date;
        readonly updatedAt: Date;
      }>
    >;
  };
  supportAccessSession: {
    findMany(args: unknown): Promise<
      Array<{
        readonly organizationId: string;
        readonly id: string;
        readonly reasonCode: string;
        readonly createdAt: Date;
        readonly revokedAt: Date | null;
      }>
    >;
  };
}

@Injectable()
export class PilotMetricsReportService {
  constructor(@Inject(DATABASE_CLIENT) private readonly prisma: PilotMetricsDatabase) {}

  async report(raw: Query) {
    const from = parseDate(raw.from, 'from');
    const to = parseDate(raw.to, 'to');
    if (from.getTime() >= to.getTime()) {
      throw new BadRequestException('from must be earlier than to.');
    }
    if (to.getTime() - from.getTime() > MAX_DATE_RANGE_MS) {
      throw new BadRequestException('The reporting period may not exceed 366 days.');
    }
    const timezone = typeof raw.timezone === 'string' && raw.timezone.trim().length > 0
      ? raw.timezone.trim()
      : 'UTC';
    const organizationIds = parseOrganizationIds(raw.organizationIds);

    const allOrganizations = await this.prisma.organization.findMany({
      select: { id: true, createdAt: true },
      orderBy: { id: 'asc' },
    });
    const selected = new Set(organizationIds);
    const organizations = allOrganizations.map((organization) => ({
      organizationId: organization.id,
      evidenceClass: (selected.has(organization.id) ? 'GENUINE_PILOT' : 'SYNTHETIC') as
        | 'GENUINE_PILOT'
        | 'SYNTHETIC',
      eligible: selected.has(organization.id),
      onboardingCompletedAt: selected.has(organization.id)
        ? organization.createdAt.toISOString()
        : null,
      cohort: null,
    }));

    const selectedIds = [...selected];
    const attempts = selectedIds.length === 0
      ? []
      : await this.prisma.callAttempt.findMany({
          where: {
            organizationId: { in: selectedIds },
            createdAt: { gte: from, lt: to },
          },
          select: {
            organizationId: true,
            id: true,
            campaignId: true,
            recipientId: true,
            createdAt: true,
            state: true,
          },
          orderBy: [{ organizationId: 'asc' }, { id: 'asc' }],
        });

    const attemptCampaignById = new Map(attempts.map((attempt) => [attempt.id, attempt.campaignId]));
    const reachedContacts = attempts
      .filter((attempt) => attempt.state === 'ANSWERED' || attempt.state === 'COMPLETED')
      .map((attempt) => ({
        organizationId: attempt.organizationId,
        campaignId: attempt.campaignId,
        attemptId: attempt.id,
        recipientRef: attempt.recipientId,
        reachedAt: attempt.createdAt.toISOString(),
        outcomeComplete: true,
      }));

    const adapter = new PrismaAnalyticsReadAdapter(this.prisma as unknown as AnalyticsDatabase);
    const spend: PilotSpendRecord[] = [];

    if (selectedIds.length > 0) {
      await Promise.all(selectedIds.map(async (organizationId) => {
        await adapter.report(organizationId, { from, to });
      }));

      const usageRows = await this.prisma.voiceUsageEvent.findMany({
        where: {
          organizationId: { in: selectedIds },
          attemptId: { in: attempts.map((attempt) => attempt.id) },
        },
        select: {
          id: true,
          organizationId: true,
          attemptId: true,
          customerChargeMinor: true,
          currency: true,
          occurredAt: true,
          providerCostMinor: true,
          providerCostCurrency: true,
        },
        orderBy: [{ organizationId: 'asc' }, { id: 'asc' }],
      });
      const reversalRows = usageRows.length === 0
        ? []
        : await this.prisma.voiceUsageReversal.findMany({
            where: {
              organizationId: { in: selectedIds },
              usageEventId: { in: usageRows.map((row) => row.id) },
            },
            select: { usageEventId: true },
          });
      const reversedIds = new Set(reversalRows.map((row) => row.usageEventId));

      for (const row of usageRows) {
        const campaignId = attemptCampaignById.get(row.attemptId);
        if (campaignId === undefined) continue;
        spend.push({
          organizationId: row.organizationId,
          campaignId: campaignId as string,
          usageEventId: row.id,
          customerChargeMinor: row.customerChargeMinor,
          currency: row.currency,
          occurredAt: row.occurredAt.toISOString(),
          reversed: reversedIds.has(row.id),
          providerCostMinor: row.providerCostMinor,
          providerCostCurrency: row.providerCostCurrency,
        });
      }
    }

    const topUps = selectedIds.length === 0
      ? []
      : await this.prisma.paymentIntent.findMany({
          where: {
            organizationId: { in: selectedIds },
            purpose: 'WALLET_TOP_UP',
            createdAt: { gte: from, lt: to },
          },
          select: {
            organizationId: true,
            id: true,
            status: true,
            createdAt: true,
            updatedAt: true,
          },
          orderBy: [{ organizationId: 'asc' }, { id: 'asc' }],
        });

    const topUpRecords = topUps.map((intent) => {
      const status =
        intent.status === 'SUCCEEDED'
          ? 'COMPLETED'
          : intent.status === 'FAILED' || intent.status === 'EXPIRED'
            ? 'FAILED'
            : 'INITIATED';
      return {
        organizationId: intent.organizationId,
        requestId: intent.id,
        evidenceClass: 'GENUINE_PILOT' as const,
        status: status as 'INITIATED' | 'FAILED' | 'COMPLETED',
        initiatedAt: intent.createdAt.toISOString(),
        settledAt: status === 'COMPLETED' ? intent.updatedAt.toISOString() : null,
        reversesRequestId: null,
      };
    });

    const supportSessions = selectedIds.length === 0
      ? []
      : await this.prisma.supportAccessSession.findMany({
          where: {
            organizationId: { in: selectedIds },
            createdAt: { gte: from, lt: to },
          },
          select: {
            organizationId: true,
            id: true,
            reasonCode: true,
            createdAt: true,
            revokedAt: true,
          },
          orderBy: [{ organizationId: 'asc' }, { id: 'asc' }],
        });

    const supportRequests = supportSessions.map((session) => ({
      organizationId: session.organizationId,
      requestId: session.id,
      evidenceClass: 'GENUINE_PILOT' as const,
      category: session.reasonCode,
      status: (session.revokedAt === null ? 'in_progress' : 'resolved') as 'in_progress' | 'resolved',
      openedAt: session.createdAt.toISOString(),
      resolvedAt: session.revokedAt?.toISOString() ?? null,
    }));

    const input: PilotMetricsInput = {
      reportGeneratedAt: new Date().toISOString(),
      reportingPeriod: {
        from: from.toISOString(),
        to: to.toISOString(),
        timezone,
      },
      organizations,
      callAttempts: attempts.map((attempt) => ({
        organizationId: attempt.organizationId,
        campaignId: attempt.campaignId,
        attemptId: attempt.id,
        occurredAt: attempt.createdAt.toISOString(),
      })),
      reachedContacts,
      spend,
      topUps: topUpRecords,
      supportRequests,
    };

    const report = buildPilotMetricsReport(input);
    if (raw.format === 'markdown') return serializePilotMetricsReport(report);
    return report;
  }
}

function parseDate(value: unknown, label: string): Date {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new BadRequestException(`${label} is required.`);
  }
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) {
    throw new BadRequestException(`${label} is not a valid date.`);
  }
  return parsed;
}

function parseOrganizationIds(value: unknown): string[] {
  const rawValues = Array.isArray(value) ? value : value === undefined ? [] : [value];
  const ids: string[] = [];
  for (const raw of rawValues) {
    if (typeof raw !== 'string') throw new BadRequestException('organizationIds must contain only strings.');
    for (const part of raw.split(',')) {
      const trimmed = part.trim();
      if (trimmed.length === 0) continue;
      if (!UUID.test(trimmed)) throw new BadRequestException('organizationIds must contain UUIDs.');
      ids.push(trimmed.toLowerCase());
    }
  }
  return [...new Set(ids)];
}

