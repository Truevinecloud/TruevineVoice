/**
 * Observability configuration from environment variables.
 *
 * Allows runtime configuration of alert thresholds, collection intervals,
 * and notification destinations without code changes.
 */

import type { AlertRule, AlertSeverity } from './metrics.js';

/** Parses a comma-separated string of numbers. */
function parseNumberList(value: string | undefined): number[] {
  if (!value) return [];
  return value.split(',').map((v) => Number(v.trim())).filter((n) => Number.isFinite(n));
}

/** Parses a threshold string like "warning=80,critical=90". */
function parseThresholds(value: string | undefined): { warning?: number; critical?: number } {
  if (!value) return {};
  const result: { warning?: number; critical?: number } = {};
  for (const part of value.split(',')) {
    const [key, val] = part.split('=').map((s) => s.trim());
    if (key === 'warning') result.warning = Number(val);
    if (key === 'critical') result.critical = Number(val);
  }
  return result;
}

/** Gets a number from environment with a default. */
function getNumber(key: string, defaultValue: number): number {
  const value = process.env[key];
  if (value === undefined) return defaultValue;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : defaultValue;
}

/** Gets a boolean from environment. */
function getBoolean(key: string, defaultValue: boolean): boolean {
  const value = process.env[key];
  if (value === undefined) return defaultValue;
  return value.toLowerCase() === 'true' || value === '1';
}

/** Gets a string from environment with a default. */
function getString(key: string, defaultValue: string): string {
  return process.env[key] ?? defaultValue;
}

/** Observability configuration loaded from environment. */
export interface ObservabilityEnvConfig {
  /** Collection interval in milliseconds. */
  collectionIntervalMs: number;
  /** Whether alert evaluation is enabled. */
  enabled: boolean;
  /** Custom alert rules from environment. */
  customRules: AlertRule[];
  /** Notification webhook URL for critical alerts. */
  webhookUrl: string | undefined;
  /** Notification webhook URL for warning alerts. */
  webhookWarningUrl: string | undefined;
  /** Webhook shared secret for signature. */
  webhookSecret: string | undefined;
  /** Email recipients for alerts (comma-separated). */
  emailTo: string | undefined;
  /** Email sender address. */
  emailFrom: string | undefined;
}

/** Default observability configuration. */
export const DEFAULT_OBSERVABILITY_CONFIG: ObservabilityEnvConfig = {
  collectionIntervalMs: 30_000,
  enabled: true,
  customRules: [],
  webhookUrl: undefined,
  webhookWarningUrl: undefined,
  webhookSecret: undefined,
  emailTo: undefined,
  emailFrom: undefined,
};

/**
 * Loads observability configuration from environment variables.
 *
 * Environment variables:
 * - OBSERVABILITY_COLLECTION_INTERVAL_MS: Collection interval (default: 30000)
 * - OBSERVABILITY_ENABLED: Enable/disable observability (default: true)
 * - OBSERVABILITY_WEBHOOK_URL: Webhook for critical alerts
 * - OBSERVABILITY_WEBHOOK_WARNING_URL: Webhook for warning alerts
 * - OBSERVABILITY_WEBHOOK_SECRET: Shared secret for webhook signature
 * - OBSERVABILITY_EMAIL_TO: Comma-separated email recipients
 * - OBSERVABILITY_EMAIL_FROM: Sender email address
 *
 * Alert threshold overrides (format: "warning=X,critical=Y"):
 * - OBSERVABILITY_ALERT_QUEUE_DEPTH_HIGH
 * - OBSERVABILITY_ALERT_QUEUE_DEPTH_CRITICAL
 * - OBSERVABILITY_ALERT_HOST_CPU_HIGH
 * - OBSERVABILITY_ALERT_HOST_MEMORY_HIGH
 * - OBSERVABILITY_ALERT_HOST_DISK_LOW
 * - OBSERVABILITY_ALERT_QUEUE_OLDEST_WAITING_AGE
 * - OBSERVABILITY_ALERT_PROVIDER_FAILURES
 * - OBSERVABILITY_ALERT_PAYMENT_FAILURES
 * - OBSERVABILITY_ALERT_PROVIDER_UNHEALTHY
 * - OBSERVABILITY_ALERT_PROVIDER_LOW_SUCCESS_RATE
 * - OBSERVABILITY_ALERT_PROVIDER_CONSECUTIVE_FAILURES
 * - OBSERVABILITY_ALERT_PROVIDER_UNAUTHORIZED_ERRORS
 * - OBSERVABILITY_ALERT_PROVIDER_RATE_LIMITED
 * - OBSERVABILITY_ALERT_PAYMENT_LOW_SUCCESS_RATE
 * - OBSERVABILITY_ALERT_PAYMENT_CONSECUTIVE_FAILURES
 * - OBSERVABILITY_ALERT_PAYMENT_CALLBACK_VERIFICATION_FAILURES
 * - OBSERVABILITY_ALERT_PAYMENT_RECONCILIATION_FAILURES
 * - OBSERVABILITY_ALERT_PAYMENT_SETTLEMENT_FAILURES
 * - OBSERVABILITY_ALERT_QUEUE_STALLED_JOBS
 * - OBSERVABILITY_ALERT_QUEUE_RETRY_RATE_HIGH
 * - OBSERVABILITY_ALERT_QUEUE_TOTAL_RETRIES_HIGH
 */
export function loadObservabilityConfig(): ObservabilityEnvConfig {
  const config: ObservabilityEnvConfig = {
    collectionIntervalMs: getNumber('OBSERVABILITY_COLLECTION_INTERVAL_MS', 30_000),
    enabled: getBoolean('OBSERVABILITY_ENABLED', true),
    customRules: [],
    webhookUrl: process.env['OBSERVABILITY_WEBHOOK_URL'],
    webhookWarningUrl: process.env['OBSERVABILITY_WEBHOOK_WARNING_URL'],
    webhookSecret: process.env['OBSERVABILITY_WEBHOOK_SECRET'],
    emailTo: process.env['OBSERVABILITY_EMAIL_TO'],
    emailFrom: process.env['OBSERVABILITY_EMAIL_FROM'],
  };

  // Load custom alert thresholds from environment
  const thresholdEnvMap: Record<string, string> = {
    'OBSERVABILITY_ALERT_QUEUE_DEPTH_HIGH': 'queue_depth_high',
    'OBSERVABILITY_ALERT_QUEUE_DEPTH_CRITICAL': 'queue_depth_critical',
    'OBSERVABILITY_ALERT_HOST_CPU_HIGH': 'host_cpu_high',
    'OBSERVABILITY_ALERT_HOST_MEMORY_HIGH': 'host_memory_high',
    'OBSERVABILITY_ALERT_HOST_DISK_LOW': 'host_disk_low',
    'OBSERVABILITY_ALERT_QUEUE_OLDEST_WAITING_AGE': 'queue_oldest_waiting_age',
    'OBSERVABILITY_ALERT_PROVIDER_FAILURES': 'provider_failures',
    'OBSERVABILITY_ALERT_PAYMENT_FAILURES': 'payment_failures',
    'OBSERVABILITY_ALERT_PROVIDER_UNHEALTHY': 'provider_unhealthy',
    'OBSERVABILITY_ALERT_PROVIDER_LOW_SUCCESS_RATE': 'provider_low_success_rate',
    'OBSERVABILITY_ALERT_PROVIDER_CONSECUTIVE_FAILURES': 'provider_consecutive_failures',
    'OBSERVABILITY_ALERT_PROVIDER_UNAUTHORIZED_ERRORS': 'provider_unauthorized_errors',
    'OBSERVABILITY_ALERT_PROVIDER_RATE_LIMITED': 'provider_rate_limited',
    'OBSERVABILITY_ALERT_PAYMENT_LOW_SUCCESS_RATE': 'payment_low_success_rate',
    'OBSERVABILITY_ALERT_PAYMENT_CONSECUTIVE_FAILURES': 'payment_consecutive_failures',
    'OBSERVABILITY_ALERT_PAYMENT_CALLBACK_VERIFICATION_FAILURES': 'payment_callback_verification_failures',
    'OBSERVABILITY_ALERT_PAYMENT_RECONCILIATION_FAILURES': 'payment_reconciliation_failures',
    'OBSERVABILITY_ALERT_PAYMENT_SETTLEMENT_FAILURES': 'payment_settlement_failures',
    'OBSERVABILITY_ALERT_QUEUE_STALLED_JOBS': 'queue_stalled_jobs',
    'OBSERVABILITY_ALERT_QUEUE_RETRY_RATE_HIGH': 'queue_retry_rate_high',
    'OBSERVABILITY_ALERT_QUEUE_TOTAL_RETRIES_HIGH': 'queue_total_retries_high',
  };

  // Default rules as a map for easy lookup
  const defaultRulesMap = new Map<string, AlertRule>();
  // We'll import DEFAULT_ALERT_RULES from metrics.ts when needed
  // For now, build custom rules from env

  for (const [envKey, ruleName] of Object.entries(thresholdEnvMap)) {
    const envValue = process.env[envKey];
    if (envValue) {
      const thresholds = parseThresholds(envValue);
      config.customRules.push({
        name: ruleName,
        metric: '', // Will be filled from default rule
        warningThreshold: thresholds.warning,
        criticalThreshold: thresholds.critical,
        consecutiveBreaches: undefined,
        sustainedForMs: undefined,
        cooldownMs: undefined,
      });
    }
  }

  return config;
}

/**
 * Merges custom alert rules with default rules.
 *
 * Custom rules from environment override threshold values in default rules
 * while preserving other properties (metric, consecutiveBreaches, etc.).
 */
export function mergeAlertRules(
  defaultRules: Readonly<AlertRule[]>,
  customRules: AlertRule[],
): AlertRule[] {
  const customMap = new Map(customRules.map((r) => [r.name, r]));
  return defaultRules.map((rule) => {
    const custom = customMap.get(rule.name);
    if (!custom) return rule;
    return {
      ...rule,
      warningThreshold: custom.warningThreshold ?? rule.warningThreshold,
      criticalThreshold: custom.criticalThreshold ?? rule.criticalThreshold,
      consecutiveBreaches: custom.consecutiveBreaches ?? rule.consecutiveBreaches,
      sustainedForMs: custom.sustainedForMs ?? rule.sustainedForMs,
      cooldownMs: custom.cooldownMs ?? rule.cooldownMs,
    };
  });
}

/**
 * Creates alert rules from environment configuration.
 * This is the main entry point for getting configured alert rules.
 */
export function createAlertRulesFromEnv(
  defaultRules: Readonly<AlertRule[]>,
): AlertRule[] {
  const envConfig = loadObservabilityConfig();
  return mergeAlertRules(defaultRules, envConfig.customRules);
}

/**
 * Creates observability configuration for the API or worker.
 */
export function createObservabilityConfig(
  defaultRules: Readonly<AlertRule[]>,
  overrides: Partial<ObservabilityEnvConfig> = {},
) {
  const envConfig = loadObservabilityConfig();
  return {
    collectionIntervalMs: overrides.collectionIntervalMs ?? envConfig.collectionIntervalMs,
    rules: mergeAlertRules(defaultRules, envConfig.customRules),
  };
}