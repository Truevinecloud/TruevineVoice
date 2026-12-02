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
import type { Queue } from 'bullmq';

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
  CAMPAIGN_STORE,
} from './tokens.js';
import { REDIS_CLIENT } from '../tokens.js';

@Module({
  // Explicit, even though `InfrastructureModule` is `@Global()`. Relying on a
  // global provider being registered before this module is initialised is an
  // ordering assumption, and it fails in a testing module that overrides the
  // client. Declaring the import states the dependency instead of implying it.
  imports: [AuthModule, InfrastructureModule, ContactsModule, AudioModule, PricingModule],
  controllers: [CampaignsController],
  providers: [
    CampaignsService,
    { provide: CAMPAIGN_STORE, useClass: PrismaCampaignStore },
    CampaignActivationService,
    { provide: CAMPAIGN_ACTIVATION_STORE, useClass: PrismaCampaignActivationStore },
    // Queue producer: one BullMQ client reusing the API's Redis connection.
    {
      provide: CAMPAIGN_EXECUTION_QUEUE_CLIENT,
      useFactory: (redis: Redis) => {
        // Test doubles for REDIS_CLIENT lack the full ioredis surface (notably
        // `duplicate()`), which BullMQ needs for its pub/sub connection. When
        // the injected client is a fake, return a no-op queue instead of
        // letting BullMQ fall back to opening a raw connection to
        // localhost:6379.
        if (typeof (redis as { duplicate?: unknown }).duplicate !== 'function') {
          return { add: async () => ({ id: 'mock' }) } as unknown as Queue;
        }
        return createCampaignExecutionQueue(createBullConnection(redis));
      },
      inject: [REDIS_CLIENT],
    },
  ],
  exports: [CampaignsService, CampaignActivationService],
})
export class CampaignsModule {}
