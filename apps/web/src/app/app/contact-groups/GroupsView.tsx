'use client';

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { ApiError, messageFor, request } from '../../../lib/api';
import {
  createGroup,
  deleteGroup,
  filterGroups,
  groupMembers,
  groupPath,
  listGroups,
  pageOfGroups,
  renameGroup,
  setGroupMembership,
  type ContactGroup,
} from '../../../lib/contact-groups';
import { searchContacts, type Contact, type ContactPage } from '../../../lib/contacts';
import { formatDateTime } from '../../../lib/datetime';
import { ConfirmDialog, EmptyState, SectionCard, StatusBadge } from '../AppUI';
import {
  ActionsMenu,
  ContactAvatar,
  ContactIcon,
  DialogShell,
  DrawerShell,
  type ContactMenuItem,
} from '../contacts/contact-overlays';

type MembersState = ContactPage & { readonly requestToken: number };
const emptyMembers: MembersState = { items: [], nextCursor: null, requestToken: 0 };
// Monotonically increasing across mounts so a slow earlier response can
// never overwrite a newer members request (see loadMembers).
let memberRequestSequence = 0;
const PAGE_SIZES = [25, 50, 100] as const;

type Mode = 'create' | 'edit' | 'view' | 'delete' | null;

function groupInitials(name: string): string {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]!.toUpperCase())
    .join('');
  return initials || '?';
}

export function GroupsView({
  organizationId,
  organizationName,
  canCreate,
  canUpdate,
}: {
  readonly organizationId: string;
  readonly organizationName: string;
  readonly canCreate: boolean;
  readonly canUpdate: boolean;
}) {
  const [groups, setGroups] = useState<readonly ContactGroup[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [recovery, setRecovery] = useState<'sign-in' | 'terms' | null>(null);
  const [success, setSuccess] = useState('');
  const [query, setQuery] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [pageSize, setPageSize] = useState<number>(50);
  const [visibleCount, setVisibleCount] = useState(50);

  const [mode, setMode] = useState<Mode>(null);
  const [selected, setSelected] = useState<ContactGroup | null>(null);
  const [nameValue, setNameValue] = useState('');
  const [nameError, setNameError] = useState('');
  const [formInitial, setFormInitial] = useState('');
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [returnToView, setReturnToView] = useState(false);

  const [members, setMembers] = useState<MembersState>(emptyMembers);
  const [memberQuery, setMemberQuery] = useState('');
  const [appliedMemberSearch, setAppliedMemberSearch] = useState('');
  const [candidates, setCandidates] = useState<readonly Contact[]>([]);
  const [candidateIds, setCandidateIds] = useState<readonly string[]>([]);
  const [candidatesTruncated, setCandidatesTruncated] = useState(false);
  const [candidateSearched, setCandidateSearched] = useState(false);

  const generation = useRef(0);
  const mounted = useRef(false);
  const mutation = useRef(false);
  const appliedSearchRef = useRef('');

  function failure(value: unknown) {
    setError(messageFor(value));
    setRecovery(
      value instanceof ApiError && value.isUnauthenticated
        ? 'sign-in'
        : value instanceof ApiError && value.code === 'terms_acceptance_required'
          ? 'terms'
          : null,
    );
  }

  function clearNotices() {
    setError('');
    setSuccess('');
    setRecovery(null);
  }

  async function loadDirectory() {
    const version = ++generation.current;
    setLoading(true);
    try {
      const result = await listGroups(organizationId);
      if (!mounted.current || generation.current !== version) return;
      setGroups(result);
    } catch (value) {
      if (mounted.current && generation.current === version) failure(value);
    } finally {
      if (mounted.current && generation.current === version) setLoading(false);
    }
  }

  useEffect(() => {
    mounted.current = true;
    const version = ++generation.current;
    listGroups(organizationId)
      .then((result) => {
        if (mounted.current && generation.current === version) setGroups(result);
      })
      .catch((value: unknown) => {
        if (mounted.current && generation.current === version) failure(value);
      })
      .finally(() => {
        if (mounted.current && generation.current === version) setLoading(false);
      });
    return () => {
      mounted.current = false;
    };
  }, [organizationId]);

  // Debounced directory search, matching the contacts directory: typing
  // becomes the applied search after a short pause.
  useEffect(() => {
    if (query.trim() === appliedSearchRef.current) return;
    const timer = setTimeout(() => {
      appliedSearchRef.current = query.trim();
      setAppliedSearch(query.trim());
      setVisibleCount(pageSize);
    }, 300);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  const filtered = useMemo(() => filterGroups(groups, appliedSearch), [groups, appliedSearch]);
  const visible = pageOfGroups(filtered, visibleCount);
  const showUpdated = groups.some((group) => group.updatedAt);
  const totalMemberships = groups.reduce((sum, group) => sum + group.memberCount, 0);
  const emptyGroups = groups.filter((group) => group.memberCount === 0).length;

  async function loadMembers(groupId: string, search: string, cursor?: string) {
    const token = ++memberRequestSequence;
    const page = await groupMembers(organizationId, groupId, {
      cursor,
      search: search || undefined,
    });
    setMembers((previous) => {
      if (previous.requestToken > token) return previous;
      return cursor
        ? {
            ...page,
            requestToken: token,
            items: [
              ...new Map(
                [...previous.items, ...page.items].map((contact) => [contact.id, contact]),
              ).values(),
            ],
          }
        : { ...page, requestToken: token };
    });
  }

  async function refreshGroup(groupId: string) {
    const [all, group] = await Promise.all([
      listGroups(organizationId),
      request<ContactGroup>(groupPath(organizationId, groupId)),
    ]);
    if (!mounted.current) return;
    setGroups(all);
    setSelected(group);
    await loadMembers(group.id, appliedMemberSearch);
  }

  function openView(group: ContactGroup) {
    setReturnToView(false);
    setSelected(group);
    setMode('view');
    setConfirmDiscard(false);
    setMemberQuery('');
    setAppliedMemberSearch('');
    setCandidates([]);
    setCandidateIds([]);
    setCandidatesTruncated(false);
    setCandidateSearched(false);
    clearNotices();
    void (async () => {
      setBusy(true);
      try {
        const [fresh] = await Promise.all([
          request<ContactGroup>(groupPath(organizationId, group.id)),
          loadMembers(group.id, ''),
        ]);
        setSelected((previous) => (previous?.id === group.id ? fresh : previous));
      } catch (value) {
        failure(value);
      } finally {
        setBusy(false);
      }
    })();
  }

  function openCreate() {
    setReturnToView(false);
    setSelected(null);
    setNameValue('');
    setNameError('');
    setFormInitial('');
    setConfirmDiscard(false);
    setMode('create');
    clearNotices();
  }

  function openEdit(group: ContactGroup, fromDrawer: boolean) {
    setReturnToView(fromDrawer);
    setSelected(group);
    setNameValue(group.name);
    setNameError('');
    setFormInitial(group.name);
    setConfirmDiscard(false);
    setMode('edit');
    clearNotices();
  }

  function openDelete(group: ContactGroup, fromDrawer: boolean) {
    setReturnToView(fromDrawer);
    setSelected(group);
    setConfirmDiscard(false);
    setMode('delete');
    clearNotices();
  }

  function closeOverlay() {
    const backToView = (mode === 'edit' || mode === 'delete') && returnToView;
    setMode(backToView ? 'view' : null);
    setConfirmDiscard(false);
    setError('');
    setRecovery(null);
    if (!backToView) setSelected(null);
  }

  function requestCloseForm() {
    if ((mode === 'create' || mode === 'edit') && nameValue !== formInitial) {
      setConfirmDiscard(true);
      return;
    }
    closeOverlay();
  }

  function menuItems(group: ContactGroup): readonly ContactMenuItem[] {
    const items: ContactMenuItem[] = [
      { key: 'view', label: 'View group', icon: 'eye', onSelect: () => openView(group) },
    ];
    if (canUpdate) {
      items.push(
        {
          key: 'edit',
          label: 'Edit group',
          icon: 'pencil',
          onSelect: () => openEdit(group, false),
        },
        {
          key: 'members',
          label: 'Manage members',
          icon: 'plus',
          onSelect: () => openView(group),
        },
        {
          key: 'delete',
          label: 'Delete group',
          icon: 'trash',
          danger: true,
          onSelect: () => openDelete(group, false),
        },
      );
    }
    return items;
  }

  function validateName(value: string): string {
    const name = value.trim().replace(/\s+/g, ' ');
    if (!name) return 'Group name is required.';
    if (
      [...name].some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)
    )
      return 'Group name contains unsupported characters.';
    if (name.length > 120) return 'Group name must be 1 to 120 characters.';
    return '';
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (mutation.current || !mode) return;
    const problem = validateName(nameValue);
    if (problem) {
      setNameError(problem);
      return;
    }
    const name = nameValue.trim().replace(/\s+/g, ' ');
    if (mode === 'edit' && selected && name === selected.name) {
      closeOverlay();
      return;
    }
    mutation.current = true;
    setBusy(true);
    setNameError('');
    clearNotices();
    const fromDrawer = returnToView;
    try {
      if (mode === 'create') {
        await createGroup(organizationId, name);
        setQuery('');
        appliedSearchRef.current = '';
        setAppliedSearch('');
        setVisibleCount(pageSize);
        setMode(null);
        setSelected(null);
        setSuccess('Group created.');
        await loadDirectory();
      } else if (mode === 'edit' && selected) {
        const updated = await renameGroup(organizationId, selected.id, name);
        setSelected(updated);
        setMode(fromDrawer ? 'view' : null);
        if (!fromDrawer) setSelected(null);
        setSuccess('Group renamed.');
        await loadDirectory();
        if (mounted.current && fromDrawer) await loadMembers(updated.id, appliedMemberSearch);
      }
    } catch (value) {
      if (mounted.current) failure(value);
    } finally {
      mutation.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  async function removeGroup() {
    if (!selected || mutation.current) return;
    mutation.current = true;
    setBusy(true);
    clearNotices();
    try {
      await deleteGroup(organizationId, selected.id);
      setMode(null);
      setSelected(null);
      setMembers(emptyMembers);
      setCandidates([]);
      setCandidateIds([]);
      setCandidateSearched(false);
      setSuccess('Group deleted. Contacts were kept.');
      await loadDirectory();
    } catch (value) {
      if (mounted.current) failure(value);
    } finally {
      mutation.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  async function removeMember(contact: Contact) {
    if (!selected || mutation.current) return;
    mutation.current = true;
    setBusy(true);
    clearNotices();
    try {
      const result = await setGroupMembership(organizationId, selected.id, contact.id, false);
      await refreshGroup(selected.id);
      setSuccess(
        result.changed
          ? 'Contact removed from group. The contact was kept.'
          : 'Contact is already outside this group.',
      );
    } catch (value) {
      if (mounted.current) failure(value);
    } finally {
      mutation.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  async function addSelected() {
    if (!selected || mutation.current || candidateIds.length === 0) return;
    mutation.current = true;
    setBusy(true);
    clearNotices();
    let added = 0;
    try {
      for (const contactId of candidateIds) {
        const result = await setGroupMembership(organizationId, selected.id, contactId, true);
        if (result.changed) added += 1;
      }
      setCandidateIds([]);
      await refreshGroup(selected.id);
      setSuccess(
        added === 1 ? 'Added 1 contact to the group.' : `Added ${added} contacts to the group.`,
      );
    } catch (value) {
      if (mounted.current) {
        failure(value);
        void refreshGroup(selected.id).catch(() => undefined);
      }
    } finally {
      mutation.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  async function searchCandidates(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || mutation.current) return;
    const text = String(new FormData(event.currentTarget).get('search') ?? '');
    mutation.current = true;
    setBusy(true);
    clearNotices();
    try {
      const result = await searchContacts(organizationId, text);
      if (!mounted.current) return;
      setCandidates(result.items);
      setCandidatesTruncated(result.truncated);
      setCandidateSearched(true);
      setCandidateIds([]);
    } catch (value) {
      if (mounted.current) failure(value);
    } finally {
      mutation.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  async function applyMemberSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;
    const text = memberQuery.trim();
    setAppliedMemberSearch(text);
    setBusy(true);
    clearNotices();
    try {
      await loadMembers(selected.id, text);
    } catch (value) {
      if (mounted.current) failure(value);
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  function alreadyMember(contact: Contact): boolean {
    if (!selected) return false;
    return (
      members.items.some((entry) => entry.id === contact.id) ||
      (contact.groups?.some((group) => group.id === selected.id) ?? false)
    );
  }

  function toggleCandidate(contactId: string, checked: boolean) {
    setCandidateIds((previous) =>
      checked
        ? [...new Set([...previous, contactId])]
        : previous.filter((entry) => entry !== contactId),
    );
  }

  function clearDirectorySearch() {
    setQuery('');
    appliedSearchRef.current = '';
    setAppliedSearch('');
    setVisibleCount(pageSize);
  }

  const recoveryLinks = (
    <>
      {recovery === 'sign-in' && <a href="/sign-in?reason=session-ended">Sign in again</a>}
      {recovery === 'terms' && <a href="/accept-terms">Review terms</a>}
    </>
  );
  const columnCount = showUpdated ? 5 : 4;

  return (
    <>
      <header className="contacts-page-header">
        <div>
          <p className="app-page-eyebrow">{organizationName}</p>
          <h1>Contact groups</h1>
          <p className="contacts-page-header__description">
            Build and maintain reusable audiences from your contacts. Membership never grants
            consent or changes suppression.
          </p>
        </div>
        <div className="contacts-page-header__actions">
          <a
            className="button-secondary"
            href={`/app/contacts?organization=${encodeURIComponent(organizationId)}`}
          >
            View contacts
          </a>
          <button
            type="button"
            className="button-secondary"
            disabled={loading || busy}
            onClick={() => {
              clearNotices();
              void loadDirectory();
            }}
          >
            <ContactIcon name="refresh" size={15} /> Refresh groups
          </button>
          {canCreate && (
            <button
              type="button"
              className="button-primary"
              disabled={loading || busy}
              onClick={openCreate}
            >
              <ContactIcon name="plus" /> Create group
            </button>
          )}
        </div>
      </header>

      {!loading && (
        <dl className="contact-metrics contact-metrics--three" aria-label="Group summary">
          <div>
            <dt aria-label="Total groups">
              <span className="contact-metrics__label--full" aria-hidden="true">
                Total groups
              </span>
              <span className="contact-metrics__label--short" aria-hidden="true">
                Groups
              </span>
            </dt>
            <dd>{groups.length}</dd>
          </div>
          <div>
            <dt aria-label="Group memberships">
              <span className="contact-metrics__label--full" aria-hidden="true">
                Group memberships
              </span>
              <span className="contact-metrics__label--short" aria-hidden="true">
                Members
              </span>
            </dt>
            <dd>{totalMemberships}</dd>
          </div>
          <div>
            <dt aria-label="Empty groups">
              <span className="contact-metrics__label--full" aria-hidden="true">
                Empty groups
              </span>
              <span className="contact-metrics__label--short" aria-hidden="true">
                Empty
              </span>
            </dt>
            <dd>{emptyGroups}</dd>
          </div>
        </dl>
      )}

      {error && mode === null && (
        <p className="notice notice-error" role="alert">
          {error} {recoveryLinks}{' '}
          <button
            type="button"
            className="button-secondary"
            disabled={loading || busy}
            onClick={() => {
              clearNotices();
              void loadDirectory();
            }}
          >
            Try again
          </button>
        </p>
      )}
      {success && mode === null && (
        <p className="notice notice-success" role="status">
          {success}
        </p>
      )}

      <SectionCard>
        <form
          className="contacts-toolbar"
          onSubmit={(event) => {
            event.preventDefault();
            appliedSearchRef.current = query.trim();
            setAppliedSearch(query.trim());
            setVisibleCount(pageSize);
          }}
        >
          <div className="field contacts-search">
            <label htmlFor="group-search">Search groups</label>
            <div className="contacts-search__wrap">
              <ContactIcon name="search" size={17} />
              <input
                id="group-search"
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Group name"
                disabled={loading || busy}
              />
              {query && (
                <button
                  type="button"
                  className="contact-icon-button contacts-search__clear"
                  aria-label="Clear search"
                  disabled={loading || busy}
                  onClick={clearDirectorySearch}
                >
                  <ContactIcon name="x" size={15} />
                </button>
              )}
            </div>
          </div>
          <button className="button-secondary" disabled={loading || busy}>
            Search
          </button>
          <div className="field contacts-page-size">
            <label htmlFor="group-page-size">Per page</label>
            <select
              id="group-page-size"
              value={pageSize}
              disabled={loading || busy}
              onChange={(event) => {
                const size = Number(event.target.value);
                setPageSize(size);
                setVisibleCount(size);
              }}
            >
              {PAGE_SIZES.map((size) => (
                <option key={size} value={size}>
                  {size}
                </option>
              ))}
            </select>
          </div>
        </form>
      </SectionCard>

      {!loading && !error && groups.length === 0 && (
        <SectionCard>
          <EmptyState
            title="No groups yet"
            action={
              canCreate ? (
                <button type="button" className="button-primary" onClick={openCreate}>
                  <ContactIcon name="plus" /> Create group
                </button>
              ) : undefined
            }
          >
            Create a group to organize contacts for campaign audiences.
          </EmptyState>
        </SectionCard>
      )}
      {!loading && groups.length > 0 && filtered.length === 0 && (
        <SectionCard>
          <EmptyState
            title="No groups match your search"
            action={
              <button type="button" className="button-secondary" onClick={clearDirectorySearch}>
                Clear search
              </button>
            }
          >
            Try a different group name.
          </EmptyState>
        </SectionCard>
      )}
      {!loading && visible.length > 0 && (
        <p className="contacts-summary" role="status">
          Showing {visible.length} of {filtered.length} group{filtered.length === 1 ? '' : 's'}
          {appliedSearch ? ` matching “${appliedSearch}”` : ''}.
        </p>
      )}

      <div className="contacts-list" aria-busy={loading}>
        {(visible.length > 0 || loading) && (
          <table className="table contacts-table groups-table">
            <caption className="visually-hidden">Contact groups in {organizationName}</caption>
            <thead>
              <tr>
                <th scope="col">Group</th>
                <th scope="col">Contacts</th>
                <th scope="col">Created</th>
                {showUpdated && <th scope="col">Updated</th>}
                <th scope="col">
                  <span className="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {loading && visible.length === 0
                ? Array.from({ length: 5 }, (_, index) => (
                    <tr key={`skeleton-${index}`} aria-hidden="true">
                      {Array.from({ length: columnCount }, (_, cell) => (
                        <td key={cell}>
                          <span className="contact-skeleton" />
                        </td>
                      ))}
                    </tr>
                  ))
                : visible.map((group) => (
                    <tr key={group.id}>
                      <td data-label="Group">
                        <span className="contact-cell-name">
                          <span className="contact-avatar" aria-hidden="true">
                            {groupInitials(group.name)}
                          </span>
                          <span className="contact-cell-text" title={group.name}>
                            {group.name}
                          </span>
                        </span>
                      </td>
                      <td data-label="Contacts" className="contact-nowwrap">
                        <StatusBadge tone={group.memberCount === 0 ? 'warning' : 'neutral'}>
                          {group.memberCount} contact{group.memberCount === 1 ? '' : 's'}
                        </StatusBadge>
                      </td>
                      <td data-label="Created" className="contact-nowwrap">
                        {formatDateTime(group.createdAt)}
                      </td>
                      {showUpdated && (
                        <td data-label="Updated" className="contact-nowwrap">
                          {group.updatedAt ? formatDateTime(group.updatedAt) : '—'}
                        </td>
                      )}
                      <td data-label="Actions">
                        <ActionsMenu label={`Actions for ${group.name}`} items={menuItems(group)} />
                      </td>
                    </tr>
                  ))}
            </tbody>
          </table>
        )}
      </div>
      {visible.length < filtered.length && (
        <button
          type="button"
          className="button-secondary"
          disabled={loading || busy}
          onClick={() => setVisibleCount((count) => count + pageSize)}
        >
          Load more groups
        </button>
      )}

      {(mode === 'create' || mode === 'edit') && (
        <DialogShell
          title={mode === 'create' ? 'Create group' : 'Edit group'}
          description={
            mode === 'create'
              ? 'Name a reusable audience. You can add contacts to it right after creating it.'
              : 'Rename this group. Its contacts and membership stay exactly as they are.'
          }
          onClose={requestCloseForm}
          labelledBy="group-editor"
        >
          {error && (
            <p className="notice notice-error" role="alert">
              {error} {recoveryLinks}
            </p>
          )}
          {confirmDiscard && (
            <div className="notice notice-warning contact-discard" role="alert">
              <span>Discard your changes?</span>
              <span className="button-row">
                <button
                  type="button"
                  className="button-secondary button-danger"
                  onClick={closeOverlay}
                >
                  Discard changes
                </button>
                <button
                  type="button"
                  className="button-secondary"
                  onClick={() => setConfirmDiscard(false)}
                >
                  Keep editing
                </button>
              </span>
            </div>
          )}
          <form className="contact-editor-form group-editor-form" onSubmit={save} noValidate>
            <div className="field">
              <label htmlFor="group-name">
                Group name{' '}
                <span className="required-mark" aria-hidden="true">
                  *
                </span>
              </label>
              <input
                id="group-name"
                name="name"
                required
                maxLength={120}
                value={nameValue}
                disabled={busy}
                autoComplete="off"
                aria-invalid={nameError ? true : undefined}
                aria-describedby={nameError ? 'group-name-error' : 'group-name-hint'}
                onChange={(event) => {
                  setNameValue(event.target.value);
                  if (nameError) setNameError('');
                }}
              />
              {nameError ? (
                <span className="field-hint" id="group-name-error" role="alert">
                  {nameError}
                </span>
              ) : (
                <span className="field-hint" id="group-name-hint">
                  Up to 120 characters. Names are unique in this organization, ignoring case.
                </span>
              )}
            </div>
            <div className="button-row contact-dialog__actions">
              <button
                type="button"
                className="button-secondary"
                disabled={busy}
                onClick={requestCloseForm}
              >
                Cancel
              </button>
              <button type="submit" className="button-primary" disabled={busy}>
                {busy ? 'Saving…' : mode === 'create' ? 'Create group' : 'Save changes'}
              </button>
            </div>
          </form>
        </DialogShell>
      )}

      {mode === 'view' && selected && (
        <DrawerShell
          title={`Group details for ${selected.name}`}
          onClose={closeOverlay}
          className="contact-drawer--group"
        >
          <div className="contact-drawer__header">
            <span className="contact-avatar" aria-hidden="true">
              {groupInitials(selected.name)}
            </span>
            <div className="contact-drawer__heading">
              <h2 id="group-details-title">{selected.name}</h2>
              <p>
                {selected.memberCount} contact{selected.memberCount === 1 ? '' : 's'}
              </p>
            </div>
            <button
              type="button"
              className="contact-icon-button"
              onClick={closeOverlay}
              aria-label="Close group details"
            >
              <ContactIcon name="x" />
            </button>
          </div>
          <div className="contact-drawer__body">
            {error && (
              <p className="notice notice-error" role="alert">
                {error} {recoveryLinks}
              </p>
            )}
            {success && (
              <p className="notice notice-success" role="status">
                {success}
              </p>
            )}
            <div className="button-row contact-drawer__actions">
              {canUpdate && (
                <button
                  type="button"
                  className="button-primary"
                  disabled={busy}
                  onClick={() => openEdit(selected, true)}
                >
                  <ContactIcon name="pencil" size={15} /> Edit group
                </button>
              )}
            </div>
            <section aria-labelledby="group-details-info-heading">
              <h3 id="group-details-info-heading">Group information</h3>
              <dl className="contact-details-list">
                <div>
                  <dt>Group name</dt>
                  <dd>{selected.name}</dd>
                </div>
                <div>
                  <dt>Contacts</dt>
                  <dd>
                    {selected.memberCount} contact{selected.memberCount === 1 ? '' : 's'}
                  </dd>
                </div>
                <div>
                  <dt>Created</dt>
                  <dd>{formatDateTime(selected.createdAt)}</dd>
                </div>
                {selected.updatedAt && (
                  <div>
                    <dt>Last updated</dt>
                    <dd>{formatDateTime(selected.updatedAt)}</dd>
                  </div>
                )}
              </dl>
            </section>

            <section aria-labelledby="group-members-heading">
              <h3 id="group-members-heading">Group contacts</h3>
              <form className="group-member-search" onSubmit={applyMemberSearch}>
                <div className="field">
                  <label htmlFor="group-member-search">Search members</label>
                  <div className="contacts-search__wrap">
                    <ContactIcon name="search" size={17} />
                    <input
                      id="group-member-search"
                      type="search"
                      value={memberQuery}
                      disabled={busy}
                      placeholder="Name, phone or email"
                      onChange={(event) => setMemberQuery(event.target.value)}
                    />
                    {memberQuery && (
                      <button
                        type="button"
                        className="contact-icon-button contacts-search__clear"
                        aria-label="Clear member search"
                        disabled={busy}
                        onClick={() => {
                          setMemberQuery('');
                          setAppliedMemberSearch('');
                          void loadMembers(selected.id, '').catch(failure);
                        }}
                      >
                        <ContactIcon name="x" size={15} />
                      </button>
                    )}
                  </div>
                </div>
                <button type="submit" className="button-secondary" disabled={busy}>
                  Search members
                </button>
              </form>
              {members.items.length === 0 ? (
                <p className="field-hint">
                  {appliedMemberSearch
                    ? 'No members match your search.'
                    : 'This group has no contacts.'}
                </p>
              ) : (
                <ul className="group-member-list">
                  {members.items.map((contact) => (
                    <li key={contact.id}>
                      <ContactAvatar name={contact.name} phone={contact.phone} />
                      <span className="group-member-list__text">
                        <strong>{contact.name || 'Unnamed contact'}</strong>
                        <span>{contact.phone}</span>
                        {contact.email && <span>{contact.email}</span>}
                      </span>
                      {canUpdate && (
                        <button
                          type="button"
                          className="button-secondary"
                          disabled={busy}
                          aria-label={`Remove ${contact.name || contact.phone} from group`}
                          onClick={() => {
                            void removeMember(contact);
                          }}
                        >
                          Remove from group
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {members.nextCursor && (
                <button
                  type="button"
                  className="button-secondary"
                  disabled={busy}
                  onClick={() => {
                    void loadMembers(
                      selected.id,
                      appliedMemberSearch,
                      members.nextCursor ?? undefined,
                    ).catch(failure);
                  }}
                >
                  Load more group contacts
                </button>
              )}
            </section>

            {canUpdate && (
              <section aria-labelledby="group-add-heading">
                <h3 id="group-add-heading">Add existing contacts</h3>
                <p className="field-hint">
                  Group membership does not grant consent or change suppression.
                </p>
                <form className="group-candidate-search" onSubmit={searchCandidates}>
                  <div className="field">
                    <label htmlFor="group-contact-search">
                      Find contacts by name, phone or email
                    </label>
                    <div className="contacts-search__wrap">
                      <ContactIcon name="search" size={17} />
                      <input
                        id="group-contact-search"
                        name="search"
                        type="search"
                        disabled={busy}
                        placeholder="Name, phone or email"
                      />
                    </div>
                  </div>
                  <button type="submit" className="button-secondary" disabled={busy}>
                    Find contacts
                  </button>
                </form>
                {candidateSearched && candidates.length === 0 && (
                  <p className="field-hint">No matching contacts.</p>
                )}
                {candidatesTruncated && (
                  <p className="notice" role="status">
                    Showing the first {candidates.length} matching contacts. Refine your search to
                    see other matches.
                  </p>
                )}
                {candidates.length > 0 && (
                  <>
                    <ul className="group-member-list group-candidate-list">
                      {candidates.map((contact) => {
                        const member = alreadyMember(contact);
                        return (
                          <li key={contact.id}>
                            <label className="group-candidate">
                              <input
                                type="checkbox"
                                checked={member || candidateIds.includes(contact.id)}
                                disabled={busy || member}
                                aria-label={
                                  member
                                    ? `${contact.name || contact.phone} is already in this group`
                                    : `Select ${contact.name || contact.phone} to add to this group`
                                }
                                onChange={(event) =>
                                  toggleCandidate(contact.id, event.target.checked)
                                }
                              />
                              <ContactAvatar name={contact.name} phone={contact.phone} />
                              <span className="group-member-list__text">
                                <strong>{contact.name || 'Unnamed contact'}</strong>
                                <span>{contact.phone}</span>
                                {contact.email && <span>{contact.email}</span>}
                              </span>
                            </label>
                            {member && <StatusBadge tone="success">In group</StatusBadge>}
                          </li>
                        );
                      })}
                    </ul>
                    <button
                      type="button"
                      className="button-primary"
                      disabled={busy || candidateIds.length === 0}
                      onClick={() => {
                        void addSelected();
                      }}
                    >
                      {busy
                        ? 'Adding…'
                        : candidateIds.length > 0
                          ? `Add selected contacts (${candidateIds.length})`
                          : 'Add selected contacts'}
                    </button>
                  </>
                )}
              </section>
            )}

            {canUpdate && (
              <section className="group-danger-zone" aria-labelledby="group-danger-heading">
                <h3 id="group-danger-heading">Danger zone</h3>
                <p className="field-hint">
                  Deleting removes the group and its memberships only. Contacts and campaign history
                  are kept.
                </p>
                <button
                  type="button"
                  className="button-secondary button-danger"
                  disabled={busy}
                  onClick={() => openDelete(selected, true)}
                >
                  <ContactIcon name="trash" size={15} /> Delete group
                </button>
              </section>
            )}
          </div>
        </DrawerShell>
      )}

      {mode === 'delete' && selected && (
        <ConfirmDialog
          title="Delete group?"
          confirmLabel="Delete group"
          confirmVariant="danger"
          busy={busy}
          error={error || undefined}
          message={
            <>
              <p>
                Delete “{selected.name}”? This removes the group and its {selected.memberCount}{' '}
                contact membership{selected.memberCount === 1 ? '' : 's'}. The contacts themselves,
                their consent and suppression records, and campaign history are kept.
              </p>
              <p>
                If campaigns still use this group as an audience, deletion is refused until the
                group is removed from those campaigns. This cannot be undone.
              </p>
            </>
          }
          onConfirm={removeGroup}
          onCancel={closeOverlay}
        />
      )}
    </>
  );
}
