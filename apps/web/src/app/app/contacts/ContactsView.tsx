'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError, messageFor, request } from '../../../lib/api';
import {
  contactsPath,
  listContacts,
  type Contact,
  type ContactPage,
} from '../../../lib/contacts';
import { listGroups, type ContactGroup } from '../../../lib/contact-groups';
import { formatDateTime } from '../../../lib/datetime';
import { EmptyState, PageHeader, SectionCard } from '../AppUI';
import { ContactGovernance } from './contact-governance';
import { ContactImportPanel } from './contact-import-panel';

interface AppliedCriteria {
  readonly search: string;
  readonly status: '' | 'active' | 'suppressed';
  readonly consent: '' | 'recorded' | 'not_recorded';
  readonly groupId: string;
}

const EMPTY_CRITERIA: AppliedCriteria = { search: '', status: '', consent: '', groupId: '' };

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
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [recovery, setRecovery] = useState<'sign-in' | 'terms' | null>(null);
  const [success, setSuccess] = useState('');
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<AppliedCriteria['status']>('');
  const [consentFilter, setConsentFilter] = useState<AppliedCriteria['consent']>('');
  const [groupFilter, setGroupFilter] = useState('');
  const [groups, setGroups] = useState<readonly ContactGroup[]>([]);
  // The criteria the currently displayed page was loaded with. Search input
  // and filter controls only become "applied" through load(), so debounce
  // and submit both converge on the same state.
  const [applied, setApplied] = useState<AppliedCriteria>(EMPTY_CRITERIA);
  const [selected, setSelected] = useState<Contact | null>(null);
  const [mode, setMode] = useState<'view' | 'add' | 'edit' | 'delete' | null>(null);
  const generation = useRef(0);
  const mounted = useRef(false);
  const mutation = useRef(false);
  const editor = useRef<HTMLElement>(null);
  const appliedRef = useRef<AppliedCriteria>(EMPTY_CRITERIA);

  useEffect(() => {
    editor.current?.focus();
  }, [mode, selected?.id]);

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
    // Group filter options are best-effort: a failure leaves "All groups".
    listGroups(organizationId)
      .then((result) => {
        if (mounted.current && Array.isArray(result)) setGroups(result);
      })
      .catch(() => undefined);
    return () => {
      mounted.current = false;
    };
  }, [organizationId]);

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

  async function load(criteria: AppliedCriteria, more = false) {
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

  function open(next: typeof mode, contact: Contact | null = null) {
    setSelected(contact);
    setMode(next);
    setError('');
    setRecovery(null);
    setSuccess('');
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
        await request(`${base}/${encodeURIComponent(selected.id)}`, { method: 'DELETE' });
        setPage((previous) => ({
          ...previous,
          items: previous.items.filter((item) => item.id !== selected.id),
        }));
        setSuccess('Contact deleted.');
      } else {
        const fields = {
          name: String(form.get('name') ?? '').trim(),
          email: String(form.get('email') ?? '').trim(),
        };
        const contact = await request<Contact>(
          mode === 'edit' && selected ? `${base}/${encodeURIComponent(selected.id)}` : base,
          {
            method: mode === 'edit' ? 'PATCH' : 'POST',
            body: { ...fields, ...(form.has('phone') ? { phone: String(form.get('phone')) } : {}) },
          },
        );
        setPage((previous) => ({
          ...previous,
          items:
            mode === 'edit'
              ? previous.items.map((item) => (item.id === contact.id ? contact : item))
              : [contact, ...previous.items],
        }));
        setSelected(contact);
        setMode('view');
        setSuccess(mode === 'edit' ? 'Contact saved.' : 'Contact added.');
      }
      if (mode === 'delete') {
        setSelected(null);
        setMode(null);
      }
    } catch (value) {
      failure(value);
    } finally {
      mutation.current = false;
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Contacts"
        eyebrow={organizationName}
        description="Manage the people and organizations in your calling audience."
        actions={
          canCreate && (
            <button
              className="button-primary"
              disabled={busy || loading}
              onClick={() => open('add')}
            >
              Add Contact
            </button>
          )
        }
      />
      <SectionCard
        title="Contact directory"
        description="Search by name, phone number, or email address."
      >
        <form
          className="contacts-toolbar"
          onSubmit={(event) => {
            event.preventDefault();
            void load(pendingCriteria());
          }}
        >
          <div className="field contacts-search">
            <label htmlFor="contact-search">Search contacts</label>
            <input
              id="contact-search"
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Name, phone or email"
              disabled={busy || loading}
            />
          </div>
          <button className="button-secondary" disabled={loading || busy}>
            Search
          </button>
          <button
            type="button"
            className="button-secondary"
            disabled={loading || busy}
            onClick={() => {
              void load(appliedRef.current);
            }}
          >
            Refresh
          </button>
        </form>
        <div className="contacts-filters">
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
      {error && (
        <div className="notice notice-error" role="alert">
          {error}{' '}
          {recovery === 'sign-in' && <a href="/sign-in?reason=session-ended">Sign in again</a>}
          {recovery === 'terms' && <a href="/accept-terms">Review terms</a>}
        </div>
      )}
      {success && (
        <p className="notice notice-success" role="status">
          {success}
        </p>
      )}
      {loading && <p role="status">Loading contacts…</p>}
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
          Showing {page.items.length} contact{page.items.length === 1 ? '' : 's'}
          {hasActiveFilters ? ' matching your search and filters' : ''}.
        </p>
      )}
      <div className="contacts-list" aria-busy={loading}>
        {page.items.length > 0 && (
          <table className="table contacts-table">
            <caption className="visually-hidden">Contacts in {organizationName}</caption>
            <thead>
              <tr>
                <th scope="col">Name</th>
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
              {page.items.map((contact) => (
                <tr key={contact.id}>
                  <td data-label="Name">{contact.name || 'Unnamed contact'}</td>
                  <td data-label="Phone">{contact.phone}</td>
                  <td data-label="Email">{contact.email || '—'}</td>
                  <td data-label="Status">
                    {contact.suppressed ? (
                      <span className="status-badge status-badge--danger">Suppressed</span>
                    ) : (
                      <span className="status-badge status-badge--success">Active</span>
                    )}
                  </td>
                  <td data-label="Consent">
                    {contact.voiceConsent === 'RECORDED' ? (
                      <span className="status-badge status-badge--info">Consent recorded</span>
                    ) : (
                      <span className="status-badge">No consent recorded</span>
                    )}
                  </td>
                  <td data-label="Groups">
                    {contact.groups && contact.groups.length > 0
                      ? contact.groups.map((group) => group.name).join(', ')
                      : '—'}
                  </td>
                  <td data-label="Created">{formatDateTime(contact.createdAt)}</td>
                  <td data-label="Actions">
                    <button
                      className="button-secondary"
                      disabled={busy || loading}
                      onClick={() => open('view', contact)}
                      aria-label={`View contact ${contact.name || contact.phone}`}
                    >
                      View Contact
                    </button>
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
      {canImport && (
        <ContactImportPanel
          organizationId={organizationId}
          onImported={() => {
            void load(appliedRef.current);
          }}
        />
      )}
      {mode && (
        <section
          className="card-section contact-editor"
          aria-labelledby="contact-editor-title"
          tabIndex={-1}
          ref={editor}
        >
          <h2 id="contact-editor-title">
            {mode === 'add'
              ? 'Add Contact'
              : mode === 'edit'
                ? 'Edit Contact'
                : mode === 'delete'
                  ? 'Delete Contact'
                  : 'Contact details'}
          </h2>
          {mode === 'view' && selected ? (
            <>
              <dl>
                <dt>Name</dt>
                <dd>{selected.name || 'Not provided'}</dd>
                <dt>Phone</dt>
                <dd>{selected.phone}</dd>
                <dt>Email</dt>
                <dd>{selected.email || 'Not provided'}</dd>
                <dt>Voice consent</dt>
                <dd>
                  {selected.voiceConsent === 'RECORDED'
                    ? `Recorded: ${formatDateTime(selected.voiceConsentAt)}`
                    : 'Not recorded'}
                </dd>
                <dt>Suppression</dt>
                <dd>
                  {selected.suppressed
                    ? `Suppressed: ${formatDateTime(selected.suppressedAt)}`
                    : 'Not suppressed'}
                </dd>
                {selected.groups && selected.groups.length > 0 && (
                  <>
                    <dt>Groups</dt>
                    <dd>{selected.groups.map((group) => group.name).join(', ')}</dd>
                  </>
                )}
                <dt>Created</dt>
                <dd>{formatDateTime(selected.createdAt)}</dd>
                <dt>Updated</dt>
                <dd>{formatDateTime(selected.updatedAt)}</dd>
              </dl>
              <ContactGovernance
                organizationId={organizationId}
                contact={selected}
                canUpdate={canUpdate}
                onUpdated={(contact) => {
                  setSelected(contact);
                  setPage((previous) => ({
                    ...previous,
                    items: previous.items.map((item) => (item.id === contact.id ? contact : item)),
                  }));
                  setSuccess('');
                  setError('');
                }}
              />
              {canUpdate && (
                <div className="row">
                  <button className="button-secondary" onClick={() => open('edit', selected)}>
                    Edit Contact
                  </button>
                  <button
                    className="button-secondary button-danger"
                    disabled={selected.suppressed}
                    onClick={() => open('delete', selected)}
                  >
                    Delete Contact
                  </button>
                </div>
              )}
              {selected.suppressed && (
                <p>Suppressed contacts are retained to preserve the opt-out.</p>
              )}
            </>
          ) : (
            <form
              key={`${mode}-${selected?.id ?? 'new'}`}
              onSubmit={(event) => {
                void save(event);
              }}
            >
              {mode === 'delete' ? (
                <p>
                  Delete {selected?.name || selected?.phone}? This cannot be undone. Contacts
                  referenced by campaigns cannot be deleted.
                </p>
              ) : (
                <>
                  <div className="field">
                    <label htmlFor="contact-phone">Phone</label>
                    <input
                      id="contact-phone"
                      name="phone"
                      type="tel"
                      required
                      maxLength={80}
                      defaultValue={selected?.phone ?? ''}
                      disabled={
                        busy ||
                        (mode === 'edit' &&
                          (selected?.suppressed === true || selected?.voiceConsent === 'RECORDED'))
                      }
                      aria-describedby="contact-phone-hint"
                    />
                    <span id="contact-phone-hint" className="field-hint">
                      Use an international number or a Uganda local number. The server normalizes it
                      to E.164. Phone changes are allowed only without consent evidence, suppression
                      or campaign history. Restricted records must be kept; create a separate
                      contact for a different number. Consent does not transfer.
                    </span>
                  </div>
                  <div className="field">
                    <label htmlFor="contact-name">Name (optional)</label>
                    <input
                      id="contact-name"
                      name="name"
                      maxLength={200}
                      defaultValue={selected?.name ?? ''}
                      disabled={busy}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="contact-email">Email (optional)</label>
                    <input
                      id="contact-email"
                      name="email"
                      type="email"
                      maxLength={254}
                      defaultValue={selected?.email ?? ''}
                      disabled={busy}
                    />
                  </div>
                </>
              )}
              <button
                className={`button-secondary ${mode === 'delete' ? 'button-danger' : ''}`}
                disabled={busy}
              >
                {busy ? 'Saving…' : mode === 'delete' ? 'Confirm deletion' : 'Save Contact'}
              </button>
            </form>
          )}
          <button
            className="button-secondary contact-close"
            disabled={busy}
            onClick={() => {
              setMode(null);
              setSelected(null);
            }}
          >
            Close
          </button>
        </section>
      )}
    </>
  );
}
