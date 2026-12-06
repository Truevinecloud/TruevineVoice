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

import { AudioModule } from '../audio/audio.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { InfrastructureModule } from '../infrastructure/infrastructure.module.js';
import { ContactsModule } from '../contacts/contacts.module.js';
import { PricingModule } from '../pricing/pricing.module.js';
import { QueueModule } from '../queue/queue.module.js';

import { CampaignsController } from './campaigns.controller.js';
import { CampaignsService } from './campaigns.service.js';
import { CampaignActivationService } from './campaign-activation.service.js';
import { PrismaCampaignStore } from './prisma-campaign.store.js';
import { PrismaCampaignActivationStore } from './prisma-campaign-activation.store.js';
import { CAMPAIGN_STORE, CAMPAIGN_ACTIVATION_STORE, CAMPAIGN_SETTLEMENT } from './tokens.js';
import { VoiceUsageSettlement } from './voice-usage-settlement.js';

@Module({
  // Explicit, even though `InfrastructureModule` is `@Global()`. Relying on a
  // global provider being registered before this module is initialised is an
  // ordering assumption, and it fails in a testing module that overrides the
  // client. Declaring the import states the dependency instead of implying it.
  imports: [AuthModule, InfrastructureModule, ContactsModule, AudioModule, PricingModule, QueueModule],
  controllers: [CampaignsController],
  providers: [
    CampaignsService,
    CampaignActivationService,
    { provide: CAMPAIGN_STORE, useClass: PrismaCampaignStore },
    { provide: CAMPAIGN_ACTIVATION_STORE, useClass: PrismaCampaignActivationStore },
    // W5-01 voice usage settlement: invoked inside the callback receipt
    // transaction. Exported as CAMPAIGN_SETTLEMENT so Africa's Talking callback
    // module can wire it without reaching into campaign internals.
    VoiceUsageSettlement,
    { provide: CAMPAIGN_SETTLEMENT, useExisting: VoiceUsageSettlement },
  ],
  exports: [CampaignsService, CampaignActivationService, CAMPAIGN_SETTLEMENT],
})
export class CampaignsModule {}
