import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { HealthReport } from '@truevine/shared';
import { auditJustification, auditReason, type PlatformRole } from '@truevine/auth';

import { HealthService } from '../health/health.service.js';
import { ObservabilityService } from '../observability/observability.service.js';
import { VoiceProvidersService } from '../voice-providers/voice-providers.service.js';
import { PilotMetricsReportService } from './pilot-metrics-report.service.js';
import { EMERGENCY_STOP_REASON_CODES, type CampaignOperationRecord } from './operations.store.js';
import { OPERATIONS_STORE } from './tokens.js';
import type { OperationsStore } from './operations.store.js';

@Injectable()
export class OperationsService {
  constructor(
    @Inject(OPERATIONS_STORE) private readonly operations: OperationsStore,
    @Inject(HealthService) private readonly health: HealthService,
    @Inject(ObservabilityService) private readonly observability: ObservabilityService,
    @Inject(PilotMetricsReportService) private readonly pilotMetrics: PilotMetricsReportService,
    @Inject(VoiceProvidersService) private readonly voiceProviders: VoiceProvidersService,
  ) {}

  async listOrganizations() {
    const organizations = await this.operations.listOrganizations();
    return organizations.map((organization) => ({
      ...organization,
      createdAt: organization.createdAt.toISOString(),
    }));
  }

  async listCampaigns() {
    const campaigns = await this.operations.listCampaigns();
    return campaigns.map((campaign) => this.toCampaignView(campaign));
  }

  async healthReport(): Promise<{
    readonly application: HealthReport;
    readonly voiceProvider: {
      readonly status: string;
      readonly activeCalls: null;
      readonly detail: string;
    };
  }> {
    const application = await this.health.check();
    let voiceProvider: { status: string; activeCalls: null; detail: string } = {
      status: 'unknown',
      activeCalls: null,
      detail: 'Voice provider status could not be read.',
    };
    try {
      const diagnostics = await this.voiceProviders.diagnostics();
      const envs = diagnostics ?? [];
      const active = envs.find((item) => item.enabled);
      const ready = envs.find((item) => item.ready);
      const configured = envs.find((item) => item.configured);
      if (ready) {
        voiceProvider = {
          status: ready.environment === 'PRODUCTION' ? 'production_ready' : 'sandbox_ready',
          activeCalls: null,
          detail: `${ready.environment} configuration is verified and enabled. No live call was placed by this check.`,
        };
      } else if (active) {
        voiceProvider = {
          status: 'configured_not_ready',
          activeCalls: null,
          detail: `${active.environment} is enabled but not ready for voice execution. Review provider readiness reasons.`,
        };
      } else if (configured) {
        voiceProvider = {
          status: 'configured_inactive',
          activeCalls: null,
          detail: 'Voice provider credentials are configured but no environment is active.',
        };
      } else {
        voiceProvider = {
          status: 'not_configured',
          activeCalls: null,
          detail: 'No voice provider configuration is stored.',
        };
      }
    } catch {
      // Keep health report available even when provider diagnostics fail.
    }
    return { application, voiceProvider };
  }

  /** Returns current observability metrics and alert state. */
  async metrics() {
    return this.observability.state;
  }

  operatorContext(platformRole: PlatformRole | null) {
    return { platformRole };
  }

  async emergencyStop(
    organizationId: string,
    campaignId: string,
    actorUserId: string,
    rawReasonCode: unknown,
    rawJustification?: unknown,
  ) {
    if (
      typeof rawReasonCode !== 'string' ||
      !(EMERGENCY_STOP_REASON_CODES as readonly string[]).includes(rawReasonCode)
    ) {
      throw new BadRequestException({
        error: {
          code: 'invalid_emergency_stop_reason_code',
          message: 'Select a supported reason code.',
        },
      });
    }

    const result = await this.operations.emergencyStop({
      organizationId,
      campaignId,
      actorUserId,
      reasonCode: rawReasonCode as (typeof EMERGENCY_STOP_REASON_CODES)[number],
      stoppedAt: new Date(),
      justification: auditJustification(rawJustification),
    });
    if (result.kind === 'not_found') throw new NotFoundException();
    if (result.kind === 'not_active') {
      throw new ConflictException({
        error: { code: 'campaign_not_active', message: 'Only an active campaign can be stopped.' },
      });
    }
    return {
      ...this.toCampaignView(result.campaign),
      stopResult: result.kind,
      voiceDispatchStopped: false,
    };
  }

  /**
   * Suspends or reactivates an organization. A structured reason code and a
   * justification are mandatory: unlike emergency stop's historical optional
   * justification, a tenant-wide restriction must always be explainable from
   * its audit record. Repeating the current state succeeds without a second
   * transition or audit record, so retries are safe.
   */
  async setOrganizationSuspended(
    rawOrganizationId: string,
    actorUserId: string,
    suspended: boolean,
    rawReasonCode: unknown,
    rawJustification: unknown,
  ) {
    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawOrganizationId)
    ) {
      throw new BadRequestException({
        error: { code: 'invalid_organization_id', message: 'A valid organization id is required.' },
      });
    }
    if (typeof rawJustification !== 'string' || !rawJustification.trim()) {
      throw new BadRequestException({
        error: {
          code: 'invalid_reason',
          message: 'A justification is required for an organization suspension change.',
        },
      });
    }
    let reason: ReturnType<typeof auditReason>;
    try {
      reason = auditReason(
        { reasonCode: rawReasonCode, justification: rawJustification },
        'routine_administration',
      );
    } catch {
      throw new BadRequestException({
        error: {
          code: 'invalid_reason',
          message: 'Choose a valid reason code and a justification of at most 300 characters.',
        },
      });
    }
    if (!reason.justification) {
      throw new BadRequestException({
        error: {
          code: 'invalid_reason',
          message: 'A justification is required for an organization suspension change.',
        },
      });
    }

    const result = await this.operations.setOrganizationSuspended({
      organizationId: rawOrganizationId,
      actorUserId,
      suspended,
      reasonCode: reason.reasonCode,
      justification: reason.justification,
      changedAt: new Date(),
    });
    if (result.kind === 'not_found') throw new NotFoundException();
    return {
      organizationId: result.organization.id,
      name: result.organization.name,
      slug: result.organization.slug,
      status: result.organization.status,
      suspendedAt: result.organization.suspendedAt?.toISOString() ?? null,
      changeResult: result.kind,
    };
  }

  async setOrganizationLifecycle(
    rawOrganizationId: string,
    actorUserId: string,
    nextStatus: 'PENDING_ACTIVATION' | 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED',
    rawReasonCode: unknown,
    rawJustification: unknown,
  ) {
    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawOrganizationId)
    ) {
      throw new BadRequestException({
        error: { code: 'invalid_organization_id', message: 'A valid organization id is required.' },
      });
    }
    if (typeof rawJustification !== 'string' || !rawJustification.trim()) {
      throw new BadRequestException({
        error: { code: 'invalid_reason', message: 'A justification is required.' },
      });
    }
    let reason: ReturnType<typeof auditReason>;
    try {
      reason = auditReason(
        { reasonCode: rawReasonCode, justification: rawJustification },
        'routine_administration',
      );
    } catch {
      throw new BadRequestException({
        error: { code: 'invalid_reason', message: 'Choose a valid reason code and justification.' },
      });
    }
    if (!this.operations.setOrganizationLifecycle) {
      if (nextStatus !== 'ACTIVE' && nextStatus !== 'SUSPENDED') {
        throw new ConflictException({
          error: {
            code: 'lifecycle_unavailable',
            message: 'Organization lifecycle management is unavailable.',
          },
        });
      }
      return this.setOrganizationSuspended(
        rawOrganizationId,
        actorUserId,
        nextStatus === 'SUSPENDED',
        rawReasonCode,
        rawJustification,
      );
    }
    const result = await this.operations.setOrganizationLifecycle({
      organizationId: rawOrganizationId,
      actorUserId,
      nextStatus,
      reasonCode: reason.reasonCode,
      justification: reason.justification ?? '',
      changedAt: new Date(),
    });
    if (result.kind === 'not_found') throw new NotFoundException();
    if (result.kind === 'invalid_transition') {
      throw new ConflictException({
        error: {
          code: 'invalid_organization_transition',
          message: 'That lifecycle transition is not allowed.',
        },
      });
    }
    if (!('organization' in result)) {
      throw new ConflictException();
    }
    return {
      organizationId: result.organization.id,
      name: result.organization.name,
      slug: result.organization.slug,
      status: result.organization.status,
      suspendedAt: result.organization.suspendedAt?.toISOString() ?? null,
      changeResult: result.kind,
    };
  }

  async updateOrganization(
    organizationId: string,
    actorUserId: string,
    input: {
      readonly name?: unknown;
      readonly businessEmail?: unknown;
      readonly businessPhone?: unknown;
      readonly country?: unknown;
      readonly address?: unknown;
      readonly reasonCode?: unknown;
      readonly justification?: unknown;
    },
  ) {
    if (!this.operations.updateOrganization) {
      throw new ConflictException({
        error: {
          code: 'organization_update_unavailable',
          message: 'Organization updates are unavailable.',
        },
      });
    }
    const name = input.name === undefined ? undefined : this.requiredText(input.name, 'name', 200);
    const businessEmail =
      input.businessEmail === undefined
        ? undefined
        : this.requiredText(input.businessEmail, 'businessEmail', 254);
    const justification = this.requiredText(input.justification, 'justification', 300);
    const reasonCode = this.requiredText(input.reasonCode, 'reasonCode', 80);
    const result = await this.operations.updateOrganization({
      organizationId,
      actorUserId,
      name,
      businessEmail,
      businessPhone:
        input.businessPhone === undefined ? undefined : this.optionalText(input.businessPhone, 32),
      country: input.country === undefined ? undefined : this.optionalText(input.country, 2),
      address: input.address === undefined ? undefined : this.optionalText(input.address, 500),
      reasonCode,
      justification,
    });
    if (!result) throw new NotFoundException();
    return {
      ...result,
      createdAt: result.createdAt.toISOString(),
    };
  }

  async pilotMetricsReport(query: unknown) {
    return this.pilotMetrics.report(query as Record<string, unknown>);
  }

  private toCampaignView(campaign: CampaignOperationRecord) {
    return {
      organizationId: campaign.organizationId,
      organizationName: campaign.organizationName,
      organizationSlug: campaign.organizationSlug,
      id: campaign.id,
      name: campaign.name,
      status: campaign.status,
      emergencyStoppedAt: campaign.emergencyStoppedAt?.toISOString() ?? null,
      updatedAt: campaign.updatedAt.toISOString(),
    };
  }

  private requiredText(value: unknown, field: string, max: number): string {
    if (typeof value !== 'string' || value.trim().length === 0 || value.trim().length > max) {
      throw new BadRequestException({
        error: { code: `invalid_${field}`, message: `${field} is required.` },
      });
    }
    return value.trim();
  }

  private optionalText(value: unknown, max: number): string | null {
    if (value === null || value === '') return null;
    if (typeof value !== 'string' || value.trim().length > max) {
      throw new BadRequestException({
        error: { code: 'invalid_organization_field', message: 'Invalid organization field.' },
      });
    }
    return value.trim();
  }
}
