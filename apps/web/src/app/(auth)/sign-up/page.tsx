import { redirect } from 'next/navigation';

import { apiRequest } from '../../../lib/api-target';
import { currentSession } from '../../../lib/session';
import { AuthLayout } from '../shared/AuthLayout';
import { secondaryButtonClass } from '../shared/styling';

import { SignUpForm } from './SignUpForm';

/**
 * Whether the API is currently accepting public registrations
 * (`PUBLIC_REGISTRATION_ENABLED` on the API). Fail-closed: any failure to
 * reach the API renders the unavailable state rather than a form that
 * cannot succeed.
 */
async function registrationEnabled(): Promise<boolean> {
  try {
    const response = await fetch(apiRequest('/auth/registration-availability'), {
      cache: 'no-store',
    });
    if (!response.ok) return false;
    const data: unknown = await response.json();
    return (
      typeof data === 'object' &&
      data !== null &&
      'registrationEnabled' in data &&
      data.registrationEnabled === true
    );
  } catch {
    return false;
  }
}

/**
 * `/sign-up`
 *
 * Public registration page (FE-002). Redirects already-signed-in users to the dashboard.
 * When public registration is disabled the page shows a registration-unavailable
 * state instead of a form that would only be rejected by the API.
 */
export default async function SignUpPage(): Promise<React.JSX.Element> {
  const session = await currentSession();

  if (session.ok) redirect('/app');

  if (!(await registrationEnabled())) {
    return (
      <AuthLayout
        title="Registration is not available yet"
        description="Public registration is currently closed."
      >
        <div className="grid gap-5">
          <div className="flex items-start gap-3.5 rounded-xl border border-sky-200 bg-sky-50 px-4 py-3.5 dark:border-sky-900/60 dark:bg-sky-950/40">
            <span
              aria-hidden="true"
              className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-sky-100 text-sky-700 dark:bg-sky-900/60 dark:text-sky-200"
            >
              <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" focusable="false">
                <circle cx="12" cy="12" r="9" />
                <path d="M12 8h.01" />
                <path d="M11 12h1v4h1" />
              </svg>
            </span>
            <p className="text-sm leading-relaxed text-sky-900 dark:text-sky-100">
              Self-service registration is not open yet. New accounts are currently created by
              invitation only.
            </p>
          </div>
          <ul className="grid gap-3 text-[0.95rem] leading-relaxed text-slate-600 dark:text-slate-300">
            <li>
              <span className="font-semibold text-slate-900 dark:text-white">Already have an account?</span>{' '}
              Sign in below — existing accounts are unaffected.
            </li>
            <li>
              <span className="font-semibold text-slate-900 dark:text-white">Invited to an organization?</span>{' '}
              Open the invitation link from your email to activate your account.
            </li>
            <li>
              <span className="font-semibold text-slate-900 dark:text-white">New to Truevine Voice?</span>{' '}
              Please check back soon, or contact the team that invited you for access.
            </li>
          </ul>
          <a href="/sign-in" className={secondaryButtonClass}>
            Sign in
          </a>
          <p className="text-center text-sm text-slate-500 dark:text-slate-400">
            Trouble signing in?{' '}
            <a href="/forgot-password" className="font-semibold text-brand-700 underline-offset-2 hover:underline dark:text-brand-300">
              Reset your password
            </a>
          </p>
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      title="Create your account"
      description="Start using Truevine Voice. You'll receive an email to verify your address before you can sign in."
    >
      <SignUpForm />
    </AuthLayout>
  );
}
