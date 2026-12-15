'use client';

import { useState } from 'react';

import { messageFor, request } from '../../../lib/api';
import { formatUgx, type Billing, type Transactions, type Wallet } from '../../../lib/billing';
import { BillingProfileForm, TopUpForm } from './BillingForms';
import { EmptyState, SectionCard, StatusBadge } from '../AppUI';
import './billing.css';

function when(iso: string) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? 'Unavailable'
    : date.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }) +
        ' UTC';
}

interface SectionResult<T> {
  readonly data: T | null;
  readonly error: string | null;
}

interface BillingViewProps {
  readonly organizationId: string;
  readonly canUpdate: boolean;
  readonly wallet: SectionResult<Wallet>;
  readonly billing: SectionResult<Billing>;
  readonly transactions: SectionResult<Transactions>;
  /** Cursor the server-rendered page was loaded with, so a retry stays on the same page. */
  readonly transactionsCursor?: string | null;
  readonly transactionFilters?: {
    readonly type?: string;
    readonly status?: string;
    readonly from?: string;
    readonly to?: string;
  };
}

export function BillingView({
  organizationId,
  canUpdate,
  wallet,
  billing,
  transactions,
  transactionsCursor,
  transactionFilters,
}: BillingViewProps) {
  const [walletState, setWalletState] = useState<SectionResult<Wallet>>({
    data: wallet.data ?? null,
    error: wallet.error,
  });
  const [billingState, setBillingState] = useState<SectionResult<Billing>>({
    data: billing.data ?? null,
    error: billing.error,
  });
  const [transactionsState, setTransactionsState] = useState<SectionResult<Transactions>>({
    data: transactions.data ?? null,
    error: transactions.error,
  });

  async function retrySection<T>(
    path: string,
    setState: (value: SectionResult<T>) => void,
  ): Promise<void> {
    // `{ data: null, error: null }` is the loading state; every section below
    // must render it explicitly instead of dereferencing the missing data.
    setState({ data: null, error: null });
    try {
      const data = await request<T>(path);
      setState({ data, error: null });
    } catch (cause) {
      setState({ data: null, error: messageFor(cause) });
    }
  }

  function retryWallet(): void {
    void retrySection<Wallet>(
      `/organizations/${encodeURIComponent(organizationId)}/wallet`,
      setWalletState,
    );
  }

  function retryBilling(): void {
    void retrySection<Billing>(
      `/organizations/${encodeURIComponent(organizationId)}/billing`,
      setBillingState,
    );
  }

  function retryTransactions(): void {
    const params = new URLSearchParams();
    if (transactionsCursor) params.set('cursor', transactionsCursor);
    for (const key of ['type', 'status', 'from', 'to'] as const) {
      const value = transactionFilters?.[key];
      if (value) params.set(key, value);
    }
    const suffix = params.toString() ? `?${params.toString()}` : '';
    void retrySection<Transactions>(
      `/organizations/${encodeURIComponent(organizationId)}/wallet/transactions${suffix}`,
      setTransactionsState,
    );
  }

  const [popup, open] = useState<'profile' | 'funding' | null>(null);
  const [notice, notify] = useState('');
  const workflow = {
    organizationId,
    onClose: () => open(null),
    onSaved: (message: string) => {
      open(null);
      notify(message);
      retryBilling();
    },
  };
  const profile = billingState.data?.profile;
  // BILL-G-06: provider readiness cannot make collection available through the portal proxy.
  const collectionMessage =
    billingState.data?.collectionAvailable === true
      ? 'MTN Mobile Money collection is unavailable in this portal.'
      : (billingState.data?.collectionMessage ??
        'MTN Mobile Money collection is not available right now. No payment can be submitted.');
  const topUps = Array.isArray(billingState.data?.topUps) ? billingState.data.topUps : null;
  const entries = Array.isArray(transactionsState.data?.entries)
    ? transactionsState.data.entries
    : null;

  const billingError = (
    <>
      <p className="notice form-error" role="alert">
        {billingState.error}
      </p>
      <button type="button" onClick={retryBilling}>
        Retry
      </button>
    </>
  );

  return (
    <div className="customer-billing grid gap-4">
      {notice && (
        <p className="notice" role="status">
          {notice}
        </p>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <SectionCard title="Wallet balance" description="Calculated from confirmed ledger entries.">
          {walletState.error !== null && walletState.data === null ? (
            <>
              <p className="notice form-error" role="alert">
                {walletState.error}
              </p>
              <button type="button" onClick={retryWallet}>
                Retry
              </button>
            </>
          ) : walletState.data !== null ? (
            <>
              <p className="billing-balance">{formatUgx(walletState.data.availableMinor)}</p>
              <dl className="billing-summary">
                <div>
                  <dt>Available funds</dt>
                  <dd>{formatUgx(walletState.data.availableMinor)}</dd>
                </div>
                <div>
                  <dt>Reserved funds</dt>
                  <dd>{formatUgx(walletState.data.reservedMinor)}</dd>
                </div>
                <div>
                  <dt>Ledger balance</dt>
                  <dd>{formatUgx(walletState.data.amountMinor)}</dd>
                </div>
              </dl>
            </>
          ) : (
            <p role="status">Loading wallet balance…</p>
          )}
        </SectionCard>
        <SectionCard
          title="Wallet funding"
          description="Requests are pending only. They do not collect payment or credit your wallet."
        >
          {canUpdate && (
            <button
              className="button-primary"
              onClick={() => {
                notify('');
                open('funding');
              }}
            >
              Request top-up
            </button>
          )}
          {canUpdate && popup === 'funding' && <TopUpForm {...workflow} />}
          <p className="field-hint" role="note">
            {collectionMessage}
          </p>
        </SectionCard>
      </div>
      <SectionCard title="Recent payment requests">
        {billingState.error !== null && billingState.data === null ? (
          billingError
        ) : topUps === null ? (
          billingState.data === null ? (
            <p role="status">Loading top-up requests…</p>
          ) : (
            <p className="notice form-error" role="alert">
              Top-up requests could not be loaded.
            </p>
          )
        ) : topUps.length === 0 ? (
          <EmptyState title="No top-up requests">Submitted requests will appear here.</EmptyState>
        ) : (
          <ul className="billing-requests">
            {topUps.map((entry) => (
              <li key={entry.id}>
                <details>
                  <summary>{formatUgx(entry.amountMinor)}</summary>Request: {entry.id}
                </details>
                <StatusBadge tone="warning">Pending</StatusBadge>
                <span>{when(entry.createdAt)}</span>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>
      <SectionCard
        title="Transaction history"
        description="Confirmed wallet entries for this organization."
      >
        <form className="billing-filters" method="get">
          <input type="hidden" name="organization" value={organizationId} />
          <label>
            Type
            <select name="type" defaultValue={transactionFilters?.type ?? ''}>
              <option value="">All types</option>
              <option value="CREDIT">Credits</option>
              <option value="DEBIT">Debits</option>
              <option value="REFUND">Refunds</option>
              <option value="ADJUSTMENT">Adjustments</option>
            </select>
          </label>
          <label>
            Status
            <select name="status" defaultValue={transactionFilters?.status ?? ''}>
              <option value="">All statuses</option>
              <option value="COMPLETED">Completed</option>
            </select>
          </label>
          <label>
            From
            <input type="date" name="from" defaultValue={transactionFilters?.from ?? ''} />
          </label>
          <label>
            To
            <input type="date" name="to" defaultValue={transactionFilters?.to ?? ''} />
          </label>
          <button type="submit">Apply filters</button>
        </form>
        {transactionsState.error !== null && transactionsState.data === null ? (
          <>
            <p className="notice form-error" role="alert">
              {transactionsState.error}
            </p>
            <button type="button" onClick={retryTransactions}>
              Retry
            </button>
          </>
        ) : entries === null ? (
          transactionsState.data === null ? (
            <p role="status">Loading transaction history…</p>
          ) : (
            <p className="notice form-error" role="alert">
              Transaction history could not be loaded.
            </p>
          )
        ) : (
          <>
            {entries.length === 0 ? (
              <EmptyState title="No transactions yet">
                Confirmed wallet activity will appear here.
              </EmptyState>
            ) : (
              <div>
                <table className="table min-w-0">
                  <caption className="sr-only">Confirmed wallet entries</caption>
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Description</th>
                      <th>Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {entries.map((entry) => (
                      <tr key={entry.id}>
                        <td data-label="Date">{when(entry.createdAt)}</td>
                        <td data-label="Description">
                          <details>
                            <summary>{entry.description}</summary>
                            Type: {entry.type}
                            <br />
                            Status: {entry.status}
                            <br />
                            Reference: {entry.reference}
                            <br />
                            {entry.description}
                            <br />
                            Entry: {entry.id}
                          </details>
                        </td>
                        <td data-label="Amount">{formatUgx(entry.amountMinor)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {transactionsState.data?.nextCursor && (
              <a
                href={`/app/billing?organization=${encodeURIComponent(organizationId)}&cursor=${encodeURIComponent(transactionsState.data.nextCursor)}${transactionFilters?.type ? `&type=${encodeURIComponent(transactionFilters.type)}` : ''}${transactionFilters?.status ? `&status=${encodeURIComponent(transactionFilters.status)}` : ''}${transactionFilters?.from ? `&from=${encodeURIComponent(transactionFilters.from)}` : ''}${transactionFilters?.to ? `&to=${encodeURIComponent(transactionFilters.to)}` : ''}`}
              >
                Older transactions
              </a>
            )}
          </>
        )}
      </SectionCard>
      <SectionCard
        title="Billing details"
        description="Contact details associated with billing requests."
      >
        {billingState.error !== null && billingState.data === null ? (
          billingError
        ) : billingState.data === null ? (
          <p role="status">Loading billing details…</p>
        ) : (
          <>
            {profile ? (
              <address className="not-italic">
                {profile.name} · {profile.email}
                <br />
                {profile.address}
              </address>
            ) : (
              <p>No billing details saved.</p>
            )}
            {canUpdate && (
              <button
                className="button-primary mt-3"
                onClick={() => {
                  notify('');
                  open('profile');
                }}
              >
                Edit billing details
              </button>
            )}
            {canUpdate && popup === 'profile' && (
              <BillingProfileForm {...workflow} profile={profile ?? null} />
            )}
          </>
        )}
        <p className="field-hint">Invoice generation is not available in this workspace yet.</p>
      </SectionCard>
    </div>
  );
}
