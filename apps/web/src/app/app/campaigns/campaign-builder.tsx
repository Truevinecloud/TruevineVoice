'use client';

import { useEffect, useRef, useState } from 'react';

import { messageFor, request } from '../../../lib/api';
import {
  isoFromLocalDateTime,
  localDateTimeValue,
  maximumScheduleValue,
  minimumScheduleValue,
} from '../../../lib/datetime';
import type { Campaign } from '../../../lib/org-api';
import { formatDuration, SavedAudioPlayer } from '../audio/audio-player';
import { formatMoneyMinor } from '../../../lib/billing';

export interface CampaignGroup {
  readonly id: string;
  readonly name: string;
  readonly memberCount?: number;
}
export interface CampaignAudioAsset {
  readonly id: string;
  readonly name: string;
  readonly durationMs?: number | null;
}

const steps = ['Details', 'Voice message', 'Recipients', 'Schedule', 'Review'] as const;

/**
 * Draft editor.
 *
 * It prepares a record only. It cannot launch, schedule execution or place a
 * call, and it never starts a campaign. The recipients and voice message
 * lists are supplied by the workspace so a draft can be prepared without a
 * request per row.
 *
 * Times are converted in exactly one place (`lib/datetime`). Submitting the raw
 * `datetime-local` value would send an instant with no offset, and reading a
 * stored instant with `toISOString()` would show UTC in a control the operator
 * reads as local time.
 */
export function CampaignBuilder({
  organizationId,
  campaign,
  groups,
  assets,
  onSaved,
  onCancel,
  onRefreshResources,
}: {
  readonly organizationId: string;
  readonly campaign: Campaign | null;
  readonly groups: readonly CampaignGroup[];
  readonly assets: readonly CampaignAudioAsset[];
  readonly onSaved: (campaign: Campaign) => void;
  readonly onCancel: () => void;
  readonly onRefreshResources?: () => Promise<void>;
}): React.JSX.Element {
  const [name, setName] = useState(campaign?.name ?? '');
  const [audioAssetId, setAudioAssetId] = useState(campaign?.audioAssetId ?? '');
  const [audienceGroupIds, setAudienceGroupIds] = useState<string[]>([
    ...(campaign?.audienceGroupIds ?? []),
  ]);
  const [scheduledAt, setScheduledAt] = useState(localDateTimeValue(campaign?.scheduledAt));
  const [retryMaxAttempts, setRetryMaxAttempts] = useState(campaign?.retryMaxAttempts ?? 1);
  const [retryDelayMinutes, setRetryDelayMinutes] = useState(campaign?.retryDelayMinutes ?? 60);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState(0);
  const [refreshingResources, setRefreshingResources] = useState(false);
  const wizard = useRef<HTMLElement>(null);
  const heading = useRef<HTMLParagraphElement>(null);
  const shouldFocusStep = useRef(false);
  const organizationQuery = encodeURIComponent(organizationId);
  const audioLibraryHref = `/app/audio?organization=${organizationQuery}`;
  const contactsHref = `/app/contacts?organization=${organizationQuery}`;
  const contactGroupsHref = `/app/contact-groups?organization=${organizationQuery}`;
  const base = `/organizations/${organizationQuery}/campaigns`;
  const initialSchedule = localDateTimeValue(campaign?.scheduledAt);

  useEffect(() => {
    if (!shouldFocusStep.current) return;
    wizard.current?.scrollIntoView?.({ block: 'start' });
    heading.current?.focus({ preventScroll: true });
  }, [step]);

  function goToStep(next: number): void {
    shouldFocusStep.current = true;
    setStep(next);
  }

  function validateDetails(): boolean {
    if (name.trim() && name.trim().length <= 200) return true;
    setError('Enter a campaign name of up to 200 characters.');
    goToStep(0);
    return false;
  }

  function validateAudience(): boolean {
    // The API accepts at most 20 audience groups; selecting more must fail
    // here with a step pointer, not as an opaque server rejection on save.
    if (audienceGroupIds.length > 20) {
      setError('Choose at most 20 contact groups for your recipients.');
      goToStep(2);
      return false;
    }
    return true;
  }

  function validateSchedule(): boolean {
    const schedule = isoFromLocalDateTime(scheduledAt);
    if (
      (scheduledAt !== initialSchedule &&
        scheduledAt &&
        (!schedule ||
          scheduledAt < minimumScheduleValue() ||
          scheduledAt > maximumScheduleValue())) ||
      !Number.isInteger(retryMaxAttempts) ||
      retryMaxAttempts < 1 ||
      retryMaxAttempts > 5 ||
      !Number.isInteger(retryDelayMinutes) ||
      retryDelayMinutes < 5 ||
      retryDelayMinutes > 1440
    ) {
      setError(
        'Choose a schedule 5 minutes to 365 days ahead, 1–5 attempts, and a retry delay of 5–1,440 minutes.',
      );
      goToStep(3);
      return false;
    }
    return true;
  }

  async function refreshResources(): Promise<void> {
    if (!onRefreshResources) return;
    setRefreshingResources(true);
    setError('');
    try {
      await onRefreshResources();
    } catch (cause) {
      setError(messageFor(cause));
    } finally {
      setRefreshingResources(false);
    }
  }

  async function save(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (busy || !validateDetails() || !validateSchedule() || !validateAudience()) return;
    setBusy(true);
    setError('');
    try {
      const body = {
        name: name.trim(),
        audioAssetId: audioAssetId || null,
        audienceGroupIds,
        ...(!campaign || scheduledAt !== initialSchedule
          ? { scheduledAt: isoFromLocalDateTime(scheduledAt) }
          : {}),
        retryMaxAttempts,
        retryDelayMinutes,
      };
      const saved = await request<Campaign>(
        campaign ? `${base}/${encodeURIComponent(campaign.id)}` : base,
        { method: campaign ? 'PATCH' : 'POST', body },
      );
      onSaved(saved);
    } catch (cause) {
      setError(messageFor(cause));
    } finally {
      setBusy(false);
    }
  }

  const selectedAudio = assets.find((asset) => asset.id === audioAssetId);
  const selectedGroups = groups.filter((group) => audienceGroupIds.includes(group.id));

  // Server-authoritative campaign pricing from preflight endpoint
  const [preflight, setPreflight] = useState<
    | {
        readonly campaignId: string;
        readonly valid: boolean;
        readonly checkedAt: string;
        readonly selectedGroupCount: number;
        readonly eligibleContactCount: number;
        readonly activation: { readonly status: 'ready' | 'unavailable' };
        readonly pricing: {
          readonly status: 'estimated' | 'unavailable';
          readonly version: string;
          readonly expiresAt: string;
          readonly currency: string;
          readonly charges: readonly {
            readonly label: string;
            readonly amountMinor: string;
          }[];
          readonly totalMinor: string;
          readonly shortfallMinor: string;
          readonly spendingCapMinor: string;
          readonly exceedsSpendingCap: boolean;
        };
      }
    | null
  >(null);
  const [preflightError, setPreflightError] = useState<string | null>(null);
  const [preflightLoading, setPreflightLoading] = useState(false);

  // Fetch authoritative campaign preflight when Review step is active
  useEffect(() => {
    if (step !== 4) return;
    async function fetchPreflight(): Promise<void> {
      setPreflightLoading(true);
      setPreflightError(null);
      try {
        const response = await request<{
          readonly campaignId: string;
          readonly valid: boolean;
          readonly checkedAt: string;
          readonly selectedGroupCount: number;
          readonly eligibleContactCount: number;
          readonly activation: { readonly status: 'ready' | 'unavailable' };
          readonly pricing: {
            readonly status: 'estimated' | 'unavailable';
            readonly version: string;
            readonly expiresAt: string;
            readonly currency: string;
            readonly charges: readonly {
              readonly label: string;
              readonly amountMinor: string;
            }[];
            readonly totalMinor: string;
            readonly shortfallMinor: string;
            readonly spendingCapMinor: string;
            readonly exceedsSpendingCap: boolean;
          };
        }>(
          `/organizations/${encodeURIComponent(organizationId)}/campaigns/${
            campaign?.id ?? 'draft'
          }/preflight`,
        );
        setPreflight(response);
      } catch (cause) {
        setPreflightError(messageFor(cause));
      } finally {
        setPreflightLoading(false);
      }
    }
    fetchPreflight();
  }, [organizationId, step, campaign?.id]);

  return (
    <section
      className="campaign-builder w-full overflow-hidden rounded-[1.35rem] border border-slate-200 bg-white shadow-[0_18px_45px_rgba(31,49,73,0.08)]"
      aria-labelledby="campaign-builder-heading"
      ref={wizard}
    >
      <header className="relative overflow-hidden rounded-t-[1.35rem] bg-brand-950 px-5 py-6 text-white sm:px-8 sm:py-8 !relative !overflow-hidden !border-0 !bg-brand-950 !px-5 !py-6 !text-white sm:!px-8 sm:!py-8">
        <div className="relative z-10">
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <span className="rounded-full border border-brand-300/30 bg-brand-800/60 px-2.5 py-1 text-[0.68rem] font-semibold text-brand-100">
              Create campaign
            </span>
            <span className="rounded-full border border-white/15 bg-white/10 px-2.5 py-1 text-[0.68rem] font-semibold text-brand-100">
              Nothing sent
            </span>
          </div>
          <h2 id="campaign-builder-heading" className="!text-white">
            {campaign ? 'Edit campaign' : 'Create campaign'}
          </h2>
          <p className="!max-w-2xl !text-brand-100/80">
            Choose a voice message, recipients, and timing. Save your draft, then review it before
            launch.
          </p>
        </div>
        <button
          className="campaign-builder__cancel inline-flex items-center rounded-xl border border-white/20 bg-white/10 px-3 py-2 text-sm font-semibold text-white hover:bg-white/20 !relative !z-10 !border-white/20 !bg-white/10 !text-white hover:!bg-white/20"
          type="button"
          onClick={onCancel}
          disabled={busy}
        >
          Cancel
        </button>
      </header>

      <nav
        className="border-b border-slate-200 bg-white px-5 py-4 sm:px-8"
        aria-label="Campaign setup steps"
      >
        <ol className="m-0 grid list-none grid-cols-5 gap-1 p-0 sm:gap-2">
          {steps.map((label, index) => {
            const current = index === step;
            const complete = index < step;
            return (
              <li
                className={`relative min-w-0 ${
                  index < steps.length - 1
                    ? 'after:absolute after:left-[calc(50%+1.1rem)] after:right-[-0.35rem] after:top-4 after:hidden after:h-px after:bg-slate-200 sm:after:block'
                    : ''
                }`}
                key={label}
              >
                <div
                  className={`relative z-10 mx-auto flex min-w-0 flex-col items-center gap-1 text-center ${
                    current ? 'text-brand-700' : complete ? 'text-slate-700' : 'text-slate-400'
                  }`}
                  aria-current={current ? 'step' : undefined}
                >
                  <span
                    className={`grid h-8 w-8 place-items-center rounded-full border text-xs font-bold ${
                      current
                        ? 'border-brand-600 bg-brand-600 text-white shadow-[0_4px_10px_rgba(15,103,87,0.2)]'
                        : complete
                          ? 'border-brand-200 bg-brand-50 text-brand-700'
                          : 'border-slate-200 bg-white text-slate-400'
                    }`}
                  >
                    {complete ? '✓' : index + 1}
                  </span>
                  <span className="max-w-full truncate text-[0.67rem] font-semibold sm:text-xs">
                    {label}
                  </span>
                </div>
              </li>
            );
          })}
        </ol>
      </nav>

      {error && (
        <p className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800" role="alert">
          {error}
        </p>
      )}

      <p ref={heading} tabIndex={-1} className="text-sm font-semibold text-slate-600" aria-live="polite">
        Step {step + 1} of {steps.length} · {steps[step]}
      </p>
      <form className="mt-4 space-y-6" onSubmit={save} noValidate>
        <section
          hidden={step !== 0}
          className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
          aria-labelledby="campaign-details-heading"
        >
          <div className="mb-4 flex items-start gap-3">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-brand-50 text-xs font-bold text-brand-700">01</span>
            <div>
              <h3 id="campaign-details-heading">Campaign details</h3>
              <p>Give this draft a clear name so your team can find it later.</p>
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="campaign-builder__field sm:col-span-2">
              <label htmlFor="campaign-name">Campaign name</label>
              <input
                id="campaign-name"
                required
                maxLength={200}
                value={name}
                onChange={(event) => {
                  setName(event.target.value);
                }}
                placeholder="For example, October member follow-up"
                aria-describedby="campaign-name-hint"
                disabled={busy}
              />
              <span className="mt-1 text-xs leading-5 text-slate-500" id="campaign-name-hint">
                Up to 200 characters.
              </span>
            </div>
          </div>
        </section>

        <section
          hidden={step !== 1}
          className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
          aria-labelledby="campaign-audio-heading"
        >
          <div className="mb-4 flex items-start gap-3">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-brand-50 text-xs font-bold text-brand-700">02</span>
            <div>
              <h3 id="campaign-audio-heading">Voice message</h3>
              <p>Choose the message your recipients will hear.</p>
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="campaign-builder__field sm:col-span-2">
              <label htmlFor="campaign-audio">Voice message</label>
              <select
                id="campaign-audio"
                value={audioAssetId}
                onChange={(event) => {
                  setAudioAssetId(event.target.value);
                }}
                aria-describedby="campaign-audio-hint"
                disabled={busy}
              >
                <option value="">Select a voice message</option>
                {assets.map((asset) => (
                  <option key={asset.id} value={asset.id}>
                    {asset.name}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-xs leading-5 text-slate-500" id="campaign-audio-hint">
                Need a new message?{' '}
                <a href={audioLibraryHref} target="_blank" rel="noopener noreferrer">
                  Open Audio Library
                </a>
                . Refresh the choices after adding it.
              </p>
              {selectedAudio && step === 1 && (
                <SavedAudioPlayer
                  key={selectedAudio.id}
                  organizationId={organizationId}
                  assetId={selectedAudio.id}
                  name={selectedAudio.name}
                  durationMs={selectedAudio.durationMs}
                />
              )}
              {assets.length === 0 && (
                <p className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600" role="status">
                  <strong>No voice messages yet</strong>
                  <span>
                    Add or record a voice message in Audio Library before selecting it here.
                  </span>
                </p>
              )}
            </div>
          </div>
        </section>

        <section
          hidden={step !== 2}
          className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
          aria-labelledby="campaign-audience-heading"
        >
          <div className="mb-4 flex items-start gap-3">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-brand-50 text-xs font-bold text-brand-700">03</span>
            <div>
              <h3 id="campaign-audience-heading">Select recipients</h3>
              <p>
                Choose one or more contact groups. Consent and suppression are checked before
                launch.
              </p>
              <p className="mt-1 text-xs leading-5 text-slate-500">
                Manage your contacts or groups in{' '}
                <a href={contactGroupsHref} target="_blank" rel="noopener noreferrer">
                  Contact Groups
                </a>{' '}
                or{' '}
                <a href={contactsHref} target="_blank" rel="noopener noreferrer">
                  Contacts
                </a>{' '}
                . Record consent in Contacts before launch.
              </p>
            </div>
          </div>
          <fieldset className="rounded-2xl border border-slate-200 bg-white p-4">
            <legend className="flex items-center justify-between gap-3">
              <span>Contact groups</span>
              <span className="text-xs font-medium normal-case tracking-normal text-slate-500">
                {audienceGroupIds.length} selected
              </span>
            </legend>
            {groups.length === 0 ? (
              <p className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600" role="status">
                <strong>No contact groups available</strong>
                <span>Create a contact group before choosing recipients.</span>
              </p>
            ) : (
              <div className="grid gap-3">
                {groups.map((group) => {
                  const selected = audienceGroupIds.includes(group.id);
                  return (
                    <label
                      className={`flex items-center gap-3 rounded-xl border border-slate-200 bg-white px-3 py-2 transition hover:border-brand-300 ${
                        selected ? '!border-brand-300 !bg-brand-50 !text-brand-900' : ''
                      }`}
                      key={group.id}
                    >
                      <input
                        type="checkbox"
                        checked={selected}
                        disabled={busy}
                        onChange={(event) => {
                          setAudienceGroupIds((ids) =>
                            event.target.checked
                              ? [...ids, group.id]
                              : ids.filter((id) => id !== group.id),
                          );
                        }}
                      />
                      <span>{group.name}</span>
                      {group.memberCount !== undefined && (
                        <small>{group.memberCount} contacts</small>
                      )}
                    </label>
                  );
                })}
              </div>
            )}
          </fieldset>
        </section>

        <section
          hidden={step !== 3}
          className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
          aria-labelledby="campaign-schedule-heading"
        >
          <div className="mb-4 flex items-start gap-3">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-brand-50 text-xs font-bold text-brand-700">04</span>
            <div>
              <h3 id="campaign-schedule-heading">Schedule</h3>
              <p>Leave this blank to start now, or choose a future time.</p>
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="campaign-builder__field">
              <label htmlFor="campaign-scheduled-at">
                Schedule <span className="field-optional">(optional)</span>
              </label>
              <input
                id="campaign-scheduled-at"
                type="datetime-local"
                value={scheduledAt}
                min={minimumScheduleValue()}
                max={maximumScheduleValue()}
                onChange={(event) => {
                  setScheduledAt(event.target.value);
                }}
                aria-describedby="campaign-scheduled-hint"
                disabled={busy}
              />
              <span className="mt-1 text-xs leading-5 text-slate-500" id="campaign-scheduled-hint">
                Your time zone is {Intl.DateTimeFormat().resolvedOptions().timeZone}. Choose a time
                at least 5 minutes ahead.
              </span>
            </div>
            <div className="campaign-builder__field">
              <label htmlFor="campaign-retry-attempts">Maximum attempts</label>
              <input
                id="campaign-retry-attempts"
                type="number"
                min={1}
                max={5}
                value={retryMaxAttempts}
                onChange={(event) => {
                  setRetryMaxAttempts(Number(event.target.value));
                }}
                aria-describedby="campaign-retry-attempts-hint"
                disabled={busy}
              />
              <span className="mt-1 text-xs leading-5 text-slate-500" id="campaign-retry-attempts-hint">
                Includes the first attempt. Allowed range: 1 to 5.
              </span>
            </div>
            <div className="campaign-builder__field">
              <label htmlFor="campaign-retry-delay">Retry delay</label>
              <div className="flex items-center gap-2">
                <input
                  id="campaign-retry-delay"
                  type="number"
                  min={5}
                  max={1440}
                  value={retryDelayMinutes}
                  onChange={(event) => {
                    setRetryDelayMinutes(Number(event.target.value));
                  }}
                  aria-describedby="campaign-retry-delay-hint"
                  disabled={busy}
                />
                <span className="shrink-0">minutes</span>
              </div>
              <span className="mt-1 text-xs leading-5 text-slate-500" id="campaign-retry-delay-hint">
                Allowed range: 5 to 1,440 minutes.
              </span>
            </div>
          </div>
        </section>

        <section
          hidden={step !== 4}
          className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
          aria-labelledby="campaign-review-heading"
        >
          <div className="mb-4 flex items-start gap-3">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-brand-50 text-xs font-bold text-brand-700">05</span>
            <div>
              <h3 id="campaign-review-heading">Review campaign</h3>
              <p>Confirm the selections below before saving your campaign.</p>
            </div>
          </div>
          <dl className="grid gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-4">
            <div>
              <dt>Campaign</dt>
              <dd>{name.trim() || 'Name not set'}</dd>
            </div>
            <div>
              <dt>Voice message</dt>
              <dd>
                {selectedAudio?.name ?? 'No voice message selected'}
                {selectedAudio?.durationMs != null &&
                  ` · ${formatDuration(selectedAudio.durationMs)}`}
              </dd>
            </div>
            <div>
              <dt>Recipients</dt>
              <dd>
                {selectedGroups.length > 0
                  ? selectedGroups.map((group) => group.name).join(', ')
                  : 'No contact groups selected'}
              </dd>
            </div>
            <div>
              <dt>Schedule</dt>
              <dd>
                {scheduledAt
                  ? new Intl.DateTimeFormat(undefined, {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    }).format(new Date(scheduledAt))
                  : 'Not scheduled'}
              </dd>
            </div>
            <div>
              <dt>Retry policy</dt>
              <dd>
                {retryMaxAttempts} {retryMaxAttempts === 1 ? 'attempt' : 'attempts'},{' '}
                {retryDelayMinutes} minute delay
              </dd>
            </div>
            <div>
              <dt>Estimated cost</dt>
              {preflightLoading ? (
                <dd>Loading pricing…</dd>
              ) : preflightError ? (
                <dd className="text-red-600">{preflightError}</dd>
              ) : preflight?.pricing ? (
                <dd>
                  <span className="font-medium">
                    {formatMoneyMinor(
                      BigInt(preflight.pricing.totalMinor || 0n),
                      preflight.pricing.currency,
                    )}
                  </span>
                  <span className="text-xs opacity-70">
                    Estimated campaign cost
                  </span>
                </dd>
              ) : (
                <dd>Save draft to estimate pricing</dd>
              )}
            </div>
          </dl>

          <p className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
            Saved as a draft. We’ll check consent, suppression, balance, and spending limit before
            launch.
          </p>
        </section>
        <div className="flex flex-wrap gap-3">
          {step > 0 && (
            <button
              className="button-secondary"
              type="button"
              disabled={busy}
              onClick={() => {
                setError('');
                goToStep(step - 1);
              }}
            >
              Back
            </button>
          )}
          {(step === 1 || step === 2) && onRefreshResources && (
            <button
              className="button-secondary"
              type="button"
              disabled={busy || refreshingResources}
              onClick={() => void refreshResources()}
            >
              {refreshingResources ? 'Refreshing…' : 'Refresh choices'}
            </button>
          )}
          <button
            className={step === steps.length - 1 ? 'button-primary' : 'button-secondary'}
            type="submit"
            disabled={busy}
          >
            {busy ? 'Saving…' : campaign ? 'Save changes' : 'Save draft'}
          </button>
          {step < steps.length - 1 && (
            <button
              className="button-primary"
              type="button"
              disabled={busy}
              onClick={() => {
                setError('');
                if ((step === 0 && !validateDetails()) || (step === 3 && !validateSchedule()))
                  return;
                goToStep(step + 1);
              }}
            >
              Continue
            </button>
          )}
        </div>
      </form>
    </section>
  );
}

