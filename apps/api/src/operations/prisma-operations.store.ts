import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@truevine/database';

import {
  authorizeEmergencyWrite,
  authorizePlatformWrite,
  type TenantWriteSql,
} from '../auth/tenant-write.js';
import { mutationAudit, mutationRefused, writeMutationAudit } from '../auth/sensitive-audit.js';
import { assertKnownAuditAction, isSafeAuditMetadata } from '@truevine/auth';
import { DATABASE_CLIENT } from '../tokens.js';
import type {
  CampaignOperationRecord,
  EmergencyStopInput,
  EmergencyStopResult,
  OperationsStore,
  OrganizationOperationRecord,
  OrganizationSuspensionInput,
  OrganizationSuspensionResult,
  OrganizationLifecycleInput,
  OrganizationLifecycleResult,
  OrganizationUpdateInput,
} from './operations.store.js';

type OperationsClient = Pick<
  PrismaClient,
  'organization' | 'campaign' | 'walletEntry' | 'securityAuditEvent'
> &
  TenantWriteSql;
type OperationsDatabase = OperationsClient & {
  $transaction<T>(work: (tx: OperationsClient) => Promise<T>): Promise<T>;
};

@Injectable()
export class PrismaOperationsStore implements OperationsStore {
  constructor(@Inject(DATABASE_CLIENT) private readonly prisma: OperationsDatabase) {}

  async listOrganizations() {
    const organizations = await this.prisma.organization.findMany({
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        name: true,
        slug: true,
        status: true,
        businessEmail: true,
        businessPhone: true,
        suspendedAt: true,
        createdAt: true,
        memberships: {
          where: { role: 'OWNER' },
          take: 1,
          select: { user: { select: { email: true } } },
        },
        _count: { select: { campaigns: true } },
      },
    });

    const balances = await this.prisma.walletEntry.groupBy({
      by: ['organizationId', 'currency'],
      where: { organizationId: { in: organizations.map((organization) => organization.id) } },
      _sum: { amountMinor: true },
    });
    return organizations.map((organization) => ({
      id: organization.id,
      name: organization.name,
      slug: organization.slug,
      status:
        organization.status === 'ACTIVE' && organization.suspendedAt
          ? 'SUSPENDED'
          : organization.status,
      createdAt: organization.createdAt,
      campaignCount: organization._count.campaigns,
      ownerEmail: organization.memberships[0]?.user.email ?? null,
      businessEmail: organization.businessEmail,
      businessPhone: organization.businessPhone,
      walletBalances: balances
        .filter((balance) => balance.organizationId === organization.id)
        .map((balance) => ({
          currency: balance.currency,
          amountMinor: (balance._sum.amountMinor ?? 0n).toString(),
        })),
    }));
  }

  async listCampaigns(): Promise<readonly CampaignOperationRecord[]> {
    const campaigns = await this.prisma.campaign.findMany({
      orderBy: { updatedAt: 'desc' },
      take: 100,
      select: {
        organizationId: true,
        id: true,
        name: true,
        status: true,
        emergencyStoppedAt: true,
        updatedAt: true,
        organization: { select: { name: true, slug: true } },
      },
    });

    return campaigns.map((campaign) => ({
      organizationId: campaign.organizationId,
      organizationName: campaign.organization.name,
      organizationSlug: campaign.organization.slug,
      id: campaign.id,
      name: campaign.name,
      status: campaign.emergencyStoppedAt ? 'PAUSED' : campaign.status,
      emergencyStoppedAt: campaign.emergencyStoppedAt,
      updatedAt: campaign.updatedAt,
    }));
  }

  async updateOrganization(
    input: OrganizationUpdateInput,
  ): Promise<OrganizationOperationRecord | undefined> {
    return this.prisma.$transaction(async (tx) => {
      await authorizePlatformWrite(tx, input.actorUserId, 'platform:tenant:update');
      const current = await tx.organization.findUnique({
        where: { id: input.organizationId },
        select: {
          id: true,
          name: true,
          slug: true,
          status: true,
          suspendedAt: true,
          createdAt: true,
          _count: { select: { campaigns: true } },
        },
      });
      if (!current) return undefined;
      const updated = await tx.organization.update({
        where: { id: input.organizationId },
        data: {
          ...(input.name === undefined ? {} : { name: input.name }),
          ...(input.businessEmail === undefined ? {} : { businessEmail: input.businessEmail }),
          ...(input.businessPhone === undefined ? {} : { businessPhone: input.businessPhone }),
          ...(input.country === undefined ? {} : { country: input.country }),
          ...(input.address === undefined ? {} : { address: input.address }),
        },
        select: {
          id: true,
          name: true,
          slug: true,
          status: true,
          suspendedAt: true,
          createdAt: true,
          _count: { select: { campaigns: true } },
        },
      });
      await writeMutationAudit(tx, {
        organizationId: input.organizationId,
        actorUserId: input.actorUserId,
        action: 'platform.organization.updated',
        scope: 'PLATFORM',
        targetType: 'organization',
        targetId: input.organizationId,
        before: { name: current.name },
        change: {
          fields: Object.keys(input).filter(
            (key) =>
              !['organizationId', 'actorUserId', 'reasonCode', 'justification'].includes(key),
          ),
        },
        after: { name: updated.name },
        reasonCode: input.reasonCode,
        justification: input.justification,
        reasonSource: 'caller',
      });
      return this.toOrganizationRecord(updated);
    });
  }

  async emergencyStop(input: EmergencyStopInput): Promise<EmergencyStopResult> {
    assertKnownAuditAction('platform.campaign.emergency_stopped');
    const metadata = {
      ...mutationAudit({
        targetType: 'campaign',
        targetId: input.campaignId,
        before: { status: 'ACTIVE', emergencyStoppedAt: null },
        change: { status: 'COMPLETED', emergencyStoppedAt: input.stoppedAt.toISOString() },
        after: { status: 'COMPLETED', emergencyStoppedAt: input.stoppedAt.toISOString() },
        reasonCode: input.reasonCode,
        reasonSource: 'caller',
        justification: input.justification ?? null,
      }),
    };
    if (!isSafeAuditMetadata(metadata)) throw new Error('Unsafe emergency-stop audit metadata.');

    return this.prisma
      .$transaction<EmergencyStopResult>(async (tx) => {
        await authorizeEmergencyWrite(tx, input.actorUserId);
        // Match campaign/membership lock ordering before updating a child row.
        await tx.$queryRaw`SELECT id FROM organizations WHERE id=${input.organizationId}::uuid FOR UPDATE`;
        const result = await tx.campaign.updateMany({
          where: {
            organizationId: input.organizationId,
            id: input.campaignId,
            status: 'ACTIVE',
            emergencyStoppedAt: null,
          },
          data: { status: 'COMPLETED', emergencyStoppedAt: input.stoppedAt },
        });

        if (result.count !== 1) {
          const existing = await tx.campaign.findUnique({
            where: {
              organizationId_id: {
                organizationId: input.organizationId,
                id: input.campaignId,
              },
            },
            select: {
              organizationId: true,
              id: true,
              name: true,
              status: true,
              emergencyStoppedAt: true,
              updatedAt: true,
              organization: { select: { name: true, slug: true } },
            },
          });
          if (!existing) return { kind: 'not_found' };
          const campaign = this.toCampaignRecord(existing);
          return existing.emergencyStoppedAt
            ? { kind: 'already_stopped', campaign }
            : { kind: 'not_active' };
        }

        await tx.securityAuditEvent.create({
          data: {
            organizationId: input.organizationId,
            actorUserId: input.actorUserId,
            action: 'platform.campaign.emergency_stopped',
            scope: 'PLATFORM',
            outcome: 'SUCCESS',
            targetType: 'campaign',
            targetId: input.campaignId,
            metadata: metadata as never,
          },
        });

        const stopped = await tx.campaign.findUniqueOrThrow({
          where: {
            organizationId_id: {
              organizationId: input.organizationId,
              id: input.campaignId,
            },
          },
          select: {
            organizationId: true,
            id: true,
            name: true,
            status: true,
            emergencyStoppedAt: true,
            updatedAt: true,
            organization: { select: { name: true, slug: true } },
          },
        });

        return { kind: 'stopped', campaign: this.toCampaignRecord(stopped) };
      })
      .catch((error) =>
        mutationRefused(
          this.prisma,
          {
            organizationId: input.organizationId,
            actorUserId: input.actorUserId,
            action: 'platform.campaign.emergency_stopped',
            targetType: 'campaign',
            targetId: input.campaignId,
            scope: 'PLATFORM',
          },
          error,
        ),
      );
  }

  /**
   * Suspends or reactivates one organization.
   *
   * The actor's `platform:tenant:suspend` grant is re-read inside the
   * transaction after the organization row lock, so a revocation committed
   * while waiting is honoured. The status change and its audit record commit
   * together; repeating the current state is an idempotent no-op that writes
   * no second audit record, mirroring emergency stop.
   */
  async setOrganizationSuspended(
    input: OrganizationSuspensionInput,
  ): Promise<OrganizationSuspensionResult> {
    const action = input.suspended
      ? 'platform.organization.suspended'
      : 'platform.organization.reactivated';
    assertKnownAuditAction(action);

    return this.prisma
      .$transaction<OrganizationSuspensionResult>(async (tx) => {
        await authorizePlatformWrite(tx, input.actorUserId, 'platform:tenant:suspend');
        const locked = await tx.$queryRaw<{ id: string; suspendedAt: Date | null }[]>`
          SELECT id, suspended_at AS "suspendedAt" FROM organizations
          WHERE id=${input.organizationId}::uuid FOR UPDATE`;
        if (!locked[0]) return { kind: 'not_found' };

        const current = await tx.organization.findUniqueOrThrow({
          where: { id: input.organizationId },
          select: {
            id: true,
            name: true,
            slug: true,
            status: true,
            suspendedAt: true,
            createdAt: true,
            _count: { select: { campaigns: true } },
          },
        });
        const organization = this.toOrganizationRecord(current);
        const isSuspended = current.status === 'SUSPENDED' || current.suspendedAt !== null;

        if (isSuspended === input.suspended) {
          return {
            kind: input.suspended ? 'already_suspended' : 'already_active',
            organization,
          } as const;
        }

        const suspendedAt = input.suspended ? input.changedAt : null;
        await tx.organization.update({
          where: { id: input.organizationId },
          data: { status: input.suspended ? 'SUSPENDED' : 'ACTIVE', suspendedAt },
        });

        const beforeStatus = isSuspended ? 'SUSPENDED' : 'ACTIVE';
        const afterStatus = input.suspended ? 'SUSPENDED' : 'ACTIVE';
        await writeMutationAudit(tx, {
          organizationId: input.organizationId,
          actorUserId: input.actorUserId,
          action,
          scope: 'PLATFORM',
          targetType: 'organization',
          targetId: input.organizationId,
          before: { status: beforeStatus },
          change: { status: afterStatus },
          after: { status: afterStatus, suspendedAt: suspendedAt?.toISOString() ?? null },
          reasonCode: input.reasonCode,
          justification: input.justification,
          reasonSource: 'caller',
        });

        return {
          kind: input.suspended ? 'suspended' : 'reactivated',
          organization: { ...organization, suspendedAt },
        } as const;
      })
      .catch((error) =>
        mutationRefused(
          this.prisma,
          {
            organizationId: input.organizationId,
            actorUserId: input.actorUserId,
            action,
            targetType: 'organization',
            targetId: input.organizationId,
            scope: 'PLATFORM',
          },
          error,
        ),
      );
  }

  async setOrganizationLifecycle(
    input: OrganizationLifecycleInput,
  ): Promise<OrganizationLifecycleResult> {
    const action =
      input.nextStatus === 'ARCHIVED'
        ? 'platform.organization.archived'
        : input.nextStatus === 'SUSPENDED'
          ? 'platform.organization.suspended'
          : input.nextStatus === 'ACTIVE'
            ? 'platform.organization.reactivated'
            : 'platform.organization.activation_pending';
    assertKnownAuditAction(action);

    return this.prisma.$transaction(async (tx) => {
      const permission =
        input.nextStatus === 'ARCHIVED' || input.nextStatus === 'PENDING_ACTIVATION'
          ? 'platform:tenant:archive'
          : 'platform:tenant:suspend';
      await authorizePlatformWrite(tx, input.actorUserId, permission);
      await tx.$queryRaw`SELECT id FROM organizations WHERE id=${input.organizationId}::uuid FOR UPDATE`;
      const current = await tx.organization.findUnique({
        where: { id: input.organizationId },
        select: {
          id: true,
          name: true,
          slug: true,
          status: true,
          suspendedAt: true,
          createdAt: true,
          _count: { select: { campaigns: true } },
        },
      });
      if (!current) return { kind: 'not_found' as const };
      if (current.status === input.nextStatus) {
        return {
          kind: 'already_in_state' as const,
          organization: this.toOrganizationRecord(current),
        };
      }

      const valid =
        (current.status === 'ACTIVE' &&
          (input.nextStatus === 'SUSPENDED' || input.nextStatus === 'ARCHIVED')) ||
        (current.status === 'SUSPENDED' &&
          (input.nextStatus === 'ACTIVE' || input.nextStatus === 'ARCHIVED')) ||
        (current.status === 'PENDING_ACTIVATION' &&
          (input.nextStatus === 'ACTIVE' || input.nextStatus === 'ARCHIVED')) ||
        (current.status === 'ARCHIVED' &&
          (input.nextStatus === 'SUSPENDED' || input.nextStatus === 'PENDING_ACTIVATION'));
      if (!valid) return { kind: 'invalid_transition' as const };

      const suspendedAt = input.nextStatus === 'SUSPENDED' ? input.changedAt : null;
      await tx.organization.update({
        where: { id: input.organizationId },
        data: { status: input.nextStatus, suspendedAt },
      });
      await writeMutationAudit(tx, {
        organizationId: input.organizationId,
        actorUserId: input.actorUserId,
        action,
        scope: 'PLATFORM',
        targetType: 'organization',
        targetId: input.organizationId,
        before: { status: current.status },
        change: { status: input.nextStatus },
        after: { status: input.nextStatus, suspendedAt: suspendedAt?.toISOString() ?? null },
        reasonCode: input.reasonCode,
        justification: input.justification,
        reasonSource: 'caller',
      });
      return {
        kind: 'changed' as const,
        organization: this.toOrganizationRecord({
          ...current,
          status: input.nextStatus,
          suspendedAt,
        }),
      };
    });
  }

  private toOrganizationRecord(organization: {
    id: string;
    name: string;
    slug: string;
    status?: 'PENDING_ACTIVATION' | 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED';
    suspendedAt: Date | null;
    createdAt: Date;
    _count: { campaigns: number };
  }): OrganizationOperationRecord & { readonly suspendedAt: Date | null } {
    return {
      id: organization.id,
      name: organization.name,
      slug: organization.slug,
      status:
        organization.status === 'ACTIVE' && organization.suspendedAt
          ? 'SUSPENDED'
          : organization.status ?? 'ACTIVE',
      createdAt: organization.createdAt,
      campaignCount: organization._count.campaigns,
      suspendedAt: organization.suspendedAt,
    };
  }

  private toCampaignRecord(campaign: {
    organizationId: string;
    id: string;
    name: string;
    status: 'DRAFT' | 'ACTIVE' | 'COMPLETED';
    emergencyStoppedAt: Date | null;
    updatedAt: Date;
    organization: { name: string; slug: string };
  }): CampaignOperationRecord {
    return {
      organizationId: campaign.organizationId,
      organizationName: campaign.organization.name,
      organizationSlug: campaign.organization.slug,
      id: campaign.id,
      name: campaign.name,
      status: campaign.emergencyStoppedAt ? 'PAUSED' : campaign.status,
      emergencyStoppedAt: campaign.emergencyStoppedAt,
      updatedAt: campaign.updatedAt,
    };
  }
}
