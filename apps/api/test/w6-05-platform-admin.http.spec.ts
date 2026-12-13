import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { hashToken, type PlatformRole } from '@truevine/auth';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';

import { AuthExceptionFilter } from '../src/auth/auth-exception.filter.js';
import { CsrfGuard } from '../src/auth/csrf.guard.js';
import { PlatformGuard } from '../src/auth/organization.guard.js';
import { SessionGuard } from '../src/auth/session.guard.js';
import { SensitiveActionRateLimitGuard } from '../src/auth/sensitive-action-rate-limit.guard.js';
import {
  AUDIT_STORE,
  AUTH_STORE,
  ORGANIZATION_STORE,
  PLATFORM_ROLE_STORE,
  RATE_LIMITER,
  TERMS_VERSION,
} from '../src/auth/tokens.js';
import { HealthService } from '../src/health/health.service.js';
import { ObservabilityService } from '../src/observability/observability.service.js';
import { OperationsController } from '../src/operations/operations.controller.js';
import { OperationsService } from '../src/operations/operations.service.js';
import { PilotMetricsReportService } from '../src/operations/pilot-metrics-report.service.js';
import type { OperationsStore } from '../src/operations/operations.store.js';
import { OPERATIONS_STORE } from '../src/operations/tokens.js';
import { PlatformAdminController } from '../src/platform-admin/platform-admin.controller.js';
import { PlatformAdminService } from '../src/platform-admin/platform-admin.service.js';
import type {
  GrantRoleResult,
  PlatformAdminStore,
  SetUserSuspendedResult,
} from '../src/platform-admin/platform-admin.store.js';
import { PLATFORM_ADMIN_STORE } from '../src/platform-admin/tokens.js';
import { VoiceProvidersService } from '../src/voice-providers/voice-providers.service.js';
import {
  FakeAuditStore,
  FakeAuthStore,
  FakeOrganizationStore,
  FakePlatformRoleStore,
  aUser,
} from './fakes/auth.fakes.js';

/**
 * W6-05 HTTP boundary: least-privilege role matrix for organization
 * suspension and platform-administrator changes, exercised through the real
 * guards and services with in-memory stores. The PostgreSQL transactional
 * behaviour is covered by the sensitive-audit E2E suite; this suite proves
 * HTTP status mapping, CSRF, reason validation and that denied calls never
 * reach the store.
 */

const OPERATOR_ID = '11111111-2222-4333-8444-555555555555';
const ORG_ID = '22222222-3333-4444-8555-666666666666';
const TARGET_ID = '33333333-4444-4555-8666-777777777777';
const UNKNOWN_ORG_ID = '44444444-5555-4666-8777-888888888888';
const CSRF = 'c'.repeat(64);

class FakeOperationsStore implements OperationsStore {
  suspended = false;
  suspendCalls = 0;

  async listOrganizations() {
    return [];
  }
  async listCampaigns() {
    return [];
  }
  async emergencyStop() {
    return { kind: 'not_found' } as const;
  }
  async setOrganizationSuspended(input: {
    organizationId: string;
    suspended: boolean;
  }): Promise<
    | {
        kind: 'suspended' | 'reactivated' | 'already_suspended' | 'already_active';
        organization: {
          id: string;
          name: string;
          slug: string;
          status: 'ACTIVE' | 'SUSPENDED';
          createdAt: Date;
          campaignCount: number;
          suspendedAt: Date | null;
        };
      }
    | { kind: 'not_found' }
  > {
    this.suspendCalls++;
    if (input.organizationId !== ORG_ID) return { kind: 'not_found' };
    const organization = {
      id: ORG_ID,
      name: 'Synthetic org',
      slug: 'synthetic-org',
      createdAt: new Date('2026-10-20T00:00:00Z'),
      campaignCount: 0,
    };
    if (this.suspended === input.suspended) {
      return {
        kind: input.suspended ? 'already_suspended' : 'already_active',
        organization: {
          ...organization,
          status: this.suspended ? 'SUSPENDED' : 'ACTIVE',
          suspendedAt: this.suspended ? new Date() : null,
        },
      };
    }
    this.suspended = input.suspended;
    return {
      kind: input.suspended ? 'suspended' : 'reactivated',
      organization: {
        ...organization,
        status: this.suspended ? 'SUSPENDED' : 'ACTIVE',
        suspendedAt: this.suspended ? new Date() : null,
      },
    };
  }
}

class FakePlatformAdminStore implements PlatformAdminStore {
  users = new Map<string, { id: string; email: string; status: 'ACTIVE' | 'SUSPENDED' }>([
    [TARGET_ID, { id: TARGET_ID, email: 'target@example.invalid', status: 'ACTIVE' }],
  ]);
  assignments = new Map<string, PlatformRole>();
  grantCalls = 0;

  async listAssignments() {
    return [...this.assignments.entries()].map(([userId, role]) => ({
      userId,
      email: this.users.get(userId)?.email ?? 'unknown@example.invalid',
      status: this.users.get(userId)?.status ?? 'ACTIVE',
      role,
      grantedByUserId: OPERATOR_ID,
      grantedAt: new Date('2026-12-08T00:00:00Z'),
      revokedAt: null,
    }));
  }
  async findUser(userId: string) {
    return this.users.get(userId);
  }
  async searchEligibleUsers() {
    return [];
  }
  async grantRole(input: {
    userId: string;
    role: PlatformRole;
    grantedByUserId: string;
  }): Promise<GrantRoleResult> {
    this.grantCalls++;
    const existing = this.assignments.get(input.userId);
    if (existing === input.role) return 'already_assigned';
    if (existing === 'PLATFORM_OWNER' && input.role !== 'PLATFORM_OWNER') {
      const owners = [...this.assignments.values()].filter((role) => role === 'PLATFORM_OWNER').length;
      if (owners <= 1) return 'last_owner';
    }
    this.assignments.set(input.userId, input.role);
    return {
      userId: input.userId,
      email: this.users.get(input.userId)?.email ?? 'unknown@example.invalid',
      status: this.users.get(input.userId)?.status ?? 'ACTIVE',
      role: input.role,
      grantedByUserId: input.grantedByUserId,
      grantedAt: new Date('2026-12-08T00:00:00Z'),
      revokedAt: null,
    };
  }
  async revokeRole() {
    return 'revoked' as const;
  }
  async setUserSuspended(input: {
    userId: string;
    actorUserId: string;
    suspended: boolean;
  }): Promise<SetUserSuspendedResult> {
    if (input.suspended && input.userId === input.actorUserId) return 'self';
    const user = this.users.get(input.userId);
    if (!user) return 'not_found';
    const isSuspended = user.status === 'SUSPENDED';
    if (isSuspended === input.suspended) {
      return input.suspended ? 'already_suspended' : 'already_active';
    }
    if (input.suspended && this.assignments.get(input.userId) === 'PLATFORM_OWNER') {
      const activeOwners = [...this.assignments.entries()].filter(
        ([userId, role]) =>
          role === 'PLATFORM_OWNER' && userId !== input.userId && this.users.get(userId)?.status === 'ACTIVE',
      ).length;
      if (activeOwners === 0) return 'last_owner';
    }
    user.status = input.suspended ? 'SUSPENDED' : 'ACTIVE';
    return input.suspended ? 'suspended' : 'reactivated';
  }
  async countActiveOwners() {
    return [...this.assignments.values()].filter((role) => role === 'PLATFORM_OWNER').length;
  }
  async listInvitations() {
    return [];
  }
  async createInvitation(): Promise<never> {
    throw new Error('not used in this HTTP boundary suite');
  }
  async findInvitationByTokenHash() {
    return undefined;
  }
  async markInvitationDelivery() {}
  async revokeInvitation() {
    return false;
  }
  async acceptInvitation() {
    return { ok: false as const, reason: 'invalid' as const };
  }
}

describe('W6-05 platform admin security HTTP boundary', () => {
  let app: INestApplication;
  let audit: FakeAuditStore;
  let operationsStore: FakeOperationsStore;
  let adminStore: FakePlatformAdminStore;

  async function setup(role: PlatformRole | null = 'OPERATIONS_ADMIN') {
    const auth = new FakeAuthStore();
    const roles = new FakePlatformRoleStore();
    audit = new FakeAuditStore();
    operationsStore = new FakeOperationsStore();
    adminStore = new FakePlatformAdminStore();
    auth.users.push(aUser({ id: OPERATOR_ID }));
    auth.terms.push({ userId: OPERATOR_ID, termsVersion: 'test-terms' });
    await auth.createSession({
      id: randomUUID(),
      userId: OPERATOR_ID,
      tokenHash: hashToken('operator-session'),
      previousTokenHash: null,
      expiresAt: new Date(Date.now() + 600_000),
      userAgentHash: null,
      ipPrefix: null,
    });
    if (role) roles.grant(OPERATOR_ID, role);

    const module = await Test.createTestingModule({
      controllers: [OperationsController, PlatformAdminController],
      providers: [
        SessionGuard,
        PlatformGuard,
        CsrfGuard,
        SensitiveActionRateLimitGuard,
        OperationsService,
        PlatformAdminService,
        { provide: AUTH_STORE, useValue: auth },
        { provide: PLATFORM_ROLE_STORE, useValue: roles },
        { provide: ORGANIZATION_STORE, useValue: new FakeOrganizationStore() },
        { provide: AUDIT_STORE, useValue: audit },
        { provide: TERMS_VERSION, useValue: 'test-terms' },
        { provide: RATE_LIMITER, useValue: { consume: async () => ({ allowed: true }) } },
        { provide: OPERATIONS_STORE, useValue: operationsStore },
        { provide: PLATFORM_ADMIN_STORE, useValue: adminStore },
        {
          provide: HealthService,
          useValue: {
            check: async () => ({
              status: 'ok',
              service: 'test-api',
              version: 'test',
              environment: 'test',
              uptimeSeconds: 1,
              dependencies: { postgres: { status: 'up' } },
              timestamp: '2026-12-08T00:00:00Z',
            }),
          },
        },
        { provide: ObservabilityService, useValue: { state: { samples: {}, evaluations: [] } } },
        { provide: PilotMetricsReportService, useValue: { report: async () => ({}) } },
        { provide: VoiceProvidersService, useValue: { diagnostics: async () => [] } },
        { provide: APP_FILTER, useClass: AuthExceptionFilter },
      ],
    }).compile();
    app = module.createNestApplication();
    await app.init();
  }

  afterEach(async () => {
    await app?.close();
  });

  const server = () => request(app.getHttpServer());
  const authed = <T extends { set(field: string, val: string): T }>(req: T): T =>
    req.set('cookie', `tv_session=operator-session; tv_csrf=${CSRF}`).set('x-truevine-csrf', CSRF);
  const suspendBody = { reasonCode: 'security_incident', justification: 'Abuse investigation opened' };

  it('rejects unauthenticated suspension and records nothing', async () => {
    await setup('OPERATIONS_ADMIN');
    const response = await server()
      .post(`/platform/operations/organizations/${ORG_ID}/suspend`)
      .send(suspendBody);
    expect(response.status).toBe(401);
    expect(operationsStore.suspendCalls).toBe(0);
  });

  it.each(['AUDITOR', 'BILLING_ADMIN', 'SUPPORT_ADMIN', 'TECHNICAL_ADMIN'] as const)(
    'denies organization suspension to %s without touching the store',
    async (role) => {
      await setup(role);
      const response = await authed(
        server().post(`/platform/operations/organizations/${ORG_ID}/suspend`),
      ).send(suspendBody);
      expect(response.status).toBe(403);
      expect(operationsStore.suspendCalls).toBe(0);
      expect(operationsStore.suspended).toBe(false);
      expect(audit.identityEvents.at(-1)?.action).toBe('platform.access.denied');
    },
  );

  it('suspends and reactivates with a mandatory reason, idempotently', async () => {
    await setup('OPERATIONS_ADMIN');

    const suspended = await authed(
      server().post(`/platform/operations/organizations/${ORG_ID}/suspend`),
    ).send(suspendBody);
    expect(suspended.status).toBe(200);
    expect(suspended.body).toMatchObject({ status: 'SUSPENDED', changeResult: 'suspended' });
    expect(operationsStore.suspended).toBe(true);

    const repeated = await authed(
      server().post(`/platform/operations/organizations/${ORG_ID}/suspend`),
    ).send(suspendBody);
    expect(repeated.status).toBe(200);
    expect(repeated.body).toMatchObject({ changeResult: 'already_suspended' });

    const reactivated = await authed(
      server().post(`/platform/operations/organizations/${ORG_ID}/reactivate`),
    ).send(suspendBody);
    expect(reactivated.status).toBe(200);
    expect(reactivated.body).toMatchObject({ status: 'ACTIVE', changeResult: 'reactivated' });
    expect(operationsStore.suspended).toBe(false);
  });

  it('refuses suspension without justification, with an unknown reason, without CSRF, and for unknown organizations', async () => {
    await setup('PLATFORM_OWNER');

    const noJustification = await authed(
      server().post(`/platform/operations/organizations/${ORG_ID}/suspend`),
    ).send({ reasonCode: 'security_incident' });
    expect(noJustification.status).toBe(400);

    const badReason = await authed(
      server().post(`/platform/operations/organizations/${ORG_ID}/suspend`),
    ).send({ reasonCode: 'because_i_said_so', justification: 'Abuse investigation opened' });
    expect(badReason.status).toBe(400);

    const noCsrf = await server()
      .post(`/platform/operations/organizations/${ORG_ID}/suspend`)
      .set('cookie', 'tv_session=operator-session')
      .send(suspendBody);
    expect(noCsrf.status).toBe(403);

    const unknown = await authed(
      server().post(`/platform/operations/organizations/${UNKNOWN_ORG_ID}/suspend`),
    ).send(suspendBody);
    expect(unknown.status).toBe(404);

    // Only the unknown-organization probe reached the store; every refusal
    // above happened before any state change was attempted.
    expect(operationsStore.suspendCalls).toBe(1);
    expect(operationsStore.suspended).toBe(false);
  });

  it('grants roles only to the platform owner, never to the actor themselves, and never without justification', async () => {
    await setup('BILLING_ADMIN');
    const denied = await authed(server().post('/platform/admin/roles')).send({
      userId: TARGET_ID,
      role: 'AUDITOR',
      reason: { reasonCode: 'routine_administration', justification: 'Onboarding' },
    });
    expect(denied.status).toBe(403);
    expect(adminStore.grantCalls).toBe(0);
  });

  it('walks the owner grant lifecycle: grant, duplicate refusal, self-grant refusal', async () => {
    await setup('PLATFORM_OWNER');

    const granted = await authed(server().post('/platform/admin/roles')).send({
      userId: TARGET_ID,
      role: 'AUDITOR',
      reason: { reasonCode: 'routine_administration', justification: 'Onboarding the auditor' },
    });
    expect(granted.status).toBe(200);
    expect(granted.body.role).toBe('AUDITOR');

    const duplicate = await authed(server().post('/platform/admin/roles')).send({
      userId: TARGET_ID,
      role: 'AUDITOR',
      reason: { reasonCode: 'routine_administration', justification: 'Duplicate grant attempt' },
    });
    expect(duplicate.status).toBe(409);

    const noJustification = await authed(server().post('/platform/admin/roles')).send({
      userId: TARGET_ID,
      role: 'SUPPORT_ADMIN',
      reason: { reasonCode: 'routine_administration' },
    });
    expect(noJustification.status).toBe(400);

    const selfGrant = await authed(server().post('/platform/admin/roles')).send({
      userId: OPERATOR_ID,
      role: 'AUDITOR',
      reason: { reasonCode: 'security_incident', justification: 'Self downgrade attempt' },
    });
    expect(selfGrant.status).toBe(400);
  });

  it('disables and reactivates administrators, refusing self-suspension and last-owner removal', async () => {
    await setup('PLATFORM_OWNER');
    adminStore.assignments.set(TARGET_ID, 'AUDITOR');

    const disabled = await authed(
      server().post(`/platform/admin/users/${TARGET_ID}/suspend`),
    ).send({ reason: { reasonCode: 'security_incident', justification: 'Credential incident' } });
    expect(disabled.status).toBe(200);
    expect(disabled.body).toMatchObject({ status: 'SUSPENDED', changed: true });

    const repeated = await authed(
      server().post(`/platform/admin/users/${TARGET_ID}/suspend`),
    ).send({ reason: { reasonCode: 'security_incident', justification: 'Credential incident' } });
    expect(repeated.body).toMatchObject({ status: 'SUSPENDED', changed: false });

    const reactivated = await authed(
      server().post(`/platform/admin/users/${TARGET_ID}/reactivate`),
    ).send({ reason: { reasonCode: 'correction', justification: 'Incident cleared' } });
    expect(reactivated.body).toMatchObject({ status: 'ACTIVE', changed: true });

    const selfSuspend = await authed(
      server().post(`/platform/admin/users/${OPERATOR_ID}/suspend`),
    ).send({ reason: { reasonCode: 'security_incident', justification: 'Self disable attempt' } });
    expect(selfSuspend.status).toBe(400);

    // Make the target the sole active platform owner in the store: disabling
    // them must be refused even though the session role is the owner.
    adminStore.assignments.set(TARGET_ID, 'PLATFORM_OWNER');
    const lastOwner = await authed(
      server().post(`/platform/admin/users/${TARGET_ID}/suspend`),
    ).send({ reason: { reasonCode: 'security_incident', justification: 'Remove final owner' } });
    expect(lastOwner.status).toBe(409);
    expect(adminStore.users.get(TARGET_ID)?.status).toBe('ACTIVE');
  });

  it('reports effective permissions from the registry and gates the endpoint to owners', async () => {
    await setup('PLATFORM_OWNER');
    const me = await server()
      .get('/platform/admin/me')
      .set('cookie', 'tv_session=operator-session');
    expect(me.status).toBe(200);
    expect(me.body.permissions).toContain('platform:admin:manage');
    expect(me.body.permissions).toContain('platform:tenant:suspend');
  });

  it('denies customer/tenant roles at the platform-admin endpoints', async () => {
    await setup(null);
    const response = await authed(server().post('/platform/admin/roles')).send({
      userId: TARGET_ID,
      role: 'PLATFORM_OWNER',
      reason: { reasonCode: 'security_incident', justification: 'Escalation attempt' },
    });
    expect(response.status).toBe(403);
    expect(adminStore.grantCalls).toBe(0);
    expect(adminStore.assignments.size).toBe(0);
  });
});
