'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter, useParams, useSearchParams } from 'next/navigation';

import { ApiError, ensureCsrfToken, request } from '../../../../../lib/api';
import type { Me, MembershipSummary } from '../../../../../lib/session';
import { selectMembership } from '../../../../../lib/organization-context';
import { hasPermission } from '../../../../../lib/permissions';
import { ORGANIZATION_ROLE_PERMISSIONS, type OrganizationRole, isCustomDelegablePermission } from '@truevine/auth/client';
import { ROLE_CATEGORIES } from '../../role-categories';
import type { Role } from '../../../../../lib/role-types';
import { PageHeader, SectionCard, Button, Input, Textarea, ConfirmDialog } from '../../../AppUI';

function permissionLabel(permission: string): string {
  return permission
    .replace(/_/g, ' ')
    .replace(/:/g, ' / ')
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export default function EditRolePage() {
  const router = useRouter();
  const params = useParams();
  const searchParams = useSearchParams();
  const roleId = params.roleId as string;
  const organizationId = searchParams.get('organization') ?? '';

  const [membership, setMembership] = useState<MembershipSummary | null>(null);
  const [role, setRole] = useState<Role | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [permissions, setPermissions] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [delegablePermissions, setDelegablePermissions] = useState<string[]>([]);

  useEffect(() => {
    async function load() {
      try {
        setLoading(true);
        const me = await request<Me>('/me');
        const mem = selectMembership(me.memberships, organizationId);
        if (!mem) {
          router.push('/app');
          return;
        }
        setMembership(mem);

        if (!hasPermission(mem, 'organization:update')) {
          setError('You do not have permission to edit roles in this organization.');
          setLoading(false);
          return;
        }

        const actorPermissions = ORGANIZATION_ROLE_PERMISSIONS[mem.role as OrganizationRole] ?? [];
        const allActorPermissions = [...new Set([...actorPermissions, ...(mem.permissions ?? [])])];
        setDelegablePermissions(allActorPermissions.filter((permission) => isCustomDelegablePermission(permission as Parameters<typeof isCustomDelegablePermission>[0])));

        const roleData = await request<Role>(`/organizations/${encodeURIComponent(organizationId)}/roles/${encodeURIComponent(roleId)}`);
        if (!roleData || roleData.type === 'SYSTEM') {
          router.push(`/app/roles?organization=${encodeURIComponent(organizationId)}`);
          return;
        }
        setRole(roleData);
        setName(roleData.name);
        setDescription(roleData.description ?? '');
        setPermissions([...roleData.permissions]);
      } catch {
        setError('Failed to load role.');
      } finally {
        setLoading(false);
      }
    }
    load();
  }, [organizationId, roleId, router]);

  const visibleCategories = useMemo(() => {
    const q = query.trim().toLowerCase();
    return ROLE_CATEGORIES.map((category) => {
      const available = category.permissions.filter((p) => delegablePermissions.includes(p));
      const filtered = q
        ? available.filter((p) => permissionLabel(p).toLowerCase().includes(q) || category.label.toLowerCase().includes(q))
        : available;
      return { ...category, available, filtered };
    }).filter((c) => c.available.length > 0);
  }, [delegablePermissions, query]);

  function togglePermission(permission: string) {
    setPermissions((prev) => prev.includes(permission) ? prev.filter((p) => p !== permission) : [...prev, permission]);
  }
  function selectCategory(categoryPermissions: readonly string[]) {
    setPermissions((prev) => [...new Set([...prev, ...categoryPermissions.filter((p) => delegablePermissions.includes(p))])]);
  }
  function clearCategory(categoryPermissions: readonly string[]) {
    setPermissions((prev) => prev.filter((p) => !categoryPermissions.includes(p)));
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setBusy(true);

    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('Role name is required.');
      setBusy(false);
      return;
    }
    if (trimmedName.length > 120) {
      setError('Role name must be 120 characters or fewer.');
      setBusy(false);
      return;
    }

    try {
      await ensureCsrfToken();
      await request(`/organizations/${encodeURIComponent(organizationId)}/roles/${encodeURIComponent(roleId)}`, {
        method: 'PATCH',
        body: { name: trimmedName, description: description.trim() || null, permissions },
      });
      router.push(`/app/roles/${encodeURIComponent(roleId)}?organization=${encodeURIComponent(organizationId)}`);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'role_name_conflict') {
        setError('A role with this name already exists.');
      } else if (err instanceof ApiError && err.isForbidden) {
        setError('You do not have permission to edit this role.');
      } else {
        setError(err instanceof ApiError ? err.message : 'Failed to update role. Please try again.');
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    setError('');
    setDeleteBusy(true);
    try {
      await ensureCsrfToken();
      await request(`/organizations/${encodeURIComponent(organizationId)}/roles/${encodeURIComponent(roleId)}`, {
        method: 'DELETE',
      });
      router.push(`/app/roles?organization=${encodeURIComponent(organizationId)}`);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'role_assigned') {
        setDeleteError('Cannot delete a role that is assigned to users. Unassign users first.');
      } else if (err instanceof ApiError && err.isForbidden) {
        setDeleteError('You do not have permission to delete this role.');
      } else {
        setDeleteError(err instanceof ApiError ? err.message : 'Failed to delete role. Please try again.');
      }
    } finally {
      setDeleteBusy(false);
    }
  }

  if (loading) {
    return (
      <>
        <PageHeader title="Edit Role" />
        <p className="notice" role="status">Loading...</p>
      </>
    );
  }

  if (error && !role) {
    return (
      <>
        <PageHeader title="Edit Role" />
        <p className="notice notice-error" role="alert">{error}</p>
      </>
    );
  }

  if (!membership || !role) return null;

  return (
    <>
      <PageHeader
        title="Edit Role"
        eyebrow={membership.organizationName}
        description={`Update the name, description, and permissions for "${role.name}".`}
      />
      {error && <p className="notice notice-error" role="alert">{error}</p>}
      <form onSubmit={handleSubmit} className="role-builder">
        <div className="role-builder__main">
          <SectionCard title="Basic information">
            <div className="field">
              <label htmlFor="name">Role name <span className="required">*</span></label>
              <Input id="name" type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Content Manager" maxLength={120} required disabled={busy} />
              <p className="field-hint">A unique name for this role within your organization.</p>
            </div>
            <div className="field">
              <label htmlFor="description">Description</label>
              <Textarea id="description" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What is this role for? Who should be assigned to it?" rows={3} disabled={busy} />
            </div>
          </SectionCard>

          <SectionCard title="Permissions" description="Select only permissions you can delegate.">
            <div className="role-permissions-toolbar">
              <label className="field role-permissions-search" htmlFor="permission-search">
                <span className="visually-hidden">Search permissions</span>
                <Input id="permission-search" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search permissions..." disabled={busy} />
              </label>
              <p className="field-hint">{permissions.length} selected</p>
            </div>
            {delegablePermissions.length === 0 && <p className="notice">You currently hold no delegable permissions.</p>}
            {visibleCategories.map((category) => (
              <PermissionCategory
                key={category.key}
                label={category.label}
                availablePermissions={category.available}
                visiblePermissions={category.filtered}
                permissions={permissions}
                onToggle={togglePermission}
                onSelectAll={() => selectCategory(category.available)}
                onClearAll={() => clearCategory(category.available)}
                disabled={busy}
              />
            ))}
            {query.trim() && visibleCategories.every((c) => c.filtered.length === 0) && (
              <p className="field-hint">No permissions match &ldquo;{query.trim()}&rdquo;.</p>
            )}
          </SectionCard>
        </div>

        <aside className="role-builder__summary">
          <SectionCard title="Role summary">
            <dl className="role-summary">
              <div><dt>Name</dt><dd>{name.trim() || 'Untitled role'}</dd></div>
              <div><dt>Permissions</dt><dd>{permissions.length}</dd></div>
            </dl>
            <div className="role-summary__permissions">
              {permissions.length === 0 ? (
                <p className="field-hint">No permissions selected yet.</p>
              ) : (
                <ul className="role-summary__list">
                  {permissions.map((p) => <li key={p}><span className="permission-tag">{permissionLabel(p)}</span></li>)}
                </ul>
              )}
            </div>
            <div className="button-row" style={{ marginTop: '1rem' }}>
              <Button type="submit" variant="primary" disabled={busy}>{busy ? 'Saving...' : 'Save changes'}</Button>
              <Button type="button" variant="secondary" onClick={() => router.back()} disabled={busy}>Cancel</Button>
            </div>
            <div style={{ marginTop: '1rem', borderTop: '1px solid var(--border, #e6eeea)', paddingTop: '1rem' }}>
              <Button type="button" variant="danger" onClick={() => setDeleteOpen(true)} disabled={deleteBusy}>
                {deleteBusy ? 'Deleting...' : 'Delete role'}
              </Button>
            </div>
          </SectionCard>
        </aside>
      </form>

      {deleteOpen && (
        <ConfirmDialog
          title={`Delete "${role.name}"?`}
          message="This role will be permanently deleted. This action cannot be undone. Make sure no users are assigned to this role."
          onConfirm={handleDelete}
          onCancel={() => setDeleteOpen(false)}
          confirmLabel="Delete role"
          confirmVariant="danger"
          busy={deleteBusy}
          error={deleteError}
        />
      )}
    </>
  );
}

function PermissionCategory({
  label,
  availablePermissions,
  visiblePermissions,
  permissions,
  onToggle,
  onSelectAll,
  onClearAll,
  disabled,
}: {
  readonly label: string;
  readonly availablePermissions: readonly string[];
  readonly visiblePermissions: readonly string[];
  readonly permissions: readonly string[];
  readonly onToggle: (permission: string) => void;
  readonly onSelectAll: () => void;
  readonly onClearAll: () => void;
  readonly disabled: boolean;
}) {
  if (visiblePermissions.length === 0) return null;
  const selectedCount = availablePermissions.filter((p) => permissions.includes(p)).length;
  const allSelected = selectedCount === availablePermissions.length;
  const isPartial = selectedCount > 0 && !allSelected;
  return (
    <fieldset className="permission-category" disabled={disabled}>
      <legend className="permission-category__legend">
        <label className="permission-category__select-all">
          <input
            type="checkbox"
            checked={allSelected}
            ref={(el) => { if (el) el.indeterminate = isPartial; }}
            onChange={(e) => (e.target.checked ? onSelectAll() : onClearAll())}
            disabled={disabled}
            aria-label={`Select all ${label} permissions`}
            aria-checked={isPartial ? 'mixed' : allSelected ? 'true' : 'false'}
          />
          <span className="permission-category__name">{label}</span>
        </label>
        <span className="permission-category__count">{selectedCount}/{availablePermissions.length}</span>
      </legend>
      <div className="permission-list">
        {visiblePermissions.map((permission) => (
          <label key={permission} className="permission-item">
            <input type="checkbox" checked={permissions.includes(permission)} onChange={() => onToggle(permission)} disabled={disabled} />
            <span className="permission-name">{permissionLabel(permission)}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}






