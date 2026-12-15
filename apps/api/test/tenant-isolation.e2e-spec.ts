import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { hashToken } from '@truevine/auth';
import { createDatabaseClient, type PrismaClient } from '@truevine/database';
import type { AudioObjectStore } from '@truevine/audio';
import { loadEnvFiles, requireEnv } from '@truevine/shared';
import { CallbackReceipts } from '@truevine/telephony';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { APP_CONFIG } from '../src/config/app-config.module.js';
import { RATE_LIMITER, TERMS_VERSION } from '../src/auth/tokens.js';
import { DATABASE_CLIENT, REDIS_CLIENT } from '../src/tokens.js';
import { CAMPAIGN_EXECUTION_QUEUE_CLIENT } from '../src/campaigns/tokens.js';
import { CallPersistence } from '../src/calls/call-persistence.js';
import { PrismaCampaignStore } from '../src/campaigns/prisma-campaign.store.js';
import { PrismaBillingStore } from '../src/billing/prisma-billing.store.js';
import { PrismaContactStore } from '../src/contacts/prisma-contact.store.js';
import { PrismaPaymentIntentStore } from '../src/payments/prisma-payment-intents.store.js';
import { AUDIO_OBJECT_STORE } from '../src/audio/audio.tokens.js';
import {
  assertConnectedToDisposableDatabase,
  assertDisposableDatabase,
} from './disposable-database.js';

describe('RBAC-012 cross-tenant release blocker', () => {
  let db: PrismaClient;
  let app: INestApplication;
  let calls: CallPersistence;
  const a = randomUUID(),
    b = randomUUID(),
    ua = randomUUID(),
    ub = randomUUID();
  const multi = randomUUID(),
    outsider = randomUUID(),
    platform = randomUUID();
  const ca = randomUUID(),
    cb = randomUUID(),
    entryA = randomUUID(),
    entryB = randomUUID();
  const invitationB = randomUUID();
  const contactA = randomUUID(), contactB = randomUUID();
  const groupA = randomUUID(), groupB = randomUUID();
  const importA = randomUUID(), importB = randomUUID();
  const assetA = randomUUID(), assetB = randomUUID();
  const tokens = new Map<string, string>();
  const csrf = 'tenant-isolation-synthetic-csrf';
  type Method = 'get' | 'post' | 'patch' | 'delete';
  function http(user: string | null, method: Method, path: string, body?: unknown) {
    const req = request(app.getHttpServer())[method](path);
    if (user)
      req
        .set('cookie', `tv_session=${tokens.get(user)}; tv_csrf=${csrf}`)
        .set('x-truevine-csrf', csrf);
    return body === undefined ? req : req.send(body as object);
  }
  const root = (org: string) => '/organizations/' + org;
  const profile = {
    name: 'Synthetic billing',
    email: 'synthetic@example.invalid',
    address: 'Synthetic address',
  };
  const callbackKey = 'tenant-isolation-callback-key-0123456789';
  const forgedCallback = {
    sessionId: 'ATVId_forged',
    callSessionState: 'Completed',
    isActive: '0',
    organizationId: b,
    attemptId: randomUUID(),
  };

  /** Fresh spies for every side-effect surface the callback must never touch. */
  function callbackSideEffects() {
    const receipts = {
      receive: vi.fn<(event: unknown) => Promise<void>>().mockResolvedValue(undefined),
    };
    const database = {
      $queryRaw: vi.fn(async () => []),
      $executeRaw: vi.fn(async () => 1),
      $transaction: vi.fn(async (work: (tx: unknown) => Promise<unknown>) => work(database)),
      $disconnect: vi.fn(async () => undefined),
      campaign: {
        create: vi.fn(), update: vi.fn(), delete: vi.fn(), upsert: vi.fn(),
        updateMany: vi.fn(), deleteMany: vi.fn(),
      },
      campaignRecipient: {
        create: vi.fn(), update: vi.fn(), delete: vi.fn(), upsert: vi.fn(),
        updateMany: vi.fn(), deleteMany: vi.fn(),
      },
      walletEntry: {
        create: vi.fn(), createMany: vi.fn(), update: vi.fn(), delete: vi.fn(),
      },
      voiceUsageEvent: { create: vi.fn(), createMany: vi.fn() },
      topUpRequest: { create: vi.fn() },
      paymentIntent: { create: vi.fn() },
    };
    const redis = {
      ping: vi.fn(async () => 'PONG'),
      disconnect: vi.fn(),
      publish: vi.fn(),
      lpush: vi.fn(),
      rpush: vi.fn(),
      zadd: vi.fn(),
      sendCommand: vi.fn(),
    };
    return { receipts, database, redis };
  }
  type CallbackSideEffects = ReturnType<typeof callbackSideEffects>;

  function expectNoCallbackSideEffects(effects: CallbackSideEffects): void {
    expect(effects.receipts.receive).not.toHaveBeenCalled();
    for (const mutation of [effects.database.$executeRaw, effects.database.$transaction])
      expect(mutation).not.toHaveBeenCalled();
    for (const delegate of [
      effects.database.campaign,
      effects.database.campaignRecipient,
      effects.database.walletEntry,
      effects.database.voiceUsageEvent,
      effects.database.topUpRequest,
      effects.database.paymentIntent,
    ])
      for (const method of Object.values(delegate)) expect(method).not.toHaveBeenCalled();
    for (const enqueue of [
      effects.redis.publish,
      effects.redis.lpush,
      effects.redis.rpush,
      effects.redis.zadd,
      effects.redis.sendCommand,
    ])
      expect(enqueue).not.toHaveBeenCalled();
  }

  /**
   * Full AppModule with only infrastructure and receipt intake replaced by
   * spies. The real route, guards and middleware still apply; no campaign,
   * wallet, queue or provider capability can act on an unauthorized callback.
   */
  async function bootCallbackIngressApp(
    apiKey: string | null,
    effects: CallbackSideEffects,
  ): Promise<INestApplication> {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(APP_CONFIG)
      .useValue({
        host: '127.0.0.1',
        port: 0,
        environment: 'test',
        version: 'callback-safety',
        databaseUrl: requireEnv('DATABASE_URL'),
        redisUrl: 'redis://127.0.0.1:56379',
        healthTimeoutMs: 50,
        serviceName: 'truevine-voice-api',
      })
      .overrideProvider(DATABASE_CLIENT)
      .useValue(effects.database)
      .overrideProvider(REDIS_CLIENT)
      .useValue(effects.redis)
      .overrideProvider(CAMPAIGN_EXECUTION_QUEUE_CLIENT)
      .useValue({ add: vi.fn(async () => ({ id: 'mock-job' })) as unknown as ReturnType<typeof vi.fn> })
      .overrideProvider(AUDIO_OBJECT_STORE)
      .useValue({
        backend: 'POSTGRESQL' as const,
        getObject: async () => ({ body: Buffer.from('synthetic QA audio'), contentType: 'audio/wav' }),
        putObject: async () => undefined,
        deleteObject: async () => undefined,
        createPlaybackUrl: async () => '/synthetic-qa-audio',
        close: async () => undefined,
      } satisfies AudioObjectStore)
      .overrideProvider(RATE_LIMITER)
      .useValue({ consume: async () => ({ allowed: true, retryAfterMs: 0, remaining: 10000 }) })
      .overrideProvider(CallbackReceipts)
      .useValue(effects.receipts)
      .overrideProvider('AT_CALLBACK_API_KEY')
      .useValue(apiKey)
      .compile();
    const ingress = moduleRef.createNestApplication();
    await ingress.init();
    return ingress;
  }

  beforeAll(async () => {
    loadEnvFiles();
    const url = requireEnv('DATABASE_URL');
    const expected = assertDisposableDatabase(url, process.env['NODE_ENV']);
    if (process.env['CI'] !== 'true' && process.env['TENANT_ISOLATION_DISPOSABLE'] !== '1')
      throw new Error(
        'Set TENANT_ISOLATION_DISPOSABLE=1 only for disposable local infrastructure.',
      );
    db = createDatabaseClient(url, { log: [] });
    await assertConnectedToDisposableDatabase(
      async () =>
        (await db.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`)[0]?.name,
      expected,
    );
    await db.$transaction(async (tx) => {
      for (const id of [ua, ub, multi, outsider, platform])
        await tx.user.create({
          data: { id, email: id + '@example.invalid', passwordHash: 'unusable-synthetic' },
        });
      await tx.organization.createMany({
        data: [
          { id: a, slug: a, name: 'Private tenant A' },
          { id: b, slug: b, name: 'Private tenant B' },
        ],
      });
      await tx.membership.createMany({
        data: [
          { organizationId: a, userId: ua, role: 'OWNER' },
          { organizationId: b, userId: ub, role: 'OWNER' },
          { organizationId: a, userId: multi, role: 'ADMIN' },
          { organizationId: b, userId: multi, role: 'VIEWER' },
        ],
      });
      await tx.platformRoleAssignment.create({
        data: { userId: platform, role: 'PLATFORM_OWNER' },
      });
      await tx.campaign.createMany({
        data: [
          { organizationId: a, id: ca, name: 'Private campaign A', createdById: ua },
          { organizationId: b, id: cb, name: 'Private campaign B', createdById: ub },
        ],
      });
      await tx.walletEntry.createMany({
        data: [
          {
            organizationId: a,
            id: entryA,
            amountMinor: 10n,
            currency: 'UGX',
            reference: 'A',
            description: 'Private A',
          },
          {
            organizationId: b,
            id: entryB,
            amountMinor: 20n,
            currency: 'UGX',
            reference: 'B',
            description: 'Private B',
          },
        ],
      });
      await tx.billingProfile.createMany({
        data: [
          { organizationId: a, ...profile },
          { organizationId: b, ...profile },
        ],
      });
      await tx.invitation.create({
        data: {
          organizationId: b,
          id: invitationB,
          email: 'invite@example.invalid',
          role: 'VIEWER',
          tokenHash: hashToken(randomUUID()),
          invitedByUserId: ub,
          expiresAt: new Date(Date.now() + 60000),
        },
      });
    });
    for (const [organizationId, userId, contactId, groupId, importId, assetId] of [
      [a, ua, contactA, groupA, importA, assetA], [b, ub, contactB, groupB, importB, assetB],
    ] as const) {
      await db.contact.create({ data: { organizationId, id: contactId, createdById: userId,
        destination: '+256700000090', phoneE164: '+256700000090', label: `Tenant contact ${organizationId}` } });
      await db.contactGroup.create({ data: { organizationId, id: groupId, createdById: userId,
        name: 'QA group', normalizedName: 'qa group' } });
      await db.contactGroupMember.create({ data: { organizationId, groupId, contactId } });
      await db.contactImport.create({ data: { organizationId, id: importId, createdById: userId, mapping: { phone: 'phone' } } });
      await db.audioAsset.create({ data: { organizationId, id: assetId, createdById: userId,
        name: `Tenant audio ${organizationId}`, source: 'RECORDING', mimeType: 'audio/wav',
        storageKey: `${organizationId}/audio/${assetId}.wav`, checksumSha256: 'a'.repeat(64), byteSize: 4n } });
    }
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(AUDIO_OBJECT_STORE)
      .useValue({ backend: 'POSTGRESQL' as const,
        getObject: async () => ({ body: Buffer.from('synthetic QA audio'), contentType: 'audio/wav' }),
        putObject: async () => undefined, deleteObject: async () => undefined,
        createPlaybackUrl: async () => '/synthetic-qa-audio', close: async () => undefined } satisfies AudioObjectStore)
      .overrideProvider(APP_CONFIG)
      .useValue({
        host: '127.0.0.1',
        port: 0,
        environment: 'test',
        version: 'rbac012',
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
    for (const userId of [ua, ub, multi, outsider, platform]) {
      const token = randomUUID();
      tokens.set(userId, token);
      await db.session.create({
        data: { userId, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 3600000) },
      });
      await db.termsAcceptance.create({ data: { userId, termsVersion: terms } });
    }
    app = module.createNestApplication();
    await app.init();
    calls = new CallPersistence(db);
  });
  afterAll(async () => {
    await app?.close();
    await db?.$disconnect();
  });

  /** Business snapshots exclude session touches and intentional append-only denial audits. */
  async function snapshot(org: string) {
    const where = { organizationId: org };
    const rows = await Promise.all([
      db.organization.findUnique({ where: { id: org } }),
      db.membership.findMany({ where, orderBy: { userId: 'asc' } }),
      db.invitation.findMany({ where, orderBy: { id: 'asc' } }),
      db.campaign.findMany({ where, orderBy: { id: 'asc' } }),
      db.billingProfile.findUnique({ where: { organizationId: org } }),
      db.walletEntry.findMany({ where, orderBy: { id: 'asc' } }),
      db.topUpRequest.findMany({ where, orderBy: { id: 'asc' } }),
      db.contact.findMany({ where, orderBy: { id: 'asc' } }),
      db.campaignRecipient.findMany({ where, orderBy: { id: 'asc' } }),
      db.campaignExecution.findMany({ where, orderBy: { id: 'asc' } }),
      db.callAttempt.findMany({ where, orderBy: { id: 'asc' } }),
      db.callOperation.findMany({ where, orderBy: { key: 'asc' } }),
      db.callEvent.findMany({ where, orderBy: { id: 'asc' } }),
      db.contactGroup.findMany({ where, orderBy: { id: 'asc' } }),
      db.contactGroupMember.findMany({ where, orderBy: { contactId: 'asc' } }),
      db.contactImport.findMany({ where, orderBy: { id: 'asc' } }),
      db.contactImportBatch.findMany({ where, orderBy: { importId: 'asc' } }),
      db.audioAsset.findMany({ where, orderBy: { id: 'asc' } }),
      db.paymentIntent.findMany({ where, orderBy: { id: 'asc' } }),
      db.audioAssetOperation.findMany({ where, orderBy: { id: 'asc' } }),
      db.audioAssetUsage.findMany({ where, orderBy: { id: 'asc' } }),
      db.paymentAttempt.findMany({ where, orderBy: { id: 'asc' } }),
      db.paymentProviderEvent.findMany({ where, orderBy: { id: 'asc' } }),
    ]);
    return JSON.stringify(rows, (_key, value: unknown) =>
      typeof value === 'bigint' ? value.toString() : value,
    );
  }
  const probes: [Method, string, unknown?][] = [
    ['get', ''],
    ['patch', '', { name: 'Attack' }],
    ['get', '/members'],
    ['patch', '/members/' + ub, { role: 'ADMIN' }],
    ['delete', '/members/' + ub],
    ['get', '/invitations'],
    ['post', '/invitations', { email: 'attack@example.invalid', role: 'VIEWER' }],
    ['delete', '/invitations/' + invitationB],
    ['post', '/ownership/transfer', { newOwnerId: ua }],
    ['get', '/campaigns'],
    ['post', '/campaigns', { name: 'Attack' }],
    ['get', '/campaigns/' + cb],
    ['patch', '/campaigns/' + cb, { name: 'Attack' }],
    ['delete', '/campaigns/' + cb],
    ['get', '/reports/campaign-status'],
    ['get', '/wallet'],
    ['get', '/wallet/transactions?cursor=' + entryB],
    ['get', '/billing'],
    ['get', '/contacts'],
    ['post', '/contacts', { phone: '+256700000091', name: 'Denied' }],
    ['patch', '/contacts/' + contactB, { name: 'Denied' }],
    ['delete', '/contacts/' + contactB],
    ['post', '/contacts/' + contactB + '/suppress', { reason: 'Denied' }],
    ['post', '/contacts/' + contactB + '/voice-consent', { source: 'written' }],
    ['get', '/contact-groups'],
    ['get', '/contact-groups/' + groupB],
    ['post', '/contact-groups', { name: 'Denied' }],
    ['patch', '/contact-groups/' + groupB, { name: 'Denied' }],
    ['delete', '/contact-groups/' + groupB],
    ['get', '/contact-groups/' + groupB + '/contacts'],
    ['post', '/contact-groups/' + groupB + '/contacts/' + contactB],
    ['delete', '/contact-groups/' + groupB + '/contacts/' + contactB],
    ['post', '/contact-imports', { importId: randomUUID(), columnMapping: { phone: 'phone' } }],
    ['get', '/contact-imports/' + importB],
    ['post', '/contact-imports/' + importB + '/batches', { batchNumber: 1, csv: 'phone\n+256700000091' }],
    ['post', '/contact-imports/' + importB + '/complete'],
    ['get', '/audio-assets'],
    ['get', '/audio-assets/voices'],
    ['post', '/audio-assets/' + assetB + '/playback-link'],
    ['get', '/audio-assets/' + assetB + '/content'],
    ['post', '/audio-assets/recordings'],
    ['post', '/audio-assets/tts', { name: 'Denied', text: 'Denied' }],
    ['post', '/payments/intents', { purpose: 'WALLET_TOP_UP', amountMinor: '1', currency: 'UGX', idempotencyKey: randomUUID() }],
    ['patch', '/billing', profile],
    [
      'post',
      '/wallet/top-ups',
      { currency: 'UGX', amountMinor: '1', idempotencyKey: randomUUID() },
    ],
  ];
  it.each(probes)(
    'denies foreign organization %s %s without business mutation or disclosure',
    async (method, path, body) => {
      const before = await snapshot(b);
      const response = await http(ua, method, root(b) + path, body);
      expect(response.status).toBe(403);
      expect(response.body).toEqual({
        error: {
          code: 'permission_denied',
          message: 'You do not have permission to perform this action.',
        },
      });
      expect(await snapshot(b)).toBe(before);
    },
  );
  it('refuses unauthenticated and nonmember callers, and conceals tenant existence', async () => {
    for (const actor of [null, outsider, ua]) {
      const real = await http(actor, 'get', root(b));
      const absent = await http(actor, 'get', root(randomUUID()));
      expect(real.status).toBe(actor === null ? 401 : 403);
      expect(absent.status).toBe(real.status);
      expect(absent.body).toEqual(real.body);
    }
    expect((await http(ub, 'get', root(a))).status).toBe(403);
  });
  it('keeps multi-organization roles independent and grants no implicit platform bypass', async () => {
    for (const org of [a, b])
      expect((await http(multi, 'get', root(org) + '/campaigns')).status).toBe(200);
    expect((await http(multi, 'post', root(a) + '/campaigns', { name: 'Allowed A' })).status).toBe(
      201,
    );
    const before = await snapshot(b);
    expect((await http(multi, 'post', root(b) + '/campaigns', { name: 'Denied B' })).status).toBe(
      403,
    );
    expect((await http(platform, 'get', root(b) + '/campaigns')).status).toBe(403);
    expect(await snapshot(b)).toBe(before);
    const me = await http(ua, 'get', '/me');
    expect(me.body.memberships.map((m: { organizationId: string }) => m.organizationId)).toEqual([
      a,
    ]);
  });
  it('conceals guessed resource IDs for reads, writes, nested membership and pagination', async () => {
    const before = await snapshot(b);
    for (const id of [cb, randomUUID()]) {
      for (const method of ['get', 'patch', 'delete'] as const)
        expect(
          (await http(ua, method, root(a) + '/campaigns/' + id, { name: 'Attack' })).status,
        ).toBe(404);
    }
    expect((await http(ua, 'patch', root(a) + '/members/' + ub, { role: 'VIEWER' })).status).toBe(
      404,
    );
    expect((await http(ua, 'delete', root(a) + '/invitations/' + invitationB)).status).toBe(404);
    const foreign = await http(ua, 'get', root(a) + '/wallet/transactions?cursor=' + entryB);
    const absent = await http(ua, 'get', root(a) + '/wallet/transactions?cursor=' + randomUUID());
    const foreignDetail = await http(ua, 'get', root(a) + '/wallet/transactions/' + entryB);
    expect(foreign.status).toBe(404);
    expect(foreign.body).toEqual(absent.body);
    expect(foreignDetail.status).toBe(404);
    expect(await snapshot(b)).toBe(before);
  });
  it('cannot broaden scope with forged body/query identifiers, search, arrays or bulk targets', async () => {
    const before = await snapshot(b);
    const list = await http(
      ua,
      'get',
      root(a) + '/campaigns?organizationId=' + b + '&org_id=' + b + '&search=Private&limit=10000',
    );
    expect(list.status).toBe(200);
    expect(JSON.stringify(list.body)).not.toContain('Private campaign B');
    const result = await http(ua, 'post', root(a) + '/campaigns', {
      organizationId: b,
      org_id: b,
      name: 'Scoped A',
      createdById: ub,
    });
    expect(result.status).toBe(201);
    expect(
      await db.campaign.count({
        where: { organizationId: a, id: result.body.id, createdById: ua },
      }),
    ).toBe(1);
    expect(
      (await http(ua, 'patch', root(a) + '/billing', { ...profile, organizationId: b, org_id: b }))
        .status,
    ).toBe(200);
    expect(
      (await http(ua, 'post', root(a) + '/campaigns', [{ name: 'Bulk', organizationId: b }]))
        .status,
    ).toBe(400);
    expect(
      (await http(ua, 'post', root(a) + '/campaigns/bulk', { ids: [ca, cb], organizationId: b }))
        .status,
    ).toBe(404);
    expect(await snapshot(b)).toBe(before);
  });
  it('scopes concurrent top-up idempotency collisions per tenant, including replay and mismatch', async () => {
    const key = randomUUID(),
      payload = { currency: 'UGX', amountMinor: '123', idempotencyKey: key };
    const responses = await Promise.all(
      [ua, ua, ub, ub].map((actor) =>
        http(actor, 'post', root(actor === ua ? a : b) + '/wallet/top-ups', payload),
      ),
    );
    expect(responses.map((r) => r.status)).toEqual([202, 202, 202, 202]);
    expect(responses[0]!.body.id).toBe(responses[1]!.body.id);
    expect(responses[2]!.body.id).toBe(responses[3]!.body.id);
    expect(responses[0]!.body.id).not.toBe(responses[2]!.body.id);
    const before = await snapshot(b);
    expect(
      (await http(ua, 'post', root(a) + '/wallet/top-ups', { ...payload, amountMinor: '124' }))
        .status,
    ).toBe(409);
    expect(await snapshot(b)).toBe(before);
  });
  async function recipient(org: string, campaign: string) {
    const contact = await calls.createContact(org, '+256700000001', 'Synthetic');
    return { contact, recipient: await calls.addRecipient(org, campaign, contact.id) };
  }
  it('enforces contact/recipient/call/event/redial scope and immutable nested relations', async () => {
    const fa = await recipient(a, ca),
      fb = await recipient(b, cb);
    const idempotencyKey = randomUUID();
    const [aa, ab] = await Promise.all([
      calls.accept({
        organizationId: a,
        campaignId: ca,
        recipientId: fa.recipient.id,
        idempotencyKey,
      }),
      calls.accept({
        organizationId: b,
        campaignId: cb,
        recipientId: fb.recipient.id,
        idempotencyKey,
      }),
    ]);
    expect(aa.attemptId).not.toBe(ab.attemptId);
    const before = await snapshot(b);
    await expect(calls.updateContact(a, fb.contact.id, '+256700000002')).rejects.toMatchObject({
      code: 'not_found',
    });
    await expect(calls.addRecipient(a, ca, fb.contact.id)).rejects.toMatchObject({
      code: 'not_found',
    });
    await expect(
      calls.accept({
        organizationId: a,
        campaignId: cb,
        recipientId: fb.recipient.id,
        idempotencyKey: randomUUID(),
      }),
    ).rejects.toMatchObject({ code: 'not_found' });
    await expect(
      calls.accept({
        organizationId: a,
        campaignId: ca,
        recipientId: fa.recipient.id,
        previousAttemptId: ab.attemptId,
        redialReason: 'test',
        idempotencyKey: randomUUID(),
      }),
    ).rejects.toMatchObject({ code: 'invalid_redial' });
    await expect(
      calls.recordEvent({
        organizationId: a,
        attemptId: ab.attemptId,
        eventKey: 'forged',
        state: 'FAILED',
        occurredAt: new Date(),
      }),
    ).rejects.toMatchObject({ code: 'not_found' });
    await expect(
      db.campaignRecipient.create({
        data: {
          organizationId: a,
          campaignId: ca,
          contactId: fb.contact.id,
          destination: fb.contact.destination,
        },
      }),
    ).rejects.toThrow();
    const nested = await db.campaign.findUnique({
      where: { organizationId_id: { organizationId: a, id: ca } },
      include: {
        recipients: { include: { contact: true } },
        executions: { include: { attempts: true } },
      },
    });
    expect(
      nested?.recipients.every((r) => r.organizationId === a && r.contact.organizationId === a),
    ).toBe(true);
    expect(
      nested?.executions.every(
        (e) => e.organizationId === a && e.attempts.every((x) => x.organizationId === a),
      ),
    ).toBe(true);
    await calls.updateContact(a, fa.contact.id, '+256700000003');
    expect(
      (
        await db.callAttempt.findUnique({
          where: { organizationId_id: { organizationId: a, id: aa.attemptId } },
        })
      )?.destination,
    ).toBe('+256700000001');
    expect(await snapshot(b)).toBe(before);
  });
  it('rejects revoked actors at persistence boundaries, including no-op replay', async () => {
    const campaign = new PrismaCampaignStore(db),
      billing = new PrismaBillingStore(db);
    const before = await snapshot(b);
    await expect(
      campaign.createCampaign({
        organizationId: b,
        id: randomUUID(),
        createdById: ua,
        name: 'Attack',
        status: 'DRAFT',
      }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(campaign.updateCampaign(b, cb, { name: 'Attack' }, ua)).rejects.toMatchObject({
      status: 403,
    });
    await expect(campaign.deleteCampaign(b, cb, ua)).rejects.toMatchObject({ status: 403 });
    await expect(billing.saveProfile(b, profile, ua)).rejects.toMatchObject({ status: 403 });
    await expect(
      billing.requestTopUp({
        organizationId: b,
        createdById: ua,
        amountMinor: 1n,
        idempotencyKey: randomUUID(),
      }),
    ).rejects.toMatchObject({ status: 403 });
    expect(await snapshot(b)).toBe(before);
  });
  it('serializes revocation before a waiting campaign mutation, with no partial write', async () => {
    const actor = randomUUID();
    await db.user.create({
      data: { id: actor, email: actor + '@example.invalid', passwordHash: 'unusable' },
    });
    await db.membership.create({
      data: { organizationId: a, userId: actor, role: 'CAMPAIGN_MANAGER' },
    });
    let unlock!: () => void, locked!: () => void;
    const ready = new Promise<void>((resolve) => {
      locked = resolve;
    });
    const release = new Promise<void>((resolve) => {
      unlock = resolve;
    });
    const revoke = db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM organizations WHERE id=${a}::uuid FOR UPDATE`;
      await tx.membership.delete({
        where: { organizationId_userId: { organizationId: a, userId: actor } },
      });
      locked();
      await release;
    });
    await ready;
    const before = await snapshot(a);
    const operation = new PrismaCampaignStore(db).updateCampaign(
      a,
      ca,
      { name: 'Unauthorized after revoke' },
      actor,
    );
    // Attach rejection handler before releasing the competing transaction.
    const outcome = operation.then(
      () => ({ status: 0 }),
      (error: unknown) => error,
    );
    unlock();
    await revoke;
    expect(await outcome).toMatchObject({ status: 403 });
    const after = JSON.parse(await snapshot(a)) as unknown[];
    const prior = JSON.parse(before) as unknown[];
    // Revocation itself is expected; every other business record stays identical.
    after[1] = prior[1];
    expect(after).toEqual(prior);
  });
  it('preserves platform-owner access outside customer diagnostics and refuses tenant roles', async () => {
    for (const path of [
      '/platform/operations/organizations',
      '/platform/operations/campaigns',
      '/platform/support/organizations?query=' + b,
      '/platform/support/organizations/' + b,
      '/platform/audit/organizations',
      '/platform/technical/audit',
    ]) {
      expect((await http(ua, 'get', path)).status, path).toBe(403);
      expect((await http(platform, 'get', path)).status, path).toBe(200);
    }
    expect(
      (await http(ua, 'get', '/platform/support/organizations/' + b + '/diagnostics')).status,
    ).toBe(403);
    expect(
      (await http(platform, 'get', '/platform/support/organizations/' + b + '/diagnostics')).status,
    ).toBe(403);
    const response = await http(platform, 'get', '/platform/support/organizations/' + b);
    expect(JSON.stringify(response.body)).toContain(b);
  });
  it('preserves a second membership and session when the first organization removes access', async () => {
    const before = await snapshot(b);
    expect((await http(ua, 'delete', root(a) + '/members/' + multi)).status).toBe(204);
    expect((await http(multi, 'get', root(a) + '/campaigns')).status).toBe(403);
    expect((await http(multi, 'get', root(b) + '/campaigns')).status).toBe(200);
    expect(await snapshot(b)).toBe(before);
  });
  it('denies durable top-up replay after a role downgrade and keeps the accepted record intact', async () => {
    const actor = randomUUID(),
      key = randomUUID();
    await db.user.create({
      data: { id: actor, email: actor + '@example.invalid', passwordHash: 'unusable' },
    });
    await db.membership.create({ data: { organizationId: a, userId: actor, role: 'BILLING' } });
    const billing = new PrismaBillingStore(db);
    const input = { organizationId: a, createdById: actor, amountMinor: 77n, idempotencyKey: key };
    const accepted = await billing.requestTopUp(input);
    await db.membership.update({
      where: { organizationId_userId: { organizationId: a, userId: actor } },
      data: { role: 'VIEWER' },
    });
    const before = await snapshot(a);
    await expect(billing.requestTopUp(input)).rejects.toMatchObject({ status: 403 });
    expect(await snapshot(a)).toBe(before);
    expect(await db.topUpRequest.count({ where: { organizationId: a, id: accepted.id } })).toBe(1);
  });
  it('permits an explicit platform emergency stop but rejects mismatched tenant/resource pairs', async () => {
    const id = randomUUID();
    await db.campaign.create({
      data: { organizationId: b, id, name: 'Synthetic active', status: 'ACTIVE', createdById: ub },
    });
    const path = '/platform/operations/organizations/';
    const body = { reasonCode: 'abuse_suspected' };
    const before = await snapshot(b);
    expect(
      (await http(ua, 'post', path + b + '/campaigns/' + id + '/emergency-stop', body)).status,
    ).toBe(403);
    expect(
      (await http(platform, 'post', path + a + '/campaigns/' + id + '/emergency-stop', body))
        .status,
    ).toBe(404);
    expect(await snapshot(b)).toBe(before);
    expect(
      (await http(platform, 'post', path + b + '/campaigns/' + id + '/emergency-stop', body))
        .status,
    ).toBe(200);
    expect(
      (await db.campaign.findUnique({ where: { organizationId_id: { organizationId: b, id } } }))
        ?.emergencyStoppedAt,
    ).not.toBeNull();
  });
  it('reads real tenant contacts, groups, imports and audio while concealing foreign nested IDs', async () => {
    for (const [actor, org, contactId, groupId, importId, assetId] of [
      [ua, a, contactA, groupA, importA, assetA], [ub, b, contactB, groupB, importB, assetB],
    ] as const) {
      for (const path of ['/contacts', '/contact-groups', `/contact-groups/${groupId}/contacts`,
        `/contact-imports/${importId}`, '/audio-assets', `/audio-assets/${assetId}/content`]) {
        expect((await http(actor, 'get', root(org) + path)).status, path).toBe(200);
      }
      const list = await http(actor, 'get', root(org) + `/contacts?organizationId=${org === a ? b : a}&org_id=${org === a ? b : a}`);
      expect(list.body.items.map((item: { id: string }) => item.id)).toContain(contactId);
      expect(JSON.stringify(list.body)).not.toContain(org === a ? contactB : contactA);
    }
    const before = await snapshot(b);
    for (const [method, path, body] of [
      ['patch', `/contacts/${contactB}`, { name: 'Denied' }],
      ['delete', `/contacts/${contactB}`],
      ['get', `/contact-groups/${groupB}`],
      ['patch', `/contact-groups/${groupB}`, { name: 'Denied' }],
      ['delete', `/contact-groups/${groupB}`],
      ['post', `/contact-groups/${groupA}/contacts/${contactB}`],
      ['delete', `/contact-groups/${groupA}/contacts/${contactB}`],
      ['get', `/contact-imports/${importB}`],
      ['post', `/contact-imports/${importB}/batches`, { batchNumber: 0, csv: 'phone\n+256700000091' }],
      ['post', `/contact-imports/${importB}/complete`],
      ['get', `/audio-assets/${assetB}/content`],
      ['post', `/audio-assets/${assetB}/playback-link`],
    ] as [Method, string, unknown?][]) {
      expect((await http(ua, method, root(a) + path, body)).status, `${method} ${path}`).toBe(404);
    }
    const filtered = await http(ua, 'get', root(a) + `/contacts?groupId=${groupB}&cursor=${contactB}`);
    expect(filtered.status).toBe(200);
    expect(filtered.body.items).toEqual([]);
    expect(await snapshot(b)).toBe(before);
  });

  it('authorizes byte ranges before returning audio bytes', async () => {
    const own = root(a) + '/audio-assets/' + assetA + '/content';
    const foreign = root(b) + '/audio-assets/' + assetB + '/content';
    const nestedForeign = root(a) + '/audio-assets/' + assetB + '/content';
    const range = 'bytes=0-3';
    const playback = await http(ua, 'get', own).set('Range', range).responseType('blob');
    expect(playback.status).toBe(206);
    expect(playback.headers['content-range']).toBe('bytes 0-3/18');
    expect(playback.body).toEqual(Buffer.from('synt'));

    const revokedToken = randomUUID();
    await db.session.create({
      data: {
        userId: ua,
        tokenHash: hashToken(revokedToken),
        expiresAt: new Date(Date.now() + 3600000),
        revokedAt: new Date(),
      },
    });

    const denials = [
      [await http(null, 'get', own).set('Range', range), 401],
      [await http(ua, 'get', foreign).set('Range', range), 403],
      [await http(ua, 'get', nestedForeign).set('Range', range), 404],
      [await request(app.getHttpServer()).get(own)
        .set('Cookie', 'tv_session=' + revokedToken).set('Range', range), 401],
    ] as const;
    for (const [response, status] of denials) {
      expect(response.status).toBe(status);
      expect(response.headers['content-range']).toBeUndefined();
      expect(response.headers['content-type']).toMatch(/^application\/json/);
      expect(response.text).not.toContain('synthetic QA audio');
    }
  });

  it('scopes analytics and CSV exports to the authorized organization', async () => {
    const analytics = '/analytics';
    const own = root(a) + analytics;
    const foreign = root(b) + analytics;
    for (const path of ['/summary', '/calls.csv']) {
      expect((await http(null, 'get', own + path)).status).toBe(401);
      const denied = await http(ua, 'get', foreign + path);
      expect(denied.status).toBe(403);
      expect(denied.headers['content-type']).toMatch(/^application\/json/);
      expect(denied.text).not.toContain(cb);
    }
    for (const path of ['', '/calls']) {
      expect((await http(ua, 'get', own + '/campaigns/' + ca + path)).status).toBe(200);
      const denied = await http(ua, 'get', own + '/campaigns/' + cb + path);
      expect(denied.status).toBe(404);
      expect(denied.text).not.toContain(cb);
    }
    const exportResponse = await http(ua, 'get', own + '/calls.csv');
    expect(exportResponse.status).toBe(200);
    expect(exportResponse.headers['content-type']).toMatch(/^text\/csv/);
    expect(exportResponse.text).not.toContain(cb);
  });

  it('explicitly verifies cross-tenant report and export isolation for both synthetic organizations', async () => {
    const analytics = '/analytics';
    const _orgAOwn = root(a) + analytics;
    const _orgBOwn = root(b) + analytics;
    const orgAForeign = root(a) + analytics;
    const orgBForeign = root(b) + analytics;

    for (const path of ['/summary', '/calls.csv']) {
      expect((await http(ua, 'get', orgAForeign + path)).status).toBe(200);
      expect((await http(ua, 'get', orgBForeign + path)).status).toBe(403);
      expect((await http(ub, 'get', orgBForeign + path)).status).toBe(200);
      expect((await http(ub, 'get', orgAForeign + path)).status).toBe(403);
    }
    // Campaign detail endpoint (cross-tenant isolation) - create fresh campaigns via API
    const createdA = await http(ua, 'post', root(a) + '/campaigns', { name: 'Cross-tenant A' });
    expect(createdA.status).toBe(201);
    const campaignA = createdA.body.id;
    const createdB = await http(ub, 'post', root(b) + '/campaigns', { name: 'Cross-tenant B' });
    expect(createdB.status).toBe(201);
    const campaignB = createdB.body.id;
    // Campaign detail endpoint (cross-tenant isolation)
    expect((await http(ua, 'get', root(a) + '/campaigns/' + campaignA)).status).toBe(200);
    expect((await http(ua, 'get', root(a) + '/campaigns/' + campaignB)).status).toBe(404);
    expect((await http(ub, 'get', root(b) + '/campaigns/' + campaignB)).status).toBe(200);
    expect((await http(ub, 'get', root(b) + '/campaigns/' + campaignA)).status).toBe(404);
    // Call logs endpoint (analytics, cross-tenant isolation)
    expect((await http(ua, 'get', orgAForeign + '/campaigns/' + campaignA + '/calls')).status).toBe(200);
    expect((await http(ua, 'get', orgAForeign + '/campaigns/' + campaignB + '/calls')).status).toBe(404);
    expect((await http(ub, 'get', orgBForeign + '/campaigns/' + campaignB + '/calls')).status).toBe(200);
    expect((await http(ub, 'get', orgBForeign + '/campaigns/' + campaignA + '/calls')).status).toBe(404);
    const exportA = await http(ua, 'get', root(a) + analytics + '/calls.csv');
    expect(exportA.status).toBe(200);
    expect(exportA.headers['content-type']).toMatch(/^text\/csv/);
    expect(exportA.text).not.toContain(campaignB);
    const exportB = await http(ub, 'get', root(b) + analytics + '/calls.csv');
    expect(exportB.status).toBe(200);
    expect(exportB.headers['content-type']).toMatch(/^text\/csv/);
    expect(exportB.text).not.toContain(campaignA);
    const manipulatedExport = await http(ua, 'get', root(a) + analytics + '/calls.csv?organizationId=' + b + '&org_id=' + b);
    expect(manipulatedExport.status).toBe(200);
    expect(manipulatedExport.text).not.toContain(campaignB);
  });

  it('restricts operations metrics and credential rotation to their platform permissions', async () => {
    const metrics = '/platform/operations/metrics';
    const rotation = '/platform/voice-providers/SANDBOX/rotation';
    expect((await http(platform, 'get', metrics)).status).toBe(200);
    expect((await http(null, 'get', metrics)).status).toBe(401);
    expect((await http(ua, 'get', metrics)).status).toBe(403);

    await db.platformRoleAssignment.create({ data: { userId: outsider, role: 'TECHNICAL_ADMIN' } });
    try {
      expect((await http(outsider, 'get', metrics)).status).toBe(403);
      const before = await db.voiceProviderConfiguration.findMany({ orderBy: { environment: 'asc' } });
      const body = { apiKey: 'synthetic-w703-rotation-key' };
      const attempts = [
        [await request(app.getHttpServer()).put(rotation).send(body), 401],
        [await request(app.getHttpServer()).put(rotation)
          .set('Cookie', 'tv_session=' + tokens.get(platform)).send(body), 403],
        [await request(app.getHttpServer()).put(rotation)
          .set('Cookie', 'tv_session=' + tokens.get(ua) + '; tv_csrf=' + csrf)
          .set('x-truevine-csrf', csrf).send(body), 403],
        [await request(app.getHttpServer()).put(rotation)
          .set('Cookie', 'tv_session=' + tokens.get(outsider) + '; tv_csrf=' + csrf)
          .set('x-truevine-csrf', csrf).send(body), 403],
      ] as const;
      for (const [response, status] of attempts) {
        expect(response.status).toBe(status);
        expect(response.text).not.toContain(body.apiKey);
      }
      expect(await db.voiceProviderConfiguration.findMany({ orderBy: { environment: 'asc' } }))
        .toEqual(before);
    } finally {
      await db.platformRoleAssignment.deleteMany({ where: { userId: outsider, role: 'TECHNICAL_ADMIN' } });
    }
  });

  it('isolates pending payment intents and refuses replay after membership revocation', async () => {
    const key = randomUUID();
    const input = { purpose: 'WALLET_TOP_UP', amountMinor: '123', currency: 'UGX', idempotencyKey: key,
      organizationId: b, org_id: b, actorUserId: ub };
    const [first, retry, foreign] = await Promise.all([
      http(ua, 'post', root(a) + '/payments/intents', input),
      http(ua, 'post', root(a) + '/payments/intents', input),
      http(ub, 'post', root(b) + '/payments/intents', input),
    ]);
    expect(first.status).toBe(201); expect(retry.status).toBe(201); expect(foreign.status).toBe(201);
    expect(first.body.organizationId).toBe(a); expect(retry.body.id).toBe(first.body.id);
    expect(foreign.body.organizationId).toBe(b); expect(foreign.body.id).not.toBe(first.body.id);
    const store = new PrismaPaymentIntentStore(db);
    expect(await store.findById(a, foreign.body.id)).toBeNull();
    const before = await snapshot(b);
    await expect(store.createPending({ organizationId: b, actorUserId: ua, purpose: 'WALLET_TOP_UP', amountMinor: 123n,
      currency: 'UGX', idempotencyKey: key })).rejects.toMatchObject({ status: 403 });
    expect(await snapshot(b)).toBe(before);
    const actor = randomUUID();
    await db.user.create({ data: { id: actor, email: `${actor}@example.invalid`, passwordHash: 'unusable-synthetic' } });
    await db.membership.create({ data: { organizationId: b, userId: actor, role: 'BILLING' } });
    const pending = { organizationId: b, actorUserId: actor, purpose: 'WALLET_TOP_UP', amountMinor: 321n,
      currency: 'UGX', idempotencyKey: randomUUID() };
    const accepted = await store.createPending(pending);
    await db.membership.delete({ where: { organizationId_userId: { organizationId: b, userId: actor } } });
    const revoked = await snapshot(b);
    await expect(store.createPending(pending)).rejects.toMatchObject({ status: 403 });
    expect(await snapshot(b)).toBe(revoked);
    expect((await store.findById(b, accepted.id))?.status).toBe('PENDING');
  });

  it('rechecks contact/import mutation authority at persistence even for no-op retries', async () => {
    const store = new PrismaContactStore(db);
    const before = await snapshot(b);
    for (const operation of [
      () => store.createContact({ organizationId: b, actorUserId: ua, id: randomUUID(), phoneE164: '+256700000091', name: null, email: null, groupNames: [] }),
      () => store.deleteContact({ organizationId: b, actorUserId: ua, contactId: contactB }),
      () => store.suppressContact({ organizationId: b, actorUserId: ua, contactId: contactB, reason: 'Denied' }),
      () => store.recordVoiceConsent({ organizationId: b, actorUserId: ua, contactId: contactB, consentedAt: new Date(), source: 'written', purpose: 'voice_calling', evidenceReference: 'qa-evidence' }),
      () => store.createImport({ organizationId: b, actorUserId: ua, importId: randomUUID(), mapping: {} }),
      () => store.processImportBatch({ organizationId: b, actorUserId: ua, importId: importB, batchNumber: 0, payloadHash: 'qa', rows: [], resolvedMapping: {} }),
      () => store.completeImport({ organizationId: b, actorUserId: ua, importId: importB }),
    ]) await expect(operation()).rejects.toMatchObject({ status: 403 });
    expect(await snapshot(b)).toBe(before);
    const actor = randomUUID();
    await db.user.create({ data: { id: actor, email: `${actor}@example.invalid`, passwordHash: 'unusable-synthetic' } });
    await db.membership.create({ data: { organizationId: b, userId: actor, role: 'CAMPAIGN_MANAGER' } });
    const contact = await store.createContact({ organizationId: b, actorUserId: actor, id: randomUUID(),
      phoneE164: '+256700000092', name: 'QA downgrade', email: null, groupNames: [] });
    await db.membership.update({ where: { organizationId_userId: { organizationId: b, userId: actor } }, data: { role: 'VIEWER' } });
    const downgraded = await snapshot(b);
    await expect(store.deleteContact({ organizationId: b, actorUserId: actor, contactId: contact.id })).rejects.toMatchObject({ status: 403 });
    expect(await snapshot(b)).toBe(downgraded);
  });

  it('rejects forged worker/webhook payloads and keeps the callback route fail-closed', async () => {
    const before = await snapshot(b);
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(null, { status: 200 }));
    // Mock the receipt write so a regression is reported without leaving a
    // durable row behind.
    const receiveSpy = vi
      .spyOn(CallbackReceipts.prototype, 'receive')
      .mockResolvedValue(undefined);
    const executeRawSpy = vi.spyOn(db, '$executeRaw').mockResolvedValue(1 as never);
    try {
      for (const path of [
        '/webhooks/voice',
        '/calls',
        '/jobs/calls',
        '/organizations/' + b + '/calls',
      ])
        expect(
          (
            await http(null, 'post', path, {
              organizationId: b,
              attemptId: randomUUID(),
              state: 'COMPLETED',
            })
          ).status,
        ).toBe(404);

      const callback = await http(null, 'post', '/webhooks/africastalking', forgedCallback);
      expect(callback.status).toBe(503);
      expect(receiveSpy).not.toHaveBeenCalled();
      expect(executeRawSpy).not.toHaveBeenCalled();
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(await snapshot(b)).toBe(before);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('rejects callbacks with missing security configuration without any side effect', async () => {
    const effects = callbackSideEffects();
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(null, { status: 200 }));
    let ingress: INestApplication | undefined;
    try {
      ingress = await bootCallbackIngressApp(null, effects);
      const response = await request(ingress.getHttpServer())
        .post('/webhooks/africastalking')
        .set('apikey', callbackKey)
        .send(forgedCallback);

      expect(response.status).toBe(503);
      expectNoCallbackSideEffects(effects);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      await ingress?.close();
      vi.restoreAllMocks();
    }
  });

  it('rejects callbacks with configured authentication but invalid credentials without any side effect', async () => {
    const effects = callbackSideEffects();
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(null, { status: 200 }));
    let ingress: INestApplication | undefined;
    try {
      ingress = await bootCallbackIngressApp(callbackKey, effects);

      const missingKey = await request(ingress.getHttpServer())
        .post('/webhooks/africastalking')
        .send(forgedCallback);
      expect(missingKey.status).toBe(401);

      // A valid tenant session and a client-supplied organizationId must not
      // bypass the callback key or redirect the event to another tenant.
      const wrongKey = await request(ingress.getHttpServer())
        .post('/webhooks/africastalking')
        .set('cookie', `tv_session=${tokens.get(ub)}; tv_csrf=${csrf}`)
        .set('x-truevine-csrf', csrf)
        .set('apikey', 'invalid-callback-key-with-wrong-value-123')
        .send(forgedCallback);
      expect(wrongKey.status).toBe(401);

      expectNoCallbackSideEffects(effects);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      await ingress?.close();
      vi.restoreAllMocks();
    }
  });
});
