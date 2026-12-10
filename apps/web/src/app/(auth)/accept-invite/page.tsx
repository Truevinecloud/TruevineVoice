import Link from 'next/link';

import { currentSession } from '../../../lib/session';
import { AuthLayout } from '../shared/AuthLayout';
import { linkClass, secondaryButtonClass } from '../shared/styling';

import { AcceptInvitationForm } from './AcceptInvitationForm';
import { ActivateInvitationForm } from './ActivateInvitationForm';

/**
 * `/accept-invite`
 *
 * `searchParams` is a Promise in Next.js 16, so it is awaited.
 */
export default async function AcceptInvitePage({
  searchParams,
}: {
  readonly searchParams: Promise<{ readonly token?: string | string[] }>;
}): Promise<React.JSX.Element> {
  const params = await searchParams;
  const raw = params.token;
  const token = Array.isArray(raw) ? raw[0] : raw;

  if (token === undefined || token.length === 0) {
    return (
      <AuthLayout
        title="Invitation"
        description="This invitation link is incomplete. Ask whoever invited you to send it again."
      >
        <Link href="/sign-in" className={secondaryButtonClass}>
          Go to sign in
        </Link>
      </AuthLayout>
    );
  }

  const session = await currentSession();

  return (
    <AuthLayout
      title="You have been invited"
      description="Accepting adds you to the organization that invited you, with the role they chose. You can leave at any time by asking an owner."
    >
      {session.ok ? (
        <AcceptInvitationForm token={token} />
      ) : (
        <div className="grid gap-5">
          <ActivateInvitationForm token={token} />
          <p className="text-sm text-slate-500 dark:text-slate-400">
            <Link href="/sign-in" className={linkClass}>
              Already have an account? Sign in to accept
            </Link>
          </p>
        </div>
      )}
    </AuthLayout>
  );
}
