'use client';

import { useState, type FormEvent } from 'react';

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
}

function formatWallet(amountMinor: string): string {
  return `UGX ${BigInt(amountMinor).toLocaleString('en-UG')}`;
}

export function BillingView({
  organizationId,
  canUpdate,
  wallet,
  billing,
  transactions,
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
    void retrySection<Transactions>(
      `/organizations/${encodeURIComponent(organizationId)}/wallet/transactions`,
      setTransactionsState,
    );
  }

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
            <p className="billing-balance">{formatWallet(walletState.data.amountMinor)}</p>
            <p>Only confirmed ledger entries affect this balance.</p>
          </>
        ) : (
          <p>Loading wallet balance…</p>
        )}
      </SectionCard>
      <SectionCard
        title="Top-ups"
        description="Request wallet funding. MTN Mobile Money payments are initiated immediately."
      >
        {canUpdate && <TopUpForm organizationId={organizationId} />}
        {canUpdate && <MtnTopUpForm organizationId={organizationId} />}
        <h3 className="subsection-title">Recent requests</h3>
        {
          billingState.error !== null && billingState.data === null ? (
            <>
              <p className="notice form-error" role="alert">
                {billingState.error}
              </p>
              <button type="button" onClick={retryBilling}>
                Retry
              </button>
            </>
          ) : billingState.data?.topUps.length === 0 ? (
            <EmptyState title="No top-up requests">Submitted requests will appear here.</EmptyState>
          ) : (
            <ul>
              {billingState.data!.topUps.map((entry) => (
                <li key={entry.id}>
                  {formatUgx(entry.amountMinor)} — <StatusBadge tone="warning">Pending</StatusBadge> —{' '}
                  {entry.createdAt}
                </li>
              ))}
            </ul>
          )
        }
      </SectionCard>
      <SectionCard
        title="Transaction history"
        description="Confirmed wallet entries for this organization."
      >
        {
          transactionsState.error !== null && transactionsState.data === null ? (
            <>
              <p className="notice form-error" role="alert">
                {transactionsState.error}
              </p>
              <button type="button" onClick={retryTransactions}>
                Retry
              </button>
            </>
          ) : (
            <>
              {transactionsState.data?.entries.length === 0 ? (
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
                      {transactionsState.data!.entries.map((entry) => (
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
          )
        }
      </SectionCard>
      <SectionCard
        title="Billing details"
        description="Contact details associated with billing requests."
      >
        {billingState.error !== null && billingState.data === null ? (
          <>
            <p className="notice form-error" role="alert">
              {billingState.error}
            </p>
            <button type="button" onClick={retryBilling}>
              Retry
            </button>
          </>
        ) : canUpdate ? (
          <BillingProfileForm organizationId={organizationId} profile={billingState.data?.profile ?? null} />
        ) : (
          <p>{billingState.data?.profile?.name ?? 'No billing details saved.'}</p>
        )}
        <p className="field-hint">Invoice generation is not available in this workspace yet. Payment collection availability is shown above based on the configured provider status.</p>
      </SectionCard>
    </>
  );
}
