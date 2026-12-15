'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent, use } from 'react';

import Link from 'next/link';

import { api, ApiError } from '../../../../lib/api';
import { resolveTariffAccess, type TariffAccess } from '../../../../lib/tariff-access';
import { toDateTimeLocal, validateTariffDraft } from '../../../../lib/tariff-draft';
import { ModalDialog } from '../../../modal-dialog';

export type TariffRow = {
  readonly id: string;
  readonly name: string;
  readonly status: string;
  readonly provider: string;
  readonly currency: string;
  // Integer minor units serialized as decimal strings by the API; never
  // parse these through Number, which would lose precision above 2^53.
  readonly ratePerSecondMinor: string;
  readonly customerChargeMinor: string;
  readonly effectiveFrom: string;
  readonly effectiveUntil: string | null;
};

export type TariffStatus = 'DRAFT' | 'APPROVED' | 'REVOKED';

function tariffStatusLabel(status: string): string {
  switch (status) {
    case 'DRAFT':
      return 'Draft';
    case 'APPROVED':
      return 'Approved';
    case 'REVOKED':
      return 'Revoked';
    default:
      return status;
  }
}

function tariffRate(minor: string): string {
  if (!/^[0-9]+$/.test(minor.trim())) return 'Unavailable';
  try {
    return BigInt(minor).toLocaleString('en-UG');
  } catch {
    return 'Unavailable';
  }
}

function tariffMoney(minor: string, currency: string): string {
  return `${currency} ${tariffRate(minor)}`;
}

function tariffPerMinute(ratePerSecondMinor: string, currency: string): string {
  if (!/^[0-9]+$/.test(ratePerSecondMinor.trim())) return `${currency} unavailable`;
  try {
    return `${currency} ${(BigInt(ratePerSecondMinor) * 60n).toLocaleString('en-UG')}`;
  } catch {
    return `${currency} unavailable`;
  }
}

function tariffEffective(date: string): string {
  const value = new Date(date);
  if (Number.isNaN(value.getTime())) return 'Unavailable';
  return `${value.toLocaleString('en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'UTC',
  })} UTC`;
}

type MembershipSummary = {
  readonly organizationId: string;
  readonly organizationName: string;
  readonly permissions: readonly string[];
};

type MeView = {
  readonly platformRole: string | null;
  readonly memberships: readonly MembershipSummary[];
};

type OrganizationView = {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
};

type PageState = 'loading' | 'denied' | 'error' | 'empty' | 'populated';

function messageFor(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return 'Your session has expired. Sign in again.';
    if (error.status === 403)
      return 'This account does not have billing access for this organization.';
    if (error.status === 404) return 'Organization or tariffs not found.';
    if (error.status >= 500) return 'Service is temporarily unavailable. Try again.';
  }
  return fallback;
}

export default function OrganizationTariffsPage({
  params,
}: {
  params: Promise<{ readonly organizationId: string }>;
}) {
  const { organizationId } = use(params);
  const [state, setState] = useState<PageState>('loading');
  const [tariffs, setTariffs] = useState<TariffRow[]>([]);
  const [error, setError] = useState('');
  const [access, setAccess] = useState<TariffAccess | null>(null);
  const [platformOrganization, setPlatformOrganization] = useState<OrganizationView | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);

  const [createName, setCreateName] = useState('');
  const [createCurrency, setCreateCurrency] = useState('UGX');
  const [createRate, setCreateRate] = useState('');
  const [createCustomerCharge, setCreateCustomerCharge] = useState('');
  const [createEffectiveFrom, setCreateEffectiveFrom] = useState('');
  const [createEffectiveUntil, setCreateEffectiveUntil] = useState('');
  const [createProvider, setCreateProvider] = useState('');
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState('');
  const [success, setSuccess] = useState('');
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState('');

  const latestRequest = useRef(0);

  const load = useCallback(() => {
    const requestId = ++latestRequest.current;
    return api<TariffRow[]>(`/admin/organizations/${organizationId}/tariffs`)
      .then((rows) => {
        if (requestId !== latestRequest.current) return;
        if (!Array.isArray(rows)) {
          // A malformed payload is a load failure, never an empty tariff list.
          setError('Failed to load tariffs.');
          setState('error');
          return;
        }
        setTariffs(rows);
        setState(rows.length === 0 ? 'empty' : 'populated');
        setError('');
      })
      .catch((caught) => {
        if (requestId === latestRequest.current) {
          setError(messageFor(caught, 'Failed to load tariffs.'));
          if (caught instanceof ApiError && caught.status === 403) setState('denied');
          else setState('error');
        }
      });
  }, [organizationId]);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const me = await api<MeView>('/me');
        if (!active) return;
        const platformRole = typeof me.platformRole === 'string' ? me.platformRole : null;
        const memberships = Array.isArray(me.memberships) ? me.memberships : [];
        setAccess(
          resolveTariffAccess({
            organizationId,
            platformRole,
            memberships,
          }),
        );
        // Platform operators may administer an organization without holding a
        // customer membership. Load the authoritative name through the same
        // platform-billing read boundary instead of displaying a generic
        // placeholder or trusting the URL as a label.
        if (
          platformRole &&
          !memberships.some((membership) => membership.organizationId === organizationId)
        ) {
          try {
            const organization = await api<OrganizationView>(
              `/platform/billing/organizations/${organizationId}`,
            );
            if (active) setPlatformOrganization(organization);
          } catch {
            // The tariff page still has its normal API error/permission state;
            // a failed optional label lookup must not grant access or block
            // tariff reads.
          }
        } else {
          setPlatformOrganization(null);
        }
      } catch {
        if (active) {
          setAccess(
            resolveTariffAccess({ organizationId, platformRole: null, memberships: [] }),
          );
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [organizationId]);

  useEffect(() => {
    void load();
  }, [load]);

  function resetForm() {
    setFormOpen(false);
    setEditingId(null);
    setCreateError('');
    setActionError('');
    setCreateName('');
    setCreateCurrency('UGX');
    setCreateRate('');
    setCreateCustomerCharge('');
    setCreateEffectiveFrom('');
    setCreateEffectiveUntil('');
    setCreateProvider('');
  }

  function startEdit(tariff: TariffRow) {
    setFormOpen(true);
    setEditingId(tariff.id);
    setCreateName(tariff.name);
    setCreateCurrency(tariff.currency);
    setCreateRate(tariff.ratePerSecondMinor);
    setCreateCustomerCharge(tariff.customerChargeMinor);
    setCreateEffectiveFrom(toDateTimeLocal(tariff.effectiveFrom));
    setCreateEffectiveUntil(
      tariff.effectiveUntil ? toDateTimeLocal(tariff.effectiveUntil) : '',
    );
    setCreateProvider(tariff.provider);
    setCreateError('');
    setActionError('');
  }

  async function submitTariff(event: FormEvent) {
    event.preventDefault();
    setCreateError('');
    setSuccess('');
    // Amounts are integer minor units end-to-end (see lib/tariff-draft):
    // no floating-point conversion, and no x100 scaling — the operator
    // enters minor units and those exact units are stored.
    const validation = validateTariffDraft({
      name: createName,
      currency: createCurrency,
      ratePerSecondMinor: createRate,
      customerChargeMinor: createCustomerCharge,
      effectiveFrom: createEffectiveFrom,
      effectiveUntil: createEffectiveUntil,
      provider: createProvider,
    });
    if (!validation.ok) {
      setCreateError(validation.error);
      return;
    }
    const basePath = access?.writeBasePath;
    if (!basePath) {
      setCreateError('Your role cannot create or manage tariffs.');
      return;
    }

    setCreateBusy(true);
    try {
      const wasEditing = editingId !== null;
      await api(editingId ? `${basePath}/${editingId}` : basePath, {
        method: editingId ? 'PATCH' : 'POST',
        body: JSON.stringify(validation.value),
      });
      resetForm();
      setSuccess(wasEditing ? 'Draft tariff updated.' : 'Draft tariff created.');
      setState('loading');
      setError('');
      void load();
    } catch (caught) {
      setCreateError(
        caught instanceof ApiError && caught.detail
          ? caught.detail
          : messageFor(
              caught,
              editingId ? 'Failed to save tariff changes.' : 'Failed to create tariff.',
            ),
      );
    } finally {
      setCreateBusy(false);
    }
  }

  function retryLoad(): void {
    setState('loading');
    setError('');
    void load();
  }

  async function changeTariffStatus(tariffId: string, status: TariffStatus) {
    const basePath = access?.writeBasePath;
    if (!basePath) return;
    setActionBusy(tariffId);
    setActionError('');
    try {
      await api(`${basePath}/${tariffId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      if (editingId === tariffId) resetForm();
      setSuccess(status === 'APPROVED' ? 'Tariff approved.' : 'Tariff revoked.');
      setError('');
      void load();
    } catch (caught) {
      setActionError(
        caught instanceof ApiError && caught.detail
          ? caught.detail
          : messageFor(caught, `Failed to ${status.toLowerCase()} tariff.`),
      );
    } finally {
      setActionBusy(null);
    }
  }

  const canWrite = access?.canWrite === true;

  return (
    <main className="operations-shell platform-admin-shell mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
      <header className="mb-6 flex flex-col items-start gap-4 md:flex-row md:items-start md:justify-between">
        <div className="min-w-0">
          <span className="eyebrow">TRUEVINE VOICE · PLATFORM ADMIN</span>
          <h1 className="mt-1 text-3xl font-semibold tracking-tight sm:text-4xl">Voice Tariffs</h1>
        </div>
        <div className="flex w-full flex-wrap gap-2 md:w-auto md:justify-end">
          <Link className="quiet-button" href="/billing">
            Billing
          </Link>
          <Link className="quiet-button" href="/">
            Operations home
          </Link>
        </div>
      </header>

      {state === 'loading' ? (
        <p className="notice" role="status">
          Loading tariffs…
        </p>
      ) : state === 'denied' ? (
        <>
          <p className="notice form-error" role="alert">
            {error || 'This account does not have billing access for this organization.'}
          </p>
          <button type="button" className="mt-3 w-full sm:w-auto" onClick={retryLoad}>
            Retry
          </button>
        </>
      ) : state === 'error' ? (
        <>
          <p className="notice form-error" role="alert">
            {error}
          </p>
          <button type="button" className="mt-3 w-full sm:w-auto" onClick={retryLoad}>
            Retry
          </button>
        </>
      ) : (
        <>
          {success && (
            <p className="notice form-success mb-4" role="status">
              {success}
            </p>
          )}
          <section className="card overflow-hidden">
            <div className="mb-4 flex flex-col gap-3 border-b border-[var(--card-border)] pb-4 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0">
                <h2 className="text-xl font-semibold">
                  {access?.organizationName || platformOrganization?.name || 'Organization'}
                </h2>
                <details className="mt-1 text-sm text-[var(--muted-fg)]">
                  <summary className="cursor-pointer">Show organization identifier</summary>
                  <code className="mt-2 block break-all text-xs">{organizationId}</code>
                </details>
              </div>
              <span className="text-sm text-[var(--muted-fg)]">Voice tariff management</span>
            </div>
            <p className="footnote max-w-3xl">
              Tariffs define the provider cost per billable second and the customer charge per call
              attempt. Only approved tariffs can be used to activate campaigns. All effective times
              below are shown in UTC.
            </p>

            <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <h3 className="text-lg font-semibold">Existing tariffs</h3>
              {canWrite && (
                <button
                  type="button"
                  className="w-full sm:w-auto"
                  onClick={() => {
                    resetForm();
                    setFormOpen(true);
                  }}
                >
                  Create draft tariff
                </button>
              )}
            </div>
            {tariffs.length === 0 ? (
              <p className="mt-2 rounded-lg border border-dashed border-[var(--card-border)] p-4 text-sm text-[var(--muted-fg)]">
                No tariffs defined for this organization.
              </p>
            ) : (
              <div className="table-wrap">
                <table className="platform-admin-table tariff-table">
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>Provider</th>
                      <th>Currency</th>
                      <th>Provider cost / sec</th>
                      <th>Provider cost / min</th>
                      <th>Customer charge / attempt</th>
                      <th>Effective from (UTC)</th>
                      <th>Effective until (UTC)</th>
                      <th>Status</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tariffs.map((tariff) => (
                      <tr key={tariff.id}>
                        <td data-label="Name">{tariff.name}</td>
                        <td data-label="Provider">{tariff.provider}</td>
                        <td data-label="Currency">{tariff.currency}</td>
                        <td data-label="Provider cost / sec">
                          {tariffMoney(tariff.ratePerSecondMinor, tariff.currency)}
                        </td>
                        <td data-label="Provider cost / min">
                          {tariffPerMinute(tariff.ratePerSecondMinor, tariff.currency)}
                        </td>
                        <td data-label="Customer charge / attempt">
                          {tariffMoney(tariff.customerChargeMinor, tariff.currency)}
                        </td>
                        <td data-label="Effective from (UTC)">
                          <time dateTime={tariff.effectiveFrom}>
                            {tariffEffective(tariff.effectiveFrom)}
                          </time>
                        </td>
                        <td data-label="Effective until (UTC)">
                          {tariff.effectiveUntil ? (
                            <time dateTime={tariff.effectiveUntil}>
                              {tariffEffective(tariff.effectiveUntil)}
                            </time>
                          ) : (
                            'Open-ended'
                          )}
                        </td>
                        <td data-label="Status">
                          <span
                            className={`status status-${typeof tariff.status === 'string' ? tariff.status.toLowerCase() : ''}`}
                          >
                            {tariffStatusLabel(typeof tariff.status === 'string' ? tariff.status : '')}
                          </span>
                        </td>
                        <td data-label="Actions">
                          {canWrite && tariff.status === 'DRAFT' && (
                            <>
                              <button
                                type="button"
                                disabled={actionBusy === tariff.id}
                                onClick={() => startEdit(tariff)}
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                disabled={actionBusy === tariff.id}
                                onClick={() => void changeTariffStatus(tariff.id, 'APPROVED')}
                              >
                                {actionBusy === tariff.id ? 'Approving…' : 'Approve'}
                              </button>
                            </>
                          )}
                          {canWrite && tariff.status === 'APPROVED' && (
                            <>
                              <button
                                type="button"
                                disabled={actionBusy === tariff.id}
                                onClick={() => void changeTariffStatus(tariff.id, 'REVOKED')}
                              >
                                {actionBusy === tariff.id ? 'Revoking…' : 'Revoke'}
                              </button>
                            </>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {formOpen && canWrite && (
              <ModalDialog
                title={editingId ? 'Edit draft tariff' : 'Create draft tariff'}
                onCancel={resetForm}
                busy={createBusy}
              >
                <p className="mb-4 text-sm text-[var(--muted-fg)]">
                  {editingId
                    ? 'Only a draft can be edited. Approved tariffs are immutable.'
                    : 'Draft tariffs require billing approval before campaigns can use them.'}
                </p>
                <p className="field-hint">
                  Provider cost is the per-second rate paid to the voice provider. Customer charge
                  is a fixed amount per call attempt. Enter integer minor units; no decimal or
                  floating-point conversion is applied.
                </p>
                <p className="field-hint">
                  Effective times use your browser&apos;s local time when entered and are stored and
                  displayed in UTC. Approved tariff windows cannot overlap; touching boundaries also
                  count as overlap.
                </p>
                {createError && (
                  <p className="notice form-error" role="alert">
                    {createError}
                  </p>
                )}
                <form className="grid gap-4" onSubmit={submitTariff}>
                <label>
                  Name
                  <input
                    value={createName}
                    onChange={(event) => setCreateName(event.target.value)}
                    placeholder="e.g. Standard UGX"
                    maxLength={120}
                  />
                </label>
                <label>
                  Currency
                  <input
                    value={createCurrency}
                    onChange={(event) => setCreateCurrency(event.target.value)}
                    placeholder="UGX"
                    maxLength={3}
                  />
                </label>
                <label>
                  Provider cost per second (minor units)
                  <input
                    aria-describedby="tariff-rate-help"
                    value={createRate}
                    onChange={(event) => setCreateRate(event.target.value)}
                    placeholder="e.g. 100"
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    maxLength={19}
                    autoComplete="off"
                  />
                  <small id="tariff-rate-help" className="field-hint">
                    The amount paid per billable second, in {createCurrency.trim().toUpperCase() || 'the selected currency'}.
                  </small>
                </label>
                <label>
                  Customer charge per call attempt (minor units)
                  <input
                    aria-describedby="tariff-charge-help"
                    value={createCustomerCharge}
                    onChange={(event) => setCreateCustomerCharge(event.target.value)}
                    placeholder="e.g. 0"
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    maxLength={19}
                    autoComplete="off"
                  />
                  <small id="tariff-charge-help" className="field-hint">
                    Fixed customer-facing charge per call attempt, in {createCurrency.trim().toUpperCase() || 'the selected currency'}.
                  </small>
                </label>
                <label>
                  Effective from (browser local time)
                  <input
                    aria-describedby="tariff-window-help"
                    value={createEffectiveFrom}
                    onChange={(event) => setCreateEffectiveFrom(event.target.value)}
                    type="datetime-local"
                  />
                </label>
                <label>
                  Effective until (browser local time, optional)
                  <input
                    aria-describedby="tariff-window-help"
                    value={createEffectiveUntil}
                    onChange={(event) => setCreateEffectiveUntil(event.target.value)}
                    type="datetime-local"
                  />
                </label>
                <small id="tariff-window-help" className="field-hint">
                  Stored and reviewed as UTC. The end must be after the start.
                </small>
                <label>
                  Provider
                  <input
                    value={createProvider}
                    onChange={(event) => setCreateProvider(event.target.value)}
                    placeholder="e.g. generic"
                    maxLength={32}
                  />
                </label>
                <button disabled={createBusy} type="submit">
                  {editingId
                    ? createBusy
                      ? 'Saving…'
                      : 'Save draft changes'
                    : createBusy
                      ? 'Creating…'
                      : 'Create draft tariff'}
                </button>
                {editingId && (
                  <button type="button" className="quiet-button" onClick={resetForm}>
                    Cancel edit
                  </button>
                )}
                </form>
              </ModalDialog>
            )}
            {!canWrite
              ? access === null
                ? <p className="field-hint" role="status">
                    Checking your tariff permissions…
                  </p>
                : <p className="field-hint">Your role cannot create or manage tariffs.</p>
              : null}
            {actionError && (
              <p className="notice form-error" role="alert">
                {actionError}
              </p>
            )}
          </section>
        </>
      )}
    </main>
  );
}
