'use client';

import { useState } from 'react';

import { messageFor, request } from '../../../lib/api';
import {
  formatMoneyMinor,
  formatUgx,
  type Billing,
  type PublishedVoicePricing,
  type Transaction,
  type Transactions,
  type VoiceUsage,
  type VoiceUsageEvent,
  type Wallet,
} from '../../../lib/billing';
import { BillingProfileForm, MtnTopUpForm, TopUpForm } from './BillingForms';
import { EmptyState, SectionCard, StatusBadge } from '../AppUI';
import './billing.css';

function when(iso: string) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? 'Unavailable'
    : date.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }) +
        ' UTC';
}

function transactionTypeLabel(type: Transaction['type']): string {
  return type.charAt(0) + type.slice(1).toLowerCase();
}

function sumMinor(values: readonly string[]): string | null {
  let total = 0n;
  for (const value of values) {
    if (!/^-?[0-9]+$/.test(value.trim())) return null;
    try {
      total += BigInt(value.trim());
    } catch {
      return null;
    }
  }
  return total.toString();
}

function CopyReference({ value, label }: { readonly value: string; readonly label: string }) {
  const [copied, setCopied] = useState(false);
  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      // Clipboard access is optional; the reference remains visible.
    }
  }
  return (
    <button
      type="button"
      className="button-secondary button-small"
      onClick={() => void copy()}
      title={value}
    >
      {copied ? 'Copied' : label}
    </button>
  );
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
  readonly voiceUsage?: SectionResult<VoiceUsage>;
  readonly voicePricing?: SectionResult<PublishedVoicePricing>;
  /** Cursor the server-rendered page was loaded with, so a retry stays on the same page. */
  readonly transactionsCursor?: string | null;
  readonly voiceUsageCursor?: string | null;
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
  voiceUsage,
  voicePricing,
  transactionsCursor,
  voiceUsageCursor,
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
  const [voiceUsageState, setVoiceUsageState] = useState<SectionResult<VoiceUsage> | null>(
    voiceUsage ?? null,
  );
  const [voicePricingState, setVoicePricingState] = useState<
    SectionResult<PublishedVoicePricing> | null
  >(voicePricing ?? null);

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
  function retryVoiceUsage(): void {
    if (!voiceUsageState) return;
    const params = new URLSearchParams();
    if (voiceUsageCursor) params.set('cursor', voiceUsageCursor);
    for (const key of ['from', 'to'] as const) {
      const value = transactionFilters?.[key];
      if (value) params.set(key, value);
    }
    const suffix = params.toString() ? `?${params.toString()}` : '';
    void retrySection<VoiceUsage>(
      `/organizations/${encodeURIComponent(organizationId)}/voice-usage${suffix}`,
      setVoiceUsageState,
    );
  }

  function retryVoicePricing(): void {
    if (!voicePricingState) return;
    void retrySection<PublishedVoicePricing>(
      `/organizations/${encodeURIComponent(organizationId)}/voice-pricing`,
      setVoicePricingState,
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
  const collectionMessage =
    billingState.data?.collectionMessage ??
    'MTN Mobile Money collection is not available right now. No payment can be submitted.';
  const topUps = Array.isArray(billingState.data?.topUps) ? billingState.data.topUps : null;
  const entries = Array.isArray(transactionsState.data?.entries)
    ? transactionsState.data.entries
    : null;
  const pendingTotal = topUps === null ? null : sumMinor(topUps.map((entry) => entry.amountMinor));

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
        <SectionCard
          title="Wallet balance"
          description="Available funds are confirmed ledger entries less active reservations."
        >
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
            <dl className="billing-summary" aria-label="Wallet balance summary">
              <div className="billing-summary-card billing-summary-card--primary">
                <dt>Available funds</dt>
                <dd className="billing-balance">{formatUgx(walletState.data.availableMinor)}</dd>
                <small>Spendable balance</small>
              </div>
              <div className="billing-summary-card">
                <dt>Reserved funds</dt>
                <dd>{formatUgx(walletState.data.reservedMinor)}</dd>
                <small>Held for approved work</small>
              </div>
              <div className="billing-summary-card">
                <dt>Confirmed ledger</dt>
                <dd>{formatUgx(walletState.data.amountMinor)}</dd>
                <small>Append-only balance</small>
              </div>
            </dl>
          ) : (
            <p role="status">Loading wallet balance…</p>
          )}
        </SectionCard>
        <SectionCard
          title="Pending top-ups"
          description="Pending requests never collect payment or increase available funds."
        >
          {billingState.error !== null && billingState.data === null ? (
            billingError
          ) : topUps === null ? (
            <p role="status">Loading pending top-ups…</p>
          ) : (
            <>
              <div className="billing-pending-summary">
                <strong>{pendingTotal === null ? 'UGX unavailable' : formatUgx(pendingTotal)}</strong>
                <span>
                  {topUps.length} pending {topUps.length === 1 ? 'request' : 'requests'} shown
                </span>
              </div>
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
              {canUpdate && billingState.data?.collectionAvailable === true && (
                <div className="billing-provider-form">
                  <h3>Pay with MTN Mobile Money</h3>
                  <MtnTopUpForm organizationId={organizationId} />
                </div>
              )}
              <p className="field-hint" role="note">
                {collectionMessage}
              </p>
            </>
          )}
        </SectionCard>
      </div>
      {voicePricingState && (
        <SectionCard
          title="Published voice pricing"
          description="The currently effective approved tariff. Campaign estimates use the same integer minor-unit formula, while each execution stores its own immutable pricing snapshot."
          className="billing-pricing-card"
        >
          {voicePricingState.error !== null && voicePricingState.data === null ? (
            <>
              <p className="notice form-error" role="alert">
                {voicePricingState.error}
              </p>
              <button type="button" onClick={retryVoicePricing}>
                Retry
              </button>
            </>
          ) : voicePricingState.data === null ? (
            <p role="status">Loading published voice pricing…</p>
          ) : voicePricingState.data.status === 'UNAVAILABLE' ||
            voicePricingState.data.tariff === undefined ? (
            <EmptyState title="No published voice pricing">
              An approved tariff is not currently effective for this organization. No customer
              charge is published or inferred.
            </EmptyState>
          ) : (
            <PublishedPricing pricing={voicePricingState.data.tariff} />
          )}
        </SectionCard>
      )}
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
                  <summary>{formatUgx(entry.amountMinor)}</summary>
                  <div className="billing-record-details">
                    <StatusBadge tone="warning">Pending</StatusBadge>
                    <span>
                      Created{' '}
                      <time dateTime={entry.createdAt}>{when(entry.createdAt)}</time>
                    </span>
                    <code>{entry.id}</code>
                    <CopyReference value={entry.id} label="Copy request ID" />
                  </div>
                </details>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>
      <SectionCard
        title="Transaction history"
        description="Confirmed wallet entries for this organization. Expand a row to review its
          immutable ledger identifiers."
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
          <div className="billing-filter-actions">
            <button type="submit" className="button-primary">
              Apply filters
            </button>
            <a
              className="button-secondary"
              href={`/app/billing?organization=${encodeURIComponent(organizationId)}`}
            >
              Reset filters
            </a>
          </div>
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
                      <th>Type</th>
                      <th>Status</th>
                      <th>Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {entries.map((entry) => (
                      <tr key={entry.id}>
                        <td data-label="Date">
                          <time dateTime={entry.createdAt}>{when(entry.createdAt)}</time>
                        </td>
                        <td data-label="Description">
                          <details>
                            <summary className="transaction-summary">{entry.description}</summary>
                            <div className="billing-record-details transaction-details">
                              <h3>Transaction details</h3>
                              <dl>
                                <div>
                                  <dt>Posted</dt>
                                  <dd>
                                    <time dateTime={entry.createdAt}>{when(entry.createdAt)}</time>
                                  </dd>
                                </div>
                                <div>
                                  <dt>Amount</dt>
                                  <dd>{formatMoneyMinor(entry.amountMinor, entry.currency)}</dd>
                                </div>
                                <div>
                                  <dt>Type</dt>
                                  <dd>{transactionTypeLabel(entry.type)}</dd>
                                </div>
                                <div>
                                  <dt>Status</dt>
                                  <dd>{entry.status}</dd>
                                </div>
                                <div>
                                  <dt>Reference</dt>
                                  <dd><code>{entry.reference}</code></dd>
                                </div>
                                <div>
                                  <dt>Ledger entry</dt>
                                  <dd><code>{entry.id}</code></dd>
                                </div>
                              </dl>
                              <p className="field-hint">
                                This entry is part of the append-only wallet ledger. Corrections
                                appear as separate compensating entries.
                              </p>
                              <div className="button-row">
                                <CopyReference value={entry.reference} label="Copy reference" />
                                <CopyReference value={entry.id} label="Copy entry ID" />
                              </div>
                            </div>
                          </details>
                        </td>
                        <td data-label="Type">
                          <StatusBadge tone={entry.type === 'DEBIT' ? 'danger' : 'info'}>
                            {transactionTypeLabel(entry.type)}
                          </StatusBadge>
                        </td>
                        <td data-label="Status">
                          <StatusBadge tone="success">{entry.status}</StatusBadge>
                        </td>
                        <td data-label="Amount">
                          {formatMoneyMinor(entry.amountMinor, entry.currency)}
                        </td>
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
      {voiceUsageState && (
        <SectionCard
          title="Settled voice usage"
          description="Authoritative call charges from immutable usage events. Amounts use the approved pricing version captured for each execution."
        >
          {voiceUsageState.error !== null && voiceUsageState.data === null ? (
            <>
              <p className="notice form-error" role="alert">
                {voiceUsageState.error}
              </p>
              <button type="button" onClick={retryVoiceUsage}>
                Retry
              </button>
            </>
          ) : voiceUsageState.data === null ? (
            <p role="status">Loading settled voice usage…</p>
          ) : voiceUsageState.data.events.length === 0 ? (
            <EmptyState title="No settled voice usage">
              Completed call charges will appear here after verified provider usage is reconciled.
            </EmptyState>
          ) : (
            <>
              <div>
                <table className="table min-w-0">
                  <caption className="sr-only">Settled voice usage events</caption>
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Duration</th>
                      <th>Pricing version</th>
                      <th>Status</th>
                      <th>Charge</th>
                    </tr>
                  </thead>
                  <tbody>
                    {voiceUsageState.data.events.map((event) => (
                      <VoiceUsageRow key={event.id} event={event} />
                    ))}
                  </tbody>
                </table>
              </div>
              {voiceUsageState.data.nextCursor && (
                <a
                  href={`/app/billing?organization=${encodeURIComponent(organizationId)}&voiceCursor=${encodeURIComponent(voiceUsageState.data.nextCursor)}${transactionFilters?.from ? `&from=${encodeURIComponent(transactionFilters.from)}` : ''}${transactionFilters?.to ? `&to=${encodeURIComponent(transactionFilters.to)}` : ''}`}
                >
                  Older voice usage
                </a>
              )}
            </>
          )}
        </SectionCard>
      )}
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

function VoiceUsageRow({ event }: { readonly event: VoiceUsageEvent }) {
  return (
    <tr>
      <td data-label="Date">
        <time dateTime={event.occurredAt}>{when(event.occurredAt)}</time>
      </td>
      <td data-label="Duration">
        <details>
          <summary>{event.billedSeconds}s billed</summary>
          <dl className="billing-record-details">
            <div>
              <dt>Fixed charge</dt>
              <dd>{formatMoneyMinor(event.fixedChargeMinor, event.currency)}</dd>
            </div>
            <div>
              <dt>Rate / billed second</dt>
              <dd>{formatMoneyMinor(event.ratePerSecondMinor, event.currency)}</dd>
            </div>
            <div>
              <dt>Formula</dt>
              <dd>
                {formatMoneyMinor(event.fixedChargeMinor, event.currency)} +{' '}
                {formatMoneyMinor(event.ratePerSecondMinor, event.currency)} ×{' '}
                {event.billedSeconds}s
              </dd>
            </div>
          </dl>
        </details>
      </td>
      <td data-label="Pricing version">
        <code>{event.pricingVersion}</code>
      </td>
      <td data-label="Status">
        <StatusBadge tone={event.reversed ? 'warning' : 'success'}>
          {event.reversed ? 'Reversed' : 'Settled'}
        </StatusBadge>
      </td>
      <td data-label="Charge">{formatMoneyMinor(event.customerChargeMinor, event.currency)}</td>
    </tr>
  );
}

function PublishedPricing({
  pricing,
}: {
  readonly pricing: NonNullable<PublishedVoicePricing['tariff']>;
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4" aria-label="Published voice pricing">
      <div className="billing-summary-card">
        <span className="field-hint">Fixed charge / attempt</span>
        <strong>{formatMoneyMinor(pricing.fixedChargeMinor, pricing.currency)}</strong>
      </div>
      <div className="billing-summary-card">
        <span className="field-hint">Rate / billed second</span>
        <strong>{formatMoneyMinor(pricing.ratePerSecondMinor, pricing.currency)}</strong>
      </div>
      <div className="billing-summary-card">
        <span className="field-hint">60-second illustration</span>
        <strong>{formatMoneyMinor(pricing.estimated60SecondMinor, pricing.currency)}</strong>
      </div>
      <div className="billing-summary-card">
        <span className="field-hint">Published version</span>
        <strong className="break-words">{pricing.name}</strong>
      </div>
      <p className="field-hint sm:col-span-2 lg:col-span-4">
        Customer charge formula: fixed charge + rate × billed seconds. The 60-second figure is an
        illustration, not a call quote. Effective from {when(pricing.effectiveFrom)}
        {pricing.effectiveUntil ? ` until ${when(pricing.effectiveUntil)}` : ' with no scheduled end'}.
      </p>
    </div>
  );
}
