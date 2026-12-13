'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent, use } from 'react';

import Link from 'next/link';

import { api, ApiError } from '../../../../lib/api';
import { resolveTariffAccess, type TariffAccess } from '../../../../lib/tariff-access';
import { toDateTimeLocal, validateTariffDraft } from '../../../../lib/tariff-draft';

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
  return minor;
}

function tariffEffective(date: string): string {
  return new Date(date).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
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
  const [editingId, setEditingId] = useState<string | null>(null);

  const [createName, setCreateName] = useState('');
  const [createCurrency, setCreateCurrency] = useState('UGX');
  const [createRate, setCreateRate] = useState('');
  const [createCustomerCharge, setCreateCustomerCharge] = useState('');
  const [createEffectiveFrom, setCreateEffectiveFrom] = useState('');
  const [createEffectiveUntil, setCreateEffectiveUntil] = useState('');
  const [createProvider, setCreateProvider] = useState('');
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState('');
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
        setAccess(
          resolveTariffAccess({
            organizationId,
            platformRole: typeof me.platformRole === 'string' ? me.platformRole : null,
            memberships: Array.isArray(me.memberships) ? me.memberships : [],
          }),
        );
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
    setEditingId(null);
    setCreateName('');
    setCreateCurrency('UGX');
    setCreateRate('');
    setCreateCustomerCharge('');
    setCreateEffectiveFrom('');
    setCreateEffectiveUntil('');
    setCreateProvider('');
  }

  function startEdit(tariff: TariffRow) {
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
      await api(editingId ? `${basePath}/${editingId}` : basePath, {
        method: editingId ? 'PATCH' : 'POST',
        body: JSON.stringify(validation.value),
      });
      resetForm();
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
    <main className="operations-shell platform-admin-shell">
      <header className="topbar">
        <div>
          <span className="eyebrow">TRUEVINE VOICE · PLATFORM ADMIN</span>
          <h1>Voice Tariffs</h1>
        </div>
        <Link className="quiet-button" href="/billing">
          Billing
        </Link>
        <Link className="quiet-button" href="/">
          Operations home
        </Link>
      </header>

      {state === 'loading' ? (
        <p>Loading tariffs…</p>
      ) : state === 'denied' ? (
        <>
          <p className="notice form-error" role="alert">
            {error || 'This account does not have billing access for this organization.'}
          </p>
          <button type="button" onClick={retryLoad}>
            Retry
          </button>
        </>
      ) : state === 'error' ? (
        <>
          <p className="notice form-error" role="alert">
            {error}
          </p>
          <button type="button" onClick={retryLoad}>
            Retry
          </button>
        </>
      ) : (
        <>
          <section className="card">
            <div className="section-heading">
              <h2>
                Organization: {access?.organizationName || organizationId}
              </h2>
              <span>Voice tariff management</span>
            </div>
            <p className="footnote">
              Tariffs control per-second voice pricing for this organization. Only approved tariffs
              can be used to activate campaigns.
            </p>

            <h3>Existing tariffs</h3>
            {tariffs.length === 0 ? (
              <p className="footnote">No tariffs defined for this organization.</p>
            ) : (
              <div className="table-wrap">
                <table className="platform-admin-table">
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>Provider</th>
                      <th>Currency</th>
                      <th>Rate / sec</th>
                      <th>Customer charge</th>
                      <th>Effective from</th>
                      <th>Effective until</th>
                      <th>Status</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tariffs.map((tariff) => (
                      <tr key={tariff.id}>
                        <td>{tariff.name}</td>
                        <td>{tariff.provider}</td>
                        <td>{tariff.currency}</td>
                        <td>
                          {tariffRate(tariff.ratePerSecondMinor)}
                          {` ${tariff.currency}`}
                        </td>
                        <td>{tariffRate(tariff.customerChargeMinor)}</td>
                        <td>{tariffEffective(tariff.effectiveFrom)}</td>
                        <td>
                          {tariff.effectiveUntil
                            ? tariffEffective(tariff.effectiveUntil)
                            : '—'}
                        </td>
                        <td>
                          <span
                            className={`status status-${typeof tariff.status === 'string' ? tariff.status.toLowerCase() : ''}`}
                          >
                            {tariffStatusLabel(typeof tariff.status === 'string' ? tariff.status : '')}
                          </span>
                        </td>
                        <td>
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

            <h3>{editingId ? 'Edit draft tariff' : 'Create draft tariff'}</h3>
            <p className="footnote">
              {editingId
                ? 'Only a draft can be edited. Saving replaces the draft details; an approved tariff is immutable and must be replaced by a new tariff with its own effective window.'
                : 'Draft tariffs must be approved by a billing administrator before campaigns can use them. Rates are in minor units per second.'}
            </p>
            {createError && (
              <p className="notice form-error" role="alert">
                {createError}
              </p>
            )}
            {canWrite ? (
              <form className="search-bar" onSubmit={submitTariff}>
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
                  Rate per second (minor units)
                  <input
                    value={createRate}
                    onChange={(event) => setCreateRate(event.target.value)}
                    placeholder="e.g. 100"
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    maxLength={19}
                    autoComplete="off"
                  />
                </label>
                <label>
                  Customer charge (minor units)
                  <input
                    value={createCustomerCharge}
                    onChange={(event) => setCreateCustomerCharge(event.target.value)}
                    placeholder="e.g. 0"
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    maxLength={19}
                    autoComplete="off"
                  />
                </label>
                <label>
                  Effective from
                  <input
                    value={createEffectiveFrom}
                    onChange={(event) => setCreateEffectiveFrom(event.target.value)}
                    type="datetime-local"
                  />
                </label>
                <label>
                  Effective until (optional)
                  <input
                    value={createEffectiveUntil}
                    onChange={(event) => setCreateEffectiveUntil(event.target.value)}
                    type="datetime-local"
                  />
                </label>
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
            ) : access === null ? (
              // Permission not known yet: do not claim denial before /me resolves.
              <p className="field-hint" role="status">
                Checking your tariff permissions…
              </p>
            ) : (
              <p className="field-hint">Your role cannot create or manage tariffs.</p>
            )}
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
