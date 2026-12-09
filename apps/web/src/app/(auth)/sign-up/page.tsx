import { redirect } from 'next/navigation';

import { currentSession } from '../../../lib/session';

import { SignUpForm } from './SignUpForm';

/**
 * `/sign-up`
 *
 * Public registration page (FE-002). Redirects already-signed-in users to the dashboard.
 */
export default async function SignUpPage({
  searchParams,
}: {
  readonly searchParams: Promise<{ readonly resend?: string | string[] }>;
}): Promise<React.JSX.Element> {
  const session = await currentSession();

  if (session.ok) redirect('/app');

  const params = await searchParams;
  const raw = params.resend;
  const resend = Array.isArray(raw) ? raw[0] : raw;

  return (
    <main className="auth-shell">
      <h1>Create your account</h1>
      <p className="auth-subtitle">
        Start using Truevine Voice. You&apos;ll receive an email to verify your address before you can sign in.
      </p>

      {resend === 'true' && (
        <p className="notice notice-info" role="status">
          A new verification link has been sent. Please check your inbox.
        </p>
      )}

      <SignUpForm />
    </main>
  );
}
