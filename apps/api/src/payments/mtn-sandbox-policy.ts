import type { ApiConfig } from '../config/api.config.js';

/**
 * A sandbox payment is allowed only for the explicitly designated test
 * organization when the API is running in production.
 *
 * Development and test callers may omit the deployment binding so the unit
 * and disposable-database suites can provide their own isolated fixtures.
 * The production process always receives the validated ApiConfig from DI.
 */
export function isMtnSandboxIsolationConfigured(
  config: Pick<ApiConfig, 'environment' | 'mtnSandboxOrganizationId'> | undefined,
): boolean {
  return config === undefined || config.environment !== 'production'
    ? true
    : config.mtnSandboxOrganizationId != null;
}

export function isMtnSandboxOrganizationAllowed(
  config: Pick<ApiConfig, 'environment' | 'mtnSandboxOrganizationId'> | undefined,
  organizationId: string,
): boolean {
  return config === undefined || config.environment !== 'production'
    ? true
    : config.mtnSandboxOrganizationId === organizationId;
}
