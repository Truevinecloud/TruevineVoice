import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import {
  OrganizationsTable,
  OverviewPanels,
  ReconciliationPanel,
  VoiceUsageTable,
  WalletEntriesTable,
  WalletAdjustmentConfirmation,
  signedWalletAdjustmentAmount,
  type OrganizationBilling,
  type WalletAdjustmentPreview,
} from './billing-ui';

const preview: WalletAdjustmentPreview = {
  organizationId: 'org-123',
  organizationName: 'Test Org',
  adjustmentType: 'CREDIT',
  amountMinor: '5000',
  currency: 'UGX',
  reason: 'Correction for overcharge',
};

describe('WalletAdjustmentConfirmation', () => {
  it('normalizes an explicit credit or debit amount without floating point', () => {
    expect(signedWalletAdjustmentAmount('CREDIT', '5000')).toBe('5000');
    expect(signedWalletAdjustmentAmount('DEBIT', '5000')).toBe('-5000');
    expect(signedWalletAdjustmentAmount('DEBIT', '0')).toBeNull();
    expect(signedWalletAdjustmentAmount('CREDIT', '1.5')).toBeNull();
  });
  it('labels platform-wide available, reserved and pending totals without a page cap', () => {
    const markup = renderToStaticMarkup(
      <OverviewPanels
        overview={{
          organizations: { total: 600 },
          walletTotals: [
            {
              currency: 'UGX',
              amountMinor: '5000',
              availableMinor: '4000',
              reservedMinor: '1000',
              entryCount: 2,
            },
          ],
          topUpRequests: {
            total: 2,
            totals: [{ currency: 'UGX', requestCount: 2, totalRequestedMinor: '60900' }],
          },
          notAvailable: [],
        }}
      />,
    );
    expect(markup).toContain('UGX available funds');
    expect(markup).toContain('UGX 4,000');
    expect(markup).toContain('UGX 1,000');
    expect(markup).toContain('UGX 60,900 requested');
    expect(markup).toContain('paginated independently');
    expect(markup).not.toContain('up to 500 organizations');
  });

  it('renders exact signed ledger amounts, UTC and expandable references', () => {
    const markup = renderToStaticMarkup(
      <WalletEntriesTable
        entries={[
          {
            id: 'entry',
            amountMinor: '-9007199254740993',
            currency: 'UGX',
            reference: 'reference-1',
            description: 'Correction',
            createdAt: '2026-10-19T03:30:00+03:00',
          },
        ]}
      />,
    );
    expect(markup).toContain('UGX -9,007,199,254,740,993');
    expect(markup).toContain('19 Oct 2026, 00:30 UTC');
    expect(markup).toMatch(/<details>.*reference-1.*<\/details>/);
  });
  it('renders confirmation dialog with preview details', () => {
    const markup = renderToStaticMarkup(
      <WalletAdjustmentConfirmation
        preview={preview}
        busy={false}
        error=""
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    );
    expect(markup).toContain('Confirm wallet adjustment');
    expect(markup).toContain('Test Org');
    expect(markup).toContain('UGX 5,000');
    expect(markup).toContain('Correction for overcharge');
    expect(markup).toContain('append-only ledger entry');
    expect(markup).toContain('role="alertdialog"');
    expect(markup).toContain('aria-labelledby');
    expect(markup).toContain('aria-describedby');
  });
  it('shows the explicit adjustment direction and balance labels', () => {
    const markup = renderToStaticMarkup(
      <WalletAdjustmentConfirmation
        preview={{
          ...preview,
          adjustmentType: 'DEBIT',
          amountMinor: '-5000',
          currentBalanceMinor: '10000',
          resultingBalanceMinor: '5000',
        }}
        busy={false}
        error=""
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    );
    expect(markup).toContain('Debit');
    expect(markup).toContain('UGX 10,000');
    expect(markup).toContain('UGX -5,000');
    expect(markup).toContain('UGX 5,000');
  });

  it('shows loading state when busy', () => {
    const markup = renderToStaticMarkup(
      <WalletAdjustmentConfirmation
        preview={preview}
        busy={true}
        error=""
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    );
    expect(markup).toContain('Recording…');
    expect(markup).not.toContain('Confirm adjustment');
  });

  it('displays error when provided', () => {
    const markup = renderToStaticMarkup(
      <WalletAdjustmentConfirmation
        preview={preview}
        busy={false}
        error="Insufficient balance"
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    );
    expect(markup).toContain('Insufficient balance');
    expect(markup).toContain('role="alert"');
  });

  it('has confirm and cancel buttons', () => {
    const markup = renderToStaticMarkup(
      <WalletAdjustmentConfirmation
        preview={preview}
        busy={false}
        error=""
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    );
    expect(markup).toContain('Confirm adjustment');
    expect(markup).toContain('Cancel');
    expect(markup).toContain('danger-button');
    expect(markup).toContain('quiet-button');
  });

  it('disables buttons when busy', () => {
    const markup = renderToStaticMarkup(
      <WalletAdjustmentConfirmation
        preview={preview}
        busy={true}
        error=""
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    );
    expect(markup).toContain('disabled=""');
  });
});

describe('OrganizationsTable tariffs Manage link', () => {
  it('links Manage to the organization tariffs page basePath-relative', () => {
    // Regression: the href was `/admin/organizations/<id>/tariffs`. This app
    // runs under Next basePath /admin (next.config.ts), and Next prepends it
    // to Link hrefs, so the rendered link became /admin/admin/... and 404'd.
    // The href must stay basePath-relative (like href="/billing" elsewhere);
    // Next then resolves it to /admin/organizations/<id>/tariffs in the
    // browser, which is what the settings-ui spec pattern asserts for other
    // admin links. The raw fetch API helper's /admin/... paths are a
    // different mechanism (proxy paths, no basePath insertion) and are
    // intentionally not covered by this assertion.
    const organization: OrganizationBilling = {
      id: '00000000-0000-0000-0000-0000000000aa',
      name: 'Test Org',
      slug: 'test-org',
      status: 'ACTIVE',
      createdAt: '2026-01-01T00:00:00.000Z',
      memberCount: 1,
      campaignCount: 0,
      billingProfilePresent: true,
      walletBalances: [],
      topUpRequests: [],
    };
    const markup = renderToStaticMarkup(<OrganizationsTable organizations={[organization]} />);
    expect(markup).toMatch(
      /<a[^>]*href="\/organizations\/00000000-0000-0000-0000-0000000000aa\/tariffs"[^>]*>Manage<\/a>/,
    );
    expect(markup).not.toContain('/admin/admin');
    expect(markup).not.toContain('href="/admin/organizations');
  });
});

describe('ReconciliationPanel payment alerts', () => {
  it('renders unresolved payment intents with tenant and provider context', () => {
    const markup = renderToStaticMarkup(
      <ReconciliationPanel
        reconciliation={{
          alerts: [],
          paymentAlerts: [
            {
              paymentIntentId: 'intent-1',
              organizationId: 'org-1',
              organizationName: 'Acacia Cooperative',
              organizationSlug: 'acacia',
              amountMinor: '7000',
              currency: 'UGX',
              status: 'RECONCILIATION_REQUIRED',
              provider: 'MTN_MOMO',
              environment: 'SANDBOX',
              providerReference: 'reference-1',
              updatedAt: '2026-12-15T10:00:00.000Z',
            },
          ],
          voiceAlerts: [
            {
              id: 'voice-reconciliation-1',
              organizationId: 'org-1',
              organizationName: 'Acacia Cooperative',
              organizationSlug: 'acacia',
              attemptId: 'attempt-1',
              source: 'africas-talking',
              sessionId: 'session-1',
              receiptEventKey: 'event-1',
              reasonCode: 'insufficient_funds',
              status: 'PENDING',
              attempts: 1,
              lastError: null,
              updatedAt: '2026-12-15T10:00:00.000Z',
            },
          ],
          unmatchedTransactions: [],
          notAvailable: [],
        }}
      />,
    );
    expect(markup).toContain('Payment intents requiring review');
    expect(markup).toContain('Acacia Cooperative');
    expect(markup).toContain('UGX 7,000');
    expect(markup).toContain('RECONCILIATION_REQUIRED');
    expect(markup).toContain('MTN_MOMO · SANDBOX');
    expect(markup).toContain('Voice settlement exceptions');
    expect(markup).toContain('insufficient funds');
  });
});

describe('VoiceUsageTable', () => {
  it('renders exact settled charges and pricing versions', () => {
    const markup = renderToStaticMarkup(
      <VoiceUsageTable
        events={[
          {
            id: 'usage-1',
            organizationId: 'org-1',
            organizationName: 'Acacia Cooperative',
            organizationSlug: 'acacia',
            attemptId: 'attempt-1',
            sessionId: 'session-1',
            billedSeconds: 12,
            ratePerSecondMinor: '5',
            fixedChargeMinor: '50',
            customerChargeMinor: '110',
            currency: 'UGX',
            pricingVersion: 'tariff-v1',
            occurredAt: '2026-12-15T10:00:00.000Z',
            createdAt: '2026-12-15T10:00:00.000Z',
            reversed: false,
          },
        ]}
      />,
    );
    expect(markup).toContain('SETTLED');
    expect(markup).toContain('UGX 110');
    expect(markup).toContain('tariff-v1');
    expect(markup).toContain('12s billed');
    expect(markup).toContain('Fixed charge: UGX 50');
    expect(markup).toContain('Rate / billed second: UGX 5');
  });
});
