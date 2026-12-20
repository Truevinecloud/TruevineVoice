import type { OrganizationRole, PlatformRole } from '@truevine/auth';
export type RolloutAccount =
  | { scope: 'organization'; role: OrganizationRole; email: string }
  | { scope: 'platform'; role: PlatformRole; email: string };
export const ROLLOUT_ACCOUNTS: readonly RolloutAccount[];
export const INVENTORY_DIGEST: string;
export function parseRolloutOptions(argv: string[], action: string): Record<string, string | boolean>;
export interface RolloutState {
  operationId?: string;
  organizationId?: string;
  isolationOrganizationId?: string;
  preservedAdminId: string;
  ownerId: string;
  accountCount?: number;
  fixtureExpiresAt?: string;
  fixtureContactCount?: number;
  state?: string;
  initialized?: boolean;
  dryRun?: boolean;
}
export function validateRollout(approval: unknown, credentials: unknown, environment: NodeJS.ProcessEnv, confirmProduction?: boolean, now?: number, pinnedOwnerPublicKeyDer?: Buffer): { origin: string; ownerAuthorization?: { keyId: string; digest: string } };
export function executeRollout(approval: unknown, credentials: unknown, options?: unknown, dependencies?: unknown): Promise<RolloutState>;
export function rolloutMain(argv?: string[]): Promise<void>;
