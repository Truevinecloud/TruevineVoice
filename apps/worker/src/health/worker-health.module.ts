import { Module } from '@nestjs/common';

import { ProviderMonitorRegistry } from '@truevine/shared';
import { QueueMetricsService } from './queue-metrics.service.js';
import { WorkerReadinessService } from './worker-readiness.service.js';
import { ObservabilityService } from './observability.service.js';
import { VoiceRuntimeModule } from '../voice-providers/voice-runtime.module.js';

/**
 * Readiness reporting for the worker process.
 *
 * Includes queue depth monitoring via read-only BullMQ Queue connections
 * and observability collection (metrics, alert evaluation, notification).
 */
@Module({
  imports: [VoiceRuntimeModule],
  providers: [
    WorkerReadinessService,
    QueueMetricsService,
    ObservabilityService,
    ProviderMonitorRegistry,
  ],
  exports: [WorkerReadinessService, QueueMetricsService, ObservabilityService, ProviderMonitorRegistry],
})
export class WorkerHealthModule {}
