'use client';

import { useEffect, useRef, useState } from 'react';

import {
  ANALYTICS_PAGE_SIZE,
  analyticsPageQueryString,
  analyticsPath,
  type AnalyticsCampaignCallLogsResponse,
} from '../../../lib/analytics';
import { CallLogsTable } from '../reports/call-logs';
import { AnalyticsNotice, AnalyticsPager } from '../reports/analytics-parts';
import { messageFor, request } from '../../../lib/api';
import { formatMoneyMinor } from '../../../lib/billing';
import { campaignStatusLabel, campaignStatusTone, isDraft } from '../../../lib/campaigns';
import {
  formatDateTime,
  isoFromLocalDateTime,
  localDateTimeValue,
  maximumScheduleValue,
  minimumScheduleValue,
} from '../../../lib/datetime';
import type { Campaign } from '../../../lib/org-api';
import { StatusBadge } from '../AppUI';
import type { CampaignAudioAsset, CampaignGroup } from './campaign-builder';
import { CampaignAnalytics } from './campaign-analytics';

function isPastScheduledAt(scheduledAt: string | null | undefined): boolean {
  if (!scheduledAt) return false;
  return new Date(scheduledAt) < new Date();
}

/** Parses an integer minor-unit string; `null` when malformed (fail closed). */
function parseMinor(amountMinor: string | undefined): bigint | null {
  // `BigInt('')` is 0n, so the canonical shape is enforced before parsing.
  if (amountMinor === undefined || !/^-?[0-9]+$/.test(amountMinor.trim())) return null;
  try {
    return BigInt(amountMinor.trim());
  } catch {
    return null;
  }
}

/** True when a shortfall is positive — or cannot be proven to be zero. */
function shortfallBlocks(shortfallMinor: string): boolean {
  const parsed = parseMinor(shortfallMinor);
  return parsed === null || parsed > 0n;
}

type Pricing =
  | { readonly status: 'unavailable' }
  | {
      readonly status: 'estimated';
      readonly version: string;
      readonly expiresAt: string;
      readonly currency: string;
      readonly charges: readonly { readonly label: string; readonly amountMinor: string }[];
      readonly totalMinor: string;
      readonly shortfallMinor: string;
      readonly spendingCapMinor: string;
      readonly exceedsSpendingCap: boolean;
    };

type ActivationView = {
  readonly executionId: string;
  readonly campaignId: string;
  readonly status: 'ACTIVE' | 'SCHEDULED';
  readonly scheduledAt: string | null;
  readonly recipientCount: number;
  readonly reservedMinor: string;
  readonly currency: string;
  readonly replayed: boolean;
};

type ActivationResponse =
  | ActivationView
  | {
      readonly activation: {
        readonly id: string;
        readonly campaignId: string;
        readonly scheduledAt: string | null;
        readonly tariffCurrency: string | null;
        readonly perAttemptMinor: string;
      };
      readonly recipientCount: number;
      readonly replayed: boolean;
    };

function activationView(response: ActivationResponse): ActivationView {
  if ('executionId' in response) return response;
  return {
    executionId: response.activation.id,
    campaignId: response.activation.campaignId,
    status: response.activation.scheduledAt ? 'SCHEDULED' : 'ACTIVE',
    scheduledAt: response.activation.scheduledAt,
    recipientCount: response.recipientCount,
    reservedMinor: response.activation.perAttemptMinor,
    currency: response.activation.tariffCurrency ?? 'UGX',
    replayed: response.replayed,
  };
}

function issueNextStep(issue: { readonly code: string; readonly message: string }): string {
  switch (issue.code) {
    case 'audio_required':
      return 'Open Edit draft to choose one.';
    case 'audio_unavailable':
      return 'Choose another voice message in Edit draft.';
    case 'audience_required':
      return 'Open Edit draft and choose recipient groups.';
    case 'no_eligible_contacts':
      return '';
    case 'pricing_unavailable':
      return '';
    case 'spending_cap_exceeded':
      return 'Reduce the number of recipients or ask your billing admin to raise the spending limit.';
    case 'insufficient_funds':
      return 'Add balance to cover the campaign cost.';
    case 'campaign_not_draft':
      return '';
    case 'schedule_required':
      return 'Open Edit draft and choose a schedule.';
    case 'schedule_too_soon':
      return 'Move the proposed schedule to at least 5 minutes ahead.';
    case 'schedule_too_far':
      return 'Move the proposed schedule to within the next 365 days.';
    case 'retry_configuration_invalid':
      return 'Open Edit draft and update the retry settings.';
    default:
      return issue.message;
  }
}

function PricingEstimate({ pricing }: { readonly pricing: Pricing | undefined }) {
  if (pricing?.status !== 'estimated') {
    return (
      <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-900">
        We can’t show a cost estimate right now. Try again later or contact your organization owner.
      </p>
    );
  }

  // Integer minor units only, formatted through the shared helper so a
  // malformed amount renders as unavailable instead of throwing.
  const format = (amountMinor: string) => formatMoneyMinor(amountMinor, pricing.currency);

  return (
    <section
      className="mt-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
      aria-label="Campaign pricing estimate"
    >
      <div className="mb-3 flex items-center justify-between gap-3">
        <h4 className="m-0 text-sm font-semibold text-slate-900">Estimated cost</h4>
        <span className="rounded-full bg-brand-50 px-2.5 py-1 text-xs font-semibold text-brand-700">
          {pricing.currency}
        </span>
      </div>
      <dl className="m-0 grid gap-3 sm:grid-cols-2">
        {(pricing.charges ?? []).map((charge, index) => (
          <div className="rounded-lg bg-slate-50 px-3 py-2" key={index}>
            <dt className="text-xs font-medium text-slate-500">{charge.label}</dt>
            <dd className="m-0 mt-1 text-sm font-semibold text-slate-900">
              {format(charge.amountMinor)}
            </dd>
          </div>
        ))}
        <div className="rounded-lg border border-brand-100 bg-brand-50 px-3 py-2">
          <dt className="text-xs font-medium text-brand-700">Total estimated cost</dt>
          <dd className="m-0 mt-1 text-sm font-bold text-brand-900">
            {format(pricing.totalMinor)}
          </dd>
        </div>
        <div className="rounded-lg bg-slate-50 px-3 py-2">
          <dt className="text-xs font-medium text-slate-500">Additional funds required</dt>
          <dd className="m-0 mt-1 text-sm font-semibold text-slate-900">
            {format(pricing.shortfallMinor)}
          </dd>
        </div>
        <div className="rounded-lg bg-slate-50 px-3 py-2">
          <dt className="text-xs font-medium text-slate-500">Spending limit</dt>
          <dd className="m-0 mt-1 text-sm font-semibold text-slate-900">
            {format(pricing.spendingCapMinor)}
          </dd>
        </div>
      </dl>
      <p className="pricing-scope mb-0 mt-3 text-xs leading-5 text-slate-500">
        Estimate in {pricing.currency} for this campaign&apos;s eligible recipients.{' '}
        {pricing.exceedsSpendingCap ? 'Over the spending limit.' : 'Within the spending limit.'}
      </p>
      {pricing.exceedsSpendingCap && (
        <p
          className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800"
          role="alert"
        >
          The estimated cost is over the spending limit.
        </p>
      )}
    </section>
  );
}

interface Preflight {
  readonly valid: boolean;
  readonly eligibleContactCount: number;
  readonly activation?: { readonly status: 'unavailable' };
  readonly pricing?: Pricing;
  readonly issues: readonly { readonly code: string; readonly message: string }[];
}

function newIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function')
    return crypto.randomUUID();
  return `act-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function CampaignCallHistory({
  organizationId,
  campaignId,
  canReadReports,
}: {
  readonly organizationId: string;
  readonly campaignId: string;
  readonly canReadReports: boolean;
}): React.JSX.Element {
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<AnalyticsCampaignCallLogsResponse | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!canReadReports) return;
    let active = true;
    const controller = new AbortController();
    void request<AnalyticsCampaignCallLogsResponse>(
      analyticsPath(organizationId, `campaigns/${encodeURIComponent(campaignId)}/calls`, analyticsPageQueryString({ page, pageSize: ANALYTICS_PAGE_SIZE })),
      { signal: controller.signal },
    )
      .then((result) => {
        if (!active) return;
        setData(result);
        setError(null);
      })
      .catch((cause: unknown) => {
        if (!active || controller.signal.aborted) return;
        setData(null);
        setError(cause);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [organizationId, campaignId, page, canReadReports]);

  if (!canReadReports) {
    return <p className="notice notice-info">Reporting access is required to view call history.</p>;
  }
  if (loading) {
    return <p className="notice notice-info" role="status" aria-busy="true">Loading call history…</p>;
  }
  if (error !== null) {
    return <AnalyticsNotice error={error} />;
  }
  if (!data) return <p className="notice notice-info">No call history available.</p>;

  const filtered = data.items.filter((item) =>
    query.trim() === '' ? true : item.attemptId.toLowerCase().includes(query.trim().toLowerCase()),
  );

  return (
    <section className="space-y-4" aria-labelledby="campaign-call-history-heading">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h3 id="campaign-call-history-heading" className="text-lg font-semibold text-slate-900">
          Call History
        </h3>
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search call attempts…"
          aria-label="Search call attempts"
          className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm sm:max-w-xs"
        />
      </header>
      <CallLogsTable items={filtered} campaignNames={{ [campaignId]: 'This campaign' }} emptyTitle="No calls yet" />
      {data.totalPages > 1 && (
        <AnalyticsPager page={data.page} pageSize={data.pageSize} total={data.total} totalPages={data.totalPages} onPage={setPage} />
      )}
      {data.total === 0 && <p className="text-sm text-slate-500">No calls have been recorded for this campaign.</p>}
    </section>
  );
}

export function CampaignDetail({
  organizationId,
  campaign,
  groups,
  assets,
  canUpdate,
  canDelete,
  canLaunch,
  canReadReports,
  onEdit,
  onUpdated,
  onDeleted,
  onClose,
}: {
  readonly organizationId: string;
  readonly campaign: Campaign;
  readonly groups: readonly CampaignGroup[];
  readonly assets: readonly CampaignAudioAsset[];
  readonly canUpdate: boolean;
  readonly canDelete: boolean;
  readonly canLaunch: boolean;
  readonly canReadReports: boolean;
  readonly onEdit: () => void;
  readonly onUpdated: (campaign: Campaign) => void;
  readonly onDeleted: (campaignId: string) => void;
  readonly onClose: () => void;
}): React.JSX.Element {
  const [walletBalance, setWalletBalance] = useState<string | null>(null);
  const [walletCurrency, setWalletCurrency] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<'overview' | 'readiness' | 'analytics' | 'calls'>('readiness');
  const [checked, setChecked] = useState<{ revision: string; result: Preflight } | null>(null);

  useEffect(() => {
    if (!canLaunch) return;
    let active = true;
    void request<{ amountMinor?: string; currency?: string }>(`/organizations/${encodeURIComponent(organizationId)}/wallet`)
      .then((wallet) => {
        if (!active) return;
        setWalletBalance(typeof wallet.amountMinor === 'string' ? wallet.amountMinor : null);
        setWalletCurrency(typeof wallet.currency === 'string' ? wallet.currency : null);
      })
      .catch(() => {
        if (active) {
          setWalletBalance(null);
          setWalletCurrency(null);
        }
      });
    return () => {
      active = false;
    };
  }, [canLaunch, organizationId]);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [confirmAction, setConfirmAction] = useState<null | {
    kind: 'activate' | 'schedule';
    idempotencyKey: string;
    scheduledAt: string;
  }>(null);
  const [activationResult, setActivationResult] = useState<ActivationView | null>(null);
  const [scheduleAt, setScheduleAt] = useState(localDateTimeValue(campaign.scheduledAt));
  const [busy, setBusy] = useState<'preflight' | 'delete' | 'activate' | 'schedule' | null>(null);
  const [error, setError] = useState('');
  const draft = isDraft(campaign);
  const base = `/organizations/${encodeURIComponent(organizationId)}/campaigns/${encodeURIComponent(campaign.id)}`;
  const revision = `${base}:${campaign.updatedAt}`;
  const preflight = checked?.revision === revision ? checked.result : null;
  // Fail closed once a preflight result exists for this revision: the server
  // would reject activation when readiness is invalid, pricing is
  // unavailable/malformed, the estimate exceeds the spending cap, or the
  // wallet shortfall is positive. Offering enabled Start/Schedule controls
  // next to "starting is unavailable" would contradict that verdict. When no
  // preflight has been run yet, the controls stay available and the server
  // remains the authority it already is.
  // Fail closed until authoritative readiness has been verified for this
  // revision. Missing, loading, failed or stale readiness cannot activate.
  let launchBlockedByPreflight = preflight === null;
  if (preflight !== null) {
    launchBlockedByPreflight = !preflight.valid || preflight.activation?.status === 'unavailable';
    const pricing = preflight.pricing;
    if (pricing?.status !== 'estimated') {
      launchBlockedByPreflight = true;
    } else if (
      pricing.exceedsSpendingCap ||
      shortfallBlocks(pricing.shortfallMinor) ||
      parseMinor(pricing.totalMinor) === null
    ) {
      launchBlockedByPreflight = true;
    }
  }
  const audience =
    campaign.audienceGroupIds && campaign.audienceGroupIds.length > 0
      ? campaign.audienceGroupIds.map(
          (id) => groups.find((group) => group.id === id)?.name ?? 'Unavailable group',
        )
      : [];
  const audio = assets.find((asset) => asset.id === campaign.audioAssetId);
  const dialogRef = useRef<HTMLDivElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const busyRef = useRef(busy);
  const dialogOpen = confirmAction !== null || confirmingDelete;

  useEffect(() => {
    busyRef.current = busy;
  }, [busy]);

  useEffect(() => {
    if (!dialogOpen) return;

    previousFocus.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = dialogRef.current;
    const focusable = (): HTMLElement[] =>
      dialog
        ? Array.from(
            dialog.querySelectorAll<HTMLElement>(
              'button:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
            ),
          )
        : [];

    focusable()[0]?.focus();

    function onKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') {
        if (busyRef.current === null) {
          setConfirmAction(null);
          setConfirmingDelete(false);
        }
        return;
      }
      if (event.key !== 'Tab') return;
      const elements = focusable();
      if (elements.length === 0) return;
      const first = elements[0]!;
      const last = elements[elements.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      if (previousFocus.current?.isConnected) previousFocus.current.focus();
    };
  }, [dialogOpen]);

  async function checkPreflight(): Promise<void> {
    setBusy('preflight');
    setError('');
    setChecked(null);
    try {
      const result = await request<Preflight>(`${base}/preflight`, { method: 'POST', body: {} });
      setChecked({ revision, result });
    } catch (cause) {
      setError(messageFor(cause));
    } finally {
      setBusy(null);
    }
  }

  async function remove(): Promise<void> {
    setBusy('delete');
    setError('');
    try {
      await request(`${base}`, { method: 'DELETE' });
      onDeleted(campaign.id);
    } catch (cause) {
      setError(messageFor(cause));
      setConfirmingDelete(false);
    } finally {
      setBusy(null);
    }
  }

  function beginAction(kind: 'activate' | 'schedule'): void {
    setError('');
    if (launchBlockedByPreflight) {
      setError('Resolve the readiness items above before starting or scheduling.');
      return;
    }
    setActivationResult(null);
    const value = kind === 'schedule' ? scheduleAt : '';
    if (kind === 'schedule') {
      const iso = isoFromLocalDateTime(value);
      if (!iso || value < minimumScheduleValue() || value > maximumScheduleValue()) {
        setError('Choose a schedule 5 minutes to 365 days ahead before scheduling.');
        return;
      }
    }
    setConfirmAction({ kind, idempotencyKey: newIdempotencyKey(), scheduledAt: value });
  }

  async function confirmLaunch(): Promise<void> {
    if (!confirmAction || busy) return;
    const { kind, idempotencyKey, scheduledAt } = confirmAction;
    const scheduledIso = isoFromLocalDateTime(scheduledAt);
    // Revalidate the bounds at submit time, not only when the confirmation
    // opened: a schedule chosen minutes ago may no longer be 5 minutes ahead.
    if (
      kind === 'schedule' &&
      (!scheduledIso ||
        scheduledAt < minimumScheduleValue() ||
        scheduledAt > maximumScheduleValue())
    ) {
      setError('Choose a schedule 5 minutes to 365 days ahead before scheduling.');
      setConfirmAction(null);
      return;
    }
    setBusy(kind);
    setError('');
    try {
      const response = await request<ActivationResponse>(`${base}/${kind}`, {
        method: 'POST',
        headers: { 'idempotency-key': idempotencyKey },
        body: kind === 'schedule' ? { scheduledAt: scheduledIso } : {},
      });
      setActivationResult(activationView(response));
      const refreshed = await request<Campaign>(base);
      onUpdated(refreshed);
      setConfirmAction(null);
    } catch (cause) {
      // Keep the same idempotency key so the same action can be retried safely.
      setError(messageFor(cause));
    } finally {
      setBusy(null);
    }
  }

  return (
    <section
      className="campaign-detail !overflow-hidden !rounded-[1.35rem] !border-slate-200 !shadow-[0_18px_45px_rgba(31,49,73,0.08)]"
      aria-labelledby="campaign-detail-heading"
    >
      <header className="campaign-detail__header !border-0 !bg-brand-950 !px-5 !py-6 sm:!px-7 sm:!py-7">
        <div>
          <p className="campaign-detail__eyebrow !text-brand-200">Campaign overview</p>
          <h2 id="campaign-detail-heading" className="!text-white">
            {campaign.name}
          </h2>
          <StatusBadge tone={campaignStatusTone(campaign.status)}>
            {campaignStatusLabel(campaign.status)}
          </StatusBadge>
        </div>
        <div className="campaign-detail__header-actions">
          {draft && canUpdate && (
            <button
              className="button-secondary !border-white/20 !bg-white/10 !text-white hover:!bg-white/20"
              type="button"
              onClick={onEdit}
            >
              Edit draft
            </button>
          )}
          {draft && canDelete && (
            <button
              className="button-secondary button-danger !border-red-200/40 !bg-red-500/15 !text-red-100"
              type="button"
              onClick={() => {
                setConfirmingDelete(true);
                setError('');
              }}
              disabled={busy !== null}
            >
              Delete draft
            </button>
          )}
          <button
            className="button-secondary !border-white/20 !bg-white/10 !text-white hover:!bg-white/20"
            type="button"
            onClick={onClose}
          >
            Close
          </button>
        </div>
      </header>

      <nav className="flex flex-wrap gap-2" aria-label="Campaign sections">
        {[
          ['overview', 'Overview'],
          ['readiness', 'Readiness'],
          ['analytics', 'Analytics'],
          ['calls', 'Call History'],
        ].map(([value, label]) => (
          <button
            key={value}
            type="button"
            className={`rounded-xl px-4 py-2 text-sm font-semibold transition ${
              activeTab === value
                ? 'bg-emerald-600 text-white shadow-sm'
                : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
            onClick={() => setActiveTab(value as 'overview' | 'readiness' | 'analytics' | 'calls')}
          >
            {label}
          </button>
        ))}
      </nav>

      {error && (
        <p className="notice notice-error campaign-detail__notice" role="alert">
          {error}
        </p>
      )}
      {activationResult && (
        <p className="notice notice-success campaign-detail__notice" role="status">
          {activationResult.replayed ? 'Previous request confirmed. ' : ''}
          Campaign {activationResult.status === 'SCHEDULED' ? 'scheduled' : 'launched'} for{' '}
          {activationResult.recipientCount} eligible recipient(s)
          {activationResult.scheduledAt
            ? ` at ${formatDateTime(activationResult.scheduledAt)}`
            : ''}
          .
        </p>
      )}

      {activeTab === 'overview' && (
        <dl className="campaign-detail__facts !gap-3 !bg-slate-50/70 sm:!gap-4">
        <div className="!rounded-xl !border !border-slate-200 !bg-white !p-4">
          <dt>Voice message</dt>
          <dd>
            {audio?.name ??
              (campaign.audioAssetId ? 'Voice message unavailable' : 'No voice message selected')}
          </dd>
        </div>
        <div className="!rounded-xl !border !border-slate-200 !bg-white !p-4">
          <dt>Recipients</dt>
          <dd>{audience.length > 0 ? audience.join(', ') : 'No contact groups selected'}</dd>
        </div>
        <div className="!rounded-xl !border !border-slate-200 !bg-white !p-4">
          <dt>{draft ? 'Schedule' : 'Scheduled'}</dt>
          <dd>
            {campaign.scheduledAt !== null && campaign.scheduledAt !== undefined
              ? `${formatDateTime(campaign.scheduledAt)}${
                  draft && isPastScheduledAt(campaign.scheduledAt)
                    ? '  ·  past date — update before activating'
                    : ''
                }`
              : 'Not scheduled'}
          </dd>
        </div>
        <div className="!rounded-xl !border !border-slate-200 !bg-white !p-4">
          <dt>Retry policy</dt>
          <dd>
            {campaign.retryMaxAttempts ?? 1} attempts, {campaign.retryDelayMinutes ?? 60} minute
            delay
          </dd>
        </div>
        <div className="!rounded-xl !border !border-slate-200 !bg-white !p-4">
          <dt>Created</dt>
          <dd>{formatDateTime(campaign.createdAt)}</dd>
        </div>
        <div className="!rounded-xl !border !border-slate-200 !bg-white !p-4">
          <dt>Last updated</dt>
          <dd>{formatDateTime(campaign.updatedAt)}</dd>
        </div>
      </dl>
      )}

      {activeTab === 'readiness' && (draft ? (
        <div className="campaign-detail__draft !rounded-2xl !border-slate-200 !bg-slate-50/70">
          <div>
            <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3>Readiness</h3>
              </div>
              <span className="rounded-full border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-600">
                Current draft
              </span>
            </div>
            <p>Check the latest recipients and consent before launch.</p>
            {canUpdate ? (
              <button
                className="button-secondary"
                type="button"
                onClick={() => void checkPreflight()}
                disabled={busy !== null}
              >
                {busy === 'preflight' ? 'Checking readiness…' : 'Check readiness'}
              </button>
            ) : (
              <p className="field-hint">Your role cannot check readiness.</p>
            )}
          </div>
          {preflight && (
            <div
              className={`campaign-builder__preflight !rounded-xl ${
                preflight.valid
                  ? 'is-valid !border-emerald-200 !bg-emerald-50'
                  : 'has-issues !border-red-200 !bg-red-50'
              }`}
              role="status"
              aria-label="Readiness results"
            >
              <strong>
                {preflight.valid ? 'Ready to launch' : 'Resolve these items before launch'}
              </strong>
              <p>{preflight.eligibleContactCount} eligible recipients</p>
              {preflight.activation?.status === 'unavailable' && (
                <p>
Launch isn’t available right now. You can keep preparing this draft or contact
your organization owner.
        </p>
      )}
              <PricingEstimate pricing={preflight.pricing} />
              {(preflight.issues ?? []).filter((issue) => issue.code !== 'pricing_unavailable')
                .length > 0 && (
                <ul>
                  {(preflight.issues ?? [])
                    .filter((issue) => issue.code !== 'pricing_unavailable')
                    .map((issue) => (
                      <li key={issue.code}>
                        {issue.message}{' '}
                        {issueNextStep(issue) && (
                          <span className="field-hint">Next: {issueNextStep(issue)}</span>
                        )}
                      </li>
                    ))}
                </ul>
              )}
            </div>
          )}

          <div className="campaign-detail__launch rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="mb-3 flex items-start gap-3">
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-brand-50 text-sm font-bold text-brand-700">
                2
              </span>
              <div>
                <p className="m-0 text-xs font-bold uppercase tracking-[0.12em] text-brand-700">
                  Choose when to launch
                </p>
                <h3 className="!mb-0 !mt-1">Start now or schedule</h3>
              </div>
            </div>
            <p>Before launch, we check recipients, consent, balance, and spending limit.</p>
            {!canLaunch ? (
              <p className="field-hint">
                You don’t have permission to launch or schedule campaigns.
              </p>
            ) : (
              <>
                <label htmlFor="campaign-detail-schedule">
                  Schedule
                  <input
                    id="campaign-detail-schedule"
                    type="datetime-local"
                    value={scheduleAt}
                    min={minimumScheduleValue()}
                    max={maximumScheduleValue()}
                    onChange={(event) => {
                      setScheduleAt(event.target.value);
                      setConfirmAction(null);
                    }}
                disabled={busy !== null || launchBlockedByPreflight}
                  />
                </label>
                <div className="campaign-detail__confirm-actions">
                  <button
                    className="button-secondary"
                    type="button"
                    onClick={() => beginAction('schedule')}
                    disabled={busy !== null || launchBlockedByPreflight}
                  >
                    Schedule campaign
                  </button>
                  <button
                    className="button-primary"
                    type="button"
                    onClick={() => beginAction('activate')}
                    disabled={busy !== null || launchBlockedByPreflight}
                  >
                    Start now
                  </button>
                </div>
                {launchBlockedByPreflight && (
                  <p className="field-hint" role="note">
                    Launch is unavailable until the readiness items above are resolved. We re-check
                    the cost, balance, and spending limit before accepting either action.
                  </p>
                )}
              </>
            )}
          </div>
        </div>
      ) : (
        <p className="notice notice-info campaign-detail__notice">
          Only drafts can be edited or checked for readiness. This campaign shows its current state
          and cannot be changed here.
        </p>
      ))}

      {confirmAction && (
        <div className="campaign-detail__confirm-backdrop">
          <div
            className="campaign-detail__confirm"
            role="dialog"
            aria-modal="true"
            aria-labelledby="campaign-launch-dialog-title"
            aria-describedby="campaign-launch-dialog-description"
            ref={dialogRef}
          >
            <h3 id="campaign-launch-dialog-title">
              {confirmAction.kind === 'schedule' ? 'Confirm schedule' : 'Confirm campaign start'}
            </h3>
            <p id="campaign-launch-dialog-description">
              {confirmAction.kind === 'schedule'
                ? `This will schedule the campaign for ${formatDateTime(isoFromLocalDateTime(confirmAction.scheduledAt) ?? undefined)}.`
                : 'This will launch the campaign now.'}
            </p>
            <dl className="mt-3 grid gap-2 text-sm">
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500">Campaign</dt>
                <dd className="m-0 font-semibold text-slate-900">{campaign.name}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500">Eligible recipients</dt>
                <dd className="m-0 font-semibold text-slate-900">
                  {preflight?.eligibleContactCount ?? 0}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500">Audio duration</dt>
                <dd className="m-0 font-semibold text-slate-900">
                  {audio?.durationMs ? `${Math.round(audio.durationMs / 1000)}s` : 'Unavailable'}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500">Launch time</dt>
                <dd className="m-0 font-semibold text-slate-900">
                  {confirmAction.kind === 'schedule'
                    ? formatDateTime(isoFromLocalDateTime(confirmAction.scheduledAt) ?? undefined)
                    : 'Now'}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500">Retry policy</dt>
                <dd className="m-0 font-semibold text-slate-900">
                  {campaign.retryMaxAttempts ?? 1} attempts, {campaign.retryDelayMinutes ?? 60}m delay
                </dd>
              </div>
              {preflight?.pricing?.status === 'estimated' && (
                <>
                  <div className="flex justify-between gap-3">
                    <dt className="text-slate-500">Estimated maximum cost</dt>
                    <dd className="m-0 font-semibold text-slate-900">
                      {formatMoneyMinor(preflight.pricing.totalMinor, preflight.pricing.currency)}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-slate-500">Available balance</dt>
                    <dd className="m-0 font-semibold text-slate-900">
                      {walletBalance && walletCurrency
                        ? formatMoneyMinor(walletBalance, walletCurrency)
                        : 'Unavailable'}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-slate-500">Spending limit</dt>
                    <dd className="m-0 font-semibold text-slate-900">
                      {formatMoneyMinor(preflight.pricing.spendingCapMinor, preflight.pricing.currency)}
                    </dd>
                  </div>
                </>
              )}
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500">Readiness</dt>
                <dd className="m-0 font-semibold text-slate-900">
                  {preflight?.valid ? 'Ready to launch' : 'Not ready'}
                </dd>
              </div>
            </dl>
            <p className="field-hint">
              We’ll check recipients, consent, balance, and spending limit before launch.
            </p>
            <div className="campaign-detail__confirm-actions">
              {error && <p className="notice notice-error" role="alert">{error}</p>}
              <button
                className="button-primary"
                type="button"
                data-dialog-primary="true"
                aria-busy={busy === confirmAction.kind}
                onClick={() => void confirmLaunch()}
                disabled={busy !== null}
              >
                {busy === confirmAction.kind
                  ? confirmAction.kind === 'schedule'
                    ? 'Scheduling…'
                    : 'Launching…'
                  : confirmAction.kind === 'schedule'
                    ? 'Confirm schedule'
                    : 'Confirm launch'}
              </button>
              <button
                className="button-secondary"
                type="button"
                onClick={() => setConfirmAction(null)}
                disabled={busy !== null}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmingDelete && (
        <div className="campaign-detail__confirm-backdrop">
          <div
            className="campaign-detail__confirm"
            role="dialog"
            aria-modal="true"
            aria-labelledby="campaign-delete-dialog-title"
            aria-describedby="campaign-delete-dialog-description"
            ref={dialogRef}
          >
            <h3 id="campaign-delete-dialog-title">Delete “{campaign.name}”?</h3>
            <p id="campaign-delete-dialog-description">
              This deletes the draft record only. It cannot be undone, and any campaign history
              already recorded is not altered.
            </p>
            <div className="campaign-detail__confirm-actions">
              <button
                className="button-secondary button-danger"
                type="button"
                onClick={() => void remove()}
                disabled={busy !== null}
              >
                {busy === 'delete' ? 'Deleting…' : 'Yes, delete this draft'}
              </button>
              <button
                className="button-secondary"
                type="button"
                onClick={() => setConfirmingDelete(false)}
                disabled={busy !== null}
              >
                Keep draft
              </button>
            </div>
          </div>
        </div>
      )}

      <p className="campaign-detail__safety">
        Launches check your permissions, consent, balance, spending limit, and emergency stop.
      </p>

      <section hidden={activeTab !== 'analytics'} aria-hidden={activeTab !== 'analytics'}>
        {canReadReports && (
          <CampaignAnalytics organizationId={organizationId} campaignId={campaign.id} />
        )}
      </section>
      {activeTab === 'calls' && (
        <CampaignCallHistory organizationId={organizationId} campaignId={campaign.id} canReadReports={canReadReports} />
      )}
    </section>
  );
}
