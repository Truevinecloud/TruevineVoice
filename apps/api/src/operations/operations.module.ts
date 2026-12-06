import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module.js';
import { HealthModule } from '../health/health.module.js';
import { InfrastructureModule } from '../infrastructure/infrastructure.module.js';
import { ObservabilityModule } from '../observability/observability.module.js';
import { VoiceProvidersModule } from '../voice-providers/voice-providers.module.js';
import { OperationsController } from './operations.controller.js';
import { OperationsService } from './operations.service.js';
import { PilotMetricsReportService } from './pilot-metrics-report.service.js';
import { PrismaOperationsStore } from './prisma-operations.store.js';
import { OPERATIONS_STORE } from './tokens.js';

@Module({
  imports: [AuthModule, HealthModule, InfrastructureModule, ObservabilityModule, VoiceProvidersModule],
  controllers: [OperationsController],
  providers: [
    OperationsService,
    PilotMetricsReportService,
    { provide: OPERATIONS_STORE, useClass: PrismaOperationsStore },
  ],
})
export class OperationsModule {}
