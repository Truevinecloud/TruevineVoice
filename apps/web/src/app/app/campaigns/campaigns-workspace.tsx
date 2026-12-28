'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { messageFor, request } from '../../../lib/api';
import {
  CAMPAIGN_STATUS_FILTERS,
  campaignStatusLabel,
  campaignStatusTone,
  filterCampaigns,
  paginate,
  summarizeCampaigns,
  type CampaignStatusFilter,
} from '../../../lib/campaigns';
import { formatDateTime } from '../../../lib/datetime';

function isPastScheduledAt(scheduledAt: string | null | undefined): boolean {
  if (!scheduledAt) return false;
  return new Date(scheduledAt) < new Date();
}
import type { Campaign } from '../../../lib/org-api';
import { EmptyState, SectionCard, StatusBadge } from '../AppUI';
import { CampaignBuilder, type CampaignAudioAsset, type CampaignGroup } from './campaign-builder';
import { CampaignDetail } from './campaign-detail';

const PAGE_SIZE = 10;

/**
 * Campaign workspace.
 *
 * It owns the campaign collection, the group list and the audio list so a saved
 * draft refreshes in place and each row no longer fetches the audio library. The
 * read-only branch renders a static inventory: no form, no controls, and no
 * action words, because a role without campaign:update must not be offered a
 * button that the API will refuse.
 */
export function CampaignsWorkspace({
  organizationId,
  initialCampaigns,
  canCreate,
  canUpdate,
  canDelete,
  canLaunch,
  canReadReports,
}: {
  readonly organizationId: string;
  readonly initialCampaigns: readonly Campaign[];
  readonly canCreate: boolean;
  readonly canUpdate: boolean;
  readonly canDelete: boolean;
  readonly canLaunch: boolean;
  readonly canReadReports: boolean;
}): React.JSX.Element {
  const [campaigns, setCampaigns] = useState<readonly Campaign[]>(initialCampaigns);
  const [groups, setGroups] = useState<readonly CampaignGroup[]>([]);
  const [assets, setAssets] = useState<readonly CampaignAudioAsset[]>([]);
  const canPrepare = canCreate || canUpdate;
  const [libraryLoading, setLibraryLoading] = useState(canPrepare);
  const [libraryError, setLibraryError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<CampaignStatusFilter>('ALL');
  const [page, setPage] = useState(1);
  const [mode, setMode] = useState<'create' | 'edit' | 'detail' | null>(null);
  const [selectedId, setSelectedId] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const mounted = useRef(true);
  const base = `/organizations/${encodeURIComponent(organizationId)}`;

  const loadResources = useCallback(
    async (isActive: () => boolean, showLoading = true): Promise<void> => {
      // Initial load starts with `libraryLoading = canPrepare`, so it needs no
      // synchronous state update in the effect body; retries reset the banner.
      if (showLoading) {
        setLibraryLoading(true);
        setLibraryError('');
      }
      try {
        const [groupRows, assetRows] = await Promise.all([
          request<readonly CampaignGroup[]>(`${base}/contact-groups`),
          request<readonly CampaignAudioAsset[]>(`${base}/audio-assets`),
        ]);
        if (!isActive()) return;
        setGroups(groupRows);
        setAssets(assetRows);
      } catch (cause: unknown) {
        if (isActive()) setLibraryError(messageFor(cause));
      } finally {
        if (isActive()) setLibraryLoading(false);
      }
    },
    [base],
  );

  useEffect(() => {
    mounted.current = true;
    if (!canPrepare) {
      // Nothing to load for a read-only role; `libraryLoading` already starts
      // false, so no state update belongs in this effect body.
      return () => {
        mounted.current = false;
      };
    }
    let active = true;
    void Promise.resolve().then(() => {
      if (active) return loadResources(() => active, false);
    });
    return () => {
      active = false;
      mounted.current = false;
    };
  }, [base, canPrepare, loadResources]);

  const filtered = filterCampaigns(campaigns, { query, status });
  const view = paginate(filtered, page, PAGE_SIZE);
  const summary = summarizeCampaigns(campaigns);
  const selected = campaigns.find((campaign) => campaign.id === selectedId) ?? null;

  function choose(campaign: Campaign): void {
    setSelectedId(campaign.id);
    setMode('detail');
    setError('');
    setSuccess('');
  }

  function closePanel(): void {
    setMode(null);
    setSelectedId('');
    setError('');
  }

  async function refresh(): Promise<void> {
    setRefreshing(true);
    setError('');
    setSuccess('');
    try {
      const rows = await request<readonly Campaign[]>(`${base}/campaigns`);
      if (!mounted.current) return;
      setCampaigns(rows);
    } catch (cause) {
      if (mounted.current) setError(messageFor(cause));
    } finally {
      if (mounted.current) setRefreshing(false);
    }
  }

  function saved(campaign: Campaign): void {
    setCampaigns((items) => {
      const exists = items.some((item) => item.id === campaign.id);
      return exists
        ? items.map((item) => (item.id === campaign.id ? campaign : item))
        : [campaign, ...items];
    });
    setSelectedId(campaign.id);
    setMode('detail');
    setQuery('');
    setStatus('ALL');
    setError('');
    setSuccess('Draft saved. Review its readiness below; no call was placed.');
  }

  function deleted(campaignId: string): void {
    setCampaigns((items) => items.filter((item) => item.id !== campaignId));
    setSelectedId('');
    setMode(null);
    setError('');
    setSuccess('Draft deleted. No campaign history was changed.');
  }

  function updated(campaign: Campaign): void {
    setCampaigns((items) => items.map((item) => (item.id === campaign.id ? campaign : item)));
    setSelectedId(campaign.id);
    setMode('detail');
    setError('');
    setSuccess('Campaign status refreshed from the server.');
  }

  const executionNotice = (
    <p className="notice notice-info">
      Drafts are not sent until you choose Start now or Schedule campaign. We’ll recheck consent,
      balance, and spending limit at launch.
    </p>
  );

  const executivePanel =
    mode === 'create' || mode === 'edit' ? (
      <CampaignBuilder
        key={mode === 'edit' ? selectedId : 'new'}
        organizationId={organizationId}
        campaign={mode === 'edit' ? selected : null}
        groups={groups}
        assets={assets}
        onSaved={saved}
        onCancel={closePanel}
        onRefreshResources={() => loadResources(() => mounted.current)}
      />
    ) : mode === 'detail' && selected ? (
      <CampaignDetail
        organizationId={organizationId}
        campaign={selected}
        groups={groups}
        assets={assets}
        canUpdate={canUpdate}
        canDelete={canDelete}
        canLaunch={canLaunch}
        canReadReports={canReadReports}
        onEdit={() => {
          setMode('edit');
          setError('');
          setSuccess('');
        }}
        onUpdated={updated}
        onDeleted={deleted}
        onClose={closePanel}
      />
    ) : null;

  if (!canPrepare && !canDelete) {
    return (
      <>
        <SectionCard
          title="Campaign inventory"
          description="Campaign records this role may read. No campaign controls are available to this role."
          className="!rounded-2xl !border-slate-200 !shadow-sm"
        >
          {campaigns.length === 0 ? (
            <EmptyState title="No campaign records yet">
              A member with campaign permissions can prepare a draft, choose recipients and review
              readiness. This role can read records but cannot prepare or change them.
            </EmptyState>
          ) : (
            <div className="overflow-hidden rounded-xl border border-slate-200">
              <table className="table !m-0 !min-w-0 table-fixed">
                <caption className="visually-hidden">
                  Campaign records for this organization, read-only
                </caption>
                <colgroup>
                  <col className="w-[34%]" />
                  <col className="w-[15%]" />
                  <col className="w-[14%]" />
                  <col className="w-[25%]" />
                  <col className="w-[12%]" />
                </colgroup>
                <thead>
                  <tr>
                    <th scope="col">Campaign</th>
                    <th scope="col">Status</th>
                    <th scope="col">Recipients</th>
                    <th scope="col">Schedule</th>
                    <th scope="col">Updated</th>
                  </tr>
                </thead>
                <tbody>
                  {campaigns.map((campaign) => (
                    <tr key={campaign.id}>
                      <th scope="row" className="!normal-case !text-sm !text-slate-900">
                        <div className="min-w-0">
                          <strong className="block overflow-hidden text-ellipsis whitespace-nowrap font-semibold">
                            {campaign.name}
                          </strong>
                          <span className="mt-1 block text-xs font-normal text-slate-500">
                            {campaign.audioAssetId
                              ? 'Voice message added'
                              : 'No voice message selected'}
                          </span>
                        </div>
                      </th>
                      <td data-label="Status">
                        <StatusBadge tone={campaignStatusTone(campaign.status)}>
                          {campaignStatusLabel(campaign.status)}
                        </StatusBadge>
                      </td>
                      <td data-label="Recipients">
                        {campaign.audienceGroupIds?.length ?? 0} groups
                      </td>
                      <td data-label="Schedule" className="!text-sm">
                        {campaign.status === 'DRAFT'
                          ? campaign.scheduledAt !== null && campaign.scheduledAt !== undefined
                            ? `Scheduled for ${formatDateTime(campaign.scheduledAt)}${
                                isPastScheduledAt(campaign.scheduledAt) ? ' (past date)' : ''
                              }`
                            : 'Not scheduled'
                          : formatDateTime(campaign.scheduledAt)}
                      </td>
                      <td data-label="Updated">{formatDateTime(campaign.updatedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>
        {executionNotice}
      </>
    );
  }

  return (
    <div className="w-full space-y-6">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-emerald-700">
            Campaign workspace
          </p>
          <h2 className="mt-1 text-2xl font-bold tracking-tight text-slate-950">Campaigns</h2>
        </div>
        <div className="flex flex-wrap gap-2">
          {canCreate && (
            <button
              className="inline-flex items-center justify-center rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
              type="button"
              onClick={() => {
                setMode('create');
                setSuccess('');
                setError('');
              }}
              disabled={refreshing}
            >
              New Campaign
            </button>
          )}
          <button
            className="inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
            type="button"
            onClick={() => void refresh()}
            disabled={refreshing}
          >
            {refreshing ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
      </header>

      <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-label="Campaign summary">
        {[
          { label: 'Campaigns', value: summary.total, icon: 'M4 6h16M4 12h16M4 18h16' },
          { label: 'Drafts', value: summary.drafts, icon: 'M12 20h9M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1' },
          { label: 'Scheduled drafts', value: summary.scheduledDrafts, icon: 'M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z' },
          { label: 'In progress or complete', value: summary.otherStatuses, icon: 'M20 6 9 17l-5-5' },
        ].map((item) => (
          <div
            key={item.label}
            className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
          >
            <div className="flex items-center justify-between gap-3">
              <dt className="text-sm font-medium text-slate-500">{item.label}</dt>
              <svg className="h-5 w-5 text-emerald-600" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d={item.icon} />
              </svg>
            </div>
            <dd className="mt-3 text-3xl font-bold tracking-tight text-slate-950">{item.value}</dd>
          </div>
        ))}
      </dl>

      {error && (
        <p className="notice notice-error" role="alert">
          {error}
        </p>
      )}
      {success && (
        <p className="notice notice-success" role="status">
          {success}
        </p>
      )}
      {libraryLoading && <p role="status">Loading recipients and voice messages…</p>}
      {libraryError && (
        <div className="notice notice-error" role="alert">
          <p className="!m-0">
            Recipients and voice messages could not be loaded. {libraryError} Refresh to try again.
          </p>
          <button
            className="button-secondary mt-2"
            type="button"
            disabled={libraryLoading}
            onClick={() => void loadResources(() => mounted.current)}
          >
            {libraryLoading ? 'Retrying…' : 'Retry loading options'}
          </button>
        </div>
      )}

      {executivePanel}

      {!mode && (
        <SectionCard
          title="Campaigns"
          description="Search campaigns, then open one to review its setup and readiness."
          className="!rounded-2xl !border-slate-200 !p-0 !shadow-[0_4px_18px_rgba(31,49,73,0.04)] [&_.card-section__header]:!mb-0 [&_.card-section__header]:!border-b [&_.card-section__header]:!border-slate-200 [&_.card-section__header]:!p-5 sm:[&_.card-section__header]:!p-6"
          actions={
            <div className="campaign-toolbar__actions">
              {canCreate && (
                <button
                  className="button-primary"
                  type="button"
                  onClick={() => {
                    setMode('create');
                    setSuccess('');
                    setError('');
                  }}
                  disabled={refreshing}
                >
                  Create campaign
                </button>
              )}
              <button
                className="button-secondary"
                type="button"
                onClick={() => void refresh()}
                disabled={refreshing}
              >
                {refreshing ? 'Refreshing…' : 'Refresh'}
              </button>
            </div>
          }
        >
          <div className="border-b border-slate-200 bg-slate-50/70 px-5 py-4 sm:px-6">
            <div className="campaign-toolbar !mb-0">
              <div className="field campaign-toolbar__search">
                <label htmlFor="campaign-search">Search campaigns</label>
                <input
                  id="campaign-search"
                  type="search"
                  value={query}
                  placeholder="Campaign name"
                  onChange={(event) => {
                    setQuery(event.target.value);
                    setPage(1);
                  }}
                />
              </div>
              <div className="field campaign-toolbar__status">
                <label htmlFor="campaign-status-filter">Status</label>
                <select
                  id="campaign-status-filter"
                  value={status}
                  onChange={(event) => {
                    setStatus(event.target.value as CampaignStatusFilter);
                    setPage(1);
                  }}
                >
                  {CAMPAIGN_STATUS_FILTERS.map((value) => (
                    <option key={value} value={value}>
                      {value === 'ALL' ? 'All statuses' : campaignStatusLabel(value)}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          <div className="px-5 py-5 sm:px-6">
            {campaigns.length === 0 ? (
              <EmptyState title="No campaigns yet">
                Create a campaign to choose a voice message, select recipients, and check readiness.
              </EmptyState>
            ) : filtered.length === 0 ? (
              <EmptyState title="No campaigns match these filters">
                Try a different name or status. Clear the filters to see every campaign record.
              </EmptyState>
            ) : (
              <>
                <div className="table-scroll !rounded-xl !border-slate-200">
                  <table className="table campaign-table table-fixed">
                    <caption className="visually-hidden">
                      Campaign records, showing {view.from} to {view.to} of {view.total}
                    </caption>
                    <colgroup>
                      <col className="w-[34%]" />
                      <col className="w-[13%]" />
                      <col className="w-[14%]" />
                      <col className="w-[27%]" />
                      <col className="w-[12%]" />
                    </colgroup>
                    <thead>
                      <tr>
                        <th scope="col">Campaign</th>
                        <th scope="col">Status</th>
                        <th scope="col">Recipients</th>
                        <th scope="col">Schedule</th>
                        <th scope="col">Review</th>
                      </tr>
                    </thead>
                    <tbody>
                      {view.items.map((campaign) => (
                        <tr key={campaign.id}>
                          <th scope="row" className="!normal-case !text-sm !text-slate-900">
                            <div className="min-w-0">
                              <strong className="block overflow-hidden text-ellipsis whitespace-nowrap font-semibold">
                                {campaign.name}
                              </strong>
                              <span className="mt-1 block overflow-hidden text-ellipsis whitespace-nowrap text-xs font-normal text-slate-500">
                                {assets.find((asset) => asset.id === campaign.audioAssetId)?.name ??
                                  (campaign.audioAssetId
                                    ? 'Audio unavailable'
                                    : 'No voice message selected')}
                              </span>
                            </div>
                          </th>
                          <td data-label="Status">
                            <StatusBadge tone={campaignStatusTone(campaign.status)}>
                              {campaignStatusLabel(campaign.status)}
                            </StatusBadge>
                          </td>
                          <td data-label="Recipients">
                            {campaign.audienceGroupIds && campaign.audienceGroupIds.length > 0
                              ? `${campaign.audienceGroupIds.length} ${campaign.audienceGroupIds.length === 1 ? 'group' : 'groups'}`
                              : 'No groups'}
                          </td>
                          <td data-label="Schedule" className="!text-sm">
                            {campaign.status === 'DRAFT'
                              ? campaign.scheduledAt !== null && campaign.scheduledAt !== undefined
                                ? `Scheduled for ${formatDateTime(campaign.scheduledAt)}${
                                    isPastScheduledAt(campaign.scheduledAt) ? ' (past date)' : ''
                                  }`
                                : 'Not scheduled'
                              : formatDateTime(campaign.scheduledAt)}
                            <span className="mt-1 block text-xs text-slate-500">
                              Updated {formatDateTime(campaign.updatedAt)}
                            </span>
                          </td>
                          <td data-label="Open" className="!text-right">
                            <button
                              className="button-secondary campaign-table__review"
                              type="button"
                              onClick={() => choose(campaign)}
                              aria-label={`Review campaign ${campaign.name}`}
                            >
                              Open
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="pagination" aria-label="Campaign pages">
                  <span>
                    Showing {view.from}–{view.to} of {view.total}
                  </span>
                  <div className="pagination__controls">
                    <button
                      className="button-secondary"
                      type="button"
                      onClick={() => setPage((current) => Math.max(1, current - 1))}
                      disabled={view.page <= 1}
                    >
                      Previous
                    </button>
                    <span>
                      Page {view.page} of {view.pageCount}
                    </span>
                    <button
                      className="button-secondary"
                      type="button"
                      onClick={() => setPage((current) => Math.min(view.pageCount, current + 1))}
                      disabled={view.page >= view.pageCount}
                    >
                      Next
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </SectionCard>
      )}

      {!mode && executionNotice}

      {canUpdate && (
        <details className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <summary className="cursor-pointer text-sm font-semibold text-slate-700">How campaign launch works</summary>
          <ol className="mt-3 space-y-2 text-sm text-slate-600">
            <li>Create a draft and choose a voice message.</li>
            <li>Choose one or more contact groups for your recipients.</li>
            <li>Check readiness to see how many recipients are eligible.</li>
            <li>Saving a draft and checking readiness never place a call. Scheduling or starting is accepted only when the latest safety and billing checks pass.</li>
          </ol>
        </details>
      )}
    </div>
  );
}
