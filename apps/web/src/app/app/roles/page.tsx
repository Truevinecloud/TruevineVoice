import { OrganizationAccessDenied } from '../AppUI';
import { selectMembership } from '../../../lib/organization-context';
import { redirect } from 'next/navigation';
import { fetchRoles, fetchOrganizationMembers } from '../../../lib/org-api';
import { currentSession, hasPermission } from '../../../lib/session';
import { PageHeader, SectionCard, Tag } from '../AppUI';
import { RoleRow } from './RoleRow';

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

export default async function RolesPage({
  searchParams,
}: {
  readonly searchParams: Promise<{ readonly organization?: string | string[]; readonly status?: string }>;
}): Promise<React.JSX.Element> {
  const session = await currentSession();
  if (!session.ok) redirect('/sign-in');

  const params = await searchParams;
  const membership = selectMembership(session.me.memberships, params.organization);
  if (!membership) return <OrganizationAccessDenied />;

  if (!hasPermission(membership, 'organization:update')) {
    return (
      <>
        <PageHeader title="Roles & Permissions" />
        <p className="notice notice-error">You do not have permission to manage roles in this organization.</p>
      </>
    );
  }

  const status = params.status === 'archived' || params.status === 'all' ? params.status : 'active';
  const roles = await fetchRoles(membership.organizationId, status);
  const members = await fetchOrganizationMembers(membership.organizationId);

  if (roles === null || members === null) {
    return (
      <>
        <PageHeader title="Roles & Permissions" eyebrow={membership.organizationName} />
        <p className="notice notice-error" role="alert">Roles could not be loaded. Check your connection and try again.</p>
        <p><a className="button-secondary" href={`/app/roles?organization=${encodeURIComponent(membership.organizationId)}`}>Retry</a></p>
      </>
    );
  }

  const canCreate = hasPermission(membership, 'organization:update');

  return (
    <>
      <PageHeader
        title="Roles & Permissions"
        eyebrow={membership.organizationName}
        description="Manage built-in system roles and custom roles for this organization. Permissions and access are enforced by the server."
        actions={
          canCreate && (
            <a
              className="button-primary"
              href={`/app/roles/create?organization=${encodeURIComponent(membership.organizationId)}`}
            >
              Create custom role
            </a>
          )
        }
      />
      <p className="field-hint">
        <a href={`/app/roles?organization=${encodeURIComponent(membership.organizationId)}&status=active`}>Active</a>
        {' · '}
        <a href={`/app/roles?organization=${encodeURIComponent(membership.organizationId)}&status=archived`}>Archived</a>
        {' · '}
        <a href={`/app/roles?organization=${encodeURIComponent(membership.organizationId)}&status=all`}>All</a>
      </p>
      <SectionCard
        title="Custom Roles"
        description={`${roles.custom.length} custom role${roles.custom.length === 1 ? '' : 's'} defined in this organization.`}
      >
        {roles.custom.length === 0 ? (
          <div className="empty-state">
            <p>No custom roles yet.</p>
            {canCreate && (
              <a className="button-primary" href={`/app/roles/create?organization=${encodeURIComponent(membership.organizationId)}`}>
                Create your first role
              </a>
            )}
          </div>
        ) : (
          <div className="table-wrap">
            <table className="table roles-table">
              <thead>
                <tr>
                  <th scope="col" className="col-name">Name</th>
                  <th scope="col" className="col-type">Type</th>
                  <th scope="col" className="col-perms">Permissions</th>
                  <th scope="col" className="col-assigned">Assigned</th>
                  <th scope="col">
                    <span className="visually-hidden">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {roles.custom.map((role) => (
                  <RoleRow
                    key={role.id}
                    role={role}
                    organizationId={membership.organizationId}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>

      <SectionCard
        title="System Roles"
        description="Built-in roles provided by Truevine Voice. These cannot be modified or deleted."
      >
        <div className="table-wrap">
          <table className="table roles-table">
            <thead>
              <tr>
                <th scope="col" className="col-name">Name</th>
                <th scope="col" className="col-type">Type</th>
                <th scope="col" className="col-perms">Permissions</th>
                <th scope="col" className="col-assigned">Assigned</th>
              </tr>
            </thead>
            <tbody>
              {roles.system.map((role) => (
                <tr key={role.id}>
                  <td className="email-cell">
                    <strong>{roleLabel(role.name)}</strong>
                    {role.description && <small>{role.description}</small>}
                  </td>
                  <td><Tag variant="system">System</Tag></td>
                  <td>
                    <div className="permission-tags">
                      {role.permissions.slice(0, 6).map((p) => (
                        <span key={p} className="permission-tag">{permissionLabel(p)}</span>
                      ))}
                      {role.permissions.length > 6 && (
                        <span className="permission-tag more">+{role.permissions.length - 6} more</span>
                      )}
                    </div>
                  </td>
                  <td>
                    {members.filter((m) => m.role === role.id).length}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </SectionCard>
    </>
  );
}

