import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';

import {
  CALLBACK_JOB_RUNNER,
  CALLBACK_RECEIPTS,
  type CallbackJobRunner,
  type CallbackReceiptSource,
} from './callbacks/callback-worker.tokens.js';

/**
 * Scans durable callback receipts and enqueues them for processing.
 *
 * Both collaborators are optional. Every gate is resolved by the composition
 * module, so disabling callback ingress or charging leaves this lifecycle with
 * no database client, no BullMQ queue and no billable side effect.
 */
@Injectable()
export class CallbackWorker implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(CallbackWorker.name);
  private timer?: NodeJS.Timeout;
  private scan?: Promise<void> | undefined;

  constructor(
    @Inject(CALLBACK_JOB_RUNNER) private readonly jobs?: CallbackJobRunner,
    @Inject(CALLBACK_RECEIPTS) private readonly receipts?: CallbackReceiptSource,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.jobs || !this.receipts) {
      this.logger.log('voice callback processing disabled');
      return;
    }

    const dispatch = (): void => {
      if (this.scan) return;
      this.scan = this.receipts!
        .due()
        .then(async (ids) => {
          if (ids.length) await this.jobs!.enqueue(ids);
        })
        .then(async () => {
          await this.receipts!.processReconciliations?.();
        })
        .catch(() => {
          this.logger.warn('voice_callback_job_failed');
        })
        .finally(() => {
          this.scan = undefined;
        });
    };

    this.timer = setInterval(dispatch, 5_000);
    this.timer.unref?.();
    dispatch();
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    try {
      await this.scan;
      await this.jobs?.close();
    } catch {
      this.logger.warn('voice_callback_shutdown_failed');
    }
  }
}
