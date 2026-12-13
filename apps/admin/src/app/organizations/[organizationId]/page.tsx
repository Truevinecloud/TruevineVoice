'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api } from '../../../lib/api';
import { InvitationDirectory } from '../invitations/invitation-directory';

type Detail = {
  organization: {
    id: string;
    name: string;
    slug: string;
    status: string;
    createdAt: string;
    updatedAt: string;
    suspendedAt: string | null;
    memberCount: number;
    campaignCount: number;
  };
  members: Array<{ userId: string; email: string; role: string; joinedAt: string }>;
  memberCount: number;
};

type Billing = {
  organizationName: string;
  organizationSlug: string;
  billingProfilePresent: boolean;
  walletBalances: Array<{ currency: string; amountMinor: string }>;
  topUpRequests: Array<{ currency: string; requestCount: number; totalRequestedMinor: string }>;
};

const TABS = [
  'Overview',
  'Organization details',
  'Users and owner',
  'Invitations',
  'Billing profile',
  'Wallet',
  'Tariffs',
  'Campaigns',
  'Audio and storage',
  'Audit history',
] as const;
type Tab = (typeof TABS)[number];

export default function OrganizationDetailsPage({
  params,
}: {
  params: Promise<{ organizationId: string }>;
}) {
  const [organizationId, setOrganizationId] = useState('');
  const [tab, setTab] = useState<Tab>('Overview');
  const [detail, setDetail] = useState<Detail | null>(null);
  const [billing, setBilling] = useState<Billing | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    void params.then(({ organizationId: id }) => {
      setOrganizationId(id);
      void api<Detail>(`/platform/support/organizations/${id}`)
        .then(setDetail)
        .catch(() => setError('Organization details are unavailable.'));
    });
  }, [params]);

  useEffect(() => {
    if ((tab === 'Billing profile' || tab === 'Wallet') && organizationId && !billing) {
      void api<Billing>(`/platform/billing/organizations/${organizationId}`)
        .then(setBilling)
        .catch(() => setError('Billing details are unavailable.'));
    }
  }, [tab, organizationId, billing]);

  if (error && !detail)
    return (
      <main className="operations-shell">
        <p className="notice" role="alert">
          {error}
        </p>
      </main>
    );
  if (!detail)
    return (
      <main className="operations-shell">
        <section className="card" aria-busy="true">
          Loading organization…
        </section>
      </main>
    );

  return (
    <main className="operations-shell">
      <header className="page-header">
        <div>
          <p className="eyebrow">Organization management</p>
          <h1>{detail.organization.name}</h1>
          <p className="subtitle">
            {detail.organization.slug} · {detail.organization.status.replaceAll('_', ' ')}
          </p>
        </div>
        <Link className="quiet-button" href="/organizations">
          Back to organizations
        </Link>
      </header>
      {error && (
        <p className="notice" role="alert">
          {error}
        </p>
      )}
      <div className="tabs" role="tablist" aria-label="Organization sections">
        {TABS.map((entry) => (
          <button
            key={entry}
            className={tab === entry ? 'tab tab-active' : 'tab'}
            role="tab"
            aria-selected={tab === entry}
            onClick={() => setTab(entry)}
          >
            {entry}
          </button>
        ))}
      </div>
      {tab === 'Overview' && (
        <section className="card">
          <h2>Overview</h2>
          <div className="kv-grid">
            <div className="kv">
              <span>Status</span>
              <strong>{detail.organization.status}</strong>
            </div>
            <div className="kv">
              <span>Members</span>
              <strong>{detail.memberCount}</strong>
            </div>
            <div className="kv">
              <span>Campaigns</span>
              <strong>{detail.organization.campaignCount}</strong>
            </div>
            <div className="kv">
              <span>Created</span>
              <strong>{detail.organization.createdAt}</strong>
            </div>
          </div>
        </section>
      )}
      {tab === 'Organization details' && (
        <section className="card">
          <h2>Organization information</h2>
          <dl className="kv-grid">
            <div className="kv">
              <dt>Name</dt>
              <dd>{detail.organization.name}</dd>
            </div>
            <div className="kv">
              <dt>Slug</dt>
              <dd>{detail.organization.slug}</dd>
            </div>
            <div className="kv">
              <dt>Last updated</dt>
              <dd>{detail.organization.updatedAt}</dd>
            </div>
            <div className="kv">
              <dt>Suspended at</dt>
              <dd>{detail.organization.suspendedAt ?? '—'}</dd>
            </div>
          </dl>
        </section>
      )}
      {tab === 'Users and owner' && (
        <section className="card">
          <h2>Users and owner</h2>
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Email</th>
                  <th>Role</th>
                  <th>Joined</th>
                </tr>
              </thead>
              <tbody>
                {detail.members.map((member) => (
                  <tr key={member.userId}>
                    <td>{member.email}</td>
                    <td>{member.role}</td>
                    <td>{member.joinedAt}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {tab === 'Invitations' && organizationId && (
        <InvitationDirectory organizationId={organizationId} />
      )}
      {(tab === 'Billing profile' || tab === 'Wallet') && (
        <section className="card">
          <h2>{tab}</h2>
          {billing ? (
            <>
              <p>Billing profile: {billing.billingProfilePresent ? 'On file' : 'Not configured'}</p>
              <p>
                Wallet:{' '}
                {billing.walletBalances.length
                  ? billing.walletBalances
                      .map((item) => `${item.amountMinor} ${item.currency}`)
                      .join(', ')
                  : '0 UGX'}
              </p>
            </>
          ) : (
            <p>Loading billing details…</p>
          )}
        </section>
      )}
      {tab === 'Tariffs' && (
        <section className="card">
          <h2>Tariffs</h2>
          <p>Use the existing tariff administration module.</p>
          <Link className="quiet-button" href={`/organizations/${organizationId}/tariffs`}>
            Open tariffs
          </Link>
        </section>
      )}
      {(tab === 'Campaigns' || tab === 'Audio and storage') && (
        <section className="card">
          <h2>{tab}</h2>
          <p>
            This platform-wide management surface is not implemented yet. Existing customer-scoped
            functionality remains unchanged.
          </p>
        </section>
      )}
      {tab === 'Audit history' && (
        <section className="card">
          <h2>Audit history</h2>
          <p>Use the existing support audit projection for this organization.</p>
          <Link className="quiet-button" href={`/support/customers/${organizationId}`}>
            Open audit projection
          </Link>
        </section>
      )}
    </main>
  );
}
