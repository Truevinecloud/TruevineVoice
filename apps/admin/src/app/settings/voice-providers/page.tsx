'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';

import { api, ApiError } from '../../../lib/api';
import { SettingsHeader, SettingsNav } from '../settings-ui';
import './voice-providers.css';

type Environment = 'SANDBOX' | 'PRODUCTION';
type ReadinessReason = { code: string; message: string };
type Readiness = {
  ready: boolean;
  configured: boolean;
  keyDecryptable: boolean;
  verified: boolean;
  verificationTimePresent: boolean;
  voiceNumberValid: boolean;
  enabled: boolean;
  productionAuthorized: boolean;
  emergencyStop: boolean;
  reasons: readonly ReadinessReason[];
};
type Configuration = {
  environment: Environment;
  username: string;
  voiceNumber: string;
  enabled: boolean;
  keyPresent: boolean;
  checkedAt: string | null;
  checkResult: 'verified' | 'rejected' | 'unavailable' | null;
  version: number;
  voiceReady: boolean;
  readiness: Readiness;
};
type MetadataSnapshot = {
  enabled?: boolean;
  verification?: string | null;
  version?: number;
};
type HistoryMetadata = {
  environment?: string;
  credentialsReplaced?: boolean;
  keyFingerprint?: string;
  authorizationIntent?: string;
  reason?: string;
  before?: MetadataSnapshot;
  after?: MetadataSnapshot;
};
type HistoryEvent = {
  occurredAt: string;
  actorUserId: string;
  action: string;
  outcome: string;
  metadata: HistoryMetadata;
};
type Tone = 'neutral' | 'success' | 'warning' | 'danger';
type Status = { label: string; tone: Tone };
type FieldName = 'username' | 'voiceNumber' | 'apiKey' | 'rotationKey';
type PendingAction = 'save' | 'test' | 'activate' | 'deactivate' | 'rotate' | 'reencrypt';
type Confirmation =
  | { kind: 'activate' | 'deactivate' }
  | { kind: 'reencrypt' }
  | null;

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

function readinessStatus(readiness: Readiness | null): Status {
  if (!readiness) return { label: 'Checking…', tone: 'neutral' };
  return readiness.ready
    ? { label: 'Ready', tone: 'success' }
    : { label: 'Not ready', tone: 'warning' };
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

/** A disabled environment can still be activated if every other fact is sound. */
function activationReady(readiness: Readiness | null): boolean {
  return readiness !== null && readiness.reasons.every((item) => item.code === 'DISABLED');
}

function StatusBadge({ status }: { status: Status }) {
  return (
    <span className={`voice-provider-badge voice-provider-badge--${status.tone}`}>
      {status.label}
    </span>
  );
}

function snapshotDetail(label: string, snapshot?: MetadataSnapshot): string | null {
  if (!snapshot) return null;
  const parts: string[] = [];
  if (typeof snapshot.enabled === 'boolean') {
    parts.push(`enabled: ${snapshot.enabled ? 'yes' : 'no'}`);
  }
  if (typeof snapshot.verification === 'string' || snapshot.verification === null) {
    parts.push(`verification: ${snapshot.verification ?? 'none'}`);
  }
  if (typeof snapshot.version === 'number') parts.push(`version: ${snapshot.version}`);
  return parts.length > 0 ? `${label} (${parts.join(', ')})` : null;
}

/** Explicit allowlist. No raw metadata value is rendered as arbitrary JSON. */
function historyDetail(metadata: HistoryMetadata): string[] {
  const parts: string[] = [];
  if (typeof metadata.environment === 'string') parts.push(metadata.environment);
  if (typeof metadata.credentialsReplaced === 'boolean') {
    parts.push(metadata.credentialsReplaced ? 'credential replaced' : 'credential unchanged');
  }
  if (typeof metadata.keyFingerprint === 'string') {
    parts.push(`key fingerprint ${metadata.keyFingerprint}`);
  }
  if (typeof metadata.authorizationIntent === 'string') {
    parts.push('Platform Owner authorization recorded');
  }
  if (typeof metadata.reason === 'string') {
    parts.push(metadata.reason.replace(/_/g, ' '));
  }
  const before = snapshotDetail('before', metadata.before);
  if (before) parts.push(before);
  const after = snapshotDetail('after', metadata.after);
  if (after) parts.push(after);
  return parts;
}

export default function VoiceProvidersPage() {
  const [environment, setEnvironment] = useState<Environment>('SANDBOX');
  const [configurations, setConfigurations] = useState<Configuration[]>([]);
  const [readiness, setReadiness] = useState<Readiness | null>(null);
  const [history, setHistory] = useState<HistoryEvent[] | null>(null);
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [confirmation, setConfirmation] = useState<Confirmation>(null);
  const [confirmationValue, setConfirmationValue] = useState('');
  const [message, setMessage] = useState('');
  const [messageTone, setMessageTone] = useState<Tone>('neutral');
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<FieldName, string>>>({});
  const secret = useRef<HTMLInputElement>(null);
  const rotationSecret = useRef<HTMLInputElement>(null);
  const configuration = configurations.find((item) => item.environment === environment);
  const busy = pending !== null;
  const currentStatus = configurationStatus(configuration);
  const checkStatus = connectionStatus(configuration?.checkResult ?? null);
  const readinessState = readiness ?? configuration?.readiness ?? null;
  const readinessBadge = readinessStatus(readinessState);
  const savedConfig = Boolean(configuration?.keyPresent);

  function loadEnvironmentState(next: Environment) {
    return Promise.all([
      api<Readiness>(`/platform/voice-providers/${next}/readiness`),
      api<HistoryEvent[]>(`/platform/voice-providers/${next}/history`),
    ]);
  }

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

  function selectEnvironment(next: Environment) {
    if (next === environment) return;
    // Clear state derived from the previous environment at the point of the
    // user action, not synchronously inside an effect (react-hooks lint rule).
    setReadiness(null);
    setHistory(null);
    setEnvironment(next);
  }

  useEffect(() => {
    let disposed = false;
    void loadEnvironmentState(environment).then(
      ([nextReadiness, nextHistory]) => {
        if (!disposed) {
          setReadiness(nextReadiness);
          setHistory(nextHistory);
        }
      },
      () => {
        if (!disposed) {
          setMessage('Readiness and history could not be loaded for this environment.');
          setMessageTone('danger');
        }
      },
    );
    return () => { disposed = true; };
  }, [environment]);

  function clearFieldError(field: FieldName) {
    setFieldErrors((current) => current[field] ? { ...current, [field]: undefined } : current);
  }

  function markInvalid(field: FieldName, error: string) {
    setFieldErrors((current) => ({ ...current, [field]: error }));
  }

  /** Maps an API rejection to a sanitized, user-facing message without exposing secrets. */
  function errorMessageFor(error: ApiError): string {
    switch (error.status) {
      case 400:
        return error.detail ?? 'Enter a valid application username, API key and optional voice number.';
      case 401:
        return 'Your Platform Owner session has expired. Please sign in again.';
      case 403:
        return 'Platform Owner access is required for this action.';
      case 409:
        return 'The configuration was changed by another session. Reload the page and try again.';
      case 503:
        return 'Voice provider configuration is temporarily unavailable. Please try again later.';
      default:
        return error.status >= 500
          ? 'An unexpected error occurred. Please try again later.'
          : 'The request was rejected. Review the readiness details and your Platform Owner access.';
    }
  }

  function fail(message: string) {
    setMessage(message);
    setMessageTone('danger');
  }

  async function mutate<T extends Configuration>(
    suffix: string,
    body: object | undefined,
    successMessage: string,
    action: PendingAction,
  ) {
    setPending(action);
    setMessage('');
    setMessageTone('neutral');
    try {
      const result = await api<T>(`/platform/voice-providers/${environment}${suffix}`, {
        method: 'PUT',
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      setConfigurations((current) =>
        current.map((item) => item.environment === result.environment ? result : item));
      setReadiness(result.readiness);
      setMessage(successMessage);
      setMessageTone('success');
      void loadEnvironmentState(environment).catch(() => undefined);
    } catch (error) {
      if (error instanceof ApiError) {
        fail(errorMessageFor(error));
      } else {
        fail('The request could not be completed. Please check your connection and try again.');
      }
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
    void mutate('', {
      username: data.get('username'),
      voiceNumber: data.get('voiceNumber'),
      ...(apiKey ? { apiKey } : {}),
    }, apiKey
      ? 'API key saved. The field was cleared for safety; leave it blank to keep this key.'
      : 'Configuration saved.', 'save');
  }

  function rotate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFieldErrors({});
    const apiKey = rotationSecret.current?.value ?? '';
    // Clear before the request: the write-only value must not remain on screen
    // while the mutation is pending or if it fails.
    if (rotationSecret.current) rotationSecret.current.value = '';
    if (apiKey.length === 0) {
      markInvalid('rotationKey', 'Enter the replacement API key.');
      return;
    }
    void mutate('/rotation', { apiKey },
      'API key rotated. Verification was cleared and the environment was disabled.', 'rotate');
  }

  function expectedConfirmation(): string {
    return confirmation?.kind === 'activate'
      ? 'ACTIVATE'
      : confirmation?.kind === 'deactivate'
        ? 'DEACTIVATE'
        : 'REENCRYPT';
  }

  function confirm() {
    if (!confirmation || busy) return;
    if (confirmation.kind === 'reencrypt') {
      setConfirmation(null);
      setConfirmationValue('');
      void mutate('/reencryption', {},
        'Saved credential re-encrypted with the current key.', 'reencrypt');
      return;
    }
    if (confirmationValue !== expectedConfirmation()) return;
    const enabled = confirmation.kind === 'activate';
    setConfirmation(null);
    setConfirmationValue('');
    void mutate('/activation', {
      enabled,
      authorization: 'PLATFORM_OWNER_ACTIVATION',
    }, enabled
      ? 'Provider enabled for the selected environment.'
      : 'Provider disabled for the selected environment.', enabled ? 'activate' : 'deactivate');
  }

  function activationDisabled(): boolean {
    if (!configuration || busy) return true;
    return configuration.enabled ? false : !activationReady(readinessState);
  }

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
          Configure, verify, rotate and control Platform Owner access to voice-provider
          credentials. Sandbox and Production are governed separately.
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
                selectEnvironment(event.target.value === 'PRODUCTION' ? 'PRODUCTION' : 'SANDBOX');
                setFieldErrors({});
                setConfirmation(null);
                setConfirmationValue('');
                setMessage('');
                setMessageTone('neutral');
              }}
            >
              <option value="SANDBOX">Sandbox</option>
              <option value="PRODUCTION">Production</option>
            </select>
            <p className="voice-provider-environment__hint" id="voice-provider-environment-hint">
              Only the selected environment is changed by Save, Test Connection, Rotate,
              Re-encrypt or activation.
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
                  <dt>Connection status</dt>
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
                never displayed or returned.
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
                      pattern="[A-Za-z0-9_\-]{1,128}"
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

              <form className="voice-provider-rotate" onSubmit={rotate} aria-busy={busy}>
                <fieldset disabled={busy || !savedConfig}>
                  <legend>Rotate API key</legend>
                  <p className="voice-provider-field__hint" id="vp-rotation-hint">
                    Rotation replaces the saved key, clears verification and disables this
                    environment. The new key is write-only and is cleared immediately.
                  </p>
                  <div className="voice-provider-field">
                    <label className="voice-provider-field__label" htmlFor="vp-rotation-key">
                      <span>New API key</span>
                      <span className="voice-provider-field__indicator voice-provider-field__indicator--required">
                        Required
                      </span>
                    </label>
                    <input
                      id="vp-rotation-key"
                      ref={rotationSecret}
                      type="password"
                      autoComplete="off"
                      maxLength={512}
                      aria-invalid={Boolean(fieldErrors.rotationKey) || undefined}
                      aria-describedby={
                        fieldErrors.rotationKey ? 'vp-rotation-hint vp-rotation-error' : 'vp-rotation-hint'
                      }
                      onChange={() => clearFieldError('rotationKey')}
                    />
                    {fieldErrors.rotationKey && (
                      <p className="voice-provider-field__error" id="vp-rotation-error" role="alert">
                        {fieldErrors.rotationKey}
                      </p>
                    )}
                  </div>
                  <div className="voice-provider-actions">
                    <button className="quiet-button" type="submit">
                      {pending === 'rotate' && <span className="voice-provider-spinner" aria-hidden="true" />}
                      {pending === 'rotate' ? 'Rotating…' : 'Rotate API key'}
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
              Test Connection checks application credentials only. It does not initiate calls,
              change billing or release queued work.
            </p>
            <div className="voice-provider-actions">
              <button
                className="quiet-button"
                type="button"
                disabled={busy || !savedConfig}
                aria-describedby={!savedConfig ? 'vp-test-help' : undefined}
                onClick={() => void mutate(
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
                className={`quiet-button ${configuration.enabled ? 'voice-provider-danger-button' : 'voice-provider-activation'}`}
                type="button"
                disabled={activationDisabled()}
                aria-describedby={activationDisabled() ? 'vp-activation-help' : undefined}
                onClick={() => {
                  setConfirmation({ kind: configuration.enabled ? 'deactivate' : 'activate' });
                  setConfirmationValue('');
                  setMessage('');
                  setMessageTone('neutral');
                }}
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
              Activation changes only the selected environment. It requires a verified credential,
              a provider-issued voice number and the deployment’s production authorization when
              applicable. Deactivation is immediate and audited.
            </p>
            {confirmation?.kind !== 'reencrypt' && confirmation && (
              <div className="voice-provider-confirmation" role="group" aria-labelledby="vp-confirmation-heading">
                <h3 id="vp-confirmation-heading">
                  Confirm {confirmation.kind === 'activate' ? 'activation' : 'deactivation'}
                </h3>
                <p id="vp-confirmation-help">
                  Type <strong>{expectedConfirmation()}</strong> to record your explicit Platform
                  Owner authorization. No provider call is made by this action.
                </p>
                <div className="voice-provider-confirmation__row">
                  <div className="voice-provider-confirmation__field">
                    <label htmlFor="vp-confirmation-value">Confirmation word</label>
                    <input
                      id="vp-confirmation-value"
                      type="text"
                      autoComplete="off"
                      value={confirmationValue}
                      aria-describedby="vp-confirmation-help"
                      onChange={(event) => setConfirmationValue(event.target.value)}
                    />
                  </div>
                  <button
                    className={confirmation.kind === 'deactivate'
                      ? 'primary-button voice-provider-danger-button'
                      : 'primary-button'}
                    type="button"
                    disabled={busy || confirmationValue !== expectedConfirmation()}
                    onClick={confirm}
                  >
                    Confirm {expectedConfirmation()}
                  </button>
                  <button
                    className="quiet-button"
                    type="button"
                    disabled={busy}
                    onClick={() => { setConfirmation(null); setConfirmationValue(''); }}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </section>

          <section className="card voice-provider-wide" aria-labelledby="readiness-heading">
            <div className="voice-provider-section-heading">
              <h2 id="readiness-heading">Activation readiness</h2>
              <StatusBadge status={readinessBadge} />
            </div>
            <p className="voice-provider-section-intro">
              Derived from stored configuration and deployment gates only. No live provider call is
              made to calculate this view.
            </p>
            {readinessState ? (
              readinessState.reasons.length > 0 ? (
                <ul className="voice-provider-reasons">
                  {readinessState.reasons.map((item) => (
                    <li key={item.code}>
                      <code>{item.code}</code>
                      <span>{item.message}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="voice-provider-action-note">
                  All recorded activation conditions are satisfied.
                </p>
              )
            ) : (
              <p className="voice-provider-action-note">Loading readiness…</p>
            )}
          </section>

          <section className="card voice-provider-wide" aria-labelledby="reencryption-heading">
            <div className="voice-provider-section-heading">
              <h2 id="reencryption-heading">Credential re-encryption</h2>
            </div>
            <p className="voice-provider-section-intro">
              Re-encrypt the saved credential with the current encryption key after a reviewed key
              rotation. No secret is accepted in the request, and no credential value is returned.
            </p>
            <div className="voice-provider-actions">
              <button
                className="quiet-button"
                type="button"
                disabled={busy || !savedConfig}
                onClick={() => { setConfirmation({ kind: 'reencrypt' }); setConfirmationValue(''); }}
              >
                {pending === 'reencrypt' && <span className="voice-provider-spinner" aria-hidden="true" />}
                {pending === 'reencrypt' ? 'Re-encrypting…' : 'Re-encrypt credential'}
              </button>
            </div>
            {confirmation?.kind === 'reencrypt' && (
              <div className="voice-provider-confirmation" role="group" aria-labelledby="vp-reencrypt-heading">
                <h3 id="vp-reencrypt-heading">Confirm re-encryption</h3>
                <p>
                  This changes only the selected environment’s stored ciphertext. The previous
                  encryption key must be configured in the deployment secrets.
                </p>
                <div className="voice-provider-actions">
                  <button className="primary-button" type="button" disabled={busy} onClick={confirm}>
                    Confirm re-encryption
                  </button>
                  <button
                    className="quiet-button"
                    type="button"
                    disabled={busy}
                    onClick={() => setConfirmation(null)}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </section>

          <section className="card voice-provider-wide" aria-labelledby="history-heading">
            <div className="voice-provider-section-heading">
              <h2 id="history-heading">Sanitized change history</h2>
            </div>
            <p className="voice-provider-section-intro">
              Platform Owner actions for this environment only. Credentials and provider payloads
              are never included.
            </p>
            {history === null ? (
              <p className="voice-provider-action-note">Loading history…</p>
            ) : history.length === 0 ? (
              <p className="voice-provider-action-note">No provider changes have been recorded.</p>
            ) : (
              <ol className="voice-provider-history">
                {history.map((event, index) => (
                  <li key={`${event.occurredAt}-${event.action}-${index}`}>
                    <div className="voice-provider-history__heading">
                      <strong>{event.action}</strong>
                      <StatusBadge status={{
                        label: event.outcome,
                        tone: event.outcome === 'SUCCESS' ? 'success' : 'warning',
                      }} />
                      <time dateTime={event.occurredAt}>
                        {new Date(event.occurredAt).toLocaleString()}
                      </time>
                    </div>
                    <p className="voice-provider-history__meta">
                      Actor {event.actorUserId}
                      {historyDetail(event.metadata).map((detail) => (
                        <span key={detail}>{detail}</span>
                      ))}
                    </p>
                  </li>
                ))}
              </ol>
            )}
          </section>

          <section className="card voice-provider-wide" aria-labelledby="callbacks-heading">
            <div className="voice-provider-section-heading">
              <h2 id="callbacks-heading">Callback and event URLs</h2>
              <StatusBadge status={{ label: 'Managed separately', tone: 'neutral' }} />
            </div>
            <div className="voice-provider-info" role="note">
              <span className="voice-provider-info__icon" aria-hidden="true">i</span>
              <div>
                <strong>Provider callback URLs are not created by this screen.</strong>
                <p>
                  Copy them from the provider console. Readiness here governs platform
                  authorization only; live routing and callback delivery remain separately
                  controlled.
                </p>
              </div>
            </div>
          </section>

          <aside className="voice-provider-security" aria-labelledby="security-heading">
            <h2 id="security-heading">Security information</h2>
            <ul>
              <li>Credentials are encrypted at rest with AES-256-GCM and environment-scoped data.</li>
              <li>Saved API keys are not displayed or returned after saving.</li>
              <li>Test Connection verifies application credentials only and makes no billable call.</li>
              <li>Activation, deactivation, rotation and re-encryption are audited without secret values.</li>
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
