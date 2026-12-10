'use client';

/**
 * Sign-in form.
 *
 * A client component because it must read the CSRF cookie and echo it in a
 * header, which is only possible in the browser. The session token is never
 * touched here: the API sets it as an HTTP-only cookie and this component never
 * sees it.
 */

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';

import { ApiError, ensureCsrfToken, messageFor, request } from '../../../lib/api';
import { PasswordField } from '../shared/PasswordField';
import { AuthDivider, SocialAuthOptions } from '../shared/SocialAuthOptions';
import {
  errorAlertClass,
  inputClass,
  labelClass,
  linkClass,
  primaryButtonClass,
  secondaryButtonClass,
} from '../shared/styling';

export function SignInForm(): React.JSX.Element {
  const router = useRouter();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError(null);
    setBusy(true);

    try {
      // The API issues the CSRF cookie from any request. Without it the first
      // mutation of a session - the sign-in itself - could not be protected.
      await ensureCsrfToken();

      await request('/auth/sign-in', { method: 'POST', body: { email, password } });

      // Refresh so the server components read the newly issued session cookie.
      router.replace('/app');
      router.refresh();
    } catch (caught) {
      // Deliberately the API's own message. It never says whether the address
      // exists, so there is nothing safer to write here.
      setError(caught instanceof ApiError ? caught.message : messageFor(caught));
      setBusy(false);
    }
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
        </div>

        <PasswordField
          id="password"
          name="password"
          label="Password"
          autoComplete="current-password"
          value={password}
          onChange={setPassword}
          labelAction={
            <a href="/forgot-password" className={`${linkClass} text-sm whitespace-nowrap`}>
              Forgot password?
            </a>
          }
        />

        <button type="submit" className={primaryButtonClass} disabled={busy}>
          {busy ? 'Signing in...' : 'Sign in'}
        </button>
      </div>

      <AuthDivider>or continue with</AuthDivider>

      <SocialAuthOptions />
    </form>
  );
}

export function CreateAccountSection(): React.JSX.Element {
  return (
    <div className="mt-8 border-t border-slate-200 pt-6 dark:border-slate-700">
      <p className="text-sm text-slate-500 dark:text-slate-400">New to Truevine Voice?</p>
      <a href="/sign-up" className={`${secondaryButtonClass} mt-3`}>
        Create an account
      </a>
    </div>
  );
}
