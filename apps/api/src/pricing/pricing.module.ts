/**
 * Pricing feature module.
 *
 * Provides the `PRICING_RESOLVER` implementation that looks up approved
 * tariffs from the database. Production activation remains fail-closed:
 * without an approved tariff, `resolve()` returns `null` and activation is
 * refused.
 */

import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module.js';

import { DatabasePricingResolver } from './pricing-resolver.service.js';
import { PrismaVoiceTariffStore } from './voice-tariff.store.js';
import { VoiceTariffService } from './voice-tariff.service.js';
import { TariffController } from './tariff.controller.js';
import { PRICING_RESOLVER, VOICE_TARIFF_STORE } from '../tokens.js';

@Module({
  imports: [AuthModule],
  controllers: [TariffController],
  providers: [
    VoiceTariffService,
    { provide: PrismaVoiceTariffStore, useClass: PrismaVoiceTariffStore },
    { provide: VOICE_TARIFF_STORE, useExisting: PrismaVoiceTariffStore },
    DatabasePricingResolver,
    {
      provide: PRICING_RESOLVER,
      useExisting: DatabasePricingResolver,
    },
  ],
  exports: [VoiceTariffService, PrismaVoiceTariffStore, DatabasePricingResolver, PRICING_RESOLVER, VOICE_TARIFF_STORE],
})
export class PricingModule {}