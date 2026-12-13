'use client';

import { useState } from 'react';
import { ensureCsrfToken, messageFor, request } from '../../../lib/api';
import { Tag, ConfirmDialog } from '../AppUI';

export interface RoleRowProps {
  readonly role: { readonly id: string; readonly name: string; readonly description: string | null; readonly type: 'SYSTEM' | 'CUSTOM'; readonly permissions: readonly string[]; readonly assignedUserCount: number; readonly archivedAt: string | null };
  readonly organizationId: string;
}

function permissionLabel(permission: string): string {
  return permission
    .replace(/_/g, ' ')
    .replace(/:/g, ' / ')
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function roleLabel(name: string): string {
  return name.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
}

export function RoleRow({ role, organizationId }: RoleRowProps) {
  const isSystem = role.type === 'SYSTEM';
  const canEdit = !isSystem;
  const canDelete = !isSystem && role.assignedUserCount === 0;
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [archiveBusy, setArchiveBusy] = useState(false);
  const [archiveError, setArchiveError] = useState('');
  const [reason, setReason] = useState('');
  const [duplicateOpen, setDuplicateOpen] = useState(false);
  const [duplicateName, setDuplicateName] = useState(`${role.name} Copy`);
  const [duplicateBusy, setDuplicateBusy] = useState(false);
  const [duplicateError, setDuplicateError] = useState('');

  async function confirmDelete() {
    setDeleteBusy(true);
    setDeleteError('');
    try {
      await ensureCsrfToken();
      await request(`/organizations/${encodeURIComponent(organizationId)}/roles/${encodeURIComponent(role.id)}`, {
        method: 'DELETE',
      });
      window.location.reload();
    } catch (err) {
      setDeleteError(messageFor(err));
    } finally {
      setDeleteBusy(false);
    }
  }

  async function changeArchive(action: 'archive' | 'restore') {
    setArchiveBusy(true);
    setArchiveError('');
    try {
      await ensureCsrfToken();
      await request(`/organizations/${encodeURIComponent(organizationId)}/roles/${encodeURIComponent(role.id)}/${action}`, {
        method: 'POST',
        body: JSON.stringify({ reason: { reasonCode: 'correction', justification: reason } }),
      });
      window.location.reload();
    } catch (err) {
      setArchiveError(messageFor(err));
    } finally {
      setArchiveBusy(false);
    }
  }

  async function duplicateRole() {
    setDuplicateBusy(true);
    setDuplicateError('');
    try {
      await ensureCsrfToken();
      await request(`/organizations/${encodeURIComponent(organizationId)}/roles/${encodeURIComponent(role.id)}/duplicate`, {
        method: 'POST',
        body: JSON.stringify({
          name: duplicateName.trim(),
          reason: { reasonCode: 'routine_administration', justification: `Duplicated from ${role.name}.` },
        }),
      });
      window.location.reload();
    } catch (err) {
      setDuplicateError(messageFor(err));
    } finally {
      setDuplicateBusy(false);
    }
  }

  return (
    <tr>
      <td className="email-cell">
        <strong>{roleLabel(role.name)}</strong>
        {role.description && <small>{role.description}</small>}
      </td>
      <td><Tag variant={isSystem ? 'system' : 'custom'}>{isSystem ? 'System' : 'Custom'}</Tag></td>
      <td>
        <div className="permission-tags">
          {role.permissions.slice(0, 4).map((p) => (
            <span key={p} className="permission-tag">{permissionLabel(p)}</span>
          ))}
          {role.permissions.length > 4 && (
            <span className="permission-tag more">+{role.permissions.length - 4} more</span>
          )}
        </div>
      </td>
      <td>{role.assignedUserCount}</td>
      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
        <a
          className="button-secondary"
          href={`/app/roles/${encodeURIComponent(role.id)}?organization=${encodeURIComponent(organizationId)}`}
          style={{ marginRight: '0.5rem' }}
        >
          View
        </a>
        {canEdit && (
          <a
            className="button-secondary"
            href={`/app/roles/${encodeURIComponent(role.id)}/edit?organization=${encodeURIComponent(organizationId)}`}
            style={{ marginRight: '0.5rem' }}
          >
            Edit
          </a>
        )}
        {canDelete && !role.archivedAt && (
          <>
            <button
              type="button"
              className="button-danger"
              onClick={() => setDeleteOpen(true)}
              disabled={deleteBusy}
            >
              Delete
            </button>
            {deleteOpen && (
              <ConfirmDialog
                title={`Delete "${role.name}"?`}
                message="This role will be permanently deleted. This action cannot be undone. Make sure no users are assigned to this role."
                onConfirm={confirmDelete}
                onCancel={() => setDeleteOpen(false)}
                confirmLabel="Delete role"
                confirmVariant="danger"
                busy={deleteBusy}
                error={deleteError}
              />
            )}
          </>
        )}
        {!isSystem && (role.archivedAt ? (
          <>
            <button type="button" className="button-secondary" onClick={() => setArchiveOpen(true)}>Restore</button>
            {archiveOpen && (
              <ConfirmDialog
                title={`Restore "${role.name}"?`}
                message={<label>Reason<textarea value={reason} onChange={(event) => setReason(event.target.value)} required /></label>}
                confirmLabel="Restore role"
                busy={archiveBusy}
                error={archiveError}
                onConfirm={() => void changeArchive('restore')}
                onCancel={() => setArchiveOpen(false)}
              />
            )}
          </>
        ) : (
          <>
            <button type="button" className="button-secondary" onClick={() => setArchiveOpen(true)} disabled={role.assignedUserCount > 0}>Archive</button>
            {archiveOpen && (
              <ConfirmDialog
                title={`Archive "${role.name}"?`}
                message={<><p>Only an unassigned role can be archived. Its permissions and history are preserved.</p><label>Reason<textarea value={reason} onChange={(event) => setReason(event.target.value)} required /></label></>}
                confirmLabel="Archive role"
                confirmVariant="danger"
                busy={archiveBusy}
                error={archiveError}
                onConfirm={() => void changeArchive('archive')}
                onCancel={() => setArchiveOpen(false)}
              />
            )}
          </>
        ))}
        {!isSystem && !role.archivedAt && (
          <>
            <button type="button" className="button-secondary" onClick={() => setDuplicateOpen(true)}>Duplicate</button>
            {duplicateOpen && (
              <ConfirmDialog
                title={`Duplicate "${role.name}"?`}
                message={
                  <label>
                    New role name
                    <input value={duplicateName} onChange={(event) => setDuplicateName(event.target.value)} maxLength={120} required />
                  </label>
                }
                confirmLabel="Duplicate role"
                busy={duplicateBusy}
                error={duplicateError}
                onConfirm={() => void duplicateRole()}
                onCancel={() => setDuplicateOpen(false)}
              />
            )}
          </>
        )}
      </td>
    </tr>
  );
}
