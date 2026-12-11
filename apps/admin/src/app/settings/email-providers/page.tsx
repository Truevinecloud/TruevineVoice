'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { api } from '../../../lib/api';
import { ModalDialog } from '../../modal-dialog';
import { SettingsNav } from '../settings-ui';
import {
  EmailProvidersFailure,
  EmailProvidersLoading,
  activationBlockedText,
  deliveryTone,
  describeFailure,
  formatWhen,
  providerTile,
  registrationBlockerText,
  statusLabel,
  statusTone,
  type DeliveryLogsView,
  type EmailEnvironment,
  type EmailProviderView,
  type EmailProvidersView,
  type HistoryEvent,
  type ReadinessView,
  type RegistrationSettingsView,
  type TemplateView,
  type TemplatesView,
} from './email-providers-ui';

/**
 * Super Admin -> Settings -> Email Providers.
 *
 * Modern tabbed administration surface over the existing email-provider API.
 * Reads a redacted view only: credential values are never returned, so a
 * saved secret is shown as "Saved" with a blank replacement input. Connection
 * testing and test email stay separate operations: a verified connection
 * does not claim delivery, and a test-email ACCEPTED means the provider
 * accepted the message, not that it reached an inbox. Registration is gated
 * by the deployment flag first and the audited runtime setting second;
 * nothing here can override the deployment emergency disable.
 */

type FormMessage = { kind: 'success' | 'error'; text: string } | null;
type Tab = 'overview' | 'providers' | 'templates' | 'logs' | 'registration';

const BASE = '/platform/email-providers';

const TABS: ReadonlyArray<{ key: Tab; label: string }> = [
  { key: 'overview', label: 'Overview' },
  { key: 'providers', label: 'Email Providers' },
  { key: 'templates', label: 'Email Templates' },
  { key: 'logs', label: 'Delivery Logs' },
  { key: 'registration', label: 'Registration Settings' },
];

const inputCls =
  'w-full min-w-0 rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/60 disabled:opacity-50';
const labelCls = 'grid gap-1.5 text-sm font-medium text-zinc-300';
const hintCls = 'text-xs font-normal leading-relaxed text-zinc-500';
const primaryBtn =
  'inline-flex items-center justify-center gap-2 rounded-lg bg-amber-400 px-4 py-2 text-sm font-semibold text-zinc-950 transition hover:bg-amber-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-200 disabled:cursor-not-allowed disabled:opacity-50';
const secondaryBtn =
  'inline-flex items-center justify-center gap-2 rounded-lg bg-white/5 px-3.5 py-2 text-sm font-semibold text-zinc-100 ring-1 ring-white/10 transition hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/60 disabled:cursor-not-allowed disabled:opacity-50';
const dangerBtn =
  'inline-flex items-center justify-center gap-2 rounded-lg bg-red-500/15 px-3.5 py-2 text-sm font-semibold text-red-200 ring-1 ring-red-400/30 transition hover:bg-red-500/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-300/60 disabled:cursor-not-allowed disabled:opacity-50';
const cardCls = 'min-w-0 rounded-2xl border border-white/10 bg-white/[0.03] p-5';
const sectionTitleCls = 'text-base font-semibold text-zinc-50';
const mutedCls = 'text-sm leading-relaxed text-zinc-400';

function messageFrom(error: unknown, fallback: string): string {
  const apiError = error as { detail?: string; code?: string; status?: number };
  if (apiError.code && registrationBlockerText(apiError.code) !== 'This prerequisite is not met yet.') {
    return registrationBlockerText(apiError.code);
  }
  if (apiError.detail) return apiError.detail;
  if (typeof apiError.status === 'number') return describeFailure(apiError.status);
  return fallback;
}

function ActionMessage({ message }: { message: FormMessage }) {
  if (!message) return null;
  return (
    <p
      role={message.kind === 'error' ? 'alert' : 'status'}
      className={`rounded-lg border px-3.5 py-2.5 text-sm ${
        message.kind === 'error'
          ? 'border-red-400/30 bg-red-400/10 text-red-200'
          : 'border-emerald-400/30 bg-emerald-400/10 text-emerald-200'
      }`}
    >
      {message.text}
    </p>
  );
}

function StatusBadge({ text, tone }: { text: string; tone: string }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ${tone}`}
    >
      {text}
    </span>
  );
}

export default function EmailProvidersPage() {
  const [access, setAccess] = useState<number | null | 'checking'>('checking');
  const [view, setView] = useState<EmailProvidersView | null>(null);
  const [readiness, setReadiness] = useState<ReadinessView | null>(null);
  const [registration, setRegistration] = useState<RegistrationSettingsView | null>(null);
  const [tab, setTab] = useState<Tab>('overview');
  const [createPreset, setCreatePreset] = useState<string | null>(null);
  const [configureId, setConfigureId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const result = await api<EmailProvidersView>(BASE);
    setView(result);
    setAccess(null);
    try {
      setReadiness(await api<ReadinessView>(`${BASE}/readiness`));
    } catch {
      setReadiness(null);
    }
    try {
      setRegistration(await api<RegistrationSettingsView>(`${BASE}/registration-settings`));
    } catch {
      setRegistration(null);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load().catch((error) => {
        setAccess((error as { status?: number }).status ?? 500);
      });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const configuredProvider =
    configureId !== null ? (view?.providers.find((provider) => provider.id === configureId) ?? null) : null;

  const openCreate = (presetKey: string) => setCreatePreset(presetKey);

  return (
    <main className="operations-shell w-full">
      <header className="mb-6">
        <nav aria-label="Breadcrumb" className="mb-2 text-sm text-zinc-500">
          <Link href="/settings" className="text-zinc-400 underline-offset-4 hover:text-amber-300 hover:underline">
            Settings
          </Link>
          <span aria-hidden="true" className="mx-2">
            /
          </span>
          <span aria-current="page" className="text-zinc-200">
            Email Providers
          </span>
        </nav>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-2xl font-bold tracking-tight text-zinc-50 sm:text-3xl">Email Providers</h1>
            <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-zinc-400">
              Transactional email for registration verification, password resets and invitations.
              Credentials are encrypted at rest and never shown again after saving.
            </p>
          </div>
          {registration && (
            <StatusBadge
              text={registration.effectiveEnabled ? 'Registration open' : 'Registration closed'}
              tone={
                registration.effectiveEnabled
                  ? 'bg-emerald-400/10 text-emerald-300 ring-emerald-400/30'
                  : 'bg-zinc-400/10 text-zinc-300 ring-zinc-400/25'
              }
            />
          )}
        </div>
      </header>

      <SettingsNav current="email-providers" />

      {access === 'checking' && <EmailProvidersLoading />}
      {typeof access === 'number' && <EmailProvidersFailure status={access} />}
      {access === null && view === null && <EmailProvidersLoading />}

      {access === null && view !== null && (
        <>
          <div
            role="tablist"
            aria-label="Email provider sections"
            className="mb-6 flex gap-1 overflow-x-auto border-b border-white/10 pb-px"
          >
            {TABS.map((item) => (
              <button
                key={item.key}
                type="button"
                role="tab"
                id={`email-tab-${item.key}`}
                aria-selected={tab === item.key}
                aria-controls={`email-panel-${item.key}`}
                onClick={() => setTab(item.key)}
                className={`shrink-0 rounded-t-lg px-3.5 py-2.5 text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/60 ${
                  tab === item.key
                    ? 'bg-white/[0.06] text-amber-300 shadow-[inset_0_-2px_0_0_#f0b429]'
                    : 'text-zinc-400 hover:bg-white/[0.03] hover:text-zinc-100'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {tab === 'overview' && (
            <section role="tabpanel" id="email-panel-overview" aria-labelledby="email-tab-overview">
              <OverviewTab
                view={view}
                readiness={readiness}
                registration={registration}
                onOpenProviders={() => setTab('providers')}
                onOpenRegistration={() => setTab('registration')}
                onAddProvider={openCreate}
              />
            </section>
          )}
          {tab === 'providers' && (
            <section role="tabpanel" id="email-panel-providers" aria-labelledby="email-tab-providers">
              <ProvidersTab
                view={view}
                onChanged={load}
                onAddProvider={openCreate}
                onConfigure={(id) => setConfigureId(id)}
              />
            </section>
          )}
          {tab === 'templates' && (
            <section role="tabpanel" id="email-panel-templates" aria-labelledby="email-tab-templates">
              <TemplatesSection />
            </section>
          )}
          {tab === 'logs' && (
            <section role="tabpanel" id="email-panel-logs" aria-labelledby="email-tab-logs">
              <DeliveryLogsSection />
            </section>
          )}
          {tab === 'registration' && (
            <section role="tabpanel" id="email-panel-registration" aria-labelledby="email-tab-registration">
              <RegistrationTab settings={registration} onChanged={load} />
            </section>
          )}

          {createPreset !== null && (
            <CreateProviderModal
              view={view}
              initialPresetKey={createPreset}
              onClose={() => setCreatePreset(null)}
              onChanged={load}
            />
          )}
          {configuredProvider && (
            <ProviderConfigModal
              key={configuredProvider.id}
              provider={configuredProvider}
              onClose={() => setConfigureId(null)}
              onChanged={load}
            />
          )}
        </>
      )}
    </main>
  );
}

function prerequisiteRows(
  readiness: ReadinessView | null,
  registration: RegistrationSettingsView | null,
): Array<{ label: string; met: boolean; detail: string }> {
  const checks = registration?.checks;
  return [
    {
      label: 'Deployment gate allows registration',
      met: registration?.deploymentGateEnabled ?? readiness?.checks.publicRegistrationEnabled ?? false,
      detail: 'PUBLIC_REGISTRATION_ENABLED in the deployment environment (emergency disable).',
    },
    {
      label: 'Legal documents approved',
      met: registration?.legalDocumentsApproved ?? readiness?.checks.legalDocumentsApproved ?? false,
      detail: 'Owner-approved Terms of Service and Privacy Policy in effect.',
    },
    {
      label: 'Email provider configured and active',
      met: checks?.emailProviderConfigured ?? readiness?.checks.emailProviderConfigured ?? false,
      detail: 'A provider is saved, enabled and active for this environment.',
    },
    {
      label: 'Provider connection verified',
      met: checks?.emailConnectionVerified ?? readiness?.checks.emailConnectionVerified ?? false,
      detail: 'The active provider passed its connection test.',
    },
    {
      label: 'Test email accepted by provider',
      met: checks?.emailDeliveryVerified ?? readiness?.checks.emailDeliveryVerified ?? false,
      detail: 'A confirmed test email was accepted (provider acceptance, not inbox proof).',
    },
  ];
}

function OverviewTab({
  view,
  readiness,
  registration,
  onOpenProviders,
  onOpenRegistration,
  onAddProvider,
}: {
  view: EmailProvidersView;
  readiness: ReadinessView | null;
  registration: RegistrationSettingsView | null;
  onOpenProviders: () => void;
  onOpenRegistration: () => void;
  onAddProvider: (presetKey: string) => void;
}) {
  const rows = prerequisiteRows(readiness, registration);
  const metCount = rows.filter((row) => row.met).length;
  const progress = Math.round((metCount / rows.length) * 100);
  const activeProvider = view.providers.find((provider) => provider.isActive) ?? null;

  const stats: Array<{ label: string; value: string; detail: string }> = [
    {
      label: 'Active provider',
      value: activeProvider ? activeProvider.displayName : 'None',
      detail: activeProvider
        ? `${activeProvider.providerKey} · ${activeProvider.environment}`
        : 'No provider is serving mail right now.',
    },
    {
      label: 'Connection status',
      value: readiness?.checks.emailConnectionVerified ? 'Verified' : 'Not verified',
      detail: activeProvider ? `Sender verification: ${activeProvider.connectionStatus}` : 'Configure a provider to test.',
    },
    {
      label: 'Email delivery',
      value: readiness?.checks.emailDeliveryVerified ? 'Test accepted' : 'Not verified',
      detail: 'Provider acceptance of a test email; not confirmed inbox delivery.',
    },
    {
      label: 'Registration availability',
      value: registration?.effectiveEnabled ? 'Open' : 'Closed',
      detail: registration?.deploymentGateEnabled
        ? 'Deployment gate is on; runtime setting controls access.'
        : 'Deployment gate is off (emergency disable).',
    },
  ];

  return (
    <div className="grid gap-5">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {stats.map((stat) => (
          <div key={stat.label} className={cardCls}>
            <p className="text-xs font-semibold uppercase tracking-wider text-zinc-500">{stat.label}</p>
            <p className="mt-2 truncate text-lg font-bold text-zinc-50" title={stat.value}>
              {stat.value}
            </p>
            <p className="mt-1 text-sm leading-relaxed text-zinc-400">{stat.detail}</p>
          </div>
        ))}
      </div>

      <div className={`${cardCls} grid gap-4`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className={sectionTitleCls}>Registration readiness</h2>
          <span className="text-sm font-semibold text-amber-300">
            {metCount} of {rows.length} prerequisites · {progress}%
          </span>
        </div>
        <div
          className="h-2 overflow-hidden rounded-full bg-white/10"
          role="progressbar"
          aria-valuenow={progress}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Registration prerequisites met"
        >
          <div className="h-full rounded-full bg-amber-400 transition-all" style={{ width: `${progress}%` }} />
        </div>
        <ul className="grid gap-2">
          {rows.map((row) => (
            <li key={row.label} className="flex items-start gap-2.5 text-sm">
              <span aria-hidden="true" className={row.met ? 'text-emerald-300' : 'text-zinc-500'}>
                {row.met ? '✓' : '—'}
              </span>
              <span className="min-w-0">
                <span className="font-medium text-zinc-100">{row.label}</span>
                <span className="block text-zinc-500">{row.detail}</span>
              </span>
            </li>
          ))}
        </ul>
        <div>
          <button type="button" className={secondaryBtn} onClick={onOpenRegistration}>
            Open Registration Settings
          </button>
        </div>
      </div>

      <div className={`${cardCls} grid gap-4`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className={sectionTitleCls}>Supported providers</h2>
          <button type="button" className={secondaryBtn} onClick={onOpenProviders}>
            Manage providers
          </button>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {[...view.smtpPresets, ...view.httpPresets].map((preset) => {
            const tile = providerTile(preset.key);
            const configured = view.providers.some((provider) => provider.providerKey === preset.key);
            return (
              <div key={preset.key} className="flex min-w-0 items-start gap-3 rounded-xl border border-white/10 bg-black/20 p-3.5">
                <span
                  aria-hidden="true"
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-xs font-bold ring-1 ${tile.tileClass}`}
                >
                  {tile.initials}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-zinc-100">{preset.displayName}</p>
                  <p className="text-xs text-zinc-500">{configured ? 'Configured' : 'Not configured'}</p>
                </div>
                {!configured && (
                  <button type="button" className={secondaryBtn} onClick={() => onAddProvider(preset.key)}>
                    Add
                  </button>
                )}
              </div>
            );
          })}
          {view.comingSoonProviders.map((item) => {
            const tile = providerTile(item.key);
            return (
              <div
                key={item.key}
                className="flex min-w-0 items-start gap-3 rounded-xl border border-white/10 bg-black/20 p-3.5 opacity-70"
              >
                <span
                  aria-hidden="true"
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-xs font-bold ring-1 ${tile.tileClass}`}
                >
                  {tile.initials}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-zinc-100">{item.displayName}</p>
                  <p className="text-xs text-zinc-500">{item.detail}</p>
                </div>
                <StatusBadge text="Coming Soon" tone="bg-zinc-400/10 text-zinc-400 ring-zinc-400/25" />
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function ProvidersTab({
  view,
  onChanged,
  onAddProvider,
  onConfigure,
}: {
  view: EmailProvidersView;
  onChanged: () => Promise<void>;
  onAddProvider: (presetKey: string) => void;
  onConfigure: (id: string) => void;
}) {
  const presets = [
    ...view.smtpPresets.map((preset) => ({ ...preset, kind: 'SMTP' as const })),
    ...view.httpPresets.map((preset) => ({ ...preset, kind: preset.transport })),
  ];
  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className={sectionTitleCls}>Email providers</h2>
          <p className={mutedCls}>
            One active provider per environment. Saving credentials never activates a provider.
          </p>
        </div>
        <button
          type="button"
          className={primaryBtn}
          onClick={() => onAddProvider(view.smtpPresets[0]?.key ?? 'CUSTOM_SMTP')}
        >
          + Add provider
        </button>
      </div>

      {view.providers.length === 0 && (
        <p role="status" className="rounded-xl border border-amber-400/25 bg-amber-400/[0.06] px-4 py-3 text-sm text-amber-100">
          No email provider is configured yet. Add one, save its credentials, test the connection,
          send a test email, then activate it.
        </p>
      )}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {view.providers.map((provider) => (
          <ProviderCard
            key={provider.id}
            provider={provider}
            onChanged={onChanged}
            onConfigure={() => onConfigure(provider.id)}
          />
        ))}
      </div>

      <div>
        <h3 className={`${sectionTitleCls} mb-3`}>Provider catalog</h3>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {presets.map((preset) => {
            const tile = providerTile(preset.key);
            const configuredCount = view.providers.filter((p) => p.providerKey === preset.key).length;
            return (
              <article key={preset.key} className={`${cardCls} grid content-start gap-3`}>
                <div className="flex items-start gap-3">
                  <span
                    aria-hidden="true"
                    className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-sm font-bold ring-1 ${tile.tileClass}`}
                  >
                    {tile.initials}
                  </span>
                  <div className="min-w-0">
                    <h4 className="truncate text-sm font-semibold text-zinc-50">{preset.displayName}</h4>
                    <p className="text-xs text-zinc-500">
                      {preset.kind} · {configuredCount > 0 ? `${configuredCount} configured` : 'Not configured'}
                    </p>
                  </div>
                </div>
                <p className="text-sm leading-relaxed text-zinc-400">{preset.guidance}</p>
                <button type="button" className={secondaryBtn} onClick={() => onAddProvider(preset.key)}>
                  {configuredCount > 0 ? 'Add another' : 'Configure'}
                </button>
              </article>
            );
          })}
          {view.comingSoonProviders.map((item) => {
            const tile = providerTile(item.key);
            return (
              <article key={item.key} className={`${cardCls} grid content-start gap-3 opacity-70`}>
                <div className="flex items-start gap-3">
                  <span
                    aria-hidden="true"
                    className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-sm font-bold ring-1 ${tile.tileClass}`}
                  >
                    {tile.initials}
                  </span>
                  <div className="min-w-0">
                    <h4 className="truncate text-sm font-semibold text-zinc-50">{item.displayName}</h4>
                    <p className="text-xs text-zinc-500">Integration not yet implemented</p>
                  </div>
                  <span className="ml-auto">
                    <StatusBadge text="Coming Soon" tone="bg-zinc-400/10 text-zinc-400 ring-zinc-400/25" />
                  </span>
                </div>
                <p className="text-sm leading-relaxed text-zinc-400">{item.detail}</p>
                <button type="button" className={secondaryBtn} disabled aria-disabled="true">
                  Coming Soon
                </button>
              </article>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function ProviderCard({
  provider,
  onChanged,
  onConfigure,
}: {
  provider: EmailProviderView;
  onChanged: () => Promise<void>;
  onConfigure: () => void;
}) {
  const [message, setMessage] = useState<FormMessage>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [history, setHistory] = useState<HistoryEvent[] | null>(null);
  const tile = providerTile(provider.providerKey);
  const blockedText = activationBlockedText(provider.activationBlockedReason);

  async function run(action: string, work: () => Promise<string>) {
    setBusy(action);
    setMessage(null);
    try {
      const text = await work();
      setMessage({ kind: 'success', text });
      await onChanged();
    } catch (error) {
      setMessage({ kind: 'error', text: messageFrom(error, 'The request did not complete.') });
    } finally {
      setBusy(null);
    }
  }

  async function loadHistory() {
    setBusy('history');
    try {
      setHistory(await api<HistoryEvent[]>(`${BASE}/${provider.id}/history`));
    } catch (error) {
      setMessage({ kind: 'error', text: messageFrom(error, 'History could not be loaded.') });
    } finally {
      setBusy(null);
    }
  }

  return (
    <article className={`${cardCls} grid content-start gap-3`} aria-labelledby={`provider-${provider.id}`}>
      <div className="flex min-w-0 items-start gap-3">
        <span
          aria-hidden="true"
          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-sm font-bold ring-1 ${tile.tileClass}`}
        >
          {tile.initials}
        </span>
        <div className="min-w-0 flex-1">
          <h3 id={`provider-${provider.id}`} className="truncate text-base font-semibold text-zinc-50">
            {provider.displayName}
          </h3>
          <p className="truncate text-xs text-zinc-500">
            {provider.providerKey} · {provider.environment} · {provider.transport}
          </p>
        </div>
        <StatusBadge text={statusLabel(provider.status)} tone={statusTone(provider.status)} />
      </div>

      <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-2">
        <div className="min-w-0">
          <dt className="text-xs uppercase tracking-wider text-zinc-500">Sender</dt>
          <dd className="truncate text-zinc-200" title={`${provider.senderName} <${provider.senderEmail}>`}>
            {provider.senderName} &lt;{provider.senderEmail}&gt;
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-xs uppercase tracking-wider text-zinc-500">
            {provider.transport === 'SMTP' ? 'SMTP server' : 'Endpoint'}
          </dt>
          <dd className="truncate text-zinc-200" title={provider.transport === 'SMTP' ? `${provider.smtpHost}:${provider.smtpPort}` : (provider.endpoint ?? '')}>
            {provider.transport === 'SMTP'
              ? `${provider.smtpHost}:${provider.smtpPort} (${provider.smtpSecurity})`
              : (provider.endpoint ?? '—')}
          </dd>
        </div>
        <div>
          <dt className="text-xs uppercase tracking-wider text-zinc-500">Connection</dt>
          <dd className="text-zinc-200">
            {provider.connectionStatus}
            {provider.lastConnectionError ? (
              <span className="block text-xs text-red-300">Last error: {provider.lastConnectionError}</span>
            ) : null}
          </dd>
        </div>
        <div>
          <dt className="text-xs uppercase tracking-wider text-zinc-500">Test email</dt>
          <dd className="text-zinc-200">{provider.lastTestEmailStatus ?? 'Not sent'}</dd>
        </div>
      </dl>

      <div className="flex flex-wrap gap-1.5">
        {provider.credentialFields.map((field) => (
          <span
            key={field.name}
            className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ${
              field.present
                ? 'bg-emerald-400/10 text-emerald-300 ring-emerald-400/25'
                : 'bg-zinc-400/10 text-zinc-400 ring-zinc-400/20'
            }`}
          >
            {field.label}: {field.present ? 'Saved' : 'Not saved'}
          </span>
        ))}
        <span className="inline-flex items-center rounded-full bg-white/5 px-2.5 py-0.5 text-xs font-medium text-zinc-300 ring-1 ring-white/10">
          {provider.enabled ? 'Enabled' : 'Disabled'}
        </span>
        {provider.isActive && (
          <span className="inline-flex items-center rounded-full bg-amber-400/10 px-2.5 py-0.5 text-xs font-semibold text-amber-200 ring-1 ring-amber-300/30">
            Active
          </span>
        )}
      </div>

      {blockedText && !provider.isActive && (
        <p className="rounded-lg border border-amber-400/25 bg-amber-400/[0.06] px-3 py-2 text-sm text-amber-100">
          {blockedText}
        </p>
      )}
      <ActionMessage message={message} />

      <div className="flex flex-wrap gap-2">
        <button type="button" className={primaryBtn} disabled={busy !== null} onClick={onConfigure}>
          Configure
        </button>
        <button
          type="button"
          className={secondaryBtn}
          disabled={busy !== null}
          onClick={() =>
            void run('test-connection', async () => {
              const result = await api<{ ok: boolean; code: string }>(`${BASE}/${provider.id}/test-connection`, {
                method: 'POST',
              });
              return result.ok
                ? 'Connection verified. This does not by itself prove email delivery.'
                : `Connection test did not verify (${result.code}). No credential value was changed.`;
            })
          }
        >
          Test connection
        </button>
        <button
          type="button"
          className={secondaryBtn}
          disabled={busy !== null || provider.isActive}
          onClick={() =>
            void run('activate', async () => {
              await api(`${BASE}/${provider.id}/activation`, {
                method: 'PUT',
                body: JSON.stringify({ active: true }),
              });
              return 'Provider activated for its environment. Any previously active provider in this environment was deactivated.';
            })
          }
        >
          Activate
        </button>
        <button
          type="button"
          className={secondaryBtn}
          disabled={busy !== null || !provider.isActive}
          onClick={() =>
            void run('deactivate', async () => {
              await api(`${BASE}/${provider.id}/activation`, {
                method: 'PUT',
                body: JSON.stringify({ active: false }),
              });
              return 'Provider deactivated. Mail falls back to the legacy environment configuration.';
            })
          }
        >
          Deactivate
        </button>
        <button
          type="button"
          className={secondaryBtn}
          disabled={busy !== null}
          onClick={() =>
            void run('enabled', async () => {
              await api(`${BASE}/${provider.id}/enabled`, {
                method: 'PUT',
                body: JSON.stringify({ enabled: !provider.enabled }),
              });
              return provider.enabled ? 'Provider disabled.' : 'Provider enabled.';
            })
          }
        >
          {provider.enabled ? 'Disable' : 'Enable'}
        </button>
        <button
          type="button"
          className={secondaryBtn}
          disabled={busy !== null}
          onClick={() => (history === null ? void loadHistory() : setHistory(null))}
        >
          {history === null ? 'History' : 'Hide history'}
        </button>
      </div>

      {history !== null && (
        <section aria-label={`Configuration history for ${provider.displayName}`} className="grid gap-1.5">
          <h4 className="text-sm font-semibold text-zinc-200">Configuration history</h4>
          {history.length === 0 ? (
            <p className="text-sm text-zinc-500">No audited changes yet.</p>
          ) : (
            <ul className="grid gap-1 text-sm text-zinc-400">
              {history.map((event, index) => (
                <li key={`${event.at}:${index}`} className="break-words">
                  <span className="text-zinc-300">{formatWhen(event.at)}</span> — {event.action} ({event.outcome})
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </article>
  );
}

interface ConfigurationDraft {
  displayName: string;
  smtpHost: string;
  smtpPort: string;
  smtpSecurity: string;
  smtpUsername: string;
  endpoint: string;
  senderName: string;
  senderEmail: string;
  replyToEmail: string;
  timeoutMs: string;
}

function draftFromProvider(provider: EmailProviderView): ConfigurationDraft {
  return {
    displayName: provider.displayName,
    smtpHost: provider.smtpHost ?? '',
    smtpPort: provider.smtpPort !== null ? String(provider.smtpPort) : '587',
    smtpSecurity: provider.smtpSecurity ?? 'STARTTLS',
    smtpUsername: '',
    endpoint: provider.endpoint ?? '',
    senderName: provider.senderName,
    senderEmail: provider.senderEmail,
    replyToEmail: provider.replyToEmail ?? '',
    timeoutMs: String(provider.timeoutMs),
  };
}

function draftForPreset(
  current: ConfigurationDraft,
  key: string,
  view: EmailProvidersView,
): ConfigurationDraft {
  const smtp = view.smtpPresets.find((p) => p.key === key);
  const http = view.httpPresets.find((p) => p.key === key);
  return {
    ...current,
    displayName: smtp?.displayName ?? http?.displayName ?? current.displayName,
    smtpHost: smtp?.host ?? current.smtpHost,
    smtpPort: smtp ? String(smtp.port) : current.smtpPort,
    smtpSecurity: smtp?.security ?? current.smtpSecurity,
    endpoint: http?.endpoint ?? current.endpoint,
  };
}

function configurationBody(draft: ConfigurationDraft, isSmtp: boolean): Record<string, unknown> {
  const timeout = Number.parseInt(draft.timeoutMs.trim(), 10);
  const base: Record<string, unknown> = {
    displayName: draft.displayName.trim(),
    senderName: draft.senderName.trim(),
    senderEmail: draft.senderEmail.trim(),
    timeoutMs: Number.isFinite(timeout) ? timeout : 10000,
  };
  if (draft.replyToEmail.trim().length > 0) base['replyToEmail'] = draft.replyToEmail.trim();
  if (isSmtp) {
    const port = Number.parseInt(draft.smtpPort.trim(), 10);
    base['smtpHost'] = draft.smtpHost.trim();
    base['smtpPort'] = port;
    base['smtpSecurity'] = draft.smtpSecurity;
    if (draft.smtpUsername.trim().length > 0) base['smtpUsername'] = draft.smtpUsername.trim();
  } else {
    base['endpoint'] = draft.endpoint.trim();
  }
  return base;
}

function ConfigurationFields({
  draft,
  onChange,
  isSmtp,
}: {
  draft: ConfigurationDraft;
  onChange: (draft: ConfigurationDraft) => void;
  isSmtp: boolean;
}) {
  const set = (patch: Partial<ConfigurationDraft>) => onChange({ ...draft, ...patch });
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <label className={`${labelCls} sm:col-span-2`}>
        Display name
        <input className={inputCls} value={draft.displayName} onChange={(e) => set({ displayName: e.target.value })} required />
        <span className={hintCls}>Shown in this console only; unique per environment.</span>
      </label>
      {isSmtp ? (
        <>
          <label className={labelCls}>
            SMTP host
            <input className={inputCls} value={draft.smtpHost} onChange={(e) => set({ smtpHost: e.target.value })} required placeholder="smtp.example.com" />
            <span className={hintCls}>Hostname only, without scheme or port.</span>
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className={labelCls}>
              Port
              <input className={inputCls} type="number" min={1} max={65535} value={draft.smtpPort} onChange={(e) => set({ smtpPort: e.target.value })} required />
            </label>
            <label className={labelCls}>
              Security
              <select className={inputCls} value={draft.smtpSecurity} onChange={(e) => set({ smtpSecurity: e.target.value })}>
                <option value="TLS">TLS</option>
                <option value="STARTTLS">STARTTLS</option>
                <option value="NONE">None</option>
              </select>
            </label>
          </div>
          <label className={`${labelCls} sm:col-span-2`}>
            SMTP username <span className="font-normal text-zinc-500">(optional)</span>
            <input className={inputCls} value={draft.smtpUsername} onChange={(e) => set({ smtpUsername: e.target.value })} placeholder="Leave blank to keep the saved username" autoComplete="off" />
            <span className={hintCls}>A username is not a secret; the password below is stored encrypted.</span>
          </label>
        </>
      ) : (
        <label className={`${labelCls} sm:col-span-2`}>
          HTTPS endpoint
          <input className={inputCls} value={draft.endpoint} onChange={(e) => set({ endpoint: e.target.value })} required placeholder="https://provider.example.com/emails" />
          <span className={hintCls}>HTTPS URL without credentials, query string or fragment.</span>
        </label>
      )}
      <label className={labelCls}>
        Sender name
        <input className={inputCls} value={draft.senderName} onChange={(e) => set({ senderName: e.target.value })} required />
      </label>
      <label className={labelCls}>
        Sender email
        <input className={inputCls} type="email" value={draft.senderEmail} onChange={(e) => set({ senderEmail: e.target.value })} required />
      </label>
      <label className={labelCls}>
        Reply-to email <span className="font-normal text-zinc-500">(optional)</span>
        <input className={inputCls} type="email" value={draft.replyToEmail} onChange={(e) => set({ replyToEmail: e.target.value })} />
      </label>
      <label className={labelCls}>
        Timeout (milliseconds)
        <input className={inputCls} type="number" min={1000} max={120000} step={1000} value={draft.timeoutMs} onChange={(e) => set({ timeoutMs: e.target.value })} required />
        <span className={hintCls}>Between 1,000 and 120,000.</span>
      </label>
    </div>
  );
}

function PasswordInput({
  label,
  value,
  onChange,
  placeholder,
  hint,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  hint?: string;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <label className={labelCls}>
      {label}
      <span className="relative block">
        <input
          className={`${inputCls} pr-16`}
          type={visible ? 'text' : 'password'}
          autoComplete="off"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
        />
        <button
          type="button"
          aria-pressed={visible}
          aria-label={visible ? `Hide ${label}` : `Show ${label}`}
          className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-md px-2 py-1 text-xs font-semibold text-zinc-300 hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/60"
          onClick={() => setVisible((v) => !v)}
        >
          {visible ? 'Hide' : 'Show'}
        </button>
      </span>
      {hint && <span className={hintCls}>{hint}</span>}
    </label>
  );
}

function ProviderConfigModal({
  provider,
  onClose,
  onChanged,
}: {
  provider: EmailProviderView;
  onClose: () => void;
  onChanged: () => Promise<void>;
}) {
  const isSmtp = provider.transport === 'SMTP';
  const credentialField = provider.credentialFields[0];
  const [draft, setDraft] = useState<ConfigurationDraft>(() => draftFromProvider(provider));
  const [credentialValue, setCredentialValue] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const [testRecipient, setTestRecipient] = useState('');
  const [testConfirm, setTestConfirm] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<FormMessage>(null);

  async function run(action: string, work: () => Promise<string>, closeAfter = false) {
    setBusy(action);
    setMessage(null);
    try {
      const text = await work();
      setMessage({ kind: 'success', text });
      await onChanged();
      if (closeAfter) onClose();
    } catch (error) {
      setMessage({ kind: 'error', text: messageFrom(error, 'The request did not complete.') });
    } finally {
      setBusy(null);
    }
  }

  return (
    <ModalDialog title={`Configure ${provider.displayName}`} onCancel={onClose} busy={busy !== null}>
      <div className="grid gap-6">
        <ActionMessage message={message} />

        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void run('save', async () => {
              await api(`${BASE}/${provider.id}`, {
                method: 'PUT',
                body: JSON.stringify({ ...configurationBody(draft, isSmtp), expectedVersion: provider.version }),
              });
              return 'Configuration saved.';
            });
          }}
        >
          <h3 className={sectionTitleCls}>Connection &amp; sender</h3>
          <ConfigurationFields draft={draft} onChange={setDraft} isSmtp={isSmtp} />
          <button type="submit" className={primaryBtn} disabled={busy !== null}>
            Save configuration
          </button>
        </form>

        {credentialField && (
          <form
            className="grid gap-3 border-t border-white/10 pt-5"
            onSubmit={(e) => {
              e.preventDefault();
              void run('credentials', async () => {
                await api(`${BASE}/${provider.id}/credentials`, {
                  method: 'PUT',
                  body: JSON.stringify({
                    credentials: { [credentialField.name]: credentialValue },
                    expectedVersion: provider.version,
                  }),
                });
                setCredentialValue('');
                return 'Credentials saved encrypted. Test the connection before activating this provider.';
              });
            }}
          >
            <h3 className={sectionTitleCls}>Credentials</h3>
            <p className={mutedCls}>
              {provider.guidance} Stored encrypted; never shown again.
            </p>
            <PasswordInput
              label={credentialField.label}
              value={credentialValue}
              onChange={setCredentialValue}
              placeholder={credentialField.present ? 'Saved — enter a replacement to rotate' : undefined}
            />
            <div className="flex flex-wrap gap-2">
              <button type="submit" className={primaryBtn} disabled={busy !== null || credentialValue.trim().length === 0}>
                Save credentials
              </button>
              {credentialField.present && !confirmClear && (
                <button type="button" className={dangerBtn} disabled={busy !== null} onClick={() => setConfirmClear(true)}>
                  Clear saved credentials
                </button>
              )}
            </div>
            {credentialField.present && confirmClear && (
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-red-400/30 bg-red-400/[0.06] px-3 py-2.5 text-sm text-red-100">
                <span>Clear the saved credential? This cannot be undone.</span>
                <button
                  type="button"
                  className={dangerBtn}
                  disabled={busy !== null}
                  onClick={() =>
                    void run('clear', async () => {
                      await api(`${BASE}/${provider.id}/credentials`, {
                        method: 'PUT',
                        body: JSON.stringify({ clearCredentials: true, expectedVersion: provider.version }),
                      });
                      setConfirmClear(false);
                      return 'Saved credentials were cleared.';
                    })
                  }
                >
                  Confirm clear
                </button>
                <button type="button" className={secondaryBtn} onClick={() => setConfirmClear(false)}>
                  Keep credentials
                </button>
              </div>
            )}
          </form>
        )}

        <div className="grid gap-3 border-t border-white/10 pt-5">
          <h3 className={sectionTitleCls}>Verify</h3>
          <p className={mutedCls}>
            Connection test uses the provider&rsquo;s own verification and sends no mail. A test
            email is a real message through this provider.
          </p>
          <div>
            <button
              type="button"
              className={secondaryBtn}
              disabled={busy !== null}
              onClick={() =>
                void run('test-connection', async () => {
                  const result = await api<{ ok: boolean; code: string }>(`${BASE}/${provider.id}/test-connection`, {
                    method: 'POST',
                  });
                  return result.ok
                    ? 'Connection verified. This does not by itself prove email delivery.'
                    : `Connection test did not verify (${result.code}).`;
                })
              }
            >
              Test connection
            </button>
          </div>
          <form
            className="grid gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              void run('test-email', async () => {
                const result = await api<{ ok: boolean; code: string }>(`${BASE}/${provider.id}/test-email`, {
                  method: 'POST',
                  body: JSON.stringify({ recipient: testRecipient.trim(), confirm: true }),
                });
                return result.ok
                  ? 'Test email accepted by the provider. Provider acceptance is not confirmed inbox delivery — check the recipient inbox.'
                  : `Test email was not accepted (${result.code}).`;
              });
            }}
          >
            <label className={labelCls}>
              Test recipient email
              <input className={inputCls} type="email" value={testRecipient} onChange={(e) => setTestRecipient(e.target.value)} required />
            </label>
            <label className="flex items-start gap-2.5 text-sm text-zinc-300">
              <input type="checkbox" checked={testConfirm} onChange={(e) => setTestConfirm(e.target.checked)} />
              <span>I confirm this recipient and understand a real email will be sent through this provider.</span>
            </label>
            <div>
              <button type="submit" className={primaryBtn} disabled={busy !== null || !testConfirm || testRecipient.trim().length === 0}>
                Send test email
              </button>
            </div>
          </form>
        </div>

        <div className="flex justify-end border-t border-white/10 pt-4">
          <button type="button" className={secondaryBtn} onClick={onClose} disabled={busy !== null}>
            Close
          </button>
        </div>
      </div>
    </ModalDialog>
  );
}

function CreateProviderModal({
  view,
  initialPresetKey,
  onClose,
  onChanged,
}: {
  view: EmailProvidersView;
  initialPresetKey: string;
  onClose: () => void;
  onChanged: () => Promise<void>;
}) {
  const presetOptions = useMemo(
    () => [
      ...view.smtpPresets.map((p) => ({ key: p.key, label: p.displayName, isSmtp: true, group: 'SMTP' })),
      ...view.httpPresets.map((p) => ({ key: p.key, label: p.displayName, isSmtp: false, group: 'HTTP API' })),
    ],
    [view],
  );
  const [environment, setEnvironment] = useState<EmailEnvironment>('PRODUCTION');
  const [providerKey, setProviderKey] = useState(initialPresetKey);
  const emptyDraft: ConfigurationDraft = {
    displayName: '',
    smtpHost: '',
    smtpPort: '587',
    smtpSecurity: 'STARTTLS',
    smtpUsername: '',
    endpoint: '',
    senderName: 'Truevine Voice',
    senderEmail: '',
    replyToEmail: '',
    timeoutMs: '10000',
  };
  const [draft, setDraft] = useState<ConfigurationDraft>(() => draftForPreset(emptyDraft, initialPresetKey, view));
  const [credentialValue, setCredentialValue] = useState('');
  const [includeCredentials, setIncludeCredentials] = useState(true);
  const [message, setMessage] = useState<FormMessage>(null);
  const [busy, setBusy] = useState(false);

  const selected = presetOptions.find((o) => o.key === providerKey);
  const isSmtp = selected?.isSmtp ?? true;
  const credentialLabel =
    providerKey === 'RESEND_HTTP' ? 'Resend API key' : isSmtp ? 'SMTP password / app password / API key' : 'Authorization header value';
  const credentialName = providerKey === 'RESEND_HTTP' ? 'apiKey' : isSmtp ? 'password' : 'authorizationHeader';

  function applyPreset(key: string) {
    setProviderKey(key);
    setDraft((current) => draftForPreset(current, key, view));
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      const body: Record<string, unknown> = { environment, providerKey, ...configurationBody(draft, isSmtp) };
      if (includeCredentials && credentialValue.trim().length > 0) {
        body['credentials'] = { [credentialName]: credentialValue };
      }
      await api(BASE, { method: 'POST', body: JSON.stringify(body) });
      await onChanged();
      onClose();
    } catch (error) {
      setMessage({ kind: 'error', text: messageFrom(error, 'The provider was not saved.') });
    } finally {
      setBusy(false);
    }
  }

  return (
    <ModalDialog title="Add email provider" onCancel={onClose} busy={busy}>
      <form className="grid gap-4" onSubmit={(e) => void submit(e)}>
        <ActionMessage message={message} />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <label className={labelCls}>
            Environment
            <select className={inputCls} value={environment} onChange={(e) => setEnvironment(e.target.value as EmailEnvironment)}>
              <option value="TEST">TEST</option>
              <option value="PRODUCTION">PRODUCTION</option>
            </select>
            <span className={hintCls}>TEST and PRODUCTION providers are configured separately.</span>
          </label>
          <label className={labelCls}>
            Provider
            <select className={inputCls} value={providerKey} onChange={(e) => applyPreset(e.target.value)}>
              <optgroup label="SMTP">
                {presetOptions.filter((o) => o.isSmtp).map((o) => (
                  <option key={o.key} value={o.key}>{o.label}</option>
                ))}
              </optgroup>
              <optgroup label="HTTP API">
                {presetOptions.filter((o) => !o.isSmtp).map((o) => (
                  <option key={o.key} value={o.key}>{o.label}</option>
                ))}
              </optgroup>
            </select>
          </label>
        </div>
        <ConfigurationFields draft={draft} onChange={setDraft} isSmtp={isSmtp} />
        <label className="flex items-start gap-2.5 text-sm text-zinc-300">
          <input type="checkbox" checked={includeCredentials} onChange={(e) => setIncludeCredentials(e.target.checked)} />
          <span>Save credentials now (encrypted at rest, never shown again)</span>
        </label>
        {includeCredentials && (
          <PasswordInput
            label={credentialLabel}
            value={credentialValue}
            onChange={setCredentialValue}
            hint="Stored encrypted with AES-256-GCM. Never displayed after saving."
          />
        )}
        <div className="flex flex-wrap justify-end gap-2 border-t border-white/10 pt-4">
          <button type="button" className={secondaryBtn} onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className={primaryBtn} disabled={busy}>
            Add provider
          </button>
        </div>
      </form>
    </ModalDialog>
  );
}

function TemplatesSection() {
  const [view, setView] = useState<TemplatesView | null>(null);
  const [failure, setFailure] = useState<number | null>(null);
  const [preview, setPreview] = useState<TemplateView | null>(null);
  const [message, setMessage] = useState<FormMessage>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setView(await api<TemplatesView>(`${BASE}/templates`));
      setFailure(null);
    } catch (error) {
      setFailure((error as { status?: number }).status ?? 500);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function toggle(template: TemplateView) {
    setBusyKey(template.key);
    setMessage(null);
    try {
      await api(`${BASE}/templates/${template.key}/enabled`, {
        method: 'PUT',
        body: JSON.stringify({ enabled: !template.enabled }),
      });
      setMessage({ kind: 'success', text: `${template.name} ${template.enabled ? 'disabled' : 'enabled'}.` });
      await load();
    } catch (error) {
      setMessage({ kind: 'error', text: messageFrom(error, 'Template setting was not changed.') });
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <div className="grid gap-5">
      <div>
        <h2 className={sectionTitleCls}>Email templates</h2>
        <p className={mutedCls}>
          Previews are synthetic (<code className="text-zinc-300">example.invalid</code> links, no real
          tokens). Mandatory security templates cannot be disabled.
        </p>
      </div>
      <ActionMessage message={message} />
      {failure !== null && <EmailProvidersFailure status={failure} />}
      {view === null && failure === null && <EmailProvidersLoading />}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {view?.templates.map((template) => (
          <article key={template.key} className={`${cardCls} grid content-start gap-3`}>
            <div className="flex items-start justify-between gap-2">
              <h3 className="min-w-0 truncate text-sm font-semibold text-zinc-50">{template.name}</h3>
              {template.mandatory ? (
                <StatusBadge text="Mandatory" tone="bg-amber-400/10 text-amber-200 ring-amber-400/30" />
              ) : (
                <StatusBadge
                  text={template.enabled ? 'Enabled' : 'Disabled'}
                  tone={template.enabled ? 'bg-emerald-400/10 text-emerald-300 ring-emerald-400/30' : 'bg-zinc-400/10 text-zinc-400 ring-zinc-400/20'}
                />
              )}
            </div>
            <p className="text-sm leading-relaxed text-zinc-400">{template.description}</p>
            <p className="min-w-0 truncate text-sm text-zinc-300" title={template.subject}>
              Subject: <span className="font-medium text-zinc-100">{template.subject}</span>
            </p>
            <p className="text-xs text-zinc-500">
              Version {template.version} · Variables: {template.variables.join(', ') || '—'}
            </p>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={secondaryBtn} onClick={() => setPreview(template)}>
                Preview
              </button>
              {!template.mandatory && (
                <button type="button" className={secondaryBtn} disabled={busyKey === template.key} onClick={() => void toggle(template)}>
                  {template.enabled ? 'Disable' : 'Enable'}
                </button>
              )}
            </div>
            {template.mandatory && <p className="text-xs text-zinc-500">Mandatory — verification, reset and invitation mail always sends.</p>}
          </article>
        ))}
      </div>
      {view && view.comingSoon.length > 0 && (
        <div>
          <h3 className={`${sectionTitleCls} mb-3`}>Coming soon — not operational</h3>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {view.comingSoon.map((item) => (
              <article key={item.key} className={`${cardCls} grid content-start gap-2 opacity-70`}>
                <div className="flex items-start justify-between gap-2">
                  <h4 className="truncate text-sm font-semibold text-zinc-100">{item.displayName}</h4>
                  <StatusBadge text="Coming Soon" tone="bg-zinc-400/10 text-zinc-400 ring-zinc-400/25" />
                </div>
                <p className="text-sm leading-relaxed text-zinc-400">{item.detail}</p>
              </article>
            ))}
          </div>
        </div>
      )}

      {preview && (
        <ModalDialog title={`${preview.name} — preview`} onCancel={() => setPreview(null)}>
          <div className="grid gap-4">
            <p className="text-sm text-zinc-400">
              Subject: <span className="font-medium text-zinc-100">{preview.subject}</span> · Synthetic
              preview only — links use example.invalid and carry no real tokens.
            </p>
            <iframe
              title={`HTML preview of ${preview.name}`}
              sandbox=""
              srcDoc={preview.htmlBody}
              className="h-80 w-full rounded-xl border border-white/10 bg-white"
            />
            <div>
              <h3 className="mb-2 text-sm font-semibold text-zinc-200">Plain-text alternative</h3>
              <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-xl border border-white/10 bg-black/30 p-4 text-sm leading-relaxed text-zinc-200">
                {preview.textBody}
              </pre>
            </div>
            <div className="flex justify-end">
              <button type="button" className={secondaryBtn} onClick={() => setPreview(null)}>
                Close preview
              </button>
            </div>
          </div>
        </ModalDialog>
      )}
    </div>
  );
}

function DeliveryLogsSection() {
  const [logs, setLogs] = useState<DeliveryLogsView | null>(null);
  const [failure, setFailure] = useState<number | null>(null);
  const [status, setStatus] = useState('');
  const [workflow, setWorkflow] = useState('');
  const [environment, setEnvironment] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const load = useCallback(async () => {
    const params = new URLSearchParams({ page: String(page), take: '25' });
    if (status) params.set('status', status);
    if (workflow) params.set('workflow', workflow);
    if (environment) params.set('environment', environment);
    if (search.trim()) params.set('search', search.trim());
    try {
      setLogs(await api<DeliveryLogsView>(`${BASE}/delivery-logs?${params.toString()}`));
      setFailure(null);
    } catch (error) {
      setFailure((error as { status?: number }).status ?? 500);
    }
  }, [environment, page, search, status, workflow]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const pageCount = logs ? Math.max(1, Math.ceil(logs.total / logs.take)) : 1;

  return (
    <div className="grid gap-5">
      <div>
        <h2 className={sectionTitleCls}>Delivery logs</h2>
        <p className={mutedCls}>
          Masked recipients only. ACCEPTED means the provider accepted the message — it is not
          confirmed inbox delivery. Logs never store bodies, tokens or full addresses.
        </p>
      </div>

      <form
        className="grid grid-cols-1 gap-4 rounded-2xl border border-white/10 bg-white/[0.03] p-4 sm:grid-cols-2 xl:grid-cols-5"
        onSubmit={(e) => {
          e.preventDefault();
          setPage(1);
          void load();
        }}
      >
        <label className={labelCls}>
          Status
          <select className={inputCls} value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All statuses</option>
            <option value="ACCEPTED">ACCEPTED</option>
            <option value="FAILED">FAILED</option>
            <option value="NOT_SENT">NOT_SENT</option>
          </select>
        </label>
        <label className={labelCls}>
          Workflow
          <input className={inputCls} value={workflow} onChange={(e) => setWorkflow(e.target.value)} placeholder="email-verification" />
        </label>
        <label className={labelCls}>
          Environment
          <select className={inputCls} value={environment} onChange={(e) => setEnvironment(e.target.value)}>
            <option value="">All environments</option>
            <option value="TEST">TEST</option>
            <option value="PRODUCTION">PRODUCTION</option>
          </select>
        </label>
        <label className={labelCls}>
          Search masked recipient
          <input className={inputCls} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="j***@example.com" />
        </label>
        <div className="flex items-end">
          <button type="submit" className={primaryBtn}>Apply filters</button>
        </div>
      </form>

      {failure !== null && <EmailProvidersFailure status={failure} />}
      {logs === null && failure === null && <EmailProvidersLoading />}
      {logs !== null && logs.rows.length === 0 && (
        <p role="status" className="rounded-xl border border-white/10 bg-white/[0.03] px-4 py-6 text-center text-sm text-zinc-400">
          No delivery log entries match these filters.
        </p>
      )}
      {logs !== null && logs.rows.length > 0 && (
        <div className="grid gap-3">
          <div className="overflow-x-auto rounded-2xl border border-white/10 bg-white/[0.02]">
            <table className="w-full min-w-[820px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-white/10 bg-white/[0.04] text-xs uppercase tracking-wider text-zinc-500">
                  <th className="px-4 py-3 font-semibold">Date / time</th>
                  <th className="px-4 py-3 font-semibold">Workflow</th>
                  <th className="px-4 py-3 font-semibold">Recipient</th>
                  <th className="px-4 py-3 font-semibold">Provider</th>
                  <th className="px-4 py-3 font-semibold">Status</th>
                  <th className="px-4 py-3 font-semibold">Retries</th>
                  <th className="px-4 py-3 font-semibold">Provider ref</th>
                  <th className="px-4 py-3 font-semibold">Failure</th>
                </tr>
              </thead>
              <tbody>
                {logs.rows.map((row) => (
                  <tr key={row.id} className="border-b border-white/5 last:border-0 hover:bg-white/[0.02]">
                    <td className="whitespace-nowrap px-4 py-3 text-zinc-300">{formatWhen(row.at)}</td>
                    <td className="px-4 py-3 text-zinc-200">{row.workflow}</td>
                    <td className="px-4 py-3 text-zinc-300">{row.recipientMasked}</td>
                    <td className="px-4 py-3 text-zinc-300">
                      {row.providerLabel}
                      <span className="block text-xs text-zinc-500">{row.environment} · {row.transport}</span>
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge text={row.status} tone={deliveryTone(row.status)} />
                    </td>
                    <td className="px-4 py-3 text-zinc-300">{row.retryCount}</td>
                    <td className="max-w-40 truncate px-4 py-3 text-zinc-400" title={row.providerMessageRef ?? ''}>
                      {row.providerMessageRef ?? '—'}
                    </td>
                    <td className="px-4 py-3 text-red-300">{row.failureReason ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-zinc-500">
              Page {logs.page} of {pageCount} · {logs.total} entries
            </p>
            <div className="flex gap-2">
              <button type="button" className={secondaryBtn} disabled={page <= 1} onClick={() => setPage((v) => Math.max(1, v - 1))}>
                Previous
              </button>
              <button
                type="button"
                className={secondaryBtn}
                disabled={page * logs.take >= logs.total}
                onClick={() => setPage((v) => v + 1)}
              >
                Next
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function RegistrationTab({
  settings,
  onChanged,
}: {
  settings: RegistrationSettingsView | null;
  onChanged: () => Promise<void>;
}) {
  const [confirming, setConfirming] = useState<boolean | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<FormMessage>(null);

  if (!settings) {
    return (
      <div className="grid gap-4">
        <h2 className={sectionTitleCls}>Registration Settings</h2>
        <p role="status" className="rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3 text-sm text-zinc-400">
          Registration settings could not be loaded. Email provider configuration is unaffected.
        </p>
      </div>
    );
  }

  const checks = settings.checks;
  const rows: Array<{ label: string; met: boolean; detail: string }> = [
    {
      label: 'Deployment gate (PUBLIC_REGISTRATION_ENABLED)',
      met: settings.deploymentGateEnabled,
      detail: 'Operator-controlled emergency disable. This console reports it; it cannot override it.',
    },
    {
      label: 'Legal documents approved',
      met: settings.legalDocumentsApproved,
      detail: 'Owner-approved Terms of Service and Privacy Policy must be in effect first.',
    },
    {
      label: 'Email provider configured and active',
      met: checks.emailProviderConfigured,
      detail: settings.activeProvider
        ? `${settings.activeProvider.displayName} (${settings.activeProvider.providerKey}, ${settings.activeProvider.environment})`
        : 'No active provider for this environment.',
    },
    {
      label: 'Sender / connection verified',
      met: checks.emailConnectionVerified,
      detail: `Connection status: ${settings.senderVerificationStatus}.`,
    },
    {
      label: 'Test email accepted by provider',
      met: checks.emailDeliveryVerified,
      detail: 'Provider acceptance only — not confirmed inbox delivery.',
    },
    {
      label: 'Runtime setting (this console)',
      met: settings.runtimeEnabled,
      detail:
        settings.updatedAt !== null
          ? `Last changed ${formatWhen(settings.updatedAt)} · version ${settings.version}`
          : 'Never changed — registration stays closed.',
    },
  ];

  async function apply() {
    if (confirming === null) return;
    setBusy(true);
    setMessage(null);
    try {
      await api(`${BASE}/registration-settings`, {
        method: 'PUT',
        body: JSON.stringify({ enabled: confirming, confirm: true, expectedVersion: settings!.version }),
      });
      const text = confirming
        ? 'Public registration is now open. New organizations can be created after email verification.'
        : 'Public registration runtime setting is now off. Sign-up is closed for new accounts.';
      setConfirming(null);
      setAgreed(false);
      setMessage({ kind: 'success', text });
      await onChanged();
    } catch (error) {
      setMessage({ kind: 'error', text: messageFrom(error, 'Registration setting was not changed.') });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className={sectionTitleCls}>Registration Settings</h2>
          <p className={mutedCls}>
            Open or close public sign-up at runtime. The deployment flag always wins: with
            PUBLIC_REGISTRATION_ENABLED off, registration stays closed no matter what is set here.
          </p>
        </div>
        <StatusBadge
          text={settings.effectiveEnabled ? 'Effective: Open' : 'Effective: Closed'}
          tone={
            settings.effectiveEnabled
              ? 'bg-emerald-400/10 text-emerald-300 ring-emerald-400/30'
              : 'bg-zinc-400/10 text-zinc-300 ring-zinc-400/25'
          }
        />
      </div>

      <ActionMessage message={message} />

      <div className="grid gap-4 lg:grid-cols-2">
        <div className={`${cardCls} grid content-start gap-3`}>
          <h3 className="text-sm font-semibold text-zinc-100">Gate 1 — Deployment (emergency disable)</h3>
          <p className="text-sm leading-relaxed text-zinc-400">
            <code className="text-zinc-200">PUBLIC_REGISTRATION_ENABLED</code> in the deployment
            environment. Checked first on every sign-up request.
          </p>
          <StatusBadge
            text={settings.deploymentGateEnabled ? 'Deployment gate: ON' : 'Deployment gate: OFF'}
            tone={
              settings.deploymentGateEnabled
                ? 'bg-emerald-400/10 text-emerald-300 ring-emerald-400/30'
                : 'bg-red-400/10 text-red-300 ring-red-400/30'
            }
          />
        </div>
        <div className={`${cardCls} grid content-start gap-3`}>
          <h3 className="text-sm font-semibold text-zinc-100">Gate 2 — Runtime setting (this console)</h3>
          <p className="text-sm leading-relaxed text-zinc-400">
            Audited Super Admin control. Absence of a saved change means closed. Changes take
            effect immediately and are recorded in the audit history.
          </p>
          <StatusBadge
            text={settings.runtimeEnabled ? 'Runtime setting: ON' : 'Runtime setting: OFF'}
            tone={
              settings.runtimeEnabled
                ? 'bg-amber-400/10 text-amber-200 ring-amber-400/30'
                : 'bg-zinc-400/10 text-zinc-300 ring-zinc-400/25'
            }
          />
        </div>
      </div>

      <div className={cardCls}>
        <h3 className={`${sectionTitleCls} mb-3`}>Prerequisites</h3>
        <ul className="grid gap-2.5">
          {rows.map((row) => (
            <li key={row.label} className="flex items-start gap-2.5 text-sm">
              <span aria-hidden="true" className={row.met ? 'text-emerald-300' : 'text-zinc-500'}>
                {row.met ? '✓' : '—'}
              </span>
              <span className="min-w-0">
                <span className="font-medium text-zinc-100">{row.label}</span>
                <span className="block text-zinc-500">{row.detail}</span>
              </span>
              <span className="ml-auto shrink-0 font-semibold text-zinc-400">{row.met ? 'Met' : 'Not met'}</span>
            </li>
          ))}
        </ul>
      </div>

      {settings.blockers.length > 0 && (
        <div className="grid gap-2 rounded-2xl border border-amber-400/25 bg-amber-400/[0.06] p-4">
          <h3 className="text-sm font-semibold text-amber-100">What is still required before registration can open</h3>
          <ul className="grid gap-1.5 text-sm text-amber-100/80">
            {settings.blockers.map((code) => (
              <li key={code} className="break-words">• {registrationBlockerText(code)}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {!settings.runtimeEnabled ? (
          <button
            type="button"
            className={primaryBtn}
            onClick={() => {
              setAgreed(false);
              setMessage(null);
              setConfirming(true);
            }}
          >
            Enable public registration…
          </button>
        ) : (
          <button
            type="button"
            className={dangerBtn}
            onClick={() => {
              setAgreed(false);
              setMessage(null);
              setConfirming(false);
            }}
          >
            Disable public registration…
          </button>
        )}
      </div>
      <p className="text-xs leading-relaxed text-zinc-500">
        Enabling requires explicit owner-side confirmation here and is refused by the server unless
        every prerequisite above is met. Configuring SMTP alone never opens registration. Existing
        accounts, invitations and sign-in are unaffected by this setting.
      </p>

      {confirming !== null && (
        <ModalDialog
          title={confirming ? 'Enable public registration?' : 'Disable public registration?'}
          onCancel={() => setConfirming(null)}
          busy={busy}
        >
          <div className="grid gap-4">
            {confirming ? (
              <ul className="grid gap-1.5 text-sm leading-relaxed text-zinc-300">
                <li>• Anyone can create an account at /sign-up and an organization is provisioned after email verification.</li>
                <li>• Verification emails will be sent through the active provider ({settings.activeProvider?.displayName ?? 'none configured'}).</li>
                <li>• You can disable this again at any time; the deployment flag remains the emergency stop.</li>
              </ul>
            ) : (
              <ul className="grid gap-1.5 text-sm leading-relaxed text-zinc-300">
                <li>• The sign-up page will show the registration-unavailable state and registration API calls will be rejected.</li>
                <li>• Existing accounts can still sign in, reset passwords and accept invitations.</li>
              </ul>
            )}
            <label className="flex items-start gap-2.5 text-sm text-zinc-200">
              <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
              <span>
                I understand this {confirming ? 'opens' : 'closes'} public registration immediately
                and that the change is recorded in the audit history.
              </span>
            </label>
            <div className="flex flex-wrap justify-end gap-2 border-t border-white/10 pt-4">
              <button type="button" className={secondaryBtn} onClick={() => setConfirming(null)} disabled={busy}>
                Cancel
              </button>
              <button
                type="button"
                className={confirming ? primaryBtn : dangerBtn}
                disabled={!agreed || busy}
                onClick={() => void apply()}
              >
                {busy ? 'Applying…' : confirming ? 'Enable registration' : 'Disable registration'}
              </button>
            </div>
          </div>
        </ModalDialog>
      )}
    </div>
  );
}
