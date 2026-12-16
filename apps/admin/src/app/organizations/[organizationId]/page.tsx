'use client';

import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { api, ApiError } from '../../../lib/api';
import { ModalDialog } from '../../modal-dialog';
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
  const [message, setMessage] = useState('');
  const [editOpen, setEditOpen] = useState(false);
  const [editName, setEditName] = useState('');
  const [editReason, setEditReason] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void params.then(({ organizationId: id }) => {
      setOrganizationId(id);
      void api<Detail>(`/platform/support/organizations/${id}`)
        .then(setDetail)
        .catch(() => setError('Organization details are unavailable.'));
    });
  }, [params]);

  async function saveEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!organizationId || !editName.trim() || !editReason.trim()) return;
    setBusy(true);
    setError('');
    try {
      await api(`/platform/operations/organizations/${encodeURIComponent(organizationId)}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editName.trim(),
          reasonCode: 'routine_administration',
          justification: editReason.trim(),
        }),
      });
      const refreshed = await api<Detail>(`/platform/support/organizations/${organizationId}`);
      setDetail(refreshed);
      setEditOpen(false);
      setEditReason('');
      setMessage(`Organization "${refreshed.organization.name}" was updated.`);
    } catch (caught) {
      setError(
        caught instanceof ApiError && caught.detail
          ? caught.detail
          : 'Unable to update the organization.',
      );
    } finally {
      setBusy(false);
    }
  }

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
          <p className="subtitle organization-detail-subtitle">
            <span>{detail.organization.slug}</span>
            <span className={`status status-${detail.organization.status.toLowerCase()}`}>
              {detail.organization.status.replaceAll('_', ' ')}
            </span>
          </p>
        </div>
        <div className="page-actions">
          <button
            className="primary-button"
            type="button"
            onClick={() => {
              setEditName(detail.organization.name);
              setEditReason('');
              setError('');
              setEditOpen(true);
            }}
          >
            Edit organization
          </button>
          <Link className="quiet-button" href="/organizations">
            Back to organizations
          </Link>
        </div>
      </header>
      {message && (
        <p className="notice notice-success" role="status">
          {message}
        </p>
      )}
      {error && (
        <p className="notice notice-error" role="alert">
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
              <span className={`status status-${detail.organization.status.toLowerCase()}`}>
                {detail.organization.status.replaceAll('_', ' ')}
              </span>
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
            <table className="organization-table">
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
              <dl className="detail-summary">
                <div>
                  <dt>Billing profile</dt>
                  <dd>{billing.billingProfilePresent ? 'On file' : 'Not configured'}</dd>
                </div>
                <div>
                  <dt>Wallet balance</dt>
                  <dd>
                    {billing.walletBalances.length
                      ? billing.walletBalances
                          .map((item) => `${item.amountMinor} ${item.currency}`)
                          .join(', ')
                      : '0 UGX'}
                  </dd>
                </div>
              </dl>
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
      {editOpen && (
        <ModalDialog
          title={`Edit ${detail.organization.name}`}
          onCancel={() => {
            if (!busy) setEditOpen(false);
          }}
          busy={busy}
        >
          <form className="modal-form" onSubmit={saveEdit}>
            <p className="modal-intro">Update organization metadata. This action is audited.</p>
            {error && (
              <div className="notice notice-error" role="alert">
                {error}
              </div>
            )}
            <label className="form-field" htmlFor="detail-edit-name">
              <span>
                Organization name <b aria-hidden="true">*</b>
              </span>
              <input
                id="detail-edit-name"
                value={editName}
                onChange={(event) => setEditName(event.target.value)}
                maxLength={200}
                required
              />
            </label>
            <label className="form-field" htmlFor="detail-edit-reason">
              <span>
                Reason <b aria-hidden="true">*</b>
              </span>
              <textarea
                id="detail-edit-reason"
                value={editReason}
                onChange={(event) => setEditReason(event.target.value)}
                maxLength={300}
                required
              />
            </label>
            <div className="modal-actions">
              <button className="button-secondary" type="button" onClick={() => setEditOpen(false)}>
                Cancel
              </button>
              <button className="primary-button" type="submit" disabled={busy}>
                {busy ? 'Saving…' : 'Save changes'}
              </button>
            </div>
          </form>
        </ModalDialog>
      )}
    </main>
  );
}
