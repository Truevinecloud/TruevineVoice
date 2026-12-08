'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, type FormEvent } from 'react';

import { api } from '../lib/api';
import { ModalDialog } from './modal-dialog';
import { reasonCodeLabel } from './reason-code-labels';

type Organization = {
  id: string;
  name: string;
  slug: string;
  status: 'ACTIVE' | 'SUSPENDED';
  campaignCount: number;
};

type Campaign = {
  organizationId: string;
  organizationName: string;
  organizationSlug: string;
  id: string;
  name: string;
  status: 'DRAFT' | 'ACTIVE' | 'PAUSED' | 'COMPLETED';
  emergencyStoppedAt: string | null;
};

type Health = {
  application: { status: string; dependencies: Record<string, { status: string }> };
  voiceProvider: { status: string; activeCalls: number | null; detail?: string };
};

type Operator = { platformRole: 'PLATFORM_OWNER' | 'OPERATIONS_ADMIN' | 'AUDITOR' };

type MetricSample = {
  value: number | undefined;
  status: 'ok' | 'degraded' | 'unknown';
};

type AlertEvaluation = {
  ruleName: string;
  severity: 'ok' | 'warning' | 'critical';
  state: 'ok' | 'firing' | 'recovering';
  value: number | undefined;
  threshold: number | undefined;
  breached: boolean;
  consecutiveBreaches: number;
  suppressed: boolean;
  reason?: string;
};

type ObservabilityState = {
  timestamp: string;
  samples: Record<string, MetricSample>;
  evaluations: AlertEvaluation[];
  firing: AlertEvaluation[];
  recovering: AlertEvaluation[];
  overallSeverity: 'ok' | 'warning' | 'critical';
};

const REASON_CODES = [
  'security_incident',
  'provider_incident',
  'abuse_suspected',
  'customer_request',
  'other',
] as const;

/** Shared sensitive-action vocabulary the API validates for suspension changes. */
export const SUSPENSION_REASON_CODES = [
  'routine_administration',
  'security_incident',
  'membership_request',
  'correction',
  'customer_request',
] as const;

function statusClass(value: string) {
  const normalized = value.toLowerCase();
  if (normalized === 'active' || normalized === 'ok' || normalized === 'up') return 'status-active';
  if (normalized === 'paused' || normalized === 'degraded') return 'status-paused';
  return 'status-suspended';
}

function severityClass(value: string) {
  const normalized = value.toLowerCase();
  if (normalized === 'critical') return 'status-suspended';
  if (normalized === 'warning') return 'status-paused';
  return 'status-active';
}

export function filterOrganizations(
  organizations: Organization[],
  search: string,
  status: 'ALL' | 'ACTIVE' | 'SUSPENDED',
): Organization[] {
  const normalizedSearch = search.trim().toLowerCase();
  return organizations.filter((org) => {
    const matchesSearch =
      normalizedSearch === '' ||
      org.name.toLowerCase().includes(normalizedSearch) ||
      org.slug.toLowerCase().includes(normalizedSearch);
    const matchesStatus = status === 'ALL' || org.status === status;
    return matchesSearch && matchesStatus;
  });
}

export function filterCampaigns(
  campaigns: Campaign[],
  search: string,
  status: 'ALL' | Campaign['status'],
): Campaign[] {
  const normalizedSearch = search.trim().toLowerCase();
  return campaigns.filter((campaign) => {
    const matchesSearch =
      normalizedSearch === '' ||
      campaign.name.toLowerCase().includes(normalizedSearch) ||
      campaign.organizationName.toLowerCase().includes(normalizedSearch) ||
      campaign.organizationSlug.toLowerCase().includes(normalizedSearch);
    const matchesStatus = status === 'ALL' || campaign.status === status;
    return matchesSearch && matchesStatus;
  });
}

function formatMetricValue(value: number | undefined): string {
  if (value === undefined) return 'N/A';
  if (value >= 1000000) return `${(value / 1000000).toFixed(1)}M`;
  if (value >= 1000) return `${(value / 1000).toFixed(1)}K`;
  return value.toFixed(value < 10 ? 1 : 0);
}

function formatPercentage(value: number | undefined): string {
  if (value === undefined) return 'N/A';
  return `${value.toFixed(2)}%`;
}

function formatMs(value: number | undefined): string {
  if (value === undefined) return 'N/A';
  if (value < 1000) return `${value}ms`;
  if (value < 60000) return `${(value / 1000).toFixed(1)}s`;
  return `${(value / 60000).toFixed(1)}m`;
}

export default function OperationsDashboard() {
  const router = useRouter();
  const [operator, setOperator] = useState<Operator | null>(null);
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [health, setHealth] = useState<Health | null>(null);
  const [observability, setObservability] = useState<ObservabilityState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');
  const [lastUpdated, setLastUpdated] = useState('');
  const [busy, setBusy] = useState(false);
  const [orgSearch, setOrgSearch] = useState('');
  const [orgStatus, setOrgStatus] = useState<'ALL' | 'ACTIVE' | 'SUSPENDED'>('ALL');
  const [campaignSearch, setCampaignSearch] = useState('');
  const [campaignStatus, setCampaignStatus] = useState<'ALL' | Campaign['status']>('ALL');
  const [stopTarget, setStopTarget] = useState<Campaign | null>(null);
  const [reasonCode, setReasonCode] = useState<string>(REASON_CODES[0]);
  const [suspendTarget, setSuspendTarget] = useState<Organization | null>(null);
  const [suspendReasonCode, setSuspendReasonCode] = useState<string>(SUSPENSION_REASON_CODES[0]);
  const [suspendJustification, setSuspendJustification] = useState('');
  const [pilotPeriod, setPilotPeriod] = useState<'today' | '7d' | '30d' | 'custom'>('7d');
  const [pilotStartDate, setPilotStartDate] = useState('');
  const [pilotEndDate, setPilotEndDate] = useState('');
  const [pilotOrgSearch, setPilotOrgSearch] = useState('');
  const [selectedPilotOrgIds, setSelectedPilotOrgIds] = useState<string[]>([]);
  const [pilotReport, setPilotReport] = useState<Record<string, unknown> | null>(null);
  const [pilotError, setPilotError] = useState('');
  const [pilotLoading, setPilotLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      // First, authenticate the operator - this must succeed for any dashboard access
      const me = await api<Operator>('/platform/operations/me');
      setOperator(me);

      // Then fetch dashboard data independently - metrics failure shouldn't clear auth
      const [orgRows, campaignRows, healthReport] = await Promise.all([
        api<Organization[]>('/platform/operations/organizations'),
        api<Campaign[]>('/platform/operations/campaigns'),
        api<Health>('/platform/operations/health'),
      ]);
      setOrganizations(orgRows);
      setCampaigns(campaignRows);
      setHealth(healthReport);

      // Fetch metrics independently - failure shouldn't clear authenticated operator
      try {
        const observabilityReport = await api<ObservabilityState>('/platform/operations/metrics');
        setObservability(observabilityReport);
      } catch (metricsError) {
        const metricsStatus = (metricsError as Error & { status?: number }).status;
        setObservability(null);
        if (metricsStatus === 404) {
          setMessage('System metrics endpoint not available. Dashboard data loaded.');
        } else if (metricsStatus === 403) {
          setMessage('Insufficient permissions for system metrics.');
        } else if (metricsStatus === 401) {
          setMessage('Session expired. Please sign in again.');
        } else {
          setMessage('System metrics temporarily unavailable. Dashboard data loaded.');
        }
      }

      setLastUpdated(new Date().toLocaleString());
    } catch (caught) {
      const status = (caught as Error & { status?: number }).status;
      // Only clear operator on authentication/authorization failures
      if (status === 401 || status === 403) {
        setOperator(null);
        if (status === 403) {
          const supportAccess = await api<{ platformRole: string } | null>('/platform/support/me').catch(() => null);
          if (supportAccess) {
            router.push('/support');
            return;
          }
          const technicalAccess = await api<{ platformRole: string } | null>('/platform/technical/me').catch(() => null);
          if (technicalAccess) {
            router.push('/technical');
            return;
          }
          const auditorAccess = await api<{ platformRole: string } | null>('/platform/audit/me').catch(() => null);
          if (auditorAccess) {
            router.push('/auditor');
            return;
          }
        }
        setError(
          status === 401
            ? 'Sign in with an approved platform account.'
            : 'This account does not have Operations Admin access.',
        );
      } else {
        // Network or server errors - keep operator but show error
        setError('Operations data is temporarily unavailable.');
      }
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    // The submit button carries the in-progress label. Do not put it in
    // `message`: load() intentionally preserves metrics-failure messages, so
    // a stale "Signing in…" notice would survive a successful sign-in.
    try {
      await api('/auth/sign-in', { method: 'POST', body: JSON.stringify({ email, password }) });
      setPassword('');
      window.dispatchEvent(new Event('truevine:session-changed'));
      await load();
    } catch {
      setMessage('Sign-in failed. Check the credentials and try again.');
    } finally {
      setBusy(false);
    }
  }

  async function confirmStop() {
    if (!stopTarget) return;
    setBusy(true);
    try {
      await api(
        `/platform/operations/organizations/${encodeURIComponent(stopTarget.organizationId)}/campaigns/${encodeURIComponent(stopTarget.id)}/emergency-stop`,
        {
          method: 'POST',
          body: JSON.stringify({ reasonCode }),
        },
      );
      setMessage('Campaign stopped and the action was recorded.');
      setStopTarget(null);
      await load();
    } catch {
      setMessage('Emergency stop failed. Refresh and verify the campaign state.');
    } finally {
      setBusy(false);
    }
  }

  async function confirmSuspension() {
    if (!suspendTarget || !suspendJustification.trim()) return;
    const suspending = suspendTarget.status === 'ACTIVE';
    setBusy(true);
    try {
      await api(
        `/platform/operations/organizations/${encodeURIComponent(suspendTarget.id)}/${suspending ? 'suspend' : 'reactivate'}`,
        {
          method: 'POST',
          body: JSON.stringify({
            reasonCode: suspendReasonCode,
            justification: suspendJustification.trim(),
          }),
        },
      );
      setMessage(
        suspending
          ? `${suspendTarget.name} suspended and the action was recorded.`
          : `${suspendTarget.name} reactivated and the action was recorded.`,
      );
      setSuspendTarget(null);
      setSuspendJustification('');
      await load();
    } catch {
      setMessage('Organization status change failed. Refresh and verify the organization state.');
    } finally {
      setBusy(false);
    }
  }

  function isoDate(value: string): string {
    return `${value}T00:00:00Z`;
  }

  function addDays(value: string, days: number): string {
    const date = new Date(`${value}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
  }

  function todayUtc(): string {
    return new Date().toISOString().slice(0, 10);
  }

  function pilotRange(): { from: string; to: string } | null {
    const today = todayUtc();
    if (pilotPeriod === 'today') return { from: isoDate(today), to: isoDate(addDays(today, 1)) };
    if (pilotPeriod === '7d') return { from: isoDate(addDays(today, -6)), to: isoDate(addDays(today, 1)) };
    if (pilotPeriod === '30d') return { from: isoDate(addDays(today, -29)), to: isoDate(addDays(today, 1)) };
    if (!pilotStartDate || !pilotEndDate) return null;
    if (pilotStartDate > pilotEndDate) return null;
    return { from: isoDate(pilotStartDate), to: isoDate(addDays(pilotEndDate, 1)) };
  }

  async function loadPilotReport() {
    setPilotError('');
    const range = pilotRange();
    if (!range) {
      setPilotReport(null);
      setPilotError('Select a valid reporting period.');
      return;
    }
    setPilotLoading(true);
    try {
      const query = new URLSearchParams({
        from: range.from,
        to: range.to,
        organizationIds: selectedPilotOrgIds.join(','),
      });
      const report = await api<Record<string, unknown>>(`/platform/operations/pilot-metrics/report?${query.toString()}`);
      setPilotReport(report);
    } catch {
      setPilotReport(null);
      setPilotError('Pilot metrics report is unavailable. Verify the period and organization IDs.');
    } finally {
      setPilotLoading(false);
    }
  }

  async function exportPilotReport(format: 'markdown' | 'csv') {
    const range = pilotRange();
    if (!range || !pilotReport) return;
    if (format === 'markdown') {
      const query = new URLSearchParams({
        from: range.from,
        to: range.to,
        organizationIds: selectedPilotOrgIds.join(','),
        format: 'markdown',
      });
      const response = await fetch(`/api/platform/operations/pilot-metrics/report?${query.toString()}`, { cache: 'no-store' });
      if (!response.ok) throw new Error('export failed');
      const text = await response.text();
      const blob = new Blob([text], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'w7-02-pilot-metrics-report.md';
      link.click();
      URL.revokeObjectURL(url);
      return;
    }
    const metrics = (pilotReport as { metrics?: Record<string, unknown> }).metrics ?? {};
    const rows = [
      ['metric', 'value'],
      ['activation', JSON.stringify(metrics.activation ?? {})],
      ['timeToValue', JSON.stringify(metrics.timeToValue ?? {})],
      ['topUpConversion', JSON.stringify(metrics.topUpConversion ?? {})],
      ['repeatUse', JSON.stringify(metrics.repeatUse ?? {})],
      ['spend', JSON.stringify(metrics.spend ?? {})],
      ['costPerReachedContact', JSON.stringify(metrics.costPerReachedContact ?? {})],
      ['supportBurden', JSON.stringify(metrics.supportBurden ?? {})],
    ];
    const csv = rows.map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(',')).join('\\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'w7-02-pilot-metrics-report.csv';
    link.click();
    URL.revokeObjectURL(url);
  }

  const filteredOrganizations = filterOrganizations(organizations, orgSearch, orgStatus);
  const filteredCampaigns = filterCampaigns(campaigns, campaignSearch, campaignStatus);

  const canStop =
    operator?.platformRole === 'OPERATIONS_ADMIN' || operator?.platformRole === 'PLATFORM_OWNER';

  // Suspension is the separate `platform:tenant:suspend` permission, held by
  // the same two roles today; kept as its own check so a future registry
  // change to either permission does not silently move the other control.
  const canSuspendTenant =
    operator?.platformRole === 'OPERATIONS_ADMIN' || operator?.platformRole === 'PLATFORM_OWNER';

  return (
    <main className="operations-shell platform-admin-shell">
      <header className="topbar">
        <div>
          <span className="eyebrow">TRUEVINE VOICE · PLATFORM OPERATIONS</span>
          <h1>Operations</h1>
          <p className="subtitle">Monitor service health, organizations, campaigns, and authorized emergency operations.</p>
        </div>
        {operator && (
          <button type="button" className="quiet-button" disabled={loading} onClick={() => void load()}>
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        )}
      </header>

      {message && <p className="notice" role="status">{message}</p>}
      {error && <p className="notice form-error" role="alert">{error}</p>}

      {!operator ? (
        <form className="card sign-in" onSubmit={(event) => void signIn(event)}>
          <h2>Platform sign in</h2>
          <label>
            Email
            <input type="email" autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} required />
          </label>
          <label>
            Password
            <input type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required />
          </label>
          <button disabled={busy || loading} type="submit">
            {busy ? 'Signing in…' : 'Sign in'}
          </button>
        </form>
      ) : (
        <>
          <section className="health-grid" aria-label="Service health">
            <HealthCard label="API" value={health?.application.status ?? 'unknown'} />
            <HealthCard label="PostgreSQL" value={health?.application.dependencies.postgres?.status ?? 'unknown'} />
            <HealthCard label="Redis" value={health?.application.dependencies.redis?.status ?? 'unknown'} />
            <HealthCard label="Voice provider" value={health?.voiceProvider.status ?? 'unknown'} detail={health?.voiceProvider.detail ?? 'Voice provider status unavailable.'} />
          </section>

          {/* Observability Metrics */}
          <section className="card">
            <div className="section-heading">
              <h2>System Metrics</h2>
              <span>Updated {observability ? new Date(observability.timestamp).toLocaleString() : 'not yet loaded'}</span>
            </div>
            <div className="health-grid">
              <MetricCard label="CPU" value={observability?.samples['host.cpuPercent']?.value} formatter={formatPercentage} />
              <MetricCard label="Memory" value={observability?.samples['host.memoryUsedPercent']?.value} formatter={formatPercentage} />
              <MetricCard label="Disk Free" value={observability?.samples['host.diskFreePercent']?.value} formatter={formatPercentage} />
              <MetricCard label="Queue Waiting" value={observability?.samples['queue.waiting']?.value} formatter={formatMetricValue} unavailableHint={queueUnavailableHint(observability?.samples['queue.waiting'])} />
              <MetricCard label="Queue Failed" value={observability?.samples['queue.failed']?.value} formatter={formatMetricValue} unavailableHint={queueUnavailableHint(observability?.samples['queue.failed'])} />
              <MetricCard label="Oldest Waiting" value={observability?.samples['queue.oldestWaitingAgeMs']?.value} formatter={formatMs} unavailableHint={queueUnavailableHint(observability?.samples['queue.oldestWaitingAgeMs'])} />
            </div>
            {observability && observability.overallSeverity !== 'ok' && (
              <p className="notice form-error" role="alert">
                Overall severity: <strong className={severityClass(observability.overallSeverity)}>{observability.overallSeverity.toUpperCase()}</strong>
              </p>
            )}
          </section>

          {/* Active Alerts */}
          {observability && (observability.firing.length > 0 || observability.recovering.length > 0) && (
            <section className="card">
              <div className="section-heading">
                <h2>Active Alerts</h2>
                <span>{observability.firing.length} firing, {observability.recovering.length} recovering</span>
              </div>
              <div className="table-wrap">
                <table className="platform-admin-table">
                  <thead>
                    <tr>
                      <th>Rule</th>
                      <th>Severity</th>
                      <th>State</th>
                      <th>Value</th>
                      <th>Threshold</th>
                      <th>Breaches</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...observability.firing, ...observability.recovering].map((alert) => (
                      <tr key={alert.ruleName}>
                        <td>{alert.ruleName}</td>
                        <td><span className={`status ${severityClass(alert.severity)}`}>{alert.severity.toUpperCase()}</span></td>
                        <td><span className={`status ${alert.state === 'firing' ? 'status-suspended' : 'status-paused'}`}>{alert.state}</span></td>
                        <td>{formatMetricValue(alert.value)}</td>
                        <td>{alert.threshold !== undefined ? formatMetricValue(alert.threshold) : '—'}</td>
                        <td>{alert.consecutiveBreaches}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          <section className="card pilot-report-card">
            <div className="section-heading">
              <h2>Pilot metrics report</h2>
              <span>W7-02 provisional definitions</span>
            </div>
            <div className="search-bar pilot-report-controls">
              <label>
                Reporting period
                <select value={pilotPeriod} onChange={(event) => setPilotPeriod(event.target.value as 'today' | '7d' | '30d' | 'custom')}>
                  <option value="today">Today</option>
                  <option value="7d">Last 7 days</option>
                  <option value="30d">Last 30 days</option>
                  <option value="custom">Custom range</option>
                </select>
              </label>
              {pilotPeriod === 'custom' && (
                <>
                  <label>
                    Start date
                    <input type="date" value={pilotStartDate} onChange={(event) => setPilotStartDate(event.target.value)} />
                  </label>
                  <label>
                    End date
                    <input type="date" value={pilotEndDate} onChange={(event) => setPilotEndDate(event.target.value)} />
                  </label>
                </>
              )}
              <label>
                Search organizations
                <input value={pilotOrgSearch} onChange={(event) => setPilotOrgSearch(event.target.value)} placeholder="Name or slug" />
              </label>
            </div>
            <div className="pilot-org-picker" role="group" aria-label="Pilot organizations">
              {organizations
                .filter((org) => org.name.toLowerCase().includes(pilotOrgSearch.trim().toLowerCase()) || org.slug.toLowerCase().includes(pilotOrgSearch.trim().toLowerCase()))
                .map((org) => {
                  const selected = selectedPilotOrgIds.includes(org.id);
                  return (
                    <label key={org.id} className={`pilot-org-option ${selected ? 'pilot-org-selected' : ''}`}>
                      <input
                        type="checkbox"
                        checked={selected}
                        onChange={() => setSelectedPilotOrgIds((ids) => (selected ? ids.filter((id) => id !== org.id) : [...ids, org.id]))}
                      />
                      <span>{org.name}</span>
                      <small>{org.slug} · {selected ? 'Included as genuine pilot' : 'Excluded: not selected / test or non-pilot'}</small>
                    </label>
                  );
                })}
              {organizations.length === 0 && <p>No organizations are available.</p>}
            </div>
            <div className="button-row">
              <button type="button" className="quiet-button" disabled={pilotLoading} onClick={() => void loadPilotReport()}>
                {pilotLoading ? 'Generating...' : 'Generate report'}
              </button>
              <button type="button" className="quiet-button" disabled={!pilotReport} onClick={() => void exportPilotReport('markdown')}>
                Export Markdown
              </button>
              <button type="button" className="quiet-button" disabled={!pilotReport} onClick={() => void exportPilotReport('csv')}>
                Export CSV
              </button>
            </div>
            {pilotError && <p className="notice form-error" role="alert">{pilotError}</p>}
            {!pilotReport && !pilotLoading && !pilotError && (
              <p className="notice">No report generated yet. Select a period and approved pilot organizations, then generate the report.</p>
            )}
            {pilotReport && (
              <>
                <div className="health-grid">
                  <div className="health-card"><span>Activation</span><strong>{String((pilotReport as { metrics?: { activation?: { activatedOrganizations?: number } } }).metrics?.activation?.activatedOrganizations ?? 0)} / {String((pilotReport as { metrics?: { activation?: { eligibleOrganizations?: number } } }).metrics?.activation?.eligibleOrganizations ?? 0)}</strong></div>
                  <div className="health-card"><span>Time-to-value median</span><strong>{String((pilotReport as { metrics?: { timeToValue?: { medianMs?: number | null } } }).metrics?.timeToValue?.medianMs ?? 'not measured')}</strong></div>
                  <div className="health-card"><span>Top-up conversion</span><strong>{String((pilotReport as { metrics?: { topUpConversion?: { completedOrganizations?: number } } }).metrics?.topUpConversion?.completedOrganizations ?? 0)} / {String((pilotReport as { metrics?: { topUpConversion?: { eligibleOrganizations?: number } } }).metrics?.topUpConversion?.eligibleOrganizations ?? 0)}</strong></div>
                  <div className="health-card"><span>Repeat-use organizations</span><strong>{String((pilotReport as { metrics?: { repeatUse?: { repeatCampaignOrganizations?: number } } }).metrics?.repeatUse?.repeatCampaignOrganizations ?? 0)}</strong></div>
                  <div className="health-card"><span>Spend</span><strong>{String((pilotReport as { metrics?: { spend?: { total?: { amountMinor?: string; currency?: string } } } }).metrics?.spend?.total?.amountMinor ?? 0)} {(pilotReport as { metrics?: { spend?: { total?: { currency?: string } } } }).metrics?.spend?.total?.currency ?? 'UGX'}</strong></div>
                  <div className="health-card"><span>Reached contacts</span><strong>{String((pilotReport as { metrics?: { costPerReachedContact?: { reachedContacts?: number } } }).metrics?.costPerReachedContact?.reachedContacts ?? 0)}</strong></div>
                  <div className="health-card"><span>Customer minor units / contact</span><strong>{String((pilotReport as { metrics?: { costPerReachedContact?: { customerMinorUnitsPerContact?: string | null } } }).metrics?.costPerReachedContact?.customerMinorUnitsPerContact ?? 'unavailable')}</strong></div>
                  <div className="health-card"><span>Support requests</span><strong>{String((pilotReport as { metrics?: { supportBurden?: { requests?: number } } }).metrics?.supportBurden?.requests ?? 0)}</strong></div>
                </div>
                <p className="notice" role="status">
                  Currency: UGX minor units. Data completeness: {String((pilotReport as { completeness?: { status?: string } }).completeness?.status ?? 'unknown')}. Acceptance: {String((pilotReport as { acceptance?: { status?: string } }).acceptance?.status ?? 'unknown')}.
                </p>
                <details>
                  <summary>Provisional metric definitions</summary>
                  <ul>
                    {Array.isArray((pilotReport as { definitions?: unknown[] }).definitions) && (pilotReport as { definitions: Array<{ id: string; provisionalDefinition: string }> }).definitions.map((definition) => (
                      <li key={definition.id}><strong>{definition.id}:</strong> {definition.provisionalDefinition}</li>
                    ))}
                  </ul>
                </details>
              </>
            )}
          </section>

          <section className="card">
            <div className="section-heading">
              <h2>Operational summary</h2>
              <span>Updated {lastUpdated || 'not yet loaded'}</span>
            </div>
            <div className="health-grid">
              <div className="health-card">
                <span>Organizations</span>
                <strong>{organizations.length}</strong>
              </div>
              <div className="health-card">
                <span>Campaigns</span>
                <strong>{campaigns.length}</strong>
              </div>
              <div className="health-card">
                <span>Active campaigns</span>
                <strong>{campaigns.filter((campaign) => campaign.status === 'ACTIVE').length}</strong>
              </div>
              <div className="health-card">
                <span>Emergency stopped</span>
                <strong>{campaigns.filter((campaign) => campaign.emergencyStoppedAt).length}</strong>
              </div>
            </div>
            {health && (health.application.status.toLowerCase() !== 'ok' || !['up', 'sandbox_ready', 'production_ready'].includes(health.voiceProvider.status.toLowerCase())) && (
              <p className="notice form-error" role="alert">
                One or more operational dependencies are degraded. Review provider and service status before taking action.
              </p>
            )}
          </section>

          <section className="card">
            <div className="section-heading">
              <h2>Organizations</h2>
              <span>{filteredOrganizations.length} shown</span>
            </div>
            <div className="search-bar">
              <label>
                Search
                <input value={orgSearch} onChange={(event) => setOrgSearch(event.target.value)} placeholder="Name or slug" />
              </label>
              <label>
                Status
                <select value={orgStatus} onChange={(event) => setOrgStatus(event.target.value as 'ALL' | 'ACTIVE' | 'SUSPENDED')}>
                  <option value="ALL">All</option>
                  <option value="ACTIVE">Active</option>
                  <option value="SUSPENDED">Suspended</option>
                </select>
              </label>
            </div>
            {loading ? (
              <p>Loading organizations…</p>
            ) : filteredOrganizations.length === 0 ? (
              <p>No organizations match the current filters.</p>
            ) : (
              <div className="table-wrap">
                <table className="platform-admin-table">
                  <thead>
                    <tr>
                      <th>Organization</th>
                      <th>Status</th>
                      <th>Campaigns</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredOrganizations.map((org) => (
                      <tr key={org.id}>
                        <td className="email-cell">
                          {org.name}
                          <small>{org.slug}</small>
                        </td>
                        <td>
                          <span className={`status ${statusClass(org.status)}`}>{org.status}</span>
                        </td>
                        <td>{org.campaignCount}</td>
                        <td>
                          {canSuspendTenant && (
                            <button
                              type="button"
                              className="danger-button platform-admin-action"
                              disabled={busy}
                              onClick={() => {
                                setSuspendTarget(org);
                                setSuspendReasonCode(SUSPENSION_REASON_CODES[0]);
                                setSuspendJustification('');
                              }}
                            >
                              {org.status === 'SUSPENDED' ? 'Reactivate' : 'Suspend'}
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="card">
            <div className="section-heading">
              <h2>Campaign operations</h2>
              <span>Latest {filteredCampaigns.length}</span>
            </div>
            <div className="search-bar">
              <label>
                Search
                <input value={campaignSearch} onChange={(event) => setCampaignSearch(event.target.value)} placeholder="Campaign, organization, or slug" />
              </label>
              <label>
                Status
                <select value={campaignStatus} onChange={(event) => setCampaignStatus(event.target.value as 'ALL' | Campaign['status'])}>
                  <option value="ALL">All</option>
                  <option value="DRAFT">Draft</option>
                  <option value="ACTIVE">Active</option>
                  <option value="PAUSED">Paused</option>
                  <option value="COMPLETED">Completed</option>
                </select>
              </label>
            </div>
            {loading ? (
              <p>Loading campaigns…</p>
            ) : filteredCampaigns.length === 0 ? (
              <p>No campaigns match the current filters.</p>
            ) : (
              <div className="table-wrap">
                <table className="platform-admin-table">
                  <thead>
                    <tr>
                      <th>Campaign</th>
                      <th>Organization</th>
                      <th>Status</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredCampaigns.map((campaign) => (
                      <tr key={`${campaign.organizationId}:${campaign.id}`}>
                        <td className="email-cell">{campaign.name}</td>
                        <td>
                          {campaign.organizationName}
                          <small>{campaign.organizationSlug}</small>
                        </td>
                        <td>
                          <span className={`status ${statusClass(campaign.status)}`}>{campaign.status}</span>
                          {campaign.emergencyStoppedAt && <small>Stopped {new Date(campaign.emergencyStoppedAt).toLocaleString()}</small>}
                        </td>
                        <td>
                          {campaign.status === 'ACTIVE' && !campaign.emergencyStoppedAt && canStop && (
                            <button
                              type="button"
                              className="danger-button platform-admin-action"
                              disabled={busy}
                              onClick={() => {
                                setStopTarget(campaign);
                                setReasonCode(REASON_CODES[0]);
                              }}
                            >
                              Emergency stop
                            </button>
                          )}
                          {campaign.emergencyStoppedAt && <span className="status status-suspended">Stopped</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <p className="footnote">
            Customers can activate and schedule campaigns; activation queues execution for the worker.
            Whether calls are actually placed depends on the worker execution mode (a separate
            production authorization) and on voice-provider readiness shown in Service health above —
            this console does not place calls. Emergency stop prevents reactivation through customer
            campaign APIs and stops future dispatch; it does not cancel provider calls already placed.
            Organization suspension blocks all member access (including campaign APIs) until an operator
            reactivates it. Both actions require a reason and are recorded in the audit trail.
          </p>
        </>
      )}

      {stopTarget && (
        <ModalDialog
          title={`Emergency stop ${stopTarget.name} for ${stopTarget.organizationName}?`}
          onCancel={() => setStopTarget(null)}
          busy={busy}
        >
          <p className="footnote">
            The campaign record is stopped and cannot be reactivated through customer campaign APIs.
            This does not cancel provider calls that have already been placed.
          </p>
          <label>
            Reason code
            <select value={reasonCode} onChange={(event) => setReasonCode(event.target.value)} disabled={busy}>
              {REASON_CODES.map((code) => (
                <option key={code} value={code}>
                  {reasonCodeLabel(code)}
                </option>
              ))}
            </select>
          </label>
          <div className="button-row">
            <button type="button" className="danger-button platform-admin-action" disabled={busy} onClick={() => void confirmStop()}>
              {busy ? 'Stopping…' : 'Confirm emergency stop'}
            </button>
            <button type="button" className="quiet-button platform-admin-action" disabled={busy} onClick={() => setStopTarget(null)}>
              Cancel
            </button>
          </div>
        </ModalDialog>
      )}

      {suspendTarget && (
        <ModalDialog
          title={`${suspendTarget.status === 'SUSPENDED' ? 'Reactivate' : 'Suspend'} ${suspendTarget.name} (${suspendTarget.slug})?`}
          onCancel={() => setSuspendTarget(null)}
          busy={busy}
        >
          <dl>
            <dt>Organization</dt>
            <dd>{suspendTarget.name} ({suspendTarget.slug})</dd>
            <dt>Current status</dt>
            <dd>{suspendTarget.status === 'SUSPENDED' ? 'Suspended' : 'Active'}</dd>
            <dt>Resulting status</dt>
            <dd>{suspendTarget.status === 'SUSPENDED' ? 'Active' : 'Suspended'}</dd>
          </dl>
          <p className="footnote">
            {suspendTarget.status === 'SUSPENDED'
              ? 'The organization becomes active again and its members regain access.'
              : 'The organization is suspended immediately: members lose access until it is reactivated.'}{' '}
            The reason and justification become part of the permanent audit record.
          </p>
          <label>
            Reason code
            <select value={suspendReasonCode} onChange={(event) => setSuspendReasonCode(event.target.value)} disabled={busy}>
              {SUSPENSION_REASON_CODES.map((code) => (
                <option key={code} value={code}>
                  {reasonCodeLabel(code)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Justification (required)
            <textarea
              value={suspendJustification}
              onChange={(event) => setSuspendJustification(event.target.value)}
              placeholder="Why is this organization being suspended or reactivated?"
              maxLength={300}
              rows={4}
              disabled={busy}
            />
          </label>
          <div className="button-row">
            <button
              type="button"
              className="danger-button platform-admin-action"
              disabled={busy || !suspendJustification.trim()}
              onClick={() => void confirmSuspension()}
            >
              {busy
                ? 'Saving…'
                : suspendTarget.status === 'SUSPENDED'
                  ? 'Confirm reactivation'
                  : 'Confirm suspension'}
            </button>
            <button type="button" className="quiet-button platform-admin-action" disabled={busy} onClick={() => setSuspendTarget(null)}>
              Cancel
            </button>
          </div>
        </ModalDialog>
      )}
    </main>
  );
}

function HealthCard({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    <div className="health-card">
      <span>{label}</span>
      <strong>{value}</strong>
      {detail && <small>{detail}</small>}
    </div>
  );
}

/**
 * Distinguishes "metric could not be read" (sample present but value
 * undefined with a degraded/unknown status) from a healthy zero and from
 * "no sample collected yet" (undefined sample). Never fabricates a value.
 */
export function queueUnavailableHint(sample: MetricSample | undefined): string | undefined {
  if (sample === undefined || sample.value !== undefined) return undefined;
  return sample.status === 'ok' ? undefined : 'Unavailable — queue could not be read';
}

function MetricCard({ label, value, formatter, unavailableHint }: { label: string; value: number | undefined; formatter: (v: number | undefined) => string; unavailableHint?: string }) {
  return (
    <div className="health-card">
      <span>{label}</span>
      <strong>{unavailableHint ?? formatter(value)}</strong>
      {unavailableHint && <small>Check Redis/worker connectivity; this is not a zero backlog.</small>}
    </div>
  );
}
