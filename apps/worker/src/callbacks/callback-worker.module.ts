import { Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import { createDatabaseClient, type PrismaClient } from '@truevine/database';
import { createBullConnection, startCallbackJobs, type Redis } from '@truevine/queue';
import { CallbackReceipts, type CallDatabase, type CallbackSettlement } from '@truevine/telephony';

import { WorkerConfigModule } from '../config/worker-config.module.js';
import { ObservabilityService } from '../health/observability.service.js';
import { WorkerHealthModule } from '../health/worker-health.module.js';
import { RedisModule } from '../infrastructure/redis.module.js';
import { REDIS_CLIENT } from '../tokens.js';
import { UsageSettlement } from '../usage-settlement/usage-settlement.js';
import { CallbackWorker } from '../callback-worker.js';
import {
  CALLBACK_JOB_RUNNER,
  CALLBACK_RECEIPTS,
  CALLBACK_SETTLEMENT,
  type CallbackJobRunner,
  type CallbackReceiptSource,
  VOICE_CALLBACK_DATABASE_CLIENT,
} from './callback-worker.tokens.js';

/**
 * Opens the separately gated callback database connection. An unset
 * `VOICE_CALLBACK_DATABASE_URL` is the default and disables callback ingress;
 * no receipt is read, enqueued or processed.
 */
export function loadCallbackDatabaseClient(
  env: NodeJS.ProcessEnv = process.env,
): PrismaClient | undefined {
  const url = env['VOICE_CALLBACK_DATABASE_URL']?.trim();
  return url ? createDatabaseClient(url, { log: [] }) : undefined;
}

/**
 * Usage settlement is a billable side effect and is deliberately absent unless
 * charging has been explicitly authorized. Callback state processing still
 * works without it, but no wallet or ledger write can occur.
 */
export function loadCallbackSettlement(
  env: NodeJS.ProcessEnv = process.env,
): UsageSettlement | undefined {
  return env['VOICE_USAGE_BILLING_AUTHORIZED'] === 'true' ? new UsageSettlement() : undefined;
}

/**
 * Records settlement failures before the receipt transaction rolls back.
 *
 * The wrapper must also delegate the reconciliation surface
 * (dueReconciliations / reconcile / seedReconciliationsFromReceipts):
 * CallbackReceipts.processReconciliations() discovers those methods on the
 * settlement object it was constructed with, so a settle-only wrapper would
 * silently disable durable reconciliation in the worker.
 */
function observeSettlement(
  settlement: UsageSettlement,
  observability: ObservabilityService,
): CallbackSettlement & {
  dueReconciliations: UsageSettlement['dueReconciliations'];
  reconcile: UsageSettlement['reconcile'];
  seedReconciliationsFromReceipts: UsageSettlement['seedReconciliationsFromReceipts'];
} {
  const observed = async <T>(operation: () => Promise<T>): Promise<T> => {
    try {
      return await operation();
    } catch (error) {
      observability.recordPaymentFailure();
      throw error;
    }
  };
  return {
    async settle(tx, input) {
      try {
        return await settlement.settle(tx, input);
      } catch (error) {
        observability.recordPaymentFailure();
        // Preserve the fail-closed conflict code so durable receipt outcomes
        // can distinguish rejected conflicting evidence from an outage.
        if (error instanceof Error && error.message === 'usage_settlement_conflict') {
          throw error;
        }
        throw new Error('voice_usage_settlement_unavailable', { cause: error });
      }
    },
    dueReconciliations: (tx, limit) => observed(() => settlement.dueReconciliations(tx, limit)),
    reconcile: (tx, input) => observed(() => settlement.reconcile(tx, input)),
    seedReconciliationsFromReceipts: (tx, limit) =>
      observed(() => settlement.seedReconciliationsFromReceipts(tx, limit)),
  };
}

export function createCallbackReceiptSource(
  client: CallDatabase | undefined,
  settlement: UsageSettlement | undefined,
  observability: ObservabilityService,
): CallbackReceiptSource | undefined {
  if (!client) return undefined;
  const observed = settlement ? observeSettlement(settlement, observability) : undefined;
  return new CallbackReceipts(client, observed ? { settlement: observed } : {});
}

export function createCallbackJobRunner(
  redis: Redis,
  receipts: CallbackReceiptSource | undefined,
  settlement: UsageSettlement | undefined,
  observability: ObservabilityService,
): CallbackJobRunner | undefined {
  if (!receipts) return undefined;

  // Settlement failures are payment failures; other callback processing
  // failures are provider failures. Both paths are reported as observations,
  // never as silently successful work.
  const reportFailure = (): void => {
    if (settlement) observability.recordPaymentFailure();
    else observability.recordProviderFailure();
  };

  return startCallbackJobs(
    createBullConnection(redis),
    async (receiptId) => {
      try {
        await receipts.process(receiptId);
      } catch {
        reportFailure();
        throw new Error('voice_callback_processing_unavailable');
      }
    },
    reportFailure,
  );
}

class CallbackDatabaseLifecycle implements OnApplicationShutdown {
  constructor(
    @Inject(VOICE_CALLBACK_DATABASE_CLIENT)
    private readonly database: PrismaClient | undefined,
  ) {}

  async onApplicationShutdown(): Promise<void> {
    await this.database?.$disconnect();
  }
}

/** Durable callback processing with disabled-by-default financial effects. */
@Module({
  imports: [WorkerConfigModule, RedisModule, WorkerHealthModule],
  providers: [
    {
      provide: VOICE_CALLBACK_DATABASE_CLIENT,
      useFactory: loadCallbackDatabaseClient,
    },
    {
      provide: CALLBACK_SETTLEMENT,
      useFactory: loadCallbackSettlement,
    },
    {
      provide: CALLBACK_RECEIPTS,
      inject: [VOICE_CALLBACK_DATABASE_CLIENT, CALLBACK_SETTLEMENT, ObservabilityService],
      useFactory: createCallbackReceiptSource,
    },
    {
      provide: CALLBACK_JOB_RUNNER,
      inject: [
        REDIS_CLIENT,
        CALLBACK_RECEIPTS,
        CALLBACK_SETTLEMENT,
        ObservabilityService,
      ],
      useFactory: createCallbackJobRunner,
    },
    CallbackWorker,
    CallbackDatabaseLifecycle,
  ],
  exports: [CALLBACK_SETTLEMENT, CALLBACK_RECEIPTS, CALLBACK_JOB_RUNNER, CallbackWorker],
})
export class CallbackWorkerModule {}
