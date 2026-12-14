'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError, messageFor, request } from '../../../lib/api';
import {
  contactStats,
  contactsPath,
  listContacts,
  type Contact,
  type ContactCounts,
  type ContactPage,
} from '../../../lib/contacts';
import { listGroups, type ContactGroup } from '../../../lib/contact-groups';
import { formatDateTime, formatDateTimeCompact } from '../../../lib/datetime';
import { ConfirmDialog, EmptyState, SectionCard, StatusBadge } from '../AppUI';
import { ContactGovernance } from './contact-governance';
import { ContactImportPanel } from './contact-import-panel';
import {
  ActionsMenu,
  ContactAvatar,
  ContactIcon,
  DialogShell,
  DrawerShell,
  type ContactMenuItem,
} from './contact-overlays';

interface AppliedCriteria {
  readonly search: string;
  readonly status: '' | 'active' | 'suppressed';
  readonly consent: '' | 'recorded' | 'not_recorded';
  readonly groupId: string;
}

const EMPTY_CRITERIA: AppliedCriteria = { search: '', status: '', consent: '', groupId: '' };
const PAGE_SIZES = [25, 50, 100] as const;

type OverlayMode = 'view' | 'add' | 'edit' | 'delete' | null;

export function ContactsView({
  organizationId,
  organizationName,
  canCreate,
  canUpdate,
  canImport,
}: {
  readonly organizationId: string;
  readonly organizationName: string;
  readonly canCreate: boolean;
  readonly canUpdate: boolean;
  readonly canImport: boolean;
}) {
  const [page, setPage] = useState<ContactPage>({ items: [], nextCursor: null });
  const [counts, setCounts] = useState<ContactCounts | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [recovery, setRecovery] = useState<'sign-in' | 'terms' | null>(null);
  const [success, setSuccess] = useState('');
  const [toast, setToast] = useState('');
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<AppliedCriteria['status']>('');
  const [consentFilter, setConsentFilter] = useState<AppliedCriteria['consent']>('');
  const [groupFilter, setGroupFilter] = useState('');
  const [pageSize, setPageSize] = useState<number>(50);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [groups, setGroups] = useState<readonly ContactGroup[]>([]);
  // The criteria the currently displayed page was loaded with. Search input
  // and filter controls only become "applied" through load(), so debounce
  // and submit both converge on the same state.
  const [applied, setApplied] = useState<AppliedCriteria>(EMPTY_CRITERIA);
  const [selected, setSelected] = useState<Contact | null>(null);
  const [mode, setMode] = useState<OverlayMode>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [formInitial, setFormInitial] = useState('');
  const generation = useRef(0);
  const mounted = useRef(false);
  const mutation = useRef(false);
  const appliedRef = useRef<AppliedCriteria>(EMPTY_CRITERIA);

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

  function refreshCounts() {
    // Best-effort: the summary strip hides itself rather than blocking the
    // directory when the aggregate endpoint is unavailable.
    contactStats(organizationId)
      .then((result) => {
        if (mounted.current) setCounts(result);
      })
      .catch(() => undefined);
  }

  useEffect(() => {
    mounted.current = true;
    const version = ++generation.current;
    listContacts(organizationId)
      .then((result) => {
        if (mounted.current && generation.current === version) {
          setPage(result);
          setLoading(false);
        }
      })
      .catch((value: unknown) => {
        if (mounted.current && generation.current === version) {
          failure(value);
          setLoading(false);
        }
      });
    refreshCounts();
    // Group filter options are best-effort: a failure leaves "All groups".
    listGroups(organizationId)
      .then((result) => {
        if (mounted.current && Array.isArray(result)) setGroups(result);
      })
      .catch(() => undefined);
    return () => {
      mounted.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [organizationId]);

  // Toast notifications dismiss themselves so a completed import does not
  // leave a stale banner over later work; the button dismisses immediately.
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(''), 8000);
    return () => clearTimeout(timer);
  }, [toast]);

  function pendingCriteria(): AppliedCriteria {
    return {
      search: query.trim(),
      status: statusFilter,
      consent: consentFilter,
      groupId: groupFilter,
    };
  }

  // Debounced search: typing becomes the applied criteria after a pause.
  // The generation counter in load() discards responses for older criteria,
  // so a slow earlier request can never overwrite a newer result set.
  useEffect(() => {
    if (query.trim() === appliedRef.current.search) return;
    const timer = setTimeout(() => {
      void load(pendingCriteria());
    }, 300);
    return () => clearTimeout(timer);
    // load and pendingCriteria read current state at call time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  async function load(criteria: AppliedCriteria, more = false, limit: number = pageSize) {
    const version = ++generation.current;
    appliedRef.current = criteria;
    setApplied(criteria);
    setLoading(true);
    setError('');
    setRecovery(null);
    setSuccess('');
    try {
      const result = await listContacts(organizationId, {
        cursor: more ? (page.nextCursor ?? undefined) : undefined,
        limit,
        search: criteria.search || undefined,
        groupId: criteria.groupId || undefined,
        status: criteria.status || undefined,
        consent: criteria.consent || undefined,
      });
      if (!mounted.current || generation.current !== version) return;
      setPage((previous) =>
        more
          ? {
              ...result,
              items: [
                ...new Map(
                  [...previous.items, ...result.items].map((item) => [item.id, item]),
                ).values(),
              ],
            }
          : result,
      );
    } catch (value) {
      if (mounted.current && generation.current === version) failure(value);
    } finally {
      if (mounted.current && generation.current === version) setLoading(false);
    }
  }

  function changeStatus(value: AppliedCriteria['status']) {
    setStatusFilter(value);
    void load({ ...pendingCriteria(), status: value });
  }

  function changeConsent(value: AppliedCriteria['consent']) {
    setConsentFilter(value);
    void load({ ...pendingCriteria(), consent: value });
  }

  function changeGroup(value: string) {
    setGroupFilter(value);
    void load({ ...pendingCriteria(), groupId: value });
  }

  function changePageSize(value: number) {
    setPageSize(value);
    void load(appliedRef.current, false, value);
  }

  function clearFilters() {
    setQuery('');
    setStatusFilter('');
    setConsentFilter('');
    setGroupFilter('');
    void load(EMPTY_CRITERIA);
  }

  const hasActiveFilters =
    applied.search !== '' ||
    applied.status !== '' ||
    applied.consent !== '' ||
    applied.groupId !== '';

  function open(next: Exclude<OverlayMode, null>, contact: Contact | null = null) {
    setSelected(contact);
    setMode(next);
    setConfirmDiscard(false);
    setError('');
    setRecovery(null);
    setSuccess('');
    setToast('');
    if (next === 'add') setFormInitial('');
    if (next === 'edit' && contact) {
      setFormInitial(JSON.stringify([contact.name, contact.phone, contact.email]));
    }
  }

  function closeOverlay() {
    setMode(null);
    setSelected(null);
    setConfirmDiscard(false);
  }

  function formIsDirty(form: HTMLFormElement | null): boolean {
    if (!form || (mode !== 'add' && mode !== 'edit')) return false;
    const data = new FormData(form);
    const current = JSON.stringify([
      String(data.get('name') ?? ''),
      String(data.get('phone') ?? ''),
      String(data.get('email') ?? ''),
    ]);
    return current !== formInitial;
  }

  function requestCloseForm(form: HTMLFormElement | null) {
    if (formIsDirty(form)) {
      setConfirmDiscard(true);
      return;
    }
    closeOverlay();
  }

  async function copyValue(label: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setSuccess(`${label} copied.`);
    } catch {
      setError('Copying was blocked by the browser. Select the value and copy it manually.');
    }
  }

  function menuItems(contact: Contact): readonly ContactMenuItem[] {
    const consented = contact.voiceConsent === 'RECORDED';
    return [
      { key: 'view', label: 'View contact', icon: 'eye', onSelect: () => open('view', contact) },
      {
        key: 'edit',
        label: 'Edit contact',
        icon: 'pencil',
        disabled: !canUpdate,
        disabledReason: canUpdate ? undefined : 'You do not have permission to edit contacts',
        onSelect: () => open('edit', contact),
      },
      {
        key: 'consent',
        label: 'Record voice consent',
        icon: 'shield',
        disabled: !canUpdate || consented || contact.suppressed,
        disabledReason: !canUpdate
          ? 'You do not have permission to change contacts'
          : contact.suppressed
            ? 'Contact is suppressed'
            : consented
              ? 'Consent already recorded'
              : undefined,
        onSelect: () => open('view', contact),
      },
      {
        key: 'copy-phone',
        label: 'Copy phone number',
        icon: 'copy',
        onSelect: () => void copyValue('Phone number', contact.phone),
      },
      {
        key: 'copy-email',
        label: 'Copy email address',
        icon: 'copy',
        disabled: !contact.email,
        disabledReason: contact.email ? undefined : 'No email on record',
        onSelect: () => contact.email && void copyValue('Email address', contact.email),
      },
      {
        key: 'suppress',
        label: 'Suppress contact',
        icon: 'ban',
        danger: true,
        disabled: !canUpdate || contact.suppressed,
        disabledReason: !canUpdate
          ? 'You do not have permission to change contacts'
          : contact.suppressed
            ? 'Already suppressed'
            : undefined,
        onSelect: () => open('view', contact),
      },
      {
        key: 'delete',
        label: 'Delete contact',
        icon: 'trash',
        danger: true,
        disabled: !canUpdate || contact.suppressed,
        disabledReason: !canUpdate
          ? 'You do not have permission to change contacts'
          : contact.suppressed
            ? 'Suppressed contacts are retained'
            : undefined,
        onSelect: () => open('delete', contact),
      },
    ];
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (mutation.current) return;
    const form = new FormData(event.currentTarget);
    mutation.current = true;
    setBusy(true);
    setError('');
    setRecovery(null);
    setSuccess('');
    try {
      const base = contactsPath(organizationId);
      if (mode === 'delete' && selected) {
        // Unreachable through the dialog (delete uses ConfirmDialog), kept for symmetry.
        await request(`${base}/${encodeURIComponent(selected.id)}`, { method: 'DELETE' });
        setPage((previous) => ({
          nextCursor: previous.nextCursor,
          items: previous.items.filter((item) => item.id !== selected.id),
        }));
        closeOverlay();
        setSuccess('Contact deleted.');
        return;
      }
      const formValues = {
        name: String(form.get('name') ?? ''),
        phone: String(form.get('phone') ?? ''),
        email: String(form.get('email') ?? ''),
      };
      // Edit sends only changed fields, matching the API's partial-update
      // contract: omitting phone means "keep the stored number".
      const payload =
        mode === 'edit' && selected
          ? Object.fromEntries(
              Object.entries(formValues).filter(
                ([key, value]) =>
                  // A locked phone is not editable input at all: omit it rather
                  // than submitting an empty value that reads as a change.
                  !(key === 'phone' && phoneLocked) &&
                  value !== (selected[key as keyof typeof formValues] ?? ''),
              ),
            )
          : formValues;
      const saved = await request<Contact>(
        mode === 'edit' && selected ? `${base}/${encodeURIComponent(selected.id)}` : base,
        {
          method: mode === 'edit' && selected ? 'PATCH' : 'POST',
          body: payload,
        },
      );
      setPage((previous) => ({
        nextCursor: previous.nextCursor,
        items:
          mode === 'edit'
            ? previous.items.map((item) => (item.id === saved.id ? saved : item))
            : [saved, ...previous.items.filter((item) => item.id !== saved.id)],
      }));
      closeOverlay();
      setSuccess(mode === 'edit' ? 'Contact updated.' : 'Contact added.');
      refreshCounts();
    } catch (value) {
      if (mounted.current) failure(value);
    } finally {
      mutation.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  async function remove() {
    if (!selected || mutation.current) return;
    mutation.current = true;
    setBusy(true);
    setError('');
    setRecovery(null);
    setSuccess('');
    try {
      await request(`${contactsPath(organizationId)}/${encodeURIComponent(selected.id)}`, {
        method: 'DELETE',
      });
      setPage((previous) => ({
        nextCursor: previous.nextCursor,
        items: previous.items.filter((item) => item.id !== selected.id),
      }));
      closeOverlay();
      setSuccess('Contact deleted.');
      refreshCounts();
    } catch (value) {
      if (mounted.current) failure(value);
    } finally {
      mutation.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  function replaceContact(updated: Contact) {
    setSelected(updated);
    setPage((previous) => ({
      nextCursor: previous.nextCursor,
      items: previous.items.map((item) => (item.id === updated.id ? updated : item)),
    }));
    setSuccess('Contact updated.');
    refreshCounts();
  }

  const phoneLocked =
    selected !== null &&
    (selected.suppressed ||
      selected.voiceConsent === 'RECORDED' ||
      (selected.groups?.length ?? 0) > 0 ||
      selected.voiceConsentAt !== null);
  const editorFormRef = useRef<HTMLFormElement>(null);

  return (
    <>
      <header className="contacts-page-header">
        <div>
          <p className="app-page-eyebrow">{organizationName}</p>
          <h1>Contacts</h1>
          <p className="contacts-page-header__description">
            Manage the people in your calling audience, their consent evidence and suppression
            status.
          </p>
        </div>
        <div className="contacts-page-header__actions">
          {canImport && (
            <button
              type="button"
              className="button-secondary"
              disabled={busy || loading}
              onClick={() => setImportOpen(true)}
            >
              <ContactIcon name="upload" /> Import contacts
            </button>
          )}
          {canCreate && (
            <button
              type="button"
              className="button-primary"
              disabled={busy || loading}
              onClick={() => open('add')}
            >
              <ContactIcon name="plus" /> Add Contact
            </button>
          )}
        </div>
      </header>

      {counts && (
        <dl className="contact-metrics" aria-label="Contact summary">
          <div>
            <dt>Total contacts</dt>
            <dd>{counts.total}</dd>
          </div>
          <div>
            <dt>Active</dt>
            <dd>{counts.active}</dd>
          </div>
          <div>
            <dt>Consent recorded</dt>
            <dd>{counts.consented}</dd>
          </div>
          <div>
            <dt>Suppressed</dt>
            <dd>{counts.suppressed}</dd>
          </div>
        </dl>
      )}

      {error && mode === null && (
        <p className="notice notice-error" role="alert">
          {error}{' '}
          {recovery === 'sign-in' && <a href="/sign-in">Sign in again</a>}
          {recovery === 'terms' && <a href="/accept-terms">Review and accept the terms</a>}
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
            void load(pendingCriteria());
          }}
        >
          <div className="field contacts-search">
            <label htmlFor="contact-search">Search contacts</label>
            <div className="contacts-search__wrap">
              <ContactIcon name="search" size={17} />
              <input
                id="contact-search"
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Name, phone or email"
                disabled={busy || loading}
              />
              {query && (
                <button
                  type="button"
                  className="contact-icon-button contacts-search__clear"
                  aria-label="Clear search"
                  disabled={busy || loading}
                  onClick={() => setQuery('')}
                >
                  <ContactIcon name="x" size={15} />
                </button>
              )}
            </div>
          </div>
          <button className="button-secondary" disabled={loading || busy}>
            Search
          </button>
          <button
            type="button"
            className="button-secondary contacts-filters-toggle"
            aria-expanded={filtersOpen}
            aria-controls="contact-filters"
            disabled={busy || loading}
            onClick={() => setFiltersOpen((value) => !value)}
          >
            <ContactIcon name="filter" size={15} /> Filters
          </button>
          <button
            type="button"
            className="button-secondary"
            disabled={loading || busy}
            onClick={() => {
              void load(appliedRef.current);
            }}
          >
            <ContactIcon name="refresh" size={15} /> Refresh
          </button>
        </form>
        <div
          id="contact-filters"
          className={`contacts-filters${filtersOpen ? ' is-open' : ''}`}
        >
          <div className="field">
            <label htmlFor="contact-status-filter">Status</label>
            <select
              id="contact-status-filter"
              value={statusFilter}
              disabled={busy || loading}
              onChange={(event) =>
                changeStatus(event.target.value as AppliedCriteria['status'])
              }
            >
              <option value="">All statuses</option>
              <option value="active">Active</option>
              <option value="suppressed">Suppressed</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="contact-consent-filter">Voice consent</label>
            <select
              id="contact-consent-filter"
              value={consentFilter}
              disabled={busy || loading}
              onChange={(event) =>
                changeConsent(event.target.value as AppliedCriteria['consent'])
              }
            >
              <option value="">All consent states</option>
              <option value="recorded">Consent recorded</option>
              <option value="not_recorded">No consent recorded</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="contact-group-filter">Group</label>
            <select
              id="contact-group-filter"
              value={groupFilter}
              disabled={busy || loading}
              onChange={(event) => changeGroup(event.target.value)}
            >
              <option value="">All groups</option>
              {groups.map((group) => (
                <option key={group.id} value={group.id}>
                  {group.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field contacts-page-size">
            <label htmlFor="contact-page-size">Per page</label>
            <select
              id="contact-page-size"
              value={pageSize}
              disabled={busy || loading}
              onChange={(event) => changePageSize(Number(event.target.value))}
            >
              {PAGE_SIZES.map((size) => (
                <option key={size} value={size}>
                  {size}
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            className="button-secondary"
            disabled={loading || busy || !hasActiveFilters}
            onClick={clearFilters}
          >
            Clear filters
          </button>
        </div>
        {hasActiveFilters && (
          <p className="contacts-active-filters" role="status">
            Filters active:
            {applied.search && <span className="filter-chip">“{applied.search}”</span>}
            {applied.status && (
              <span className="filter-chip">
                {applied.status === 'suppressed' ? 'Suppressed' : 'Active'}
              </span>
            )}
            {applied.consent && (
              <span className="filter-chip">
                {applied.consent === 'recorded' ? 'Consent recorded' : 'No consent recorded'}
              </span>
            )}
            {applied.groupId && (
              <span className="filter-chip">
                {groups.find((group) => group.id === applied.groupId)?.name ?? 'Group'}
              </span>
            )}
          </p>
        )}
      </SectionCard>

      {!loading && !error && page.items.length === 0 && (
        <SectionCard>
          {applied.search ? (
            <EmptyState title="No contacts match your search">
              Try a different name, phone number, or email.
            </EmptyState>
          ) : hasActiveFilters ? (
            <EmptyState title="No contacts match these filters">
              <span>Try different filters, or clear them to see every contact.</span>{' '}
              <button type="button" className="button-secondary" onClick={clearFilters}>
                Clear filters
              </button>
            </EmptyState>
          ) : (
            <EmptyState title="No contacts yet">
              Add a contact to start organizing your calling audience.
            </EmptyState>
          )}
        </SectionCard>
      )}
      {!loading && page.items.length > 0 && (
        <p className="contacts-summary" role="status">
          Showing {page.items.length}
          {counts ? ` of ${counts.total}` : ''} contact{page.items.length === 1 ? '' : 's'}
          {hasActiveFilters ? ' matching your search and filters' : ''}.
        </p>
      )}
      <div className="contacts-list" aria-busy={loading}>
        {(page.items.length > 0 || loading) && (
          <table className="table contacts-table contacts-directory-table">
            <caption className="visually-hidden">Contacts in {organizationName}</caption>
            <thead>
              <tr>
                <th scope="col">Contact</th>
                <th scope="col">Phone</th>
                <th scope="col">Email</th>
                <th scope="col">Status</th>
                <th scope="col">Consent</th>
                <th scope="col">Groups</th>
                <th scope="col">Created</th>
                <th scope="col">
                  <span className="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {loading && page.items.length === 0
                ? Array.from({ length: 5 }, (_, index) => (
                    <tr key={`skeleton-${index}`} aria-hidden="true">
                      {Array.from({ length: 8 }, (_, cell) => (
                        <td key={cell}>
                          <span className="contact-skeleton" />
                        </td>
                      ))}
                    </tr>
                  ))
                : page.items.map((contact) => (
                    <tr key={contact.id}>
                      <td data-label="Contact">
                        <span className="contact-cell-name">
                          <ContactAvatar name={contact.name} phone={contact.phone} />
                          <span className="contact-cell-text" title={contact.name || undefined}>
                            {contact.name || 'Unnamed contact'}
                          </span>
                        </span>
                      </td>
                      <td data-label="Phone" className="contact-nowwrap">
                        {contact.phone}
                      </td>
                      <td data-label="Email">
                        {contact.email ? (
                          <span className="contact-cell-text" title={contact.email}>
                            {contact.email}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td data-label="Status" className="contact-nowwrap">
                        {contact.suppressed ? (
                          <StatusBadge tone="danger">Suppressed</StatusBadge>
                        ) : (
                          <StatusBadge tone="success">Active</StatusBadge>
                        )}
                      </td>
                      <td data-label="Consent" className="contact-nowwrap">
                        {contact.voiceConsent === 'RECORDED' ? (
                          <StatusBadge tone="info">Consent recorded</StatusBadge>
                        ) : (
                          <StatusBadge>No consent recorded</StatusBadge>
                        )}
                      </td>
                      <td data-label="Groups">
                        {contact.groups && contact.groups.length > 0 ? (
                          <span
                            className="contact-groups-cell"
                            title={contact.groups.map((group) => group.name).join(', ')}
                          >
                            {contact.groups.slice(0, 2).map((group) => (
                              <span className="tag" key={group.id}>
                                {group.name}
                              </span>
                            ))}
                            {contact.groups.length > 2 && (
                              <span className="contact-groups-more">
                                +{contact.groups.length - 2} more
                              </span>
                            )}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td data-label="Created" className="contact-nowwrap contact-date-compact">
                        {formatDateTimeCompact(contact.createdAt)}
                      </td>
                      <td data-label="Actions">
                        <ActionsMenu
                          label={`Actions for ${contact.name || contact.phone}`}
                          items={menuItems(contact)}
                        />
                      </td>
                    </tr>
                  ))}
            </tbody>
          </table>
        )}
      </div>
      {page.nextCursor && (
        <button
          className="button-secondary"
          disabled={loading || busy}
          onClick={() => {
            void load(appliedRef.current, true);
          }}
        >
          Load more contacts
        </button>
      )}

      {toast && (
        <div className="contact-toast" role="status" aria-live="polite">
          <span>{toast}</span>
          <button
            type="button"
            className="contact-icon-button"
            aria-label="Dismiss notification"
            onClick={() => setToast('')}
          >
            <ContactIcon name="x" size={15} />
          </button>
        </div>
      )}

      {importOpen && (
        <ContactImportPanel
          organizationId={organizationId}
          onImported={() => {
            void load(appliedRef.current);
            refreshCounts();
          }}
          onCompleted={(importSummary) =>
            setToast(
              `Import complete: ${importSummary.created} created, ${importSummary.updated} updated, ${importSummary.unchanged} unchanged, ${importSummary.rejected} rejected.`,
            )
          }
          onClose={() => setImportOpen(false)}
        />
      )}

      {mode === 'view' && selected && (
        <DrawerShell title={`Contact details for ${selected.name || selected.phone}`} onClose={closeOverlay}>
          <div className="contact-drawer__header">
            <ContactAvatar name={selected.name} phone={selected.phone} />
            <div className="contact-drawer__heading">
              <h2 id="contact-details-title">{selected.name || 'Unnamed contact'}</h2>
              <p>{selected.phone}</p>
            </div>
            {selected.suppressed ? (
              <StatusBadge tone="danger">Suppressed</StatusBadge>
            ) : (
              <StatusBadge tone="success">Active</StatusBadge>
            )}
            <button
              type="button"
              className="contact-icon-button"
              onClick={closeOverlay}
              aria-label="Close contact details"
            >
              <ContactIcon name="x" />
            </button>
          </div>
          <div className="contact-drawer__body">
            <div className="button-row contact-drawer__actions">
              {canUpdate && (
                <button
                  type="button"
                  className="button-primary"
                  disabled={busy}
                  onClick={() => open('edit', selected)}
                >
                  <ContactIcon name="pencil" size={15} /> Edit Contact
                </button>
              )}
              <button
                type="button"
                className="button-secondary"
                onClick={() => void copyValue('Phone number', selected.phone)}
              >
                <ContactIcon name="copy" size={15} /> Copy phone
              </button>
              {selected.email && (
                <button
                  type="button"
                  className="button-secondary"
                  onClick={() => void copyValue('Email address', selected.email ?? '')}
                >
                  <ContactIcon name="copy" size={15} /> Copy email
                </button>
              )}
            </div>
            <section aria-labelledby="contact-details-info-heading">
              <h3 id="contact-details-info-heading">Contact information</h3>
              <dl className="contact-details-list">
                <div>
                  <dt>Name</dt>
                  <dd>{selected.name || 'Unnamed contact'}</dd>
                </div>
                <div>
                  <dt>Phone</dt>
                  <dd>{selected.phone}</dd>
                </div>
                <div>
                  <dt>Email</dt>
                  <dd>{selected.email || '—'}</dd>
                </div>
                <div>
                  <dt>Created</dt>
                  <dd>{formatDateTime(selected.createdAt)}</dd>
                </div>
                <div>
                  <dt>Updated</dt>
                  <dd>{formatDateTime(selected.updatedAt)}</dd>
                </div>
              </dl>
            </section>
            <section aria-labelledby="contact-details-groups-heading">
              <h3 id="contact-details-groups-heading">Groups</h3>
              {(selected.groups?.length ?? 0) > 0 ? (
                <p className="contact-groups-cell">
                  {(selected.groups ?? []).map((group) => (
                    <span className="tag" key={group.id}>
                      {group.name}
                    </span>
                  ))}
                </p>
              ) : (
                <p className="field-hint">Not in any group.</p>
              )}
            </section>
            <section aria-labelledby="contact-details-compliance-heading">
              <h3 id="contact-details-compliance-heading">Consent and compliance</h3>
              <dl className="contact-details-list">
                <div>
                  <dt>Voice consent</dt>
                  <dd>
                    {selected.voiceConsent === 'RECORDED'
                      ? `Recorded ${formatDateTime(selected.voiceConsentAt)}`
                      : 'No consent recorded'}
                  </dd>
                </div>
                <div>
                  <dt>Suppression</dt>
                  <dd>
                    {selected.suppressed
                      ? `Suppressed ${formatDateTime(selected.suppressedAt)}`
                      : 'Not suppressed'}
                  </dd>
                </div>
              </dl>
            </section>
            <ContactGovernance
              organizationId={organizationId}
              contact={selected}
              canUpdate={canUpdate}
              onUpdated={replaceContact}
            />
            {canUpdate && !selected.suppressed && (
              <p>
                <button
                  type="button"
                  className="button-secondary button-danger"
                  onClick={() => open('delete', selected)}
                >
                  <ContactIcon name="trash" size={15} /> Delete contact
                </button>
              </p>
            )}
          </div>
        </DrawerShell>
      )}

      {(mode === 'add' || mode === 'edit') && (
        <DialogShell
          title={mode === 'add' ? 'Add Contact' : 'Edit Contact'}
          description={
            mode === 'add'
              ? 'Add one person to this organization. Voice consent is recorded separately.'
              : 'Update this contact. Consent evidence and suppression never change here.'
          }
          onClose={() => requestCloseForm(editorFormRef.current)}
          labelledBy="contact-editor"
        >
          {error && (
            <p className="notice notice-error" role="alert">
              {error}{' '}
              {recovery === 'sign-in' && <a href="/sign-in">Sign in again</a>}
              {recovery === 'terms' && <a href="/accept-terms">Review and accept the terms</a>}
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
          <form ref={editorFormRef} className="contact-editor-form" onSubmit={save} noValidate>
            <div className="field">
              <label htmlFor="contact-name">
                Full name <span className="field-optional">(optional)</span>
              </label>
              <input
                id="contact-name"
                name="name"
                defaultValue={mode === 'edit' ? (selected?.name ?? '') : ''}
                disabled={busy}
                autoComplete="name"
              />
            </div>
            <div className="field">
              <label htmlFor="contact-phone">
                Phone number <span className="required-mark" aria-hidden="true">*</span>
              </label>
              <input
                id="contact-phone"
                name="phone"
                type="tel"
                required
                defaultValue={mode === 'edit' ? (selected?.phone ?? '') : ''}
                disabled={busy || (mode === 'edit' && phoneLocked)}
                aria-describedby="contact-phone-hint"
                placeholder="+256 700 000 000 or 0700 000 000"
                autoComplete="tel"
              />
              <span className="field-hint" id="contact-phone-hint">
                Uganda numbers or international format. Numbers are stored in international
                format.
                {mode === 'edit' && phoneLocked && (
                  <>
                    {' '}
                    This number cannot be changed because the contact has consent evidence,
                    suppression, or campaign history. Consent never transfers to a new number.
                  </>
                )}
              </span>
            </div>
            <div className="field">
              <label htmlFor="contact-email">
                Email address <span className="field-optional">(optional)</span>
              </label>
              <input
                id="contact-email"
                name="email"
                type="email"
                defaultValue={mode === 'edit' ? (selected?.email ?? '') : ''}
                disabled={busy}
                autoComplete="email"
              />
            </div>
            <div className="button-row contact-dialog__actions">
              <button
                type="button"
                className="button-secondary"
                disabled={busy}
                onClick={() => requestCloseForm(editorFormRef.current)}
              >
                Cancel
              </button>
              <button type="submit" className="button-primary" disabled={busy}>
                {busy ? 'Saving…' : 'Save Contact'}
              </button>
            </div>
          </form>
        </DialogShell>
      )}

      {mode === 'delete' && selected && (
        <ConfirmDialog
          title="Delete contact?"
          confirmLabel="Delete contact"
          confirmVariant="danger"
          busy={busy}
          error={error || undefined}
          message={
            <>
              Delete {selected.name || 'this contact'} ({selected.phone})? This removes the
              contact from {organizationName}. Contacts with recorded voice consent or campaign
              history cannot be deleted, and suppressed contacts are retained permanently.
            </>
          }
          onConfirm={remove}
          onCancel={closeOverlay}
        />
      )}
    </>
  );
}
