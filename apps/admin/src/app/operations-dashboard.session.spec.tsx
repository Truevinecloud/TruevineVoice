// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { api, ApiError } from '../lib/api';
import OperationsDashboard from './operations-dashboard';

const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../lib/api', async (original) => ({
  ...(await original<typeof import('../lib/api')>()),
  api: vi.fn(),
}));
const mockApi = vi.mocked(api);

const operator = { platformRole: 'PLATFORM_OWNER' as const };
const organizations = [
  { id: 'org-1', name: 'Acme', slug: 'acme', status: 'ACTIVE' as const, campaignCount: 1 },
];
const campaigns = [];
const health = {
  application: { status: 'ok', dependencies: { postgres: { status: 'up' }, redis: { status: 'up' } } },
  voiceProvider: { status: 'not_configured', activeCalls: null, detail: 'No voice provider configuration is stored.' },
};
const metrics = {
  timestamp: '2026-11-30T12:00:00.000Z',
  samples: {
    'host.cpuPercent': { value: 12.5, status: 'ok' },
    'host.memoryUsedPercent': { value: 40, status: 'ok' },
  },
  evaluations: [],
  firing: [],
  recovering: [],
  overallSeverity: 'ok',
};

type SessionOptions = {
  metricsResult?: typeof metrics | Error;
  organizationsResult?: typeof organizations | Error;
};

function authenticatedSession(options: SessionOptions = {}) {
  mockApi.mockImplementation(async (path) => {
    if (path === '/auth/sign-in') return undefined;
    if (path === '/platform/operations/me') return operator;
    if (path === '/platform/operations/organizations') {
      if (options.organizationsResult instanceof Error) throw options.organizationsResult;
      return options.organizationsResult ?? organizations;
    }
    if (path === '/platform/operations/campaigns') return campaigns;
    if (path === '/platform/operations/health') return health;
    if (path === '/platform/operations/metrics') {
      if (options.metricsResult instanceof Error) throw options.metricsResult;
      return options.metricsResult ?? metrics;
    }
    throw new Error(`Unexpected API path: ${path}`);
  });
}

async function renderSignedOut() {
  mockApi.mockImplementation(async (path) => {
    if (path === '/platform/operations/me') throw new ApiError(401, 'unauthenticated');
    throw new Error(`Unexpected API path: ${path}`);
  });
  render(<OperationsDashboard />);
  await screen.findByRole('heading', { name: 'Platform Administration' });
}

async function submitSignIn() {
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'owner@example.test' } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'not-a-real-password' } });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
  });
}

afterEach(() => {
  vi.resetAllMocks();
});

describe('operations dashboard session state', () => {
  it('clears the sign-in notice, hides the form and displays metrics after a valid owner sign-in', async () => {
    await renderSignedOut();
    authenticatedSession();

    await submitSignIn();

    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: 'Platform Administration' })).toBeNull();
    });
    expect(screen.queryByText('Signing in…')).toBeNull();
    expect(screen.getByRole('heading', { name: 'System Metrics' })).toBeInTheDocument();
    expect(screen.getByText('12.50%')).toBeInTheDocument();
    expect(screen.queryByText('Loading organizations…')).toBeNull();
    expect(screen.getByRole('button', { name: 'Refresh' })).not.toBeDisabled();
    expect(mockApi).toHaveBeenCalledWith('/auth/sign-in', {
      method: 'POST',
      body: JSON.stringify({ email: 'owner@example.test', password: 'not-a-real-password' }),
    });
    expect(mockApi).toHaveBeenCalledWith('/platform/operations/metrics');
  });

  it('keeps the sign-in form and reports invalid credentials', async () => {
    await renderSignedOut();
    mockApi.mockImplementation(async (path) => {
      if (path === '/auth/sign-in') throw new ApiError(401, 'invalid_credentials');
      if (path === '/platform/operations/me') throw new ApiError(401, 'unauthenticated');
      throw new Error(`Unexpected API path: ${path}`);
    });

    await submitSignIn();

    expect(await screen.findByText('Sign-in failed. Check the credentials and try again.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Platform Administration' })).toBeInTheDocument();
    expect(screen.queryByText('Signing in…')).toBeNull();
  });

  it('reports an expired session without showing authenticated dashboard data', async () => {
    mockApi.mockImplementation(async () => {
      throw new ApiError(401, 'unauthenticated');
    });
    render(<OperationsDashboard />);

    expect(await screen.findByText('Sign in with an approved platform account.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Platform Administration' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'System Metrics' })).toBeNull();
  });

  it('reports an authorization failure without showing authenticated dashboard data', async () => {
    mockApi.mockImplementation(async () => {
      throw new ApiError(403, 'forbidden');
    });
    render(<OperationsDashboard />);

    expect(await screen.findByText('This account does not have Operations Admin access.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Platform Administration' })).toBeInTheDocument();
    expect(router.push).not.toHaveBeenCalled();
  });

  it('keeps a valid session visible when a data endpoint fails', async () => {
    authenticatedSession({ organizationsResult: new ApiError(503, 'api_unavailable') });
    render(<OperationsDashboard />);

    expect(await screen.findByText('Operations data is temporarily unavailable.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'System Metrics' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Platform Administration' })).toBeNull();
  });

  it('keeps a valid session visible when the metrics endpoint fails', async () => {
    authenticatedSession({ metricsResult: new ApiError(404, 'not_found') });
    render(<OperationsDashboard />);

    expect(
      await screen.findByText('System metrics endpoint not available. Dashboard data loaded.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'System Metrics' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Platform Administration' })).toBeNull();
  });
});
