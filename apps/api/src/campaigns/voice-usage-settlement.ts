import { Injectable } from '@nestjs/common';
import type { CallSql, CallbackSettlement, CallbackSettlementInput, CallbackSettlementOutcome } from '@truevine/telephony';
import { UsageSettlement } from '@truevine/telephony';

/**
 * API-side callback settlement adapter.
 *
 * Delegates to the authoritative UsageSettlement, which creates a trusted quote
 * from the approved tariff snapshot and verified billable duration when needed,
 * then settles the actual charge atomically and idempotently.
 */
@Injectable()
export class VoiceUsageSettlement implements CallbackSettlement {
  private readonly settlement = new UsageSettlement();

  async settle(tx: CallSql, input: CallbackSettlementInput): Promise<CallbackSettlementOutcome> {
    return this.settlement.settle(tx, {
      organizationId: input.organizationId,
      attemptId: input.attemptId,
      source: input.source,
      sessionId: input.sessionId,
      eventKey: input.eventKey,
      state: input.state,
      occurredAt: input.occurredAt,
      // Verified provider-duration evidence must reach settlement intact;
      // dropping it would force every API-side callback into reconciliation.
      providerDurationSeconds: input.providerDurationSeconds ?? null,
    });
  }
}
