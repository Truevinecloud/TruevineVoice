/**
 * Observability service for the API process.
 *
 * Collects host resource metrics, evaluates them against alert rules, and
 * notifies on state changes. Runs as a NestJS injectable with lifecycle hooks.
 *
 * The API process does not have direct BullMQ access, so queue depth metrics
 * are not collected here (they are collected by the worker). Host resource
 * metrics, provider metrics, and payment metrics are collected locally.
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
  createNotificationServiceFromEnv,
  paymentMonitor,
  type MetricCollector,
  type StructuredLogger,
} from '@truevine/shared';

import { APP_CONFIG } from '../config/app-config.module.js';
import type { ApiConfig } from '../config/api.config.js';
import { REDIS_CLIENT } from '../tokens.js';
import type { Redis } from 'ioredis';

/** Default collection interval: 30 seconds. */
const DEFAULT_COLLECTION_INTERVAL_MS = 30_000;

/**
 * Adapts NestJS Logger to the StructuredLogger interface.
 * NestJS Logger uses (message, context?) while StructuredLogger uses (message, fields?).
 */
function createNestLoggerAdapter(nestLogger: Logger): StructuredLogger {
  return {
    log(message: string, fields?: Record<string, unknown>) {
      nestLogger.log(message, fields ? JSON.stringify(fields) : undefined);
    },
    warn(message: string, fields?: Record<string, unknown>) {
      nestLogger.warn(message, fields ? JSON.stringify(fields) : undefined);
    },
    error(message: string, fields?: Record<string, unknown>) {
      nestLogger.error(message, fields ? JSON.stringify(fields) : undefined);
    },
  };
}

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
  private readonly structuredLogger: StructuredLogger;
  private readonly service: AlertEvaluationService;
  private readonly providerFailures: ProviderFailureCounter;
  private readonly paymentFailures: PaymentFailureCounter;
  private readonly trackerStore: AlertTrackerStore;

  constructor(
    @Inject(APP_CONFIG) private readonly config: ApiConfig,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
  ) {
    const collectors: MetricCollector[] = [
      new HostResourceCollector(),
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

    // Create logger adapter for shared package
    this.structuredLogger = createNestLoggerAdapter(this.logger);

    // Build notifier: structured log + optional webhook/email delivery
    const notificationService = createNotificationServiceFromEnv(this.structuredLogger);
    const notifier = new StructuredLogNotifierWithDelivery(notificationService);

    // Build Redis-backed tracker store for multi-instance deduplication
    this.trackerStore = createAlertTrackerStore(redis, {
      enabled: config.environment !== 'test',
      logger: this.structuredLogger,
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
    return this.service.collectOnce();
  }
}
