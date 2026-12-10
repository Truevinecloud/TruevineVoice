'use client';

/**
 * Password-reset request form.
 *
 * The response is deliberately identical whether or not the address is
 * registered. This component must not reintroduce the leak the API works to
 * avoid by saying something like "if that account exists...", because that is
 * the same oracle wearing a hat.
 */

import { useState, type FormEvent } from 'react';

import { ensureCsrfToken, messageFor, request } from '../../../lib/api';
import {
  errorAlertClass,
  hintClass,
  inputClass,
  labelClass,
  primaryButtonClass,
  secondaryButtonClass,
  successAlertClass,
} from '../shared/styling';

export function ForgotPasswordForm(): React.JSX.Element {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError(null);
    setBusy(true);

    try {
      await ensureCsrfToken();
      await request('/auth/password-reset/request', { method: 'POST', body: { email } });
      setSent(true);
    } catch (caught) {
      setError(messageFor(caught));
    } finally {
      setBusy(false);
    }
  }

  if (sent) {
    return (
      <div className="grid gap-5">
        <p className={successAlertClass} role="status">
          If that address has a Truevine Voice account, a reset link is on its way. The link can be
          used once and expires in one hour.
        </p>
        <a href="/sign-in" className={secondaryButtonClass}>
          Back to sign in
        </a>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} noValidate>
      <div className="grid gap-5">
        {error !== null && (
          <p className={errorAlertClass} role="alert">
            {error}
          </p>
        )}

        <div>
          <label htmlFor="email" className={labelClass}>
            Email
          </label>
          <input
            id="email"
            name="email"
            type="email"
            autoComplete="username"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            className={inputClass}
          />
          <p className={hintClass}>
            We will send a link that lets you choose a new password.
          </p>
        </div>

        <button type="submit" className={primaryButtonClass} disabled={busy}>
          {busy ? 'Sending...' : 'Send reset link'}
        </button>

        <a href="/sign-in" className={secondaryButtonClass}>
          Back to sign in
        </a>
      </div>
    </form>
  );
}
