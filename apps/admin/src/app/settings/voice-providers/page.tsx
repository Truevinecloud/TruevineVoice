'use client';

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

export default function VoiceProvidersPage() {
  const [environment, setEnvironment] = useState<Environment>('SANDBOX');
  const [configurations, setConfigurations] = useState<Configuration[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const secret = useRef<HTMLInputElement>(null);
  const configuration = configurations.find((item) => item.environment === environment);

  useEffect(() => {
    let disposed = false;
    void api<Configuration[]>('/platform/voice-providers').then(
      (data) => { if (!disposed) setConfigurations(data); },
      () => { if (!disposed) setMessage('Voice settings could not be loaded. Platform Owner access is required.'); },
    );
    return () => { disposed = true; };
  }, []);

  async function update(suffix: string, body?: object, successMessage = 'Provider status updated.') {
    setBusy(true);
    setMessage('');
    try {
      const result = await api<Configuration>(`/platform/voice-providers/${environment}${suffix}`, {
        method: 'PUT',
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      setConfigurations((current) => current.map((item) => item.environment === result.environment ? result : item));
      setMessage(successMessage);
    } catch {
      setMessage('The request failed. Check your access and configuration, then try again.');
    } finally {
      setBusy(false);
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const apiKey = secret.current?.value;
    if (secret.current) secret.current.value = '';
    void update('', {
      username: data.get('username'),
      voiceNumber: data.get('voiceNumber'),
      ...(apiKey ? { apiKey } : {}),
    }, apiKey
      ? 'API key saved. The field was cleared for safety; leave it blank to keep this key.'
      : 'Provider status updated.');
  }

  return (
    <main className="operations-shell voice-providers-workspace">
      <SettingsHeader title="Voice Providers" />
      <SettingsNav current="voice-providers" />
      <section className="card voice-provider-card" aria-labelledby="voice-provider-heading">
        <div className="voice-provider-card__header">
          <div>
            <h2 id="voice-provider-heading">Africa’s Talking</h2>
            <p>Application credentials are encrypted at rest and are never displayed after saving.</p>
          </div>
          <label className="voice-provider-environment">
            Environment
            <select value={environment} disabled={busy} onChange={(event) => {
              setEnvironment(event.target.value === 'PRODUCTION' ? 'PRODUCTION' : 'SANDBOX');
              setMessage('');
            }}>
              <option value="SANDBOX">Sandbox</option>
              <option value="PRODUCTION">Production</option>
            </select>
          </label>
        </div>
        {configuration ? (
          <div className="voice-provider-grid">
            <aside className="voice-provider-summary" aria-label="Current configuration">
              <span className="voice-provider-summary__label">Configuration</span>
              <strong className={`voice-provider-status voice-provider-status--${
                configuration.enabled ? 'enabled' : configuration.keyPresent ? 'configured' : 'empty'
              }`}>
                {configuration.enabled ? 'Enabled' : configuration.keyPresent ? 'Configured, disabled' : 'Not configured'}
              </strong>
              <dl className="voice-provider-facts">
                <div>
                  <dt>Username</dt>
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
                  <dd>
                    <span className={`voice-provider-check voice-provider-check--${configuration.checkResult ?? 'untested'}`}>
                      {configuration.checkResult ?? 'untested'}
                    </span>
                  </dd>
                </div>
                {configuration.checkedAt && (
                  <div>
                    <dt>Last checked</dt>
                    <dd>
                      <time dateTime={configuration.checkedAt}>
                        {new Date(configuration.checkedAt).toLocaleString()}
                      </time>
                    </dd>
                  </div>
                )}
              </dl>
              <p className="voice-provider-note">
                Test Connection checks application credentials only. Voice routing and outbound dispatch are
                unavailable in this release.
              </p>
            </aside>
            <div className="voice-provider-form-panel">
              <form className="credential-form voice-provider-form" key={environment} onSubmit={save}>
                <fieldset disabled={busy}>
                  <legend>Credentials</legend>
                  <label>Application username
                    <input name="username" defaultValue={configuration.username || (environment === 'SANDBOX' ? 'sandbox' : '')} required maxLength={128} />
                  </label>
                  <label>Provider-issued voice number {environment === 'SANDBOX' && '(optional for credential check)'}
                    <input name="voiceNumber" type="tel" defaultValue={configuration.voiceNumber} placeholder="+256…" required={environment === 'PRODUCTION'} maxLength={16} />
                  </label>
                  <label>{configuration.keyPresent ? 'Replace API key' : 'API key'}
                    <input ref={secret} type="password" autoComplete="new-password" required={!configuration.keyPresent} maxLength={512} />
                  </label>
                  {configuration.keyPresent && <p className="voice-provider-note">Leave the replacement field blank to keep the saved key.</p>}
                  <button className="primary-button" type="submit">Save configuration</button>
                </fieldset>
              </form>
              <div className="button-row voice-provider-actions">
                <button className="quiet-button" disabled={busy || !configuration.keyPresent} onClick={() => void update('/connection')}>Test Connection</button>
                <button className="quiet-button voice-provider-activation" disabled={busy || (!configuration.enabled && configuration.checkResult !== 'verified')}
                  onClick={() => void update('/activation', { enabled: !configuration.enabled })}>
                  {configuration.enabled ? 'Deactivate' : 'Activate'}
                </button>
              </div>
              <p className="voice-provider-note">
                Callback and events URLs will be listed here when HTTPS callback handling is available.
              </p>
            </div>
          </div>
        ) : (
          <p className="voice-provider-empty">Loading voice provider configuration…</p>
        )}
        {message && <p className="voice-provider-message" role="status">{message}</p>}
      </section>
    </main>
  );
}
