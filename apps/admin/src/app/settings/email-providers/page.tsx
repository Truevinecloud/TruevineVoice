'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';

import { api } from '../../../lib/api';
import { SettingsHeader, SettingsNav } from '../settings-ui';
import {
  EmailProvidersFailure,
  EmailProvidersLoading,
  activationBlockedText,
  describeFailure,
  formatWhen,
  statusLabel,
  type DeliveryLogsView,
  type EmailEnvironment,
  type EmailProviderView,
  type EmailProvidersView,
  type HistoryEvent,
  type ReadinessView,
  type TemplatesView,
} from './email-providers-ui';

/**
 * Super Admin -> Settings -> Email Providers.
 *
 * Reads a redacted view only: credential values are never returned by the
 * API, so a saved secret can only ever be shown as "Saved" with a blank
 * replacement input. Connection testing and test email are separate
 * operations: a verified connection does not claim delivery, and a test
 * email ACCEPTED means the provider accepted the message, not that it
 * reached an inbox.
 */

type FormMessage = { kind: 'success' | 'error'; text: string } | null;

const BASE = '/platform/email-providers';

function messageFrom(error: unknown, fallback: string): string {
  const apiError = error as { detail?: string; status?: number };
  if (apiError.detail) return apiError.detail;
  if (typeof apiError.status === 'number') return describeFailure(apiError.status);
  return fallback;
}

export default function EmailProvidersPage() {
  const [access, setAccess] = useState<number | null | 'checking'>('checking');
  const [view, setView] = useState<EmailProvidersView | null>(null);
  const [readiness, setReadiness] = useState<ReadinessView | null>(null);

  const load = useCallback(async () => {
    const result = await api<EmailProvidersView>(BASE);
    setView(result);
    setAccess(null);
    try {
      setReadiness(await api<ReadinessView>(`${BASE}/readiness`));
    } catch {
      setReadiness(null);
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

  return (
    <main className="operations-shell">
      <SettingsHeader title="Email Providers" />
      <SettingsNav current="email-providers" />
      {access === 'checking' && <EmailProvidersLoading />}
      {typeof access === 'number' && <EmailProvidersFailure status={access} />}
      {access === null && view === null && <EmailProvidersLoading />}
      {access === null && view !== null && (
        <>
          <ReadinessPanel readiness={readiness} />
          <section className="card" aria-labelledby="email-providers-heading">
            <div className="section-heading">
              <h2 id="email-providers-heading">Email providers</h2>
              <span>Super Admin only</span>
            </div>
            <p>
              Credentials are encrypted at rest and never shown again after they are saved. One
              provider per environment (TEST or PRODUCTION) can be active at a time. Saving
              credentials never activates a provider and never enables public registration.
            </p>
            {view.providers.length === 0 && (
              <p className="notice" role="status">
                No email provider is configured yet. Add one below, save its credentials, test the
                connection, then activate it.
              </p>
            )}
            {view.providers.map((provider) => (
              <ProviderCard key={provider.id} provider={provider} onChanged={load} />
            ))}
          </section>
          <CreateProviderForm view={view} onChanged={load} />
          {view.comingSoonProviders.length > 0 && (
            <section className="card" aria-labelledby="email-coming-soon-heading">
              <div className="section-heading">
                <h2 id="email-coming-soon-heading">Coming soon</h2>
              </div>
              <ul>
                {view.comingSoonProviders.map((item) => (
                  <li key={item.key}>
                    <strong>{item.displayName}</strong> — {item.detail}
                  </li>
                ))}
              </ul>
            </section>
          )}
          <TemplatesSection />
          <DeliveryLogsSection />
        </>
      )}
    </main>
  );
}

function ReadinessPanel({ readiness }: { readiness: ReadinessView | null }) {
  if (!readiness) {
    return (
      <section className="card" aria-labelledby="email-readiness-heading">
        <div className="section-heading">
          <h2 id="email-readiness-heading">Registration readiness</h2>
        </div>
        <p className="notice" role="status">
          Readiness could not be loaded. Provider configuration below is unaffected.
        </p>
      </section>
    );
  }

  const sourceText =
    readiness.activeSource === 'DATABASE'
      ? 'An active database-managed provider is in use. It takes precedence over legacy environment email configuration.'
      : readiness.activeSource === 'ENVIRONMENT'
        ? 'No active database provider is set, so the legacy environment email configuration is in use.'
        : 'No email provider is configured. Registration and password-reset mail cannot be delivered.';

  const rows: Array<[string, boolean]> = [
    ['Email provider configured', readiness.checks.emailProviderConfigured],
    ['Email connection verified', readiness.checks.emailConnectionVerified],
    ['Email sender ready', readiness.checks.emailSenderReady],
    ['Email delivery verified (test email accepted)', readiness.checks.emailDeliveryVerified],
    ['Legal documents approved', readiness.checks.legalDocumentsApproved],
    ['Public registration enabled', readiness.checks.publicRegistrationEnabled],
  ];

  return (
    <section className="card" aria-labelledby="email-readiness-heading">
      <div className="section-heading">
        <h2 id="email-readiness-heading">Registration readiness</h2>
        <span>{readiness.environment} environment</span>
      </div>
      <p>{sourceText}</p>
      {readiness.activeProvider && (
        <p>
          Active provider: <strong>{readiness.activeProvider.displayName}</strong> (
          {readiness.activeProvider.providerKey})
        </p>
      )}
      <ul>
        {rows.map(([label, ok]) => (
          <li key={label}>
            {ok ? '✓' : '—'} {label}: {ok ? 'Yes' : 'No'}
          </li>
        ))}
      </ul>
      <p>
        Email ready: <strong>{readiness.emailReady ? 'Yes' : 'No'}</strong> · Prerequisites met:{' '}
        <strong>{readiness.prerequisitesMet ? 'Yes' : 'No'}</strong> · Registration ready:{' '}
        <strong>{readiness.registrationReady ? 'Yes' : 'No'}</strong>
      </p>
      <p>
        Public registration is switched by the deployment configuration (
        <code>PUBLIC_REGISTRATION_ENABLED</code>) and approved legal documents
        (<code>LEGAL_DOCUMENTS_APPROVED</code>). Configuring email here never switches registration
        on by itself.
      </p>
    </section>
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

function ActionMessage({ message }: { message: FormMessage }) {
  if (!message) return null;
  return (
    <p className={`notice ${message.kind === 'error' ? 'form-error' : ''}`} role={message.kind === 'error' ? 'alert' : 'status'}>
      {message.text}
    </p>
  );
}

function ProviderCard({ provider, onChanged }: { provider: EmailProviderView; onChanged: () => Promise<void> }) {
  const [message, setMessage] = useState<FormMessage>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<ConfigurationDraft>(() => draftFromProvider(provider));
  const [credentialValue, setCredentialValue] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const [testRecipient, setTestRecipient] = useState('');
  const [testConfirm, setTestConfirm] = useState(false);
  const [history, setHistory] = useState<HistoryEvent[] | null>(null);

  const isSmtp = provider.transport === 'SMTP';
  const blockedText = activationBlockedText(provider.activationBlockedReason);
  const credentialField = provider.credentialFields[0];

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

  function saveConfiguration() {
    void run('save', async () => {
      await api(`${BASE}/${provider.id}`, {
        method: 'PUT',
        body: JSON.stringify({ ...configurationBody(draft, isSmtp), expectedVersion: provider.version }),
      });
      setEditing(false);
      return 'Configuration saved. Connection verification was kept unless connection fields changed.';
    });
  }

  function saveCredentials() {
    if (!credentialField) return;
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
  }

  function clearCredentials() {
    void run('clear', async () => {
      await api(`${BASE}/${provider.id}/credentials`, {
        method: 'PUT',
        body: JSON.stringify({ clearCredentials: true, expectedVersion: provider.version }),
      });
      setConfirmClear(false);
      return 'Saved credentials were cleared.';
    });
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
    <article className="card" aria-labelledby={`provider-${provider.id}`}>
      <div className="section-heading">
        <h3 id={`provider-${provider.id}`}>{provider.displayName}</h3>
        <span>{statusLabel(provider.status)}</span>
      </div>
      <p>
        {provider.providerKey} · {provider.environment} · {provider.transport}
        {provider.isActive ? ' · Active' : ''} · {provider.enabled ? 'Enabled' : 'Disabled'}
      </p>
      <p>
        Sender: {provider.senderName} &lt;{provider.senderEmail}&gt;
        {provider.replyToEmail ? ` · Reply-To ${provider.replyToEmail}` : ''}
      </p>
      {isSmtp ? (
        <p>
          SMTP {provider.smtpHost}:{provider.smtpPort} ({provider.smtpSecurity})
          {provider.smtpUsernameConfigured ? ' · Username saved' : ' · No username saved'}
        </p>
      ) : (
        <p>Endpoint: {provider.endpoint ?? '—'}</p>
      )}
      <p>
        {provider.credentialFields.map((field) => (
          <span key={field.name}>
            {field.label}: {field.present ? 'Saved' : 'Not saved'}{' '}
          </span>
        ))}
      </p>
      <p>{provider.guidance}</p>
      <p>
        Connection: {provider.connectionStatus}
        {provider.lastConnectionTestAt ? ` · Last tested ${formatWhen(provider.lastConnectionTestAt)}` : ''}
        {provider.lastConnectionError ? ` · Last error ${provider.lastConnectionError}` : ''}
      </p>
      <p>
        Test email: {provider.lastTestEmailStatus ?? 'Not sent'}
        {provider.lastTestEmailAt ? ` · ${formatWhen(provider.lastTestEmailAt)}` : ''}
      </p>
      {blockedText && !provider.isActive && <p className="notice">{blockedText}</p>}
      <ActionMessage message={message} />

      <div className="settings-actions">
        <button type="button" disabled={busy !== null} onClick={() => setEditing((value) => !value)}>
          {editing ? 'Cancel edit' : 'Edit configuration'}
        </button>
        <button
          type="button"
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
          disabled={busy !== null}
          onClick={() => {
            if (history === null) void loadHistory();
            else setHistory(null);
          }}
        >
          {history === null ? 'Show history' : 'Hide history'}
        </button>
      </div>

      {editing && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            saveConfiguration();
          }}
        >
          <ConfigurationFields draft={draft} onChange={setDraft} isSmtp={isSmtp} />
          <button type="submit" disabled={busy !== null}>
            Save configuration
          </button>
        </form>
      )}

      {credentialField && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            saveCredentials();
          }}
        >
          <h4>Credentials</h4>
          <p>{credentialField.hint} Stored encrypted; never shown again.</p>
          <label>
            {credentialField.label}
            <input
              type="password"
              autoComplete="off"
              value={credentialValue}
              onChange={(event) => setCredentialValue(event.target.value)}
              placeholder={credentialField.present ? 'Saved — enter a replacement to rotate' : ''}
              required
            />
          </label>
          <button type="submit" disabled={busy !== null || credentialValue.trim().length === 0}>
            Save credentials
          </button>
          {credentialField.present && !confirmClear && (
            <button type="button" disabled={busy !== null} onClick={() => setConfirmClear(true)}>
              Clear saved credentials
            </button>
          )}
          {credentialField.present && confirmClear && (
            <>
              <span>Clear the saved credential? This cannot be undone.</span>
              <button type="button" disabled={busy !== null} onClick={() => void clearCredentials()}>
                Confirm clear
              </button>
              <button type="button" onClick={() => setConfirmClear(false)}>
                Keep credentials
              </button>
            </>
          )}
        </form>
      )}

      <form
        onSubmit={(event) => {
          event.preventDefault();
          void run('test-email', async () => {
            const result = await api<{ ok: boolean; code: string; status: string }>(`${BASE}/${provider.id}/test-email`, {
              method: 'POST',
              body: JSON.stringify({ recipient: testRecipient.trim(), confirm: true }),
            });
            return result.ok
              ? 'Test email accepted by the provider. Provider acceptance is not confirmed inbox delivery — check the recipient inbox.'
              : `Test email was not accepted (${result.code}).`;
          });
        }}
      >
        <h4>Send test email</h4>
        <label>
          Test recipient email
          <input
            type="email"
            value={testRecipient}
            onChange={(event) => setTestRecipient(event.target.value)}
            required
          />
        </label>
        <label>
          <input type="checkbox" checked={testConfirm} onChange={(event) => setTestConfirm(event.target.checked)} /> I
          confirm this recipient and understand a real email will be sent through this provider.
        </label>
        <button type="submit" disabled={busy !== null || !testConfirm || testRecipient.trim().length === 0}>
          Send test email
        </button>
      </form>

      {history !== null && (
        <section aria-label={`Configuration history for ${provider.displayName}`}>
          <h4>Configuration history</h4>
          {history.length === 0 ? (
            <p>No audited changes yet.</p>
          ) : (
            <ul>
              {history.map((event, index) => (
                <li key={`${event.at}:${index}`}>
                  {formatWhen(event.at)} — {event.action} ({event.outcome})
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </article>
  );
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
    <>
      <label>
        Display name
        <input value={draft.displayName} onChange={(event) => set({ displayName: event.target.value })} required />
      </label>
      {isSmtp ? (
        <>
          <label>
            SMTP host
            <input value={draft.smtpHost} onChange={(event) => set({ smtpHost: event.target.value })} required />
          </label>
          <label>
            SMTP port
            <input
              type="number"
              min={1}
              max={65535}
              value={draft.smtpPort}
              onChange={(event) => set({ smtpPort: event.target.value })}
              required
            />
          </label>
          <label>
            SMTP security
            <select value={draft.smtpSecurity} onChange={(event) => set({ smtpSecurity: event.target.value })}>
              <option value="TLS">TLS</option>
              <option value="STARTTLS">STARTTLS</option>
              <option value="NONE">None</option>
            </select>
          </label>
          <label>
            SMTP username (optional, never a secret)
            <input value={draft.smtpUsername} onChange={(event) => set({ smtpUsername: event.target.value })} />
          </label>
        </>
      ) : (
        <label>
          HTTPS endpoint
          <input value={draft.endpoint} onChange={(event) => set({ endpoint: event.target.value })} required />
        </label>
      )}
      <label>
        Sender name
        <input value={draft.senderName} onChange={(event) => set({ senderName: event.target.value })} required />
      </label>
      <label>
        Sender email
        <input type="email" value={draft.senderEmail} onChange={(event) => set({ senderEmail: event.target.value })} required />
      </label>
      <label>
        Reply-to email (optional)
        <input type="email" value={draft.replyToEmail} onChange={(event) => set({ replyToEmail: event.target.value })} />
      </label>
      <label>
        Timeout (milliseconds)
        <input
          type="number"
          min={1000}
          max={120000}
          step={1000}
          value={draft.timeoutMs}
          onChange={(event) => set({ timeoutMs: event.target.value })}
          required
        />
      </label>
    </>
  );
}

function CreateProviderForm({ view, onChanged }: { view: EmailProvidersView; onChanged: () => Promise<void> }) {
  const presetOptions = useMemo(
    () => [
      ...view.smtpPresets.map((preset) => ({ key: preset.key, label: preset.displayName, isSmtp: true })),
      ...view.httpPresets.map((preset) => ({ key: preset.key, label: preset.displayName, isSmtp: false })),
    ],
    [view],
  );
  const [environment, setEnvironment] = useState<EmailEnvironment>('PRODUCTION');
  const [providerKey, setProviderKey] = useState(presetOptions[0]?.key ?? 'CUSTOM_SMTP');
  const [draft, setDraft] = useState<ConfigurationDraft>({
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
  });
  const [credentialValue, setCredentialValue] = useState('');
  const [includeCredentials, setIncludeCredentials] = useState(true);
  const [message, setMessage] = useState<FormMessage>(null);
  const [busy, setBusy] = useState(false);

  const selected = presetOptions.find((option) => option.key === providerKey);
  const isSmtp = selected?.isSmtp ?? true;
  const credentialLabel = providerKey === 'RESEND_HTTP' ? 'Resend API key' : isSmtp ? 'SMTP password / app password / API key' : 'Authorization header value';
  const credentialName = providerKey === 'RESEND_HTTP' ? 'apiKey' : isSmtp ? 'password' : 'authorizationHeader';

  function applyPreset(key: string) {
    setProviderKey(key);
    const smtp = view.smtpPresets.find((preset) => preset.key === key);
    const http = view.httpPresets.find((preset) => preset.key === key);
    setDraft((current) => ({
      ...current,
      displayName: smtp?.displayName ?? http?.displayName ?? current.displayName,
      smtpHost: smtp?.host ?? current.smtpHost,
      smtpPort: smtp ? String(smtp.port) : current.smtpPort,
      smtpSecurity: smtp?.security ?? current.smtpSecurity,
      endpoint: http?.endpoint ?? current.endpoint,
    }));
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      const body: Record<string, unknown> = {
        environment,
        providerKey,
        ...configurationBody(draft, isSmtp),
      };
      if (includeCredentials && credentialValue.trim().length > 0) {
        body['credentials'] = { [credentialName]: credentialValue };
      }
      await api(BASE, { method: 'POST', body: JSON.stringify(body) });
      setCredentialValue('');
      setMessage({ kind: 'success', text: 'Provider saved. Test the connection, then activate it when ready.' });
      await onChanged();
    } catch (error) {
      setMessage({ kind: 'error', text: messageFrom(error, 'The provider was not saved.') });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card" aria-labelledby="add-email-provider-heading">
      <div className="section-heading">
        <h2 id="add-email-provider-heading">Add email provider</h2>
      </div>
      <form onSubmit={(event) => void submit(event)}>
        <label>
          Environment
          <select value={environment} onChange={(event) => setEnvironment(event.target.value as EmailEnvironment)}>
            <option value="TEST">TEST</option>
            <option value="PRODUCTION">PRODUCTION</option>
          </select>
        </label>
        <label>
          Provider
          <select value={providerKey} onChange={(event) => applyPreset(event.target.value)}>
            {presetOptions.map((option) => (
              <option key={option.key} value={option.key}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <ConfigurationFields draft={draft} onChange={setDraft} isSmtp={isSmtp} />
        <label>
          <input type="checkbox" checked={includeCredentials} onChange={(event) => setIncludeCredentials(event.target.checked)} /> Save
          credentials now (encrypted at rest, never shown again)
        </label>
        {includeCredentials && (
          <label>
            {credentialLabel}
            <input type="password" autoComplete="off" value={credentialValue} onChange={(event) => setCredentialValue(event.target.value)} />
          </label>
        )}
        <ActionMessage message={message} />
        <button type="submit" disabled={busy}>
          Add provider
        </button>
      </form>
    </section>
  );
}

function TemplatesSection() {
  const [view, setView] = useState<TemplatesView | null>(null);
  const [failure, setFailure] = useState<number | null>(null);
  const [previewKey, setPreviewKey] = useState<string | null>(null);
  const [message, setMessage] = useState<FormMessage>(null);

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

  return (
    <section className="card" aria-labelledby="email-templates-heading">
      <div className="section-heading">
        <h2 id="email-templates-heading">Email templates</h2>
        <span>Synthetic previews only</span>
      </div>
      <p>
        Previews use example.invalid links and contain no real tokens. Mandatory security templates
        (verification, password reset, invitations) cannot be disabled.
      </p>
      {failure !== null && <EmailProvidersFailure status={failure} />}
      {view === null && failure === null && <EmailProvidersLoading />}
      <ActionMessage message={message} />
      {view?.templates.map((template) => (
        <article key={template.key} className="card">
          <div className="section-heading">
            <h3>{template.name}</h3>
            <span>{template.enabled ? 'Enabled' : 'Disabled'}</span>
          </div>
          <p>{template.description}</p>
          <p>
            Subject: <strong>{template.subject}</strong>
          </p>
          <p>Version {template.version}</p>
          <p>Variables: {template.variables.join(', ') || '—'}</p>
          <button type="button" onClick={() => setPreviewKey(previewKey === template.key ? null : template.key)}>
            {previewKey === template.key ? 'Hide preview' : 'Preview'}
          </button>
          {template.mandatory ? (
            <span> Mandatory — cannot be disabled.</span>
          ) : (
            <button
              type="button"
              onClick={() =>
                void (async () => {
                  try {
                    await api(`${BASE}/templates/${template.key}/enabled`, {
                      method: 'PUT',
                      body: JSON.stringify({ enabled: !template.enabled }),
                    });
                    setMessage({ kind: 'success', text: `${template.name} ${template.enabled ? 'disabled' : 'enabled'}.` });
                    await load();
                  } catch (error) {
                    setMessage({ kind: 'error', text: messageFrom(error, 'Template setting was not changed.') });
                  }
                })()
              }
            >
              {template.enabled ? 'Disable template' : 'Enable template'}
            </button>
          )}
          {previewKey === template.key && (
            <div>
              <h4>HTML preview</h4>
              <iframe title={`HTML preview of ${template.name}`} sandbox="" srcDoc={template.htmlBody} style={{ width: '100%', minHeight: 260 }} />
              <h4>Plain-text preview</h4>
              <pre>{template.textBody}</pre>
            </div>
          )}
        </article>
      ))}
      {view && view.comingSoon.length > 0 && (
        <>
          <h3>Coming soon</h3>
          <ul>
            {view.comingSoon.map((item) => (
              <li key={item.key}>
                <strong>{item.displayName}</strong> — {item.detail}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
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

  return (
    <section className="card" aria-labelledby="email-delivery-logs-heading">
      <div className="section-heading">
        <h2 id="email-delivery-logs-heading">Delivery logs</h2>
        <span>Masked recipients only</span>
      </div>
      <p>
        ACCEPTED means the provider accepted the message; it is not confirmed inbox delivery. Logs
        never store message bodies, tokens, or full recipient addresses.
      </p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          setPage(1);
          void load();
        }}
      >
        <label>
          Status
          <select value={status} onChange={(event) => setStatus(event.target.value)}>
            <option value="">All</option>
            <option value="ACCEPTED">ACCEPTED</option>
            <option value="FAILED">FAILED</option>
            <option value="NOT_SENT">NOT_SENT</option>
          </select>
        </label>
        <label>
          Workflow
          <input value={workflow} onChange={(event) => setWorkflow(event.target.value)} placeholder="email-verification" />
        </label>
        <label>
          Environment
          <select value={environment} onChange={(event) => setEnvironment(event.target.value)}>
            <option value="">All</option>
            <option value="TEST">TEST</option>
            <option value="PRODUCTION">PRODUCTION</option>
          </select>
        </label>
        <label>
          Search masked recipient
          <input value={search} onChange={(event) => setSearch(event.target.value)} />
        </label>
        <button type="submit">Apply filters</button>
      </form>
      {failure !== null && <EmailProvidersFailure status={failure} />}
      {logs === null && failure === null && <EmailProvidersLoading />}
      {logs !== null && logs.rows.length === 0 && <p role="status">No delivery log entries match.</p>}
      {logs !== null && logs.rows.length > 0 && (
        <>
          <table>
            <thead>
              <tr>
                <th>Date / time</th>
                <th>Workflow</th>
                <th>Recipient</th>
                <th>Provider</th>
                <th>Status</th>
                <th>Retries</th>
                <th>Provider reference</th>
                <th>Failure</th>
              </tr>
            </thead>
            <tbody>
              {logs.rows.map((row) => (
                <tr key={row.id}>
                  <td>{formatWhen(row.at)}</td>
                  <td>{row.workflow}</td>
                  <td>{row.recipientMasked}</td>
                  <td>
                    {row.providerLabel} ({row.environment})
                  </td>
                  <td>{row.status}</td>
                  <td>{row.retryCount}</td>
                  <td>{row.providerMessageRef ?? '—'}</td>
                  <td>{row.failureReason ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p>
            Page {logs.page} of {Math.max(1, Math.ceil(logs.total / logs.take))} ({logs.total} entries)
          </p>
          <button type="button" disabled={page <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))}>
            Previous
          </button>
          <button
            type="button"
            disabled={page * logs.take >= logs.total}
            onClick={() => setPage((value) => value + 1)}
          >
            Next
          </button>
        </>
      )}
    </section>
  );
}
