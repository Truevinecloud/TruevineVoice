import { Module } from '@nestjs/common';
import { CallbackReceipts, type CallDatabase, type CallbackSettlement } from '@truevine/telephony';

import { CampaignsModule } from '../campaigns/campaigns.module.js';
import { CAMPAIGN_SETTLEMENT } from '../campaigns/tokens.js';
import { InfrastructureModule } from '../infrastructure/infrastructure.module.js';
import { DATABASE_CLIENT } from '../tokens.js';
import {
  AfricaTalkingCallbackController,
  callbackApiKeyFromEnv,
} from './africa-talking-callback.controller.js';

/**
 * Africa's Talking callback intake.
 *
 * The route is registered with fail-closed verification: a missing, blank or
 * short `AT_CALLBACK_API_KEY` leaves the controller rejecting every callback.
 * Voice usage settlement is wired via CampaignsModule's exported
 * `CAMPAIGN_SETTLEMENT`: settlement runs inside the receipt transaction, so a
 * settlement failure rolls back call state too.
 */
@Module({
  imports: [InfrastructureModule, CampaignsModule],
  providers: [
    {
      provide: 'AT_CALLBACK_API_KEY',
      useFactory: () => callbackApiKeyFromEnv(process.env['AT_CALLBACK_API_KEY']),
    },
    {
      provide: CallbackReceipts,
      inject: [DATABASE_CLIENT, CAMPAIGN_SETTLEMENT],
      useFactory: (database: CallDatabase, settlement: CallbackSettlement) =>
        new CallbackReceipts(database, { settlement }),
    },
    AfricaTalkingCallbackController,
  ],
  controllers: [AfricaTalkingCallbackController],
  exports: [CallbackReceipts],
})
export class AfricaTalkingCallbackModule {}
