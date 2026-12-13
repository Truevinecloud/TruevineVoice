'use client';

import { useId } from 'react';
import { useEffect, useState } from 'react';

import { api, ApiError } from '../../lib/api';
import { ModalDialog } from '../modal-dialog';
import { reasonCodeLabel } from '../reason-code-labels';

type Assignment = {
  userId: string;
  email: string;
  status: 'ACTIVE' | 'SUSPENDED';
  role: string;
  grantedByUserId: string | null;
  grantedAt: string;
  revokedAt: string | null;
};

type UserOption = {
  id: string;
  email: string;
  status: 'ACTIVE' | 'SUSPENDED';
  platformRole: string | null;
};

type PlatformInvitation = {
  id: string;
  email: string;
  role: string;
  createdAt: string;
  expiresAt: string;
  status: string;
  deliveryStatus: 'PENDING' | 'SENT' | 'FAILED';
  deliveryFailureCode: string | null;
  lastSentAt: string | null;
};

const PLATFORM_ROLES = [
  { value: 'PLATFORM_OWNER', label: 'Platform Owner', description: 'Full platform administration and role management.' },
  { value: 'OPERATIONS_ADMIN', label: 'Operations Admin', description: 'Tenant and campaign operations.' },
  { value: 'BILLING_ADMIN', label: 'Billing Admin', description: 'Billing and refund operations.' },
  { value: 'SUPPORT_ADMIN', label: 'Support Admin', description: 'Customer support and diagnostics.' },
  { value: 'TECHNICAL_ADMIN', label: 'Technical Admin', description: 'Technical diagnostics and audit reads.' },
  { value: 'AUDITOR', label: 'Auditor', description: 'Read-only platform audit access.' },
] as const;

const REASON_CODES = [
  { value: 'routine_administration', label: 'Routine administration' },
  { value: 'security_incident', label: 'Security incident' },
  { value: 'membership_request', label: 'Membership request' },
  { value: 'correction', label: 'Correction' },
  { value: 'customer_request', label: 'Customer request' },
] as const;

function formatDate(value: string) {
  return new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

/**
 * Presentation-only grouping of registry permission identifiers. The API
 * remains authoritative: this only labels whatever permission strings the
 * server returns for the signed-in role; it never grants anything.
 */
const PERMISSION_PRESENTATION: Readonly<
  Record<string, { readonly group: string; readonly title: string; readonly description: string }>
> = {
  'platform:tenant:read': { group: 'Organization management', title: 'View organizations', description: 'See organization names, slugs and status.' },
  'platform:tenant:suspend': { group: 'Organization management', title: 'Suspend and reactivate organizations', description: 'Block or restore an organization\u2019s member access, with an audited reason.' },
  'platform:operations:read': { group: 'Operations', title: 'View operations', description: 'See operational dashboards, campaigns and service health.' },
  'platform:operations:write': { group: 'Operations', title: 'Emergency-stop campaigns', description: 'Stop an active campaign record in an incident.' },
  'platform:billing:read': { group: 'Billing and finance', title: 'View billing', description: 'See wallets, payments, reconciliation and financial audit history.' },
  'platform:billing:refund': { group: 'Billing and finance', title: 'Adjust wallets', description: 'Record manual wallet credits and debits in the immutable ledger.' },
  'platform:support:read': { group: 'Customer support', title: 'Look up customers', description: 'Find organizations and users to answer support questions.' },
  'platform:support:diagnostics': { group: 'Customer support', title: 'View support diagnostics', description: 'Read-only tenant diagnostics under a scoped support session.' },
  'platform:support:access': { group: 'Customer support', title: 'Start support sessions', description: 'Open a short-lived, read-only support context for an organization.' },
  'platform:technical:read': { group: 'Technical administration', title: 'View technical diagnostics', description: 'See providers, queues, logs and health information.' },
  'platform:technical:write': { group: 'Technical administration', title: 'Technical changes', description: 'Reserved for the platform owner; currently has no endpoint.' },
  'platform:audit:read': { group: 'Audit and security', title: 'Read audit history', description: 'Review who did what across the platform.' },
  'platform:admin:manage': { group: 'Administrator management', title: 'Manage administrators', description: 'Grant and revoke platform roles and disable accounts.' },
  'platform:payments:read': { group: 'Payment configuration', title: 'View payment integrations', description: 'See which payment credentials are configured (never their values).' },
  'platform:payments:configure': { group: 'Payment configuration', title: 'Configure payment integrations', description: 'Save or activate MTN/Airtel credential sets.' },
};

const PERMISSION_GROUP_ORDER = [
  'Organization management',
  'Operations',
  'Billing and finance',
  'Customer support',
  'Technical administration',
  'Audit and security',
  'Administrator management',
  'Payment configuration',
] as const;

type PermissionGroup = {
  group: string;
  items: Array<{ code: string; title: string; description: string }>;
};

/** Groups granted permission codes for display, preserving registry order. */
export function groupPermissions(permissions: readonly string[]): PermissionGroup[] {
  const groups = new Map<string, PermissionGroup['items']>();
  for (const code of permissions) {
    const presentation = PERMISSION_PRESENTATION[code];
    const group = presentation?.group ?? 'Other permissions';
    const items = groups.get(group) ?? [];
    items.push({
      code,
      title: presentation?.title ?? code,
      description: presentation?.description ?? 'Granted by your platform role.',
    });
    groups.set(group, items);
  }
  const ordered: PermissionGroup[] = PERMISSION_GROUP_ORDER.filter((group) =>
    groups.has(group),
  ).map((group) => ({ group, items: groups.get(group)! }));
  const rest = [...groups.keys()].filter(
    (group) => !(PERMISSION_GROUP_ORDER as readonly string[]).includes(group),
  );
  for (const group of rest) ordered.push({ group, items: groups.get(group)! });
  return ordered;
}

export type RoleActionPreview = {
  action: 'grant' | 'revoke' | 'disable' | 'reactivate';
  userId: string;
  email: string;
  role: string;
  reasonCode: string;
  justification: string;
};

const ACTION_LABELS: Record<RoleActionPreview['action'], string> = {
  grant: 'Grant',
  revoke: 'Revoke',
  disable: 'Disable',
  reactivate: 'Reactivate',
};

/** Client-side filter for the assignments table (email, role or status text). */
export function filterAssignments(
  assignments: readonly Assignment[],
  query: string,
): Assignment[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return [...assignments];
  return assignments.filter((assignment) => {
    const status = assignment.revokedAt ? 'revoked' : assignment.status.toLowerCase();
    return (
      assignment.email.toLowerCase().includes(normalized) ||
      assignment.role.toLowerCase().includes(normalized) ||
      status.includes(normalized)
    );
  });
}

export function PlatformAdminConfirmation({
  preview,
  busy,
  error,
  onConfirm,
  onCancel,
}: {
  preview: RoleActionPreview;
  busy: boolean;
  error: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const detailId = useId();
  const actionLabel = ACTION_LABELS[preview.action];
  const isOwnerGrant = preview.action === 'grant' && preview.role === 'PLATFORM_OWNER';
  return (
    <ModalDialog
      title={`Confirm platform role ${actionLabel.toLowerCase()}`}
      onCancel={onCancel}
      busy={busy}
    >
      <p id={detailId} className="footnote">
        This changes a platform operator&apos;s access and records audit evidence. The reason and justification
        become part of the permanent audit record.
      </p>
      {isOwnerGrant && (
        <p className="notice form-error" role="alert">
          Warning: Platform Owner grants full platform administration, including managing other
          administrators and sensitive financial and organizational actions. Confirm only for a
          trusted owner account.
        </p>
      )}
      <dl>
        <dt>User</dt><dd>{preview.email}</dd>
        <dt>Role</dt><dd>{PLATFORM_ROLES.find((item) => item.value === preview.role)?.label ?? preview.role}</dd>
        <dt>Action</dt><dd>{actionLabel}</dd>
        <dt>Reason</dt><dd>{reasonCodeLabel(preview.reasonCode)}</dd>
        <dt>Justification</dt><dd>{preview.justification || '—'}</dd>
      </dl>
      {error && <p className="notice form-error" role="alert">{error}</p>}
      <div className="button-row">
        <button type="button" className="danger-button" disabled={busy} onClick={onConfirm}>
          {busy ? 'Saving…' : `Confirm ${actionLabel.toLowerCase()}`}
        </button>
        <button type="button" className="quiet-button" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </ModalDialog>
  );
}

export default function PlatformAdminPage() {
  const [access, setAccess] = useState<number | null | 'checking'>('checking');
  const [loading, setLoading] = useState(true);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<UserOption[]>([]);
  const [selectedUser, setSelectedUser] = useState<UserOption | null>(null);
  // No default role: the operator must deliberately choose one (W6-05 D1b).
  // Defaulting to Platform Owner put the most privileged role one click away.
  const [role, setRole] = useState<string>('');
  const [reasonCode, setReasonCode] = useState<string>(REASON_CODES[0].value);
  const [justification, setJustification] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [grantPreview, setGrantPreview] = useState<RoleActionPreview | null>(null);
  const [revokePreview, setRevokePreview] = useState<RoleActionPreview | null>(null);
  const [statusPreview, setStatusPreview] = useState<RoleActionPreview | null>(null);
  const [permissions, setPermissions] = useState<string[]>([]);
  const [assignmentFilter, setAssignmentFilter] = useState('');
  const [selectedAdmin, setSelectedAdmin] = useState<Assignment | null>(null);
  const [editFirstName, setEditFirstName] = useState('');
  const [editLastName, setEditLastName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editOpen, setEditOpen] = useState(false);
  const [sessionRevokeOpen, setSessionRevokeOpen] = useState<Assignment | null>(null);
  const [rolePermissionCatalog, setRolePermissionCatalog] = useState<Record<string, string[]>>({});
  const [invitations, setInvitations] = useState<PlatformInvitation[]>([]);
  const [invitationFilter, setInvitationFilter] = useState('');
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState('');
  const [invitationRevokeOpen, setInvitationRevokeOpen] = useState<PlatformInvitation | null>(null);
  const activeOwnerCount = assignments.filter((item) => item.role === 'PLATFORM_OWNER' && item.revokedAt === null).length;
  const visibleAssignments = filterAssignments(assignments, assignmentFilter);

  async function load() {
    setLoading(true);
    setError('');
    try {
      const me = await api<{ platformRole: string | null; permissions?: string[] }>('/platform/admin/me');
      setPermissions(me.permissions ?? []);
      const rows = await api<Assignment[]>('/platform/admin/roles');
      setAssignments(rows);
      setInvitations(await api<PlatformInvitation[]>('/platform/admin/invitations'));
      const catalog = await api<{ platform: Array<{ id: string; permissions: string[] }> }>('/platform/admin/role-catalog');
      setRolePermissionCatalog(Object.fromEntries(catalog.platform.map((item) => [item.id, item.permissions])));
      setAccess(null);
    } catch (caught) {
      const status = caught instanceof ApiError ? caught.status : 500;
      setAccess(status);
      if (status === 401) setError('Sign in with a platform Super Admin account.');
      else if (status === 403) setError('Platform admin role management is available to the platform Super Admin only.');
      else setError('Platform admin data is temporarily unavailable.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, []);

  async function searchUsers(value: string) {
    setQuery(value);
    setSelectedUser(null);
    if (value.trim().length < 3) {
      setResults([]);
      return;
    }
    setSearching(true);
    setError('');
    try {
      const rows = await api<UserOption[]>(`/platform/admin/users?query=${encodeURIComponent(value.trim())}`);
      setResults(rows);
    } catch (caught) {
      const status = caught instanceof ApiError ? caught.status : 0;
      setError(status ? `User search failed (${status}).` : 'User search failed.');
      setResults([]);
    } finally {
      setSearching(false);
    }
  }

  function requireJustification(): boolean {
    if (!justification.trim()) {
      setError('A justification is required: it becomes part of the permanent audit record.');
      return false;
    }
    setError('');
    return true;
  }

  function prepareGrant() {
    if (!selectedUser) {
      setError('Select an eligible user before granting a role.');
      return;
    }
    if (!role) {
      setError('Select a platform role before granting.');
      return;
    }
    if (!requireJustification()) return;
    const preview: RoleActionPreview = {
      action: 'grant',
      userId: selectedUser.id,
      email: selectedUser.email,
      role,
      reasonCode,
      justification,
    };
    setGrantPreview(preview);
  }

  function confirmGrant() {
    if (!grantPreview) return;
    setBusy(true);
    setError('');
    setMessage('');
    const preview = grantPreview;
    setGrantPreview(null);
    void (async () => {
      try {
        await api('/platform/admin/roles', {
          method: 'POST',
          body: JSON.stringify({
            userId: preview.userId,
            role: preview.role,
            reason: { reasonCode: preview.reasonCode, justification: preview.justification },
          }),
        });
        setMessage(`Granted ${preview.role} to ${preview.email}.`);
        setSelectedUser(null);
        setQuery('');
        setResults([]);
        setJustification('');
        await load();
      } catch {
        setError('Role grant failed. Check the user and your permissions.');
      } finally {
        setBusy(false);
      }
    })();
  }

  function cancelGrant() {
    setGrantPreview(null);
  }

  function prepareStatus(assignment: Assignment, suspended: boolean) {
    if (!requireJustification()) return;
    setStatusPreview({
      action: suspended ? 'disable' : 'reactivate',
      userId: assignment.userId,
      email: assignment.email,
      role: assignment.role,
      reasonCode,
      justification,
    });
  }

  function confirmStatus() {
    if (!statusPreview) return;
    setBusy(true);
    setError('');
    setMessage('');
    const preview = statusPreview;
    setStatusPreview(null);
    const suspended = preview.action === 'disable';
    void (async () => {
      try {
        await api(`/platform/admin/users/${encodeURIComponent(preview.userId)}/${suspended ? 'suspend' : 'reactivate'}`, {
          method: 'POST',
          body: JSON.stringify({ reason: { reasonCode: preview.reasonCode, justification: preview.justification } }),
        });
        setMessage(
          suspended
            ? `Disabled administrator account for ${preview.email}. Existing sessions stop working immediately.`
            : `Reactivated administrator account for ${preview.email}.`,
        );
        setJustification('');
        await load();
      } catch {
        setError(
          suspended
            ? 'Disabling the account failed. The last active platform owner cannot be disabled.'
            : 'Reactivating the account failed. Check the user and your permissions.',
        );
      } finally {
        setBusy(false);
      }
    })();
  }

  function cancelStatus() {
    setStatusPreview(null);
  }

  function prepareRevoke(assignment: Assignment) {
    if (!requireJustification()) return;
    const preview: RoleActionPreview = {
      action: 'revoke',
      userId: assignment.userId,
      email: assignment.email,
      role: assignment.role,
      reasonCode,
      justification,
    };
    setRevokePreview(preview);
  }

  function confirmRevoke() {
    if (!revokePreview) return;
    setBusy(true);
    setError('');
    setMessage('');
    const preview = revokePreview;
    setRevokePreview(null);
    void (async () => {
      try {
        await api(`/platform/admin/roles/${encodeURIComponent(preview.userId)}/revoke`, {
          method: 'POST',
          body: JSON.stringify({ reason: { reasonCode: preview.reasonCode, justification: preview.justification } }),
        });
        setMessage(`Revoked platform role from ${preview.email}.`);
        setJustification('');
        await load();
      } catch {
        setError('Role revocation failed. The last active platform owner cannot be removed.');
      } finally {
        setBusy(false);
      }
    })();
  }

  function cancelRevoke() {
    setRevokePreview(null);
  }

  const visibleInvitations = invitations.filter((invitation) => {
    const needle = invitationFilter.trim().toLowerCase();
    return !needle || `${invitation.email} ${invitation.role} ${invitation.status}`.toLowerCase().includes(needle);
  });

  async function createPlatformInvitation(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!inviteEmail.trim() || !inviteRole) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await api('/platform/admin/invitations', {
        method: 'POST',
        body: JSON.stringify({ email: inviteEmail.trim(), role: inviteRole }),
      });
      setMessage(`Administrator invitation sent to ${inviteEmail.trim()}.`);
      setInviteEmail('');
      setInviteRole('');
      setInviteOpen(false);
      await load();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.detail ?? 'Administrator invitation failed.' : 'Administrator invitation failed.');
    } finally {
      setBusy(false);
    }
  }

  async function resendPlatformInvitation(invitation: PlatformInvitation) {
    setBusy(true);
    setError('');
    try {
      await api(`/platform/admin/invitations/${encodeURIComponent(invitation.id)}/resend`, { method: 'POST' });
      setMessage(`A replacement invitation was sent to ${invitation.email}.`);
      await load();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.detail ?? 'Invitation resend failed.' : 'Invitation resend failed.');
    } finally {
      setBusy(false);
    }
  }

  async function revokePlatformInvitation() {
    if (!invitationRevokeOpen || !justification.trim()) return;
    setBusy(true);
    setError('');
    try {
      await api(`/platform/admin/invitations/${encodeURIComponent(invitationRevokeOpen.id)}/revoke`, {
        method: 'POST',
        body: JSON.stringify({ reason: { reasonCode, justification } }),
      });
      setMessage(`Invitation for ${invitationRevokeOpen.email} was revoked.`);
      setInvitationRevokeOpen(null);
      setJustification('');
      await load();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.detail ?? 'Invitation revocation failed.' : 'Invitation revocation failed.');
    } finally {
      setBusy(false);
    }
  }

  async function saveAdministratorProfile() {
    if (!selectedAdmin || !justification.trim()) {
      setError('A justification is required.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api(`/platform/admin/users/${encodeURIComponent(selectedAdmin.userId)}`, {
        method: 'PATCH',
        body: JSON.stringify({
          firstName: editFirstName.trim() || null,
          lastName: editLastName.trim() || null,
          phone: editPhone.trim() || null,
          reason: { reasonCode, justification },
        }),
      });
      setMessage(`Updated administrator information for ${selectedAdmin.email}.`);
      setEditOpen(false);
      setJustification('');
      await load();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.detail ?? 'Administrator update failed.' : 'Administrator update failed.');
    } finally {
      setBusy(false);
    }
  }

  async function revokeAdministratorSessions() {
    if (!sessionRevokeOpen || !justification.trim()) {
      setError('A justification is required.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const result = await api<{ revoked: number }>(
        `/platform/admin/users/${encodeURIComponent(sessionRevokeOpen.userId)}/sessions/revoke`,
        {
          method: 'POST',
          body: JSON.stringify({ reason: { reasonCode, justification } }),
        },
      );
      setMessage(`${result.revoked} active administrator session(s) revoked.`);
      setSessionRevokeOpen(null);
      setJustification('');
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.detail ?? 'Session revocation failed.' : 'Session revocation failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="operations-shell platform-admin-shell">
      <header className="topbar">
        <div>
          <span className="eyebrow">TRUEVINE VOICE · PLATFORM ADMINISTRATION</span>
          <h1>Platform administrators</h1>
          <p className="subtitle">Manage platform operator roles securely. Only active users without an existing platform role are eligible.</p>
        </div>
      </header>
      <p className="footnote">
        <a href="/auditor/audit">Review platform audit history</a> · Effective permissions are shown below and remain enforced server-side.
      </p>

      {error && <p className="notice form-error" role="alert">{error}</p>}
      {message && <p className="notice form-success" role="status">{message}</p>}

      {access !== null && loading && <p className="notice" role="status">Checking access…</p>}

      {access === null && (
        <>
          {permissions.length > 0 && (
            <section className="card">
              <h2>Your effective permissions</h2>
              <p className="footnote">
                Granted by your platform role and enforced by the API on every request. Visibility here
                is informational only; the server remains authoritative.
              </p>
              {groupPermissions(permissions).map(({ group, items }) => (
                <div key={group}>
                  <h3>{group}</h3>
                  <ul>
                    {items.map((permission) => (
                      <li key={permission.code}>
                        <strong>{permission.title}</strong>{' '}
                        <span className="status status-active">Granted</span>
                        <small>{permission.description}</small>
                        <details>
                          <summary>Technical identifier</summary>
                          <code>{permission.code}</code>
                        </details>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </section>
          )}

          <section className="card">
            <div className="section-heading">
              <div>
                <h2>Invite administrator</h2>
                <p className="footnote">Invitations are separate from customer organization invitations, expire in seven days and grant no access until accepted.</p>
              </div>
              <button type="button" disabled={busy} onClick={() => setInviteOpen(true)}>Create invitation</button>
            </div>
            {inviteOpen && (
              <ModalDialog title="Create platform administrator invitation" onCancel={() => setInviteOpen(false)} busy={busy}>
                <form onSubmit={(event) => void createPlatformInvitation(event)} className="credential-form">
                  <label>Email address<input type="email" value={inviteEmail} onChange={(event) => setInviteEmail(event.target.value)} required autoComplete="email" /></label>
                  <label>Approved administrator role
                    <select value={inviteRole} onChange={(event) => setInviteRole(event.target.value)} required>
                      <option value="" disabled>Select a role</option>
                      {PLATFORM_ROLES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                    </select>
                  </label>
                  {inviteRole && (
                    <>
                      <p className="footnote">{PLATFORM_ROLES.find((item) => item.value === inviteRole)?.description}</p>
                      <details>
                        <summary>Preview effective permissions ({rolePermissionCatalog[inviteRole]?.length ?? 0})</summary>
                        <ul>{(rolePermissionCatalog[inviteRole] ?? []).map((permission) => <li key={permission}><code>{permission}</code></li>)}</ul>
                      </details>
                    </>
                  )}
                  {inviteRole === 'PLATFORM_OWNER' && <p className="notice form-error" role="alert">Platform Owner is the highest privilege. Invite only a trusted owner.</p>}
                  <button type="submit" disabled={busy || !inviteRole}>{busy ? 'Sending…' : 'Send invitation'}</button>
                </form>
              </ModalDialog>
            )}
          </section>

          <section className="card">
            <div className="section-heading"><h2>Administrator invitations</h2><span>{visibleInvitations.length} shown</span></div>
            <label>Filter invitations<input aria-label="Filter administrator invitations" value={invitationFilter} onChange={(event) => setInvitationFilter(event.target.value)} placeholder="Email, role or status" /></label>
            {loading ? <p>Loading invitations…</p> : visibleInvitations.length === 0 ? <p>No administrator invitations.</p> : (
              <div className="table-wrap">
                <table className="platform-admin-table">
                  <thead><tr><th>Invitee</th><th>Role</th><th>Status</th><th>Expiry</th><th>Actions</th></tr></thead>
                  <tbody>{visibleInvitations.map((invitation) => (
                    <tr key={invitation.id}>
                      <td data-label="Invitee" className="email-cell">{invitation.email}</td>
                      <td data-label="Role">{PLATFORM_ROLES.find((item) => item.value === invitation.role)?.label ?? invitation.role}</td>
                      <td data-label="Status"><span className={`status ${['ACCEPTED', 'SENT'].includes(invitation.status) ? 'status-active' : 'status-suspended'}`}>{invitation.status.replace(/_/g, ' ')}</span>{invitation.deliveryFailureCode && <small>Delivery: {invitation.deliveryFailureCode}</small>}</td>
                      <td data-label="Expiry"><small>{formatDate(invitation.expiresAt)}</small></td>
                      <td data-label="Actions">{['PENDING', 'SENT', 'DELIVERY_FAILED'].includes(invitation.status) && <><button type="button" className="quiet-button platform-admin-action" disabled={busy} onClick={() => void resendPlatformInvitation(invitation)}>Resend</button>{' '}<button type="button" className="danger-button platform-admin-action" disabled={busy} onClick={() => setInvitationRevokeOpen(invitation)}>Revoke</button></>}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
          </section>

          <section className="card">
            <h2>Grant platform role</h2>
            <form onSubmit={prepareGrant} className="credential-form">
              <label>
                Search eligible users
                <input
                  aria-label="Search eligible users"
                  value={query}
                  onChange={(event) => void searchUsers(event.target.value)}
                  placeholder="Enter at least 3 characters of an email"
                  disabled={busy}
                />
              </label>
              {searching && <p className="footnote">Searching…</p>}
              {results.length > 0 && (
                <div className="table-wrap" role="listbox" aria-label="Eligible users">
                  {results.map((user) => (
                                 <button
                      key={user.id}
                      type="button"
                      className="quiet-button"
                      style={{ display: 'block', width: '100%', textAlign: 'left', marginBottom: '.35rem' }}
                      onClick={() => {
                        setSelectedUser(user);
                        setQuery(user.email);
                        setResults([]);
                      }}
                    >
                      {user.email} <small>({user.status.toLowerCase()})</small>
                    </button>
                  ))}
                </div>
              )}
              {selectedUser && (
                <p className="footnote">Selected: {selectedUser.email}</p>
              )}
              <label>
                Platform role
                <select aria-label="Platform role" value={role} onChange={(event) => setRole(event.target.value)} disabled={busy} required>
                  <option value="" disabled>
                    Select a platform role
                  </option>
                  {PLATFORM_ROLES.map((item) => (
                    <option key={item.value} value={item.value}>
                      {item.label}
                    </option>
                  ))}
                </select>
              </label>
              {role === 'PLATFORM_OWNER' ? (
                <p className="notice form-error" role="alert">
                  Warning: Platform Owner grants full platform administration, including managing other
                  administrators and sensitive financial and organizational actions. Choose this only
                  for a trusted owner account.
                </p>
              ) : (
                <p className="footnote">{PLATFORM_ROLES.find((item) => item.value === role)?.description}</p>
              )}
              <label>
                Reason code
                <select aria-label="Reason code" value={reasonCode} onChange={(event) => setReasonCode(event.target.value)} disabled={busy}>
                  {REASON_CODES.map((item) => (
                    <option key={item.value} value={item.value}>
                      {item.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Justification (required)
                <textarea
                  value={justification}
                  onChange={(event) => setJustification(event.target.value)}
                  placeholder="Why is this change being made? Recorded permanently in the audit trail."
                  maxLength={300}
                  rows={3}
                  disabled={busy}
                  required
                />
              </label>
              <p className="footnote">
                A reason code and justification are mandatory for every role and account change on this
                page; the action is recorded with both before it is confirmed.
              </p>
              <div className="button-row">
                <button type="submit" disabled={busy || !selectedUser || !role}>
                  {busy ? 'Saving…' : 'Grant role'}
                </button>
              </div>
            </form>
            {grantPreview && (
              <PlatformAdminConfirmation
                preview={grantPreview}
                busy={busy}
                error={error}
                onConfirm={confirmGrant}
                onCancel={cancelGrant}
              />
            )}
          </section>

          <section className="card">
            <div className="section-heading">
              <h2>Current assignments</h2>
              <span>{visibleAssignments.length} shown</span>
            </div>
            <div className="search-bar">
              <label>
                Filter administrators
                <input
                  aria-label="Filter administrators"
                  value={assignmentFilter}
                  onChange={(event) => setAssignmentFilter(event.target.value)}
                  placeholder="Email, role or status"
                />
              </label>
            </div>
            {loading ? (
              <p>Loading assignments…</p>
            ) : assignments.length === 0 ? (
              <p>No platform role assignments.</p>
            ) : visibleAssignments.length === 0 ? (
              <p>No administrators match the current filter.</p>
            ) : (
              <div className="table-wrap">
                <table className="platform-admin-table">
                  <thead>
                    <tr>
                      <th>User</th>
                      <th>Role</th>
                      <th>Status</th>
                      <th>Assignment</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleAssignments.map((assignment) => (
                      <tr key={assignment.userId}>
                        <td data-label="User" className="email-cell">
                          {assignment.email}
                          <details className="footnote">
                            <summary>Technical details</summary>
                            <small>{assignment.userId}</small>
                          </details>
                        </td>
                        <td data-label="Role">{PLATFORM_ROLES.find((item) => item.value === assignment.role)?.label ?? assignment.role}</td>
                        <td data-label="Status">
                          <span className={`status ${assignment.revokedAt || assignment.status === 'SUSPENDED' ? 'status-suspended' : 'status-active'}`}>
                            {assignment.revokedAt ? 'Revoked' : assignment.status === 'SUSPENDED' ? 'Disabled' : 'Active'}
                          </span>
                          <small>Account {assignment.status.toLowerCase()}</small>
                        </td>
                        <td data-label="Assignment">
                          <small>Granted {formatDate(assignment.grantedAt)}</small>
                          {assignment.revokedAt && <small>Revoked {formatDate(assignment.revokedAt)}</small>}
                        </td>
                        <td data-label="Actions">
                          {assignment.revokedAt === null ? (
                            assignment.role === 'PLATFORM_OWNER' && activeOwnerCount <= 1 ? (
                              <span className="status status-suspended">Protected</span>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  className="danger-button platform-admin-action"
                                  disabled={busy}
                                  onClick={() => void prepareRevoke(assignment)}
                                >
                                  Revoke
                                </button>{' '}
                                {assignment.status === 'ACTIVE' ? (
                                  <button
                                    type="button"
                                    className="danger-button platform-admin-action"
                                    disabled={busy}
                                    onClick={() => prepareStatus(assignment, true)}
                                  >
                                    Disable
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    className="quiet-button platform-admin-action"
                                    disabled={busy}
                                    onClick={() => prepareStatus(assignment, false)}
                                  >
                                    Reactivate
                                  </button>
                                 )}
                                 <button
                                   type="button"
                                   className="quiet-button platform-admin-action"
                                   disabled={busy}
                                   onClick={() => {
                                     setSelectedAdmin(assignment);
                                     setEditFirstName('');
                                     setEditLastName('');
                                     setEditPhone('');
                                     setEditOpen(true);
                                   }}
                                 >
                                   Edit
                                 </button>
                                 <button
                                   type="button"
                                   className="quiet-button platform-admin-action"
                                   disabled={busy}
                                   onClick={() => setSessionRevokeOpen(assignment)}
                                 >
                                   Revoke sessions
                                 </button>
                               </>
                            )
                          ) : (
                            <span className="footnote">No action</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
          {revokePreview && (
            <PlatformAdminConfirmation
              preview={revokePreview}
              busy={busy}
              error={error}
              onConfirm={confirmRevoke}
              onCancel={cancelRevoke}
            />
          )}
          {statusPreview && (
            <PlatformAdminConfirmation
              preview={statusPreview}
              busy={busy}
              error={error}
              onConfirm={confirmStatus}
              onCancel={cancelStatus}
            />
          )}
          {editOpen && selectedAdmin && (
            <ModalDialog title={`Edit ${selectedAdmin.email}`} onCancel={() => setEditOpen(false)} busy={busy}>
              <p className="footnote">Only permitted profile fields are editable. This change is audited.</p>
              <label>First name<input value={editFirstName} onChange={(event) => setEditFirstName(event.target.value)} maxLength={100} /></label>
              <label>Last name<input value={editLastName} onChange={(event) => setEditLastName(event.target.value)} maxLength={100} /></label>
              <label>Phone<input value={editPhone} onChange={(event) => setEditPhone(event.target.value)} maxLength={32} /></label>
              <label>Justification<textarea value={justification} onChange={(event) => setJustification(event.target.value)} maxLength={300} required /></label>
              <button type="button" disabled={busy || !justification.trim()} onClick={() => void saveAdministratorProfile()}>Save changes</button>
            </ModalDialog>
          )}
          {sessionRevokeOpen && (
            <ModalDialog title={`Revoke sessions for ${sessionRevokeOpen.email}?`} onCancel={() => setSessionRevokeOpen(null)} busy={busy}>
              <p>All active sessions for this administrator will be invalidated immediately.</p>
              <label>Justification<textarea value={justification} onChange={(event) => setJustification(event.target.value)} maxLength={300} required /></label>
              <button className="danger-button" type="button" disabled={busy || !justification.trim()} onClick={() => void revokeAdministratorSessions()}>Confirm revocation</button>
            </ModalDialog>
          )}
          {invitationRevokeOpen && (
            <ModalDialog title={`Revoke invitation for ${invitationRevokeOpen.email}?`} onCancel={() => setInvitationRevokeOpen(null)} busy={busy}>
              <p>This single-use administrator invitation will stop working immediately. The audit trail is retained.</p>
              <label>Justification<textarea value={justification} onChange={(event) => setJustification(event.target.value)} maxLength={300} required /></label>
              <button className="danger-button" type="button" disabled={busy || !justification.trim()} onClick={() => void revokePlatformInvitation()}>Confirm revocation</button>
            </ModalDialog>
          )}
        </>
      )}
    </main>
  );
}
