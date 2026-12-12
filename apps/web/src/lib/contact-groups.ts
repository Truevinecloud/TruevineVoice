import { request } from './api';
import type { ContactPage } from './contacts';

export interface ContactGroup {
  readonly id: string;
  readonly name: string;
  readonly createdAt: string;
  /** Present when the API reports the group's last modification time. */
  readonly updatedAt?: string;
  readonly memberCount: number;
}

export function groupsPath(organizationId: string): string {
  return `/organizations/${encodeURIComponent(organizationId)}/contact-groups`;
}

export function groupPath(organizationId: string, groupId: string): string {
  return `${groupsPath(organizationId)}/${encodeURIComponent(groupId)}`;
}

export function listGroups(organizationId: string): Promise<readonly ContactGroup[]> {
  return request(groupsPath(organizationId));
}

export function createGroup(organizationId: string, name: string): Promise<ContactGroup> {
  return request(groupsPath(organizationId), { method: 'POST', body: { name } });
}

export function renameGroup(
  organizationId: string,
  groupId: string,
  name: string,
): Promise<ContactGroup> {
  return request(groupPath(organizationId, groupId), { method: 'PATCH', body: { name } });
}

export function deleteGroup(organizationId: string, groupId: string): Promise<unknown> {
  return request(groupPath(organizationId, groupId), { method: 'DELETE' });
}

export function setGroupMembership(
  organizationId: string,
  groupId: string,
  contactId: string,
  member: boolean,
): Promise<{ readonly member: boolean; readonly changed: boolean }> {
  return request(
    `${groupPath(organizationId, groupId)}/contacts/${encodeURIComponent(contactId)}`,
    {
      method: member ? 'POST' : 'DELETE',
    },
  );
}

export interface GroupMembersQuery {
  readonly cursor?: string;
  readonly search?: string;
  readonly limit?: number;
}

export function groupMembers(
  organizationId: string,
  groupId: string,
  query: GroupMembersQuery = {},
): Promise<ContactPage> {
  const params = new URLSearchParams({ limit: String(query.limit ?? 50) });
  if (query.cursor) params.set('cursor', query.cursor);
  if (query.search?.trim()) params.set('search', query.search.trim());
  return request(`${groupPath(organizationId, groupId)}/contacts?${params}`);
}

/**
 * Directory search over the groups the API returned. The groups endpoint is
 * not filtered server-side, so matching happens here on the group name,
 * case-insensitively; the caller paginates the result. Pure and exported so
 * the 10,000-group scenario is measured against the real implementation.
 */
export function filterGroups(
  groups: readonly ContactGroup[],
  query: string,
): readonly ContactGroup[] {
  const text = query.trim().toLocaleLowerCase('en-US');
  if (!text) return groups;
  return groups.filter((group) => group.name.toLocaleLowerCase('en-US').includes(text));
}

/** The slice rule behind the directory's "showing X of Y" pagination. */
export function pageOfGroups(
  groups: readonly ContactGroup[],
  visibleCount: number,
): readonly ContactGroup[] {
  return groups.slice(0, Math.max(0, visibleCount));
}
