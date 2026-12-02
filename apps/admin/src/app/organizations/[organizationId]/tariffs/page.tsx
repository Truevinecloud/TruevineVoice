'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';

import { ApiError, api } from '../../../lib/api';
import { PlatformShell } from '../../PlatformShell';
import Link from 'next/link';

export type TariffRow = {
  readonly id: string;
  readonly name: string;
  readonly status: string;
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

function tariffStatusTone(status: string): 'neutral' | 'success' | 'warning' | 'info' {
  switch (status) {
    case 'APPROVED':
      return 'success';
    case 'REVOKED':
      return 'warning';
    case 'DRAFT':
      return 'info';
    default:
      return 'neutral';
  }
}

export default function OrganizationTariffsPage({
  params,
}: {
  params: Promise<{ readonly organizationId: string }>;
}) {
  const { organizationId } = params;
  const [tariffs, setTariffs] = useState<TariffRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useError('');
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

  const loadRef = useRef<() => Promise<void>>();

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const tariffsResult = await api<TariffRow[]>(
        `/admin/organizations/${organizationId}/tariffs`,
      );
      if (tariffsResult.status === 'fulfilled') setTariffs(tariffsResult.value);
      if (tariffsResult.status === 'rejected')
        setError(messageFor(tariffsResult.reason, 'Tariffs unavailable.'));
    } catch (caught) {
      setError(messageFor(caught, 'Failed to load tariffs.'));
    } finally {
      setLoading(false);
    }
  };

  loadRef.current = load;

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadRef.current!();
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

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

  function useError(initial: string) {
    const [value, setValue] = useState(initial);
    return [value, setValue] as const;
  }

  async function submitCreateTariff(event: FormEvent) {
    event.preventDefault();
    setCreateError('');
    const rate = Number(createRate);
    const customerCharge = Number(createCustomerCharge);
    if (!createName.trim()) {
      setCreateError('Tariff name is required.');
      return;
    }
    if (!createCurrency.trim()) {
      setCreateError('Currency is required.');
      return;
    }
    if (!Number.isFinite(rate) || rate < 0) {
      setCreateError('Rate per second must be a non-negative number.');
      return;
    }
    if (!Number.isFinite(customerCharge) || customerCharge < 0) {
      setCreateError('Customer charge must be a non-negative number.');
      return;
    }
    if (!createEffectiveFrom) {
      setCreateError('Effective from date is required.');
      return;
    }

    setCreateBusy(true);
    try {
      await api(`/admin/organizations/${organizationId}/tariffs`, {
        method: 'POST',
        body: JSON.stringify({
          name: createName.trim(),
          currency: createCurrency.trim().toUpperCase(),
          ratePerSecondMinor: String(Math.round(rate * 100)),
          customerChargeMinor:
            createCustomerCharge.trim() === ''
              ? '0'
              : String(Math.round(customerCharge * 100)),
          effectiveFrom: createEffectiveFrom,
          effectiveUntil: createEffectiveUntil || null,
          provider: createProvider.trim() || 'generic',
        }),
      });
      setCreateName('');
      setCreateCurrency('UGX');
      setCreateRate('');
      setCreateCustomerCharge('');
      setCreateEffectiveFrom('');
      setCreateEffectiveUntil('');
      setCreateProvider('');
      void loadRef.current!();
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

  async function changeTariffStatus(tariffId: string, status: TariffStatus) {
    setActionBusy(tariffId);
    setActionError('');
    try {
      await api(`/admin/organizations/${organizationId}/tariffs/${tariffId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      void loadRef.current!();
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

      {loading ? (
        <p>Loading tariffs…</p>
      ) : (
        <>
          {error && <p className="notice form-error" role="alert">{error}</p>}
          <section className="card">
            <div className="section-heading">
              <h2>Organization: {organizationId}</h2>
              <span>Voice tariff management</span>
            </div>
            <p className="footnote">
              Tariffs control per-second voice pricing for this organization.
              Only approved tariffs can be used to activate campaigns.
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
                      <th>Status</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tariffs.map((tariff) => (
                      <tr key={tariff.id}>
                        <td>{tariff.name}</td>
                        <td>
                          <span
                            className={`status status-${tariff.status.toLowerCase()}`}
                          >
                            {tariffStatusLabel(tariff.status)}
                          </span>
                        </td>
                        <td>
                          {tariff.status === 'DRAFT' && (
                            <>
                              <button
                                type="button"
                                disabled={actionBusy === tariff.id}
                                onClick={() => void changeTariffStatus(tariff.id, 'APPROVED')}
                              >
                                {actionBusy === tariff.id ? 'Approving…' : 'Approve'}
                              </button>
                            </>
                          )}
                          {tariff.status === 'APPROVED' && (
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

            <h3>Create draft tariff</h3>
            <p className="footnote">
              Draft tariffs must be approved by a billing administrator before
              campaigns can use them. Rates are in minor units per second.
            </p>
            {createError && <p className="notice form-error" role="alert">{createError}</p>}
            <form className="search-bar" onSubmit={submitCreateTariff}>
              <label>
                Name
                <input
                  value={createName}
                  onChange={(event) => setCreateName(event.target.value)}
                  placeholder="e.g. Standard UGX"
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
                  type="number"
                  min="0"
                />
              </label>
              <label>
                Customer charge (minor units)
                <input
                  value={createCustomerCharge}
                  onChange={(event) => setCreateCustomerCharge(event.target.value)}
                  placeholder="e.g. 0"
                  type="number"
                  min="0"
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
                />
              </label>
              <button disabled={createBusy} type="submit">
                {createBusy ? 'Creating…' : 'Create draft tariff'}
              </button>
            </form>
          </section>
          {actionError && !loading && (
            <p className="notice form-error" role="alert">{actionError}</p>
          )}
        </>
      )}
    </main>
  );
}
