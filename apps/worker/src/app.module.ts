import { Module } from '@nestjs/common';

import { CallbackWorkerModule } from './callbacks/callback-worker.module.js';
import { CampaignExecutionModule } from './campaigns/campaign-execution.module.js';
import { WorkerConfigModule } from './config/worker-config.module.js';
import { WorkerHealthModule } from './health/worker-health.module.js';
import { DatabaseModule } from './infrastructure/database.module.js';
import { RedisModule } from './infrastructure/redis.module.js';
import { VoiceRuntimeModule } from './voice-providers/voice-runtime.module.js';

/**
 * Root worker module.
 *
 * Commercial processors are registered here, but every billable or provider
 * path remains gated by validated configuration. Campaign execution defaults
 * to `disabled`; callback ingress requires `VOICE_CALLBACK_DATABASE_URL`;
 * usage charging requires `VOICE_USAGE_BILLING_AUTHORIZED=true`. Stored
 * provider configuration is opt-in via `VOICE_RUNTIME_CONFIG_ENABLED` and does
 * not change the production campaign-execution prohibition.
 */
@Module({
  imports: [
    WorkerConfigModule,
    RedisModule,
    DatabaseModule,
    WorkerHealthModule,
    VoiceRuntimeModule,
    CampaignExecutionModule,
    CallbackWorkerModule,
  ],
})
export class AppModule {}
