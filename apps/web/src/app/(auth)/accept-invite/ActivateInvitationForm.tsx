'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';

import { ApiError, ensureCsrfToken, messageFor, request } from '../../../lib/api';
import { PasswordField } from '../shared/PasswordField';
import { MIN_PASSWORD_LENGTH } from '../shared/policy';
import { errorAlertClass, infoAlertClass, primaryButtonClass } from '../shared/styling';

export function ActivateInvitationForm({ token }: { readonly token: string }): React.JSX.Element {
  const router = useRouter();
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError(null);
    if (password.length < MIN_PASSWORD_LENGTH || password.length > 200) {
      setError(`Choose a password between ${MIN_PASSWORD_LENGTH} and 200 characters.`);
      return;
    }
    if (password !== confirmation) {
      setError('The two passwords do not match.');
      return;
    }

    setBusy(true);
    try {
      await ensureCsrfToken();
      await request('/invitations/activate', {
        method: 'POST',
        body: { token, password },
      });
      router.replace('/sign-in?invitation=activated');
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : messageFor(caught));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate>
      <div className="grid gap-5">
        <p className={infoAlertClass}>
          Set a password to activate the account invited to this organization. Your organization and
          role come from the invitation.
        </p>
        {error !== null && (
          <p className={errorAlertClass} role="alert">
            {error}
          </p>
        )}
        <PasswordField
          id="activation-password"
          name="activation-password"
          label="New password"
          autoComplete="new-password"
          value={password}
          onChange={setPassword}
        />
        <PasswordField
          id="activation-confirmation"
          name="activation-confirmation"
          label="Confirm password"
          autoComplete="new-password"
          value={confirmation}
          onChange={setConfirmation}
        />
        <button type="submit" className={primaryButtonClass} disabled={busy}>
          {busy ? 'Activating...' : 'Set password and activate'}
        </button>
      </div>
    </form>
  );
}
