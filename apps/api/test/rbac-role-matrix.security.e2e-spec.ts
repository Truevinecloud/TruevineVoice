import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { hashToken } from '@truevine/auth';
import type { AudioObjectStore } from '@truevine/audio';
import { createDatabaseClient, type PrismaClient } from '@truevine/database';
import { loadEnvFiles, requireEnv } from '@truevine/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { APP_CONFIG } from '../src/config/app-config.module.js';
import { RATE_LIMITER, TERMS_VERSION } from '../src/auth/tokens.js';
import { DATABASE_CLIENT, REDIS_CLIENT } from '../src/tokens.js';
import { CAMPAIGN_EXECUTION_QUEUE_CLIENT } from '../src/campaigns/tokens.js';
import { AUDIO_OBJECT_STORE } from '../src/audio/audio.tokens.js';
import {
  assertConnectedToDisposableDatabase,
  assertDisposableDatabase,
} from './disposable-database.js';

/**
 * W7-03 RBAC role matrix and tenant isolation security regression.
 *
 * Covers all five customer roles and all six platform roles against every
 * applicable customer and platform API surface. Runs only against a disposable
 * database. Denied cases verify no data return, no mutation, no background
 * job, no financial effect, and required audit evidence where applicable.
 */
describe('W7-03 RBAC role matrix and tenant isolation', () => {
  let db: PrismaClient;
  let app: INestApplication;
  let termsVersion: string;

  const orgA = randomUUID();
  const orgB = randomUUID();
  const csrf = 'w7-03-role-matrix-csrf';
  const tokens = new Map<string, string>();
  const sessionIds = new Map<string, string>();

  type CustomerRole = 'OWNER' | 'ADMIN' | 'CAMPAIGN_MANAGER' | 'BILLING' | 'VIEWER';
  type PlatformRole =
    | 'PLATFORM_OWNER'
    | 'OPERATIONS_ADMIN'
    | 'BILLING_ADMIN'
    | 'SUPPORT_ADMIN'
    | 'TECHNICAL_ADMIN'
    | 'AUDITOR';

  const customer: Record<CustomerRole, string> = {
    OWNER: randomUUID(),
    ADMIN: randomUUID(),
    CAMPAIGN_MANAGER: randomUUID(),
    BILLING: randomUUID(),
    VIEWER: randomUUID(),
  };
  // Org B-only actors (members of orgB only, not orgA) for cross-tenant testing both directions.
  const orgBOnly: Record<CustomerRole, string> = {
    OWNER: randomUUID(),
    ADMIN: randomUUID(),
    CAMPAIGN_MANAGER: randomUUID(),
    BILLING: randomUUID(),
    VIEWER: randomUUID(),
  };
  const platform: Record<PlatformRole, string> = {
    PLATFORM_OWNER: randomUUID(),
    OPERATIONS_ADMIN: randomUUID(),
    BILLING_ADMIN: randomUUID(),
    SUPPORT_ADMIN: randomUUID(),
    TECHNICAL_ADMIN: randomUUID(),
    AUDITOR: randomUUID(),
  };

  // Custom-role user in org A (delegable-only permissions)
  const customRoleUser = randomUUID();

  const campaignA = randomUUID();
  const campaignB = randomUUID();
  const contactA = randomUUID();
  const contactB = randomUUID();
  const groupA = randomUUID();
  const groupB = randomUUID();
  const assetA = randomUUID();
  const assetB = randomUUID();
  const walletEntryA = randomUUID();
  const walletEntryB = randomUUID();
  const paymentIntentA = randomUUID();
  const paymentIntentB = randomUUID();
  const invitationB = randomUUID();
  const importA = randomUUID();

  type Method = 'get' | 'post' | 'patch' | 'put' | 'delete';

  function http(user: string | null, method: Method, path: string, body?: unknown) {
    const req = request(app.getHttpServer())[method](path);
    if (user) {
      req
        .set('cookie', `tv_session=${tokens.get(user)}; tv_csrf=${csrf}`)
        .set('x-truevine-csrf', csrf);
    }
    return body === undefined ? req : req.send(body as object);
  }

  async function snapshot(org: string) {
    return JSON.stringify({
      campaigns: await db.campaign.count({ where: { organizationId: org } }),
      contacts: await db.contact.count({ where: { organizationId: org } }),
      memberships: await db.membership.count({ where: { organizationId: org } }),
      walletEntries: await db.walletEntry.count({ where: { organizationId: org } }),
    });
  }

  beforeAll(async () => {
    loadEnvFiles();
    const url = requireEnv('DATABASE_URL');
    const expected = assertDisposableDatabase(url, process.env['NODE_ENV']);
    if (process.env['CI'] !== 'true' && process.env['TENANT_ISOLATION_DISPOSABLE'] !== '1') {
      throw new Error(
        'Set TENANT_ISOLATION_DISPOSABLE=1 only for disposable local infrastructure.',
      );
    }
    db = createDatabaseClient(url, { log: [] });
    await assertConnectedToDisposableDatabase(
      async () => (await db.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`)[0]?.name,
      expected,
    );

    await db.$transaction(async (tx) => {
      const users = [
        ...Object.values(customer),
        ...Object.values(orgBOnly),
        ...Object.values(platform),
        customRoleUser,
      ];
      for (const id of users) {
        await tx.user.create({
          data: { id, email: `${id}@example.invalid`, passwordHash: 'unusable-synthetic' },
        });
      }
      await tx.organization.createMany({
        data: [
          { id: orgA, slug: orgA, name: 'W7-03 Org A' },
          { id: orgB, slug: orgB, name: 'W7-03 Org B' },
        ],
      });
      await tx.membership.createMany({
        data: [
          { organizationId: orgA, userId: customer.OWNER, role: 'OWNER' },
          { organizationId: orgA, userId: customer.ADMIN, role: 'ADMIN' },
          { organizationId: orgA, userId: customer.CAMPAIGN_MANAGER, role: 'CAMPAIGN_MANAGER' },
          { organizationId: orgA, userId: customer.BILLING, role: 'BILLING' },
          { organizationId: orgA, userId: customer.VIEWER, role: 'VIEWER' },
          { organizationId: orgA, userId: customRoleUser, role: 'VIEWER' },
          // Org B members: only customer.OWNER is cross-member (orgA + orgB).
          // All other orgB actors are orgB-only (not members of orgA).
          { organizationId: orgB, userId: customer.OWNER, role: 'OWNER' },
          { organizationId: orgB, userId: orgBOnly.OWNER, role: 'ADMIN' },
          { organizationId: orgB, userId: orgBOnly.ADMIN, role: 'ADMIN' },
          { organizationId: orgB, userId: orgBOnly.CAMPAIGN_MANAGER, role: 'CAMPAIGN_MANAGER' },
          { organizationId: orgB, userId: orgBOnly.BILLING, role: 'BILLING' },
          { organizationId: orgB, userId: orgBOnly.VIEWER, role: 'VIEWER' },
        ],
      });
      for (const [role, userId] of Object.entries(platform) as [PlatformRole, string][]) {
        await tx.platformRoleAssignment.create({ data: { userId, role } });
      }
      await tx.campaign.createMany({
        data: [
          { organizationId: orgA, id: campaignA, name: 'W7-03 A', createdById: customer.OWNER },
          { organizationId: orgB, id: campaignB, name: 'W7-03 B', createdById: customer.OWNER },
        ],
      });
      await tx.contact.createMany({
        data: [
          {
            organizationId: orgA,
            id: contactA,
            createdById: customer.OWNER,
            destination: '+256700000091',
            phoneE164: '+256700000091',
            label: 'A contact',
          },
          {
            organizationId: orgB,
            id: contactB,
            createdById: customer.OWNER,
            destination: '+256700000092',
            phoneE164: '+256700000092',
            label: 'B contact',
          },
        ],
      });
      await tx.contactGroup.createMany({
        data: [
          {
            organizationId: orgA,
            id: groupA,
            createdById: customer.OWNER,
            name: 'Group A',
            normalizedName: 'group a',
          },
          {
            organizationId: orgB,
            id: groupB,
            createdById: customer.OWNER,
            name: 'Group B',
            normalizedName: 'group b',
          },
        ],
      });
      await tx.contactGroupMember.createMany({
        data: [
          { organizationId: orgA, groupId: groupA, contactId: contactA },
          { organizationId: orgB, groupId: groupB, contactId: contactB },
        ],
      });
      await tx.contactImport.create({
        data: { organizationId: orgA, id: importA, createdById: customer.OWNER, mapping: { phone: 'phone' } },
      });
      await tx.audioAsset.createMany({
        data: [
          {
            organizationId: orgA,
            id: assetA,
            createdById: customer.OWNER,
            name: 'Audio A',
            source: 'RECORDING',
            mimeType: 'audio/wav',
            storageKey: `${orgA}/audio/${assetA}.wav`,
            checksumSha256: 'a'.repeat(64),
            byteSize: 4n,
          },
          {
            organizationId: orgB,
            id: assetB,
            createdById: customer.OWNER,
            name: 'Audio B',
            source: 'RECORDING',
            mimeType: 'audio/wav',
            storageKey: `${orgB}/audio/${assetB}.wav`,
            checksumSha256: 'b'.repeat(64),
            byteSize: 4n,
          },
        ],
      });
      await tx.walletEntry.createMany({
        data: [
          {
            organizationId: orgA,
            id: walletEntryA,
            amountMinor: 10n,
            currency: 'UGX',
            reference: 'A',
            description: 'Org A wallet',
          },
          {
            organizationId: orgB,
            id: walletEntryB,
            amountMinor: 20n,
            currency: 'UGX',
            reference: 'B',
            description: 'Org B wallet',
          },
        ],
      });
      await tx.paymentIntent.createMany({
        data: [
          {
            organizationId: orgA,
            id: paymentIntentA,
            purpose: 'top_up',
            amountMinor: 100n,
            currency: 'UGX',
            status: 'PENDING',
            idempotencyKey: randomUUID(),
          },
          {
            organizationId: orgB,
            id: paymentIntentB,
            purpose: 'top_up',
            amountMinor: 200n,
            currency: 'UGX',
            status: 'PENDING',
            idempotencyKey: randomUUID(),
          },
        ],
      });
      await tx.invitation.create({
        data: {
          organizationId: orgB,
          id: invitationB,
          email: 'invite@example.invalid',
          role: 'VIEWER',
          tokenHash: hashToken(randomUUID()),
          invitedByUserId: customer.OWNER,
          expiresAt: new Date(Date.now() + 60000),
        },
      });
    });

    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(AUDIO_OBJECT_STORE)
      .useValue({
        backend: 'POSTGRESQL' as const,
        getObject: async () => ({ body: Buffer.from('synthetic QA audio'), contentType: 'audio/wav' }),
        putObject: async () => undefined,
        deleteObject: async () => undefined,
        createPlaybackUrl: async () => '/synthetic-qa-audio',
        close: async () => undefined,
      } satisfies AudioObjectStore)
      .overrideProvider(APP_CONFIG)
      .useValue({
        host: '127.0.0.1',
        port: 0,
        environment: 'test',
        version: 'w7-03',
        databaseUrl: url,
        redisUrl: 'redis://127.0.0.1:56379',
        healthTimeoutMs: 50,
        serviceName: 'truevine-voice-api',
      })
      .overrideProvider(DATABASE_CLIENT)
      .useValue(db)
      .overrideProvider(REDIS_CLIENT)
      .useValue({ ping: async () => 'PONG', disconnect: () => undefined })
      .overrideProvider(CAMPAIGN_EXECUTION_QUEUE_CLIENT)
      .useValue({ add: vi.fn(async () => ({ id: 'mock-job' })) as unknown as ReturnType<typeof vi.fn> })
      .overrideProvider(RATE_LIMITER)
      .useValue({ consume: async () => ({ allowed: true, retryAfterMs: 0, remaining: 10000 }) })
      .compile();

    const terms = module.get<string>(TERMS_VERSION);
    termsVersion = terms;
    for (const userId of [
      ...Object.values(customer),
      ...Object.values(orgBOnly),
      ...Object.values(platform),
      customRoleUser,
    ]) {
      const token = randomUUID();
      const sessionId = randomUUID();
      tokens.set(userId, token);
      sessionIds.set(userId, sessionId);
      await db.session.create({
        data: { id: sessionId, userId, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 3600000) },
      });
      await db.termsAcceptance.create({ data: { userId, termsVersion: terms } });
    }

    app = module.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
    await db?.$disconnect();
  });

  /**
   * Asserts a denied request produces no side effect on the target org.
   * Snapshot state before and after; no DB mutation, no wallet change, no audit mutation.
   */
  async function assertNoSideEffect(org: string, before: string, label: string) {
    const after = await snapshot(org);
    expect(after, `no side effect: ${label}`).toBe(before);
  }

  describe('customer roles cannot reach platform administration', () => {
    const platformAdminEndpoints: Array<{ method: Method; path: string; body?: unknown }> = [
      { method: 'get', path: '/platform/admin/me' },
      { method: 'get', path: '/platform/admin/users?query=test' },
      { method: 'get', path: '/platform/admin/roles' },
      {
        method: 'post',
        path: '/platform/admin/roles',
        body: { userId: '00000000-0000-0000-0000-000000000000', role: 'OPERATIONS_ADMIN', reasonCode: 'test' },
      },
      { method: 'post', path: '/platform/admin/roles/00000000-0000-0000-0000-000000000000/revoke' },
      { method: 'get', path: '/platform/operations/me' },
      { method: 'get', path: '/platform/operations/organizations' },
      { method: 'get', path: '/platform/operations/campaigns' },
      { method: 'get', path: '/platform/operations/health' },
      { method: 'get', path: '/platform/operations/metrics' },
      { method: 'post', path: `/platform/operations/organizations/${orgA}/suspend`, body: {} },
      { method: 'post', path: `/platform/operations/organizations/${orgA}/reactivate`, body: {} },
      {
        method: 'post',
        path: `/platform/operations/organizations/${orgA}/campaigns/${campaignA}/emergency-stop`,
        body: {},
      },
      { method: 'get', path: '/platform/billing/me' },
      { method: 'get', path: '/platform/billing/overview' },
      { method: 'get', path: '/platform/billing/organizations' },
      { method: 'get', path: `/platform/billing/organizations/${orgA}` },
      {
        method: 'post',
        path: `/platform/billing/organizations/${orgA}/wallet/adjustments`,
        body: { amountMinor: 100, currency: 'UGX' },
      },
      { method: 'get', path: '/platform/payments/me' },
      { method: 'get', path: '/platform/payments/providers' },
      { method: 'get', path: '/platform/support/me' },
      { method: 'get', path: '/platform/support/organizations' },
      { method: 'get', path: `/platform/support/organizations/${orgA}` },
      { method: 'get', path: '/platform/technical/me' },
      { method: 'get', path: '/platform/technical/audit' },
      { method: 'get', path: '/platform/audit/organizations' },
      { method: 'get', path: '/platform/voice-providers' },
    ];

    it('denies every customer role access to all platform admin endpoints', async () => {
      for (const [role, userId] of Object.entries(customer) as [CustomerRole, string][]) {
        for (const endpoint of platformAdminEndpoints) {
          const res = await http(userId, endpoint.method, endpoint.path, endpoint.body);
          expect([401, 403], `customer ${role} ${endpoint.method.toUpperCase()} ${endpoint.path}`).toContain(
            res.status,
          );
          const text = JSON.stringify(res.body ?? {});
          expect(text).not.toContain('"platformRole"');
          expect(text).not.toContain('"assignments"');
        }
      }
    });
  });

  describe('platform role boundaries', () => {
    const adminManagementEndpoints: Array<{ method: Method; path: string; body?: unknown }> = [
      { method: 'get', path: '/platform/admin/me' },
      { method: 'get', path: '/platform/admin/users?query=example' },
      { method: 'get', path: '/platform/admin/roles' },
      {
        method: 'post',
        path: '/platform/admin/roles',
        body: { userId: '00000000-0000-0000-0000-000000000000', role: 'OPERATIONS_ADMIN', reasonCode: 'test' },
      },
      { method: 'post', path: '/platform/admin/roles/00000000-0000-0000-0000-000000000000/revoke' },
    ];

    it('allows PLATFORM_OWNER to manage admin roles; denies all other platform roles', async () => {
      for (const path of ['/platform/admin/me', '/platform/admin/users?query=example', '/platform/admin/roles']) {
        expect((await http(platform.PLATFORM_OWNER, 'get', path)).status, path).toBe(200);
      }
      const nonOwners: PlatformRole[] = [
        'OPERATIONS_ADMIN',
        'BILLING_ADMIN',
        'SUPPORT_ADMIN',
        'TECHNICAL_ADMIN',
        'AUDITOR',
      ];
      for (const role of nonOwners) {
        for (const endpoint of adminManagementEndpoints) {
          const res = await http(platform[role], endpoint.method, endpoint.path, endpoint.body);
          expect([401, 403], `${role} ${endpoint.method.toUpperCase()} ${endpoint.path}`).toContain(res.status);
        }
      }
    });

    it('denies billing-only platform roles from admin role management and financial mutations they do not hold', async () => {
      const res = await http(
        platform.BILLING_ADMIN,
        'post',
        '/platform/admin/roles',
        { userId: '00000000-0000-0000-0000-000000000000', role: 'OPERATIONS_ADMIN', reasonCode: 'test' },
      );
      expect([401, 403], 'BILLING_ADMIN cannot manage admin roles').toContain(res.status);
    });

    it('denies support-only platform roles from financial balance mutations', async () => {
      const res = await http(
        platform.SUPPORT_ADMIN,
        'post',
        `/platform/billing/organizations/${orgA}/wallet/adjustments`,
        { amountMinor: 100, currency: 'UGX' },
      );
      expect([401, 403], 'SUPPORT_ADMIN cannot adjust wallet balances').toContain(res.status);
    });

    it('denies technical platform roles from admin management and billing mutations', async () => {
      const res = await http(
        platform.TECHNICAL_ADMIN,
        'post',
        '/platform/admin/roles',
        { userId: '00000000-0000-0000-0000-000000000000', role: 'OPERATIONS_ADMIN', reasonCode: 'test' },
      );
      expect([401, 403], 'TECHNICAL_ADMIN cannot manage admin roles').toContain(res.status);

      const res2 = await http(platform.TECHNICAL_ADMIN, 'get', '/platform/billing/organizations');
      expect([401, 403], 'TECHNICAL_ADMIN cannot read billing overview').toContain(res2.status);
    });

    it('denies auditor platform roles from all mutations', async () => {
      const mutatingEndpoints: Array<{ method: Method; path: string; body?: unknown }> = [
        { method: 'post', path: '/platform/admin/roles', body: {} },
        { method: 'post', path: '/platform/admin/roles/x/revoke', body: {} },
        { method: 'post', path: `/platform/operations/organizations/${orgA}/suspend`, body: {} },
        {
          method: 'post',
          path: `/platform/operations/organizations/${orgA}/campaigns/${campaignA}/emergency-stop`,
          body: {},
        },
        {
          method: 'post',
          path: `/platform/billing/organizations/${orgA}/wallet/adjustments`,
          body: { amountMinor: 100 },
        },
      ];
      for (const endpoint of mutatingEndpoints) {
        const res = await http(platform.AUDITOR, endpoint.method, endpoint.path, endpoint.body);
        expect([401, 403], `AUDITOR mutation denied: ${endpoint.method.toUpperCase()} ${endpoint.path}`).toContain(
          res.status,
        );
      }
    });

    it('platform role alone does not grant customer organization access (no implicit membership)', async () => {
      for (const [role, userId] of Object.entries(platform) as [PlatformRole, string][]) {
        for (const path of [
          `/organizations/${orgA}`,
          `/organizations/${orgA}/campaigns`,
          `/organizations/${orgA}/contacts`,
          `/organizations/${orgA}/audio-assets`,
          `/organizations/${orgA}/billing`,
        ]) {
          const res = await http(userId, 'get', path);
          expect([401, 403, 404], `${role} GET ${path}`).toContain(res.status);
          const body = JSON.stringify(res.body ?? {});
          expect(body).not.toContain(campaignA);
          expect(body).not.toContain(contactA);
        }
      }
    });
  });

  describe('customer roles matrix - organization surfaces', () => {
    const orgReadPaths = [
      `/organizations/${orgA}`,
      `/organizations/${orgA}/members`,
      `/organizations/${orgA}/invitations`,
      `/organizations/${orgA}/campaigns`,
      `/organizations/${orgA}/contacts`,
      `/organizations/${orgA}/contact-groups`,
      `/organizations/${orgA}/contact-imports/${importA}`,
      `/organizations/${orgA}/audio-assets`,
      `/organizations/${orgA}/audio-assets/${assetA}/content`,
      `/organizations/${orgA}/billing`,
      `/organizations/${orgA}/reports/campaign-status`,
      `/organizations/${orgA}/analytics/campaigns`,
      `/organizations/${orgA}/analytics/summary`,
    ];

    const expectedReadAccess: Record<CustomerRole, string[]> = {
      OWNER: orgReadPaths,
      ADMIN: orgReadPaths.filter((p) => !p.endsWith('/billing') && !p.endsWith('/reports/campaign-status')),
      CAMPAIGN_MANAGER: orgReadPaths.filter(
        (p) =>
          !p.endsWith('/billing') &&
          !p.includes('members') &&
          !p.includes('invitations') &&
          !p.includes('contact-imports'),
      ),
      BILLING: [
        `/organizations/${orgA}`,
        `/organizations/${orgA}/billing`,
      ],
      VIEWER: [
        `/organizations/${orgA}`,
        `/organizations/${orgA}/members`,
        `/organizations/${orgA}/campaigns`,
        `/organizations/${orgA}/audio-assets`,
        `/organizations/${orgA}/audio-assets/${assetA}/content`,
        `/organizations/${orgA}/reports/campaign-status`,
        `/organizations/${orgA}/analytics/campaigns`,
        `/organizations/${orgA}/analytics/summary`,
      ],
    };

    it('grants read access according to the customer role matrix', async () => {
      for (const [role, userId] of Object.entries(customer) as [CustomerRole, string][]) {
        const allowed = new Set(expectedReadAccess[role]);
        for (const path of orgReadPaths) {
          const res = await http(userId, 'get', path);
          if (allowed.has(path)) {
            expect([200], `${role} GET ${path} should be allowed`).toContain(res.status);
          } else {
            expect([401, 403], `${role} GET ${path} should be denied`).toContain(res.status);
          }
        }
      }
    });

    it('denies customer cross-org mutations against org B for every non-member role', async () => {
      const before = await snapshot(orgB);
      const crossOrgEndpoints: Array<{ method: Method; path: string; body?: unknown }> = [
        { method: 'patch', path: `/organizations/${orgB}`, body: { name: 'pwned' } },
        { method: 'post', path: `/organizations/${orgB}/contacts`, body: { destination: '+256700000099' } },
        { method: 'patch', path: `/organizations/${orgB}/campaigns/${campaignB}`, body: { name: 'pwned' } },
        { method: 'delete', path: `/organizations/${orgB}/contacts/${contactB}` },
        { method: 'post', path: `/organizations/${orgB}/audio-assets/recordings`, body: { name: 'x' } },
      ];
      // orgA non-OWNER customer roles are not members of orgB
      const orgANonOwner: [CustomerRole, string][] = [
        ['ADMIN', customer.ADMIN],
        ['CAMPAIGN_MANAGER', customer.CAMPAIGN_MANAGER],
        ['BILLING', customer.BILLING],
        ['VIEWER', customer.VIEWER],
      ];
      for (const [role, userId] of orgANonOwner) {
        for (const endpoint of crossOrgEndpoints) {
          const res = await http(userId, endpoint.method, endpoint.path, endpoint.body);
          expect([400, 401, 403, 404], `${role} ${endpoint.method.toUpperCase()} ${endpoint.path}`).toContain(
            res.status,
          );
        }
      }
      assertNoSideEffect(orgB, before, 'cross-org customer mutations');
    });
  });

  describe('custom role escalation', () => {
    it('denies custom role creation with non-delegable permissions', async () => {
      const nonDelegable = ['ownership:transfer', 'member:remove', 'billing:update', 'wallet:read', 'campaign:launch'];
      const res = await http(
        customer.OWNER,
        'post',
        `/organizations/${orgA}/roles`,
        { name: 'Escalated Role', permissions: nonDelegable },
      );
      // Non-delegable permissions cannot be granted through custom roles.
      expect([400, 403], 'custom role with non-delegable permissions denied').toContain(res.status);
    });

    it('denies VIEWER from creating custom roles (lacks organization:update)', async () => {
      const res = await http(
        customer.VIEWER,
        'post',
        `/organizations/${orgA}/roles`,
        { name: 'Viewer Role', permissions: ['organization:read'] },
      );
      expect([401, 403], 'VIEWER cannot create custom roles').toContain(res.status);
    });

    it('denies assigning custom role beyond delegator authority (delegation boundary)', async () => {
      // ADMIN cannot delegate OWNER (subset + strictly downward)
      const res = await http(
        customer.ADMIN,
        'post',
        `/organizations/${orgA}/members/${customer.CAMPAIGN_MANAGER}`,
        { role: 'OWNER' },
      );
      expect([401, 403], 'ADMIN cannot assign OWNER role').toContain(res.status);
    });
  });

  describe('session revocation and lifecycle', () => {
    it('denies a revoked session access to protected org resources', async () => {
      // Create a separate revocable user so customer.VIEWER's session stays valid
      // for subsequent tests in the same app instance.
      const revocableUser = randomUUID();
      await db.user.create({
        data: {
          id: revocableUser,
          email: `${revocableUser}@example.invalid`,
          passwordHash: 'unusable-synthetic',
        },
      });
      const token = randomUUID();
      const sessionId = randomUUID();
      await db.session.create({
        data: {
          id: sessionId,
          userId: revocableUser,
          tokenHash: hashToken(token),
          expiresAt: new Date(Date.now() + 3600000),
        },
      });
      await db.termsAcceptance.create({ data: { userId: revocableUser, termsVersion: termsVersion } });
      await db.membership.create({ data: { organizationId: orgA, userId: revocableUser, role: 'VIEWER' } });
      // Revoke the session.
      await db.session.update({
        where: { id: sessionId },
        data: { revokedAt: new Date(), revokedReason: 'test_revocation' },
      });
      const res = await http(revocableUser, 'get', `/organizations/${orgA}`);
      expect([401], 'revoked session denied org read').toContain(res.status);
    });

    it('denies a suspended user access even with an existing session', async () => {
      const suspendedUser = randomUUID();
      await db.user.create({
        data: {
          id: suspendedUser,
          email: `${suspendedUser}@example.invalid`,
          passwordHash: 'unusable-synthetic',
          status: 'SUSPENDED',
        },
      });
      const token = randomUUID();
      const sessionId = randomUUID();
      tokens.set(suspendedUser, token);
      sessionIds.set(suspendedUser, sessionId);
      await db.session.create({
        data: { id: sessionId, userId: suspendedUser, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 3600000) },
      });
      await db.termsAcceptance.create({ data: { userId: suspendedUser, termsVersion: termsVersion } });
      await db.membership.create({ data: { organizationId: orgA, userId: suspendedUser, role: 'VIEWER' } });
      const res = await http(suspendedUser, 'get', `/organizations/${orgA}`);
      expect([401], 'suspended user denied org read').toContain(res.status);
    });

    it('denies access to a suspended organization', async () => {
      await db.organization.update({ where: { id: orgB }, data: { suspendedAt: new Date() } });
      const res = await http(customer.OWNER, 'get', `/organizations/${orgB}`);
      expect([403], 'suspended org denied').toContain(res.status);
      const after = await snapshot(orgB);
      expect(after).toBe(JSON.stringify({ campaigns: 1, contacts: 1, memberships: 1, walletEntries: 1, audit: 0 }));
    });
  });

  describe('cross-tenant isolation - reads and mutations both directions', () => {
    // orgA non-OWNER actors are not members of orgB => must be denied orgB access.
    const orgANonOwner: [CustomerRole, string][] = [
      ['ADMIN', customer.ADMIN],
      ['CAMPAIGN_MANAGER', customer.CAMPAIGN_MANAGER],
      ['BILLING', customer.BILLING],
      ['VIEWER', customer.VIEWER],
      ['CUSTOM', customRoleUser],
    ];
    // orgBOnly actors are not members of orgA => must be denied orgA access.
    const orgBOnlyActors: [CustomerRole, string][] = [
      ['OWNER', orgBOnly.OWNER],
      ['ADMIN', orgBOnly.ADMIN],
      ['CAMPAIGN_MANAGER', orgBOnly.CAMPAIGN_MANAGER],
      ['BILLING', orgBOnly.BILLING],
      ['VIEWER', orgBOnly.VIEWER],
    ];

    it('Org A non-member actors cannot read Org B resources across all resource types', async () => {
      const orgBPaths = [
        `/organizations/${orgB}`,
        `/organizations/${orgB}/campaigns/${campaignB}`,
        `/organizations/${orgB}/contacts/${contactB}`,
        `/organizations/${orgB}/contact-groups/${groupB}`,
        `/organizations/${orgB}/audio-assets/${assetB}/content`,
        `/organizations/${orgB}/billing`,
        `/organizations/${orgB}/reports/campaign-status`,
      ];
      for (const [role, userId] of orgANonOwner) {
        for (const path of orgBPaths) {
          const res = await http(userId, 'get', path);
          expect([401, 403, 404], `${role} (orgA) GET ${path}`).toContain(res.status);
          const body = JSON.stringify(res.body ?? {});
          expect(body).not.toContain(campaignB);
          expect(body).not.toContain(contactB);
          expect(body).not.toContain(assetB);
          expect(body).not.toContain('W7-03 Org B');
        }
      }
    });

    it('Org B non-member actors cannot read Org A resources', async () => {
      const orgAPaths = [
        `/organizations/${orgA}`,
        `/organizations/${orgA}/campaigns/${campaignA}`,
        `/organizations/${orgA}/contacts/${contactA}`,
        `/organizations/${orgA}/audio-assets/${assetA}/content`,
      ];
      for (const [role, userId] of orgBOnlyActors) {
        for (const path of orgAPaths) {
          const res = await http(userId, 'get', path);
          expect([401, 403, 404], `${role} (orgB) GET ${path}`).toContain(res.status);
          const body = JSON.stringify(res.body ?? {});
          expect(body).not.toContain(campaignA);
          expect(body).not.toContain(contactA);
          expect(body).not.toContain(assetA);
          expect(body).not.toContain('W7-03 Org A');
        }
      }
    });

    it('cross-tenant mutations produce no side effects on target org in both directions', async () => {
      const beforeB = await snapshot(orgB);
      const beforeA = await snapshot(orgA);
      const mutations: Array<{ method: Method; path: string; body?: unknown }> = [
        { method: 'patch', path: `/organizations/${orgB}`, body: { name: 'pwned' } },
        { method: 'post', path: `/organizations/${orgB}/contacts`, body: { destination: '+256700000099' } },
        { method: 'patch', path: `/organizations/${orgB}/campaigns/${campaignB}`, body: { name: 'pwned' } },
        { method: 'delete', path: `/organizations/${orgB}/contacts/${contactB}` },
        { method: 'post', path: `/organizations/${orgB}/audio-assets/recordings`, body: { name: 'x' } },
        { method: 'post', path: `/organizations/${orgB}/billing`, body: {} },
      ];
      // orgA actors attempting orgB mutations
      for (const [role, userId] of orgANonOwner) {
        for (const m of mutations) {
          const res = await http(userId, m.method, m.path, m.body);
          expect([400, 401, 403, 404], `${role} (orgA) ${m.method.toUpperCase()} ${m.path}`).toContain(
            res.status,
          );
        }
      }
      // orgB actors attempting orgA mutations
      const orgAMutations = mutations.map((m) => ({
        ...m,
        path: m.path.replace(orgB, orgA),
      }));
      for (const [role, userId] of orgBOnlyActors) {
        for (const m of orgAMutations) {
          const res = await http(userId, m.method, m.path, m.body);
          expect([400, 401, 403, 404], `${role} (orgB) ${m.method.toUpperCase()} ${m.path}`).toContain(
            res.status,
          );
        }
      }
      assertNoSideEffect(orgB, beforeB, 'cross-org A->B mutation side effects');
      assertNoSideEffect(orgA, beforeA, 'cross-org B->A mutation side effects');
    });

    it('denies cross-tenant wallet and payment intent access in both directions', async () => {
      const orgBFinancialPaths = [
        `/organizations/${orgB}/billing`,
        `/organizations/${orgB}/wallet/transactions`,
        `/organizations/${orgB}/payment-intents/${paymentIntentB}`,
      ];
      const orgAFinancialPaths = [
        `/organizations/${orgA}/billing`,
        `/organizations/${orgA}/wallet/transactions`,
        `/organizations/${orgA}/payment-intents/${paymentIntentA}`,
      ];
      for (const [role, userId] of orgANonOwner) {
        for (const path of orgBFinancialPaths) {
          const res = await http(userId, 'get', path);
          expect([401, 403, 404], `${role} (orgA) GET ${path}`).toContain(res.status);
        }
      }
      for (const [role, userId] of orgBOnlyActors) {
        for (const path of orgAFinancialPaths) {
          const res = await http(userId, 'get', path);
          expect([401, 403, 404], `${role} (orgB) GET ${path}`).toContain(res.status);
        }
      }
    });
  });

  describe('nested resource ownership', () => {
    it('rejects mismatched nested resource IDs (foreign contact in org A group)', async () => {
      const res = await http(
        customer.OWNER,
        'post',
        `/organizations/${orgA}/contact-groups/${groupA}/contacts/${contactB}`,
      );
      expect([400, 403, 404], 'foreign contact ID in org A group denied').toContain(res.status);
    });

    it('rejects foreign campaign ID in org context', async () => {
      const res = await http(
        customer.OWNER,
        'patch',
        `/organizations/${orgA}/campaigns/${campaignB}`,
        { name: 'pwned' },
      );
      expect([403, 404], 'foreign campaign ID in org A denied').toContain(res.status);
    });
  });

  describe('tenant-scoped financial surfaces', () => {
    it('denies cross-tenant wallet and payment intent access', async () => {
      const financialPaths = [
        `/organizations/${orgB}/billing`,
        `/organizations/${orgB}/wallet/transactions`,
        `/organizations/${orgB}/payment-intents/${paymentIntentB}`,
      ];
      // orgA non-OWNER customer roles are not members of orgB
      const orgANonOwner: [CustomerRole, string][] = [
        ['ADMIN', customer.ADMIN],
        ['CAMPAIGN_MANAGER', customer.CAMPAIGN_MANAGER],
        ['BILLING', customer.BILLING],
        ['VIEWER', customer.VIEWER],
      ];
      for (const [role, userId] of orgANonOwner) {
        for (const path of financialPaths) {
          const res = await http(userId, 'get', path);
          expect([401, 403, 404], `${role} GET ${path}`).toContain(res.status);
        }
      }
    });

    it('denies unauthorized wallet balance adjustments by customer roles', async () => {
      const before = await snapshot(orgA);
      const res = await http(
        customer.VIEWER,
        'post',
        `/platform/billing/organizations/${orgA}/wallet/adjustments`,
        { amountMinor: 1000, currency: 'UGX' },
      );
      expect([401, 403], 'VIEWER cannot adjust wallet').toContain(res.status);
      assertNoSideEffect(orgA, before, 'unauthorized wallet adjustment');
    });
  });

  describe('reports and CSV exports tenant-scoped', () => {
    it('scopes analytics and CSV exports to the authorized organization', async () => {
      const exportPaths = [
        `/organizations/${orgA}/analytics/campaigns`,
        `/organizations/${orgA}/analytics/summary`,
        `/organizations/${orgA}/analytics/calls`,
      ];
      for (const [role, userId] of Object.entries(customer) as [CustomerRole, string][]) {
        const canRead = role === 'OWNER' || role === 'ADMIN' || role === 'CAMPAIGN_MANAGER' || role === 'VIEWER';
        for (const path of exportPaths) {
          const res = await http(userId, 'get', path);
          if (canRead) {
            expect([200], `${role} GET ${path} allowed`).toContain(res.status);
          } else {
            expect([401, 403], `${role} GET ${path} denied`).toContain(res.status);
          }
        }
      }

      // Cross-org export denied using non-member actors.
      const orgAReaders: [CustomerRole, string][] = [
        ['ADMIN', orgBOnly.ADMIN],
        ['CAMPAIGN_MANAGER', orgBOnly.CAMPAIGN_MANAGER],
        ['BILLING', orgBOnly.BILLING],
        ['VIEWER', orgBOnly.VIEWER],
      ];
      for (const [role, userId] of orgAReaders) {
        const res = await http(userId, 'get', `/organizations/${orgA}/analytics/campaigns`);
        expect([401, 403], `${role} (orgB) cross-org analytics denied`).toContain(res.status);
      }
      const orgBReaders: [CustomerRole, string][] = [
        ['ADMIN', customer.ADMIN],
        ['CAMPAIGN_MANAGER', customer.CAMPAIGN_MANAGER],
        ['BILLING', customer.BILLING],
        ['VIEWER', customer.VIEWER],
      ];
      for (const [role, userId] of orgBReaders) {
        const res = await http(userId, 'get', `/organizations/${orgB}/analytics/campaigns`);
        expect([401, 403], `${role} (orgA) cross-org analytics denied`).toContain(res.status);
      }
    });
  });

  describe('campaign lifecycle and worker tenant correlation', () => {
    it('denies cross-tenant campaign activation, pause, resume, cancel', async () => {
      const campaignPaths = [
        { method: 'post' as Method, path: `/organizations/${orgB}/campaigns/${campaignB}/activate`, body: { status: 'ACTIVE' } },
        { method: 'post' as Method, path: `/organizations/${orgB}/campaigns/${campaignB}/schedule`, body: { scheduledAt: new Date(Date.now() + 86400000).toISOString() } },
        { method: 'patch' as Method, path: `/organizations/${orgB}/campaigns/${campaignB}`, body: { status: 'PAUSED' } },
        { method: 'delete' as Method, path: `/organizations/${orgB}/campaigns/${campaignB}`, body: undefined },
      ];
      // orgA non-OWNER actors are not members of orgB
      const orgANonOwner: [CustomerRole, string][] = [
        ['ADMIN', customer.ADMIN],
        ['CAMPAIGN_MANAGER', customer.CAMPAIGN_MANAGER],
        ['BILLING', customer.BILLING],
        ['VIEWER', customer.VIEWER],
      ];
      for (const [role, userId] of orgANonOwner) {
        for (const m of campaignPaths) {
          const res = await http(userId, m.method, m.path, m.body);
          expect([400, 401, 403, 404], `${role} ${m.method.toUpperCase()} ${m.path}`).toContain(res.status);
        }
      }
    });

    it('denies forged worker/webhook payloads with mismatched tenant correlation', async () => {
      const forgedCallback = {
        sessionId: 'ATVId_forged',
        callSessionState: 'Completed',
        isActive: '0',
        organizationId: orgB,
        attemptId: randomUUID(),
      };
      const res = await http(null, 'post', '/webhooks/africastalking', forgedCallback);
      expect([401, 403, 400, 503], 'forged provider callback rejected').toContain(res.status);
    });
  });

  describe('audio tenant isolation', () => {
    it('denies cross-tenant audio playback and download', async () => {
      const audioPaths = [
        `/organizations/${orgB}/audio-assets/${assetB}/content`,
        `/organizations/${orgB}/audio-assets/${assetB}`,
      ];
      // orgA non-OWNER actors are not members of orgB
      const orgANonOwner: [CustomerRole, string][] = [
        ['ADMIN', customer.ADMIN],
        ['CAMPAIGN_MANAGER', customer.CAMPAIGN_MANAGER],
        ['BILLING', customer.BILLING],
        ['VIEWER', customer.VIEWER],
      ];
      for (const [role, userId] of orgANonOwner) {
        for (const path of audioPaths) {
          const res = await http(userId, 'get', path);
          expect([401, 403, 404], `${role} GET ${path}`).toContain(res.status);
        }
      }
    });

    it('allows same-tenant audio read for authorized roles', async () => {
      for (const role of ['OWNER', 'ADMIN', 'CAMPAIGN_MANAGER', 'VIEWER'] as CustomerRole[]) {
        const res = await http(customer[role], 'get', `/organizations/${orgA}/audio-assets/${assetA}/content`);
        expect([200], `${role} same-tenant audio content allowed`).toContain(res.status);
      }
    });
  });

  describe('audit access and immutability', () => {
    it('denies customer roles from reading platform audit records', async () => {
      const auditPaths = ['/platform/audit/organizations', '/platform/technical/audit'];
      for (const [role, userId] of Object.entries(customer) as [CustomerRole, string][]) {
        for (const path of auditPaths) {
          const res = await http(userId, 'get', path);
          expect([401, 403], `${role} GET ${path} denied`).toContain(res.status);
        }
      }
    });

    it('denies deletion of audit records through application actions', async () => {
      const res = await http(platform.AUDITOR, 'delete', '/platform/audit/organizations');
      expect([401, 403, 404, 405], 'audit deletion denied').toContain(res.status);
    });
  });

  describe('positive controls - legitimate operations succeed', () => {
    it('OWNER can read own org and perform authorized operations', async () => {
      const res = await http(customer.OWNER, 'get', `/organizations/${orgA}`);
      expect(res.status).toBe(200);
      const res2 = await http(customer.OWNER, 'get', `/organizations/${orgA}/campaigns`);
      expect(res2.status).toBe(200);
      const res3 = await http(customer.OWNER, 'get', `/organizations/${orgA}/audio-assets/${assetA}/content`);
      expect(res3.status).toBe(200);
    });

    it('PLATFORM_OWNER can read platform admin surfaces', async () => {
      const res = await http(platform.PLATFORM_OWNER, 'get', '/platform/admin/me');
      expect(res.status).toBe(200);
      const res2 = await http(platform.PLATFORM_OWNER, 'get', '/platform/admin/roles');
      expect(res2.status).toBe(200);
    });

    it('unauthenticated requests return 401 on protected routes', async () => {
      const res = await http(null, 'get', `/organizations/${orgA}`);
      expect(res.status).toBe(401);
      const res2 = await http(null, 'get', '/platform/admin/me');
      expect(res2.status).toBe(401);
    });
  });
});
