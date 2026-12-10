'use client';

/**
 * Chooses a new password from a single-use token.
 *
 * Used by both `/reset-password` (forgot password) and `/set-password` (operator
 * activation of the first Owner). The two flows differ only in where the token
 * comes from and in the wording (supplied by the page through AuthLayout),
 * not in what happens once it is presented.
 *
 * The token is read from the URL and sent in the request body. It is never
 * persisted anywhere, and is removed from the address bar as soon as it is
 * consumed so it does not survive in browser history or a shared link.
 */

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';

import { ApiError, ensureCsrfToken, messageFor, request } from '../../../lib/api';
import { PasswordField } from './PasswordField';
import { MIN_PASSWORD_LENGTH } from './policy';
import { errorAlertClass, primaryButtonClass } from './styling';

/** Props. */
export interface SetPasswordFormProps {
  /** Raw token from the link. */
  readonly token: string;
}

export function SetPasswordForm({ token }: SetPasswordFormProps): React.JSX.Element {
  const router = useRouter();

  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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

    setBusy(true);

    try {
      await ensureCsrfToken();
      await request('/auth/password-reset/complete', {
        method: 'POST',
        body: { token, newPassword: password },
      });

      // Replace rather than push, so the token is not left in history.
      router.replace('/sign-in');
    } catch (caught) {
      if (caught instanceof ApiError) {
        setError(caught.message);

        // A spent or expired link is terminal. Offering to try again with the
        // same token would be a dead end.
        if (caught.code === 'token_already_used' || caught.code === 'invalid_or_expired_token') {
          setBusy(false);
          return;
        }
      } else {
        setError(messageFor(caught));
      }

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
          <PasswordField
            id="password"
            name="password"
            label="New password"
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
            label="Confirm new password"
            autoComplete="new-password"
            value={confirmation}
            onChange={setConfirmation}
          />
          {mismatch && (
            <p className={`${errorAlertClass} mt-2`}>The two passwords do not match.</p>
          )}
        </div>

        <button
          type="submit"
          className={primaryButtonClass}
          disabled={busy || tooShort || mismatch}
        >
          {busy ? 'Saving...' : 'Set password'}
        </button>
      </div>
    </form>
  );
}
