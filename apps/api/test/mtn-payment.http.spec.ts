import { randomUUID } from 'node:crypto';
import { type INestApplication } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { hashToken } from '@truevine/auth';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PaymentIntentsController } from '../src/payments/payment-intents.controller.js';
import { MtnCallbackController } from '../src/payments/mtn-callback.controller.js';
import { MtnCallbackProcessor } from '../src/payments/mtn-callback-processor.js';
import { PAYMENT_INTENT_STORE } from '../src/payments/payment-intents.tokens.js';
import { PAYMENT_PROVIDER_STORE, PAYMENT_CREDENTIAL_CIPHER } from '../src/payments/tokens.js';
import { SessionGuard } from '../src/auth/session.guard.js';
import { OrganizationGuard } from '../src/auth/organization.guard.js';
import { CsrfGuard } from '../src/auth/csrf.guard.js';
import { AuthExceptionFilter } from '../src/auth/auth-exception.filter.js';
import { MtnPaymentInitiationService } from '../src/payments/mtn-payment-initiation.service.js';
import { MtnMomoClient } from '../src/payments/mtn-momo.client.js';
import { BillingService } from '../src/billing/billing.service.js';
import { BILLING_STORE } from '../src/billing/billing.store.js';
import { PAYMENT_INTENT_STORE } from '../src/payments/payment-intents.tokens.js';
import { PAYMENT_PROVIDER_STORE, PAYMENT_CREDENTIAL_CIPHER } from '../src/payments/tokens.js';
import { SessionGuard } from '../src/auth/session.guard.js';
import { OrganizationGuard } from '../src/auth/organization.guard.js';
import { CsrfGuard } from '../src/auth/csrf.guard.js';
import { AuthExceptionFilter } from '../src/auth/auth-exception.filter.js';
import { MtnCallbackProcessor } from '../src/payments/mtn-callback-processor.js';
import { MtnCallbackController } from '../src/payments/mtn-callback.controller.js';
import { MtnPaymentInitiationService } from '../src/payments/mtn-payment-initiation.service.js';
import { MtnMomoClient } from '../src/payments/mtn-momo.client.js';
import { BillingService } from '../src/billing/billing.service.js';
import { BILLING_STORE } from '../src/billing/billing.store.js';
import {
  AUTH_STORE,
  ORGANIZATION_STORE,
  PLATFORM_ROLE_STORE,
  AUDIT_STORE,
  TERMS_VERSION,
} from '../src/auth/tokens.js';
import {
  FakeAuthStore,
  FakeOrganizationStore,
  FakePlatformRoleStore,
  FakeAuditStore,
  aUser,
  aMembership,
} from './fakes/auth.fakes.js';
import { FakePaymentIntentStore } from './fakes/payment-intents.fakes.js';
import { MtnPaymentInitiationService } from '../src/payments/mtn-payment-initiation.service.js';
import { MtnCallbackProcessor } from '../src/payments/mtn-callback-processor.js';
import { MtnMomoClient } from '../src/payments/mtn-momo.client.js';
import { MtnCallbackController } from '../src/payments/mtn-callback.controller.js';
import { BillingService } from '../src/billing/billing.service.js';
import { BILLING_STORE } from '../src/billing/billing.store.js';

class FakeBillingStore {
  async balance(_organizationId: string) { return 0n; }
  async transactions(_organizationId: string, _cursor?: string) { return []; }
  async profile(_organizationId: string) { return null; }
  async saveProfile(_organizationId: string, profile: Record<string, unknown>, _actorUserId: string) { return profile; }
  async topUps(_organizationId: string) { return []; }
  async requestTopUp(input: Record<string, unknown>) { return { id: 'tu-1', organizationId: input.organizationId as string, amountMinor: input.amountMinor as bigint, currency: input.currency as string, status: 'PENDING', createdAt: new Date().toISOString() }; }
}

class FakeProviderStore {
  configs: Record<string, unknown> = {};
  async find(provider: string, environment: string) {
    return this.configs[`${provider}:${environment}`] as unknown;
  }
}

class FakeCipher {
  available = true;
  decrypt(provider: string, environment: string, ciphertext: string) {
    return JSON.parse(ciphertext) as Record<string, string>;
  }
}

describe('MTN MoMo payment lifecycle HTTP', () => {
  let app: INestApplication;
  let auth: FakeAuthStore;
  let organizations: FakeOrganizationStore;
  let store: FakePaymentIntentStore;
  const csrf = 'a'.repeat(64);

  beforeEach(async () => {
    auth = new FakeAuthStore();
    organizations = new FakeOrganizationStore();
    store = new FakePaymentIntentStore();
    auth.users.push(aUser({ id: 'user-1' }));
    await auth.createSession({
      id: randomUUID(),
      userId: 'user-1',
      tokenHash: hashToken('mtn-session'),
      previousTokenHash: null,
      expiresAt: new Date(Date.now() + 600000),
      userAgentHash: null,
      ipPrefix: null,
      ipPrefix: null,
    });
    await auth.createSession({
      id: randomUUID(),
      userId: 'user-1',
      tokenHash: hashToken('mtn-session'),
      previousTokenHash: null,
      expiresAt: new Date(Date.now() + 600000),
      userAgentHash: null,
      ipPrefix: null,
    });
    await auth.createSession({
      id: randomUUID(),
      userId: 'user-1',
      tokenHash: hashToken('mtn-session'),
      previousTokenHash: null,
      expiresAt: new Date(Date.now() + 600000),
      userAgentHash: null,
      ipPrefix: null,
    });
    await auth.recordTermsAcceptance('user-1', '2026-10-01');
    organizations.memberships.push(aMembership({ organizationId: 'org-1', userId: 'user-1', role: 'BILLING' }));

    const module = await Test.createTestingModule({
      controllers: [PaymentIntentsController, MtnCallbackController],
      providers: [
        SessionGuard,
        OrganizationGuard,
        CsrfGuard,
        PaymentIntentsService,
        MtnCallbackProcessor,
        MtnMomoClient,
        BillingService,
        { provide: PAYMENT_INTENT_STORE, useValue: store },
        { provide: PAYMENT_PROVIDER_STORE, useValue: new FakeProviderStore() },
        { provide: PAYMENT_CREDENTIAL_CIPHER, useValue: new FakeCipher() },
        { provide: BILLING_STORE, useValue: new FakeBillingStore() },
        { provide: AUTH_STORE, useValue: auth },
        { provide: ORGANIZATION_STORE, useValue: organizations },
        { provide: PLATFORM_ROLE_STORE, useValue: new FakePlatformRoleStore() },
        { provide: AUDIT_STORE, useValue: new FakeAuditStore() },
        { provide: TERMS_VERSION, useValue: '2026-10-01' },
        { provide: APP_FILTER, useClass: AuthExceptionFilter },
      ],
    }).compile();
    app = module.createNestApplication();
    await app.init();
  });

  afterEach(async () => {
    await app?.close();
  });

  function call(method: 'post' | 'get', path: string) {
    return request(app.getHttpServer())
      [method](path)
      .set('cookie', `tv_session=mtn-session; tv_csrf=${csrf}`)
      .set('x-truevine-csrf', csrf);
  }

  it('rejects MTN top-up without phone number', async () => {
    const res = await call('post', '/organizations/org-1/payments/mtn/top-up')
      .send({ amountMinor: '10000', currency: 'UGX', idempotencyKey: randomUUID() });
    expect(res.status).toBe(400);
  });

  it('rejects MTN top-up with invalid phone number', async () => {
    const res = await call('post', '/organizations/org-1/payments/mtn/top-up')
      .send({ amountMinor: '10000', currency: 'UGX', idempotencyKey: randomUUID(), phoneNumber: 'invalid' });
    expect(res.status).toBe(400);
  }

  it('rejects MTN top-up with unsupported currency', async () => {
    const res = await call('post', '/organizations/org-1/payments/mtn/top-up')
      .send({ amountMinor: '10000', currency: 'USD', idempotencyKey: randomUUID(), phoneNumber: '+256700000000' });
    expect(res.status).toBe(400);
  });

  it('denies MTN top-up for roles without billing:update', async () => {
    auth.users[0].memberships = [{ organizationId: 'org-1', role: 'VIEWER' }];
    const res = await call('post', '/organizations/org-1/payments/mtn/top-up')
      .send({ amountMinor: '10000', currency: 'UGX', idempotencyKey: randomUUID(), phoneNumber: '+256700000000' });
    expect(res.status).toBe(403);
  });

  it('rejects callback with invalid payload', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/payments/mtn/callback')
      .type('json')
      .send(JSON.stringify(null));
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('invalid_payload');
  });

  it('rejects callback with missing externalId', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/payments/mtn/callback')
      .type('json')
      .send({ status: 'SUCCESSFUL' });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('missing_reference');
  });

  it('returns unknown transaction for unknown reference', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/payments/mtn/callback')
      .type('json')
      .send({ externalId: 'unknown-ext', status: 'SUCCESSFUL', amount: '10000', currency: 'UGX' });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('unknown_transaction');
  });
});
});