'use client';

import { useState } from 'react';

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

function issueNextStep(issue: { readonly code: string; readonly message: string }): string {
  switch (issue.code) {
    case 'audio_required':
      return 'Select a message audio asset in the builder.';
    case 'audio_unavailable':
      return 'Choose a different audio asset; the current one is no longer available.';
    case 'audience_required':
      return 'Select between 1 and 20 contact groups as the audience.';
    case 'no_eligible_contacts':
      return 'Record consent for contacts in the selected groups, or choose different groups.';
    case 'pricing_unavailable':
      return 'An approved voice tariff, wallet balance, and spending cap are required.';
    case 'spending_cap_exceeded':
      return 'Reduce the audience size or ask your billing admin to raise the spending cap.';
    case 'insufficient_funds':
      return 'Top up the organization wallet to cover the campaign cost.';
    case 'campaign_not_draft':
      return 'Only a draft campaign can be activated.';
    case 'schedule_required':
      return 'Set a proposed schedule in the builder before activation.';
    case 'schedule_too_soon':
      return 'Move the proposed schedule to at least 5 minutes ahead.';
    case 'schedule_too_far':
      return 'Move the proposed schedule to within the next 365 days.';
    case 'retry_configuration_invalid':
      return 'Set attempts to 1–5 and the retry delay to 5–1,440 minutes in the builder.';
    default:
      return issue.message;
  }
}

function PricingEstimate({ pricing }: { readonly pricing: Pricing | undefined }) {
  if (pricing?.status !== 'estimated') {
    return (
      <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-900">
        Pricing is unavailable. No campaign quote was issued. Approved tariffs and a spending cap
        are required before any priced execution.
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
          <dt className="text-xs font-medium text-slate-500">Spending cap</dt>
          <dd className="m-0 mt-1 text-sm font-semibold text-slate-900">
            {format(pricing.spendingCapMinor)}
          </dd>
        </div>
      </dl>
      <p className="pricing-scope mb-0 mt-3 text-xs leading-5 text-slate-500">
        Quote in {pricing.currency} for this campaign&apos;s eligible recipients.{' '}
        {pricing.exceedsSpendingCap ? 'Exceeds spending cap.' : 'Within spending cap.'}
      </p>
      {pricing.exceedsSpendingCap && (
        <p
          className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800"
          role="alert"
        >
          The estimated cost exceeds the spending cap.
        </p>
      )}
      <p className="mb-0 mt-3 text-xs text-slate-400">
        Pricing version {pricing.version} • Valid until {formatDateTime(pricing.expiresAt)}
      </p>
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
  const [checked, setChecked] = useState<{ revision: string; result: Preflight } | null>(null);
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
  let launchBlockedByPreflight = false;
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
      const result = await request<ActivationView>(`${base}/${kind}`, {
        method: 'POST',
        headers: { 'idempotency-key': idempotencyKey },
        body: kind === 'schedule' ? { scheduledAt: scheduledIso } : {},
      });
      setActivationResult(result);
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
          <p className="campaign-detail__eyebrow !text-brand-200">Campaign review</p>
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

      {error && (
        <p className="notice notice-error campaign-detail__notice" role="alert">
          {error}
        </p>
      )}
      {activationResult && (
        <p className="notice notice-success campaign-detail__notice" role="status">
          {activationResult.replayed ? 'Previous request confirmed. ' : ''}
          Campaign {activationResult.status === 'SCHEDULED' ? 'scheduled' : 'activated'} for{' '}
          {activationResult.recipientCount} eligible contact(s)
          {activationResult.scheduledAt
            ? ` at ${formatDateTime(activationResult.scheduledAt)}`
            : ''}
          .
        </p>
      )}

      <dl className="campaign-detail__facts !gap-3 !bg-slate-50/70 sm:!gap-4">
        <div className="!rounded-xl !border !border-slate-200 !bg-white !p-4">
          <dt>Message audio</dt>
          <dd>
            {audio?.name ??
              (campaign.audioAssetId ? 'Audio asset unavailable' : 'No audio selected')}
          </dd>
        </div>
        <div className="!rounded-xl !border !border-slate-200 !bg-white !p-4">
          <dt>Audience</dt>
          <dd>{audience.length > 0 ? audience.join(', ') : 'No contact groups selected'}</dd>
        </div>
        <div className="!rounded-xl !border !border-slate-200 !bg-white !p-4">
          <dt>{draft ? 'Proposed schedule' : 'Scheduled'}</dt>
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

      {draft ? (
        <div className="campaign-detail__draft !rounded-2xl !border-slate-200 !bg-slate-50/70">
          <div>
            <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="!mb-1 !text-xs !font-bold !uppercase !tracking-[0.12em] !text-brand-700">
                  Preflight check
                </p>
                <h3>Readiness</h3>
              </div>
              <span className="rounded-full border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-600">
                Current draft
              </span>
            </div>
            <p>
              Preflight estimates how many contacts are currently consented and not suppressed. It
              does not snapshot recipients or place calls.
            </p>
            {canUpdate ? (
              <button
                className="button-secondary"
                type="button"
                onClick={() => void checkPreflight()}
                disabled={busy !== null}
              >
                {busy === 'preflight' ? 'Checking readiness…' : 'Run preflight'}
              </button>
            ) : (
              <p className="field-hint">Your role cannot run preflight.</p>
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
              aria-label="Preflight results"
            >
              <strong>
                {preflight.valid ? 'Ready for review' : 'Resolve these items before proceeding'}
              </strong>
              <p>{preflight.eligibleContactCount} currently eligible contacts</p>
              {preflight.activation?.status === 'unavailable' && (
                <p>
                  Starting and scheduling are unavailable. You can keep preparing this draft.
                  Contact your organization owner for campaign activation status.
                </p>
              )}
              <PricingEstimate pricing={preflight.pricing} />
              {(preflight.issues ?? []).length > 0 && (
                <ul>
                  {(preflight.issues ?? []).map((issue) => (
                    <li key={issue.code}>
                      {issue.message} <span className="field-hint">({issueNextStep(issue)})</span>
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
                  Next decision
                </p>
                <h3 className="!mb-0 !mt-1">Schedule or launch</h3>
              </div>
            </div>
            <p>
              The server validates eligibility, consent, suppression, pricing, wallet balance,
              spending caps, and provider readiness before any activation is accepted.
            </p>
            {!canLaunch ? (
              <p className="field-hint">Your role cannot launch or schedule campaigns.</p>
            ) : (
              <>
                <label>
                  Schedule time (required for Schedule campaign)
                  <input
                    type="datetime-local"
                    value={scheduleAt}
                    min={minimumScheduleValue()}
                    max={maximumScheduleValue()}
                    onChange={(event) => {
                      setScheduleAt(event.target.value);
                      setConfirmAction(null);
                    }}
                    disabled={busy !== null}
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
                    Starting and scheduling stay unavailable until the readiness items above are
                    resolved. The server re-checks pricing, wallet balance, and spending cap before
                    accepting either action.
                  </p>
                )}
              </>
            )}
          </div>
        </div>
      ) : (
        <p className="notice notice-info campaign-detail__notice">
          Only draft records can be edited, deleted, or preflighted. This record shows the current
          campaign state and cannot be changed here.
        </p>
      )}

      {confirmAction && (
        <div className="campaign-detail__confirm" role="alertdialog" aria-modal="false">
          <h3>
            {confirmAction.kind === 'schedule' ? 'Confirm schedule' : 'Confirm campaign start'}
          </h3>
          <p>
            {confirmAction.kind === 'schedule'
              ? `This sends a schedule request for ${formatDateTime(isoFromLocalDateTime(confirmAction.scheduledAt) ?? undefined)}. The server will only accept it if all safeguards pass.`
              : 'This sends a start request to the server. The server will only activate the campaign if all safeguards pass.'}
          </p>
          <p className="field-hint">
            If this request fails after submission, retry uses the same idempotency key.
          </p>
          <div className="campaign-detail__confirm-actions">
            <button
              className="button-primary"
              type="button"
              onClick={() => void confirmLaunch()}
              disabled={busy !== null}
            >
              {busy === confirmAction.kind ? 'Submitting…' : 'Confirm and submit'}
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
      )}

      {confirmingDelete && (
        <div className="campaign-detail__confirm" role="alertdialog" aria-modal="false">
          <h3>Delete “{campaign.name}”?</h3>
          <p>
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
      )}

      <p className="campaign-detail__safety">
        This screen does not place calls directly. Activation and scheduling are server-side
        operations and may be rejected by safeguards (permissions, terms, pricing, wallet/cap,
        consent/suppression, provider readiness, or emergency stop).
      </p>

      {canReadReports && (
        <CampaignAnalytics organizationId={organizationId} campaignId={campaign.id} />
      )}
    </section>
  );
}
