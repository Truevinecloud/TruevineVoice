'use client';

import { useEffect, useRef, useState } from 'react';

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
    void Promise.all([
      request<readonly CampaignGroup[]>(`${base}/contact-groups`),
      request<readonly CampaignAudioAsset[]>(`${base}/audio-assets`),
    ])
      .then(([groupRows, assetRows]) => {
        if (!active) return;
        setGroups(groupRows);
        setAssets(assetRows);
        setLibraryError('');
      })
      .catch((cause: unknown) => {
        if (active) setLibraryError(messageFor(cause));
      })
      .finally(() => {
        if (active) setLibraryLoading(false);
      });
    return () => {
      active = false;
      mounted.current = false;
    };
    // `base` is derived from organizationId, which is the only reason to refetch.
  }, [base, canPrepare]);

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
      Saving a draft or running preflight does not place calls. Schedule/start actions send a server
      request and are accepted only when backend safeguards pass.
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
        onRefreshResources={async () => {
          const [nextGroups, nextAssets] = await Promise.all([
            request<readonly CampaignGroup[]>(`${base}/contact-groups`),
            request<readonly CampaignAudioAsset[]>(`${base}/audio-assets`),
          ]);
          if (!mounted.current) return;
          setGroups(nextGroups);
          setAssets(nextAssets);
          setLibraryError('');
        }}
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
              A Campaign Manager can prepare a draft, choose an audience and review readiness. This
              role can read records but cannot prepare or change them.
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
                    <th scope="col">Audience</th>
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
                            {campaign.audioAssetId ? 'Audio attached' : 'No audio selected'}
                          </span>
                        </div>
                      </th>
                      <td>
                        <StatusBadge tone={campaignStatusTone(campaign.status)}>
                          {campaignStatusLabel(campaign.status)}
                        </StatusBadge>
                      </td>
                      <td>{campaign.audienceGroupIds?.length ?? 0} groups</td>
                      <td className="!text-sm">
                        {campaign.status === 'DRAFT'
                          ? campaign.scheduledAt !== null && campaign.scheduledAt !== undefined
                            ? `Proposed schedule: ${formatDateTime(campaign.scheduledAt)}${
                                isPastScheduledAt(campaign.scheduledAt) ? ' (past date)' : ''
                              }`
                            : 'Not scheduled'
                          : formatDateTime(campaign.scheduledAt)}
                      </td>
                      <td>{formatDateTime(campaign.updatedAt)}</td>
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
    <>
      <section
        className="mb-5 overflow-hidden rounded-[1.35rem] bg-gradient-to-br from-brand-950 via-brand-800 to-brand-700 px-5 py-6 text-white shadow-[0_18px_45px_rgba(4,33,28,0.18)] sm:px-7"
        aria-labelledby="campaign-workspace-intro"
      >
        <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
          <div className="max-w-2xl">
            <p className="mb-2 text-xs font-bold uppercase tracking-[0.18em] text-brand-200">
              Campaign control center
            </p>
            <h2 id="campaign-workspace-intro" className="m-0 text-2xl font-semibold tracking-tight">
              Turn a prepared message into a clear next step.
            </h2>
            <p className="mt-2 max-w-xl text-sm leading-6 text-brand-100/85">
              Keep the audience, message, schedule, and readiness checks together. Every campaign
              starts as a reviewable draft.
            </p>
          </div>
          <div className="rounded-xl border border-white/15 bg-white/10 px-4 py-3 text-sm backdrop-blur-sm">
            <span className="block text-xs font-semibold uppercase tracking-[0.12em] text-brand-200">
              Workflow
            </span>
            <span className="mt-1 block font-medium text-white">Draft → preflight → decision</span>
          </div>
        </div>
      </section>

      <div className="mb-5 grid grid-cols-2 gap-3 xl:grid-cols-4" aria-label="Campaign summary">
        {[
          { label: 'Total records', value: summary.total, tone: 'brand' },
          { label: 'Drafts', value: summary.drafts, tone: 'amber' },
          { label: 'Drafts with a schedule', value: summary.scheduledDrafts, tone: 'blue' },
          { label: 'Other statuses', value: summary.otherStatuses, tone: 'slate' },
        ].map((item) => (
          <div
            className="rounded-2xl border border-slate-200 bg-white p-4 shadow-[0_4px_16px_rgba(31,49,73,0.04)] sm:p-5"
            key={item.label}
          >
            <div className="flex items-center justify-between gap-3">
              <span className="text-[0.68rem] font-bold uppercase tracking-[0.1em] text-slate-500">
                {item.label}
              </span>
              <span
                className={`h-2 w-2 rounded-full ${
                  item.tone === 'brand'
                    ? 'bg-brand-500'
                    : item.tone === 'amber'
                      ? 'bg-amber-400'
                      : item.tone === 'blue'
                        ? 'bg-blue-500'
                        : 'bg-slate-400'
                }`}
                aria-hidden="true"
              />
            </div>
            <strong className="mt-2 block text-2xl font-semibold tracking-tight text-slate-900">
              {item.value}
            </strong>
          </div>
        ))}
      </div>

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
      {libraryLoading && <p role="status">Loading audiences and audio…</p>}
      {libraryError && (
        <p className="notice notice-error" role="alert">
          Audiences and audio could not be loaded. {libraryError} Refresh to try again.
        </p>
      )}

      {executivePanel}

      {!mode && (
        <SectionCard
          title="Campaigns"
          description="Search your organization's records, then open a campaign to review its setup and readiness."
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
                Create a draft to select audio, choose an audience, and review preflight readiness.
              </EmptyState>
            ) : filtered.length === 0 ? (
              <EmptyState title="No campaigns match these filters">
                Try a different name or status. Clear the filters to see every campaign record.
              </EmptyState>
            ) : (
              <>
                <div className="table-scroll !rounded-xl !border-slate-200">
                  <table className="table campaign-table !min-w-0 table-fixed">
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
                        <th scope="col">Audience</th>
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
                                    : 'No audio selected')}
                              </span>
                            </div>
                          </th>
                          <td>
                            <StatusBadge tone={campaignStatusTone(campaign.status)}>
                              {campaignStatusLabel(campaign.status)}
                            </StatusBadge>
                          </td>
                          <td>
                            {campaign.audienceGroupIds && campaign.audienceGroupIds.length > 0
                              ? `${campaign.audienceGroupIds.length} ${campaign.audienceGroupIds.length === 1 ? 'group' : 'groups'}`
                              : 'No groups'}
                          </td>
                          <td className="!text-sm">
                            {campaign.status === 'DRAFT'
                              ? campaign.scheduledAt !== null && campaign.scheduledAt !== undefined
                                ? `Proposed schedule: ${formatDateTime(campaign.scheduledAt)}${
                                    isPastScheduledAt(campaign.scheduledAt) ? ' (past date)' : ''
                                  }`
                                : 'Not scheduled'
                              : formatDateTime(campaign.scheduledAt)}
                            <span className="mt-1 block text-xs text-slate-500">
                              Updated {formatDateTime(campaign.updatedAt)}
                            </span>
                          </td>
                          <td className="!text-right">
                            <button
                              className="button-secondary campaign-table__review"
                              type="button"
                              onClick={() => choose(campaign)}
                              aria-label={`Review campaign ${campaign.name}`}
                            >
                              Review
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
        <details className="campaign-help">
          <summary>How campaign preparation works</summary>
          <ol>
            <li>Create a draft and attach a message audio asset.</li>
            <li>Choose one or more contact groups as the intended audience.</li>
            <li>Run preflight to estimate currently eligible contacts.</li>
            <li>
              Saving a draft and running preflight never place a call. Scheduling or starting sends
              a server request that is accepted only when server safeguards pass.
            </li>
          </ol>
        </details>
      )}
    </>
  );
}
