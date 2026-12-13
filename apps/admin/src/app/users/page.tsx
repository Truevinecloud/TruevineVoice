'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';

import { api, ApiError } from '../../lib/api';
import { ModalDialog } from '../modal-dialog';

type Membership = {
  organizationId: string;
  organizationName: string;
  role: string;
  customRoles: string[];
};

type User = {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  emailVerified: boolean;
  status: 'ACTIVE' | 'SUSPENDED';
  createdAt: string;
  lastUsedAt: string | null;
  platformRole: string | null;
  memberships: Membership[];
};
type Organization = { id: string; name: string };

type Action = 'suspend' | 'reactivate' | 'sessions' | 'reset' | 'verify';

function displayName(user: User) {
  return [user.firstName, user.lastName].filter(Boolean).join(' ') || 'Unnamed user';
}

function date(value: string | null) {
  return value ? new Date(value).toLocaleString() : '—';
}

export default function CustomerUsersPage() {
  const [users, setUsers] = useState<User[]>([]);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<User | null>(null);
  const [action, setAction] = useState<Action | null>(null);
  const [reason, setReason] = useState('routine_administration');
  const [justification, setJustification] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteOrganizationId, setInviteOrganizationId] = useState('');
  const [inviteRole, setInviteRole] = useState('VIEWER');
  const [membershipRole, setMembershipRole] = useState('VIEWER');
  const [membershipAction, setMembershipAction] = useState<{ organizationId: string; remove: boolean } | null>(null);

  async function load() {
    setLoading(true);
    setError('');
    try {
      const [rows, orgRows] = await Promise.all([
        api<User[]>(`/platform/admin/customer-users?${new URLSearchParams({
        ...(query.trim() ? { query: query.trim() } : {}),
        ...(status ? { status } : {}),
        })}`),
        api<Organization[]>('/platform/admin/customer-organizations'),
      ]);
      setUsers(rows);
      setOrganizations(orgRows);
    } catch (caught) {
      setError(caught instanceof ApiError && caught.status === 403 ? 'Only the Platform Owner may manage customer users.' : 'Customer users could not be loaded.');
    } finally {
      setLoading(false);
    }
  }

  // The initial request is intentionally started after mount; the callback
  // also refreshes when the status filter changes.
  // eslint-disable-next-line react-hooks/set-state-in-effect, react-hooks/exhaustive-deps
  useEffect(() => { void load(); }, [status]);

  async function confirmAction() {
    if (!selected || !action || !justification.trim()) return;
    setBusy(true);
    setError('');
    try {
      const body = JSON.stringify({ reason: { reasonCode: reason, justification } });
      const paths: Record<Action, { path: string; method: string }> = {
        suspend: { path: `/platform/admin/customer-users/${selected.id}/suspend`, method: 'POST' },
        reactivate: { path: `/platform/admin/customer-users/${selected.id}/reactivate`, method: 'POST' },
        sessions: { path: `/platform/admin/customer-users/${selected.id}/sessions/revoke`, method: 'POST' },
        reset: { path: `/platform/admin/customer-users/${selected.id}/password-reset`, method: 'POST' },
        verify: { path: `/platform/admin/customer-users/${selected.id}/resend-verification`, method: 'POST' },
      };
      await api(paths[action].path, { method: paths[action].method, body });
      setMessage(action === 'sessions' ? 'Active sessions revoked.' : 'Action completed.');
      setAction(null);
      setJustification('');
      await load();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.detail ?? 'Action failed.' : 'Action failed.');
    } finally {
      setBusy(false);
    }
  }

  async function inviteUser() {
    if (!inviteEmail.trim() || !inviteOrganizationId || !justification.trim()) return;
    setBusy(true);
    setError('');
    try {
      await api('/platform/admin/customer-users/invite', {
        method: 'POST',
        body: JSON.stringify({
          email: inviteEmail.trim(),
          organizationId: inviteOrganizationId,
          role: inviteRole,
          reason: { reasonCode: reason, justification },
        }),
      });
      setMessage('Invitation queued for delivery.');
      setInviteOpen(false);
      setInviteEmail('');
      setJustification('');
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.detail ?? 'Invitation failed.' : 'Invitation failed.');
    } finally {
      setBusy(false);
    }
  }

  async function confirmMembershipAction() {
    if (!selected || !membershipAction || !justification.trim()) return;
    setBusy(true);
    setError('');
    try {
      const path = `/platform/admin/customer-users/${selected.id}/memberships/${membershipAction.organizationId}/${membershipAction.remove ? 'remove' : 'role'}`;
      await api(path, {
        method: 'POST',
        body: JSON.stringify({
          ...(membershipAction.remove ? {} : { role: membershipRole }),
          reason: { reasonCode: reason, justification },
        }),
      });
      setMessage(membershipAction.remove ? 'Membership removed.' : 'Membership role updated.');
      setMembershipAction(null);
      setJustification('');
      await load();
      const refreshed = await api<User>(`/platform/admin/customer-users/${selected.id}`);
      setSelected(refreshed);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.detail ?? 'Membership action failed.' : 'Membership action failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="operations-shell">
      <section className="operations-header">
        <div>
          <p className="eyebrow">Platform management</p>
          <h1>Customer users</h1>
          <p className="muted">Manage global identities and organization-scoped memberships without exposing credentials.</p>
        </div>
        <div className="button-row">
          <button className="quiet-button" type="button" onClick={() => setInviteOpen(true)}>Invite user</button>
          <Link className="quiet-button" href="/platform-admin">Platform administrators</Link>
        </div>
      </section>
      <div className="search-bar">
        <label>Search<input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Name or email" /></label>
        <label>Status<select value={status} onChange={(event) => setStatus(event.target.value)}><option value="">All statuses</option><option value="ACTIVE">Active</option><option value="SUSPENDED">Suspended</option></select></label>
        <button type="button" onClick={() => void load()} disabled={loading}>Search</button>
      </div>
      {message && <p className="notice" role="status">{message}</p>}
      {error && <p className="notice form-error" role="alert">{error}</p>}
      <section className="card">
        <div className="section-heading"><h2>Users</h2><span>{loading ? 'Loading…' : `${users.length} shown`}</span></div>
        {!loading && users.length === 0 ? <p className="footnote">No customer users match these filters.</p> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>User</th><th>Organizations</th><th>Verification</th><th>Status</th><th>Last activity</th><th><span className="visually-hidden">Actions</span></th></tr></thead>
              <tbody>{users.map((user) => (
                <tr key={user.id}>
                  <td><strong>{displayName(user)}</strong><small>{user.email}</small><small>Created {date(user.createdAt)}</small></td>
                  <td>{user.memberships.length === 0 ? '—' : user.memberships.map((membership) => <span className="permission-tag" key={membership.organizationId}>{membership.organizationName} · {membership.role}</span>)}</td>
                  <td>{user.emailVerified ? 'Verified' : 'Unverified'}</td>
                  <td>{user.status}</td>
                  <td>{date(user.lastUsedAt)}</td>
                  <td><button className="quiet-button" type="button" onClick={() => setSelected(user)}>View</button></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </section>
      {selected && (
        <ModalDialog title={displayName(selected)} onCancel={() => setSelected(null)} busy={busy}>
          <p className="footnote">{selected.email}</p>
          <dl><dt>Status</dt><dd>{selected.status}</dd><dt>Verification</dt><dd>{selected.emailVerified ? 'Verified' : 'Unverified'}</dd><dt>Organizations</dt><dd>{selected.memberships.length}</dd></dl>
          <h3>Memberships</h3>
          <ul>{selected.memberships.map((membership) => <li key={membership.organizationId}>
            {membership.organizationName} — {membership.role}{membership.customRoles.length ? ` · ${membership.customRoles.join(', ')}` : ''}
            <button className="quiet-button" type="button" onClick={() => { setMembershipRole(membership.role === 'OWNER' ? 'ADMIN' : membership.role); setMembershipAction({ organizationId: membership.organizationId, remove: false }); }}>Change role</button>
            {membership.role !== 'OWNER' && <button className="danger-button" type="button" onClick={() => setMembershipAction({ organizationId: membership.organizationId, remove: true })}>Remove</button>}
          </li>)}</ul>
          <div className="button-row">
            {selected.status === 'ACTIVE' ? <button className="danger-button" type="button" onClick={() => setAction('suspend')}>Suspend account</button> : <button className="quiet-button" type="button" onClick={() => setAction('reactivate')}>Reactivate</button>}
            <button className="quiet-button" type="button" onClick={() => setAction('sessions')}>Revoke sessions</button>
            <button className="quiet-button" type="button" onClick={() => setAction('reset')}>Send password reset</button>
            {!selected.emailVerified && <button className="quiet-button" type="button" onClick={() => setAction('verify')}>Resend verification</button>}
          </div>
        </ModalDialog>
      )}
      {action && selected && (
        <ModalDialog title="Confirm user security action" onCancel={() => setAction(null)} busy={busy}>
          <p>This action is audited. It does not expose a password or token.</p>
          <label>Reason<select value={reason} onChange={(event) => setReason(event.target.value)}><option value="routine_administration">Routine administration</option><option value="security_incident">Security incident</option><option value="customer_request">Customer request</option><option value="correction">Correction</option></select></label>
          <label>Justification<textarea value={justification} onChange={(event) => setJustification(event.target.value)} maxLength={300} required /></label>
          <button className="danger-button" type="button" disabled={busy || !justification.trim()} onClick={() => void confirmAction()}>Confirm</button>
        </ModalDialog>
      )}
      {inviteOpen && (
        <ModalDialog title="Invite customer user" onCancel={() => setInviteOpen(false)} busy={busy}>
          <label>Email<input type="email" value={inviteEmail} onChange={(event) => setInviteEmail(event.target.value)} required /></label>
          <label>Organization<select value={inviteOrganizationId} onChange={(event) => setInviteOrganizationId(event.target.value)} required><option value="">Select an organization</option>{organizations.map((organization) => <option value={organization.id} key={organization.id}>{organization.name}</option>)}</select></label>
          <label>Organization role<select value={inviteRole} onChange={(event) => setInviteRole(event.target.value)}><option value="ADMIN">Admin</option><option value="CAMPAIGN_MANAGER">Campaign Manager</option><option value="BILLING">Billing</option><option value="VIEWER">Viewer</option></select></label>
          <label>Justification<textarea value={justification} onChange={(event) => setJustification(event.target.value)} maxLength={300} required /></label>
          <button type="button" disabled={busy || !inviteEmail.trim() || !inviteOrganizationId || !justification.trim()} onClick={() => void inviteUser()}>Send invitation</button>
        </ModalDialog>
      )}
      {membershipAction && selected && (
        <ModalDialog title={membershipAction.remove ? 'Remove membership?' : 'Change membership role'} onCancel={() => setMembershipAction(null)} busy={busy}>
          {!membershipAction.remove && <label>Organization role<select value={membershipRole} onChange={(event) => setMembershipRole(event.target.value)}><option value="ADMIN">Admin</option><option value="CAMPAIGN_MANAGER">Campaign Manager</option><option value="BILLING">Billing</option><option value="VIEWER">Viewer</option></select></label>}
          <p>This action is organization-scoped and audited.</p>
          <label>Justification<textarea value={justification} onChange={(event) => setJustification(event.target.value)} maxLength={300} required /></label>
          <button className={membershipAction.remove ? 'danger-button' : 'quiet-button'} type="button" disabled={busy || !justification.trim()} onClick={() => void confirmMembershipAction()}>Confirm</button>
        </ModalDialog>
      )}
    </main>
  );
}
