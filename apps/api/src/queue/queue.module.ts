/**
 * Queue infrastructure for the API.
 *
 * Creates the BullMQ queue client for campaign execution jobs. The worker
 * consumes from the same queue name, so both sides must agree on the prefix
 * and connection settings.
 */

import { Global, Module } from '@nestjs/common';
import { Queue } from 'bullmq';
import type { QueueOptions } from 'bullmq';
import { createBullConnectionOptions } from '@truevine/queue';

import { CAMPAIGN_EXECUTION_QUEUE } from '@truevine/queue';
import { InfrastructureModule } from '../infrastructure/infrastructure.module.js';
import { APP_CONFIG } from '../config/app-config.module.js';
import type { ApiConfig } from '../config/api.config.js';
import { CAMPAIGN_EXECUTION_QUEUE_CLIENT } from '../campaigns/tokens.js';

@Global()
@Module({
  imports: [InfrastructureModule],
  providers: [
    {
      provide: CAMPAIGN_EXECUTION_QUEUE_CLIENT,
      inject: [APP_CONFIG],
      useFactory: (config: ApiConfig): Queue =>
        new Queue(CAMPAIGN_EXECUTION_QUEUE, {
          ...createBullConnectionOptions(config.redisUrl),
          defaultJobOptions: {
            attempts: 3,
            backoff: { type: 'exponential', delay: 1000 },
            removeOnComplete: 100,
            removeOnFail: 100,
          },
        } as QueueOptions),
    },
  ],
  exports: [CAMPAIGN_EXECUTION_QUEUE_CLIENT],
})
export class QueueModule {}