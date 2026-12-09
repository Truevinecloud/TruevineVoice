'use client';

/**
 * Email verification page (FE-002).
 *
 * Verifies a user's email address using the token from the verification link.
 * The token comes from the URL query parameter.
 */

import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';

import { ApiError, ensureCsrfToken, messageFor, request } from '../../../lib/api';

export function VerifyEmail(): React.JSX.Element {
  const searchParams = useSearchParams();
  const [status, setStatus] = useState<'loading' | 'success' | 'error'>('loading');
  const [message, setMessage] = useState('Verifying your email...');
  const token = searchParams.get('token');

  useEffect(() => {
    let cancelled = false;

    async function verify(): Promise<void> {
      if (!token) {
        if (!cancelled) {
          setStatus('error');
          setMessage('Invalid verification link. Please request a new one.');
        }
        return;
      }

      try {
        await ensureCsrfToken();
        await request('/auth/verify-email', {
          method: 'POST',
          body: { token },
        });

        if (!cancelled) {
          setStatus('success');
          setMessage('Your email has been verified. You can now sign in.');
        }
      } catch (caught) {
        if (!cancelled) {
          setStatus('error');
          if (caught instanceof ApiError) {
            setMessage(caught.message);
          } else {
            setMessage(messageFor(caught));
          }
        }
      }
    }

    verify();

    return () => {
      cancelled = true;
    };
  }, [token]);

  if (status === 'loading') {
    return (
      <div className="verify-email loading">
        <p className="notice notice-info" role="status">
          Verifying your email...
        </p>
      </div>
    );
  }

  return (
    <div className="verify-email">
      <p className={`notice ${status === 'success' ? 'notice-success' : 'notice-error'}`} role="status">
        {message}
      </p>

      {status === 'success' && (
        <div className="auth-links">
          <a href="/sign-in">Sign in to your account</a>
        </div>
      )}

      {status === 'error' && (
        <div className="auth-links">
          <a href="/sign-up?resend=true">Request a new verification link</a>
        </div>
      )}
    </div>
  );
}
