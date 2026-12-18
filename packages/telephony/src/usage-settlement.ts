import { randomUUID } from 'node:crypto';

import { CALLBACK_SOURCES, parseCallbackSource } from './callback-sources.js';
import type { CallSql } from './call-event-persistence.js';

export type UsageSettlementOutcome =
  'SETTLED' | 'UNBILLABLE' | 'NO_QUOTE' | 'INSUFFICIENT_FUNDS' | 'RECONCILIATION_PENDING';

export type UsageReversalOutcome = 'REVERSED' | 'ALREADY_REVERSED' | 'NOT_FOUND';

export interface UsageSettlementInput {
  readonly organizationId: string;
  readonly attemptId: string;
  readonly source: string;
  readonly sessionId: string;
  readonly eventKey: string;
  readonly state: string;
  readonly occurredAt: Date;
  /** Provider-reported billable duration in whole seconds, when supplied. */
  readonly providerDurationSeconds?: number | null;
}

export interface UsageQuoteInput {
  readonly organizationId: string;
  readonly attemptId: string;
  readonly source: string;
  readonly sessionId: string;
  readonly billedSeconds: number;
  readonly ratePerSecondMinor: string | bigint;
  /** Total customer charge in minor units: fixed charge + ratePerSecondMinor * billedSeconds. */
  readonly customerChargeMinor: string | bigint;
  /** Fixed per-attempt charge in minor units (defaults to 0). Included in total validation. */
  readonly fixedChargeMinor?: string | bigint | null;
  readonly providerCostMinor?: string | bigint | null;
  readonly providerCostCurrency?: string | null;
  readonly pricingVersion: string;
}

export interface UsageReversalInput {
  readonly organizationId: string;
  readonly eventKey: string;
  readonly reason: string;
}

interface ExistingUsageEvent {
  readonly organization_id: string;
  readonly attempt_id: string;
  readonly source: string;
  readonly session_id: string;
}

interface UsageQuoteRow {
  readonly id: string;
  readonly attempt_id: string;
  readonly billed_seconds: number;
  readonly rate_per_second_minor: string;
  readonly fixed_charge_minor: string;
  readonly customer_charge_minor: string;
  readonly provider_cost_minor: string | null;
  readonly provider_cost_currency: string | null;
  readonly pricing_version: string;
}

interface BalanceRow {
  readonly balance: string | null;
}

interface ReversalRow {
  readonly id: string;
}

interface ReversalEventRow {
  readonly id: string;
  readonly customer_charge_minor: string;
}

interface PricingSnapshotRow {
  readonly policy_version: string;
  readonly per_attempt_minor: string;
  readonly tariff_id: string | null;
  readonly tariff_currency: string | null;
  readonly tariff_rate_per_second_minor: string | null;
  readonly tariff_fixed_charge_minor: string | null;
  readonly billing_increment_seconds: number | null;
  readonly rounding_mode: string | null;
  readonly tariff_provider: string | null;
  readonly legacy_blocked: boolean;
}

interface ReconciliationRow {
  readonly organization_id: string;
  readonly attempt_id: string;
  readonly source: string;
  readonly session_id: string;
  readonly receipt_event_key: string;
  readonly requested_state: string;
  readonly provider_duration_seconds: number | null;
  readonly occurred_at: Date;
}

const MAX_BIGINT = 9223372036854775807n;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SESSION = /^[A-Za-z0-9_-]{1,160}$/;
const EVENT_KEY = /^[a-f0-9]{64}$/;
const PRICING_VERSION = /^[A-Za-z0-9._:-]{1,64}$/;
const MAX_RECONCILIATION_ATTEMPTS = 8;

function invalid(): never {
  throw new Error('usage_settlement_invalid_request');
}

function uuid(value: string): string {
  if (typeof value !== 'string' || !UUID.test(value)) invalid();
  return value.toLowerCase();
}

function sessionId(value: string): string {
  if (typeof value !== 'string' || !SESSION.test(value)) invalid();
  return value;
}

function eventKey(value: string): string {
  if (typeof value !== 'string' || !EVENT_KEY.test(value)) invalid();
  return value;
}

function source(value: string): string {
  try {
    return parseCallbackSource(value);
  } catch {
    return invalid();
  }
}

/**
 * Synthetic receipts are a test seam only. They never create billable ledger
 * effects in production, even if charging is otherwise authorized.
 */
function billableSource(value: string, env: NodeJS.ProcessEnv = process.env): string {
  const namespace = source(value);
  if (namespace === CALLBACK_SOURCES.synthetic && env['NODE_ENV'] === 'production') invalid();
  return namespace;
}

function minor(value: string | bigint | null | undefined, allowZero: boolean): bigint {
  if (typeof value === 'bigint') {
    if (value > MAX_BIGINT || (!allowZero && value <= 0n) || (allowZero && value < 0n)) invalid();
    return value;
  }
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]{0,18})$/.test(value)) invalid();
  const parsed = BigInt(value);
  if (parsed > MAX_BIGINT || (!allowZero && parsed <= 0n) || (allowZero && parsed < 0n)) invalid();
  return parsed;
}

function billedSeconds(value: number): number {
  if (!Number.isSafeInteger(value) || value <= 0 || value > 2_147_483_647) invalid();
  return value;
}

function occurredAt(value: Date): Date {
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) invalid();
  return value;
}

function assertSameUsage(
  event: ExistingUsageEvent,
  organizationId: string,
  attemptId: string,
  namespace: string,
  session: string,
): void {
  if (
    event.organization_id !== organizationId ||
    event.attempt_id !== attemptId ||
    event.source !== namespace ||
    event.session_id !== session
  )
    throw new Error('usage_settlement_conflict');
}

function pricingVersion(value: string): string {
  if (typeof value !== 'string' || !PRICING_VERSION.test(value)) invalid();
  return value;
}

function reason(value: string): string {
  if (typeof value !== 'string' || value.trim().length < 3 || value.length > 200) invalid();
  return value.trim();
}

function providerDurationSeconds(value: number | null | undefined): number | null {
  if (value === undefined || value === null) return null;
  if (!Number.isInteger(value) || value < 0 || value > 86_400) return null;
  return value;
}

async function lock(tx: CallSql, reference: string): Promise<void> {
  await tx.$queryRaw`SELECT 1::int FROM (SELECT pg_advisory_xact_lock(hashtext(${reference})) AS lock) AS advisory_lock`;
}

function debitReference(organizationId: string, key: string): string {
  return `voice-usage:${organizationId}:${key}`;
}

function reversalReference(organizationId: string, key: string): string {
  return `voice-usage-reversal:${organizationId}:${key}`;
}

async function settleDispatchReservation(
  tx: CallSql,
  organizationId: string,
  attemptId: string,
): Promise<void> {
  await tx.$executeRaw`
    UPDATE campaign_dispatch_reservations
    SET state = 'SETTLED', updated_at = now()
    WHERE organization_id = ${organizationId}::uuid
      AND attempt_id = ${attemptId}::uuid
      AND state = 'HELD'`;
}

async function releaseDispatchReservation(
  tx: CallSql,
  organizationId: string,
  attemptId: string,
): Promise<void> {
  await tx.$executeRaw`
    UPDATE campaign_dispatch_reservations
    SET state = 'RELEASED', updated_at = now()
    WHERE organization_id = ${organizationId}::uuid
      AND attempt_id = ${attemptId}::uuid
      AND state = 'HELD'`;
}

async function markReconciliationSettled(
  tx: CallSql,
  organizationId: string,
  eventKeyValue: string,
): Promise<void> {
  await tx.$executeRaw`
    UPDATE voice_settlement_reconciliations
    SET status = 'SETTLED', resolved_at = now(), updated_at = now(), last_error = NULL
    WHERE organization_id = ${organizationId}::uuid
      AND receipt_event_key = ${eventKeyValue}`;
}

/**
 * Writes the trusted rating decision, then debits the customer once per receipt.
 *
 * The caller owns the transaction so receipt completion, usage evidence and the
 * ledger entry commit together. Provider-reported amount is never an input:
 * provider cost is stored as evidence and the customer charge is an exact
 * integer amount from an explicit rating decision.
 */
export class UsageSettlement {
  /** Internal/trusted rating boundary. No HTTP route or provider payload reaches it. */
  async quote(tx: CallSql, input: UsageQuoteInput): Promise<string> {
    const organizationId = uuid(input.organizationId);
    const attemptId = uuid(input.attemptId);
    const namespace = billableSource(input.source);
    const session = sessionId(input.sessionId);
    const seconds = billedSeconds(input.billedSeconds);
    const rate = minor(input.ratePerSecondMinor, false);
    const charge = minor(input.customerChargeMinor, false);
    const fixed =
      input.fixedChargeMinor === undefined || input.fixedChargeMinor === null
        ? 0n
        : minor(input.fixedChargeMinor, true);
    if (charge !== fixed + rate * BigInt(seconds)) invalid();

    const cost =
      input.providerCostMinor === undefined || input.providerCostMinor === null
        ? null
        : minor(input.providerCostMinor, true);
    const costCurrency = input.providerCostCurrency ?? null;
    if ((cost === null) !== (costCurrency === null)) invalid();
    if (costCurrency !== null && costCurrency !== 'UGX') invalid();
    const version = pricingVersion(input.pricingVersion);

    const id = randomUUID();
    const inserted = await tx.$executeRaw`
      INSERT INTO voice_usage_quotes (
        organization_id, id, source, session_id, attempt_id, billed_seconds,
        rate_per_second_minor, fixed_charge_minor, customer_charge_minor, currency,
        provider_cost_minor, provider_cost_currency, pricing_version
      )
      SELECT ${organizationId}::uuid, ${id}::uuid, ${namespace}, ${session}, ${attemptId}::uuid,
        ${seconds}, ${rate.toString()}::bigint, ${fixed.toString()}::bigint, ${charge.toString()}::bigint, 'UGX',
        ${cost?.toString() ?? null}::bigint, ${costCurrency}, ${version}
      WHERE EXISTS (
        SELECT 1 FROM voice_callback_bindings
        WHERE source = ${namespace} AND session_id = ${session}
          AND organization_id = ${organizationId}::uuid AND attempt_id = ${attemptId}::uuid
      )`;
    if (inserted !== 1) invalid();
    return id;
  }

  private async upsertReconciliation(
    tx: CallSql,
    input: {
      readonly organizationId: string;
      readonly attemptId: string;
      readonly source: string;
      readonly sessionId: string;
      readonly eventKey: string;
      readonly state: string;
      readonly reasonCode: string;
      readonly providerDurationSeconds: number | null;
    },
  ): Promise<void> {
    // Conflicting evidence for the same receipt key is rejected fail-closed
    // instead of silently overwriting the durable record: the same event key
    // must always describe the same attempt, session, state and duration.
    const [existingRow] = await tx.$queryRaw<
      Array<{
        attempt_id: string;
        source: string;
        session_id: string;
        requested_state: string;
        provider_duration_seconds: number | null;
      }>
    >`
      SELECT attempt_id::text AS attempt_id, source, session_id,
             requested_state::text AS requested_state, provider_duration_seconds
      FROM voice_settlement_reconciliations
      WHERE organization_id = ${input.organizationId}::uuid
        AND receipt_event_key = ${input.eventKey}`;
    if (existingRow) {
      if (
        existingRow.attempt_id !== input.attemptId ||
        existingRow.source !== input.source ||
        existingRow.session_id !== input.sessionId ||
        existingRow.requested_state !== input.state ||
        (existingRow.provider_duration_seconds !== null &&
          input.providerDurationSeconds !== null &&
          existingRow.provider_duration_seconds !== input.providerDurationSeconds)
      ) {
        throw new Error('usage_settlement_conflict');
      }
    }
    const id = randomUUID();
    await tx.$executeRaw`
      INSERT INTO voice_settlement_reconciliations (
        organization_id, id, attempt_id, source, session_id, receipt_event_key,
        requested_state, reason_code, status, attempts, next_run_at, last_error,
        provider_duration_seconds, created_at, updated_at
      )
      VALUES (
        ${input.organizationId}::uuid, ${id}::uuid, ${input.attemptId}::uuid,
        ${input.source}, ${input.sessionId}, ${input.eventKey},
        ${input.state}::"CallAttemptState", ${input.reasonCode}, 'PENDING', 0, now(), NULL,
        ${input.providerDurationSeconds}, now(), now()
      )
      ON CONFLICT (organization_id, receipt_event_key) DO UPDATE
      SET reason_code = EXCLUDED.reason_code,
          provider_duration_seconds = COALESCE(EXCLUDED.provider_duration_seconds, voice_settlement_reconciliations.provider_duration_seconds),
          updated_at = now(),
          status = CASE
            WHEN voice_settlement_reconciliations.status = 'SETTLED' THEN 'SETTLED'
            WHEN voice_settlement_reconciliations.status = 'EXHAUSTED' THEN 'EXHAUSTED'
            ELSE 'PENDING'
          END,
          next_run_at = CASE
            WHEN voice_settlement_reconciliations.status IN ('SETTLED', 'EXHAUSTED')
              THEN voice_settlement_reconciliations.next_run_at
            ELSE now()
          END`;
  }

  /**
   * Creates a trusted usage quote from the immutable execution pricing snapshot
   * and verified provider-reported duration. Returns null when pricing or
   * duration evidence is missing/invalid so the caller fails closed.
   */
  private async autoQuote(
    tx: CallSql,
    input: {
      readonly organizationId: string;
      readonly attemptId: string;
      readonly source: string;
      readonly sessionId: string;
      readonly providerDurationSeconds: number | null;
    },
  ): Promise<UsageQuoteRow | 'RECONCILIATION_PENDING' | null> {
    const pricingRows = await tx.$queryRaw<PricingSnapshotRow[]>`
      SELECT ce.policy_version,
             ce.per_attempt_minor::text AS per_attempt_minor,
             ce.tariff_id::text AS tariff_id,
             ce.tariff_currency,
             ce.tariff_rate_per_second_minor::text AS tariff_rate_per_second_minor,
             ce.tariff_fixed_charge_minor::text AS tariff_fixed_charge_minor,
             ce.billing_increment_seconds,
             ce.rounding_mode,
             ce.tariff_provider,
             (ce.policy_version = 'legacy-backfill'
               OR ce.actor_user_id = '00000000-0000-0000-0000-000000000000'::uuid) AS legacy_blocked
      FROM call_attempts ca
      JOIN campaign_executions ce
        ON ce.organization_id = ca.organization_id AND ce.id = ca.execution_id
      WHERE ca.organization_id = ${input.organizationId}::uuid
        AND ca.id = ${input.attemptId}::uuid`;

    const pricing = pricingRows[0];
    if (!pricing) return null;
    if (pricing.legacy_blocked) return null;
    if (!PRICING_VERSION.test(pricing.policy_version)) return null;

    // Immutable snapshot is required. Historical rows without snapshot fail closed.
    if (
      !pricing.tariff_id ||
      !UUID.test(pricing.tariff_id) ||
      pricing.tariff_currency !== 'UGX' ||
      pricing.tariff_rate_per_second_minor === null ||
      pricing.tariff_fixed_charge_minor === null ||
      pricing.billing_increment_seconds !== 1 ||
      pricing.rounding_mode !== 'CEIL' ||
      typeof pricing.tariff_provider !== 'string' ||
      pricing.tariff_provider.length === 0
    ) {
      return 'RECONCILIATION_PENDING';
    }

    let rate: bigint;
    let fixed: bigint;
    let ceiling: bigint;
    try {
      rate = BigInt(pricing.tariff_rate_per_second_minor);
      fixed = BigInt(pricing.tariff_fixed_charge_minor);
      ceiling = BigInt(pricing.per_attempt_minor);
    } catch {
      return 'RECONCILIATION_PENDING';
    }
    if (rate <= 0n || rate > MAX_BIGINT) return 'RECONCILIATION_PENDING';
    if (fixed < 0n || fixed > MAX_BIGINT) return 'RECONCILIATION_PENDING';
    if (ceiling <= 0n || ceiling > MAX_BIGINT) return 'RECONCILIATION_PENDING';

    const duration = providerDurationSeconds(input.providerDurationSeconds);
    if (duration === null || duration <= 0) return 'RECONCILIATION_PENDING';
    const seconds = Math.ceil(duration / pricing.billing_increment_seconds);
    if (!Number.isSafeInteger(seconds) || seconds <= 0 || seconds > 2_147_483_647) {
      return 'RECONCILIATION_PENDING';
    }

    const charge = fixed + rate * BigInt(seconds);
    if (charge <= 0n || charge > MAX_BIGINT) return 'RECONCILIATION_PENDING';
    // The dispatch reservation is the financial ceiling; never exceed it.
    if (charge > ceiling) return 'RECONCILIATION_PENDING';

    const quoteId = randomUUID();
    const inserted = await tx.$executeRaw`
      INSERT INTO voice_usage_quotes (
        organization_id, id, source, session_id, attempt_id, billed_seconds,
        rate_per_second_minor, fixed_charge_minor, customer_charge_minor, currency,
        provider_cost_minor, provider_cost_currency, pricing_version
      )
      SELECT ${input.organizationId}::uuid, ${quoteId}::uuid, ${input.source}, ${input.sessionId}, ${input.attemptId}::uuid,
        ${seconds}, ${rate.toString()}::bigint, ${fixed.toString()}::bigint, ${charge.toString()}::bigint, ${pricing.tariff_currency},
        NULL::bigint, NULL, ${pricing.policy_version}
      WHERE EXISTS (
        SELECT 1 FROM voice_callback_bindings
        WHERE source = ${input.source} AND session_id = ${input.sessionId}
          AND organization_id = ${input.organizationId}::uuid AND attempt_id = ${input.attemptId}::uuid
      )
      ON CONFLICT (organization_id, attempt_id) DO NOTHING`;
    if (inserted !== 1) {
      const [existing] = await tx.$queryRaw<UsageQuoteRow[]>`
        SELECT id::text, attempt_id::text, billed_seconds,
          rate_per_second_minor::text, fixed_charge_minor::text, customer_charge_minor::text,
          provider_cost_minor::text, provider_cost_currency, pricing_version
        FROM voice_usage_quotes
        WHERE organization_id = ${input.organizationId}::uuid
          AND source = ${input.source} AND session_id = ${input.sessionId}`;
      return existing ?? null;
    }

    return {
      id: quoteId,
      attempt_id: input.attemptId,
      billed_seconds: seconds,
      rate_per_second_minor: rate.toString(),
      fixed_charge_minor: fixed.toString(),
      customer_charge_minor: charge.toString(),
      provider_cost_minor: null,
      provider_cost_currency: null,
      pricing_version: pricing.policy_version,
    };
  }
  async settle(tx: CallSql, input: UsageSettlementInput): Promise<UsageSettlementOutcome> {
    const organizationId = uuid(input.organizationId);
    const attemptId = uuid(input.attemptId);
    const namespace = billableSource(input.source);
    const session = sessionId(input.sessionId);
    const key = eventKey(input.eventKey);
    const at = occurredAt(input.occurredAt);
    const duration = providerDurationSeconds(input.providerDurationSeconds);

    // Callback states without completed connected usage are deliberately unbillable.
    // Terminal non-billable states release the pre-paid reservation so funds are
    // not held forever. Non-terminal states (e.g. ANSWERED) do nothing here; the
    // final COMPLETED/terminal callback settles or releases.
    if (input.state !== 'COMPLETED') {
      const terminalNonBillable = new Set(['FAILED', 'BUSY', 'NO_ANSWER', 'CANCELLED', 'TIMEOUT']);
      if (terminalNonBillable.has(input.state)) {
        await releaseDispatchReservation(tx, organizationId, attemptId);
        await markReconciliationSettled(tx, organizationId, key);
      }
      return 'UNBILLABLE';
    }

    const reference = debitReference(organizationId, key);
    await lock(tx, reference);
    // Same organization/currency advisory key as billing-admin adjustments, so
    // concurrent balance checks cannot both authorize an overdraft.
    await tx.$queryRaw`SELECT 1::int FROM (SELECT pg_advisory_xact_lock(hashtext(${organizationId} || ':' || ${'UGX'})) AS lock) AS advisory_lock`;

    const existing = await tx.$queryRaw<ExistingUsageEvent[]>`
      SELECT organization_id::text, attempt_id::text, source, session_id
      FROM voice_usage_events
      WHERE organization_id = ${organizationId}::uuid AND receipt_event_key = ${key}`;
    if (existing.length) {
      assertSameUsage(existing[0]!, organizationId, attemptId, namespace, session);
      await markReconciliationSettled(tx, organizationId, key);
      return 'SETTLED';
    }

    let [quote] = await tx.$queryRaw<UsageQuoteRow[]>`
      SELECT id::text, attempt_id::text, billed_seconds,
        rate_per_second_minor::text, fixed_charge_minor::text, customer_charge_minor::text,
        provider_cost_minor::text, provider_cost_currency, pricing_version
      FROM voice_usage_quotes
      WHERE organization_id = ${organizationId}::uuid
        AND source = ${namespace} AND session_id = ${session}`;

    let quoteFromAutoQuote = false;
    if (!quote) {
      const created = await this.autoQuote(tx, {
        organizationId,
        attemptId,
        source: namespace,
        sessionId: session,
        providerDurationSeconds: duration,
      });
      if (created === 'RECONCILIATION_PENDING') {
        await this.upsertReconciliation(tx, {
          organizationId,
          attemptId,
          source: namespace,
          sessionId: session,
          eventKey: key,
          state: String(input.state),
          reasonCode:
            duration === null || duration <= 0
              ? 'missing_or_invalid_duration'
              : 'missing_or_invalid_pricing_snapshot',
          providerDurationSeconds: duration,
        });
        return 'RECONCILIATION_PENDING';
      }
      if (!created) return 'NO_QUOTE';
      quote = created;
      quoteFromAutoQuote = true;
    }
    if (quote.attempt_id !== attemptId) throw new Error('usage_settlement_conflict');

    // Fail closed: legacy-backfill/sentinel executions must never settle, even
    // if a quote/binding exists. Legitimate historical settlements are not
    // marked legacy-backfill/sentinel and remain unaffected.
    const [execution] = await tx.$queryRaw<
      Array<{ blocked: boolean; reservation_ceiling: string | null }>
    >`
      SELECT (
        ce.policy_version = 'legacy-backfill'
        OR ce.actor_user_id = '00000000-0000-0000-0000-000000000000'::uuid
      ) AS blocked,
      ce.per_attempt_minor::text AS reservation_ceiling
      FROM call_attempts ca
      JOIN campaign_executions ce
        ON ce.organization_id = ca.organization_id AND ce.id = ca.execution_id
      WHERE ca.organization_id = ${organizationId}::uuid AND ca.id = ${attemptId}::uuid`;
    if (execution?.blocked) throw new Error('usage_settlement_legacy_execution_blocked');

    // A pre-existing trusted quote may have been created through the internal
    // rating seam. Re-assert the immutable execution reservation here so that
    // no quote path can settle above the amount reserved for this attempt.
    let reservationCeiling: bigint;
    try {
      reservationCeiling = minor(execution?.reservation_ceiling, false);
    } catch {
      await this.upsertReconciliation(tx, {
        organizationId,
        attemptId,
        source: namespace,
        sessionId: session,
        eventKey: key,
        state: String(input.state),
        reasonCode: 'missing_or_invalid_pricing_snapshot',
        providerDurationSeconds: duration,
      });
      return 'RECONCILIATION_PENDING';
    }

    // A different duplicate callback event key must not reuse the same quote.
    const [alreadyCharged] = await tx.$queryRaw<ExistingUsageEvent[]>`
      SELECT organization_id::text, attempt_id::text, source, session_id
      FROM voice_usage_events
      WHERE organization_id = ${organizationId}::uuid AND quote_id = ${quote.id}::uuid`;
    if (alreadyCharged) {
      assertSameUsage(alreadyCharged, organizationId, attemptId, namespace, session);
      // A replay may omit duration evidence (the charge was already made on
      // verified evidence), but evidence that contradicts the charged quote
      // is a conflict and is rejected fail-closed rather than acknowledged.
      if (duration !== null && duration !== quote.billed_seconds) {
        throw new Error('usage_settlement_conflict');
      }
      return 'SETTLED';
    }

    // Provider-duration integrity for a pre-existing quote: the callback must
    // carry verified duration evidence, and it must agree with the quote.
    // A quote created by autoQuote in this call already derives its billed
    // seconds from that same evidence (billing increment 1 is enforced
    // there), so the check is skipped for it. Missing evidence is recorded
    // durably for reconciliation instead of charging on unverified evidence.
    if (!quoteFromAutoQuote) {
      if (duration === null || duration <= 0) {
        await this.upsertReconciliation(tx, {
          organizationId,
          attemptId,
          source: namespace,
          sessionId: session,
          eventKey: key,
          state: String(input.state),
          reasonCode: 'missing_or_invalid_duration',
          providerDurationSeconds: duration,
        });
        return 'RECONCILIATION_PENDING';
      }
      if (duration !== quote.billed_seconds) {
        throw new Error('usage_settlement_conflict');
      }
    }

    const charge = minor(quote.customer_charge_minor, false);
    if (charge > reservationCeiling) {
      await this.upsertReconciliation(tx, {
        organizationId,
        attemptId,
        source: namespace,
        sessionId: session,
        eventKey: key,
        state: String(input.state),
        reasonCode: 'charge_exceeds_reservation',
        providerDurationSeconds: duration,
      });
      return 'RECONCILIATION_PENDING';
    }
    const [balance] = await tx.$queryRaw<BalanceRow[]>`
      SELECT COALESCE(SUM(amount_minor), 0)::text AS balance
      FROM wallet_entries
      WHERE organization_id = ${organizationId}::uuid AND currency = 'UGX'`;
    if (BigInt(balance?.balance ?? '0') - charge < 0n) {
      // Record durably so a later top-up can recover through reconciliation
      // instead of depending solely on the receipt-seeding sweep.
      await this.upsertReconciliation(tx, {
        organizationId,
        attemptId,
        source: namespace,
        sessionId: session,
        eventKey: key,
        state: String(input.state),
        reasonCode: 'insufficient_funds',
        providerDurationSeconds: duration,
      });
      return 'INSUFFICIENT_FUNDS';
    }

    const debitEntryId = randomUUID();
    const eventId = randomUUID();
    await tx.$executeRaw`
      INSERT INTO wallet_entries (organization_id, id, amount_minor, currency, reference, description)
      VALUES (${organizationId}::uuid, ${debitEntryId}::uuid, -${charge.toString()}::bigint,
        'UGX', ${reference}, 'Voice call usage debit')`;
    await tx.$executeRaw`
      INSERT INTO voice_usage_events (
         organization_id, id, attempt_id, source, session_id, receipt_event_key,
         quote_id, debit_entry_id, billed_seconds, rate_per_second_minor, fixed_charge_minor,
         customer_charge_minor, currency, provider_cost_minor, provider_cost_currency,
        pricing_version, state, occurred_at
      )
      VALUES (
         ${organizationId}::uuid, ${eventId}::uuid, ${attemptId}::uuid, ${namespace}, ${session},
         ${key}, ${quote.id}::uuid, ${debitEntryId}::uuid, ${quote.billed_seconds},
         ${quote.rate_per_second_minor}::bigint, ${quote.fixed_charge_minor}::bigint,
         ${quote.customer_charge_minor}::bigint, 'UGX',
        ${quote.provider_cost_minor}::bigint, ${quote.provider_cost_currency},
        ${quote.pricing_version}, 'COMPLETED'::"CallAttemptState", ${at}
      )`;
    // Releases the W6-01 pre-paid-work hold in the same transaction as the
    // financial event. Duplicate callbacks return above and cannot re-release.
    await settleDispatchReservation(tx, organizationId, attemptId);
    await markReconciliationSettled(tx, organizationId, key);
    return 'SETTLED';
  }

  /** Lists pending reconciliation rows due for an automated retry. */
  async dueReconciliations(tx: CallSql, limit = 100): Promise<ReconciliationRow[]> {
    return tx.$queryRaw<ReconciliationRow[]>`
      SELECT r.organization_id::text, r.attempt_id::text, r.source, r.session_id,
             r.receipt_event_key, r.requested_state::text, r.provider_duration_seconds,
             c.occurred_at
      FROM voice_settlement_reconciliations r
      JOIN voice_callback_receipts c
        ON c.source = r.source AND c.event_key = r.receipt_event_key
      WHERE r.status IN ('PENDING', 'RETRYING') AND r.next_run_at <= now()
      ORDER BY r.next_run_at, r.id
      LIMIT ${limit}`;
  }

  /** Retries one reconciliation row idempotently. */
  async reconcile(
    tx: CallSql,
    input: ReconciliationRow,
  ): Promise<UsageSettlementOutcome | 'EXHAUSTED'> {
    const organizationId = uuid(input.organization_id);
    const attemptId = uuid(input.attempt_id);
    const namespace = source(input.source);
    const session = sessionId(input.session_id);
    const key = eventKey(input.receipt_event_key);
    const reference = `voice-usage-reconcile:${organizationId}:${key}`;
    await lock(tx, reference);

    const [current] = await tx.$queryRaw<Array<{ status: string; attempts: number }>>`
      SELECT status, attempts FROM voice_settlement_reconciliations
      WHERE organization_id = ${organizationId}::uuid AND receipt_event_key = ${key}
      FOR UPDATE`;
    if (!current || current.status === 'SETTLED') return 'SETTLED';
    if (current.status === 'EXHAUSTED') return 'EXHAUSTED';

    let outcome: UsageSettlementOutcome;
    try {
      // If a usage event already exists, mark settled.
      const [existing] = await tx.$queryRaw<ExistingUsageEvent[]>`
        SELECT organization_id::text, attempt_id::text, source, session_id
        FROM voice_usage_events
        WHERE organization_id = ${organizationId}::uuid AND receipt_event_key = ${key}`;
      if (existing) {
        assertSameUsage(existing, organizationId, attemptId, namespace, session);
        await markReconciliationSettled(tx, organizationId, key);
        return 'SETTLED';
      }
      outcome = await this.settle(tx, {
        organizationId,
        attemptId,
        source: namespace,
        sessionId: session,
        eventKey: key,
        state: input.requested_state,
        // Reconciliation must retain the original provider callback time. Using
        // the retry time would make the immutable usage event and customer
        // history report when settlement recovered, not when the call occurred.
        occurredAt: input.occurred_at,
        providerDurationSeconds: input.provider_duration_seconds,
      });
    } catch (error) {
      // Known settlement rejections are thrown before any financial write in
      // settle(), so recording the failure on this row in the same
      // transaction is safe and gives conflicting/invalid evidence a durable
      // audit trail with bounded retries instead of an unbounded hot loop.
      // Unknown errors (for example a PostgreSQL failure that aborted the
      // transaction) propagate and leave the row for the next sweep.
      const code = error instanceof Error ? error.message : '';
      if (
        code !== 'usage_settlement_conflict' &&
        code !== 'usage_settlement_legacy_execution_blocked' &&
        code !== 'usage_settlement_invalid_request'
      ) {
        throw error;
      }
      const failedAttempts = (current.attempts ?? 0) + 1;
      if (failedAttempts >= MAX_RECONCILIATION_ATTEMPTS) {
        await tx.$executeRaw`
          UPDATE voice_settlement_reconciliations
          SET status = 'EXHAUSTED', attempts = ${failedAttempts}, updated_at = now(),
              last_error = ${code}, next_run_at = now()
          WHERE organization_id = ${organizationId}::uuid AND receipt_event_key = ${key}`;
        return 'EXHAUSTED';
      }
      await tx.$executeRaw`
        UPDATE voice_settlement_reconciliations
        SET status = 'RETRYING', attempts = ${failedAttempts}, updated_at = now(),
            last_error = ${code},
            next_run_at = now() + make_interval(secs => ${5 * Math.pow(2, Math.min(failedAttempts, 6))})
        WHERE organization_id = ${organizationId}::uuid AND receipt_event_key = ${key}`;
      return 'RECONCILIATION_PENDING';
    }

    if (outcome === 'SETTLED' || outcome === 'UNBILLABLE') {
      await markReconciliationSettled(tx, organizationId, key);
      return outcome;
    }

    const attempts = (current.attempts ?? 0) + 1;
    if (attempts >= MAX_RECONCILIATION_ATTEMPTS) {
      await tx.$executeRaw`
        UPDATE voice_settlement_reconciliations
        SET status = 'EXHAUSTED', attempts = ${attempts}, updated_at = now(),
            last_error = ${outcome}, next_run_at = now()
        WHERE organization_id = ${organizationId}::uuid AND receipt_event_key = ${key}`;
      return 'EXHAUSTED';
    }

    await tx.$executeRaw`
      UPDATE voice_settlement_reconciliations
      SET status = 'RETRYING', attempts = ${attempts}, updated_at = now(),
          last_error = ${outcome},
          next_run_at = now() + make_interval(secs => ${5 * Math.pow(2, Math.min(attempts, 6))})
      WHERE organization_id = ${organizationId}::uuid AND receipt_event_key = ${key}`;
    return outcome;
  }

  /**
   * Seeds reconciliation rows for already-processed COMPLETED callback receipts
   * that have no usage event and no reconciliation row. This supports recovery of
   * receipts processed before reconciliation existed.
   */
  async seedReconciliationsFromReceipts(tx: CallSql, limit = 100): Promise<number> {
    const rows = await tx.$queryRaw<
      Array<{
        organization_id: string;
        attempt_id: string;
        source: string;
        session_id: string;
        event_key: string;
        requested_state: string;
        provider_duration_seconds: number | null;
      }>
    >`
      SELECT b.organization_id::text, b.attempt_id::text, r.source, r.session_id, r.event_key,
             r.requested_state::text, r.provider_duration_seconds
      FROM voice_callback_receipts r
      JOIN voice_callback_bindings b
        ON b.source = r.source AND b.session_id = r.session_id
      LEFT JOIN voice_usage_events e
        ON e.organization_id = b.organization_id AND e.receipt_event_key = r.event_key
      LEFT JOIN voice_settlement_reconciliations sr
        ON sr.organization_id = b.organization_id AND sr.receipt_event_key = r.event_key
      WHERE r.status = 'completed'
        AND r.requested_state = 'COMPLETED'::"CallAttemptState"
        AND e.id IS NULL
        AND sr.id IS NULL
      ORDER BY r.received_at ASC
      LIMIT ${limit}`;
    let count = 0;
    for (const row of rows) {
      await this.upsertReconciliation(tx, {
        organizationId: uuid(row.organization_id),
        attemptId: uuid(row.attempt_id),
        source: source(row.source),
        sessionId: sessionId(row.session_id),
        eventKey: eventKey(row.event_key),
        state: row.requested_state,
        reasonCode:
          row.provider_duration_seconds == null
            ? 'missing_or_invalid_duration'
            : 'missing_or_invalid_pricing_snapshot',
        providerDurationSeconds: providerDurationSeconds(row.provider_duration_seconds),
      });
      count++;
    }
    return count;
  }

  /** Compensating ledger entry plus immutable reversal evidence. */
  async reverse(tx: CallSql, input: UsageReversalInput): Promise<UsageReversalOutcome> {
    const organizationId = uuid(input.organizationId);
    const key = eventKey(input.eventKey);
    const text = reason(input.reason);
    const reference = reversalReference(organizationId, key);
    await lock(tx, reference);

    const [reversal] = await tx.$queryRaw<ReversalRow[]>`
      SELECT r.id::text FROM voice_usage_reversals r
      JOIN voice_usage_events e ON e.organization_id = r.organization_id AND e.id = r.usage_event_id
      WHERE r.organization_id = ${organizationId}::uuid AND e.receipt_event_key = ${key}`;
    if (reversal) return 'ALREADY_REVERSED';

    const [event] = await tx.$queryRaw<ReversalEventRow[]>`
      SELECT id::text, customer_charge_minor::text FROM voice_usage_events
      WHERE organization_id = ${organizationId}::uuid AND receipt_event_key = ${key}`;
    if (!event) return 'NOT_FOUND';

    const creditEntryId = randomUUID();
    const reversalId = randomUUID();
    await tx.$executeRaw`
      INSERT INTO wallet_entries (organization_id, id, amount_minor, currency, reference, description)
      VALUES (${organizationId}::uuid, ${creditEntryId}::uuid, ${event.customer_charge_minor}::bigint,
        'UGX', ${reference}, 'Voice usage reversal')`;
    await tx.$executeRaw`
      INSERT INTO voice_usage_reversals (organization_id, id, usage_event_id, credit_entry_id, reason)
      VALUES (${organizationId}::uuid, ${reversalId}::uuid, ${event.id}::uuid,
        ${creditEntryId}::uuid, ${text})`;
    return 'REVERSED';
  }
}
