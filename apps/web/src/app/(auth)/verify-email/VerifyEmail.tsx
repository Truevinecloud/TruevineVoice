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
import {
  errorAlertClass,
  infoAlertClass,
  secondaryButtonClass,
  successAlertClass,
} from '../shared/styling';

export function VerifyEmail(): React.JSX.Element {
  const searchParams = useSearchParams();
  const [status, setStatus] = useState<'loading' | 'success' | 'error'>('loading');
  const [message, setMessage] = useState('Verifying your email...');
  const [resendStatus, setResendStatus] = useState<'idle' | 'loading' | 'success' | 'error'>('idle');
  const [resendMessage, setResendMessage] = useState('');
  const token = searchParams.get('token');
  const email = searchParams.get('email');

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

  async function handleResend(): Promise<void> {
    if (!email) {
      setResendStatus('error');
      setResendMessage('Unable to resend: email not found in link. Please sign up again.');
      return;
    }

    setResendStatus('loading');
    setResendMessage('');

    try {
      await ensureCsrfToken();
      await request('/auth/resend-verification', {
        method: 'POST',
        body: { email },
      });

      setResendStatus('success');
      setResendMessage('A new verification link has been sent. Please check your inbox.');
    } catch (caught) {
      setResendStatus('error');
      if (caught instanceof ApiError) {
        setResendMessage(caught.message);
      } else {
        setResendMessage(messageFor(caught));
      }
    }
  }

  if (status === 'loading') {
    return (
      <p className={infoAlertClass} role="status">
        Verifying your email...
      </p>
    );
  }

  return (
    <div className="grid gap-5">
      <p
        className={status === 'success' ? successAlertClass : errorAlertClass}
        role="status"
      >
        {message}
      </p>

      {status === 'success' && (
        <a href="/sign-in" className={secondaryButtonClass}>
          Sign in to your account
        </a>
      )}

      {status === 'error' && (
        <div className="grid gap-3">
          <button
            type="button"
            className={secondaryButtonClass}
            onClick={handleResend}
            disabled={resendStatus === 'loading'}
          >
            {resendStatus === 'loading' ? 'Sending...' : 'Resend verification link'}
          </button>
          {resendMessage && (
            <p
              className={resendStatus === 'success' ? successAlertClass : errorAlertClass}
              role="status"
            >
              {resendMessage}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
