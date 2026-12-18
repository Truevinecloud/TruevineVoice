import type { CallSql } from '@truevine/telephony';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { UsageSettlement, type UsageQuoteInput } from './usage-settlement.js';

const org = '00000000-0000-4000-8000-000000000001';
const attempt = '00000000-0000-4000-8000-000000000002';
const quoteId = '00000000-0000-4000-8000-000000000003';
const key = 'a'.repeat(64);
const occurredAt = new Date('2026-11-23T10:00:00Z');

interface FixtureOptions {
  readonly quote?: unknown[] | null;
  readonly pricing?: unknown[] | null;
  readonly reservationCeiling?: string;
  readonly reconciliation?: unknown[] | null;
  readonly existing?: unknown[];
  readonly balance?: string;
  readonly reversal?: unknown[];
  readonly reversalEvent?: unknown[];
}

function fixture(options: FixtureOptions = {}) {
  const query = vi.fn(async (sql: TemplateStringsArray, ..._values: unknown[]) => {
    const statement = sql.join('?');
    if (statement.includes('pg_advisory_xact_lock')) return [1];
    if (statement.includes('FOR UPDATE')) return options.reconciliation ?? [];
    if (statement.includes('FROM voice_usage_reversals')) return options.reversal ?? [];
    if (
      statement.includes('FROM call_attempts') &&
      statement.includes('tariff_rate_per_second_minor')
    )
      return options.pricing ?? [];
    if (statement.includes('FROM call_attempts') && statement.includes('reservation_ceiling'))
      return [{ blocked: false, reservation_ceiling: options.reservationCeiling ?? '1000' }];
    if (statement.includes('FROM voice_usage_events'))
      return options.reversalEvent ?? options.existing ?? [];
    if (statement.includes('FROM voice_usage_quotes')) return options.quote ?? [];
    if (statement.includes('FROM wallet_entries')) return [{ balance: options.balance ?? '1000' }];
    return [];
  });
  const execute = vi.fn(async (_sql: TemplateStringsArray, ..._values: unknown[]) => 1);
  const tx = { $queryRaw: query, $executeRaw: execute } as unknown as CallSql;
  return { tx, query, execute, settlement: new UsageSettlement() };
}

function quote(overrides: Partial<UsageQuoteInput> = {}): UsageQuoteInput {
  return {
    organizationId: org,
    attemptId: attempt,
    source: 'synthetic',
    sessionId: 'session-1',
    billedSeconds: 50,
    ratePerSecondMinor: '5',
    customerChargeMinor: '250',
    providerCostMinor: '900',
    providerCostCurrency: 'UGX',
    pricingVersion: 'test-v1',
    ...overrides,
  };
}

function settleInput(overrides: Record<string, unknown> = {}) {
  return {
    organizationId: org,
    attemptId: attempt,
    source: 'synthetic',
    sessionId: 'session-1',
    eventKey: key,
    state: 'COMPLETED',
    occurredAt,
    // Matches the fixture quote's billed seconds (50).
    providerDurationSeconds: 50,
    ...overrides,
  };
}

/**
 * In-memory ledger and receipt store that preserves the same organization
 * scoping the PostgreSQL queries enforce. It lets replay and isolation
 * behaviour be asserted without PostgreSQL.
 */
function statefulFixture(options: { readonly serializeAdvisoryLocks?: boolean } = {}) {
  const events: Array<{
    organization_id: string;
    receipt_event_key: string;
    quote_id: string;
    attempt_id: string;
    source: string;
    session_id: string;
  }> = [];
  // The owning organization starts with a funded wallet. This keeps the stateful
  // fake faithful to the production precondition that a charge can settle.
  const wallet: Array<{ organization_id: string; amount_minor: string }> = [
    { organization_id: org, amount_minor: '1000' },
  ];
  const quoteRow = {
    id: quoteId,
    attempt_id: attempt,
    billed_seconds: 50,
    rate_per_second_minor: '5',
    fixed_charge_minor: '0',
    customer_charge_minor: '250',
    provider_cost_minor: null,
    provider_cost_currency: null,
    pricing_version: 'test-v1',
  };
  let advisoryLockHeld = false;
  const advisoryLockWaiters: Array<() => void> = [];
  const acquireAdvisoryLock = async (): Promise<void> => {
    if (!options.serializeAdvisoryLocks) return;
    if (!advisoryLockHeld) {
      advisoryLockHeld = true;
      return;
    }
    await new Promise<void>((resolve) => advisoryLockWaiters.push(resolve));
  };
  const releaseAdvisoryLock = (): void => {
    if (!options.serializeAdvisoryLocks) return;
    const next = advisoryLockWaiters.shift();
    if (next) {
      next();
    } else {
      advisoryLockHeld = false;
    }
  };

  const query = vi.fn(async (sql: TemplateStringsArray, ...values: unknown[]) => {
    const statement = sql.join('?');
    if (statement.includes('pg_advisory_xact_lock')) {
      // The first advisory lock is the receipt lock. The production transaction
      // also takes the organization/currency lock, but only the receipt lock
      // needs to serialize this in-memory transaction model.
      if (values.length === 1) await acquireAdvisoryLock();
      return [1];
    }
    if (statement.includes('FROM voice_usage_events')) {
      const organizationId = String(values[0] ?? '').toLowerCase();
      const eventKey = String(values[1] ?? '');
      return events.filter(
        (event) => event.organization_id === organizationId && event.receipt_event_key === eventKey,
      );
    }
    if (statement.includes('FROM voice_usage_quotes')) {
      const organizationId = String(values[0] ?? '').toLowerCase();
      return organizationId === org ? [quoteRow] : [];
    }
    if (statement.includes('FROM wallet_entries')) {
      const organizationId = String(values[0] ?? '').toLowerCase();
      const balance = wallet
        .filter((entry) => entry.organization_id === organizationId)
        .reduce((sum, entry) => sum + BigInt(entry.amount_minor), 0n);
      return [{ balance: balance.toString() }];
    }
    if (statement.includes('FROM call_attempts') && statement.includes('reservation_ceiling'))
      return [{ blocked: false, reservation_ceiling: '1000' }];
    return [];
  });

  const execute = vi.fn(async (sql: TemplateStringsArray, ...values: unknown[]) => {
    const statement = sql.join('?');
    if (statement.includes('INSERT INTO wallet_entries')) {
      wallet.push({
        organization_id: String(values[0] ?? '').toLowerCase(),
        // The SQL template renders the minus sign around this placeholder.
        amount_minor: `-${String(values[2] ?? '')}`,
      });
    }
    if (statement.includes('INSERT INTO voice_usage_events')) {
      events.push({
        organization_id: String(values[0] ?? '').toLowerCase(),
        receipt_event_key: String(values[5] ?? ''),
        quote_id: String(values[6] ?? ''),
        attempt_id: String(values[2] ?? ''),
        source: String(values[3] ?? ''),
        session_id: String(values[4] ?? ''),
      });
      releaseAdvisoryLock();
    }
    return 1;
  });

  return {
    events,
    wallet,
    execute,
    query,
    settlement: new UsageSettlement(),
    tx: { $queryRaw: query, $executeRaw: execute } as unknown as CallSql,
  };
}

describe('W5-01 usage settlement', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.unstubAllEnvs());

  it('stores an exact rating decision only when the formula and binding hold', async () => {
    const { tx, execute, settlement } = fixture();
    const id = await settlement.quote(tx, quote());
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(execute).toHaveBeenCalledOnce();
    const call = execute.mock.calls[0]!;
    expect(call[0].join('?')).toContain('INSERT INTO voice_usage_quotes');
    expect(call[0].join('?')).toContain('FROM voice_callback_bindings');
    expect(call[6]).toBe(50);
    expect(call[7]).toBe('5');
    expect(call[8]).toBe('0');
    expect(call[9]).toBe('250');
    expect(call[10]).toBe('900');
  });

  it('persists a fixed per-attempt charge in the exact quote formula', async () => {
    const { tx, execute, settlement } = fixture();
    await settlement.quote(
      tx,
      quote({
        fixedChargeMinor: '50',
        customerChargeMinor: '300',
      }),
    );

    const call = execute.mock.calls[0]!;
    expect(call[7]).toBe('5');
    expect(call[8]).toBe('50');
    expect(call[9]).toBe('300');
  });

  it.each([
    { customerChargeMinor: '1.5', providerCostMinor: '900' },
    { customerChargeMinor: '251' },
    { ratePerSecondMinor: '0' },
    { billedSeconds: 0 },
    { providerCostMinor: '900', providerCostCurrency: null },
  ])('refuses an unbounded or inconsistent quote %j', async (overrides) => {
    const { tx, execute, settlement } = fixture();
    await expect(settlement.quote(tx, quote(overrides))).rejects.toThrow(
      'usage_settlement_invalid_request',
    );
    expect(execute).not.toHaveBeenCalled();
  });

  it('debits the customer charge once and keeps provider cost as evidence', async () => {
    const { tx, execute, settlement } = fixture({
      quote: [
        {
          id: quoteId,
          attempt_id: attempt,
          billed_seconds: 50,
          rate_per_second_minor: '5',
          fixed_charge_minor: '0',
          customer_charge_minor: '250',
          provider_cost_minor: '900',
          provider_cost_currency: 'UGX',
          pricing_version: 'test-v1',
        },
      ],
    });
    await expect(settlement.settle(tx, settleInput())).resolves.toBe('SETTLED');
    expect(execute.mock.calls[0]?.[0].join('?')).toContain('INSERT INTO wallet_entries');
    expect(execute.mock.calls[0]?.[3]).toBe('250');
    expect(execute.mock.calls[1]?.[0].join('?')).toContain('INSERT INTO voice_usage_events');
    expect(execute.mock.calls[1]?.[12]).toBe('250');
    expect(execute.mock.calls[1]?.[13]).toBe('900');
    expect(execute.mock.calls[2]?.[0].join('?')).toContain('UPDATE campaign_dispatch_reservations');
    expect(execute.mock.calls[2]?.[0].join('?')).toContain("SET state = 'SETTLED'");
    expect(execute).toHaveBeenCalledTimes(4);
    expect(execute.mock.calls[3]?.[0].join('?')).toContain(
      'UPDATE voice_settlement_reconciliations',
    );
  });

  it('replays an existing usage event without another wallet write', async () => {
    const { tx, execute, settlement } = fixture({
      existing: [
        {
          organization_id: org,
          attempt_id: attempt,
          source: 'synthetic',
          session_id: 'session-1',
        },
      ],
    });
    await expect(settlement.settle(tx, settleInput())).resolves.toBe('SETTLED');
    // Replay marks reconciliation settled idempotently but must not write wallet/usage rows.
    expect(
      execute.mock.calls.filter((call) =>
        call[0]?.join('?').includes('INSERT INTO wallet_entries'),
      ),
    ).toHaveLength(0);
    expect(
      execute.mock.calls.filter((call) =>
        call[0]?.join('?').includes('INSERT INTO voice_usage_events'),
      ),
    ).toHaveLength(0);
  });

  it('refuses to replay an event whose trusted identity changed', async () => {
    const { tx, settlement } = fixture({
      existing: [
        {
          organization_id: org,
          attempt_id: attempt,
          source: 'fake',
          session_id: 'session-1',
        },
      ],
    });
    await expect(settlement.settle(tx, settleInput())).rejects.toThrow('usage_settlement_conflict');
  });

  it('treats every non-completed callback state as unbillable before any database work', async () => {
    const { tx, query, execute, settlement } = fixture();
    await expect(settlement.settle(tx, settleInput({ state: 'ANSWERED' }))).resolves.toBe(
      'UNBILLABLE',
    );
    expect(query).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });

  it('does not debit when no trusted usage quote exists', async () => {
    const { tx, execute, settlement } = fixture();
    await expect(settlement.settle(tx, settleInput())).resolves.toBe('NO_QUOTE');
    expect(execute).not.toHaveBeenCalled();
  });

  it('does not create a negative wallet balance', async () => {
    const { tx, execute, settlement } = fixture({
      balance: '100',
      quote: [
        {
          id: quoteId,
          attempt_id: attempt,
          billed_seconds: 50,
          rate_per_second_minor: '5',
          fixed_charge_minor: '0',
          customer_charge_minor: '250',
          provider_cost_minor: null,
          provider_cost_currency: null,
          pricing_version: 'test-v1',
        },
      ],
    });
    await expect(settlement.settle(tx, settleInput())).resolves.toBe('INSUFFICIENT_FUNDS');
    // No wallet write, but a durable reconciliation row is recorded so a
    // later top-up can recover the settlement.
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute.mock.calls[0]?.[0].join('?')).toContain(
      'INSERT INTO voice_settlement_reconciliations',
    );
    expect(
      execute.mock.calls.filter((call) =>
        call[0]?.join('?').includes('INSERT INTO wallet_entries'),
      ),
    ).toHaveLength(0);
  });

  it('does not settle a pre-existing quote without provider duration evidence', async () => {
    const { tx, execute, settlement } = fixture({
      quote: [
        {
          id: quoteId,
          attempt_id: attempt,
          billed_seconds: 50,
          rate_per_second_minor: '5',
          fixed_charge_minor: '0',
          customer_charge_minor: '250',
          provider_cost_minor: null,
          provider_cost_currency: null,
          pricing_version: 'test-v1',
        },
      ],
    });
    await expect(
      settlement.settle(tx, settleInput({ providerDurationSeconds: undefined })),
    ).resolves.toBe('RECONCILIATION_PENDING');
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute.mock.calls[0]?.[0].join('?')).toContain(
      'INSERT INTO voice_settlement_reconciliations',
    );
    expect(
      execute.mock.calls.filter((call) =>
        call[0]?.join('?').includes('INSERT INTO wallet_entries'),
      ),
    ).toHaveLength(0);
  });

  it.each([
    ['invalid', new Date('invalid')],
    ['missing', undefined],
  ])('rejects an %s settlement timestamp before touching the database', async (_label, at) => {
    const { tx, query, execute, settlement } = fixture();

    await expect(settlement.settle(tx, settleInput({ occurredAt: at }))).rejects.toThrow(
      'usage_settlement_invalid_request',
    );
    expect(query).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });

  it('auto-quotes a fixed charge from the immutable execution snapshot at the ceiling boundary', async () => {
    const { tx, execute, settlement } = fixture({
      balance: '300',
      pricing: [
        {
          policy_version: 'tariff-v2',
          per_attempt_minor: '300',
          tariff_id: '00000000-0000-4000-8000-000000000005',
          tariff_currency: 'UGX',
          tariff_rate_per_second_minor: '5',
          tariff_fixed_charge_minor: '50',
          billing_increment_seconds: 1,
          rounding_mode: 'CEIL',
          tariff_provider: 'generic',
          legacy_blocked: false,
        },
      ],
    });

    await expect(settlement.settle(tx, settleInput({ providerDurationSeconds: 50 }))).resolves.toBe(
      'SETTLED',
    );

    const quoteInsert = execute.mock.calls.find((call) =>
      call[0]?.join('?').includes('INSERT INTO voice_usage_quotes'),
    );
    expect(quoteInsert?.[8]).toBe('50');
    expect(quoteInsert?.[9]).toBe('300');
    const debitInsert = execute.mock.calls.find((call) =>
      call[0]?.join('?').includes('INSERT INTO wallet_entries'),
    );
    expect(debitInsert?.[3]).toBe('300');
  });

  it('keeps auto-quote settlement pending when the rated charge exceeds the reservation ceiling', async () => {
    const { tx, execute, settlement } = fixture({
      balance: '300',
      pricing: [
        {
          policy_version: 'tariff-v2',
          per_attempt_minor: '299',
          tariff_id: '00000000-0000-4000-8000-000000000005',
          tariff_currency: 'UGX',
          tariff_rate_per_second_minor: '5',
          tariff_fixed_charge_minor: '50',
          billing_increment_seconds: 1,
          rounding_mode: 'CEIL',
          tariff_provider: 'generic',
          legacy_blocked: false,
        },
      ],
    });

    await expect(settlement.settle(tx, settleInput({ providerDurationSeconds: 50 }))).resolves.toBe(
      'RECONCILIATION_PENDING',
    );
    expect(
      execute.mock.calls.some((call) => call[0]?.join('?').includes('INSERT INTO wallet_entries')),
    ).toBe(false);
    expect(
      execute.mock.calls.some((call) =>
        call[0]?.join('?').includes('INSERT INTO voice_settlement_reconciliations'),
      ),
    ).toBe(true);
  });

  it('uses the retained execution pricing snapshot when a reconciliation retry gains verified duration', async () => {
    const { tx, execute, settlement } = fixture({
      reconciliation: [{ status: 'PENDING', attempts: 1 }],
      pricing: [
        {
          policy_version: 'snapshot-v3',
          per_attempt_minor: '1000',
          tariff_id: '00000000-0000-4000-8000-000000000005',
          tariff_currency: 'UGX',
          tariff_rate_per_second_minor: '7',
          tariff_fixed_charge_minor: '20',
          billing_increment_seconds: 1,
          rounding_mode: 'CEIL',
          tariff_provider: 'generic',
          legacy_blocked: false,
        },
      ],
      balance: '1000',
      reservationCeiling: '1000',
    });

    await expect(
      settlement.reconcile(tx, {
        organization_id: org,
        attempt_id: attempt,
        source: 'synthetic',
        session_id: 'session-1',
        receipt_event_key: key,
        requested_state: 'COMPLETED',
        provider_duration_seconds: 50,
        occurred_at: occurredAt,
      }),
    ).resolves.toBe('SETTLED');

    const quoteInsert = execute.mock.calls.find((call) =>
      call[0]?.join('?').includes('INSERT INTO voice_usage_quotes'),
    );
    expect(quoteInsert?.[7]).toBe('7');
    expect(quoteInsert?.[8]).toBe('20');
    expect(quoteInsert?.[9]).toBe('370');
    const debitInsert = execute.mock.calls.find((call) =>
      call[0]?.join('?').includes('INSERT INTO wallet_entries'),
    );
    expect(debitInsert?.[3]).toBe('370');
  });

  it('does not settle a pre-existing quote above the execution reservation ceiling', async () => {
    const { tx, execute, settlement } = fixture({
      quote: [
        {
          id: quoteId,
          attempt_id: attempt,
          billed_seconds: 50,
          rate_per_second_minor: '5',
          fixed_charge_minor: '0',
          customer_charge_minor: '250',
          provider_cost_minor: null,
          provider_cost_currency: null,
          pricing_version: 'test-v1',
        },
      ],
      reservationCeiling: '249',
    });

    await expect(settlement.settle(tx, settleInput())).resolves.toBe('RECONCILIATION_PENDING');
    expect(
      execute.mock.calls.some((call) => call[0]?.join('?').includes('INSERT INTO wallet_entries')),
    ).toBe(false);
    expect(
      execute.mock.calls.some((call) =>
        call[0]?.join('?').includes('INSERT INTO voice_settlement_reconciliations'),
      ),
    ).toBe(true);
  });

  it('rejects provider duration evidence that conflicts with the quote', async () => {
    const { tx, execute, settlement } = fixture({
      quote: [
        {
          id: quoteId,
          attempt_id: attempt,
          billed_seconds: 50,
          rate_per_second_minor: '5',
          fixed_charge_minor: '0',
          customer_charge_minor: '250',
          provider_cost_minor: null,
          provider_cost_currency: null,
          pricing_version: 'test-v1',
        },
      ],
    });
    await expect(
      settlement.settle(tx, settleInput({ providerDurationSeconds: 51 })),
    ).rejects.toThrow('usage_settlement_conflict');
    expect(execute).not.toHaveBeenCalled();
  });

  it('marks a conflicting reconciliation row exhausted with an audit error', async () => {
    const otherKey = 'b'.repeat(64);
    const query = vi.fn(async (sql: TemplateStringsArray, ...values: unknown[]) => {
      const statement = sql.join('?');
      if (statement.includes('pg_advisory_xact_lock')) return [1];
      if (statement.includes('FOR UPDATE')) return [{ status: 'PENDING', attempts: 7 }];
      if (statement.includes('FROM voice_usage_events') && statement.includes('receipt_event_key'))
        return [];
      if (statement.includes('FROM voice_usage_events') && statement.includes('quote_id'))
        return [
          {
            organization_id: org,
            attempt_id: attempt,
            source: 'synthetic',
            session_id: 'different-session',
          },
        ];
      if (statement.includes('FROM voice_usage_quotes'))
        return [
          {
            id: quoteId,
            attempt_id: attempt,
            billed_seconds: 50,
            rate_per_second_minor: '5',
            fixed_charge_minor: '0',
            customer_charge_minor: '250',
            provider_cost_minor: null,
            provider_cost_currency: null,
            pricing_version: 'test-v1',
          },
        ];
      if (statement.includes('reservation_ceiling'))
        return [{ blocked: false, reservation_ceiling: '1000' }];
      void values;
      return [];
    });
    const execute = vi.fn(async (_sql: TemplateStringsArray, ..._values: unknown[]) => 1);
    const tx = { $queryRaw: query, $executeRaw: execute } as unknown as CallSql;
    const settlement = new UsageSettlement();

    await expect(
      settlement.reconcile(tx, {
        organization_id: org,
        attempt_id: attempt,
        source: 'synthetic',
        session_id: 'session-1',
        receipt_event_key: otherKey,
        requested_state: 'COMPLETED',
        provider_duration_seconds: 50,
        occurred_at: occurredAt,
      }),
    ).resolves.toBe('EXHAUSTED');

    const exhaustCall = execute.mock.calls.find((call) =>
      call[0]?.join('?').includes("status = 'EXHAUSTED'"),
    );
    expect(exhaustCall).toBeDefined();
    expect(exhaustCall?.[1]).toBe(8);
    expect(exhaustCall?.[2]).toBe('usage_settlement_conflict');
    expect(exhaustCall?.[3]).toBe(org);
    expect(exhaustCall?.[4]).toBe(otherKey);
  });

  it('preserves the callback occurrence time when reconciliation later settles', async () => {
    const callbackOccurredAt = new Date('2026-11-23T09:15:00.000Z');
    const { tx, execute, settlement } = fixture({
      reconciliation: [{ status: 'PENDING', attempts: 0 }],
      quote: [
        {
          id: quoteId,
          attempt_id: attempt,
          billed_seconds: 50,
          rate_per_second_minor: '5',
          fixed_charge_minor: '0',
          customer_charge_minor: '250',
          provider_cost_minor: null,
          provider_cost_currency: null,
          pricing_version: 'test-v1',
        },
      ],
    });

    await expect(
      settlement.reconcile(tx, {
        organization_id: org,
        attempt_id: attempt,
        source: 'synthetic',
        session_id: 'session-1',
        receipt_event_key: key,
        requested_state: 'COMPLETED',
        provider_duration_seconds: 50,
        occurred_at: callbackOccurredAt,
      }),
    ).resolves.toBe('SETTLED');

    const eventInsert = execute.mock.calls.find((call) =>
      call[0]?.join('?').includes('INSERT INTO voice_usage_events'),
    );
    expect(eventInsert?.[16]).toBe(callbackOccurredAt);
  });

  it('appends a compensating entry and immutable reversal evidence once', async () => {
    const { tx, execute, settlement } = fixture({
      reversalEvent: [{ id: '00000000-0000-4000-8000-000000000004', customer_charge_minor: '250' }],
    });
    const input = { organizationId: org, eventKey: key, reason: 'Verified correction' };
    await expect(settlement.reverse(tx, input)).resolves.toBe('REVERSED');
    expect(execute).toHaveBeenCalledTimes(2);
    expect(execute.mock.calls[0]?.[3]).toBe('250');
    expect(execute.mock.calls[1]?.[0].join('?')).toContain('INSERT INTO voice_usage_reversals');

    const replay = fixture({ reversal: [{ id: 'reversal-1' }] });
    await expect(replay.settlement.reverse(replay.tx, input)).resolves.toBe('ALREADY_REVERSED');
    expect(replay.execute).not.toHaveBeenCalled();
  });

  it('rejects malformed trusted input before touching the database', async () => {
    const { tx, query, execute, settlement } = fixture();
    await expect(settlement.settle(tx, settleInput({ eventKey: 'not-a-hash' }))).rejects.toThrow(
      'usage_settlement_invalid_request',
    );
    await expect(
      settlement.reverse(tx, { organizationId: org, eventKey: key, reason: 'x' }),
    ).rejects.toThrow('usage_settlement_invalid_request');
    expect(query).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });

  it('does not double-charge when the same durable callback is processed twice', async () => {
    const { tx, wallet, events, execute, settlement } = statefulFixture();

    await expect(settlement.settle(tx, settleInput())).resolves.toBe('SETTLED');
    await expect(settlement.settle(tx, settleInput())).resolves.toBe('SETTLED');

    expect(wallet.filter((entry) => entry.amount_minor.startsWith('-'))).toEqual([
      { organization_id: org, amount_minor: '-250' },
    ]);
    expect(events).toHaveLength(1);
    expect(
      execute.mock.calls.filter((call) =>
        call[0]?.join('?').includes('INSERT INTO wallet_entries'),
      ),
    ).toHaveLength(1);
  });

  it('settles concurrent deliveries exactly once under the receipt lock', async () => {
    const { tx, wallet, events, execute, settlement } = statefulFixture({
      serializeAdvisoryLocks: true,
    });

    const outcomes = await Promise.all([
      settlement.settle(tx, settleInput()),
      settlement.settle(tx, settleInput()),
    ]);

    expect(outcomes).toEqual(['SETTLED', 'SETTLED']);
    expect(wallet.filter((entry) => entry.amount_minor.startsWith('-'))).toEqual([
      { organization_id: org, amount_minor: '-250' },
    ]);
    expect(events).toHaveLength(1);
    expect(
      execute.mock.calls.filter((call) =>
        call[0]?.join('?').includes('INSERT INTO wallet_entries'),
      ),
    ).toHaveLength(1);
  });

  it('keeps wallet and usage writes inside the organization that owns the binding', async () => {
    const otherOrg = '00000000-0000-4000-8000-000000000009';
    const { tx, wallet, events, settlement } = statefulFixture();

    await expect(settlement.settle(tx, settleInput())).resolves.toBe('SETTLED');
    await expect(settlement.settle(tx, settleInput({ organizationId: otherOrg }))).resolves.toBe(
      'NO_QUOTE',
    );

    expect(wallet.every((entry) => entry.organization_id === org)).toBe(true);
    expect(events.every((event) => event.organization_id === org)).toBe(true);

    const conflicting = fixture({
      existing: [
        {
          organization_id: otherOrg,
          attempt_id: attempt,
          source: 'synthetic',
          session_id: 'session-1',
        },
      ],
    });
    await expect(conflicting.settlement.settle(conflicting.tx, settleInput())).rejects.toThrow(
      'usage_settlement_conflict',
    );
    expect(conflicting.execute).not.toHaveBeenCalled();
  });

  it('never settles synthetic usage in production', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const { tx, query, execute, settlement } = statefulFixture();

    await expect(settlement.settle(tx, settleInput())).rejects.toThrow(
      'usage_settlement_invalid_request',
    );
    await expect(settlement.quote(tx, quote())).rejects.toThrow('usage_settlement_invalid_request');
    expect(query).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });
});
