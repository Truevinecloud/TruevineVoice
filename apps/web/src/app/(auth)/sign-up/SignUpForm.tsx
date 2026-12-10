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
import { PasswordField } from '../shared/PasswordField';
import { MIN_PASSWORD_LENGTH } from '../shared/policy';
import { AuthDivider, SocialAuthOptions } from '../shared/SocialAuthOptions';
import {
  errorAlertClass,
  hintClass,
  inputClass,
  labelClass,
  linkClass,
  primaryButtonClass,
  secondaryButtonClass,
  successAlertClass,
} from '../shared/styling';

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
      <div className="grid gap-5">
        <p className={successAlertClass} role="status">
          If the email is valid, a verification link has been sent. Please check your inbox.
        </p>
        <p className="text-sm leading-relaxed text-slate-500 dark:text-slate-400">
          The link expires in 24 hours. If you don&apos;t see it, check your spam folder or{' '}
          <a href="/sign-up?resend=true">request a new one</a>.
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
            autoComplete="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            className={inputClass}
          />
        </div>

        <div>
          <PasswordField
            id="password"
            name="password"
            label="Password"
            autoComplete="new-password"
            value={password}
            onChange={setPassword}
            hint={
              <>
                At least {MIN_PASSWORD_LENGTH} characters. A long passphrase is stronger than a
                short one with symbols forced into it.
              </>
            }
          />
          {tooShort && (
            <p className={`${errorAlertClass} mt-2`}>
              {MIN_PASSWORD_LENGTH - password.length} more character
              {MIN_PASSWORD_LENGTH - password.length === 1 ? '' : 's'} needed.
            </p>
          )}
        </div>

        <div>
          <PasswordField
            id="confirmation"
            name="confirmation"
            label="Confirm password"
            autoComplete="new-password"
            value={confirmation}
            onChange={setConfirmation}
          />
          {mismatch && (
            <p className={`${errorAlertClass} mt-2`}>The two passwords do not match.</p>
          )}
        </div>

        <div>
          <label htmlFor="organizationName" className={labelClass}>
            Organization name
          </label>
          <input
            id="organizationName"
            name="organizationName"
            type="text"
            autoComplete="organization"
            required
            value={organizationName}
            onChange={(event) => setOrganizationName(event.target.value)}
            placeholder="My Company"
            className={inputClass}
          />
          <p className={hintClass}>
            This will be your organization&apos;s display name. A unique slug will be generated
            automatically.
          </p>
        </div>

        <button
          type="submit"
          className={primaryButtonClass}
          disabled={busy || tooShort || mismatch}
        >
          {busy ? 'Creating account...' : 'Create account'}
        </button>

        <p className="text-center text-xs leading-relaxed text-slate-500 dark:text-slate-400">
          By creating an account, you agree to our{' '}
          <a href="/legal/terms" className={linkClass}>
            Terms of Service
          </a>{' '}
          and{' '}
          <a href="/legal/privacy" className={linkClass}>
            Privacy Policy
          </a>
          .
        </p>
      </div>

      <AuthDivider>or continue with</AuthDivider>

      <SocialAuthOptions />

      <div className="mt-8 border-t border-slate-200 pt-6 dark:border-slate-700">
        <p className="text-sm text-slate-500 dark:text-slate-400">Already have an account?</p>
        <a href="/sign-in" className={`${secondaryButtonClass} mt-3`}>
          Sign in
        </a>
      </div>
    </form>
  );
}
