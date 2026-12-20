'use client';

import {
  callStateLabel,
  callStateTone,
  formatAnalyticsMoney,
  type AnalyticsCallLog,
} from '../../../lib/analytics';
import { EmptyState, StatusBadge } from '../AppUI';

/**
 * Organization and campaign call logs use the same API rows.
 *
 * This table keeps the customer-facing outcome and exact charge.
 */
export function CallLogsTable({
  items,
  campaignNames = {},
  emptyTitle = 'No calls yet',
}: {
  readonly items: readonly AnalyticsCallLog[];
  readonly campaignNames?: Readonly<Record<string, string>>;
  readonly emptyTitle?: string;
}): React.JSX.Element {
  if (items.length === 0) {
    return (
      <EmptyState title={emptyTitle}>
        Call history will appear here after a campaign has run.
      </EmptyState>
    );
  }

  return (
    <>
      <div className="table-scroll">
        <table className="table analytics-call-table">
          <caption className="visually-hidden">Call history</caption>
          <thead>
            <tr>
              <th scope="col">Campaign</th>
              <th scope="col">Status</th>
              <th scope="col">Answered</th>
              <th scope="col">Charge</th>
              <th scope="col">Billing</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.attemptId}>
                <td>{campaignNames[item.campaignId] ?? item.campaignId}</td>
                <td>
                  <StatusBadge tone={callStateTone(item.state)}>
                    {callStateLabel(item.state)}
                  </StatusBadge>
                </td>
                <td>{item.answered ? 'Yes' : 'No'}</td>
                <td className="analytics-money">{formatAnalyticsMoney(item.spend)}</td>
                <td>{item.usage ? 'Settled' : 'Pending'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="field-hint">Charges reflect completed billing records.</p>
    </>
  );
}
