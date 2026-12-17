import Link from 'next/link';
import { useId, useState, type ReactNode } from 'react';
import type { PlatformRole } from '@truevine/auth/client';

export type BillingOperator = { platformRole: PlatformRole };

export const actions = {
  'platform.billing.wallet_adjusted': 'Wallet adjusted',
  'platform.billing.overview_viewed': 'Overview viewed',
  'platform.billing.organizations_viewed': 'Organizations viewed',
  'platform.billing.organization_viewed': 'Organization viewed',
  'platform.billing.wallets_viewed': 'Wallets viewed',
  'platform.billing.transactions_viewed': 'Transactions viewed',
  'platform.billing.payments_viewed': 'Payments viewed',
  'platform.billing.reconciliation_viewed': 'Reconciliation viewed',
  'platform.billing.audit_viewed': 'Audit viewed',
};

export function money(amount: string, currency: string) {
  return /^-?\d+$/.test(amount)
    ? `${currency} ${BigInt(amount).toLocaleString('en-UG')}`
    : `${currency} unavailable`;
}

function date(iso: string) {
  const value = new Date(iso);
  return Number.isNaN(value.getTime())
    ? 'Unavailable'
    : value.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }) +
        ' UTC';
}

function Details({ label, children }: { label: string; children: ReactNode }) {
  return (
    <details>
      <summary>
        <span>{label}</span>
      </summary>
      {children}
    </details>
  );
}

export type WalletBalance = {
  currency: string;
  amountMinor: string;
  availableMinor?: string;
  reservedMinor?: string;
  entryCount: number;
  lastEntryAt: string | null;
};

export type TopUpSummary = {
  currency: string;
  requestCount: number;
  totalRequestedMinor: string;
  lastRequestedAt: string | null;
};

export type OrganizationBilling = {
  id: string;
  name: string;
  slug: string;
  status: 'ACTIVE' | 'SUSPENDED';
  createdAt: string;
  memberCount: number;
  campaignCount: number;
  billingProfilePresent: boolean;
  walletBalances: WalletBalance[];
  topUpRequests: TopUpSummary[];
};

export type OverviewView = {
  organizations: { total: number };
  walletTotals: Array<{
    currency: string;
    amountMinor: string;
    availableMinor?: string;
    reservedMinor?: string;
    entryCount: number;
  }>;
  topUpRequests: {
    total: number;
    totals?: Array<{
      currency: string;
      requestCount: number;
      totalRequestedMinor: string;
    }>;
  };
  notAvailable: string[];
};

export type PaymentRow = {
  id: string;
  organizationId: string;
  organizationName: string;
  organizationSlug: string;
  amountMinor: string;
  currency: string;
  createdById: string;
  createdAt: string;
  status: string;
  paymentIntentId?: string | null;
  provider?: string | null;
  environment?: string | null;
  providerReference?: string | null;
};

export type ReconciliationAlert = {
  organizationId: string;
  organizationName: string;
  currency: string;
  reason: string;
};

export type WalletEntryRow = {
  id: string;
  amountMinor: string;
  currency: string;
  reference: string;
  description: string;
  createdAt: string;
};
export type ReconciliationView = {
  alerts: ReconciliationAlert[];
  paymentAlerts?: Array<{
    paymentIntentId: string;
    organizationId: string;
    organizationName: string;
    organizationSlug: string;
    amountMinor: string;
    currency: string;
    status: string;
    provider: string | null;
    environment: string | null;
    providerReference: string | null;
    updatedAt: string;
  }>;
  voiceAlerts?: Array<{
    id: string;
    organizationId: string;
    organizationName: string;
    organizationSlug: string;
    attemptId: string;
    source: string;
    sessionId: string;
    receiptEventKey: string;
    reasonCode: string;
    status: string;
    attempts: number;
    lastError: string | null;
    updatedAt: string;
  }>;
  unmatchedTransactions: unknown[];
  notAvailable: string[];
};

export type AuditEventRow = {
  id: string;
  trail: string;
  action: string;
  outcome: string;
  scope: string | null;
  targetType: string | null;
  targetId: string | null;
  occurredAt: string;
  actor: { userId: string; email: string };
  metadata: unknown;
};

export function BillingHeader({ title }: { title: string }) {
  return (
    <header className="topbar flex-col items-start gap-4 md:flex-row md:items-start">
      <div className="min-w-0">
        <span className="eyebrow">TRUEVINE VOICE · PLATFORM BILLING</span>
        <h1 className="mt-1 text-3xl tracking-tight sm:text-4xl">{title}</h1>
      </div>
      <Link className="quiet-button w-full text-center sm:w-auto" href="/">
        Operations home
      </Link>
    </header>
  );
}

export function BillingNav({
  current,
}: {
  current: 'overview' | 'wallets' | 'payments' | 'voice-usage' | 'reconciliation' | 'audit';
}) {
  const sections = [
    { key: 'overview', label: 'Overview' },
    { key: 'wallets', label: 'Wallets' },
    { key: 'payments', label: 'Payments' },
    { key: 'voice-usage', label: 'Voice usage' },
    { key: 'reconciliation', label: 'Reconciliation' },
    { key: 'audit', label: 'Audit' },
  ] as const;
  return (
    <nav className="technical-nav flex-wrap" aria-label="Billing sections">
      {sections.map((section) => (
        <a
          key={section.key}
          href={`#${section.key}`}
          aria-current={current === section.key ? 'page' : undefined}
        >
          {section.label}
        </a>
      ))}
    </nav>
  );
}

export function Status({ value }: { value: string }) {
  return <span className={`status status-${value.toLowerCase()}`}>{value}</span>;
}

export function AccessNotice({ status }: { status: number | null }) {
  if (status === 401) {
    return (
      <p className="notice" role="status">
        Sign in with a billing account from the <Link href="/">operations home</Link>.
      </p>
    );
  }
  if (status === 403) {
    return (
      <p className="notice" role="status">
        This account does not have Billing Admin access. A Platform Owner can assign the
        BILLING_ADMIN role from Platform Admins.
      </p>
    );
  }
  if (status !== null) {
    return (
      <p className="notice" role="status">
        Billing data is temporarily unavailable.
      </p>
    );
  }
  return null;
}

export function OverviewPanels({ overview }: { overview: OverviewView }) {
  const pendingTotals = overview.topUpRequests.totals ?? [];
  return (
    <>
      <section className="health-grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3" aria-label="Billing overview">
        <div className="health-card min-w-0">
          <span>Organizations</span>
          <strong>{overview.organizations.total}</strong>
        </div>
        <div className="health-card min-w-0">
          <span>Top-up requests</span>
          <strong>{overview.topUpRequests.total}</strong>
          {pendingTotals.length === 0 ? (
            <small>No pending amount recorded</small>
          ) : (
            pendingTotals.map((total) => (
              <small key={total.currency}>
                {money(total.totalRequestedMinor, total.currency)} requested · {total.requestCount}{' '}
                {total.requestCount === 1 ? 'request' : 'requests'}
              </small>
            ))
          )}
        </div>
        {overview.walletTotals.map((total) => (
          <div className="health-card min-w-0" key={total.currency}>
            <span>{total.currency} available funds</span>
            <strong>{money(total.availableMinor ?? total.amountMinor, total.currency)}</strong>
            <small>
              {money(total.amountMinor, total.currency)} confirmed ledger ·{' '}
              {money(total.reservedMinor ?? '0', total.currency)} reserved
            </small>
            <small>{total.entryCount} entries</small>
          </div>
        ))}
      </section>
      <p className="footnote">
        Available funds are confirmed ledger totals less active campaign reservations. Pending
        top-ups are shown separately and never increase wallet balances. Organization directory
        results are paginated independently from these platform-wide totals.
      </p>
    </>
  );
}

export function OrganizationsTable({ organizations }: { organizations: OrganizationBilling[] }) {
  if (organizations.length === 0) {
    return <p className="footnote">No organizations matched.</p>;
  }
  return (
    <div className="table-wrap">
      <table className="billing-table organizations-table">
        <thead>
          <tr>
            <th>Organization</th>
            <th>Status</th>
            <th>Billing profile</th>
            <th>Wallets</th>
            <th>Top-ups</th>
            <th>Tariffs</th>
          </tr>
        </thead>
        <tbody>
          {organizations.map((organization) => (
            <tr key={organization.id}>
              <td data-label="Organization">
                <Details label={organization.name}>
                  {organization.name} · {organization.slug}
                  <br />
                  {organization.id}
                </Details>
              </td>
              <td data-label="Status">
                <Status value={organization.status} />
              </td>
              <td data-label="Billing profile">
                {organization.billingProfilePresent ? 'On file' : 'None'}
              </td>
              <td data-label="Wallets">
                {organization.walletBalances.length === 0
                  ? 'No wallet entries'
                  : organization.walletBalances.map((balance) => (
                       <div key={balance.currency}>
                         <strong>{money(balance.availableMinor ?? balance.amountMinor, balance.currency)}</strong>{' '}
                         available · {money(balance.reservedMinor ?? '0', balance.currency)} reserved
                         <br />
                         {money(balance.amountMinor, balance.currency)} ledger ({balance.entryCount})
                      </div>
                    ))}
              </td>
              <td data-label="Top-ups">
                {organization.topUpRequests.length === 0
                  ? '—'
                  : organization.topUpRequests.map((topUp) => (
                      <div key={topUp.currency}>
                        {money(topUp.totalRequestedMinor, topUp.currency)} ({topUp.requestCount})
                      </div>
                    ))}
              </td>
              <td data-label="Tariffs">
                {/* BasePath-relative href: Next prepends the /admin basePath
                    (next.config.ts), so an /admin/... href would render as
                    /admin/admin/... and 404. Same pattern as every other
                    Link in this app (e.g. href="/billing"). */}
                <Link
                  href={`/organizations/${encodeURIComponent(organization.id)}/tariffs`}
                  className="quiet-button"
                >
                  Manage
                </Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function PaymentsTable({ payments }: { payments: PaymentRow[] }) {
  if (payments.length === 0) {
    return <p className="footnote">No payment requests matched.</p>;
  }
  return (
    <div className="table-wrap">
      <table className="billing-table">
        <thead>
          <tr>
            <th>Organization</th>
            <th>Amount</th>
            <th>Status</th>
            <th>Provider</th>
            <th>Created</th>
          </tr>
        </thead>
        <tbody>
          {payments.map((payment) => (
            <tr key={payment.id}>
              <td data-label="Organization">
                <Details label={payment.organizationName}>
                  {payment.organizationName} · {payment.organizationSlug}
                  <br />
                  Request: {payment.id}
                  <br />
                  Organization: {payment.organizationId}
                  <br />
                  Requested by: {payment.createdById}
                  <div className="button-row">
                    <CopyButton value={payment.id} label="Copy request ID" />
                  </div>
                </Details>
              </td>
              <td data-label="Amount">{money(payment.amountMinor, payment.currency)}</td>
              <td data-label="Status">
                <Status value={payment.status} />
              </td>
              <td data-label="Provider">
                {payment.provider
                  ? `${payment.provider} · ${payment.environment ?? 'unknown'}`
                  : 'Not initiated'}
                {payment.providerReference && (
                  <>
                    <br />
                    <code>{payment.providerReference}</code>
                  </>
                )}
              </td>
              <td data-label="Created">{date(payment.createdAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ReconciliationPanel({ reconciliation }: { reconciliation: ReconciliationView }) {
  const paymentAlerts = reconciliation.paymentAlerts ?? [];
  const voiceAlerts = reconciliation.voiceAlerts ?? [];
  return (
    <div className="card">
      <div className="section-heading">
        <h2>Reconciliation alerts</h2>
        <span>{reconciliation.alerts.length} shown</span>
      </div>
      {reconciliation.alerts.length === 0 ? (
        <p className="footnote">No reconciliation alerts.</p>
      ) : (
        <div className="table-wrap">
          <table className="billing-table">
            <thead>
              <tr>
                <th>Organization</th>
                <th>Currency</th>
                <th>Reason</th>
              </tr>
            </thead>
            <tbody>
              {reconciliation.alerts.map((alert, index) => (
                <tr key={`${alert.organizationId}:${alert.currency}:${index}`}>
                  <td data-label="Organization">
                    <Details label={alert.organizationName}>
                      {alert.organizationName} · {alert.organizationId}
                    </Details>
                  </td>
                  <td data-label="Currency">{alert.currency}</td>
                  <td data-label="Reason">{alert.reason.replaceAll('_', ' ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="section-heading mt-6">
        <h2>Payment intents requiring review</h2>
        <span>{paymentAlerts.length} shown</span>
      </div>
      {paymentAlerts.length === 0 ? (
        <p className="footnote">No payment intents require reconciliation.</p>
      ) : (
        <div className="table-wrap">
          <table className="billing-table">
            <thead>
              <tr>
                <th>Organization</th>
                <th>Amount</th>
                <th>Status</th>
                <th>Environment</th>
                <th>Updated</th>
              </tr>
            </thead>
            <tbody>
              {paymentAlerts.map((payment) => (
                <tr key={payment.paymentIntentId}>
                  <td data-label="Organization">
                    <Details label={payment.organizationName}>
                      {payment.organizationName} · {payment.organizationSlug}
                      <br />
                      Intent: {payment.paymentIntentId}
                    </Details>
                  </td>
                  <td data-label="Amount">{money(payment.amountMinor, payment.currency)}</td>
                  <td data-label="Status"><Status value={payment.status} /></td>
                  <td data-label="Environment">
                    {payment.provider ?? 'unknown'} · {payment.environment ?? 'unknown'}
                  </td>
                  <td data-label="Updated">{date(payment.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="section-heading mt-6">
        <h2>Voice settlement exceptions</h2>
        <span>{voiceAlerts.length} shown</span>
      </div>
      {voiceAlerts.length === 0 ? (
        <p className="footnote">No pending voice settlement exceptions.</p>
      ) : (
        <div className="table-wrap">
          <table className="billing-table">
            <thead>
              <tr>
                <th>Organization</th>
                <th>Status</th>
                <th>Reason</th>
                <th>Attempts</th>
                <th>Updated</th>
              </tr>
            </thead>
            <tbody>
              {voiceAlerts.map((alert) => (
                <tr key={alert.id}>
                  <td data-label="Organization">
                    <Details label={alert.organizationName}>
                      {alert.organizationName} · {alert.organizationSlug}
                      <br />
                      Attempt: {alert.attemptId}
                      <br />
                      Session: {alert.sessionId}
                    </Details>
                  </td>
                  <td data-label="Status"><Status value={alert.status} /></td>
                  <td data-label="Reason">{alert.reasonCode.replaceAll('_', ' ')}</td>
                  <td data-label="Attempts">{alert.attempts}</td>
                  <td data-label="Updated">{date(alert.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="footnote">
        Checks all organizations for negative ledger balances, unresolved provider payment intents,
        and voice usage that is waiting for verified pricing, duration or funding.
      </p>
    </div>
  );
}

export type VoiceUsageRow = {
  id: string;
  organizationId: string;
  organizationName: string;
  organizationSlug: string;
  attemptId: string;
  sessionId: string;
  billedSeconds: number;
  ratePerSecondMinor: string;
  fixedChargeMinor: string;
  customerChargeMinor: string;
  currency: string;
  pricingVersion: string;
  occurredAt: string;
  createdAt: string;
  reversed: boolean;
};

export function VoiceUsageTable({ events }: { events: VoiceUsageRow[] }) {
  if (events.length === 0) return <p className="footnote">No settled voice usage found.</p>;
  return (
    <div className="table-wrap">
      <table className="billing-table">
        <thead>
          <tr>
            <th>Organization</th>
            <th>When</th>
            <th>Duration</th>
            <th>Pricing</th>
            <th>Status</th>
            <th>Charge</th>
          </tr>
        </thead>
        <tbody>
          {events.map((event) => (
            <tr key={event.id}>
              <td data-label="Organization">
                <Details label={event.organizationName}>
                  {event.organizationName} · {event.organizationSlug}
                  <br />
                  Organization: {event.organizationId}
                  <br />
                  Attempt: {event.attemptId}
                  <br />
                  Session: {event.sessionId}
                </Details>
              </td>
              <td data-label="When">{date(event.occurredAt)}</td>
              <td data-label="Duration">{event.billedSeconds}s billed</td>
              <td data-label="Pricing">
                <Details label={event.pricingVersion}>
                  <code>{event.pricingVersion}</code>
                  <br />
                  Fixed charge: {money(event.fixedChargeMinor, event.currency)}
                  <br />
                  Rate / billed second: {money(event.ratePerSecondMinor, event.currency)}
                  <br />
                  Formula: {money(event.fixedChargeMinor, event.currency)} +{' '}
                  {money(event.ratePerSecondMinor, event.currency)} × {event.billedSeconds}s
                </Details>
              </td>
              <td data-label="Status">
                <Status value={event.reversed ? 'REVERSED' : 'SETTLED'} />
              </td>
              <td data-label="Charge">{money(event.customerChargeMinor, event.currency)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function WalletEntriesTable({ entries }: { entries: WalletEntryRow[] }) {
  if (entries.length === 0) {
    return <p className="footnote">No ledger entries for this organization.</p>;
  }
  return (
    <div className="table-wrap">
      <table className="billing-table">
        <thead>
          <tr>
            <th>When</th>
            <th>Amount</th>
            <th>Description</th>
          </tr>
        </thead>
        <tbody>
          {entries.map((entry) => (
            <tr key={entry.id}>
              <td data-label="When">{date(entry.createdAt)}</td>
              <td data-label="Amount">{money(entry.amountMinor, entry.currency)}</td>
              <td data-label="Description">
                <Details label={entry.description}>
                  {entry.description}
                  <br />
                  Reference: {entry.reference}
                  <br />
                  Entry: {entry.id}
                  <div className="button-row">
                    <CopyButton value={entry.reference} label="Copy reference" />
                    <CopyButton value={entry.id} label="Copy entry ID" />
                  </div>
                </Details>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      // Clipboard access is optional; the full value remains visible in
      // the disclosure for keyboard and touch users.
    }
  }
  return (
    <button
      type="button"
      className="quiet-button"
      onClick={() => void copy()}
      title={value}
    >
      {copied ? 'Copied' : label}
    </button>
  );
}
export function BillingAuditTable({ events }: { events: AuditEventRow[] }) {
  if (events.length === 0) {
    return <p className="footnote">No matching billing events.</p>;
  }
  return (
    <div className="table-wrap">
      <table className="billing-table">
        <thead>
          <tr>
            <th>When</th>
            <th>Action</th>
            <th>Actor</th>
            <th>Outcome</th>
          </tr>
        </thead>
        <tbody>
          {events.map((event) => (
            <tr key={`${event.trail}:${event.id}`}>
              <td data-label="When">{date(event.occurredAt)}</td>
              <td data-label="Action">
                <Details label={actions[event.action as keyof typeof actions]}>
                  {event.action}
                  <br />
                  {event.trail}: {event.id}
                  <br />
                  {event.targetType} {event.targetId}
                </Details>
              </td>
              <td data-label="Actor">
                <Details label={event.actor.email || 'Unknown actor'}>
                  {event.actor.email}
                  <br />
                  {event.actor.userId}
                </Details>
              </td>
              <td data-label="Outcome">
                <Status value={event.outcome} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export type WalletAdjustmentPreview = {
  organizationId: string;
  organizationName: string;
  adjustmentType: 'CREDIT' | 'DEBIT';
  amountMinor: string;
  currency: string;
  reason: string;
  currentBalanceMinor?: string;
  resultingBalanceMinor?: string;
};

export function signedWalletAdjustmentAmount(
  adjustmentType: 'CREDIT' | 'DEBIT',
  rawAmount: string,
): string | null {
  const amount = rawAmount.trim();
  if (!/^[1-9][0-9]{0,18}$/.test(amount)) return null;
  return adjustmentType === 'DEBIT' ? `-${amount}` : amount;
}

/**
 * Accessible confirmation for a paid, append-only wallet mutation.
 *
 * The page opens this after local validation and only sends the request after
 * the operator confirms. The reason shown here is the same text that becomes
 * audit evidence, so the confirmation cannot disagree with what is recorded.
 */
export function WalletAdjustmentConfirmation({
  preview,
  busy,
  error,
  onConfirm,
  onCancel,
}: {
  preview: WalletAdjustmentPreview;
  busy: boolean;
  error: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const titleId = useId();
  const detailId = useId();
  return (
    <div
      className="audit-confirm"
      role="alertdialog"
      aria-labelledby={titleId}
      aria-describedby={detailId}
    >
      <h3 id={titleId}>Confirm wallet adjustment</h3>
      <p id={detailId} className="footnote">
        This writes an append-only ledger entry and its audit evidence. A later correction must be a
        compensating entry; history is never edited.
      </p>
      <dl>
        <dt>Organization</dt>
        <dd>{preview.organizationName}</dd>
        <dt>Adjustment type</dt>
        <dd>{preview.adjustmentType === 'DEBIT' ? 'Debit' : 'Credit'}</dd>
        <dt>Currency</dt>
        <dd>{preview.currency}</dd>
        <dt>Current ledger balance</dt>
        <dd>{money(preview.currentBalanceMinor ?? '', preview.currency)}</dd>
        <dt>Amount</dt>
        <dd>{money(preview.amountMinor, preview.currency)}</dd>
        <dt>Resulting ledger balance</dt>
        <dd>{money(preview.resultingBalanceMinor ?? '', preview.currency)}</dd>
        <dt>Reason</dt>
        <dd>{preview.reason}</dd>
      </dl>
      {error && (
        <p className="notice form-error" role="alert">
          {error}
        </p>
      )}
      <div className="button-row">
        <button type="button" className="quiet-button" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="danger-button" disabled={busy} onClick={onConfirm}>
          {busy ? 'Recording…' : 'Confirm adjustment'}
        </button>
      </div>
    </div>
  );
}
