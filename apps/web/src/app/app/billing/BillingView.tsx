'use client';

import { useState } from 'react';

import { messageFor, request } from '../../../lib/api';
import { formatUgx, type Billing, type Transactions, type Wallet } from '../../../lib/billing';
import { BillingProfileForm, MtnTopUpForm, TopUpForm } from './BillingForms';
import { EmptyState, SectionCard, StatusBadge } from '../AppUI';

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
}

export function BillingView({
  organizationId,
  canUpdate,
  wallet,
  billing,
  transactions,
  transactionsCursor,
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
    const cursor = transactionsCursor ? `?cursor=${encodeURIComponent(transactionsCursor)}` : '';
    void retrySection<Transactions>(
      `/organizations/${encodeURIComponent(organizationId)}/wallet/transactions${cursor}`,
      setTransactionsState,
    );
  }

  // Fail closed on collection readiness: the MTN form is only offered when the
  // server has positively confirmed collection is available. A loading,
  // failed, or malformed billing read must never imply a payment can be
  // submitted now.
  const collectionAvailable = billingState.data?.collectionAvailable === true;
  const collectionMessage =
    billingState.data?.collectionMessage ??
    'MTN Mobile Money collection is not available right now. No payment can be submitted.';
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
    <>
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
            <p className="billing-balance">{formatUgx(walletState.data.amountMinor)}</p>
            <p>Only confirmed ledger entries affect this balance.</p>
          </>
        ) : (
          <p role="status">Loading wallet balance…</p>
        )}
      </SectionCard>
      <SectionCard
        title="Top-ups"
        description={
          collectionAvailable
            ? 'Request wallet funding. MTN Mobile Money payments are initiated immediately.'
            : 'Request wallet funding. A request stays pending until it is confirmed; submitting it does not collect payment or credit the wallet.'
        }
      >
        {canUpdate && <TopUpForm organizationId={organizationId} />}
        {canUpdate && collectionAvailable && <MtnTopUpForm organizationId={organizationId} />}
        {!collectionAvailable && (
          <p className="field-hint" role="note">
            {collectionMessage}
          </p>
        )}
        <h3 className="subsection-title">Recent requests</h3>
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
          <ul>
            {topUps.map((entry) => (
              <li key={entry.id}>
                {formatUgx(entry.amountMinor)} — <StatusBadge tone="warning">Pending</StatusBadge>{' '}
                — {entry.createdAt}
              </li>
            ))}
          </ul>
        )}
      </SectionCard>
      <SectionCard
        title="Transaction history"
        description="Confirmed wallet entries for this organization."
      >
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
              <div style={{ overflowX: 'auto' }}>
                <table className="table">
                  <caption>Confirmed wallet entries</caption>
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
                        <td>{entry.createdAt}</td>
                        <td>{entry.description}</td>
                        <td>{formatUgx(entry.amountMinor)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {transactionsState.data?.nextCursor && (
              <a
                href={`/app/billing?organization=${encodeURIComponent(organizationId)}&cursor=${encodeURIComponent(transactionsState.data.nextCursor)}`}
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
        ) : canUpdate ? (
          <BillingProfileForm organizationId={organizationId} profile={billingState.data.profile ?? null} />
        ) : (
          <p>{billingState.data.profile?.name ?? 'No billing details saved.'}</p>
        )}
        <p className="field-hint">Invoice generation is not available in this workspace yet. Payment collection availability is shown above based on the configured provider status.</p>
      </SectionCard>
    </>
  );
}
