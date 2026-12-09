'use client';

/**
 * Sign-up form for public registration (FE-002).
 *
 * Collects email, password, confirmation, and organization name.
 * Submits to the registration API which creates a user+organization
 * and sends an email verification link.
 */

import { useState, type FormEvent } from 'react';

import { ApiError, ensureCsrfToken, messageFor, request } from '../../../lib/api';
import { MIN_PASSWORD_LENGTH } from '../shared/policy';

export function SignUpForm(): React.JSX.Element {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [organizationName, setOrganizationName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const tooShort = password.length > 0 && password.length < MIN_PASSWORD_LENGTH;
  const mismatch = confirmation.length > 0 && password !== confirmation;

  async function onSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError(null);

    if (password.length < MIN_PASSWORD_LENGTH) {
      setError(`Password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
      return;
    }

    if (password !== confirmation) {
      setError('The two passwords do not match.');
      return;
    }

    if (organizationName.trim().length === 0) {
      setError('Organization name is required.');
      return;
    }

    setBusy(true);

    try {
      await ensureCsrfToken();
      await request('/auth/register', {
        method: 'POST',
        body: { email, password, organizationName: organizationName.trim() },
      });

      setSubmitted(true);
    } catch (caught) {
      if (caught instanceof ApiError) {
        setError(caught.message);
      } else {
        setError(messageFor(caught));
      }
      setBusy(false);
    }
  }

  if (submitted) {
    return (
      <div>
        <p className="notice notice-success" role="status">
          If the email is valid, a verification link has been sent. Please check your inbox.
        </p>
        <p className="auth-subtitle">
          The link expires in 24 hours. If you don&apos;t see it, check your spam folder or{' '}
          <a href="/sign-up?resend=true">request a new one</a>.
        </p>
        <div className="auth-links">
          <a href="/sign-in">Back to sign in</a>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} noValidate>
      {error !== null && (
        <p className="notice notice-error" role="alert">
          {error}
        </p>
      )}

      <div className="field">
        <label htmlFor="email">Email</label>
        <input
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
      </div>

      <div className="field">
        <label htmlFor="password">Password</label>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete="new-password"
          required
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
        <p className="field-hint">
          At least {MIN_PASSWORD_LENGTH} characters. A long passphrase is stronger than a short one
          with symbols forced into it.
        </p>
        {tooShort && (
          <p className="notice notice-error">
            {MIN_PASSWORD_LENGTH - password.length} more character
            {MIN_PASSWORD_LENGTH - password.length === 1 ? '' : 's'} needed.
          </p>
        )}
      </div>

      <div className="field">
        <label htmlFor="confirmation">Confirm password</label>
        <input
          id="confirmation"
          name="confirmation"
          type="password"
          autoComplete="new-password"
          required
          value={confirmation}
          onChange={(event) => setConfirmation(event.target.value)}
        />
        {mismatch && <p className="notice notice-error">The two passwords do not match.</p>}
      </div>

      <div className="field">
        <label htmlFor="organizationName">Organization name</label>
        <input
          id="organizationName"
          name="organizationName"
          type="text"
          autoComplete="organization"
          required
          value={organizationName}
          onChange={(event) => setOrganizationName(event.target.value)}
          placeholder="My Company"
        />
        <p className="field-hint">This will be your organization&apos;s display name. A unique slug will be generated automatically.</p>
      </div>

      <button type="submit" className="button-primary" disabled={busy || tooShort || mismatch}>
        {busy ? 'Creating account...' : 'Create account'}
      </button>

      <div className="auth-divider">
        <span>or continue with</span>
      </div>

      <div className="social-buttons">
        <button
          type="button"
          className="social-button social-button-google"
          disabled
          title="Google authentication is coming soon"
        >
          <svg className="social-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path
              d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
              fill="#4285F4"
            />
            <path
              d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
              fill="#34A853"
            />
            <path
              d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
              fill="#FBBC05"
            />
            <path
              d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
              fill="#EA4335"
            />
          </svg>
          <span>Continue with Google</span>
          <span className="coming-soon-badge">Coming Soon</span>
        </button>

        <button
          type="button"
          className="social-button social-button-whatsapp"
          disabled
          title="WhatsApp authentication is coming soon"
        >
          <svg className="social-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path
              d="M20.52 3.48A11.95 11.95 0 0 0 12 0C5.37 0 .5 4.87.5 11.5c0 2.14.56 4.1 1.55 5.83L.5 23.5l6.31-1.65A11.95 11.95 0 0 0 12 24c6.63 0 11.5-4.87 11.5-11.5S18.63 0 12 0zm-4.4 6.53c-.3.12-.6.18-.9.18-.53 0-.99-.31-1.22-.65-.24-.35-.42-.68-.5-.87-.08-.18-.12-.35-.12-.53 0-.18.04-.35.12-.53.21-.47.58-1.2.82-1.6.24-.4.37-.6.45-.71.1-.15.05-.3-.05-.44s-.44-.5-.87-.87c-.4-.33-.77-.5-1.13-.63-.38-.14-.77-.18-1.13-.18-.95 0-1.83.7-2.16 1.23-.1.17-.2.35-.23.52-.1.45-.1.85-.1 1.07 0 .2.06.4.18.57.36.53 1.16 1.52 1.78 2.43.58.85.87 1.23 1.05 1.4.22.22.32.4.38.53.12.25.07.5-.1.7-.17.2-.37.35-.7.45-.8.25-1.8.44-2.8.44-.77 0-1.5-.12-2.17-.44-.32-.16-.57-.28-.75-.4-.36-.24-.72-.5-1.07-.73-.35-.23-.6-.35-.87-.44-.2-.07-.4-.07-.6 0-.24.07-.48.2-.68.37-.2.17-.37.37-.5.57-.12.2-.17.37-.17.5 0 .12.04.25.12.37.1.18.22.35.4.47.16.12.34.2.55.22.4.04.78-.08 1.1-.33.33-.25.57-.53.72-.8.15-.28.17-.52.08-.74-.07-.2-.27-.4-.5-.58-.25-.2-.5-.35-.8-.45-.28-.1-.58-.15-.87-.15-.4 0-.78.07-1.13.2-.3.1-.55.28-.77.5z"
              fill="#25D366"
            />
          </svg>
          <span>Continue with WhatsApp</span>
          <span className="coming-soon-badge">Coming Soon</span>
        </button>
      </div>

      <p className="auth-links">
        Already have an account? <a href="/sign-in">Sign in</a>
      </p>
    </form>
  );
}
