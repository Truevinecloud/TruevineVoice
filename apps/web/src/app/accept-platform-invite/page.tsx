import Link from 'next/link';

import { currentSession } from '../../lib/session';
import { AuthLayout } from '../(auth)/shared/AuthLayout';
import { linkClass } from '../(auth)/shared/styling';
import { PlatformInvitationForm } from './PlatformInvitationForm';

export default async function AcceptPlatformInvitePage({
  searchParams,
}: {
  readonly searchParams: Promise<{ readonly token?: string | string[] }>;
}): Promise<React.JSX.Element> {
  const params = await searchParams;
  const raw = params.token;
  const token = Array.isArray(raw) ? raw[0] : raw;
  if (!token) {
    return (
      <AuthLayout title="Administrator invitation" description="This invitation link is incomplete or invalid.">
        <Link href="/sign-in" className={linkClass}>Go to sign in</Link>
      </AuthLayout>
    );
  }
  const session = await currentSession();
  return (
    <AuthLayout
      title="Platform administrator invitation"
      description="Verify your identity and accept this single-use invitation. No administrator access exists before acceptance."
    >
      <PlatformInvitationForm token={token} existingUser={session.ok} />
    </AuthLayout>
  );
}
