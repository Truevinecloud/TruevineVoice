/**
 * W2-04 customer RBAC enforcement over real HTTP routes.
 *
 * The guard-level matrix (`authorization.guard.spec.ts`) proves every role
 * against every registry permission. This suite closes the complementary
 * contract: for every customer role, real Nest controllers and guards must
 * allow only the routes that role's permissions grant, refuse everything else
 * with 403 `permission_denied` before any service call, and record a redacted
 * denial without echoing request-body values.
 *
 * Business services are spies; there is no PostgreSQL, Redis or provider.
 */

import { type INestApplication } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import {
  ORGANIZATION_ROLES,
  ORGANIZATION_ROLE_PERMISSIONS,
  hashToken,
  type OrganizationPermission,
} from '@truevine/auth';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { AuthExceptionFilter } from '../src/auth/auth-exception.filter.js';
import { CsrfGuard } from '../src/auth/csrf.guard.js';
import { OrganizationGuard } from '../src/auth/organization.guard.js';
import { SessionGuard } from '../src/auth/session.guard.js';
import {
  AUDIT_STORE,
  AUTH_STORE,
  ORGANIZATION_STORE,
  PLATFORM_ROLE_STORE,
  RATE_LIMITER,
  TERMS_VERSION,
} from '../src/auth/tokens.js';
import { AnalyticsController } from '../src/analytics/analytics.controller.js';
import { AnalyticsService } from '../src/analytics/analytics.service.js';
import { AudioController } from '../src/audio/audio.controller.js';
import { AudioService } from '../src/audio/audio.service.js';
import { BillingController } from '../src/billing/billing.controller.js';
import { BillingService } from '../src/billing/billing.service.js';
import { CampaignActivationService } from '../src/campaigns/campaign-activation.service.js';
import { CampaignsController } from '../src/campaigns/campaigns.controller.js';
import { CampaignsService } from '../src/campaigns/campaigns.service.js';
import { ContactsController } from '../src/contacts/contacts.controller.js';
import { ContactsService } from '../src/contacts/contacts.service.js';
import { CustomRolesController } from '../src/custom-roles/custom-roles.controller.js';
import { CustomRoleService } from '../src/custom-roles/custom-role.service.js';
import { OrganizationsController } from '../src/organizations/organizations.controller.js';
import { OrganizationsService } from '../src/organizations/organizations.service.js';
import {
  FakeAuditStore,
  FakeAuthStore,
  FakeOrganizationStore,
  FakePlatformRoleStore,
  aMembership,
  aSession,
  aUser,
} from './fakes/auth.fakes.js';

const CSRF = 'a'.repeat(64);
const CANARY = 'synthetic-canary-value-that-must-never-appear-in-audit';
const TERMS = '2026-10-01';

type HttpMethod = 'get' | 'post' | 'patch' | 'delete';

interface Probe {
  readonly permission: OrganizationPermission;
  readonly method: HttpMethod;
  readonly path: string;
  readonly body?: Record<string, unknown>;
  readonly headers?: Record<string, string>;
  readonly successStatus: number;
  readonly service: keyof typeof services;
  readonly operation: string;
}

/**
 * One concrete HTTP route per organization permission with an endpoint
 * decorator, plus representative analytics/custom-role consumers.
 * Pause/resume/cancel have no implemented HTTP endpoints here; registry and
 * guard coverage is not evidence of implemented campaign controls.
 */
const probes: readonly Probe[] = [
  { permission: 'organization:read', method: 'get', path: '/organizations/org-1', successStatus: 200, service: 'organizations', operation: 'getProfile' },
  { permission: 'organization:update', method: 'patch', path: '/organizations/org-1', body: { name: 'Renamed', secret: CANARY }, successStatus: 200, service: 'organizations', operation: 'updateProfile' },
  { permission: 'ownership:transfer', method: 'post', path: '/organizations/org-1/ownership/transfer', body: { newOwnerId: 'user-2' }, successStatus: 200, service: 'organizations', operation: 'transferOwnership' },
  { permission: 'member:read', method: 'get', path: '/organizations/org-1/members', successStatus: 200, service: 'organizations', operation: 'listMembers' },
  { permission: 'member:invite', method: 'post', path: '/organizations/org-1/invitations', body: { email: 'invitee@example.test', role: 'VIEWER' }, successStatus: 201, service: 'organizations', operation: 'invite' },
  { permission: 'member:update', method: 'patch', path: '/organizations/org-1/members/user-2', body: { role: 'VIEWER' }, successStatus: 200, service: 'organizations', operation: 'changeMemberRole' },
  { permission: 'member:remove', method: 'delete', path: '/organizations/org-1/members/user-2', successStatus: 204, service: 'organizations', operation: 'removeMember' },
  { permission: 'invitation:read', method: 'get', path: '/organizations/org-1/invitations', successStatus: 200, service: 'organizations', operation: 'listInvitations' },
  { permission: 'invitation:revoke', method: 'delete', path: '/organizations/org-1/invitations/inv-1', successStatus: 204, service: 'organizations', operation: 'revokeInvitation' },
  { permission: 'campaign:read', method: 'get', path: '/organizations/org-1/campaigns', successStatus: 200, service: 'campaigns', operation: 'list' },
  { permission: 'campaign:create', method: 'post', path: '/organizations/org-1/campaigns', body: { name: 'Synthetic draft', secret: CANARY }, successStatus: 201, service: 'campaigns', operation: 'create' },
  { permission: 'campaign:update', method: 'patch', path: '/organizations/org-1/campaigns/campaign-1', body: { name: 'Renamed campaign' }, successStatus: 200, service: 'campaigns', operation: 'update' },
  { permission: 'campaign:delete', method: 'delete', path: '/organizations/org-1/campaigns/campaign-1', successStatus: 204, service: 'campaigns', operation: 'remove' },
  { permission: 'campaign:launch', method: 'post', path: '/organizations/org-1/campaigns/campaign-1/activate', body: {}, headers: { 'idempotency-key': 'w2-04-http-matrix-key' }, successStatus: 200, service: 'activation', operation: 'activate' },
  { permission: 'reporting:read', method: 'get', path: '/organizations/org-1/reports/campaign-status', successStatus: 200, service: 'campaigns', operation: 'statusReport' },
  { permission: 'reporting:read', method: 'get', path: '/organizations/org-1/analytics/summary', successStatus: 200, service: 'analytics', operation: 'summary' },
  { permission: 'contact:read', method: 'get', path: '/organizations/org-1/contacts', successStatus: 200, service: 'contacts', operation: 'listContacts' },
  { permission: 'contact:create', method: 'post', path: '/organizations/org-1/contacts', body: { phoneNumber: '+256700000001', secret: CANARY }, successStatus: 201, service: 'contacts', operation: 'createContact' },
  { permission: 'contact:update', method: 'patch', path: '/organizations/org-1/contacts/contact-1', body: { secret: CANARY }, successStatus: 200, service: 'contacts', operation: 'updateContact' },
  { permission: 'contact:import', method: 'post', path: '/organizations/org-1/contact-imports', body: { secret: CANARY }, successStatus: 201, service: 'contacts', operation: 'startImport' },
  { permission: 'audio:read', method: 'get', path: '/organizations/org-1/audio-assets', successStatus: 200, service: 'audio', operation: 'list' },
  { permission: 'audio:create', method: 'post', path: '/organizations/org-1/audio-assets/tts', body: { name: 'Synthetic', text: 'Hello', secret: CANARY }, successStatus: 201, service: 'audio', operation: 'synthesize' },
  { permission: 'audio:update', method: 'patch', path: '/organizations/org-1/audio-assets/asset-1', body: { name: 'Renamed audio' }, successStatus: 200, service: 'audio', operation: 'updateAsset' },
  { permission: 'audio:delete', method: 'delete', path: '/organizations/org-1/audio-assets/asset-1', successStatus: 200, service: 'audio', operation: 'deleteAsset' },
  { permission: 'billing:read', method: 'get', path: '/organizations/org-1/billing', successStatus: 200, service: 'billing', operation: 'billing' },
  { permission: 'billing:update', method: 'patch', path: '/organizations/org-1/billing', body: { secret: CANARY }, successStatus: 200, service: 'billing', operation: 'saveProfile' },
  { permission: 'billing:update', method: 'patch', path: '/organizations/org-1/spending-cap', body: { spendingCapMinor: '10000' }, successStatus: 200, service: 'organizations', operation: 'updateSpendingCap' },
  { permission: 'wallet:read', method: 'get', path: '/organizations/org-1/wallet', successStatus: 200, service: 'billing', operation: 'wallet' },
  { permission: 'organization:update', method: 'get', path: '/organizations/org-1/roles', successStatus: 200, service: 'customRoles', operation: 'listRoles' },
  { permission: 'member:update', method: 'post', path: '/organizations/org-1/roles/role-1/assignments', body: { userId: 'user-2' }, successStatus: 201, service: 'customRoles', operation: 'assignUser' },
];

function stubService(...operations: string[]) {
  return Object.fromEntries(
    operations.map((operation) => [operation, vi.fn().mockResolvedValue({})]),
  );
}

const services = {
  organizations: stubService('getProfile', 'updateProfile', 'transferOwnership', 'listMembers',
    'invite', 'changeMemberRole', 'removeMember', 'listInvitations', 'revokeInvitation',
    'updateSpendingCap'),
  campaigns: stubService('list', 'create', 'update', 'remove', 'statusReport'),
  activation: Object.assign(stubService('activate'), { activate: vi.fn() }),
  contacts: stubService('listContacts', 'createContact', 'updateContact', 'startImport'),
  audio: stubService('list', 'synthesize', 'updateAsset', 'deleteAsset'),
  analytics: stubService('summary'),
  billing: stubService('billing', 'saveProfile', 'wallet'),
  customRoles: Object.assign(stubService('assignUser'), { listRoles: vi.fn() }),
};

describe('W2-04 customer role enforcement over HTTP', () => {
  let app: INestApplication;
  let auth: FakeAuthStore;
  let organizations: FakeOrganizationStore;
  let audit: FakeAuditStore;

  beforeAll(async () => {
    auth = new FakeAuthStore();
    organizations = new FakeOrganizationStore();
    audit = new FakeAuditStore();
    const module = await Test.createTestingModule({
      controllers: [
        OrganizationsController,
        CampaignsController,
        ContactsController,
        AudioController,
        AnalyticsController,
        BillingController,
        CustomRolesController,
      ],
      providers: [
        SessionGuard,
        OrganizationGuard,
        CsrfGuard,
        { provide: OrganizationsService, useValue: services.organizations },
        { provide: CampaignsService, useValue: services.campaigns },
        { provide: CampaignActivationService, useValue: services.activation },
        { provide: ContactsService, useValue: services.contacts },
        { provide: AudioService, useValue: services.audio },
        { provide: AnalyticsService, useValue: services.analytics },
        { provide: BillingService, useValue: services.billing },
        { provide: CustomRoleService, useValue: services.customRoles },
        { provide: AUTH_STORE, useValue: auth },
        { provide: ORGANIZATION_STORE, useValue: organizations },
        { provide: PLATFORM_ROLE_STORE, useValue: new FakePlatformRoleStore() },
        { provide: AUDIT_STORE, useValue: audit },
        { provide: TERMS_VERSION, useValue: TERMS },
        {
          provide: RATE_LIMITER,
          useValue: { consume: async () => ({ allowed: true, retryAfterMs: 0, remaining: 1000 }) },
        },
        { provide: APP_FILTER, useClass: AuthExceptionFilter },
      ],
    }).compile();
    app = module.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    auth.users.length = 0;
    auth.sessions.length = 0;
    auth.terms.length = 0;
    organizations.memberships.length = 0;
    audit.events.length = 0;
    audit.identityEvents.length = 0;
    services.customRoles.listRoles.mockResolvedValue([]);
    services.activation.activate.mockResolvedValue({
      activation: {
        id: 'exec-1',
        campaignId: 'campaign-1',
        scheduledAt: null,
        perAttemptMinor: 1000n,
        tariffCurrency: 'UGX',
      },
      recipientCount: 0,
      replayed: false,
    });
  });

  async function callAs(
    role: (typeof ORGANIZATION_ROLES)[number],
    probe: Probe,
    foreignTenant = false,
  ) {
    const userId = `user-${role}`;
    const sessionToken = `session-${role}`;
    if (!foreignTenant) {
      auth.users.push(aUser({ id: userId, email: `${role.toLowerCase()}@example.test` }));
      await auth.createSession(aSession({ userId, tokenHash: hashToken(sessionToken) }));
      await auth.recordTermsAcceptance(userId, TERMS);
      organizations.memberships.push(
        aMembership({ organizationId: 'org-1', userId, role }),
      );
    }

    let http = request(app.getHttpServer())
      [probe.method](foreignTenant ? probe.path.replace('/org-1', '/org-foreign') : probe.path)
      .set('cookie', `tv_session=${sessionToken}; tv_csrf=${CSRF}`)
      .set('x-truevine-csrf', CSRF);
    for (const [key, value] of Object.entries(probe.headers ?? {})) {
      http = http.set(key, value);
    }
    if (probe.body) {
      // A forged own-tenant body/query cannot override the foreign path.
      http = http.send({ ...probe.body, organizationId: 'org-1' });
    }
    if (foreignTenant) http = http.query({ organizationId: 'org-1' });
    return http;
  }

  function allOperations() {
    return Object.values(services).flatMap((service) => Object.values(service));
  }

  for (const role of ORGANIZATION_ROLES) {
    for (const probe of probes) {
      const allowed = (ORGANIZATION_ROLE_PERMISSIONS[role] as readonly string[]).includes(
        probe.permission,
      );
      it(`${role} ${probe.method.toUpperCase()} ${probe.path} (${probe.permission}) -> ${allowed ? probe.successStatus : 403}`, async () => {
        const response = await callAs(role, probe);

        if (allowed) {
          expect(response.status).toBe(probe.successStatus);
          expect(services[probe.service][probe.operation]).toHaveBeenCalledTimes(1);
          expect(audit.actions()).not.toContain('authorization.denied');
        } else {
          expect(response.status).toBe(403);
          expect(response.body.error.code).toBe('permission_denied');
          for (const operation of allOperations()) expect(operation).not.toHaveBeenCalled();
          const denial = audit.events.find((event) => event.action === 'authorization.denied');
          expect(denial).toMatchObject({
            organizationId: 'org-1',
            actorUserId: `user-${role}`,
            outcome: 'DENIED',
            scope: 'ORGANIZATION',
          });
          expect(denial?.metadata).toMatchObject({
            permission: probe.permission,
            reason: 'insufficient_permission',
          });
          expect(JSON.stringify(denial?.metadata)).not.toContain(CANARY);
          expect(JSON.stringify(denial)).not.toContain(`session-${role}`);
          expect(JSON.stringify(denial)).not.toContain(CSRF);
        }

        vi.clearAllMocks();
        audit.events.length = 0;
        const foreign = await callAs(role, probe, true);
        expect(foreign.status).toBe(403);
        expect(foreign.body.error.code).toBe('permission_denied');
        for (const operation of allOperations()) expect(operation).not.toHaveBeenCalled();
        expect(audit.events).toContainEqual(expect.objectContaining({
          organizationId: 'org-foreign',
          actorUserId: `user-${role}`,
          action: 'authorization.denied',
          outcome: 'DENIED',
        }));
      });
    }
  }
});
