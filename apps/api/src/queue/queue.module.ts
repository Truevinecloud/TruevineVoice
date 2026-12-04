/**
 * Queue infrastructure for the API.
 *
 * Creates the BullMQ queue client for campaign execution jobs. The worker
 * consumes from the same queue name, so both sides must agree on the prefix
 * and connection settings.
 */

import { Global, Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import { Queue } from 'bullmq';
import { createRedisClient, createBullConnection, type Redis } from '@truevine/queue';

import { CAMPAIGN_EXECUTION_QUEUE } from '@truevine/queue';
import { APP_CONFIG } from '../config/app-config.module.js';
import type { ApiConfig } from '../config/api.config.js';
import { CAMPAIGN_EXECUTION_QUEUE_CLIENT } from '../campaigns/tokens.js';

class QueueLifecycle implements OnApplicationShutdown {
  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  onApplicationShutdown(): void {
    this.redis.disconnect();
  }
}

const REDIS_CLIENT = Symbol('REDIS_CLIENT');

@Global()
@Module({
  providers: [
    {
      provide: REDIS_CLIENT,
      inject: [APP_CONFIG],
      useFactory: (config: ApiConfig): Redis => createRedisClient(config.redisUrl),
    },
    {
      provide: CAMPAIGN_EXECUTION_QUEUE_CLIENT,
      inject: [REDIS_CLIENT],
      useFactory: (redis: Redis): Queue =>
        new Queue(CAMPAIGN_EXECUTION_QUEUE, {
          ...createBullConnection(redis),
          defaultJobOptions: {
            attempts: 3,
            backoff: { type: 'exponential', delay: 1000 },
            removeOnComplete: 100,
            removeOnFail: 100,
          },
        }),
    },
    QueueLifecycle,
  ],
  exports: [CAMPAIGN_EXECUTION_QUEUE_CLIENT],
})
export class QueueModule {}