'use client';

/**
 * Dedicated unauthenticated platform sign-in.
 *
 * Rendered instead of the operations dashboard shell when there is no
 * platform session: centred card, Truevine Voice Platform branding, and no
 * operational navigation or empty sidebar. Form controls use the
 * `.platform-signin-*` classes in `platform-shell.css` because that
 * stylesheet owns the admin console's component styling (its bare-element
 * rules in `globals.css` would otherwise override Tailwind utilities);
 * layout uses Tailwind utilities directly.
 */

import { useState, type FormEvent } from 'react';

export interface PlatformSignInProps {
  readonly busy: boolean;
  readonly loading: boolean;
  readonly message: string | null;
  readonly error: string | null;
  readonly onSignIn: (email: string, password: string) => void;
}

export function PlatformSignIn({
  busy,
  loading,
  message,
  error,
  onSignIn,
}: PlatformSignInProps): React.JSX.Element {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passwordVisible, setPasswordVisible] = useState(false);

  function submit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    onSignIn(email, password);
  }

  return (
    <div className="flex min-h-[70vh] items-center justify-center px-5 py-10 sm:px-8">
      <div className="w-full max-w-[400px]">
        <div className="mb-8 flex items-center gap-2.5">
          <span
            className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#f0b429] text-[#17191d] shadow-sm"
            aria-hidden="true"
          >
            <svg width={22} height={22} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">
              <rect x="2.5" y="9" width="2.6" height="6" rx="1.3" />
              <rect x="7.4" y="5" width="2.6" height="14" rx="1.3" />
              <rect x="12.3" y="8" width="2.6" height="8" rx="1.3" />
              <rect x="17.2" y="3.5" width="2.6" height="17" rx="1.3" />
            </svg>
          </span>
          <span className="text-lg font-bold tracking-tight text-[#eef0f3]">
            Truevine Voice <span className="text-[#f0b429]">Platform</span>
          </span>
        </div>

        <h1 className="text-2xl font-bold tracking-tight text-[#eef0f3]">Platform Administration</h1>
        <p className="mt-2 mb-8 text-[0.95rem] leading-relaxed text-[#a0a8b4]">
          Authorized personnel only. Sign in with a platform administrator account to continue.
        </p>

        <form onSubmit={submit} noValidate>
          <div className="grid gap-5">
            {error !== null && error !== '' && (
              <p className="platform-signin-alert" role="alert">
                {error}
              </p>
            )}
            {message !== null && message !== '' && message !== error && (
              <p className="platform-signin-alert" role="alert">
                {message}
              </p>
            )}

            <div>
              <label htmlFor="platform-email" className="platform-signin-label">
                Email
              </label>
              <input
                id="platform-email"
                name="email"
                type="email"
                autoComplete="username"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                className="platform-signin-input"
              />
            </div>

            <div>
              <label htmlFor="platform-password" className="platform-signin-label">
                Password
              </label>
              <div className="relative">
                <input
                  id="platform-password"
                  name="password"
                  type={passwordVisible ? 'text' : 'password'}
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  className="platform-signin-input platform-signin-input--password"
                />
                <button
                  type="button"
                  onClick={() => setPasswordVisible((current) => !current)}
                  aria-label={passwordVisible ? 'Hide password' : 'Show password'}
                  aria-pressed={passwordVisible}
                  title={passwordVisible ? 'Hide password' : 'Show password'}
                  className="platform-signin-eye"
                >
                  <svg
                    width={18}
                    height={18}
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={2}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                    focusable="false"
                  >
                    {passwordVisible ? (
                      <>
                        <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c6.5 0 10 8 10 8a13.16 13.16 0 0 1-1.67 2.68" />
                        <path d="M6.61 6.61A13.5 13.5 0 0 0 2 12s3.5 8 10 8a9.7 9.7 0 0 0 5.39-1.61" />
                        <line x1="2" y1="2" x2="22" y2="22" />
                        <path d="M9.88 9.88a3 3 0 1 0 4.24 4.24" />
                      </>
                    ) : (
                      <>
                        <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
                        <circle cx="12" cy="12" r="3" />
                      </>
                    )}
                  </svg>
                </button>
              </div>
            </div>

            <button type="submit" className="platform-signin-button" disabled={busy || loading}>
              {busy ? 'Signing in…' : 'Sign in'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
