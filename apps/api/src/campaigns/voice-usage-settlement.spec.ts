import type { CallSql } from '@truevine/telephony';
import { describe, expect, it, vi } from 'vitest';

import { VoiceUsageSettlement } from './voice-usage-settlement.js';

const ORG = '00000000-0000-4000-8000-000000000001';
const ATTEMPT = '00000000-0000-4000-8000-000000000002';
const TARIFF = '00000000-0000-4000-8000-00000000000a';
const KEY = 'a'.repeat(64);

/**
 * Fake transaction honouring the statements UsageSettlement issues:
 * no existing event/quote, a valid immutable pricing snapshot, and a funded
 * UGX wallet. The only way settlement can succeed is if the verified
 * provider duration reaches the rating decision intact.
 */
function fixture() {
  const query = vi.fn(async (sql: TemplateStringsArray, ..._values: unknown[]) => {
    const statement = sql.join('?');
    if (statement.includes('pg_advisory_xact_lock')) return [1];
    if (statement.includes('FROM voice_settlement_reconciliations')) return [];
    if (statement.includes('FROM voice_usage_events')) return [];
    if (statement.includes('FROM voice_usage_quotes')) return [];
    if (statement.includes('reservation_ceiling'))
      return [{ blocked: false, reservation_ceiling: '100000' }];
    if (statement.includes('FROM call_attempts')) {
      return [
        {
          policy_version: TARIFF,
          per_attempt_minor: '100000',
          tariff_id: TARIFF,
          tariff_currency: 'UGX',
          tariff_rate_per_second_minor: '5',
          tariff_fixed_charge_minor: '0',
          billing_increment_seconds: 1,
          rounding_mode: 'CEIL',
          tariff_provider: 'fake',
          legacy_blocked: false,
        },
      ];
    }
    if (statement.includes('FROM wallet_entries')) return [{ balance: '1000' }];
    return [];
  });
  const execute = vi.fn(async (_sql: TemplateStringsArray, ..._values: unknown[]) => 1);
  const tx = { $queryRaw: query, $executeRaw: execute } as unknown as CallSql;
  return { tx, execute, settlement: new VoiceUsageSettlement() };
}

function input(providerDurationSeconds: number | null = null) {
  return {
    source: 'fake',
    sessionId: 'session-1',
    eventKey: KEY,
    organizationId: ORG,
    attemptId: ATTEMPT,
    state: 'COMPLETED' as const,
    occurredAt: new Date('2026-11-23T10:00:00Z'),
    providerDurationSeconds,
  };
}

describe('VoiceUsageSettlement (API adapter)', () => {
  it('forwards verified provider duration into the settlement decision', async () => {
    const { tx, execute, settlement } = fixture();

    await expect(settlement.settle(tx, input(50))).resolves.toBe('SETTLED');

    const walletInsert = execute.mock.calls.find((call) =>
      call[0]?.join('?').includes('INSERT INTO wallet_entries'),
    );
    // 50 seconds at 5 minor units per second from the tariff snapshot.
    expect(walletInsert?.[3]).toBe('250');
  });

  it('fails closed into reconciliation when duration evidence is absent', async () => {
    const { tx, execute, settlement } = fixture();

    await expect(settlement.settle(tx, input())).resolves.toBe('RECONCILIATION_PENDING');
    expect(
      execute.mock.calls.filter((call) => call[0]?.join('?').includes('INSERT INTO wallet_entries')),
    ).toHaveLength(0);
  });
});
