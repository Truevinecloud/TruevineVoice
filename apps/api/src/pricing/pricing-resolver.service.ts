/**
 * Pricing resolver for campaign activation and preflight.
 *
 * Combines the approved tariff, wallet balance and spending cap into a
 * `RatedCampaign`. Returns `null` when no approved tariff exists, making
 * activation fail closed (AGENTS.md: no approved tariff = blocked).
 */

import { Inject, Injectable } from '@nestjs/common';

import type { CampaignPricing } from '@truevine/pricing';
import { summarizeCampaignPricing } from '@truevine/pricing';

import { PrismaVoiceTariffStore } from './voice-tariff.store.js';
import { VoiceTariffService } from './voice-tariff.service.js';
import type { VoiceTariffStore } from './voice-tariff.service.js';

export interface PricingResolver {
  resolve(
    organizationId: string,
    recipientCount?: number,
  ): Promise<CampaignPricing | null>;
}

@Injectable()
export class DatabasePricingResolver implements PricingResolver {
  constructor(
    private readonly tariff: VoiceTariffService,
    @Inject(PrismaVoiceTariffStore) private readonly store: VoiceTariffStore,
  ) {}

  async resolve(
    organizationId: string,
    recipientCount: number = 0,
  ): Promise<CampaignPricing | null> {
    const now = new Date();
    const approved = await this.tariff.findApprovedTariff(organizationId, now);
    if (!approved) return null;

    const [wallet, spendingCap] = await Promise.all([
      this.store.findWalletBalance(organizationId),
      this.store.findSpendingCap(organizationId),
    ]);

    const estimated = this.tariff.estimateCampaignCost(approved, recipientCount);
    const cap = spendingCap ?? 0n;

    return summarizeCampaignPricing(
      {
        version: approved.id,
        expiresAt: approved.effectiveUntil ?? new Date('2099-12-31T23:59:59Z'),
        currency: approved.currency,
        charges: [{ label: 'voice', amountMinor: estimated.amountMinor, currency: approved.currency }],
        wallet: { currency: 'UGX', amountMinor: wallet },
        spendingCap: { currency: 'UGX', amountMinor: cap },
      },
      now,
    );
  }
}
