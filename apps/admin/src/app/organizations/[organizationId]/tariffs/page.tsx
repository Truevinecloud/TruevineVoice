'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent, use } from 'react';

import Link from 'next/link';

import { api, ApiError } from '../../../../lib/api';
import { resolveTariffAccess, type TariffAccess } from '../../../../lib/tariff-access';
import { validateTariffDraft, toDateTimeLocal } from '../../../../lib/tariff-draft';

export type TariffRow = {
  readonly id: string;
  readonly name: string;
  readonly status: string;
  readonly provider: string;
  readonly currency: string;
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

function statusBadgeClass(status: string): string {
  switch (status) {
    case 'DRAFT':
      return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
    case 'APPROVED':
      return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
    case 'REVOKED':
      return 'bg-rose-500/15 text-rose-300 border-rose-500/30';
    default:
      return 'bg-slate-500/15 text-slate-300 border-slate-500/30';
  }
}

function minorToMajor(minor: string, currency: string): string {
  // Display integer minor units as a human-readable major-unit string without
  // floating point: split off the last 2 digits for 2-decimal currencies.
  const decimals = currency === 'UGX' ? 0 : 2;
  if (decimals === 0) return `${minor} ${currency}`;
  const padded = minor.padStart(decimals + 1, '0');
  const whole = padded.slice(0, -decimals);
  const frac = padded.slice(-decimals);
  return `${whole}.${frac} ${currency}`;
}

function tariffEffective(date: string): string {
  const d = new Date(date);
  return d.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Africa/Kampala',
  });
}

type MembershipSummary = {
  readonly organizationId: string;
  readonly organizationName: string;
  readonly permissions: readonly string[];
};

type OrganizationView = {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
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
  const [platformOrganization, setPlatformOrganization] = useState<OrganizationView | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);

  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | TariffStatus>('ALL');

  const [createName, setCreateName] = useState('');
  const [createCurrency, setCreateCurrency] = useState('UGX');
  const [createRate, setCreateRate] = useState('');
  const [createCustomerCharge, setCreateCustomerCharge] = useState('');
  const [createEffectiveFrom, setCreateEffectiveFrom] = useState('');
  const [createEffectiveUntil, setCreateEffectiveUntil] = useState('');
  const [createProvider, setCreateProvider] = useState('');
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState('');
  const [showCreate, setShowCreate] = useState(false);

  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState('');
  const [toast, setToast] = useState('');
  const [confirm, setConfirm] = useState<{ id: string; status: TariffStatus; name: string } | null>(null);

  const latestRequest = useRef(0);

  const organizationName = platformOrganization?.name || access?.organizationName || '';
  const canWrite = access?.canWrite === true;
  const writeBasePath = access?.writeBasePath ?? null;

  const load = useCallback(() => {
    const requestId = ++latestRequest.current;
    return api<TariffRow[]>(`/admin/organizations/${organizationId}/tariffs`)
      .then((rows) => {
        if (requestId !== latestRequest.current) return;
        if (!Array.isArray(rows)) {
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
            // optional label lookup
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

  function startEdit(tariff: TariffRow) {
    setEditingId(tariff.id);
    setCreateName(tariff.name);
    setCreateCurrency(tariff.currency);
    setCreateRate(tariff.ratePerSecondMinor);
    setCreateCustomerCharge(tariff.customerChargeMinor);
    setCreateEffectiveFrom(toDateTimeLocal(tariff.effectiveFrom));
    setCreateEffectiveUntil(tariff.effectiveUntil ? toDateTimeLocal(tariff.effectiveUntil) : '');
    setCreateProvider(tariff.provider);
    setCreateError('');
    setShowCreate(true);
  }

  async function submitCreateTariff(event: FormEvent) {
    event.preventDefault();
    setCreateError('');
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

    setCreateBusy(true);
    try {
      const targetBase = writeBasePath ?? `/admin/organizations/${organizationId}/tariffs`;
      if (editingId) {
        await api(`${targetBase}/${editingId}`, {
          method: 'PATCH',
          body: JSON.stringify(validation.value),
        });
        setToast('Draft tariff updated.');
      } else {
        await api(targetBase, {
          method: 'POST',
          body: JSON.stringify(validation.value),
        });
        setToast('Draft tariff created.');
      }
      setCreateName('');
      setCreateCurrency('UGX');
      setCreateRate('');
      setCreateCustomerCharge('');
      setCreateEffectiveFrom('');
      setCreateEffectiveUntil('');
      setCreateProvider('');
      setShowCreate(false);
      setEditingId(null);
      void load();
    } catch (caught) {
      setCreateError(
        caught instanceof ApiError && caught.detail
          ? caught.detail
          : messageFor(caught, 'Failed to create tariff.'),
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
    setActionBusy(tariffId);
    setActionError('');
    try {
      const targetBase = writeBasePath ?? `/admin/organizations/${organizationId}/tariffs`;
      await api(`${targetBase}/${tariffId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      setToast(`Tariff ${status === 'APPROVED' ? 'approved' : status === 'REVOKED' ? 'revoked' : status.toLowerCase()}.`);
      void load();
    } catch (caught) {
      const verb = status === 'APPROVED' ? 'approve' : 'revoke';
      setActionError(
        caught instanceof ApiError && caught.detail
          ? caught.detail
          : messageFor(caught, `Failed to ${verb} tariff.`),
      );
    } finally {
      setActionBusy(null);
      setConfirm(null);
    }
  }

  const filtered = tariffs.filter((t) => {
    if (statusFilter !== 'ALL' && t.status !== statusFilter) return false;
    if (query && !t.name.toLowerCase().includes(query.toLowerCase())) return false;
    return true;
  });

  const counts = {
    total: tariffs.length,
    approved: tariffs.filter((t) => t.status === 'APPROVED').length,
    draft: tariffs.filter((t) => t.status === 'DRAFT').length,
    revoked: tariffs.filter((t) => t.status === 'REVOKED').length,
  };

  return (
    <main className="min-h-screen bg-slate-950 text-slate-100">
      <header className="sticky top-0 z-10 border-b border-slate-800 bg-slate-950/90 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="min-w-0">
            <p className="break-words text-xs font-semibold uppercase tracking-widest text-amber-400">
              Truevine Voice · Platform Admin
            </p>
            <h1 className="text-lg font-semibold">Voice Tariffs</h1>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link className="rounded-md border border-slate-700 px-3 py-1.5 text-sm hover:bg-slate-800" href="/billing">
              Billing
            </Link>
            <Link className="rounded-md border border-slate-700 px-3 py-1.5 text-sm hover:bg-slate-800" href="/">
              Home
            </Link>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-7xl px-4 py-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-semibold">
              {organizationName || organizationId}
            </h2>
            <p className="text-sm text-slate-400">Voice tariff management · per-second pricing</p>
          </div>
          {canWrite && (
            <button
              type="button"
              onClick={() => {
              setEditingId(null);
              setShowCreate((v) => !v);
            }}
              className="rounded-md bg-amber-500 px-4 py-2 text-sm font-semibold text-slate-900 hover:bg-amber-400"
            >
              {showCreate ? 'Close' : 'Create draft tariff'}
            </button>
          )}
        </div>

        <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
          {[
            { label: 'Total', value: counts.total, color: 'text-slate-100' },
            { label: 'Approved', value: counts.approved, color: 'text-emerald-400' },
            { label: 'Draft', value: counts.draft, color: 'text-amber-400' },
            { label: 'Revoked', value: counts.revoked, color: 'text-rose-400' },
          ].map((m) => (
            <div key={m.label} className="rounded-lg border border-slate-800 bg-slate-900 p-4">
              <p className="text-xs uppercase tracking-wide text-slate-400">{m.label}</p>
              <p className={`mt-1 text-2xl font-semibold ${m.color}`}>{m.value}</p>
            </div>
          ))}
        </div>

        {state === 'loading' ? (
          <div className="space-y-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-12 animate-pulse rounded-md bg-slate-800" />
            ))}
          </div>
        ) : state === 'denied' ? (
          <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-4 text-rose-300" role="alert">
            {error || 'This account does not have billing access for this organization.'}
            <button type="button" onClick={retryLoad} className="ml-3 rounded-md border border-rose-500/40 px-3 py-1 text-sm">
              Retry
            </button>
          </div>
        ) : state === 'error' ? (
          <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-4 text-rose-300" role="alert">
            {error}
            <button type="button" onClick={retryLoad} className="ml-3 rounded-md border border-rose-500/40 px-3 py-1 text-sm">
              Retry
            </button>
          </div>
        ) : (
          <>
            {showCreate && canWrite && (
              <form onSubmit={submitCreateTariff} className="mb-6 rounded-lg border border-slate-800 bg-slate-900 p-5">
                <h3 className="mb-4 text-base font-semibold">{editingId ? 'Edit draft tariff' : 'Create draft tariff'}</h3>
                {createError && (
                  <div className="mb-3 rounded-md border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-300" role="alert">
                    {createError}
                  </div>
                )}
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <label className="flex flex-col gap-1 text-sm text-slate-300">
                    Name
                    <input
                      value={createName}
                      onChange={(e) => setCreateName(e.target.value)}
                      placeholder="e.g. Standard UGX"
                      maxLength={120}
                      className="rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-sm text-slate-300">
                    Currency
                    <input
                      value={createCurrency}
                      onChange={(e) => setCreateCurrency(e.target.value)}
                      placeholder="UGX"
                      maxLength={3}
                      className="rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-sm text-slate-300">
                    Rate per second (minor units)
                    <input
                      value={createRate}
                      onChange={(e) => setCreateRate(e.target.value)}
                      placeholder="e.g. 100"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      maxLength={19}
                      autoComplete="off"
                      className="rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
                    />
                    <span className="text-xs text-slate-500">
                      Preview: {createRate ? minorToMajor(createRate, createCurrency) : '—'} / sec
                    </span>
                    <span className="text-xs text-slate-500">
                      Provider cost is the per-second rate paid to the voice provider.
                    </span>
                  </label>
                  <label className="flex flex-col gap-1 text-sm text-slate-300">
                    Customer charge (minor units)
                    <input
                      value={createCustomerCharge}
                      onChange={(e) => setCreateCustomerCharge(e.target.value)}
                      placeholder="e.g. 0"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      maxLength={19}
                      autoComplete="off"
                      className="rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-sm text-slate-300">
                    Effective from (EAT)
                    <input
                      value={createEffectiveFrom}
                      onChange={(e) => setCreateEffectiveFrom(e.target.value)}
                      type="datetime-local"
                      className="rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-sm text-slate-300">
                    Effective until (optional)
                    <input
                      value={createEffectiveUntil}
                      onChange={(e) => setCreateEffectiveUntil(e.target.value)}
                      type="datetime-local"
                      className="rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-sm text-slate-300">
                    Provider
                    <input
                      value={createProvider}
                      onChange={(e) => setCreateProvider(e.target.value)}
                      placeholder="e.g. generic"
                      maxLength={32}
                      className="rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
                    />
                  </label>
                </div>
                <div className="mt-4 flex justify-end">
                  <button
                    disabled={createBusy}
                    type="submit"
                    className="rounded-md bg-amber-500 px-4 py-2 text-sm font-semibold text-slate-900 hover:bg-amber-400 disabled:opacity-50"
                  >
                    {createBusy ? 'Saving…' : editingId ? 'Save changes' : 'Create draft tariff'}
                  </button>
                </div>
              </form>
            )}

            <div className="mb-4 flex flex-wrap items-center gap-3">
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search tariffs…"
                className="w-full min-w-0 rounded-md border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-slate-100 sm:max-w-xs"
              />
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as 'ALL' | TariffStatus)}
                className="rounded-md border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-slate-100"
              >
                <option value="ALL">All statuses</option>
                <option value="DRAFT">Draft</option>
                <option value="APPROVED">Approved</option>
                <option value="REVOKED">Revoked</option>
              </select>
            </div>

            {state === 'empty' || filtered.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-700 p-8 text-center text-slate-400">
                {tariffs.length === 0 ? 'No tariffs defined for this organization.' : 'No tariffs match your filters.'}
              </div>
            ) : (
              <div className="max-w-full overflow-x-auto rounded-lg border border-slate-800">
                <table className="w-full min-w-full text-sm">
                  <thead className="bg-slate-900 text-xs uppercase tracking-wide text-slate-400">
                    <tr>
                      <th className="px-3 py-2 text-left">Name</th>
                      <th className="px-3 py-2 text-left">Provider</th>
                      <th className="px-3 py-2 text-left">Currency</th>
                      <th className="px-3 py-2 text-right">Rate / sec</th>
                      <th className="px-3 py-2 text-right">Customer charge</th>
                      <th className="px-3 py-2 text-left">Effective from (EAT)</th>
                      <th className="px-3 py-2 text-left">Status</th>
                      <th className="px-3 py-2 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((tariff) => (
                      <tr key={tariff.id} className="border-t border-slate-800 hover:bg-slate-900/50">
                        <td data-label="Name" className="px-3 py-2 font-medium">{tariff.name}</td>
                        <td data-label="Provider" className="px-3 py-2 text-slate-300">{tariff.provider}</td>
                        <td data-label="Currency" className="px-3 py-2 text-slate-300">{tariff.currency}</td>
                        <td data-label="Rate / sec" className="px-3 py-2 text-right tabular-nums">{minorToMajor(tariff.ratePerSecondMinor, tariff.currency)}</td>
                        <td data-label="Customer charge" className="px-3 py-2 text-right tabular-nums">{minorToMajor(tariff.customerChargeMinor, tariff.currency)}</td>
                        <td data-label="Effective from (EAT)" className="px-3 py-2 text-slate-300">{tariffEffective(tariff.effectiveFrom)}</td>
                        <td data-label="Status" className="px-3 py-2">
                          <span className={`inline-flex rounded-full border px-2 py-0.5 text-xs font-medium ${statusBadgeClass(tariff.status)}`}>
                            {tariffStatusLabel(tariff.status)}
                          </span>
                        </td>
                        <td data-label="Actions" className="px-3 py-2 text-right">
                          {canWrite && tariff.status === 'DRAFT' && (
                            <>
                              <button
                                type="button"
                                onClick={() => startEdit(tariff)}
                                className="mr-2 rounded-md border border-slate-600 px-3 py-1 text-xs font-semibold text-slate-200 hover:bg-slate-800"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                disabled={actionBusy === tariff.id}
                                onClick={() => setConfirm({ id: tariff.id, status: 'APPROVED', name: tariff.name })}
                                className="rounded-md bg-emerald-600 px-3 py-1 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                              >
                                {actionBusy === tariff.id ? 'Approving…' : 'Approve'}
                              </button>
                            </>
                          )}
                          {canWrite && tariff.status === 'APPROVED' && (
                            <button
                              type="button"
                              disabled={actionBusy === tariff.id}
                              onClick={() => setConfirm({ id: tariff.id, status: 'REVOKED', name: tariff.name })}
                              className="rounded-md bg-rose-600 px-3 py-1 text-xs font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
                            >
                              {actionBusy === tariff.id ? 'Revoking…' : 'Revoke'}
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {actionError && (
              <div className="mt-3 rounded-md border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-300" role="alert">
                {actionError}
              </div>
            )}
          </>
        )}

        {confirm && (
          <div className="fixed inset-0 z-20 flex items-center justify-center bg-black/60 p-4">
            <div className="w-full max-w-md rounded-lg border border-slate-700 bg-slate-900 p-5">
              <h3 className="text-base font-semibold">
                Confirm {confirm.status === 'APPROVED' ? 'approve' : 'revoke'}
              </h3>
              <p className="mt-2 text-sm text-slate-300">
                {confirm.status === 'APPROVED'
                  ? `Approve tariff "${confirm.name}"? Approved tariffs cannot be edited.`
                  : `Revoke tariff "${confirm.name}"?`}
              </p>
              <div className="mt-4 flex justify-end gap-2">
                <button type="button" onClick={() => setConfirm(null)} className="rounded-md border border-slate-700 px-3 py-1.5 text-sm text-slate-200">
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={actionBusy === confirm.id}
                  onClick={() => void changeTariffStatus(confirm.id, confirm.status)}
                  className="rounded-md bg-amber-500 px-3 py-1.5 text-sm font-semibold text-slate-900 hover:bg-amber-400 disabled:opacity-50"
                >
                  {actionBusy === confirm.id ? 'Working…' : 'Confirm'}
                </button>
              </div>
            </div>
          </div>
        )}

        {toast && (
          <div className="fixed bottom-4 right-4 z-30 max-w-[calc(100vw-2rem)] break-words rounded-md border border-emerald-500/30 bg-emerald-500/10 px-4 py-2 text-sm text-emerald-300 shadow-lg">
            {toast}
            <button type="button" onClick={() => setToast('')} className="ml-3 text-emerald-200">×</button>
          </div>
        )}
      </div>
    </main>
  );
}
