'use client';

import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { api } from '../../lib/api';

type Organization = {
  id: string;
  name: string;
  slug: string;
  status: 'PENDING_ACTIVATION' | 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED';
  createdAt: string;
  campaignCount: number;
  ownerEmail?: string | null;
  businessEmail?: string | null;
  walletBalances?: { currency: string; amountMinor: string }[];
};
type OwnerCandidate = {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  organizations: { name: string; role: string }[];
};

type OnboardingForm = {
  organizationName: string;
  businessEmail: string;
  businessPhone: string;
  country: string;
  address: string;
  ownerEmail: string;
  ownerFirstName: string;
  ownerLastName: string;
  ownerPhone: string;
  billingName: string;
  billingEmail: string;
  billingAddress: string;
};

const emptyForm: OnboardingForm = {
  organizationName: '',
  businessEmail: '',
  businessPhone: '',
  country: 'UG',
  address: '',
  ownerEmail: '',
  ownerFirstName: '',
  ownerLastName: '',
  ownerPhone: '',
  billingName: '',
  billingEmail: '',
  billingAddress: '',
};

export default function OrganizationsPage() {
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [dialog, setDialog] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editReason, setEditReason] = useState('');
  const [form, setForm] = useState(emptyForm);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [requestKey, setRequestKey] = useState(() => crypto.randomUUID());
  const [page, setPage] = useState(1);
  const [ownerCandidate, setOwnerCandidate] = useState<OwnerCandidate | null>(null);
  const [selectedOwnerId, setSelectedOwnerId] = useState<string | null>(null);

  async function load() {
    try {
      const rows = await api<Organization[]>('/platform/operations/organizations');
      setOrganizations(rows);
    } catch {
      setMessage('Organizations could not be loaded.');
    }
  }

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  const filtered = organizations.filter((organization) => {
    const matchesQuery =
      !query.trim() ||
      organization.name.toLowerCase().includes(query.trim().toLowerCase()) ||
      organization.slug.toLowerCase().includes(query.trim().toLowerCase());
    return matchesQuery && (!status || organization.status === status);
  });
  const pageSize = 25;
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const visible = filtered.slice((page - 1) * pageSize, page * pageSize);

  async function onboard(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage('');
    try {
      const result = await api<{ invitationStatus: string }>(
        '/platform/operations/organizations/onboard',
        {
          method: 'POST',
          headers: { 'Idempotency-Key': requestKey },
          body: JSON.stringify({
            ...form,
            currency: 'UGX',
            existingUserId: selectedOwnerId ?? undefined,
          }),
        },
      );
      setMessage(
        result.invitationStatus === 'sent'
          ? 'Organization created. The owner invitation was sent.'
          : 'Organization created. Invitation delivery failed; resend from the invitation workflow.',
      );
      setDialog(false);
      setForm(emptyForm);
      setOwnerCandidate(null);
      setSelectedOwnerId(null);
      setRequestKey(crypto.randomUUID());
      await load();
    } catch {
      setMessage('Onboarding failed. Check the form and try again.');
    } finally {
      setBusy(false);
    }
  }

  async function transition(
    organizationId: string,
    action: 'suspend' | 'reactivate' | 'archive' | 'restore',
  ) {
    if (!window.confirm(`Confirm ${action} for this organization?`)) return;
    const justification = window.prompt(`Reason for ${action}:`);
    if (!justification?.trim()) return;
    setBusy(true);
    try {
      await api(`/platform/operations/organizations/${organizationId}/${action}`, {
        method: 'POST',
        body: JSON.stringify({ reasonCode: 'routine_administration', justification }),
      });
      await load();
    } catch {
      setMessage(`Unable to ${action} the organization.`);
    } finally {
      setBusy(false);
    }
  }

  async function saveEdit(event: FormEvent) {
    event.preventDefault();
    if (!editId || !editName.trim() || !editReason.trim()) return;
    setBusy(true);
    try {
      await api(`/platform/operations/organizations/${editId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editName,
          reasonCode: 'routine_administration',
          justification: editReason,
        }),
      });
      setEditId(null);
      setEditReason('');
      await load();
    } catch {
      setMessage('Unable to update the organization.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="operations-shell">
      <header className="page-header">
        <div>
          <p className="eyebrow">Platform management</p>
          <h1>Organizations</h1>
          <p className="subtitle">
            Onboard and manage customer organizations without changing public registration.
          </p>
        </div>
        <button className="primary-button" type="button" onClick={() => setDialog(true)}>
          Onboard Customer
        </button>
        <Link className="quiet-button" href="/organizations/invitations">
          Invitations
        </Link>
      </header>
      {message && (
        <p role="status" className="notice">
          {message}
        </p>
      )}
      <section className="card">
        <div className="search-bar">
          <label>
            Search
            <input
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setPage(1);
              }}
              placeholder="Name or slug"
            />
          </label>
          <label>
            Status
            <select
              value={status}
              onChange={(event) => {
                setStatus(event.target.value);
                setPage(1);
              }}
            >
              <option value="">All statuses</option>
              <option value="PENDING_ACTIVATION">Pending activation</option>
              <option value="ACTIVE">Active</option>
              <option value="SUSPENDED">Suspended</option>
              <option value="ARCHIVED">Archived</option>
            </select>
          </label>
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Organization</th>
                <th>Owner/contact</th>
                <th>Status</th>
                <th>Wallet</th>
                <th>Campaigns</th>
                <th>Created</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((organization) => (
                <tr key={organization.id}>
                  <td>
                    <Link href={`/organizations/${organization.id}`}>View</Link>{' '}
                    <strong>{organization.name}</strong>
                    <small>{organization.slug}</small>
                  </td>
                  <td>
                    {organization.ownerEmail ?? 'Invitation pending'}
                    <small>{organization.businessEmail ?? '—'}</small>
                  </td>
                  <td>{organization.status.replaceAll('_', ' ')}</td>
                  <td>
                    {organization.walletBalances?.length
                      ? organization.walletBalances
                          .map((balance) => `${balance.amountMinor} ${balance.currency}`)
                          .join(', ')
                      : '0 UGX'}
                  </td>
                  <td>{organization.campaignCount}</td>
                  <td>{new Date(organization.createdAt).toLocaleDateString()}</td>
                  <td>
                    <button
                      type="button"
                      onClick={() => {
                        setEditId(organization.id);
                        setEditName(organization.name);
                      }}
                      disabled={busy}
                    >
                      Edit
                    </button>
                    {organization.status === 'ACTIVE' && (
                      <button
                        type="button"
                        onClick={() => transition(organization.id, 'suspend')}
                        disabled={busy}
                      >
                        Suspend
                      </button>
                    )}
                    {organization.status === 'SUSPENDED' && (
                      <button
                        type="button"
                        onClick={() => transition(organization.id, 'reactivate')}
                        disabled={busy}
                      >
                        Reactivate
                      </button>
                    )}
                    {organization.status !== 'ARCHIVED' && (
                      <button
                        type="button"
                        onClick={() => transition(organization.id, 'archive')}
                        disabled={busy}
                      >
                        Archive
                      </button>
                    )}
                    {organization.status === 'ARCHIVED' && (
                      <button
                        type="button"
                        onClick={() => transition(organization.id, 'restore')}
                        disabled={busy}
                      >
                        Restore
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {filtered.length === 0 && (
            <p className="empty-state">No organizations match these filters.</p>
          )}
          {filtered.length > pageSize && (
            <nav aria-label="Organization pages" className="pagination">
              <button
                type="button"
                disabled={page === 1}
                onClick={() => setPage((value) => value - 1)}
              >
                Previous
              </button>
              <span>
                Page {page} of {pageCount}
              </span>
              <button
                type="button"
                disabled={page === pageCount}
                onClick={() => setPage((value) => value + 1)}
              >
                Next
              </button>
            </nav>
          )}
        </div>
      </section>
      {dialog && (
        <div className="modal-backdrop" role="presentation">
          <form className="modal-dialog" onSubmit={onboard} aria-labelledby="onboard-title">
            <h2 id="onboard-title">Onboard Customer</h2>
            <p className="subtitle">
              The organization starts pending until its owner activates the secure invitation.
              Currency is UGX.
            </p>
            <h3>Organization details</h3>
            {(
              ['organizationName', 'businessEmail', 'businessPhone', 'country', 'address'] as const
            ).map((field) => (
              <label key={field}>
                {field.replace(/([A-Z])/g, ' $1')}
                <input
                  required={field === 'organizationName' || field === 'businessEmail'}
                  value={form[field]}
                  onChange={(event) => setForm({ ...form, [field]: event.target.value })}
                />
              </label>
            ))}
            <h3>Owner</h3>
            {(['ownerFirstName', 'ownerLastName', 'ownerEmail', 'ownerPhone'] as const).map(
              (field) => (
                <label key={field}>
                  {field.replace(/([A-Z])/g, ' $1')}
                  <input
                    required={field === 'ownerEmail'}
                    type={field.endsWith('Email') ? 'email' : 'text'}
                    value={form[field]}
                    onChange={(event) => setForm({ ...form, [field]: event.target.value })}
                  />
                </label>
              ),
            )}
            <button
              type="button"
              onClick={async () => {
                if (!form.ownerEmail) return;
                try {
                  const candidates = await api<OwnerCandidate[]>(
                    '/platform/operations/owner-candidates?email=' +
                      encodeURIComponent(form.ownerEmail),
                  );
                  setOwnerCandidate(candidates[0] ?? null);
                } catch {
                  setOwnerCandidate(null);
                }
              }}
            >
              Check existing user
            </button>
            {ownerCandidate && (
              <p role="status">
                Existing account:{' '}
                <strong>
                  {ownerCandidate.firstName || ownerCandidate.lastName
                    ? `${ownerCandidate.firstName ?? ''} ${ownerCandidate.lastName ?? ''}`.trim()
                    : ownerCandidate.email}
                </strong>
                .
                {ownerCandidate.organizations.length > 0
                  ? ` Member of ${ownerCandidate.organizations.map((item) => `${item.name} (${item.role})`).join(', ')}.`
                  : ' Select this account to preserve its existing credentials.'}
                <button type="button" onClick={() => setSelectedOwnerId(ownerCandidate.id)}>
                  {selectedOwnerId === ownerCandidate.id
                    ? 'Existing account selected'
                    : 'Select existing account'}
                </button>
              </p>
            )}
            <h3>Billing profile</h3>
            {(['billingName', 'billingEmail', 'billingAddress'] as const).map((field) => (
              <label key={field}>
                {field.replace(/([A-Z])/g, ' $1')}
                <input
                  required
                  type={field === 'billingEmail' ? 'email' : 'text'}
                  value={form[field]}
                  onChange={(event) => setForm({ ...form, [field]: event.target.value })}
                />
              </label>
            ))}
            <div className="modal-actions">
              <button type="button" onClick={() => setDialog(false)}>
                Cancel
              </button>
              <button className="primary-button" disabled={busy} type="submit">
                {busy ? 'Creating…' : 'Create and invite owner'}
              </button>
            </div>
          </form>
        </div>
      )}
      {editId && (
        <div className="modal-backdrop" role="presentation">
          <form
            className="modal-dialog"
            onSubmit={saveEdit}
            aria-labelledby="edit-organization-title"
          >
            <h2 id="edit-organization-title">Edit organization</h2>
            <label>
              Organization name
              <input
                value={editName}
                onChange={(event) => setEditName(event.target.value)}
                maxLength={200}
                required
              />
            </label>
            <label>
              Reason
              <textarea
                value={editReason}
                onChange={(event) => setEditReason(event.target.value)}
                maxLength={300}
                required
              />
            </label>
            <div className="modal-actions">
              <button type="button" onClick={() => setEditId(null)}>
                Cancel
              </button>
              <button className="primary-button" disabled={busy} type="submit">
                Save changes
              </button>
            </div>
          </form>
        </div>
      )}
    </main>
  );
}
