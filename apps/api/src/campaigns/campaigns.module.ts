/**
 * Campaign feature module.
 *
 * Exports the service, not the store. Controllers in other modules that need
 * to know what a campaign is call `CampaignsService`; they never import a
 * persistence implementation (AGENTS.md 3).
 *
 * RBAC-003: this module is what gives `CAMPAIGN_MANAGER` real work to do. The
 * permission checks themselves live on the routes (`campaign:*` in
 * `campaigns.controller.ts`) and are enforced by `OrganizationGuard` from
 * `AuthModule` - this module adds no inline checks and none are needed.
 */

import { Module } from '@nestjs/common';
import { createBullConnection, createCampaignExecutionQueue, type Redis } from '@truevine/queue';

import { PricingModule } from '../pricing/pricing.module.js';
import { AudioModule } from '../audio/audio.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { InfrastructureModule } from '../infrastructure/infrastructure.module.js';
import { ContactsModule } from '../contacts/contacts.module.js';

import { CampaignsController } from './campaigns.controller.js';
import { CampaignsService } from './campaigns.service.js';
import { CampaignActivationService } from './campaign-activation.service.js';
import { PrismaCampaignActivationStore } from './campaign-activation.store.js';
import { PrismaCampaignStore } from './prisma-campaign.store.js';
import {
  CAMPAIGN_ACTIVATION_STORE,
  CAMPAIGN_EXECUTION_QUEUE_CLIENT,
  CAMPAIGN_SETTLEMENT,
  CAMPAIGN_STORE,
} from './tokens.js';
import { REDIS_CLIENT } from '../tokens.js';
import { VoiceUsageSettlement } from './voice-usage-settlement.js';

@Module({
  imports: [AuthModule, InfrastructureModule, ContactsModule, AudioModule, PricingModule],
  controllers: [CampaignsController],
  providers: [
    CampaignsService,
    { provide: CAMPAIGN_STORE, useClass: PrismaCampaignStore },
    CampaignActivationService,
    { provide: CAMPAIGN_ACTIVATION_STORE, useClass: PrismaCampaignActivationStore },
    // Queue producer: one BullMQ client reusing the API's Redis connection.
    // Production always creates a real queue; tests override this provider.
    {
      provide: CAMPAIGN_EXECUTION_QUEUE_CLIENT,
      useFactory: (redis: Redis) => createCampaignExecutionQueue(createBullConnection(redis)),
      inject: [REDIS_CLIENT],
    },
    // W5-01 voice usage settlement: invoked inside the callback receipt
    // transaction. Exported as CAMPAIGN_SETTLEMENT so Africa's Talking callback
    // module can wire it without reaching into campaign internals.
    VoiceUsageSettlement,
    { provide: CAMPAIGN_SETTLEMENT, useExisting: VoiceUsageSettlement },
  ],
  exports: [CampaignsService, CampaignActivationService, CAMPAIGN_SETTLEMENT],
})
export class CampaignsModule {}
