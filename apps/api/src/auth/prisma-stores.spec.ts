import { describe, expect, it, vi } from 'vitest';
import * as os from 'node:os';

/**
 * Service accounts and containers can have no passwd entry. Node's
 * `os.userInfo()` throws `ENOENT` in that situation; reproducing it here keeps
 * customer provisioning from silently depending on the host account again.
 */
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>();
  return {
    ...actual,
    userInfo: vi.fn(() => {
      const error = new Error('uv_os_get_passwd returned ENOENT') as NodeJS.ErrnoException;
      error.code = 'ENOENT';
      throw error;
    }),
  };
});

import {
  PrismaAuditStore,
  PrismaOrganizationStore,
  PrismaProvisioningStore,
  type SecurityDatabase,
} from './prisma-stores.js';

const USER_ID = '00000000-0000-4000-8000-000000000001';
const ORGANIZATION_ID = '00000000-0000-4000-8000-000000000002';

type Row = Record<string, unknown>;

function fakeDatabase() {
  const users = new Map<string, Row>();
  const organizations = new Map<string, Row>();
  const memberships: Row[] = [];
  const identityAuditEvents: Row[] = [];

  const tx = {
    user: {
      create: vi.fn(async ({ data }: { data: Row }) => {
        const row: Row = {
          ...data,
          status: 'ACTIVE',
          failedLoginCount: 0,
          lockedUntil: null,
          passwordChangedAt: null,
        };
        users.set(String(data['id']), row);
        return row;
      }),
    },
    organization: {
      create: vi.fn(async ({ data }: { data: Row }) => {
        const row: Row = { ...data, suspendedAt: null };
        organizations.set(String(data['id']), row);
        return row;
      }),
    },
    membership: {
      create: vi.fn(async ({ data }: { data: Row }) => {
        memberships.push(data);
        return data;
      }),
    },
    identityAuditEvent: {
      create: vi.fn(async ({ data }: { data: Row }) => {
        identityAuditEvents.push(data);
        return data;
      }),
    },
  };

  const database = {
    $transaction: vi.fn(async (work: (client: typeof tx) => Promise<unknown>) => work(tx)),
  } as unknown as SecurityDatabase;

  return { database, users, organizations, memberships, identityAuditEvents };
}

describe('PrismaProvisioningStore initial owner provisioning', () => {
  it('succeeds when the host has no OS user entry and records an application-controlled audit identity', async () => {
    const fake = fakeDatabase();
    const store = new PrismaProvisioningStore(fake.database);

    await expect(
      store.createUserWithOrganization(
        {
          id: USER_ID,
          email: 'owner@example.test',
          passwordHash: 'hash-not-a-real-password',
          emailVerified: false,
        },
        { id: ORGANIZATION_ID, slug: 'example-org', name: 'Example Org' },
      ),
    ).resolves.toMatchObject({
      user: { id: USER_ID, email: 'owner@example.test', emailVerified: false },
      organization: { id: ORGANIZATION_ID, slug: 'example-org', name: 'Example Org' },
    });

    expect(fake.users.size).toBe(1);
    expect(fake.organizations.size).toBe(1);
    expect(fake.memberships).toEqual([
      { organizationId: ORGANIZATION_ID, userId: USER_ID, role: 'OWNER' },
    ]);
    expect(fake.identityAuditEvents).toHaveLength(1);
    expect(fake.identityAuditEvents[0]?.['metadata']).toMatchObject({
      actorKind: 'provisioning_context',
      operatorReference: 'self-service-registration',
      actorAuthentication: 'not_applicable',
    });
    expect(vi.mocked(os.userInfo)).not.toHaveBeenCalled();
  });
});

describe('PrismaAuditStore email verification vocabulary', () => {
  const actions = [
    'auth.email_verification_sent',
    'auth.email_verification_completed',
    'auth.email_verification_token_reused',
  ] as const;

  it.each(actions)('accepts %s before writing audit SQL', async (action) => {
    const create = vi.fn(async ({ data }: { data: Row }) => data);
    const store = new PrismaAuditStore({
      identityAuditEvent: { create },
    } as unknown as SecurityDatabase);

    await expect(
      store.recordIdentity({
        actorUserId: USER_ID,
        action,
        outcome: action === 'auth.email_verification_token_reused' ? 'DENIED' : 'SUCCESS',
        metadata: {},
      }),
    ).resolves.toBeUndefined();

    expect(create).toHaveBeenCalledOnce();
    expect(create).toHaveBeenCalledWith({ data: expect.objectContaining({ action }) });
  });
});

describe('PrismaOrganizationStore custom-role grants', () => {
  it('loads only active assignments for the requested organization and user', async () => {
    const assignments = {
      findMany: vi.fn().mockResolvedValue([{ roleId: 'role-1' }]),
    };
    const permissions = {
      findMany: vi.fn().mockResolvedValue([
        { permission: 'campaign:create' },
        { permission: 'reporting:read' },
      ]),
    };
    const store = new PrismaOrganizationStore({
      roleAssignment: assignments,
      rolePermission: permissions,
    } as unknown as SecurityDatabase);

    await expect(
      store.readCustomOrganizationGrants(ORGANIZATION_ID, USER_ID),
    ).resolves.toEqual(['campaign:create', 'reporting:read']);
    expect(assignments.findMany).toHaveBeenCalledWith({
      where: {
        organizationId: ORGANIZATION_ID,
        userId: USER_ID,
        role: { archivedAt: null },
      },
      select: { roleId: true },
    });
    expect(permissions.findMany).toHaveBeenCalledWith({
      where: {
        organizationId: ORGANIZATION_ID,
        roleId: { in: ['role-1'] },
      },
      select: { permission: true },
    });
  });

  it('does not perform an unscoped permission lookup when no role is assigned', async () => {
    const assignments = { findMany: vi.fn().mockResolvedValue([]) };
    const permissions = { findMany: vi.fn() };
    const store = new PrismaOrganizationStore({
      roleAssignment: assignments,
      rolePermission: permissions,
    } as unknown as SecurityDatabase);

    await expect(
      store.readCustomOrganizationGrants(ORGANIZATION_ID, USER_ID),
    ).resolves.toEqual([]);
    expect(permissions.findMany).not.toHaveBeenCalled();
  });
});
