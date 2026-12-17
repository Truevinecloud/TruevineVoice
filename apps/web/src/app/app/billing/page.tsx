import { selectMembership } from '../../../lib/organization-context';
import { redirect } from 'next/navigation';
import { currentSession, hasPermission } from '../../../lib/session';
import { fetchBilling } from '../../../lib/billing-api';
import { BillingView } from './BillingView';
import { PageHeader } from '../AppUI';

export default async function BillingPage({
  searchParams,
}: {
    readonly searchParams: Promise<{
      organization?: string | string[];
      cursor?: string | string[];
      voiceCursor?: string | string[];
      type?: string | string[];
      status?: string | string[];
      from?: string | string[];
      to?: string | string[];
    }>;
}) {
  const session = await currentSession();
  if (!session.ok) redirect('/sign-in');
  if (!session.me.termsAccepted) redirect('/accept-terms');
  const params = await searchParams;
  const membership = selectMembership(session.me.memberships, params.organization);
  if (
    !membership ||
    !hasPermission(membership, 'billing:read') ||
    !hasPermission(membership, 'wallet:read')
  )
    return (
      <>
        <PageHeader title="Billing" />
        <p role="alert">You do not have billing access in this organization.</p>
      </>
    );
  const cursor = Array.isArray(params.cursor) ? params.cursor[0] : params.cursor;
  const voiceCursor = Array.isArray(params.voiceCursor) ? params.voiceCursor[0] : params.voiceCursor;
  const filters = {
    type: Array.isArray(params.type) ? params.type[0] : params.type,
    status: Array.isArray(params.status) ? params.status[0] : params.status,
    from: Array.isArray(params.from) ? params.from[0] : params.from,
    to: Array.isArray(params.to) ? params.to[0] : params.to,
  };
  let data;
  try {
    data = await fetchBilling(membership.organizationId, cursor, filters, voiceCursor);
  } catch {
    return (
      <>
        <PageHeader title="Billing" eyebrow={membership.organizationName} />
        <p role="alert">
          Billing information could not be loaded. Your session or permissions may have changed.
          Reload or sign in again.
        </p>
      </>
    );
  }
  return (
    <>
      <PageHeader
        title="Billing"
        eyebrow={membership.organizationName}
        description="Review published voice pricing, ledger balance, transaction history, and billing details."
      />
      <nav className="billing-organizations" aria-label="Billing organization">
        {session.me.memberships
          .filter((entry) => hasPermission(entry, 'billing:read'))
          .map((entry) => (
            <a
              key={entry.organizationId}
              aria-current={entry.organizationId === membership.organizationId ? 'page' : undefined}
              href={`/app/billing?organization=${encodeURIComponent(entry.organizationId)}`}
            >
              {entry.organizationName}
            </a>
          ))}
      </nav>
      <BillingView
        key={membership.organizationId}
        organizationId={membership.organizationId}
        canUpdate={hasPermission(membership, 'billing:update')}
        {...data}
        transactionsCursor={cursor ?? null}
        voiceUsageCursor={voiceCursor ?? null}
        transactionFilters={filters}
      />
    </>
  );
}
