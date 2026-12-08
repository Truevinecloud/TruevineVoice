/**
 * Observability service for the API process.
 *
 * Collects host resource metrics, evaluates them against alert rules, and
 * notifies on state changes. Runs as a NestJS injectable with lifecycle hooks.
 *
 * Queue depth is read through the API's own BullMQ queue client (the same
 * client campaign activation enqueues with, connected to the same Redis
 * queue the worker consumes). Reads are read-only: unavailable depth stays
 * `undefined`/unknown and is never reported as a fabricated zero, while a
 * healthy empty queue reports real zeroes. The worker additionally collects
 * the same queue for its own alerting, but its in-memory state was never
 * visible to this API — which is why the operations dashboard previously
 * showed queue metrics as N/A with a permanent WARNING (W6-05 D6).
 *
 * Monitoring failures never interrupt API availability, authentication, or
 * payment processing. Collection is best-effort.
 */

import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';

import {
  AlertEvaluationService,
  AlertTrackerStore,
  DEFAULT_ALERT_RULES,
  HostResourceCollector,
  PaymentFailureCounter,
  PaymentMetricsCollector,
  PaymentMonitor,
  ProviderFailureCounter,
  StructuredLogNotifierWithDelivery,
  createAlertRulesFromEnv,
  createAlertTrackerStore,
  createResourceMetricStore,
  type ResourceMetricStore,
  createNotificationServiceFromEnv,
  paymentMonitor,
  type MetricCollector,
  type MetricSamplePoint,
} from '@truevine/shared';
import { collectQueueDepth, type ReadOnlyQueue } from '@truevine/queue';

import { APP_CONFIG } from '../config/app-config.module.js';
import type { ApiConfig } from '../config/api.config.js';
import { CAMPAIGN_EXECUTION_QUEUE_CLIENT } from '../campaigns/tokens.js';
import { REDIS_CLIENT } from '../tokens.js';
import type { Redis } from 'ioredis';
import type { Queue } from 'bullmq';

/** Default collection interval: 30 seconds. */
const DEFAULT_COLLECTION_INTERVAL_MS = 30_000;

/**
 * NestJS observability service for the API.
 *
 * Wires together host resources, failure counters, alert evaluation, and
 * structured-log notification with optional webhook/email delivery.
 * Uses Redis-backed tracker store for multi-instance deduplication.
 */
@Injectable()
export class ObservabilityService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(ObservabilityService.name);
  private readonly service: AlertEvaluationService;
  private readonly providerFailures: ProviderFailureCounter;
  private readonly paymentFailures: PaymentFailureCounter;
  private readonly trackerStore: AlertTrackerStore;
  private readonly resourceMetrics: ResourceMetricStore;

  constructor(
    @Inject(APP_CONFIG) private readonly config: ApiConfig,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    @Inject(CAMPAIGN_EXECUTION_QUEUE_CLIENT) private readonly campaignQueue: Queue,
  ) {
    const collectors: MetricCollector[] = [
      new HostResourceCollector(),
      // Queue depth from the API's own BullMQ client (read-only reads via
      // collectQueueDepth), emitting the same unqualified sample names the
      // worker emits so every queue alert rule evaluates against real data.
      // An empty-but-readable queue yields real zeroes; a failed read yields
      // unknown samples, never fabricated zeroes. The oldest-waiting age of
      // an empty queue is genuinely 0 (no waiting job exists), so normalize
      // that one case when the read itself succeeded.
      {
        name: 'queue-metrics',
        collect: async (): Promise<Record<string, MetricSamplePoint>> => {
          try {
            const sample = await collectQueueDepth(
              this.campaignQueue as unknown as ReadOnlyQueue,
            );
            const status = sample.status as MetricSamplePoint['status'];
            const oldestWaitingAgeMs =
              sample.status === 'ok' &&
              sample.waiting === 0 &&
              sample.oldestWaitingAgeMs === undefined
                ? 0
                : sample.oldestWaitingAgeMs;
            return {
              'queue.waiting': { value: sample.waiting, status },
              'queue.active': { value: sample.active, status },
              'queue.delayed': { value: sample.delayed, status },
              'queue.failed': { value: sample.failed, status },
              'queue.oldestWaitingAgeMs': { value: oldestWaitingAgeMs, status },
              'queue.stalled': { value: sample.stalled, status },
              'queue.retried': { value: sample.retried, status },
              'queue.totalRetryAttempts': {
                value: sample.totalRetryAttempts,
                status,
              },
            };
          } catch {
            const unknown = { value: undefined, status: 'unknown' as const };
            return {
              'queue.waiting': unknown,
              'queue.failed': unknown,
              'queue.oldestWaitingAgeMs': unknown,
              'queue.stalled': unknown,
              'queue.retried': unknown,
              'queue.totalRetryAttempts': unknown,
            };
          }
        },
      },
    ];

    this.providerFailures = new ProviderFailureCounter();
    this.paymentFailures = new PaymentFailureCounter();

    // Payment metrics collector (uses singleton payment monitor)
    collectors.push(new PaymentMetricsCollector(paymentMonitor));

    collectors.push({
      name: 'provider-failures',
      collect: async () => ({
        'provider.failures': {
          value: this.providerFailures.snapshot(),
          status: 'ok',
        },
      }),
    });

    collectors.push({
      name: 'payment-failures',
      collect: async () => ({
        'payment.failures': {
          value: this.paymentFailures.snapshot(),
          status: 'ok',
        },
      }),
    });

    // Build notifier: structured log + optional webhook/email delivery
    const notificationService = createNotificationServiceFromEnv();
    const notifier = new StructuredLogNotifierWithDelivery(notificationService);

    // Build Redis-backed tracker store for multi-instance deduplication
    this.trackerStore = createAlertTrackerStore(redis, {
      enabled: config.environment !== 'test',
    });


    this.resourceMetrics = createResourceMetricStore(redis, {
      maxSamples: 20160,
      ttlSeconds: 604800,
    });
    // Build alert rules from environment configuration
    const alertRules = createAlertRulesFromEnv(DEFAULT_ALERT_RULES);

    this.service = new AlertEvaluationService(
      {
        collectionIntervalMs: DEFAULT_COLLECTION_INTERVAL_MS,
        rules: alertRules,
      },
      collectors,
      notifier,
      this.trackerStore,
    );
  }

  /** Current observability state for dashboard consumers. */
  get state() {
    return this.service.state;
  }

  /** Whether the service is currently collecting. */
  get isCollecting(): boolean {
    return this.service.isCollecting;
  }

  /** Records a provider failure observation for alerting. */
  recordProviderFailure(): void {
    this.providerFailures.record();
  }

  /** Records a payment failure observation for alerting. */
  recordPaymentFailure(): void {
    this.paymentFailures.record();
  }

  /** Get the payment monitor for recording payment outcomes. */
  get paymentMonitor(): PaymentMonitor {
    return paymentMonitor;
  }

  async onModuleInit(): Promise<void> {
    await this.service.start();
    this.logger.log(
      `observability started (intervalMs=${DEFAULT_COLLECTION_INTERVAL_MS})`,
    );
  }

  async onModuleDestroy(): Promise<void> {
    await this.service.stop();
    this.logger.log('observability stopped');
  }

  /** Perform one collection cycle on demand (for testing/on-demand checks). */
  async collectOnce() {
    const result = await this.service.collectOnce();
    await this.resourceMetrics.store({
      timestamp: result.timestamp,
      samples: result.samples as Record<string, { value: number | undefined; status: string }>,
    }).catch(() => undefined);
    return result;
  }

  async getResourceHistory(limit = 100, offset = 0) {
    return this.resourceMetrics.getHistory(limit, offset);
  }
}



