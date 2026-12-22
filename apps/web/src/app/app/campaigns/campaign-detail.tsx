'use client';

import { useEffect, useRef, useState } from 'react';

import { messageFor, request } from '../../../lib/api';
import { formatMoneyMinor } from '../../../lib/billing';
import { campaignStatusLabel, campaignStatusTone, isDraft } from '../../../lib/campaigns';
import {
  formatDateTime,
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
  readonly activation?: { readonly status: 'ready' | 'unavailable' };
  readonly pricing?: Pricing;
  readonly issues: readonly { readonly code: string; readonly message: string }[];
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
  readonly onDeleted: (campaignId: string) => void;
  readonly onClose: () => void;
}): React.JSX.Element {
  const [checked, setChecked] = useState<{ revision: string; result: Preflight } | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [busy, setBusy] = useState<'preflight' | 'delete' | null>(null);
  const [error, setError] = useState('');
  const draft = isDraft(campaign);
  const activationUnavailable = true;
  const [proposedSchedule, setProposedSchedule] = useState(
    localDateTimeValue(campaign.scheduledAt),
  );
  const base = `/organizations/${encodeURIComponent(organizationId)}/campaigns/${encodeURIComponent(campaign.id)}`;
  const revision = `${base}:${campaign.updatedAt}`;
  const preflight = checked?.revision === revision ? checked.result : null;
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
  const dialogOpen = confirmingDelete;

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

      {error && (
        <p className="notice notice-error campaign-detail__notice" role="alert">
          {error}
        </p>
      )}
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
                <h3>Readiness</h3>
              </div>
              <span className="rounded-full border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-600">
                Current draft
              </span>
            </div>
            <p>Check the latest recipients and consent before any future execution decision.</p>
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
                {preflight.valid ? 'Ready for review' : 'Resolve these items before review'}
              </strong>
              <p>{preflight.eligibleContactCount} eligible recipients</p>
              {preflight.activation?.status === 'unavailable' && (
                <p>Activation is unavailable in this release. You can keep preparing this draft.</p>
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
            <p>
              Before launch, the server checks recipients, consent, balance, and spending limit.
            </p>
            {!canLaunch ? (
              <p className="field-hint">
                You do not have permission to launch or schedule campaigns.
              </p>
            ) : (
              <>
                <label htmlFor="campaign-detail-schedule">
                  Proposed schedule
                  <input
                    id="campaign-detail-schedule"
                    type="datetime-local"
                    value={proposedSchedule}
                    min={minimumScheduleValue()}
                    max={maximumScheduleValue()}
                    onChange={(event) => setProposedSchedule(event.target.value)}
                    disabled={busy !== null || activationUnavailable}
                  />
                </label>
                <div className="campaign-detail__confirm-actions">
                  <button
                    className="button-secondary"
                    type="button"
                    disabled={busy !== null || activationUnavailable}
                    aria-describedby="campaign-activation-unavailable"
                  >
                    Schedule campaign
                  </button>
                  <button
                    className="button-primary"
                    type="button"
                    disabled={busy !== null || activationUnavailable}
                    aria-describedby="campaign-activation-unavailable"
                  >
                    Start now
                  </button>
                </div>
                <p id="campaign-activation-unavailable" className="field-hint" role="note">
                  Activation is temporarily unavailable in this release. Your draft and proposed
                  schedule remain saved; no confirmation, execution, call, recipient snapshot or
                  charge will be created.
                </p>
                <div
                  className="campaign-detail__confirmation mt-4 rounded-lg border border-dashed border-slate-200 bg-slate-50 p-3"
                  aria-labelledby="campaign-confirmation-heading"
                  aria-describedby="campaign-activation-unavailable"
                >
                  <h4 id="campaign-confirmation-heading" className="m-0 text-sm font-semibold">
                    Confirm launch
                  </h4>
                  <p className="mb-3 mt-1 text-sm text-slate-600">
                    A final confirmation will be available when campaign activation is restored.
                  </p>
                  <button
                    className="button-primary"
                    type="button"
                    disabled
                    aria-describedby="campaign-activation-unavailable"
                  >
                    Confirm launch
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      ) : (
        <p className="notice notice-info campaign-detail__notice">
          Only drafts can be edited or checked for readiness. This campaign shows its current state
          and cannot be changed here.
        </p>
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
        Preparation checks are informational only; this release cannot activate a campaign.
      </p>

      {canReadReports && (
        <CampaignAnalytics organizationId={organizationId} campaignId={campaign.id} />
      )}
    </section>
  );
}
