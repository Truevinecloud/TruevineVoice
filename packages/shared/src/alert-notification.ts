/**
 * Alert notification delivery system.
 *
 * Supports multiple notification channels (webhook, email) with configurable
 * destinations, delivery failure handling, retry logic, and recovery notifications.
 * Framework-agnostic: no NestJS, no HTTP framework, no provider SDK.
 */

import { createHmac } from 'node:crypto';
import type { AlertEvaluation, AlertNotifier } from './alert.js';
import type { StructuredLogger } from './logging.js';
import { consoleStructuredLogger } from './logging.js';
import type { AlertTrackerStore } from './alert-tracker-store.js';
import type { AlertSeverity } from './metrics.js';
import {
  buildLogEntry,
  generateCorrelationId,
  redactRecord,
  serializeLogEntry,
} from './logging.js';

/** Notification destination types. */
export type NotificationChannel = 'webhook' | 'email';

/** Base configuration for a notification destination. */
export interface NotificationDestinationBase {
  readonly name: string;
  readonly channel: NotificationChannel;
  /** Minimum severity to notify. 'ok' means notify on all. */
  readonly minSeverity: AlertSeverity;
  /** Whether this destination is enabled. */
  readonly enabled: boolean;
}

/** Webhook notification destination. */
export interface WebhookDestination extends NotificationDestinationBase {
  readonly channel: 'webhook';
  readonly url: string;
  /** HTTP headers to include. */
  readonly headers?: Readonly<Record<string, string>>;
  /** Timeout in milliseconds. */
  readonly timeoutMs?: number;
  /** Retry configuration. */
  readonly retry?: {
    readonly attempts: number;
    readonly backoffMs: number;
  };
  /** HMAC secret for signing payloads. If provided, adds X-Alert-Signature header. */
  readonly hmacSecret?: string;
}

/** Email notification destination (requires external email service). */
export interface EmailDestination extends NotificationDestinationBase {
  readonly channel: 'email';
  readonly to: readonly string[];
  readonly from?: string;
  /** Template variables available: ruleName, severity, state, value, threshold, metric, timestamp */
  readonly subjectTemplate?: string;
  readonly bodyTemplate?: string;
}

/** Union of all destination types. */
export type NotificationDestination = WebhookDestination | EmailDestination;

/** Configuration for the notification service. */
export interface NotificationServiceConfig {
  readonly destinations: Readonly<NotificationDestination[]>;
  /** Default timeout for webhook deliveries. */
  readonly defaultWebhookTimeoutMs: number;
  /** Default retry attempts for webhook deliveries. */
  readonly defaultWebhookRetries: number;
  /** Default retry backoff base (exponential). */
  readonly defaultWebhookBackoffMs: number;
}

/** Result of a notification delivery attempt. */
export interface DeliveryResult {
  readonly destinationName: string;
  readonly success: boolean;
  readonly error?: string;
  readonly attempts: number;
  readonly latencyMs: number;
  readonly timestamp: string;
}

/** Notification service for alert delivery. */
export class NotificationService implements AlertNotifier {
  readonly name = 'notification-service';
  private readonly config: NotificationServiceConfig;
  private readonly logger: StructuredLogger;

  constructor(config: NotificationServiceConfig, logger?: StructuredLogger) {
    this.config = config;
    this.logger = logger ?? consoleStructuredLogger;
  }

  private log(
    level: 'log' | 'error',
    message: string,
    fields: Record<string, unknown>,
  ): void {
    if (level === 'error') {
      this.logger.error(message, fields);
    } else {
      this.logger.log(message, fields);
    }
  }

  /** Get enabled destinations that match the severity. */
  private getMatchingDestinations(severity: AlertSeverity): NotificationDestination[] {
    const severityOrder: AlertSeverity[] = ['ok', 'warning', 'critical'];
    const minIndex = severityOrder.indexOf(severity);
    return this.config.destinations.filter(
      (d) => d.enabled && severityOrder.indexOf(d.minSeverity) <= minIndex,
    );
  }

  /** Deliver an alert evaluation to all matching destinations. */
  async notify(evaluation: AlertEvaluation): Promise<void> {
    // Recovery events have an `ok` current severity, but must still be sent to
    // destinations that were eligible for the alert that recovered.
    const routingSeverity =
      evaluation.state === 'recovering'
        ? evaluation.previousSeverity ?? evaluation.severity
        : evaluation.severity;
    const destinations = this.getMatchingDestinations(routingSeverity);
    if (destinations.length === 0) {
      return;
    }

    const correlationId = generateCorrelationId();
    const payload = this.buildPayload(evaluation, correlationId);

    // Fire all deliveries in parallel, collect results
    const results = await Promise.allSettled(
      destinations.map((dest) => this.deliverToDestination(dest, payload)),
    );

    // Log results without echoing destination URLs or provider error text.
    for (const [index, result] of results.entries()) {
      const destination = destinations[index];
      if (!destination) continue;
      if (result.status === 'fulfilled') {
        const delivery = result.value;
        if (delivery.success) {
          this.log('log', `Alert notification delivered to ${destination.name}`, {
            event: 'alert_notification',
            outcome: 'delivered',
            severity: evaluation.severity,
            latencyMs: delivery.latencyMs,
          });
        } else {
          this.log(
            'error',
            `Alert notification failed to ${destination.name} after ${delivery.attempts} attempts`,
            {
              event: 'alert_notification',
              outcome: 'delivery_failed',
              severity: evaluation.severity,
              reason: 'delivery_failed',
              latencyMs: delivery.latencyMs,
            },
          );
        }
      } else {
        this.log('error', `Alert notification threw for ${destination.name}`, {
          event: 'alert_notification',
          outcome: 'delivery_threw',
          severity: evaluation.severity,
          reason: result.reason instanceof Error ? result.reason.name : 'unknown_error',
        });
      }
    }
  }

  /** Build the notification payload with sensitive data redacted. */
  private buildPayload(evaluation: AlertEvaluation, correlationId: string) {
    const rawPayload = {
      event: 'alert_evaluation',
      correlationId,
      timestamp: new Date().toISOString(),
      ruleName: evaluation.ruleName,
      severity: evaluation.severity,
      state: evaluation.state,
      metric: evaluation.metricKey ?? evaluation.ruleName,
      value: evaluation.value,
      threshold: evaluation.threshold,
      breached: evaluation.breached,
      consecutiveBreaches: evaluation.consecutiveBreaches,
      suppressed: evaluation.suppressed,
      reason: evaluation.reason,
      previousSeverity: evaluation.previousSeverity,
      resolutionInfo: evaluation.resolutionInfo,
    };
    // Redact any sensitive fields that might have leaked into the evaluation
    return redactRecord(rawPayload);
  }

  /** Deliver to a single destination with retry logic. */
  private async deliverToDestination(
    destination: NotificationDestination,
    payload: Record<string, unknown>,
  ): Promise<DeliveryResult> {
    const startTime = Date.now();

    if (destination.channel === 'webhook') {
      return this.deliverWebhook(destination as WebhookDestination, payload, startTime);
    }

    // Email delivery would integrate with an email service (e.g., SendGrid, AWS SES)
    // For now, log that email delivery is not configured
    return {
      destinationName: destination.name,
      success: false,
      error: 'Email delivery not implemented - requires external email service integration',
      attempts: 0,
      latencyMs: Date.now() - startTime,
      timestamp: new Date().toISOString(),
    };
  }

  /** Deliver via webhook with retry and proper HMAC signing. */
  private async deliverWebhook(
    destination: WebhookDestination,
    payload: Record<string, unknown>,
    startTime: number,
  ): Promise<DeliveryResult> {
    const timeoutMs = destination.timeoutMs ?? this.config.defaultWebhookTimeoutMs;
    const maxRetries = destination.retry?.attempts ?? this.config.defaultWebhookRetries;
    const baseBackoff = destination.retry?.backoffMs ?? this.config.defaultWebhookBackoffMs;

    let lastError: string | undefined;
    let totalAttempts = 0;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      totalAttempts = attempt + 1;
      let timeoutId: ReturnType<typeof setTimeout> | undefined;

      try {
        const controller = new AbortController();
        timeoutId = setTimeout(() => controller.abort(), timeoutMs);

        // Build headers with HMAC signature if secret provided
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          'User-Agent': 'TruevineVoice-Alerts/1.0',
          ...destination.headers,
        };

        const body = JSON.stringify(payload);
        if (destination.hmacSecret) {
          const signature = createHmac('sha256', destination.hmacSecret)
            .update(body)
            .digest('hex');
          headers['X-Alert-Signature'] = `sha256=${signature}`;
        }

        const response = await fetch(destination.url, {
          method: 'POST',
          headers,
          body,
          signal: controller.signal,
        });

        if (timeoutId) clearTimeout(timeoutId);

        if (response.ok) {
          return {
            destinationName: destination.name,
            success: true,
            attempts: totalAttempts,
            latencyMs: Date.now() - startTime,
            timestamp: new Date().toISOString(),
          };
        }

        lastError = `HTTP ${response.status}: ${response.statusText}`;
        // Don't retry on 4xx (client errors)
        if (response.status >= 400 && response.status < 500) {
          break;
        }
      } catch (error) {
        if (timeoutId) clearTimeout(timeoutId);
        lastError = error instanceof Error ? error.message : String(error);
        // AbortError from timeout
        if (error instanceof Error && error.name === 'AbortError') {
          lastError = `Timeout after ${timeoutMs}ms`;
        }
      }

      // Exponential backoff before retry
      if (attempt < maxRetries) {
        const backoffMs = baseBackoff * Math.pow(2, attempt);
        await new Promise((resolve) => setTimeout(resolve, backoffMs));
      }
    }

    return {
      destinationName: destination.name,
      success: false,
      error: lastError,
      attempts: totalAttempts,
      latencyMs: Date.now() - startTime,
      timestamp: new Date().toISOString(),
    };
  }
}

/**
 * Creates a notification service from environment variables.
 *
 * Expected env vars:
 * - ALERT_WEBHOOK_URL / OBSERVABILITY_WEBHOOK_URL: Webhook URL for critical alerts
 * - ALERT_WEBHOOK_WARNING_URL / OBSERVABILITY_WEBHOOK_WARNING_URL: Webhook URL for warning alerts
 * - ALERT_WEBHOOK_HMAC_SECRET / OBSERVABILITY_WEBHOOK_SECRET: HMAC secret
 * - ALERT_EMAIL_TO / OBSERVABILITY_EMAIL_TO: Comma-separated email addresses
 * - ALERT_EMAIL_FROM / OBSERVABILITY_EMAIL_FROM: Sender email
 */
export function createNotificationServiceFromEnv(
  trackerStore?: AlertTrackerStore,
  logger?: StructuredLogger,
): NotificationService {
  const destinations: NotificationDestination[] = [];

  // Critical webhook
  const criticalWebhookUrl =
    process.env['ALERT_WEBHOOK_URL'] ?? process.env['OBSERVABILITY_WEBHOOK_URL'];
  const hmacSecret =
    process.env['ALERT_WEBHOOK_HMAC_SECRET'] ?? process.env['OBSERVABILITY_WEBHOOK_SECRET'];
  if (criticalWebhookUrl) {
    destinations.push({
      name: 'critical-webhook',
      channel: 'webhook',
      url: criticalWebhookUrl,
      minSeverity: 'critical',
      enabled: true,
      hmacSecret,
    });
  }

  // Warning webhook (separate or same URL - both get registered)
  const warningWebhookUrl =
    process.env['ALERT_WEBHOOK_WARNING_URL'] ??
    process.env['OBSERVABILITY_WEBHOOK_WARNING_URL'];
  if (warningWebhookUrl) {
    destinations.push({
      name: 'warning-webhook',
      channel: 'webhook',
      url: warningWebhookUrl,
      minSeverity: 'warning',
      enabled: true,
      hmacSecret,
    });
  } else if (criticalWebhookUrl) {
    // If no separate warning URL, still register the critical URL for warnings
    // so both severities can be delivered to the same endpoint
    destinations.push({
      name: 'warning-webhook',
      channel: 'webhook',
      url: criticalWebhookUrl,
      minSeverity: 'warning',
      enabled: true,
      hmacSecret,
    });
  }

  // Email (placeholder - requires integration)
  const emailTo = process.env['ALERT_EMAIL_TO'] ?? process.env['OBSERVABILITY_EMAIL_TO'];
  if (emailTo) {
    destinations.push({
      name: 'email-alerts',
      channel: 'email',
      to: emailTo.split(',').map((e) => e.trim()),
      from: process.env['ALERT_EMAIL_FROM'] ?? process.env['OBSERVABILITY_EMAIL_FROM'],
      minSeverity: 'warning',
      enabled: false, // Disabled until email service integrated
    });
  }

  // Deduplicate destinations by URL: same URL means same endpoint, so
  // register only one destination per unique URL regardless of severity.
  // Severity routing is handled by the destination's minSeverity field.
  const seenUrls = new Set<string>();
  const deduplicatedDestinations: NotificationDestination[] = [];
  for (const dest of destinations) {
    if (dest.channel === 'webhook') {
      const url = (dest as WebhookDestination).url;
      if (seenUrls.has(url)) {
        // Merge severity: take the lowest minSeverity so nothing is lost
        const existing = deduplicatedDestinations.find(
          (d) => d.channel === 'webhook' && (d as WebhookDestination).url === url,
        );
        if (existing) {
          const severityOrder: AlertSeverity[] = ['ok', 'warning', 'critical'];
          const existingIdx = severityOrder.indexOf(existing.minSeverity);
          const newIdx = severityOrder.indexOf(dest.minSeverity);
          if (newIdx < existingIdx) {
            (existing as { minSeverity: AlertSeverity }).minSeverity = dest.minSeverity;
          }
        }
        continue;
      }
      seenUrls.add(url);
    }
    deduplicatedDestinations.push(dest);
  }

  return new NotificationService(
    {
      destinations: deduplicatedDestinations,
      defaultWebhookTimeoutMs: 10_000,
      defaultWebhookRetries: 3,
      defaultWebhookBackoffMs: 1_000,
    },
    logger,
  );
}

/**
 * Structured-log notifier that also writes delivery results.
 * Useful for local development and verification.
 */
export class StructuredLogNotifierWithDelivery implements AlertNotifier {
  readonly name = 'structured-log-with-delivery';

  constructor(private readonly notificationService?: NotificationService) {}

  async notify(evaluation: AlertEvaluation): Promise<void> {
    const correlationId = generateCorrelationId();
    const entry = buildLogEntry(
      'truevine-voice-observability',
      evaluation.state === 'recovering' ? 'log' : 'warn',
      `alert ${evaluation.state}: ${evaluation.ruleName}`,
      correlationId,
      {
        event: 'alert_evaluation',
        ruleName: evaluation.ruleName,
        state: evaluation.state,
        severity: evaluation.severity,
        metric: evaluation.metricKey ?? evaluation.ruleName,
        value: evaluation.value,
        threshold: evaluation.threshold,
        breached: evaluation.breached,
        consecutiveBreaches: evaluation.consecutiveBreaches,
        suppressed: evaluation.suppressed,
        reason: evaluation.reason,
        previousSeverity: evaluation.previousSeverity,
        resolutionInfo: evaluation.resolutionInfo,
        correlationId,
      },
    );
    // eslint-disable-next-line no-console
    console.log(serializeLogEntry(entry));

    // Also deliver via notification service if configured
    if (this.notificationService) {
      await this.notificationService.notify(evaluation).catch(() => undefined);
    }
  }
}
