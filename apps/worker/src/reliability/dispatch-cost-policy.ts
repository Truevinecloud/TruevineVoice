/**
 * W6-01 pre-paid-work cost policy boundary.
 *
 * The production policy resolves the per-attempt reservation from the campaign
 * execution's approved pricing snapshot (captured at activation from an approved
 * tariff). It never invents a tariff and never falls back to an arbitrary
 * amount: a missing, legacy-backfill, or invalid snapshot fails closed.
 *
 * The isolated acceptance environment injects a synthetic fixed reserve; a real
 * approved policy can be supplied later without changing the dispatch guard.
 */

import type { CallSql } from '@truevine/telephony';

export interface DispatchCostInput {
  readonly organizationId: string;
  readonly campaignId: string;
  readonly recipientId: string;
  readonly attemptId: string;
  readonly currency: 'UGX';
}

export interface DispatchCostReservation {
  readonly amountMinor: bigint;
  readonly currency: 'UGX';
  /** Identifies which approved policy produced the reserve, for audit evidence. */
  readonly policyVersion: string;
}

export interface DispatchCostPolicy {
  reserve(txOrInput: CallSql | DispatchCostInput, input?: DispatchCostInput): Promise<DispatchCostReservation | null>;
}

export const DISPATCH_COST_POLICY = Symbol('DISPATCH_COST_POLICY');

const MAX_BIGINT = 9223372036854775807n;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const POLICY_VERSION = /^[A-Za-z0-9._:-]{1,64}$/;

/** Production default: no approved tariff means no paid provider work. */
export class FailClosedDispatchCostPolicy implements DispatchCostPolicy {
  async reserve(): Promise<null> {
    return null;
  }
}

/**
 * Production policy: uses the execution's approved pricing snapshot.
 *
 * The snapshot (perAttemptMinor + policyVersion) is written at activation by the
 * authoritative tariff-backed pricing resolver. Reading it here keeps dispatch
 * reservation aligned with the approved tariff without inventing prices.
 */
export class ExecutionSnapshotDispatchCostPolicy implements DispatchCostPolicy {
  async reserve(
    txOrInput: CallSql | DispatchCostInput,
    maybeInput?: DispatchCostInput,
  ): Promise<DispatchCostReservation | null> {
    const input = (maybeInput ?? txOrInput) as DispatchCostInput;
    const tx = (maybeInput ? txOrInput : null) as CallSql | null;
    if (!UUID.test(input?.organizationId) || !UUID.test(input?.campaignId)) return null;
    if (!tx || typeof (tx as { $queryRaw?: unknown }).$queryRaw !== 'function') return null;

    const rows = await tx.$queryRaw<Array<{
      per_attempt_minor: string | bigint;
      policy_version: string;
    }>>`
      SELECT ce.per_attempt_minor::text AS per_attempt_minor, ce.policy_version
      FROM campaign_executions ce
      JOIN campaigns c
        ON c.organization_id = ce.organization_id AND c.id = ce.campaign_id
      WHERE ce.organization_id = ${input.organizationId}::uuid
        AND ce.campaign_id = ${input.campaignId}::uuid
        AND c.organization_id = ${input.organizationId}::uuid
        AND c.id = ${input.campaignId}::uuid`;

    const row = rows[0];
    if (!row) return null;
    if (typeof row.policy_version !== 'string' || !POLICY_VERSION.test(row.policy_version)) return null;
    // Legacy-backfill executions have no approved pricing snapshot.
    if (row.policy_version === 'legacy-backfill') return null;

    let amountMinor: bigint;
    try {
      amountMinor = typeof row.per_attempt_minor === 'bigint'
        ? row.per_attempt_minor
        : BigInt(String(row.per_attempt_minor));
    } catch {
      return null;
    }
    if (amountMinor <= 0n || amountMinor > MAX_BIGINT) return null;

    return {
      amountMinor,
      currency: 'UGX',
      policyVersion: row.policy_version,
    };
  }
}

/** Synthetic, non-production policy for isolated fake-provider acceptance only. */
export class SyntheticDispatchCostPolicy implements DispatchCostPolicy {
  constructor(private readonly amountMinor: bigint) {
    if (!Number.isSafeInteger(Number(this.amountMinor)) || this.amountMinor < 0n) {
      throw new Error('Synthetic dispatch reserve must be a non-negative safe integer.');
    }
  }

  async reserve(): Promise<DispatchCostReservation> {
    return {
      amountMinor: this.amountMinor,
      currency: 'UGX',
      policyVersion: 'w601-synthetic-fixed',
    };
  }
}
