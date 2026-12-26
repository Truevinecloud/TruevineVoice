'use client';

import { useEffect, useState } from 'react';

import { request } from '../../../lib/api';
import {
  ANALYTICS_PAGE_SIZE,
  analyticsPageQueryString,
  analyticsPath,
  type AnalyticsCampaignCallLogsResponse,
  type AnalyticsCampaignResponse,
} from '../../../lib/analytics';
import { formatDateTime } from '../../../lib/datetime';
import { StatusBadge } from '../AppUI';
import {
  AnalyticsExpenditure,
  AnalyticsMetrics,
  AnalyticsNotice,
  AnalyticsPager,
  AnalyticsStatusBreakdown,
} from '../reports/analytics-parts';
import { CallLogsTable } from '../reports/call-logs';

/**
 * Campaign-scoped analytics inside the existing campaign review panel.
 *
 * It calls only the two campaign analytics endpoints. With no filters applied
 * it is directly comparable to the organization report for the same campaign.
 */
export function CampaignAnalytics({
  organizationId,
  campaignId,
}: {
  readonly organizationId: string;
  readonly campaignId: string;
}): React.JSX.Element {
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [requestKey, setRequestKey] = useState(0);
  const [loadedScope, setLoadedScope] = useState('');
  const [errorState, setErrorState] = useState<{
    readonly scope: string;
    readonly cause: unknown;
  } | null>(null);
  const [detail, setDetail] = useState<AnalyticsCampaignResponse | null>(null);
  const [calls, setCalls] = useState<AnalyticsCampaignCallLogsResponse | null>(null);
  const encodedCampaign = encodeURIComponent(campaignId);
  const campaignPath = `campaigns/${encodedCampaign}`;
  const scope = `${organizationId}|${campaignPath}`;
  const error = errorState?.scope === scope ? errorState.cause : null;
  const current = loadedScope === scope;
  const showingLoading = loading || (!current && error === null);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    void Promise.all([
      request<AnalyticsCampaignResponse>(analyticsPath(organizationId, campaignPath), {
        signal: controller.signal,
      }),
      request<AnalyticsCampaignCallLogsResponse>(
        analyticsPath(
          organizationId,
          `${campaignPath}/calls`,
          analyticsPageQueryString({ page, pageSize: ANALYTICS_PAGE_SIZE }),
        ),
        { signal: controller.signal },
      ),
    ])
      .then(([detailResult, callResult]) => {
        if (!active) return;
        setDetail(detailResult);
        setCalls(callResult);
        setLoadedScope(scope);
        setErrorState(null);
      })
      .catch((cause: unknown) => {
        if (!active || controller.signal.aborted) return;
        setDetail(null);
        setCalls(null);
        setLoadedScope('');
        setErrorState({ scope, cause });
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [organizationId, campaignPath, page, requestKey, scope]);

  function changePage(nextPage: number): void {
    setLoading(true);
    setRequestKey((key) => key + 1);
    setLoadedScope('');
    setErrorState(null);
    setDetail(null);
    setCalls(null);
    setPage(nextPage);
  }

  return (
    <section className="campaign-analytics" aria-labelledby="campaign-analytics-heading">
      <header className="campaign-analytics__header">
        <div>
          <p className="campaign-detail__eyebrow">Campaign performance</p>
          <h3 id="campaign-analytics-heading">Performance and spend</h3>
        </div>
        {detail !== null && detail.reconciliation.status === 'RECONCILED' && detail.campaign.attempts > 0 ? (
         <StatusBadge tone="info">Billing reconciled</StatusBadge>
       ) : detail !== null && detail.campaign.attempts > 0 ? (
         <StatusBadge tone="warning">Billing pending</StatusBadge>
       ) : (
         <StatusBadge tone="neutral">No billing activity</StatusBadge>
       )}
      </header>

      {error !== null && <AnalyticsNotice error={error} />}

       {showingLoading ? (
        <p className="notice notice-info" role="status" aria-busy="true">
          Loading campaign analytics…
        </p>
      ) : current && detail !== null && calls !== null ? (
        <>
          <AnalyticsMetrics totals={detail.campaign} />
          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm" aria-label="Call outcome chart">
            <h4 className="mb-3 text-sm font-semibold text-slate-900">Call outcomes</h4>
            {detail.campaign.attempts === 0 ? (
              <p className="text-sm text-slate-500">No calls have been recorded yet.</p>
            ) : (
              <div className="flex flex-col items-center gap-4 sm:flex-row">
                <svg viewBox="0 0 42 42" className="h-32 w-32" role="img" aria-label="Call outcome donut chart">
                  <circle cx="21" cy="21" r="15.915" fill="transparent" stroke="#e2e8f0" strokeWidth="4" />
                  {Object.entries(detail.campaign.statusCounts)
                    .filter(([, value]) => (value ?? 0) > 0)
                    .map(([state, value], index) => {
                      const total = detail.campaign.attempts || 1;
                      const percent = ((value ?? 0) / total) * 100;
                      const colors = ['#059669', '#2563eb', '#d97706', '#dc2626', '#7c3aed', '#475569'];
                      return (
                        <circle
                          key={state}
                          cx="21"
                          cy="21"
                          r="15.915"
                          fill="transparent"
                          stroke={colors[index % colors.length]}
                          strokeWidth="4"
                          strokeDasharray={`${percent} ${100 - percent}`}
                          strokeDashoffset="25"
                        />
                      );
                    })}
                </svg>
                <div className="grid gap-2 text-sm">
                  {Object.entries(detail.campaign.statusCounts)
                    .filter(([, value]) => (value ?? 0) > 0)
                    .map(([state, value]) => (
                      <div key={state} className="flex items-center gap-2">
                        <span className="h-3 w-3 rounded-full bg-emerald-600" aria-hidden="true" />
                        <span className="text-slate-600">{state}</span>
                        <span className="font-semibold text-slate-900">{value}</span>
                      </div>
                    ))}
                </div>
              </div>
            )}
          </section>
          <AnalyticsExpenditure
            estimated={detail.campaign.estimatedSpend}
            actual={detail.campaign.spend}
          />
          <div className="campaign-analytics__meta">
            <span>Campaign created {formatDateTime(detail.campaign.createdAt)}</span>
          </div>
          <h4>Status breakdown</h4>
          <AnalyticsStatusBreakdown counts={detail.campaign.statusCounts} />
          <h4>Call history</h4>
          <CallLogsTable
            items={calls.items}
            campaignNames={{ [detail.campaign.campaignId]: detail.campaign.name }}
            emptyTitle="No calls yet"
          />
          <AnalyticsPager
            page={calls.page}
            pageSize={calls.pageSize}
            total={calls.total}
            totalPages={calls.totalPages}
            onPage={changePage}
          />
          <p className="field-hint">Counts and spend update as call outcomes are recorded.</p>
        </>
      ) : null}
    </section>
  );
}
