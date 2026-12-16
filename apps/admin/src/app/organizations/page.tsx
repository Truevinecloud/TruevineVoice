'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';

import { api, ApiError } from '../../lib/api';
import { ModalDialog } from '../modal-dialog';

type OrganizationStatus = 'PENDING_ACTIVATION' | 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED';

type Organization = {
  id: string;
  name: string;
  slug: string;
  status: OrganizationStatus;
  createdAt: string;
  campaignCount: number;
  ownerEmail?: string | null;
  businessEmail?: string | null;
  walletBalances?: { currency: string; amountMinor: string }[];
};

type OwnerCandidate = {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  organizations: { name: string; role: string }[];
};

export type OnboardingForm = {
  organizationName: string;
  businessEmail: string;
  businessPhone: string;
  country: string;
  address: string;
  ownerEmail: string;
  ownerFirstName: string;
  ownerLastName: string;
  ownerPhone: string;
  billingName: string;
  billingEmail: string;
  billingAddress: string;
};

export type OnboardingStep = 1 | 2 | 3;
type OnboardingField = keyof OnboardingForm;
type TransitionAction = 'suspend' | 'reactivate' | 'archive' | 'restore';
type RestoreStatus = 'SUSPENDED' | 'PENDING_ACTIVATION';

export const emptyOnboardingForm: OnboardingForm = {
  organizationName: '',
  businessEmail: '',
  businessPhone: '',
  country: 'UG',
  address: '',
  ownerEmail: '',
  ownerFirstName: '',
  ownerLastName: '',
  ownerPhone: '',
  billingName: '',
  billingEmail: '',
  billingAddress: '',
};

const STEP_FIELDS: Record<OnboardingStep, readonly OnboardingField[]> = {
  1: ['organizationName', 'businessEmail', 'businessPhone', 'country', 'address'],
  2: ['ownerFirstName', 'ownerLastName', 'ownerEmail', 'ownerPhone'],
  3: ['billingName', 'billingEmail', 'billingAddress'],
};

const REQUIRED_FIELDS = new Set<OnboardingField>([
  'organizationName',
  'businessEmail',
  'country',
  'ownerEmail',
  'billingName',
  'billingEmail',
  'billingAddress',
]);

const EMAIL_FIELDS = new Set<OnboardingField>(['businessEmail', 'ownerEmail', 'billingEmail']);

const FIELD_LABELS: Record<OnboardingField, string> = {
  organizationName: 'Organization name',
  businessEmail: 'Business email',
  businessPhone: 'Business phone',
  country: 'Country',
  address: 'Business address',
  ownerEmail: 'Owner email',
  ownerFirstName: 'Owner first name',
  ownerLastName: 'Owner last name',
  ownerPhone: 'Owner phone',
  billingName: 'Billing name',
  billingEmail: 'Billing email',
  billingAddress: 'Billing address',
};

const STEP_TITLES: Record<OnboardingStep, string> = {
  1: 'Organization details',
  2: 'Organization owner',
  3: 'Billing profile',
};

const REASON_OPTIONS = [
  { value: 'routine_administration', label: 'Routine administration' },
  { value: 'customer_request', label: 'Customer request' },
  { value: 'correction', label: 'Data correction' },
  { value: 'membership_request', label: 'Membership request' },
  { value: 'security_incident', label: 'Security incident' },
] as const;

function apiErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError && error.detail) return error.detail;
  return fallback;
}

function statusLabel(status: OrganizationStatus): string {
  return status
    .toLowerCase()
    .replaceAll('_', ' ')
    .replace(/\b\w/g, (character) => character.toUpperCase());
}

function statusClass(status: OrganizationStatus): string {
  return `status status-${status.toLowerCase()}`;
}

function invitationLabel(status: string): string {
  return status === 'sent'
    ? 'The owner invitation was sent.'
    : 'Invitation delivery failed; resend it from the invitation workflow.';
}

export function validateOnboardingFields(
  form: OnboardingForm,
  fields: readonly OnboardingField[],
): Partial<Record<OnboardingField, string>> {
  const errors: Partial<Record<OnboardingField, string>> = {};
  for (const field of fields) {
    const value = form[field].trim();
    if (REQUIRED_FIELDS.has(field) && !value) {
      errors[field] = `${FIELD_LABELS[field]} is required.`;
      continue;
    }
    if (EMAIL_FIELDS.has(field) && value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      errors[field] = 'Enter a valid email address.';
    }
    if (field === 'country' && value && !/^[A-Z]{2}$/.test(value)) {
      errors[field] = 'Use a two-letter country code.';
    }
  }
  return errors;
}

function walletSummary(organization: Organization): string {
  return organization.walletBalances?.length
    ? organization.walletBalances
        .map((balance) => `${balance.amountMinor} ${balance.currency}`)
        .join(', ')
    : '0 UGX';
}

function ownerName(candidate: OwnerCandidate): string {
  return candidate.firstName || candidate.lastName
    ? `${candidate.firstName ?? ''} ${candidate.lastName ?? ''}`.trim()
    : candidate.email;
}

export default function OrganizationsPage() {
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [onboardOpen, setOnboardOpen] = useState(false);
  const [onboardingStep, setOnboardingStep] = useState<OnboardingStep>(1);
  const [editTarget, setEditTarget] = useState<Organization | null>(null);
  const [editName, setEditName] = useState('');
  const [editReason, setEditReason] = useState('');
  const [transitionTarget, setTransitionTarget] = useState<{
    organization: Organization;
    action: TransitionAction;
  } | null>(null);
  const [transitionReason, setTransitionReason] = useState('routine_administration');
  const [transitionJustification, setTransitionJustification] = useState('');
  const [restoreStatus, setRestoreStatus] = useState<RestoreStatus>('SUSPENDED');
  const [form, setForm] = useState<OnboardingForm>(emptyOnboardingForm);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [message, setMessage] = useState('');
  const [modalError, setModalError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<OnboardingField, string>>>({});
  const [requestKey, setRequestKey] = useState(() => crypto.randomUUID());
  const [page, setPage] = useState(1);
  const [ownerCandidate, setOwnerCandidate] = useState<OwnerCandidate | null>(null);
  const [ownerCheckMessage, setOwnerCheckMessage] = useState('');
  const [ownerCheckError, setOwnerCheckError] = useState('');
  const [ownerCheckBusy, setOwnerCheckBusy] = useState(false);
  const [selectedOwnerId, setSelectedOwnerId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      setOrganizations(await api<Organization[]>('/platform/operations/organizations'));
    } catch (error) {
      setLoadError(apiErrorMessage(error, 'Organizations could not be loaded.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const filtered = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    return organizations.filter((organization) => {
      const searchable = [
        organization.name,
        organization.slug,
        organization.ownerEmail ?? '',
        organization.businessEmail ?? '',
      ]
        .join(' ')
        .toLowerCase();
      return (
        (!normalizedQuery || searchable.includes(normalizedQuery)) &&
        (!status || organization.status === status)
      );
    });
  }, [organizations, query, status]);

  const pageSize = 25;
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const visible = filtered.slice((page - 1) * pageSize, page * pageSize);

  function openOnboarding() {
    setOnboardOpen(true);
    setOnboardingStep(1);
    setForm(emptyOnboardingForm);
    setFieldErrors({});
    setModalError('');
    setOwnerCandidate(null);
    setOwnerCheckMessage('');
    setOwnerCheckError('');
    setSelectedOwnerId(null);
  }

  function closeOnboarding() {
    if (!busy) setOnboardOpen(false);
  }

  function updateForm(field: OnboardingField, value: string) {
    setForm((current) => ({ ...current, [field]: value }));
    setFieldErrors((current) => ({ ...current, [field]: undefined }));
    setModalError('');
    if (field === 'ownerEmail') {
      setOwnerCandidate(null);
      setOwnerCheckMessage('');
      setOwnerCheckError('');
      setSelectedOwnerId(null);
    }
  }

  function validateStep(step: OnboardingStep): boolean {
    const errors = validateOnboardingFields(form, STEP_FIELDS[step]);
    if (step === 2 && ownerCandidate && !selectedOwnerId) {
      setOwnerCheckError('Select the verified existing account or change the owner email.');
    }
    setFieldErrors((current) => ({ ...current, ...errors }));
    return Object.keys(errors).length === 0 && !(step === 2 && ownerCandidate && !selectedOwnerId);
  }

  async function checkOwner() {
    const errors = validateOnboardingFields(form, ['ownerEmail']);
    setFieldErrors((current) => ({ ...current, ...errors }));
    setOwnerCheckError('');
    setOwnerCheckMessage('');
    setOwnerCandidate(null);
    setSelectedOwnerId(null);
    if (errors.ownerEmail || !form.ownerEmail.trim()) return;

    setOwnerCheckBusy(true);
    try {
      const candidates = await api<OwnerCandidate[]>(
        `/platform/operations/owner-candidates?email=${encodeURIComponent(form.ownerEmail.trim())}`,
      );
      const candidate = candidates[0] ?? null;
      setOwnerCandidate(candidate);
      setOwnerCheckMessage(
        candidate
          ? 'An existing account was found. Explicit selection is required before onboarding.'
          : 'No existing account was found. A new owner invitation will be created.',
      );
    } catch (error) {
      setOwnerCheckError(apiErrorMessage(error, 'Existing-user verification failed.'));
    } finally {
      setOwnerCheckBusy(false);
    }
  }

  async function onboard(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setModalError('');
    if (onboardingStep !== 3) {
      if (validateStep(onboardingStep)) {
        setOnboardingStep((current) => (current + 1) as OnboardingStep);
      }
      return;
    }
    if (!validateStep(3)) return;

    setBusy(true);
    try {
      const result = await api<{
        organizationId: string;
        organizationName: string;
        invitationStatus: string;
      }>('/platform/operations/organizations/onboard', {
        method: 'POST',
        headers: { 'Idempotency-Key': requestKey },
        body: JSON.stringify({
          ...form,
          currency: 'UGX',
          existingUserId: selectedOwnerId ?? undefined,
        }),
      });
      setMessage(
        `Organization "${result.organizationName}" was created. ${invitationLabel(result.invitationStatus)}`,
      );
      setOnboardOpen(false);
      setForm(emptyOnboardingForm);
      setOwnerCandidate(null);
      setSelectedOwnerId(null);
      setRequestKey(crypto.randomUUID());
      await load();
    } catch (error) {
      setModalError(apiErrorMessage(error, 'Onboarding failed. Review the form and try again.'));
    } finally {
      setBusy(false);
    }
  }

  function openEdit(organization: Organization) {
    setEditTarget(organization);
    setEditName(organization.name);
    setEditReason('');
    setModalError('');
  }

  async function saveEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editTarget || !editName.trim() || !editReason.trim()) return;
    setBusy(true);
    setModalError('');
    try {
      await api(`/platform/operations/organizations/${encodeURIComponent(editTarget.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editName.trim(),
          reasonCode: 'routine_administration',
          justification: editReason.trim(),
        }),
      });
      setEditTarget(null);
      setEditReason('');
      setMessage(`Organization "${editName.trim()}" was updated.`);
      await load();
    } catch (error) {
      setModalError(apiErrorMessage(error, 'Unable to update the organization.'));
    } finally {
      setBusy(false);
    }
  }

  function openTransition(organization: Organization, action: TransitionAction) {
    setTransitionTarget({ organization, action });
    setTransitionReason('routine_administration');
    setTransitionJustification('');
    setRestoreStatus('SUSPENDED');
    setModalError('');
  }

  async function confirmTransition(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!transitionTarget || !transitionJustification.trim()) return;
    const { organization, action } = transitionTarget;
    setBusy(true);
    setModalError('');
    try {
      await api(
        `/platform/operations/organizations/${encodeURIComponent(organization.id)}/${action}`,
        {
          method: 'POST',
          body: JSON.stringify({
            reasonCode: transitionReason,
            justification: transitionJustification.trim(),
            ...(action === 'restore' ? { status: restoreStatus } : {}),
          }),
        },
      );
      const resultLabel =
        action === 'suspend'
          ? 'suspended'
          : action === 'reactivate'
            ? 'reactivated'
            : action === 'archive'
              ? 'archived'
              : 'restored';
      setTransitionTarget(null);
      setMessage(`Organization "${organization.name}" was ${resultLabel}.`);
      await load();
    } catch (error) {
      setModalError(apiErrorMessage(error, `Unable to ${action} the organization.`));
    } finally {
      setBusy(false);
    }
  }

  function actionLabel(action: TransitionAction): string {
    return action === 'reactivate' ? 'Reactivate' : action[0]!.toUpperCase() + action.slice(1);
  }

  function actionDescription(action: TransitionAction): string {
    if (action === 'archive') {
      return 'Archiving is reversible and never deletes tenant data, wallet entries, invitations, or audit history.';
    }
    if (action === 'restore') {
      return 'Restoration changes lifecycle state only. It does not restart campaigns or activate providers.';
    }
    return action === 'suspend'
      ? 'Suspension blocks tenant activity while preserving all records.'
      : 'Reactivation restores the organization to active lifecycle state.';
  }

  function renderInput(
    field: OnboardingField,
    options: { type?: string; required?: boolean; autoComplete?: string } = {},
  ) {
    const error = fieldErrors[field];
    const required = options.required ?? REQUIRED_FIELDS.has(field);
    return (
      <label className="form-field" htmlFor={`onboarding-${field}`} key={field}>
        <span>
          {FIELD_LABELS[field]} {required && <b aria-hidden="true">*</b>}
        </span>
        <input
          id={`onboarding-${field}`}
          type={options.type ?? 'text'}
          value={form[field]}
          onChange={(event) => updateForm(field, event.target.value)}
          required={required}
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={error ? `onboarding-${field}-error` : undefined}
          autoComplete={options.autoComplete}
        />
        {error && (
          <span className="form-field-error" id={`onboarding-${field}-error`} role="alert">
            {error}
          </span>
        )}
      </label>
    );
  }

  function renderTextarea(field: OnboardingField, required = false) {
    const error = fieldErrors[field];
    return (
      <label className="form-field" htmlFor={`onboarding-${field}`} key={field}>
        <span>
          {FIELD_LABELS[field]} {required && <b aria-hidden="true">*</b>}
        </span>
        <textarea
          id={`onboarding-${field}`}
          value={form[field]}
          onChange={(event) => updateForm(field, event.target.value)}
          required={required}
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={error ? `onboarding-${field}-error` : undefined}
        />
        {error && (
          <span className="form-field-error" id={`onboarding-${field}-error`} role="alert">
            {error}
          </span>
        )}
      </label>
    );
  }

  return (
    <main className="operations-shell organizations-workspace">
      <header className="page-header">
        <div>
          <p className="eyebrow">Platform management</p>
          <h1>Organizations</h1>
          <p className="subtitle">
            Onboard and manage customer organizations without changing public registration.
          </p>
        </div>
        <div className="page-actions">
          <button className="primary-button" type="button" onClick={openOnboarding}>
            Onboard Customer
          </button>
          <Link className="quiet-button" href="/organizations/invitations">
            Invitations
          </Link>
        </div>
      </header>

      {message && (
        <p role="status" className="notice notice-success">
          {message}
        </p>
      )}
      {loadError && (
        <div className="notice notice-error" role="alert">
          <p>{loadError}</p>
          <button className="button-secondary" type="button" onClick={() => void load()}>
            Retry
          </button>
        </div>
      )}

      <section
        className="card organization-directory"
        aria-labelledby="organization-directory-title"
      >
        <div className="section-heading">
          <div>
            <h2 id="organization-directory-title">Customer organizations</h2>
            <p className="section-description">
              Search by organization, slug, owner, or business contact.
            </p>
          </div>
          <span>{filtered.length} shown</span>
        </div>
        <div className="search-bar organization-filters">
          <label className="filter-field">
            <span>Search organizations</span>
            <input
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setPage(1);
              }}
              placeholder="Name, slug, or email"
              aria-label="Search organizations"
            />
          </label>
          <label className="filter-field">
            <span>Status</span>
            <select
              value={status}
              onChange={(event) => {
                setStatus(event.target.value);
                setPage(1);
              }}
              aria-label="Filter organizations by status"
            >
              <option value="">All statuses</option>
              <option value="PENDING_ACTIVATION">Pending activation</option>
              <option value="ACTIVE">Active</option>
              <option value="SUSPENDED">Suspended</option>
              <option value="ARCHIVED">Archived</option>
            </select>
          </label>
        </div>

        {loading ? (
          <div className="loading-state" role="status" aria-busy="true">
            Loading organizations…
          </div>
        ) : filtered.length === 0 ? (
          <div className="empty-state">
            <strong>No organizations match these filters.</strong>
            <span>Try a different search or status filter.</span>
          </div>
        ) : (
          <>
            <div className="table-scroll organization-table-wrap">
              <table className="organization-table">
                <caption className="sr-only">Customer organization directory</caption>
                <thead>
                  <tr>
                    <th>Organization</th>
                    <th>Owner/contact</th>
                    <th>Status</th>
                    <th>Wallet</th>
                    <th>Campaigns</th>
                    <th>Created</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((organization) => (
                    <tr key={organization.id}>
                      <td data-label="Organization">
                        <div className="organization-primary">
                          <strong>{organization.name}</strong>
                          <small>{organization.slug}</small>
                        </div>
                      </td>
                      <td data-label="Owner/contact">
                        <div className="organization-primary">
                          <span>{organization.ownerEmail ?? 'Invitation pending'}</span>
                          <small>{organization.businessEmail ?? '—'}</small>
                        </div>
                      </td>
                      <td data-label="Status">
                        <span className={statusClass(organization.status)}>
                          {statusLabel(organization.status)}
                        </span>
                      </td>
                      <td data-label="Wallet">{walletSummary(organization)}</td>
                      <td data-label="Campaigns">{organization.campaignCount}</td>
                      <td data-label="Created">
                        {new Date(organization.createdAt).toLocaleDateString()}
                      </td>
                      <td data-label="Actions">
                        <OrganizationActions
                          organization={organization}
                          busy={busy}
                          onEdit={openEdit}
                          onTransition={openTransition}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="organization-mobile-list">
              {visible.map((organization) => (
                <article className="organization-mobile-card" key={organization.id}>
                  <div className="mobile-card-heading">
                    <div className="organization-primary">
                      <strong>{organization.name}</strong>
                      <small>{organization.slug}</small>
                    </div>
                    <span className={statusClass(organization.status)}>
                      {statusLabel(organization.status)}
                    </span>
                  </div>
                  <dl className="mobile-card-details">
                    <div>
                      <dt>Owner/contact</dt>
                      <dd>{organization.ownerEmail ?? 'Invitation pending'}</dd>
                    </div>
                    <div>
                      <dt>Business email</dt>
                      <dd>{organization.businessEmail ?? '—'}</dd>
                    </div>
                    <div>
                      <dt>Wallet</dt>
                      <dd>{walletSummary(organization)}</dd>
                    </div>
                    <div>
                      <dt>Campaigns</dt>
                      <dd>{organization.campaignCount}</dd>
                    </div>
                    <div>
                      <dt>Created</dt>
                      <dd>{new Date(organization.createdAt).toLocaleDateString()}</dd>
                    </div>
                  </dl>
                  <OrganizationActions
                    organization={organization}
                    busy={busy}
                    onEdit={openEdit}
                    onTransition={openTransition}
                  />
                </article>
              ))}
            </div>
            {filtered.length > pageSize && (
              <nav aria-label="Organization pages" className="pagination">
                <button
                  className="button-secondary"
                  type="button"
                  disabled={page === 1}
                  onClick={() => setPage((value) => value - 1)}
                >
                  Previous
                </button>
                <span>
                  Page {page} of {pageCount}
                </span>
                <button
                  className="button-secondary"
                  type="button"
                  disabled={page === pageCount}
                  onClick={() => setPage((value) => value + 1)}
                >
                  Next
                </button>
              </nav>
            )}
          </>
        )}
      </section>

      {onboardOpen && (
        <ModalDialog
          title="Onboard customer"
          onCancel={closeOnboarding}
          busy={busy}
          className="modal-panel--wide"
        >
          <form className="modal-form" noValidate onSubmit={onboard}>
            <p className="modal-intro">
              Create a pending organization and send its secure owner invitation. Currency is fixed
              to UGX.
            </p>
            <ol className="wizard-steps" aria-label="Onboarding progress">
              {([1, 2, 3] as const).map((entry) => (
                <li key={entry} className={entry === onboardingStep ? 'is-current' : ''}>
                  <span>{entry}</span>
                  <strong>{STEP_TITLES[entry]}</strong>
                </li>
              ))}
            </ol>

            {modalError && (
              <div className="notice notice-error" role="alert">
                {modalError}
              </div>
            )}

            {onboardingStep === 1 && (
              <section className="wizard-section" aria-labelledby="organization-step-title">
                <div className="wizard-section-heading">
                  <p className="eyebrow">Step 1 of 3</p>
                  <h3 id="organization-step-title">Organization details</h3>
                  <p>Tell us about the customer workspace.</p>
                </div>
                {renderInput('organizationName', { autoComplete: 'organization' })}
                {renderInput('businessEmail', { type: 'email', autoComplete: 'email' })}
                {renderInput('businessPhone', {
                  type: 'tel',
                  autoComplete: 'tel',
                  required: false,
                })}
                <label className="form-field" htmlFor="onboarding-country">
                  <span>
                    Country <b aria-hidden="true">*</b>
                  </span>
                  <select
                    id="onboarding-country"
                    value={form.country}
                    onChange={(event) => updateForm('country', event.target.value)}
                    required
                    aria-invalid={fieldErrors.country ? 'true' : undefined}
                  >
                    <option value="UG">Uganda (UG)</option>
                  </select>
                  {fieldErrors.country && (
                    <span className="form-field-error" role="alert">
                      {fieldErrors.country}
                    </span>
                  )}
                </label>
                {renderTextarea('address')}
              </section>
            )}

            {onboardingStep === 2 && (
              <section className="wizard-section" aria-labelledby="owner-step-title">
                <div className="wizard-section-heading">
                  <p className="eyebrow">Step 2 of 3</p>
                  <h3 id="owner-step-title">Organization owner</h3>
                  <p>Invite a new owner or explicitly attach an existing account.</p>
                </div>
                {renderInput('ownerFirstName', { autoComplete: 'given-name', required: false })}
                {renderInput('ownerLastName', { autoComplete: 'family-name', required: false })}
                <div className="form-field-with-action">
                  {renderInput('ownerEmail', { type: 'email', autoComplete: 'email' })}
                  <button
                    className="button-secondary"
                    type="button"
                    onClick={() => void checkOwner()}
                    disabled={ownerCheckBusy || busy}
                  >
                    {ownerCheckBusy ? 'Checking…' : 'Check existing user'}
                  </button>
                </div>
                {renderInput('ownerPhone', { type: 'tel', autoComplete: 'tel', required: false })}
                {(ownerCheckMessage || ownerCheckError) && (
                  <div
                    className={ownerCheckError ? 'owner-check owner-check-error' : 'owner-check'}
                    role={ownerCheckError ? 'alert' : 'status'}
                  >
                    {ownerCheckError || ownerCheckMessage}
                  </div>
                )}
                {ownerCandidate && (
                  <div className="owner-candidate" role="status">
                    <div>
                      <strong>{ownerName(ownerCandidate)}</strong>
                      <span>{ownerCandidate.email}</span>
                      {ownerCandidate.organizations.length > 0 && (
                        <small>
                          Current memberships:{' '}
                          {ownerCandidate.organizations
                            .map((item) => `${item.name} (${item.role})`)
                            .join(', ')}
                        </small>
                      )}
                    </div>
                    <button
                      className={selectedOwnerId ? 'button-selected' : 'button-secondary'}
                      type="button"
                      onClick={() => {
                        setSelectedOwnerId(ownerCandidate.id);
                        setOwnerCheckError('');
                      }}
                    >
                      {selectedOwnerId ? 'Existing account selected' : 'Select existing account'}
                    </button>
                  </div>
                )}
                {!ownerCandidate && !ownerCheckMessage && (
                  <p className="field-help">
                    Verification is optional for a new owner, but an existing account must be
                    selected explicitly.
                  </p>
                )}
              </section>
            )}

            {onboardingStep === 3 && (
              <section className="wizard-section" aria-labelledby="billing-step-title">
                <div className="wizard-section-heading">
                  <p className="eyebrow">Step 3 of 3</p>
                  <h3 id="billing-step-title">Billing profile</h3>
                  <p>Confirm billing details, then review before creating the organization.</p>
                </div>
                {renderInput('billingName', { autoComplete: 'organization' })}
                {renderInput('billingEmail', { type: 'email', autoComplete: 'email' })}
                {renderTextarea('billingAddress', true)}
                <div className="review-panel">
                  <h4>Review organization and owner</h4>
                  <dl className="review-list">
                    <div>
                      <dt>Organization</dt>
                      <dd>{form.organizationName || 'Not provided'}</dd>
                    </div>
                    <div>
                      <dt>Business email</dt>
                      <dd>{form.businessEmail || 'Not provided'}</dd>
                    </div>
                    <div>
                      <dt>Owner</dt>
                      <dd>
                        {[form.ownerFirstName, form.ownerLastName].filter(Boolean).join(' ') ||
                          form.ownerEmail ||
                          'Not provided'}
                      </dd>
                    </div>
                    <div>
                      <dt>Owner email</dt>
                      <dd>{form.ownerEmail || 'Not provided'}</dd>
                    </div>
                    <div>
                      <dt>Currency</dt>
                      <dd>UGX</dd>
                    </div>
                  </dl>
                </div>
              </section>
            )}

            <div className="modal-actions">
              <button className="button-secondary" type="button" onClick={closeOnboarding}>
                Cancel
              </button>
              {onboardingStep > 1 && (
                <button
                  className="button-secondary"
                  type="button"
                  onClick={() => {
                    setModalError('');
                    setOnboardingStep((current) => (current - 1) as OnboardingStep);
                  }}
                  disabled={busy}
                >
                  Back
                </button>
              )}
              <button className="primary-button" disabled={busy} type="submit">
                {onboardingStep < 3 ? 'Continue' : busy ? 'Creating…' : 'Create and invite owner'}
              </button>
            </div>
          </form>
        </ModalDialog>
      )}

      {editTarget && (
        <ModalDialog
          title={`Edit ${editTarget.name}`}
          onCancel={() => {
            if (!busy) setEditTarget(null);
          }}
          busy={busy}
        >
          <form className="modal-form" onSubmit={saveEdit}>
            <p className="modal-intro">Update organization metadata. This action is audited.</p>
            {modalError && (
              <div className="notice notice-error" role="alert">
                {modalError}
              </div>
            )}
            <label className="form-field" htmlFor="edit-organization-name">
              <span>
                Organization name <b aria-hidden="true">*</b>
              </span>
              <input
                id="edit-organization-name"
                value={editName}
                onChange={(event) => setEditName(event.target.value)}
                maxLength={200}
                required
              />
            </label>
            <label className="form-field" htmlFor="edit-organization-reason">
              <span>
                Reason <b aria-hidden="true">*</b>
              </span>
              <textarea
                id="edit-organization-reason"
                value={editReason}
                onChange={(event) => setEditReason(event.target.value)}
                maxLength={300}
                required
              />
              <small>Up to 300 characters.</small>
            </label>
            <div className="modal-actions">
              <button
                className="button-secondary"
                type="button"
                onClick={() => setEditTarget(null)}
              >
                Cancel
              </button>
              <button className="primary-button" disabled={busy} type="submit">
                {busy ? 'Saving…' : 'Save changes'}
              </button>
            </div>
          </form>
        </ModalDialog>
      )}

      {transitionTarget && (
        <ModalDialog
          title={`${actionLabel(transitionTarget.action)} organization`}
          onCancel={() => {
            if (!busy) setTransitionTarget(null);
          }}
          busy={busy}
        >
          <form className="modal-form" onSubmit={confirmTransition}>
            <p className="modal-intro">
              {actionDescription(transitionTarget.action)} Organization:{' '}
              <strong>{transitionTarget.organization.name}</strong>.
            </p>
            {modalError && (
              <div className="notice notice-error" role="alert">
                {modalError}
              </div>
            )}
            {transitionTarget.action === 'restore' && (
              <label className="form-field" htmlFor="restore-status">
                <span>Restore to</span>
                <select
                  id="restore-status"
                  value={restoreStatus}
                  onChange={(event) => setRestoreStatus(event.target.value as RestoreStatus)}
                >
                  <option value="SUSPENDED">Suspended</option>
                  <option value="PENDING_ACTIVATION">Pending activation</option>
                </select>
              </label>
            )}
            <label className="form-field" htmlFor="transition-reason">
              <span>Reason code</span>
              <select
                id="transition-reason"
                value={transitionReason}
                onChange={(event) => setTransitionReason(event.target.value)}
              >
                {REASON_OPTIONS.map((option) => (
                  <option value={option.value} key={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="form-field" htmlFor="transition-justification">
              <span>
                Justification <b aria-hidden="true">*</b>
              </span>
              <textarea
                id="transition-justification"
                value={transitionJustification}
                onChange={(event) => setTransitionJustification(event.target.value)}
                maxLength={300}
                required
              />
            </label>
            <div className="modal-actions">
              <button
                className="button-secondary"
                type="button"
                onClick={() => setTransitionTarget(null)}
              >
                Cancel
              </button>
              <button
                className={
                  transitionTarget.action === 'archive' ? 'danger-button' : 'primary-button'
                }
                disabled={busy}
                type="submit"
              >
                {busy ? 'Saving…' : actionLabel(transitionTarget.action)}
              </button>
            </div>
          </form>
        </ModalDialog>
      )}
    </main>
  );
}

function OrganizationActions({
  organization,
  busy,
  onEdit,
  onTransition,
}: {
  organization: Organization;
  busy: boolean;
  onEdit: (organization: Organization) => void;
  onTransition: (organization: Organization, action: TransitionAction) => void;
}) {
  return (
    <div className="button-row organization-actions">
      <Link className="button-secondary" href={`/organizations/${organization.id}`}>
        View
      </Link>
      <button
        type="button"
        className="button-secondary"
        onClick={() => onEdit(organization)}
        disabled={busy}
      >
        Edit
      </button>
      {organization.status === 'ACTIVE' && (
        <button
          type="button"
          className="button-secondary"
          onClick={() => onTransition(organization, 'suspend')}
          disabled={busy}
        >
          Suspend
        </button>
      )}
      {organization.status === 'SUSPENDED' && (
        <button
          type="button"
          className="button-secondary"
          onClick={() => onTransition(organization, 'reactivate')}
          disabled={busy}
        >
          Reactivate
        </button>
      )}
      {organization.status !== 'ARCHIVED' && (
        <button
          type="button"
          className="button-danger-outline"
          onClick={() => onTransition(organization, 'archive')}
          disabled={busy}
        >
          Archive
        </button>
      )}
      {organization.status === 'ARCHIVED' && (
        <button
          type="button"
          className="button-secondary"
          onClick={() => onTransition(organization, 'restore')}
          disabled={busy}
        >
          Restore
        </button>
      )}
    </div>
  );
}
