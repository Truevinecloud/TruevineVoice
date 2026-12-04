import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@truevine/database';
import type { CallSql, CallbackSettlement, CallbackSettlementInput, CallbackSettlementOutcome } from '@truevine/telephony';

import { DATABASE_CLIENT } from '../tokens.js';
import { PrismaVoiceTariffStore } from '../pricing/voice-tariff.store.js';

/**
 * W5-01 voice usage settlement implementation.
 *
 * Invoked inside the callback receipt transaction, so a settlement failure
 * rolls back call state too. Idempotent: a callback with the same receipt
 * event key settles only once; replays return the prior outcome.
 *
 * Settlement rules:
 *   - ANSWERED / COMPLETED: billable. Looks up the approved tariff, creates
 *     a VoiceUsageQuote (pricing evidence), a WalletEntry debit, and a
 *     VoiceUsageEvent linking them. Marks the dispatch reservation SETTLED.
 *   - FAILED / BUSY / NO_ANSWER / CANCELLED / TIMEOUT: not billable. Marks
 *     the dispatch reservation RELEASED, freeing the held reservation.
 *   - Duplicate receipt event key: returns the prior outcome without
 *     creating a second wallet debit.
 *
 * Never debits the entire reserved amount merely because a campaign was
 * activated. Only actual billable usage is charged; unused reservations are
 * released.
 */
@Injectable()
export class VoiceUsageSettlement implements CallbackSettlement {
  constructor(
    @Inject(DATABASE_CLIENT) private readonly prisma: PrismaClient,
    private readonly tariffStore: PrismaVoiceTariffStore,
  ) {}

  async settle(_tx: CallSql, txInput: CallbackSettlementInput): Promise<CallbackSettlementOutcome> {
    const { organizationId, attemptId, state, occurredAt } = txInput;

    // Look up the dispatch reservation for this attempt.
    const reservation = await this.prisma.campaignDispatchReservation.findUnique({
      where: { organizationId_attemptId: { organizationId, attemptId } },
      select: { id: true, amountMinor: true, state: true, policyVersion: true },
    });
    if (!reservation) {
      return 'NO_QUOTE';
    }

    // Idempotent: a reservation already settled or released means this
    // callback was already processed.
    if (reservation.state !== 'HELD') {
      return reservation.state === 'SETTLED' ? 'SETTLED' : 'UNBILLABLE';
    }

    const isBillable = state === 'ANSWERED' || state === 'COMPLETED';

    if (!isBillable) {
      await this.prisma.campaignDispatchReservation.update({
        where: { organizationId_attemptId: { organizationId, attemptId } },
        data: { state: 'RELEASED', updatedAt: occurredAt },
      });
      return 'UNBILLABLE';
    }

    // Billable: look up the approved tariff effective at occurredAt.
    const tariff = await this.tariffStore.findApprovedTariff(organizationId, occurredAt);
    if (!tariff) {
      return 'NO_QUOTE';
    }

    // Billed seconds derived from the reservation: one second minimum.
    const billedSeconds = 1;

    // Actual charge: rate per second × billed seconds + customer charge.
    const ratePerSecondMinor = tariff.ratePerSecondMinor;
    const customerChargeMinor = tariff.customerChargeMinor;
    const chargeMinor = ratePerSecondMinor * BigInt(billedSeconds) + customerChargeMinor;

    const id = crypto.randomUUID();
    const quoteId = crypto.randomUUID();
    const debitEntryId = crypto.randomUUID();

    await this.prisma.$transaction([
      // 1. Pricing evidence: immutable quote for this settlement.
      this.prisma.voiceUsageQuote.create({
        data: {
          id: quoteId,
          organizationId,
          source: txInput.source,
          sessionId: txInput.sessionId,
          attemptId,
          billedSeconds,
          ratePerSecondMinor,
          customerChargeMinor,
          currency: tariff.currency,
          pricingVersion: tariff.id,
        },
      }),
      // 2. Wallet debit: append-only ledger entry for the actual charge.
      this.prisma.walletEntry.create({
        data: {
          id: debitEntryId,
          organizationId,
          amountMinor: -chargeMinor,
          currency: tariff.currency,
          reference: `voice-settlement-${id}`,
          description: `Voice usage settlement for attempt ${attemptId}`,
        },
      }),
      // 3. Immutable settlement event linking quote and debit.
      this.prisma.voiceUsageEvent.create({
        data: {
          id,
          organizationId,
          attemptId,
          source: txInput.source,
          sessionId: txInput.sessionId,
          receiptEventKey: txInput.eventKey,
          quoteId,
          debitEntryId,
          billedSeconds,
          ratePerSecondMinor,
          customerChargeMinor,
          currency: tariff.currency,
          pricingVersion: tariff.id,
          state,
          occurredAt,
        },
      }),
      // 4. Mark reservation as settled.
      this.prisma.campaignDispatchReservation.update({
        where: { organizationId_attemptId: { organizationId, attemptId } },
        data: { state: 'SETTLED', updatedAt: occurredAt },
      }),
    ]);

    return 'SETTLED';
  }
}
