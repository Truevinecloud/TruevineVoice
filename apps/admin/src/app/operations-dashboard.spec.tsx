import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

import OperationsDashboard, {
  filterCampaigns,
  filterOrganizations,
  queueUnavailableHint,
} from './operations-dashboard';

const organizations = [
  { id: 'org-1', name: 'Acme', slug: 'acme', status: 'ACTIVE' as const, campaignCount: 2 },
  { id: 'org-2', name: 'Bravo', slug: 'bravo', status: 'SUSPENDED' as const, campaignCount: 0 },
];

const campaigns = [
  {
    organizationId: 'org-1',
    organizationName: 'Acme',
    organizationSlug: 'acme',
    id: 'cmp-1',
    name: 'Launch',
    status: 'ACTIVE' as const,
    emergencyStoppedAt: null,
  },
  {
    organizationId: 'org-2',
    organizationName: 'Bravo',
    organizationSlug: 'bravo',
    id: 'cmp-2',
    name: 'Paused',
    status: 'PAUSED' as const,
    emergencyStoppedAt: '2026-01-01T00:00:00.000Z',
  },
];

describe('OperationsDashboard', () => {
  it('renders the dedicated platform sign-in without the operations workspace before authentication', () => {
    const markup = renderToStaticMarkup(<OperationsDashboard />);
    expect(markup).toContain('Platform Administration');
    expect(markup).toContain('Truevine Voice');
    expect(markup).not.toContain('PLATFORM OPERATIONS');
  });

  it('renders an unauthenticated sign-in state', () => {
    const markup = renderToStaticMarkup(<OperationsDashboard />);
    expect(markup).toContain('Platform Administration');
    // Initial discovery issues the CSRF cookie before a sign-in can be submitted.
    expect(markup).toMatch(/<button\b(?=[^>]*type="submit")(?=[^>]*\bdisabled)[^>]*>/);
  });
});

describe('operation filters', () => {
  it('filters organizations by search and status', () => {
    expect(filterOrganizations(organizations, 'ac', 'ALL')).toHaveLength(1);
    expect(filterOrganizations(organizations, '', 'SUSPENDED')).toHaveLength(1);
    expect(filterOrganizations(organizations, 'zzz', 'ALL')).toHaveLength(0);
  });

  it('filters campaigns by organization, name, and status', () => {
    expect(filterCampaigns(campaigns, 'bravo', 'ALL')).toHaveLength(1);
    expect(filterCampaigns(campaigns, '', 'ACTIVE')).toHaveLength(1);
    expect(filterCampaigns(campaigns, 'missing', 'ALL')).toHaveLength(0);
  });

  // W6-05 D6: unavailable queue metrics must be distinguishable from a
  // healthy zero backlog and from "no sample yet".
  it('distinguishes unavailable queue samples from healthy zeroes', () => {
    expect(queueUnavailableHint({ value: 0, status: 'ok' })).toBeUndefined();
    expect(queueUnavailableHint({ value: 3, status: 'ok' })).toBeUndefined();
    expect(queueUnavailableHint(undefined)).toBeUndefined();
    expect(queueUnavailableHint({ value: undefined, status: 'degraded' })).toContain('Unavailable');
    expect(queueUnavailableHint({ value: undefined, status: 'unknown' })).toContain('Unavailable');
  });
});
