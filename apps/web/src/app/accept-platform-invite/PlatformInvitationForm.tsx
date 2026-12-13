'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';

import { ApiError, ensureCsrfToken, request } from '../../lib/api';
import { PasswordField } from '../(auth)/shared/PasswordField';
import { MIN_PASSWORD_LENGTH } from '../(auth)/shared/policy';
import { errorAlertClass, infoAlertClass, primaryButtonClass } from '../(auth)/shared/styling';

export function PlatformInvitationForm({
  token,
  existingUser,
}: {
  readonly token: string;
  readonly existingUser: boolean;
}): React.JSX.Element {
  const router = useRouter();
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError(null);
    if (!existingUser && (password.length < MIN_PASSWORD_LENGTH || password.length > 200)) {
      setError(`Choose a password between ${MIN_PASSWORD_LENGTH} and 200 characters.`);
      return;
    }
    if (!existingUser && password !== confirmation) {
      setError('The two passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      await ensureCsrfToken();
      await request(existingUser ? '/platform/admin/invitations/accept-existing' : '/platform/admin/invitations/accept', {
        method: 'POST',
        body: existingUser ? { token } : { token, password },
      });
      router.replace('/sign-in?invitation=administrator-activated');
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'This invitation could not be accepted.');
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate>
      <div className="grid gap-5">
        <p className={infoAlertClass}>
          {existingUser
            ? 'Your signed-in identity will be verified against the invited email before the role is activated.'
            : 'Set a password to create the invited identity. Email-token verification is required before administrator access is activated.'}
        </p>
        {error && <p className={errorAlertClass} role="alert">{error}</p>}
        {!existingUser && (
          <>
            <PasswordField id="platform-invitation-password" name="password" label="New password" autoComplete="new-password" value={password} onChange={setPassword} />
            <PasswordField id="platform-invitation-confirmation" name="confirmation" label="Confirm password" autoComplete="new-password" value={confirmation} onChange={setConfirmation} />
          </>
        )}
        <button type="submit" className={primaryButtonClass} disabled={busy}>
          {busy ? 'Activating...' : 'Accept administrator invitation'}
        </button>
      </div>
    </form>
  );
}
