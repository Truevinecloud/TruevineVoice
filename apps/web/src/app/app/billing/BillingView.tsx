import { formatUgx, type Billing, type Transactions, type Wallet } from '../../../lib/billing';
import { BillingProfileForm, MtnTopUpForm, TopUpForm } from './BillingForms';
import { EmptyState, SectionCard, StatusBadge } from '../AppUI';

export function BillingView({
  organizationId,
  canUpdate,
  wallet,
  billing,
  transactions,
}: {
  readonly organizationId: string;
  readonly canUpdate: boolean;
  readonly wallet: Wallet;
  readonly billing: Billing;
  readonly transactions: Transactions;
}) {
  return (
    <>
      <SectionCard title="Wallet balance" description="Calculated from confirmed ledger entries.">
        <p className="billing-balance">{formatUgx(wallet.amountMinor)}</p>
        <p>Only confirmed ledger entries affect this balance.</p>
      </SectionCard>
      <SectionCard
        title="Fund wallet"
        description="Wallet funding actions are shown only when the selected payment environment is ready. Manual funding requests record intent only and do not collect payment automatically."
      >
        {canUpdate ? (
          billing.collectionAvailable ? (
            <MtnTopUpForm organizationId={organizationId} />
          ) : (
            <p className="notice" role="status">
              {billing.collectionMessage ?? 'MTN Mobile Money collection is not available right now. No payment was submitted and no wallet balance was changed.'}
            </p>
          )
        ) : (
          <p className="field-hint">You do not have permission to request wallet funding.</p>
        )}
        {canUpdate && (
          <details className="billing-manual-request">
            <summary className="button-secondary billing-manual-request__summary">Request top-up (manual request)</summary>
            <p className="field-hint">This records a funding request only. It does not add wallet funds and no payment is collected automatically.</p>
            <TopUpForm organizationId={organizationId} />
          </details>
        )}
        <h3 className="subsection-title">Recent requests</h3>
        {billing.topUps.length === 0 ? (
          <EmptyState title="No top-up requests">Submitted requests will appear here.</EmptyState>
        ) : (
          <ul>
            {billing.topUps.map((entry) => (
              <li key={entry.id}>
                {formatUgx(entry.amountMinor)} â€” <StatusBadge tone="warning">Pending</StatusBadge> â€”{' '}
                {entry.createdAt}
              </li>
            ))}
          </ul>
        )}
      </SectionCard>
      <SectionCard
        title="Transaction history"
        description="Confirmed wallet entries for this organization."
      >
        {transactions.entries.length === 0 ? (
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
                {transactions.entries.map((entry) => (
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
        {transactions.nextCursor && (
          <a
            href={`/app/billing?organization=${encodeURIComponent(organizationId)}&cursor=${encodeURIComponent(transactions.nextCursor)}`}
          >
            Older transactions
          </a>
        )}
      </SectionCard>
      <SectionCard
        title="Billing details"
        description="Contact details associated with billing requests."
      >
        {canUpdate ? (
          <BillingProfileForm organizationId={organizationId} profile={billing.profile} />
        ) : (
          <p>{billing.profile?.name ?? 'No billing details saved.'}</p>
        )}
        <p className="field-hint">Invoice generation is not available in this workspace yet. Payment collection availability is shown above based on the configured provider status.</p>
      </SectionCard>
    </>
  );
}

