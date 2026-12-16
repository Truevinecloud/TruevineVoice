'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '../../../lib/api';
import { ModalDialog } from '../../modal-dialog';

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
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [pendingAction, setPendingAction] = useState<{
    row: PlatformInvitation;
    operation: 'resend' | 'revoke';
  } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const suffix = organizationId ? `?organizationId=${encodeURIComponent(organizationId)}` : '';
      setRows(await api<PlatformInvitation[]>(`/platform/operations/invitations${suffix}`));
    } catch (caught) {
      setError(
        caught instanceof ApiError && caught.detail
          ? caught.detail
          : 'Invitations could not be loaded.',
      );
    } finally {
      setLoading(false);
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

  async function action() {
    if (!pendingAction) return;
    const { row, operation } = pendingAction;
    setBusy(true);
    setMessage('');
    setError('');
    try {
      const result = await api<{ invitationStatus?: string }>(
        `/platform/operations/invitations/${row.organizationId}/${row.id}/${operation}`,
        { method: 'POST' },
      );
      setMessage(
        operation === 'resend'
          ? `Invitation ${result.invitationStatus ?? 'updated'} for ${row.email}.`
          : 'Invitation revoked.',
      );
      setPendingAction(null);
      await load();
    } catch (caught) {
      setError(
        caught instanceof ApiError && caught.detail
          ? caught.detail
          : `Unable to ${operation} the invitation.`,
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card invitation-directory" aria-label="Invitation directory">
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
        <p role="status" className="notice notice-success">
          {message}
        </p>
      )}
      {error && (
        <div className="notice notice-error" role="alert">
          <span>{error}</span>
          <button className="button-secondary" type="button" onClick={() => void load()}>
            Retry
          </button>
        </div>
      )}
      {loading ? (
        <div className="loading-state" role="status" aria-busy="true">
          Loading invitations…
        </div>
      ) : (
        <div className="table-scroll invitation-table-wrap">
          <table className="organization-table invitation-table">
            <caption className="sr-only">Owner invitation directory</caption>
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
                  <td data-label="Organization">
                    <div className="organization-primary">
                      <strong>{row.organizationName}</strong>
                      <small>{row.role.replaceAll('_', ' ')}</small>
                    </div>
                  </td>
                  <td data-label="Recipient">
                    <span>{row.email}</span>
                  </td>
                  <td data-label="Status">
                    <span className={`status status-${row.status}`}>{row.status}</span>
                  </td>
                  <td data-label="Created">{new Date(row.createdAt).toLocaleString()}</td>
                  <td data-label="Expires">{new Date(row.expiresAt).toLocaleString()}</td>
                  <td data-label="Delivery/action">
                    <div className="button-row organization-actions">
                      {row.status !== 'accepted' && row.status !== 'revoked' && (
                        <>
                          <button
                            className="button-secondary"
                            type="button"
                            disabled={busy}
                            onClick={() => setPendingAction({ row, operation: 'resend' })}
                          >
                            Resend
                          </button>
                          <button
                            className="button-danger-outline"
                            type="button"
                            disabled={busy}
                            onClick={() => setPendingAction({ row, operation: 'revoke' })}
                          >
                            Revoke
                          </button>
                        </>
                      )}
                      <span className="invitation-availability">
                        {row.status === 'accepted'
                          ? 'Accepted'
                          : row.status === 'revoked'
                            ? 'Revoked'
                            : row.status === 'expired'
                              ? 'Expired'
                              : 'Available'}
                      </span>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {visible.length === 0 && (
            <p className="empty-state">No invitations match these filters.</p>
          )}
        </div>
      )}
      {pendingAction && (
        <ModalDialog
          title={`${pendingAction.operation === 'resend' ? 'Resend' : 'Revoke'} invitation`}
          onCancel={() => {
            if (!busy) setPendingAction(null);
          }}
          busy={busy}
        >
          <div className="modal-form">
            <p className="modal-intro">
              {pendingAction.operation === 'resend'
                ? 'A new single-use invitation will replace the current outstanding invitation.'
                : 'Revoking the invitation prevents it from being accepted.'}
            </p>
            <dl className="review-list">
              <div>
                <dt>Organization</dt>
                <dd>{pendingAction.row.organizationName}</dd>
              </div>
              <div>
                <dt>Recipient</dt>
                <dd>{pendingAction.row.email}</dd>
              </div>
            </dl>
            <div className="modal-actions">
              <button
                className="button-secondary"
                type="button"
                onClick={() => setPendingAction(null)}
              >
                Cancel
              </button>
              <button
                className={
                  pendingAction.operation === 'revoke' ? 'danger-button' : 'primary-button'
                }
                type="button"
                disabled={busy}
                onClick={() => void action()}
              >
                {busy
                  ? 'Saving…'
                  : pendingAction.operation === 'resend'
                    ? 'Resend invitation'
                    : 'Revoke invitation'}
              </button>
            </div>
          </div>
        </ModalDialog>
      )}
    </section>
  );
}
