'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';

import { api } from '../../../lib/api';
import { SettingsHeader, SettingsNav } from '../settings-ui';
import './voice-providers.css';

type Environment = 'SANDBOX' | 'PRODUCTION';
type Configuration = {
  environment: Environment;
  username: string;
  voiceNumber: string;
  enabled: boolean;
  keyPresent: boolean;
  checkedAt: string | null;
  checkResult: 'verified' | 'rejected' | 'unavailable' | null;
};
type Tone = 'neutral' | 'success' | 'warning' | 'danger';
type Status = { label: string; tone: Tone };
type FieldName = 'username' | 'voiceNumber' | 'apiKey';
type PendingAction = 'save' | 'test';

const connectionLabels: Record<NonNullable<Configuration['checkResult']> | 'untested', string> = {
  verified: 'Successfully verified',
  rejected: 'Failed connection',
  unavailable: 'Verification unavailable',
  untested: 'Untested',
};

function configurationStatus(configuration?: Configuration): Status {
  if (configuration?.enabled) return { label: 'Enabled', tone: 'success' };
  if (configuration?.keyPresent) return { label: 'Configured, disabled', tone: 'warning' };
  return { label: 'Not configured', tone: 'neutral' };
}

function connectionStatus(result: Configuration['checkResult']): Status {
  const key = result ?? 'untested';
  const tone: Tone = key === 'verified'
    ? 'success'
    : key === 'rejected'
      ? 'danger'
      : key === 'unavailable'
        ? 'warning'
        : 'neutral';
  return { label: connectionLabels[key], tone };
}

function StatusBadge({ status }: { status: Status }) {
  return (
    <span className={`voice-provider-badge voice-provider-badge--${status.tone}`}>
      {status.label}
    </span>
  );
}

export default function VoiceProvidersPage() {
  const [environment, setEnvironment] = useState<Environment>('SANDBOX');
  const [configurations, setConfigurations] = useState<Configuration[]>([]);
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [message, setMessage] = useState('');
  const [messageTone, setMessageTone] = useState<Tone>('neutral');
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<FieldName, string>>>({});
  const secret = useRef<HTMLInputElement>(null);
  const configuration = configurations.find((item) => item.environment === environment);
  const busy = pending !== null;

  useEffect(() => {
    let disposed = false;
    void api<Configuration[]>('/platform/voice-providers').then(
      (data) => { if (!disposed) setConfigurations(data); },
      () => {
        if (!disposed) {
          setMessage('Voice settings could not be loaded. Platform Owner access is required.');
          setMessageTone('danger');
        }
      },
    );
    return () => { disposed = true; };
  }, []);

  function clearFieldError(field: FieldName) {
    setFieldErrors((current) => current[field] ? { ...current, [field]: undefined } : current);
  }

  function markInvalid(field: FieldName, error: string) {
    setFieldErrors((current) => ({ ...current, [field]: error }));
  }

  async function update(suffix: string, body: object | undefined, successMessage: string, action: PendingAction) {
    setPending(action);
    setMessage('');
    setMessageTone('neutral');
    try {
      const result = await api<Configuration>(`/platform/voice-providers/${environment}${suffix}`, {
        method: 'PUT',
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      setConfigurations((current) => current.map((item) => item.environment === result.environment ? result : item));
      setMessage(successMessage);
      setMessageTone('success');
    } catch {
      setMessage('The request failed. Check your access and configuration, then try again.');
      setMessageTone('danger');
    } finally {
      setPending(null);
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFieldErrors({});
    const data = new FormData(event.currentTarget);
    const apiKey = secret.current?.value;
    if (secret.current) secret.current.value = '';
    void update('', {
      username: data.get('username'),
      voiceNumber: data.get('voiceNumber'),
      ...(apiKey ? { apiKey } : {}),
    }, apiKey
      ? 'API key saved. The field was cleared for safety; leave it blank to keep this key.'
      : 'Configuration saved.', 'save');
  }

  const currentStatus = configurationStatus(configuration);
  const checkStatus = connectionStatus(configuration?.checkResult ?? null);
  const savedConfig = Boolean(configuration?.keyPresent);

  return (
    <main className="operations-shell voice-providers-workspace">
      <div className="voice-providers-header">
        <nav className="voice-providers-breadcrumb" aria-label="Breadcrumb">
          <Link href="/settings">Settings</Link>
          <span aria-hidden="true">/</span>
          <span aria-current="page">Voice Providers</span>
        </nav>
        <SettingsHeader title="Voice Providers" />
        <p className="voice-providers-description">
          Configure and manage your platform voice integrations.
        </p>
      </div>

      <SettingsNav current="voice-providers" />

      <section
        className="card voice-provider-overview"
        aria-labelledby="voice-provider-heading"
        aria-busy={busy}
      >
        <div className="voice-provider-identity">
          <span className="voice-provider-icon" aria-hidden="true">AT</span>
          <div className="voice-provider-identity__text">
            <h2 id="voice-provider-heading">Africa’s Talking</h2>
            <p>
              Application credentials for Africa’s Talking. Sandbox and Production are stored
              separately and must never be mixed.
            </p>
          </div>
        </div>
        <div className="voice-provider-overview__meta">
          <StatusBadge status={currentStatus} />
          <div className="voice-provider-environment">
            <label htmlFor="voice-provider-environment-select">Environment</label>
            <select
              id="voice-provider-environment-select"
              value={environment}
              disabled={busy}
              onChange={(event) => {
                setEnvironment(event.target.value === 'PRODUCTION' ? 'PRODUCTION' : 'SANDBOX');
                setFieldErrors({});
                setMessage('');
                setMessageTone('neutral');
              }}
            >
              <option value="SANDBOX">Sandbox</option>
              <option value="PRODUCTION">Production</option>
            </select>
            <p className="voice-provider-environment__hint" id="voice-provider-environment-hint">
              Only the selected environment is changed by Save or Test Connection.
            </p>
          </div>
        </div>
      </section>

      {configuration ? (
        <>
          <div className="voice-providers-columns">
            <section className="card voice-provider-status-card" aria-labelledby="status-heading">
              <div className="voice-provider-section-heading">
                <h2 id="status-heading">Configuration status</h2>
                <StatusBadge status={currentStatus} />
              </div>
              <dl className="voice-provider-facts">
                <div>
                  <dt>Application username</dt>
                  <dd>{configuration.username || 'Not set'}</dd>
                </div>
                <div>
                  <dt>Voice number</dt>
                  <dd>{configuration.voiceNumber || 'Not set'}</dd>
                </div>
                <div>
                  <dt>API key</dt>
                  <dd>{configuration.keyPresent ? 'Saved' : 'Not saved'}</dd>
                </div>
                <div>
                  <dt>Connection</dt>
                  <dd><StatusBadge status={checkStatus} /></dd>
                </div>
                {configuration.checkedAt && (
                  <div>
                    <dt>Last verification</dt>
                    <dd>
                      <time dateTime={configuration.checkedAt}>
                        {new Date(configuration.checkedAt).toLocaleString()}
                      </time>
                    </dd>
                  </div>
                )}
              </dl>
            </section>

            <section className="card voice-provider-credentials-card" aria-labelledby="credentials-heading">
              <div className="voice-provider-section-heading">
                <h2 id="credentials-heading">Provider credentials</h2>
              </div>
              <p className="voice-provider-section-intro">
                Enter the application credentials issued by Africa’s Talking. Saved API keys are
                never displayed.
              </p>
              <form className="voice-provider-form" key={environment} onSubmit={save} aria-busy={busy}>
                <fieldset disabled={busy}>
                  <legend>Credentials</legend>
                  <div className="voice-provider-field">
                    <label className="voice-provider-field__label" htmlFor="vp-username">
                      <span>Application username</span>
                      <span className="voice-provider-field__indicator voice-provider-field__indicator--required">
                        Required
                      </span>
                    </label>
                    <input
                      id="vp-username"
                      name="username"
                      type="text"
                      autoComplete="off"
                      defaultValue={configuration.username || (environment === 'SANDBOX' ? 'sandbox' : '')}
                      required
                      maxLength={128}
                      pattern="[A-Za-z0-9_-]{1,128}"
                      aria-invalid={Boolean(fieldErrors.username) || undefined}
                      aria-describedby={
                        fieldErrors.username ? 'vp-username-hint vp-username-error' : 'vp-username-hint'
                      }
                      onChange={() => clearFieldError('username')}
                      onInvalid={() => markInvalid(
                        'username',
                        environment === 'SANDBOX'
                          ? 'Sandbox requires the application username “sandbox” (1–128 letters, numbers, _ or -).'
                          : 'Enter the application username (1–128 letters, numbers, _ or -).',
                      )}
                    />
                    <p className="voice-provider-field__hint" id="vp-username-hint">
                      {environment === 'SANDBOX'
                        ? 'Sandbox uses the application username “sandbox”.'
                        : 'Use the application username created in Africa’s Talking.'}
                    </p>
                    {fieldErrors.username && (
                      <p className="voice-provider-field__error" id="vp-username-error" role="alert">
                        {fieldErrors.username}
                      </p>
                    )}
                  </div>

                  <div className="voice-provider-field">
                    <label className="voice-provider-field__label" htmlFor="vp-voice-number">
                      <span>Provider-issued voice number</span>
                      <span className={`voice-provider-field__indicator ${
                        environment === 'PRODUCTION'
                          ? 'voice-provider-field__indicator--required'
                          : 'voice-provider-field__indicator--optional'
                      }`}>
                        {environment === 'PRODUCTION' ? 'Required' : 'Optional'}
                      </span>
                    </label>
                    <input
                      id="vp-voice-number"
                      name="voiceNumber"
                      type="tel"
                      autoComplete="off"
                      defaultValue={configuration.voiceNumber}
                      placeholder="+256700000000"
                      required={environment === 'PRODUCTION'}
                      maxLength={16}
                      pattern={String.raw`\+[1-9][0-9]{7,14}`}
                      aria-invalid={Boolean(fieldErrors.voiceNumber) || undefined}
                      aria-describedby={
                        fieldErrors.voiceNumber ? 'vp-voice-number-hint vp-voice-number-error' : 'vp-voice-number-hint'
                      }
                      onChange={() => clearFieldError('voiceNumber')}
                      onInvalid={() => markInvalid(
                        'voiceNumber',
                        environment === 'PRODUCTION'
                          ? 'Enter the provider-issued number in international format, for example +256700000000.'
                          : 'Use international format, for example +256700000000, or leave this field blank.',
                      )}
                    />
                    <p className="voice-provider-field__hint" id="vp-voice-number-hint">
                      {environment === 'PRODUCTION'
                        ? 'Production requires the number assigned to this application.'
                        : 'Optional for the Sandbox credential check.'}
                    </p>
                    {fieldErrors.voiceNumber && (
                      <p className="voice-provider-field__error" id="vp-voice-number-error" role="alert">
                        {fieldErrors.voiceNumber}
                      </p>
                    )}
                  </div>

                  <div className="voice-provider-field">
                    <label className="voice-provider-field__label" htmlFor="vp-api-key">
                      <span>{savedConfig ? 'Replace API key' : 'API key'}</span>
                      <span className={`voice-provider-field__indicator ${
                        savedConfig
                          ? 'voice-provider-field__indicator--optional'
                          : 'voice-provider-field__indicator--required'
                      }`}>
                        {savedConfig ? 'Optional' : 'Required'}
                      </span>
                    </label>
                    <input
                      id="vp-api-key"
                      ref={secret}
                      type="password"
                      autoComplete="off"
                      required={!savedConfig}
                      maxLength={512}
                      aria-invalid={Boolean(fieldErrors.apiKey) || undefined}
                      aria-describedby={fieldErrors.apiKey ? 'vp-api-key-hint vp-api-key-error' : 'vp-api-key-hint'}
                      onChange={() => clearFieldError('apiKey')}
                      onInvalid={() => markInvalid(
                        'apiKey',
                        'Enter the API key issued by Africa’s Talking (1–512 characters).',
                      )}
                    />
                    <p className="voice-provider-field__hint" id="vp-api-key-hint">
                      {savedConfig
                        ? 'Saved keys are not displayed. Leave this field blank to keep the current key.'
                        : 'Enter the API key issued by Africa’s Talking.'}
                    </p>
                    {fieldErrors.apiKey && (
                      <p className="voice-provider-field__error" id="vp-api-key-error" role="alert">
                        {fieldErrors.apiKey}
                      </p>
                    )}
                  </div>

                  <div className="voice-provider-actions">
                    <button className="primary-button" type="submit" disabled={busy}>
                      {pending === 'save' && <span className="voice-provider-spinner" aria-hidden="true" />}
                      {pending === 'save' ? 'Saving…' : 'Save Configuration'}
                    </button>
                  </div>
                </fieldset>
              </form>
            </section>
          </div>

          <section
            className="card voice-provider-wide voice-provider-connection"
            aria-labelledby="connection-heading"
            aria-busy={busy}
          >
            <div className="voice-provider-section-heading">
              <h2 id="connection-heading">Connection verification</h2>
              <StatusBadge status={checkStatus} />
            </div>
            <p className="voice-provider-section-intro">
              Test Connection checks application credentials only. Voice routing and outbound
              dispatch are unavailable in this release.
            </p>
            <div className="voice-provider-actions">
              <button
                className="quiet-button"
                type="button"
                disabled={busy || !savedConfig}
                aria-describedby={!savedConfig ? 'vp-test-help' : undefined}
                onClick={() => void update(
                  '/connection',
                  undefined,
                  'Connection check completed.',
                  'test',
                )}
              >
                {pending === 'test' && <span className="voice-provider-spinner" aria-hidden="true" />}
                {pending === 'test' ? 'Testing…' : 'Test Connection'}
              </button>
              <button
                className="quiet-button voice-provider-activation"
                type="button"
                disabled
                aria-describedby="vp-activation-help"
              >
                {configuration.enabled ? 'Deactivate Provider' : 'Activate Provider'}
              </button>
            </div>
            {!savedConfig && (
              <p className="voice-provider-action-note" id="vp-test-help">
                Save an API key before testing the connection.
              </p>
            )}
            <p className="voice-provider-action-note" id="vp-activation-help">
              Provider activation is withheld in this release; this action is unavailable.
            </p>
          </section>

          <section className="card voice-provider-wide" aria-labelledby="callbacks-heading">
            <div className="voice-provider-section-heading">
              <h2 id="callbacks-heading">Callback and event URLs</h2>
              <StatusBadge status={{ label: 'Unavailable', tone: 'neutral' }} />
            </div>
            <div className="voice-provider-info" role="note">
              <span className="voice-provider-info__icon" aria-hidden="true">i</span>
              <div>
                <strong>HTTPS callback handling is not available in this release.</strong>
                <p>
                  No callback or event URLs are generated, so there is nothing to copy. Voice routing
                  and outbound dispatch remain unavailable.
                </p>
              </div>
            </div>
          </section>

          <aside className="voice-provider-security" aria-labelledby="security-heading">
            <h2 id="security-heading">Security information</h2>
            <ul>
              <li>Credentials are encrypted at rest with AES-256-GCM.</li>
              <li>Saved API keys are not displayed or returned after saving.</li>
              <li>Test Connection verifies the application credentials only.</li>
              <li>Credential verification does not initiate outbound voice calls.</li>
            </ul>
          </aside>
        </>
      ) : (
        <section className="card voice-provider-loading" role="status" aria-live="polite">
          <span className="voice-provider-spinner" aria-hidden="true" />
          <p>Loading voice provider configuration…</p>
        </section>
      )}

      {message && (
        <p className={`voice-provider-feedback voice-provider-feedback--${messageTone}`} role="status" aria-live="polite">
          {message}
        </p>
      )}
    </main>
  );
}
