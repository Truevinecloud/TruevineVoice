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
          <p className="text-[0.95rem] leading-relaxed text-slate-500 dark:text-slate-400">
            If you already have a Truevine Voice account, sign in below. If you were invited to an
            organization, accept the invitation link from your email.
          </p>
          <a href="/sign-in" className={secondaryButtonClass}>
            Sign in
          </a>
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
