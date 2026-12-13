'use client';

import { useCallback, useEffect, useState } from 'react';
import { api } from '../../../lib/api';

export type PlatformInvitation = {
  organizationId: string;
  organizationName: string;
  id: string;
  email: string;
  role: string;
  createdAt: string;
  expiresAt: string;
  acceptedAt: string | null;
  revokedAt: string | null;
  status: 'pending' | 'accepted' | 'expired' | 'revoked';
};

export function InvitationDirectory({ organizationId }: { organizationId?: string }) {
  const [rows, setRows] = useState<PlatformInvitation[]>([]);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  const load = useCallback(async () => {
    try {
      const suffix = organizationId ? `?organizationId=${encodeURIComponent(organizationId)}` : '';
      setRows(await api<PlatformInvitation[]>(`/platform/operations/invitations${suffix}`));
    } catch {
      setMessage('Invitations could not be loaded.');
    }
  }, [organizationId]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const visible = rows.filter((row) => {
    const text = `${row.organizationName} ${row.email}`.toLowerCase();
    return (
      (!query.trim() || text.includes(query.trim().toLowerCase())) &&
      (!status || row.status === status)
    );
  });

  async function action(row: PlatformInvitation, operation: 'resend' | 'revoke') {
    if (
      !window.confirm(
        `${operation === 'resend' ? 'Resend' : 'Revoke'} this invitation for ${row.email}?`,
      )
    )
      return;
    setBusy(true);
    setMessage('');
    try {
      const result = await api<{ invitationStatus?: string }>(
        `/platform/operations/invitations/${row.organizationId}/${row.id}/${operation}`,
        { method: 'POST' },
      );
      setMessage(
        operation === 'resend'
          ? `Invitation ${result.invitationStatus ?? 'updated'}.`
          : 'Invitation revoked.',
      );
      await load();
    } catch {
      setMessage(`Unable to ${operation} the invitation.`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card" aria-label="Invitation directory">
      <div className="section-heading">
        <h2>Invitations</h2>
        <span>{visible.length} shown</span>
      </div>
      <div className="search-bar">
        <label>
          Organization or recipient
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search invitations"
          />
        </label>
        <label>
          Status
          <select value={status} onChange={(event) => setStatus(event.target.value)}>
            <option value="">All statuses</option>
            <option value="pending">Pending</option>
            <option value="accepted">Accepted</option>
            <option value="expired">Expired</option>
            <option value="revoked">Revoked</option>
          </select>
        </label>
      </div>
      {message && (
        <p role="status" className="notice">
          {message}
        </p>
      )}
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Organization</th>
              <th>Recipient</th>
              <th>Status</th>
              <th>Created</th>
              <th>Expires</th>
              <th>Delivery/action</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((row) => (
              <tr key={`${row.organizationId}:${row.id}`}>
                <td>
                  <strong>{row.organizationName}</strong>
                  <small>{row.role.replaceAll('_', ' ')}</small>
                </td>
                <td>{row.email}</td>
                <td>{row.status}</td>
                <td>{new Date(row.createdAt).toLocaleString()}</td>
                <td>{new Date(row.expiresAt).toLocaleString()}</td>
                <td>
                  {row.status !== 'accepted' && row.status !== 'revoked' && (
                    <>
                      <button type="button" disabled={busy} onClick={() => action(row, 'resend')}>
                        Resend
                      </button>
                      <button type="button" disabled={busy} onClick={() => action(row, 'revoke')}>
                        Revoke
                      </button>
                    </>
                  )}
                  {row.status === 'accepted'
                    ? 'Accepted'
                    : row.status === 'revoked'
                      ? 'Revoked'
                      : 'Available'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {visible.length === 0 && <p className="empty-state">No invitations match these filters.</p>}
      </div>
    </section>
  );
}
