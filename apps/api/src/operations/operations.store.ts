import type { CampaignStatus } from '../campaigns/campaign.store.js';

export interface OrganizationOperationRecord {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly status: 'PENDING_ACTIVATION' | 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED';
  readonly createdAt: Date;
  readonly campaignCount: number;
  readonly ownerEmail?: string | null;
  readonly businessEmail?: string | null;
  readonly businessPhone?: string | null;
  readonly walletBalances?: readonly { readonly currency: string; readonly amountMinor: string }[];
}

export interface CampaignOperationRecord {
  readonly organizationId: string;
  readonly organizationName: string;
  readonly organizationSlug: string;
  readonly id: string;
  readonly name: string;
  readonly status: CampaignStatus | 'PAUSED';
  readonly emergencyStoppedAt: Date | null;
  readonly updatedAt: Date;
}

export type EmergencyStopResult =
  | { readonly kind: 'stopped'; readonly campaign: CampaignOperationRecord }
  | { readonly kind: 'already_stopped'; readonly campaign: CampaignOperationRecord }
  | { readonly kind: 'not_active' }
  | { readonly kind: 'not_found' };

export interface EmergencyStopInput {
  readonly organizationId: string;
  readonly campaignId: string;
  readonly actorUserId: string;
  readonly reasonCode: EmergencyStopReasonCode;
  readonly stoppedAt: Date;
  readonly justification?: string | null;
}

export interface OrganizationSuspensionInput {
  readonly organizationId: string;
  readonly actorUserId: string;
  /** True suspends, false reactivates. Repeating the current state is a no-op. */
  readonly suspended: boolean;
  readonly reasonCode: string;
  readonly justification: string;
  readonly changedAt: Date;
}

export type OrganizationLifecycleStatus =
  'PENDING_ACTIVATION' | 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED';

export interface OrganizationLifecycleInput {
  readonly organizationId: string;
  readonly actorUserId: string;
  readonly nextStatus: OrganizationLifecycleStatus;
  readonly reasonCode: string;
  readonly justification: string;
  readonly changedAt: Date;
}

export interface OrganizationUpdateInput {
  readonly organizationId: string;
  readonly actorUserId: string;
  readonly name?: string;
  readonly businessEmail?: string;
  readonly businessPhone?: string | null;
  readonly country?: string | null;
  readonly address?: string | null;
  readonly reasonCode: string;
  readonly justification: string;
}

export type OrganizationLifecycleResult =
  | {
      readonly kind: 'changed' | 'already_in_state';
      readonly organization: OrganizationOperationRecord & {
        readonly suspendedAt: Date | null;
      };
    }
  | { readonly kind: 'not_found' | 'invalid_transition' };

export type OrganizationSuspensionResult =
  | {
      readonly kind: 'suspended' | 'reactivated' | 'already_suspended' | 'already_active';
      readonly organization: OrganizationOperationRecord & {
        readonly suspendedAt: Date | null;
      };
    }
  | { readonly kind: 'not_found' };

export const EMERGENCY_STOP_REASON_CODES = [
  'security_incident',
  'provider_incident',
  'abuse_suspected',
  'customer_request',
  'other',
] as const;
export type EmergencyStopReasonCode = (typeof EMERGENCY_STOP_REASON_CODES)[number];

export interface OperationsStore {
  listOrganizations(): Promise<readonly OrganizationOperationRecord[]>;
  listCampaigns(): Promise<readonly CampaignOperationRecord[]>;
  emergencyStop(input: EmergencyStopInput): Promise<EmergencyStopResult>;
  setOrganizationSuspended(
    input: OrganizationSuspensionInput,
  ): Promise<OrganizationSuspensionResult>;
  setOrganizationLifecycle?(
    input: OrganizationLifecycleInput,
  ): Promise<OrganizationLifecycleResult>;
  updateOrganization?(
    input: OrganizationUpdateInput,
  ): Promise<OrganizationOperationRecord | undefined>;
}
