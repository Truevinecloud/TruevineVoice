import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatUgx } from '../../../lib/billing';
import { BillingView } from './BillingView';
import BillingPage from './page';

const mocks = vi.hoisted(() => ({ session: vi.fn(), billing: vi.fn(), refresh: vi.fn() }));
vi.mock('../../../lib/session', () => ({
  currentSession: mocks.session,
  hasPermission: (m: { permissions: string[] } | undefined, p: string) =>
    m?.permissions.includes(p) ?? false,
}));
vi.mock('../../../lib/billing-api', () => ({ fetchBilling: mocks.billing }));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`);
  },
  useRouter: () => ({ refresh: mocks.refresh }),
}));
const data = {
  wallet: {
    data: {
      currency: 'UGX' as const,
      amountMinor: '9007199254740993',
      reservedMinor: '1000',
      availableMinor: '9007199254740993',
    },
    error: null,
  },
  billing: {
    data: {
      profile: null,
      topUps: [
        {
          id: 'request',
          currency: 'UGX' as const,
          amountMinor: '5000',
          createdAt: '2026-10-19',
          status: 'PENDING' as const,
        },
      ],
      collectionAvailable: false as const,
    },
    error: null,
  },
  transactions: {
    data: {
      entries: [
        {
          id: 'entry',
          currency: 'UGX' as const,
          amountMinor: '10000',
          reference: 'payment-topup:entry',
          createdAt: '2026-10-19',
          description: 'Confirmed payment',
          type: 'CREDIT' as const,
          status: 'COMPLETED' as const,
        },
      ],
      nextCursor: null,
    },
    error: null,
  },
  voicePricing: {
    data: {
      status: 'PUBLISHED' as const,
      tariff: {
        id: 'tariff-1',
        name: 'Standard voice',
        currency: 'UGX' as const,
        ratePerSecondMinor: '10',
        fixedChargeMinor: '1000',
        estimated60SecondMinor: '1600',
        effectiveFrom: '2026-12-01T09:00:00.000Z',
        effectiveUntil: null,
      },
    },
    error: null,
  },
};
function session(permissions = ['wallet:read', 'billing:read', 'billing:update']) {
  return {
    ok: true,
    me: {
      termsAccepted: true,
      memberships: [
        { organizationId: 'a', organizationName: 'Tenant A', role: 'BILLING', permissions },
      ],
    },
  };
}
afterEach(() => vi.clearAllMocks());
describe('billing-only customer screen', () => {
  it('renders exact amounts, transaction history, profile and pending top-up without campaign controls', async () => {
    mocks.session.mockResolvedValue(session());
    mocks.billing.mockResolvedValue(data);
    const markup = renderToStaticMarkup(
      await BillingPage({ searchParams: Promise.resolve({ organization: 'a' }) }),
    );
    expect(markup).toContain('UGX 9,007,199,254,740,993');
    expect(markup).toContain('19 Oct 2026, 00:00 UTC');
    expect(markup).toContain('Edit billing details');
    expect(markup).toContain('Apply filters');
    expect(markup).toContain('Reset filters');
    expect(markup).toContain('Confirmed ledger');
    expect(markup).toContain('Pending top-ups');
    expect(markup).toContain('Published voice pricing');
    expect(markup).toContain('UGX 1,600');
    expect(markup).toContain('Copy reference');
    expect(markup).toContain('Transaction details');
    expect(markup).toContain('payment-topup:entry');
    expect(markup).toContain('append-only wallet ledger');
    for (const label of [
      'Transaction history',
      'Confirmed payment',
      'Billing details',
      'Request top-up',
      'Pending',
    ])
      expect(markup).toContain(label);
    expect(markup).not.toMatch(/Launch campaign|Edit contacts|href="[^"]*campaign/);
    expect(mocks.billing).toHaveBeenCalledWith('a', undefined, {
      type: undefined,
      status: undefined,
      from: undefined,
      to: undefined,
    }, undefined);
  });
  it('refuses unauthorized or foreign tenant selection before reading billing data', async () => {
    mocks.session.mockResolvedValue(session());
    expect(
      renderToStaticMarkup(
        await BillingPage({ searchParams: Promise.resolve({ organization: 'b' }) }),
      ),
    ).toContain('do not have billing access');
    mocks.session.mockResolvedValue(session(['organization:read']));
    expect(
      renderToStaticMarkup(await BillingPage({ searchParams: Promise.resolve({}) })),
    ).toContain('do not have billing access');
    expect(mocks.billing).not.toHaveBeenCalled();
  });
  it('requires sign-in and terms', async () => {
    mocks.session.mockResolvedValue({ ok: false });
    await expect(BillingPage({ searchParams: Promise.resolve({}) })).rejects.toThrow(
      'redirect:/sign-in',
    );
    mocks.session.mockResolvedValue({
      ...session(),
      me: { ...session().me, termsAccepted: false },
    });
    await expect(BillingPage({ searchParams: Promise.resolve({}) })).rejects.toThrow(
      'redirect:/accept-terms',
    );
  });
  it('never renders failed reads as a zero wallet or empty successful history', async () => {
    mocks.session.mockResolvedValue(session());
    mocks.billing.mockRejectedValue(new Error('offline'));
    const markup = renderToStaticMarkup(await BillingPage({ searchParams: Promise.resolve({}) }));
    expect(markup).toContain('could not be loaded');
    expect(markup).not.toContain('UGX 0');
  });
  it('omits mutation controls without billing:update and provides scoped history pagination', () => {
    const markup = renderToStaticMarkup(
      <BillingView
        organizationId="a"
        canUpdate={false}
        wallet={data.wallet}
        billing={data.billing}
        transactions={{ data: { entries: [], nextCursor: 'cursor' }, error: null }}
      />,
    );
    expect(markup).toContain('Apply filters');
    expect(markup).not.toContain('Edit billing details');
    expect(markup).not.toContain('Request top-up');
    expect(markup).toContain('organization=a&amp;cursor=cursor');
  });
  it('formats zero, signed corrections and large integer amounts exactly', () => {
    expect(formatUgx('0')).toBe('UGX 0');
    expect(formatUgx('-1234')).toBe('UGX -1,234');
    expect(formatUgx('9007199254740993')).toBe('UGX 9,007,199,254,740,993');
  });
  it('renders settled voice usage with the approved pricing version', () => {
    const markup = renderToStaticMarkup(
      <BillingView
        organizationId="a"
        canUpdate={false}
        wallet={data.wallet}
        billing={data.billing}
        transactions={data.transactions}
        voiceUsage={{
          data: {
            events: [
              {
                id: 'usage-1',
                attemptId: 'attempt-1',
                sessionId: 'session-1',
                billedSeconds: 12,
                ratePerSecondMinor: '5',
                fixedChargeMinor: '50',
                customerChargeMinor: '110',
                currency: 'UGX',
                pricingVersion: 'tariff-v1',
                state: 'COMPLETED',
                occurredAt: '2026-12-17T10:00:00.000Z',
                createdAt: '2026-12-17T10:00:00.000Z',
                reversed: false,
              },
            ],
            nextCursor: null,
          },
          error: null,
        }}
      />,
    );
    expect(markup).toContain('Settled voice usage');
    expect(markup).toContain('12s billed');
    expect(markup).toContain('tariff-v1');
    expect(markup).toContain('UGX 110');
    expect(markup).toContain('UGX 50');
    expect(markup).toContain('UGX 5');
    expect(markup).toContain('Formula');
  });
  it('reports a malformed amount as unavailable instead of throwing during render', () => {
    expect(formatUgx('12.5')).toBe('UGX unavailable');
    expect(formatUgx('')).toBe('UGX unavailable');
    expect(formatUgx('not-a-number')).toBe('UGX unavailable');
  });
  it('renders the loading state of every section without dereferencing missing data', () => {
    // Regression: retry sets `{ data: null, error: null }`; the top-up and
    // transaction sections used to fall through to `data!.topUps`/`data!.entries`.
    const markup = renderToStaticMarkup(
      <BillingView
        organizationId="a"
        canUpdate={true}
        wallet={{ data: null, error: null }}
        billing={{ data: null, error: null }}
        transactions={{ data: null, error: null }}
      />,
    );
    expect(markup).toContain('Loading wallet balance…');
    expect(markup).toContain('Loading top-up requests…');
    expect(markup).toContain('Loading transaction history…');
    expect(markup).toContain('Loading billing details…');
    // Unknown collection readiness must fail closed: no MTN payment form.
    expect(markup).not.toContain('Pay with MTN Mobile Money');
  });
  it('shows a retry for each failed section instead of an empty success state', () => {
    const failed = { data: null, error: 'Billing information could not be loaded.' };
    const markup = renderToStaticMarkup(
      <BillingView
        organizationId="a"
        canUpdate={true}
        wallet={failed}
        billing={failed}
        transactions={failed}
      />,
    );
    expect(markup).toContain('Retry');
    expect(markup).not.toContain('Loading wallet balance…');
    expect(markup).not.toContain('No top-up requests');
    expect(markup).not.toContain('No transactions yet');
    expect(markup).not.toContain('UGX 0');
  });
  it('shows collection only when the API explicitly reports provider readiness', () => {
    const unavailable = renderToStaticMarkup(
      <BillingView
        organizationId="a"
        canUpdate={true}
        wallet={data.wallet}
        billing={{
          data: {
            profile: null,
            topUps: [],
            collectionAvailable: false,
            collectionMessage: 'MTN Mobile Money collection is not available right now.',
          },
          error: null,
        }}
        transactions={data.transactions}
      />,
    );
    expect(unavailable).not.toContain('Pay with MTN Mobile Money');
    expect(unavailable).toContain('MTN Mobile Money collection is not available right now.');
    expect(unavailable).toContain('Request top-up');

    const available = renderToStaticMarkup(
      <BillingView
        organizationId="a"
        canUpdate={true}
        wallet={data.wallet}
        billing={{
          data: {
            profile: null,
            topUps: [],
            collectionAvailable: true,
            collectionMessage: null,
          },
          error: null,
        }}
        transactions={data.transactions}
      />,
    );
    expect(available).toContain('Pay with MTN Mobile Money');
    expect(available).toContain('Request top-up');
  });
});
