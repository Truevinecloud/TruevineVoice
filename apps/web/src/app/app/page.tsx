import { selectMembership } from '../../lib/organization-context';
import { redirect } from 'next/navigation';

import {
  fetchCampaigns,
  fetchInvitations,
  fetchMembers,
  fetchOrganization,
} from '../../lib/org-api';
import { fetchBilling } from '../../lib/billing-api';
import { summarizeCampaigns } from '../../lib/campaigns';
import { formatUgx } from '../../lib/billing';
import { currentSession, hasPermission } from '../../lib/session';
import { EmptyState, PageHeader, SectionCard } from './AppUI';

function roleLabel(role: string): string {
  return role
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function sumMinor(values: readonly string[]): string | null {
  let total = 0n;
  for (const value of values) {
    if (!/^[0-9]+$/.test(value.trim())) return null;
    try {
      total += BigInt(value.trim());
    } catch {
      return null;
    }
  }
  return total.toString();
}

/**
 * Organization dashboard.
 *
 * It shows only surfaces the caller's role can actually open, and derives every
 * number from records the API returned. A role without member, invitation or
 * billing permissions is not told about those areas at all: an empty card that
 * says "no permission" still reads as a feature the organization has.
 */
export default async function DashboardPage({
  searchParams,
}: {
  readonly searchParams: Promise<{ readonly organization?: string | string[] }>;
}): Promise<React.JSX.Element> {
  const session = await currentSession();

  if (!session.ok) redirect('/sign-in');

  const params = await searchParams;
  const membership = selectMembership(session.me.memberships, params.organization);

  if (params.organization !== undefined && !membership) {
    return (
      <>
        <PageHeader title="Dashboard" description="Your organization workspace." />
        <p className="notice notice-error" role="alert">
          You do not have access to the selected organization.
        </p>
      </>
    );
  }

  if (!membership) {
    return (
      <>
        <PageHeader title="Welcome" description="Your Truevine Voice account is ready." />
        <SectionCard>
          <EmptyState
            title={session.me.memberships.length ? 'No available workspace' : 'No organization yet'}
          >
            {session.me.memberships.length
              ? 'Your workspaces are currently unavailable. Contact your organization owner or platform support.'
              : 'Accept an invitation, or ask an organization owner to invite you.'}
          </EmptyState>
        </SectionCard>
      </>
    );
  }

  const organizationId = membership.organizationId;
  const canReadMembers = hasPermission(membership, 'member:read');
  const canReadInvitations = hasPermission(membership, 'invitation:read');
  const canReadCampaigns = hasPermission(membership, 'campaign:read');
  const canReadContacts = hasPermission(membership, 'contact:read');
  const canReadReports = hasPermission(membership, 'reporting:read');
  const canReadAudio = hasPermission(membership, 'audio:read');
  const canReadBilling = hasPermission(membership, 'billing:read');

  const [organization, members, invitations, campaigns, billing] = await Promise.all([
    fetchOrganization(organizationId),
    canReadMembers ? fetchMembers(organizationId) : Promise.resolve(null),
    canReadInvitations ? fetchInvitations(organizationId) : Promise.resolve(null),
    canReadCampaigns ? fetchCampaigns(organizationId) : Promise.resolve(null),
    canReadBilling ? fetchBilling(organizationId) : Promise.resolve(null),
  ]);

  const outstanding = invitations?.filter((invitation) => invitation.outstanding) ?? null;
  const loadedCampaigns = campaigns ?? null;
  const campaignSummary = loadedCampaigns === null ? null : summarizeCampaigns(loadedCampaigns);
  const organizationParam = `organization=${encodeURIComponent(organizationId)}`;
  const pendingTopUps = billing?.billing.data?.topUps;
  const pendingTopUpTotal =
    pendingTopUps === undefined ? null : sumMinor(pendingTopUps.map((topUp) => topUp.amountMinor));

  return (
    <>
      <PageHeader
        eyebrow="Organization workspace"
        title={organization?.name ?? membership.organizationName}
        description={`Signed in as ${roleLabel(membership.role)}. Showing only data this role can access.`}
      />

      <dl className="dashboard-metrics" aria-label="Key workspace metrics">
        {canReadBilling && (
          <div>
            <dt>Available wallet balance</dt>
            <dd>
              {billing?.wallet.data ? formatUgx(billing.wallet.data.availableMinor) : 'Unavailable'}
            </dd>
          </div>
        )}
        {canReadCampaigns && (
          <div>
            <dt>Campaign records</dt>
            <dd>{campaignSummary ? campaignSummary.total : 'Unavailable'}</dd>
          </div>
        )}
        {canReadMembers && (
          <div>
            <dt>Team members</dt>
            <dd>{members ? members.length : 'Unavailable'}</dd>
          </div>
        )}
        {canReadInvitations && (
          <div>
            <dt>Pending invitations</dt>
            <dd>{outstanding ? outstanding.length : 'Unavailable'}</dd>
          </div>
        )}
      </dl>

      {(canReadContacts || canReadCampaigns || canReadReports || canReadAudio) && (
        <SectionCard title="Your workspace" description="Open areas available to your role.">
          <nav className="dashboard-shortcuts" aria-label="Authorized workspace areas">
            {canReadContacts && (
              <a className="dashboard-shortcut" href={`/app/contacts?${organizationParam}`}>
                <strong>Contacts</strong>
                <span>Manage people, consent and suppression.</span>
              </a>
            )}
            {canReadCampaigns && (
              <a className="dashboard-shortcut" href={`/app/campaigns?${organizationParam}`}>
                <strong>Campaigns</strong>
                <span>Create campaigns and review readiness.</span>
              </a>
            )}
            {canReadReports && (
              <a className="dashboard-shortcut" href={`/app/reports?${organizationParam}`}>
                <strong>Reports</strong>
                <span>Review campaign status and performance.</span>
              </a>
            )}
            {canReadAudio && (
              <a className="dashboard-shortcut" href={`/app/audio?${organizationParam}`}>
                <strong>Audio Library</strong>
                <span>Record, upload, or generate voice messages.</span>
              </a>
            )}
          </nav>
        </SectionCard>
      )}

      {canReadCampaigns && (
        <SectionCard
          title="Campaigns"
          description="Counts derived from this organization’s campaign records."
        >
          {loadedCampaigns === null || campaignSummary === null ? (
            <p className="notice notice-error" role="alert">
              Campaign records could not be loaded.
            </p>
          ) : loadedCampaigns.length === 0 ? (
            <EmptyState
              title="No campaign records yet"
              action={
                <a className="button-primary" href={`/app/campaigns?${organizationParam}`}>
                  Open campaigns
                </a>
              }
            >
              A member with campaign permissions can create a draft. Saving a draft does not place a
              call.
            </EmptyState>
          ) : (
            <>
              <dl className="dashboard-metrics">
                <div>
                  <dt>Total records</dt>
                  <dd>{campaignSummary.total}</dd>
                </div>
                <div>
                  <dt>Drafts</dt>
                  <dd>{campaignSummary.drafts}</dd>
                </div>
                <div>
                  <dt>Drafts with schedule</dt>
                  <dd>{campaignSummary.scheduledDrafts}</dd>
                </div>
                <div>
                  <dt>Other statuses</dt>
                  <dd>{campaignSummary.otherStatuses}</dd>
                </div>
              </dl>
              <p className="field-hint">
                Draft schedule values are planning metadata on draft records. Confirm execution
                status from campaign review/reports after activation or scheduling.{' '}
                <a href={`/app/campaigns?${organizationParam}`}>Open campaigns</a>
              </p>
            </>
          )}
        </SectionCard>
      )}

      {canReadMembers && (
        <SectionCard title="Team" description="People who have access to this organization.">
          {members === null ? (
            <p className="notice notice-error" role="alert">
              Team members could not be loaded.
            </p>
          ) : members.length === 0 ? (
            <p>No members are listed for this organization.</p>
          ) : (
            <p>
              {members.length} {members.length === 1 ? 'member' : 'members'}.{' '}
              <a href={`/app/team?${organizationParam}`}>View the team</a>
            </p>
          )}
        </SectionCard>
      )}

      {canReadInvitations && (
        <SectionCard
          title="Pending invitations"
          description="Outstanding invitations for this organization."
        >
          {outstanding === null ? (
            <p className="notice notice-error" role="alert">
              Invitations could not be loaded.
            </p>
          ) : outstanding.length === 0 ? (
            <p>No invitations are waiting for a response.</p>
          ) : (
            <p>
              {outstanding.length} {outstanding.length === 1 ? 'invitation is' : 'invitations are'}{' '}
              waiting for a response.{' '}
              <a href={`/app/invitations?${organizationParam}`}>Review them</a>
            </p>
          )}
        </SectionCard>
      )}

      {canReadBilling && (
        <SectionCard title="Billing" description="Confirmed wallet data for this organization.">
          {billing?.wallet.data ? (
            <>
              <dl className="dashboard-billing-summary">
                <div>
                  <dt>Available</dt>
                  <dd>{formatUgx(billing.wallet.data.availableMinor)}</dd>
                </div>
                <div>
                  <dt>Reserved</dt>
                  <dd>{formatUgx(billing.wallet.data.reservedMinor)}</dd>
                </div>
                <div>
                  <dt>Confirmed ledger</dt>
                  <dd>{formatUgx(billing.wallet.data.amountMinor)}</dd>
                </div>
                <div>
                  <dt>Pending top-ups</dt>
                  <dd>
                    {pendingTopUpTotal === null ? 'Unavailable' : formatUgx(pendingTopUpTotal)}
                  </dd>
                </div>
              </dl>
              <p className="field-hint">
                Pending top-ups are requests only and never represent spendable funds.
              </p>
              <a className="button-primary" href={`/app/billing?${organizationParam}`}>
                Open Billing
              </a>
            </>
          ) : (
            <p className="notice notice-error" role="alert">
              Billing information could not be loaded.
            </p>
          )}
        </SectionCard>
      )}

      <SectionCard
        title="Product status"
        description="Availability based on the current implementation."
      >
        <p>
          Campaign drafts, readiness and pricing review, analytics and call history are available.
          Live calling and payment activation remain gated on approved tariffs and provider
          authorization. No activity is fabricated.
        </p>
      </SectionCard>
    </>
  );
}
