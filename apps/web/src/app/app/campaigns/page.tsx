import { selectMembership } from '../../../lib/organization-context';
import { redirect } from 'next/navigation';

import { fetchCampaigns } from '../../../lib/org-api';
import { currentSession, hasPermission } from '../../../lib/session';
import { PageHeader } from '../AppUI';
import { CampaignsWorkspace } from './campaigns-workspace';
import styles from './campaign-wizard.module.css';

/**
 * Campaign workspace for organization members with campaign:read.
 *
 * The server resolves the organization from the caller's own memberships and
 * loads the initial inventory. Everything a Campaign Manager can change stays in
 * the client workspace, which can refresh the list after a save without a full
 * page navigation.
 */
export default async function CampaignsPage({
  searchParams,
}: {
  readonly searchParams: Promise<{ readonly organization?: string | string[] }>;
}): Promise<React.JSX.Element> {
  const session = await currentSession();
  if (!session.ok) redirect('/sign-in');
  if (!session.me.termsAccepted) redirect('/accept-terms');

  const params = await searchParams;
  const membership = selectMembership(session.me.memberships, params.organization);

  if (!membership || !hasPermission(membership, 'campaign:read')) {
    return (
      <div className={styles.page}>
        <PageHeader title="Campaigns" />
        <p className="notice notice-error" role="alert">
          You do not have campaign access in this organization.
        </p>
      </div>
    );
  }

  const campaigns = await fetchCampaigns(membership.organizationId);

  return (
    <div className={styles.page}>
      <PageHeader
        title="Campaigns"
        eyebrow={membership.organizationName}
        description="Prepare campaign drafts, review readiness, and schedule or launch only when the backend confirms all safeguards."
      />
      {campaigns === null ? (
        <p className="notice notice-error" role="alert">
          Campaigns could not be loaded. Refresh the page or sign in again if your session ended.
        </p>
      ) : (
        <CampaignsWorkspace
          key={membership.organizationId}
          organizationId={membership.organizationId}
          initialCampaigns={campaigns}
          canCreate={hasPermission(membership, 'campaign:create')}
          canUpdate={hasPermission(membership, 'campaign:update')}
          canDelete={hasPermission(membership, 'campaign:delete')}
          canLaunch={hasPermission(membership, 'campaign:launch')}
          canReadReports={hasPermission(membership, 'reporting:read')}
        />
      )}
    </div>
  );
}
