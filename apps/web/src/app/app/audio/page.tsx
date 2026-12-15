import { selectMembership } from '../../../lib/organization-context';
import { redirect } from 'next/navigation';

import { currentSession, hasPermission } from '../../../lib/session';
import { AudioLibrary } from './audio-library';
import styles from './audio-library.module.css';
import { PageHeader } from '../AppUI';

export default async function AudioPage({
  searchParams,
}: {
  searchParams: Promise<{ organization?: string | string[] }>;
}): Promise<React.JSX.Element> {
  const session = await currentSession();
  if (!session.ok) redirect('/sign-in');
  if (!session.me.termsAccepted) redirect('/accept-terms');
  const params = await searchParams;
  const membership = selectMembership(session.me.memberships, params.organization);
  if (!membership || !hasPermission(membership, 'audio:read'))
    return (
      <div className={styles.page}>
        <PageHeader title="Audio Library" />
        <p className="notice notice-error" role="alert">
          You do not have audio access in this organization.
        </p>
      </div>
    );
  const canCreate = hasPermission(membership, 'audio:create');
  const canDelete = hasPermission(membership, 'audio:delete');
  const canUpdate = hasPermission(membership, 'audio:update');
  return (
    <div className={styles.page}>
      <PageHeader
        title="Audio Library"
        eyebrow={membership.organizationName}
        description="Record, upload and preview audio for your campaigns."
      />
      <AudioLibrary
        key={membership.organizationId}
        organizationId={membership.organizationId}
        canCreate={canCreate}
        canDelete={canDelete}
        canUpdate={canUpdate}
      />
    </div>
  );
}
