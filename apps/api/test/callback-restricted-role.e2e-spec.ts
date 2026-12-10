import { randomUUID } from 'node:crypto';

import { createDatabaseClient, type PrismaClient } from '@truevine/database';
import { loadEnvFiles, requireEnv } from '@truevine/shared';
import { CallbackReceipts } from '@truevine/telephony';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { CallPersistence } from '../src/calls/call-persistence.js';
import {
  assertConnectedToDisposableDatabase,
  assertDisposableDatabase,
} from './disposable-database.js';

const RESTRICTED_ROLE = `tv_callback_verify_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
const RESTRICTED_PASSWORD = `Tv!${randomUUID().replace(/-/g, '')}9aA`;

describe('callback processing with staged restricted DB role (billing disabled)', () => {
  let admin: PrismaClient;
  let restricted: PrismaClient;
  let store: CallPersistence;

  beforeAll(async () => {
    loadEnvFiles();
    const url = requireEnv('DATABASE_URL');
    const expected = assertDisposableDatabase(url, process.env['NODE_ENV']);
    if (process.env['CI'] !== 'true' && process.env['CALL_PERSISTENCE_DISPOSABLE'] !== '1')
      throw new Error('Set CALL_PERSISTENCE_DISPOSABLE=1 only for a disposable test database.');

    admin = createDatabaseClient(url, { log: [] });
    await assertConnectedToDisposableDatabase(
      async () => (await admin.$queryRaw<Array<{ name: string }>>`SELECT current_database() AS name`)[0]?.name,
      expected,
    );
    store = new CallPersistence(admin);

    await admin.$executeRawUnsafe(`DROP ROLE IF EXISTS "${RESTRICTED_ROLE}"`);
    await admin.$executeRawUnsafe(
      `CREATE ROLE "${RESTRICTED_ROLE}" LOGIN PASSWORD '${RESTRICTED_PASSWORD}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS`,
    );
    await admin.$executeRawUnsafe(`GRANT CONNECT ON DATABASE ${expected.name} TO "${RESTRICTED_ROLE}"`);
    await admin.$executeRawUnsafe(`GRANT USAGE ON SCHEMA public TO "${RESTRICTED_ROLE}"`);
    // Exact 10 staged production permissions (no financial INSERTs).
    await admin.$executeRawUnsafe(`GRANT SELECT, UPDATE ON public.call_attempts TO "${RESTRICTED_ROLE}"`);
    await admin.$executeRawUnsafe(`GRANT SELECT, INSERT ON public.call_events TO "${RESTRICTED_ROLE}"`);
    await admin.$executeRawUnsafe(`GRANT SELECT, INSERT, UPDATE ON public.voice_callback_bindings TO "${RESTRICTED_ROLE}"`);
    await admin.$executeRawUnsafe(`GRANT SELECT, INSERT, UPDATE ON public.voice_callback_receipts TO "${RESTRICTED_ROLE}"`);

    restricted = createDatabaseClient(withUser(url, RESTRICTED_ROLE, RESTRICTED_PASSWORD), { log: [] });
    await restricted.$connect();
  });

  afterAll(async () => {
    await restricted?.$disconnect().catch(() => undefined);
    if (admin) {
      await admin.$executeRawUnsafe(`DROP OWNED BY "${RESTRICTED_ROLE}"`).catch(() => undefined);
      await admin.$executeRawUnsafe(`DROP ROLE IF EXISTS "${RESTRICTED_ROLE}"`).catch(() => undefined);
      await admin.$disconnect().catch(() => undefined);
    }
  });

  it('processes callback with billing disabled, is idempotent, and cannot write financial tables', async () => {
    const f = await fixture(store, admin);
    const sessionId = `ATVId_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const now = new Date('2026-12-10T12:00:00Z');
    const eventKey = 'e'.repeat(64);

    // Prove we are using the restricted DB identity (not admin).
    const [who] = await restricted.$queryRaw<Array<{ current_user: string }>>`SELECT current_user`;
    expect(who?.current_user).toBe(RESTRICTED_ROLE);

    await admin.$executeRaw`
      INSERT INTO voice_callback_bindings (source, session_id, organization_id, attempt_id)
      VALUES ('africas-talking', ${sessionId}, ${f.org}::uuid, ${f.attemptId}::uuid)`;

    // Billing disabled: no settlement dependency injected.
    const receipts = new CallbackReceipts(restricted as unknown as ConstructorParameters<typeof CallbackReceipts>[0]);

    await receipts.receive({
      source: 'africas-talking',
      sessionId,
      eventKey,
      state: 'COMPLETED',
      receivedAt: now,
      occurredAt: now,
      providerDurationSeconds: 9,
    } as never);

    const pending = await admin.$queryRaw<Array<{ id: string }>>`
      SELECT id::text AS id FROM voice_callback_receipts
      WHERE source='africas-talking' AND session_id=${sessionId} AND status='pending'
      ORDER BY received_at DESC LIMIT 1`;
    expect(pending).toHaveLength(1);

    await receipts.process(pending[0]!.id);

    const [processed] = await admin.$queryRaw<Array<{ status: string }>>`
      SELECT status FROM voice_callback_receipts WHERE id=${pending[0]!.id}::uuid`;
    expect(processed?.status).toBe('completed');

    const [attempt] = await admin.$queryRaw<Array<{ state: string }>>`
      SELECT state FROM call_attempts WHERE id=${f.attemptId}::uuid`;
    expect(attempt?.state).toBe('COMPLETED');

    const eventsBefore = await admin.$queryRaw<Array<{ count: bigint }>>`
      SELECT count(*)::bigint AS count FROM call_events WHERE attempt_id=${f.attemptId}::uuid`;
    const eventCount = Number(eventsBefore[0]?.count ?? 0);
    expect(eventCount).toBeGreaterThan(0);

    // Duplicate receive (same source+event key) is ignored by unique constraint.
    await receipts.receive({
      source: 'africas-talking',
      sessionId,
      eventKey,
      state: 'COMPLETED',
      receivedAt: now,
      occurredAt: now,
      providerDurationSeconds: 9,
    } as never);
    const receiptCount = await admin.$queryRaw<Array<{ count: bigint }>>`
      SELECT count(*)::bigint AS count FROM voice_callback_receipts
      WHERE source='africas-talking' AND event_key=${eventKey}`;
    expect(Number(receiptCount[0]?.count ?? 0)).toBe(1);

    // Re-processing should not duplicate applied events.
    await receipts.process(pending[0]!.id).catch(() => undefined);
    const eventsAfter = await admin.$queryRaw<Array<{ count: bigint }>>`
      SELECT count(*)::bigint AS count FROM call_events WHERE attempt_id=${f.attemptId}::uuid`;
    expect(Number(eventsAfter[0]?.count ?? 0)).toBe(eventCount);

    // Financial writes remain prohibited under the exact staged matrix (all 4).
    for (const table of ['wallet_entries', 'voice_usage_events', 'voice_usage_reversals', 'voice_usage_quotes'] as const) {
      await expect(
        restricted.$executeRawUnsafe(`INSERT INTO ${table} (organization_id) VALUES ('${f.org}'::uuid)`),
      ).rejects.toBeTruthy();
    }
  });
});

async function fixture(store: CallPersistence, db: PrismaClient) {
  const org = randomUUID();
  const user = randomUUID();
  const campaign = randomUUID();
  await db.$transaction(async (tx) => {
    await tx.user.create({ data: { id: user, email: `${user}@example.invalid`, passwordHash: 'unusable' } });
    await tx.organization.create({ data: { id: org, slug: org, name: 'Disposable callback role test' } });
    await tx.membership.create({ data: { organizationId: org, userId: user, role: 'OWNER' } });
    await tx.campaign.create({ data: { organizationId: org, id: campaign, name: 'Synthetic', createdById: user } });
  });
  const contact = await store.createContact(org, '+256700000001', 'Synthetic');
  const recipient = await store.addRecipient(org, campaign, contact.id);
  const accepted = await store.accept({
    organizationId: org,
    campaignId: campaign,
    recipientId: recipient.id,
    idempotencyKey: randomUUID(),
  });
  // Move to ANSWERED via legal event transitions (call history is immutable to direct state edits).
  await store.recordEvent({ organizationId: org, attemptId: accepted.attemptId, state: 'DIALING', occurredAt: new Date('2026-12-10T11:59:57Z'), eventKey: 'ev-dial' });
  await store.recordEvent({ organizationId: org, attemptId: accepted.attemptId, state: 'RINGING', occurredAt: new Date('2026-12-10T11:59:58Z'), eventKey: 'ev-ring' });
  await store.recordEvent({ organizationId: org, attemptId: accepted.attemptId, state: 'ANSWERED', occurredAt: new Date('2026-12-10T11:59:59Z'), eventKey: 'ev-answer' });
  return { org, attemptId: accepted.attemptId };
}

function withUser(url: string, user: string, password: string): string {
  const u = new URL(url);
  u.username = encodeURIComponent(user);
  u.password = encodeURIComponent(password);
  return u.toString();
}


