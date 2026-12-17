'use client';

import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { canActAsPlatform, PLATFORM_ROLES } from '@truevine/auth/client';
import { ApiError, api } from '../../lib/api';
import { ModalDialog } from '../modal-dialog';
import {
  AccessNotice,
  BillingAuditTable,
  BillingHeader,
  BillingNav,
  OrganizationsTable,
  OverviewPanels,
  PaymentsTable,
  ReconciliationPanel,
  VoiceUsageTable,
  WalletAdjustmentConfirmation,
  WalletEntriesTable,
  actions,
  money,
  signedWalletAdjustmentAmount,
  type BillingOperator,
  type OrganizationBilling,
  type AuditEventRow,
  type OverviewView,
  type PaymentRow,
  type ReconciliationView,
  type WalletAdjustmentPreview,
  type WalletEntryRow,
  type VoiceUsageRow,
} from './billing-ui';
import './billing.css';

function subscribe(listener: () => void) {
  window.addEventListener('hashchange', listener);
  return () => window.removeEventListener('hashchange', listener);
}
function section() {
  switch (location.hash) {
    case '#wallets':
    case '#wallet-ledger':
    case '#wallet-adjustment':
      return 'wallets';
    case '#payments':
      return 'payments';
    case '#voice-usage':
      return 'voice-usage';
    case '#audit':
      return 'audit';
    case '#reconciliation':
      return 'reconciliation';
    default:
      return 'overview';
  }
}

// Key responses to the complete request so changing tenant, filter or cursor
// never renders a previous request's records under the new heading.
function Read<T>({
  path,
  children,
  revision = 0,
}: {
  path: string;
  children: (data: T) => ReactNode;
  revision?: number;
}) {
  const [attempt, retry] = useState(0);
  const key = JSON.stringify([path, attempt, revision]);
  const [result, set] = useState<{ key: string; data: T } | { key: string; status: number }>();
  useEffect(() => {
    let active = true;
    void api<T>(`/platform/billing/${path}`).then(
      (data) => {
        if (active) set({ key, data });
      },
      (error) => {
        if (active) set({ key, status: error instanceof ApiError ? error.status : 500 });
      },
    );
    return () => {
      active = false;
    };
  }, [path, key]);
  if (result?.key !== key) return <p role="status">Loading billing data…</p>;
  if ('status' in result)
    return (
      <>
        <AccessNotice status={result.status} />
        <button onClick={() => retry(attempt + 1)}>Retry</button>
      </>
    );
  return children(result.data);
}

function Pages<T extends { nextCursor: string | null }>({
  path,
  children,
  label,
  revision = 0,
}: {
  path: string;
  children: (data: T) => ReactNode;
  label: string;
  revision?: number;
}) {
  const [previous, set] = useState<string[]>([]);
  const cursor = previous.at(-1);
  return (
    <Read<T>
      revision={revision}
      path={
        cursor
          ? `${path}${path.includes('?') ? '&' : '?'}cursor=${encodeURIComponent(cursor)}`
          : path
      }
    >
      {(data) => (
        <>
          {children(data)}
          {(cursor || data.nextCursor) && (
            <div className="button-row">
              <button
                className="quiet-button"
                disabled={!cursor}
                onClick={() => set(previous.slice(0, -1))}
              >
                Previous
              </button>
              <span>
                {label} · Page {previous.length + 1}
              </span>
              <button
                className="quiet-button"
                disabled={!data.nextCursor}
                onClick={() => {
                  if (data.nextCursor) set([...previous, data.nextCursor]);
                }}
              >
                Next
              </button>
            </div>
          )}
        </>
      )}
    </Read>
  );
}

function Audit() {
  const [action, set] = useState('platform.billing.wallet_adjusted');
  return (
    <section className="card">
      <h2>Financial audit history</h2>
      <label>
        Billing action
        <select value={action} onChange={(e) => set(e.target.value)}>
          {Object.entries(actions).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <Pages<{ events: AuditEventRow[]; nextCursor: string | null }>
        label="Audit"
        key={action}
        path={`audit?action=${encodeURIComponent(action)}`}
      >
        {(data) => (
          <BillingAuditTable events={data.events.filter((event) => event.action === action)} />
        )}
      </Pages>
    </section>
  );
}

function VoiceUsage() {
  const [query, setQuery] = useState('');
  const [revision, refresh] = useState(0);
  return (
    <section className="card">
      <h2>Settled voice usage</h2>
      <p className="footnote">
        Immutable usage events and exact customer charges. Leave the organization blank to review
        all tenants.
      </p>
      <form
        className="search-bar"
        onSubmit={(event) => {
          event.preventDefault();
          const fields = new FormData(event.currentTarget);
          const params = new URLSearchParams();
          for (const field of ['organizationId', 'from', 'to']) {
            const value = String(fields.get(field) ?? '').trim();
            if (value) params.set(field, value);
          }
          setQuery(params.toString());
          refresh(revision + 1);
        }}
      >
        <label>
          Organization ID
          <input name="organizationId" placeholder="Optional UUID" />
        </label>
        <label>
          From
          <input type="date" name="from" />
        </label>
        <label>
          To
          <input type="date" name="to" />
        </label>
        <button>Filter usage</button>
      </form>
      <Pages<{ events: VoiceUsageRow[]; nextCursor: string | null }>
        label="Voice usage"
        revision={revision}
        key={query}
        path={`voice-usage${query ? `?${query}` : ''}`}
      >
        {(data) => <VoiceUsageTable events={data.events} />}
      </Pages>
    </section>
  );
}

function resultingBalance(current: string, change: string): string | null {
  if (!/^-?[0-9]+$/.test(current) || !/^-?[0-9]+$/.test(change)) return null;
  try {
    return (BigInt(current) + BigInt(change)).toString();
  } catch {
    return null;
  }
}

function Adjustment({ org, onSaved }: { org: OrganizationBilling; onSaved: () => void }) {
  const [open, show] = useState(false);
  const [preview, review] = useState<WalletAdjustmentPreview>();
  const [adjustmentType, setAdjustmentType] = useState<'CREDIT' | 'DEBIT'>('CREDIT');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [key, newKey] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  function close() {
    show(false);
    review(undefined);
    setError('');
    setAmount('');
    setReason('');
    setAdjustmentType('CREDIT');
  }
  async function confirm() {
    if (!preview || busy) return;
    setBusy(true);
    setError('');
    try {
      await api(`/platform/billing/organizations/${org.id}/wallet/adjustments`, {
        method: 'POST',
        body: JSON.stringify({
          amountMinor: preview.amountMinor,
          currency: preview.currency,
          reason: preview.reason,
          idempotencyKey: key,
        }),
      });
      close();
      onSaved();
    } catch (cause) {
      setError(
        cause instanceof ApiError && cause.detail
          ? cause.detail
          : 'Adjustment could not be confirmed. Retry without changing the details.',
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        onClick={() => {
          newKey(crypto.randomUUID());
          show(true);
        }}
      >
        Adjust wallet
      </button>
      {open && (
        <ModalDialog
          key={preview ? 'review' : 'edit'}
          busy={busy}
          title="Wallet adjustment"
          onCancel={close}
        >
          {preview ? (
            <WalletAdjustmentConfirmation
              preview={preview}
              busy={busy}
              error={error}
              onCancel={close}
              onConfirm={() => void confirm()}
            />
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const currentBalance =
                  org.walletBalances.find((balance) => balance.currency === 'UGX')?.amountMinor ?? '0';
                const signedAmount = signedWalletAdjustmentAmount(adjustmentType, amount);
                if (signedAmount === null) {
                  setError('Enter a positive whole-number adjustment amount.');
                  return;
                }
                const normalizedReason = reason.trim();
                if (normalizedReason.replace(/\s/g, '').length < 3) {
                  setError('Enter a meaningful reason with at least three non-space characters.');
                  return;
                }
                const nextBalance = resultingBalance(currentBalance, signedAmount);
                if (nextBalance === null) {
                  setError('Enter a valid whole-number adjustment amount.');
                  return;
                }
                review({
                  organizationId: org.id,
                  organizationName: org.name,
                  adjustmentType,
                  amountMinor: signedAmount,
                  currency: 'UGX',
                  reason: normalizedReason,
                  currentBalanceMinor: currentBalance,
                  resultingBalanceMinor: nextBalance,
                });
              }}
            >
              <p>
                {org.name} · {org.slug}
              </p>
              <p className="footnote">
                Choose whether to add or remove funds, then review the exact append-only ledger change
                before recording it.
              </p>
              <p className="footnote">
                Current ledger balance:{' '}
                <strong>
                  {money(
                    org.walletBalances.find((balance) => balance.currency === 'UGX')?.amountMinor ?? '0',
                    'UGX',
                  )}
                </strong>
              </p>
              <fieldset className="adjustment-type">
                <legend>Adjustment type</legend>
                <div className="adjustment-type-options">
                  {(['CREDIT', 'DEBIT'] as const).map((type) => (
                    <label key={type} className="adjustment-type-option">
                      <input
                        type="radio"
                        name="adjustmentType"
                        value={type}
                        checked={adjustmentType === type}
                        onChange={() => {
                          setAdjustmentType(type);
                          newKey(crypto.randomUUID());
                        }}
                      />
                      <span>
                        <strong>{type === 'CREDIT' ? 'Credit' : 'Debit'}</strong>
                        <small>
                          {type === 'CREDIT' ? 'Increase available funds' : 'Reduce available funds'}
                        </small>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <label>
                Amount (UGX)
                <input
                  required
                  pattern="[1-9][0-9]{0,18}"
                  title="Enter a positive whole amount, for example 5000"
                  inputMode="numeric"
                  value={amount}
                  onChange={(e) => {
                    setAmount(e.target.value);
                    newKey(crypto.randomUUID());
                  }}
                />
              </label>
              <label>
                Reason
                <textarea
                  required
                  minLength={3}
                  maxLength={500}
                  title="Enter a reason with at least three non-space characters"
                  value={reason}
                  onChange={(e) => {
                    setReason(e.target.value);
                    newKey(crypto.randomUUID());
                  }}
                />
                <small className="field-hint">Use at least three non-space characters.</small>
              </label>
              <div className="button-row">
                <button>Review adjustment</button>
                <button type="button" className="quiet-button" onClick={close}>
                  Cancel
                </button>
              </div>
              {error && (
                <p className="notice form-error" role="alert">
                  {error}
                </p>
              )}
            </form>
          )}
        </ModalDialog>
      )}
    </>
  );
}

type Organizations = { organizations: OrganizationBilling[]; nextCursor: string | null };
function Directory({
  payments = false,
  canAdjust = false,
}: {
  payments?: boolean;
  canAdjust?: boolean;
}) {
  const [query, setQuery] = useState('');
  const [selected, select] = useState('');
  const [ledgerFilters, setLedgerFilters] = useState('');
  const [revision, refresh] = useState(0);
  const [notice, message] = useState('');
  return (
    <>
      {notice && (
        <p role="status" className="notice">
          {notice}
        </p>
      )}
      <section className="card">
        <h2>{payments ? 'Payments and top-up requests' : 'Wallets by organization'}</h2>
        <form
          className="search-bar"
          onSubmit={(e) => {
            e.preventDefault();
            const fields = new FormData(e.currentTarget);
            const params = new URLSearchParams();
            for (const field of ['q', 'status']) {
              const value = String(fields.get(field) ?? '').trim();
              if (value) params.set(field, value);
            }
            select('');
            setQuery(params.toString());
            refresh(revision + 1);
          }}
        >
          <label>
            Find organization
            <input name="q" maxLength={200} placeholder="Name or slug" />
          </label>
          <label>
            Status
            <select name="status">
              <option value="">All</option>
              <option>ACTIVE</option>
              <option>SUSPENDED</option>
            </select>
          </label>
          <button>Search</button>
        </form>
        <Pages<Organizations>
          label="Organizations"
          revision={revision}
          key={query}
          path={`organizations${query ? '?' + query : ''}`}
        >
          {({ organizations }) => {
            const org =
              organizations.find((o) => o.id === selected) ??
              (payments ? undefined : organizations[0]);
            return (
              <>
                {!payments && <OrganizationsTable organizations={organizations} />}
                {payments && !organizations.length && <p>No organizations matched.</p>}
                <div className="button-row">
                  <label>
                    {payments ? 'Filter requests by organization' : 'Wallet ledger'}
                    <select value={org?.id ?? ''} onChange={(e) => select(e.target.value)}>
                      {payments && <option value="">All organizations</option>}
                      {organizations.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.name} · {o.slug}
                        </option>
                      ))}
                    </select>
                  </label>
                  {org && canAdjust && (
                    <Adjustment
                      key={org.id}
                      org={org}
                      onSaved={() => {
                        message(`Adjustment recorded for ${org.name}.`);
                        refresh(revision + 1);
                      }}
                    />
                  )}
                </div>
                {payments ? (
                  <>
                    <p className="footnote">
                      Pending requests are not collected funds. Use the page controls to review older requests.
                    </p>
                    <Pages<{ payments: PaymentRow[]; nextCursor: string | null }>
                      key={org?.id ?? 'all-organizations'}
                      label="Payment requests"
                      path={`payments${org ? '?organizationId=' + encodeURIComponent(org.id) : ''}`}
                    >
                      {(data) => <PaymentsTable payments={data.payments} />}
                    </Pages>
                  </>
                ) : (
                  org && (
                    <>
                      <form
                        className="search-bar mt-4"
                        onSubmit={(event) => {
                          event.preventDefault();
                          const form = new FormData(event.currentTarget);
                          const params = new URLSearchParams();
                          for (const field of ['type', 'from', 'to']) {
                            const value = String(form.get(field) ?? '').trim();
                            if (value) params.set(field, value);
                          }
                          setLedgerFilters(params.toString());
                        }}
                      >
                        <label>
                          Transaction type
                          <select name="type" defaultValue="">
                            <option value="">All types</option>
                            <option value="CREDIT">Credits</option>
                            <option value="DEBIT">Debits</option>
                            <option value="REFUND">Refunds</option>
                            <option value="ADJUSTMENT">Adjustments</option>
                          </select>
                        </label>
                        <label>
                          From
                          <input type="date" name="from" />
                        </label>
                        <label>
                          To
                          <input type="date" name="to" />
                        </label>
                        <button type="submit">Filter ledger</button>
                      </form>
                      <Pages<{ entries: WalletEntryRow[]; nextCursor: string | null }>
                        label="Ledger"
                        key={`${org.id}:${ledgerFilters}`}
                        path={`organizations/${org.id}/wallet/transactions${ledgerFilters ? `?${ledgerFilters}` : ''}`}
                      >
                        {(data) => <WalletEntriesTable entries={data.entries} />}
                      </Pages>
                    </>
                  )
                )}
              </>
            );
          }}
        </Pages>
      </section>
    </>
  );
}

export default function BillingAdminPage() {
  const current = useSyncExternalStore(subscribe, section, () => 'overview' as const);
  return (
    <main className="operations-shell platform-admin-shell billing-workspace mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
      <BillingHeader title="Billing Admin" />
      <BillingNav current={current} />
      <Read<BillingOperator> path="me">
        {({ platformRole }) => (
          <>
            {current === 'overview' && (
              <Read<OverviewView> path="overview">
                {(data) => <OverviewPanels overview={data} />}
              </Read>
            )}
            {current === 'wallets' && (
              <Directory
                canAdjust={
                  PLATFORM_ROLES.includes(platformRole) &&
                  canActAsPlatform(platformRole, 'platform:billing:refund')
                }
              />
            )}
            {current === 'payments' && <Directory payments />}
            {current === 'voice-usage' && <VoiceUsage />}
            {current === 'reconciliation' && (
              <Read<ReconciliationView> path="reconciliation">
                {(data) => <ReconciliationPanel reconciliation={data} />}
              </Read>
            )}
            {current === 'audit' && <Audit />}
          </>
        )}
      </Read>
    </main>
  );
}
