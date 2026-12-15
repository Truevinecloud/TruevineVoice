import type { INestApplication } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import type { AudioObjectStore, TextToSpeechProvider } from '@truevine/audio';
import { hashToken } from '@truevine/auth';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioController } from '../src/audio/audio.controller.js';
import { AudioService } from '../src/audio/audio.service.js';
import type { AudioStore, AudioAssetRecord } from '../src/audio/audio.store.js';
import { AUDIO_STORE, AUDIO_OBJECT_STORE, AUDIO_TTS_PROVIDER } from '../src/audio/audio.tokens.js';
import { AuthExceptionFilter } from '../src/auth/auth-exception.filter.js';
import { SessionGuard } from '../src/auth/session.guard.js';
import { OrganizationGuard } from '../src/auth/organization.guard.js';
import { CsrfGuard } from '../src/auth/csrf.guard.js';
import {
  AUTH_STORE,
  AUDIT_STORE,
  ORGANIZATION_STORE,
  PLATFORM_ROLE_STORE,
  TERMS_VERSION,
} from '../src/auth/tokens.js';
import {
  FakeAuthStore,
  FakeAuditStore,
  FakeOrganizationStore,
  FakePlatformRoleStore,
  aUser,
  aMembership,
  aSession,
} from './fakes/auth.fakes.js';

// One synthetic PCM sample in a valid WAV container; never sent to a real provider.
function wav(): Buffer {
  const bytes = Buffer.alloc(46);
  bytes.write('RIFF');
  bytes.writeUInt32LE(38, 4);
  bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(8000, 24);
  bytes.writeUInt32LE(16000, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36);
  bytes.writeUInt32LE(2, 40);
  return bytes;
}

describe('RBAC-003 audio HTTP permissions with fake storage and TTS ports', () => {
  let app: INestApplication;
  let auth: FakeAuthStore;
  let organizations: FakeOrganizationStore;
  const csrf = 'a'.repeat(64);
  const asset: AudioAssetRecord = {
    id: 'asset-a',
    name: 'Synthetic audio',
    source: 'RECORDING',
    mimeType: 'audio/wav',
    storageBackend: 'POSTGRESQL',
    storageKey: 'org-1/audio/asset-a.wav',
    checksumSha256: 'a'.repeat(64),
    byteSize: 46n,
    durationMs: null,
    ttsProvider: null,
    ttsVoice: null,
    ttsCharacterCount: null,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    campaignCount: 0,
    description: null,
  };
  const store = {
    beginOperation: vi.fn<AudioStore['beginOperation']>(),
    completeOperation: vi.fn<AudioStore['completeOperation']>(),
    failOperation: vi.fn<AudioStore['failOperation']>(),
    listAssets: vi.fn<AudioStore['listAssets']>(),
    findPlaybackTarget: vi.fn<AudioStore['findPlaybackTarget']>(),
    recordPlaybackLink: vi.fn<AudioStore['recordPlaybackLink']>(),
    deleteAsset: vi.fn<AudioStore['deleteAsset']>(),
    updateAsset: vi.fn<AudioStore['updateAsset']>(),
    getQuota: vi.fn<AudioStore['getQuota']>(),
  } satisfies AudioStore;
  const objects = {
    backend: 'POSTGRESQL' as const,
    putObject: vi.fn<AudioObjectStore['putObject']>(),
    deleteObject: vi.fn<AudioObjectStore['deleteObject']>(),
    getObject: vi.fn<AudioObjectStore['getObject']>(),
    createPlaybackUrl: vi.fn<AudioObjectStore['createPlaybackUrl']>(),
  } satisfies AudioObjectStore;
  const tts = {
    providerId: 'synthetic',
    listVoices: vi.fn<TextToSpeechProvider['listVoices']>(),
    synthesize: vi.fn<TextToSpeechProvider['synthesize']>(),
  } satisfies TextToSpeechProvider;
  beforeEach(async () => {
    vi.resetAllMocks();
    store.beginOperation.mockResolvedValue({ state: 'STARTED' });
    store.completeOperation.mockImplementation(async (input) => ({
      ...input,
      byteSize: BigInt(input.byteSize),
      createdAt: asset.createdAt,
      campaignCount: 0,
      description: null,
    }));
    store.listAssets.mockResolvedValue([asset]);
    store.findPlaybackTarget.mockImplementation(async (org, id) =>
      org === 'org-1' && id === asset.id ? asset : undefined,
    );
    objects.createPlaybackUrl.mockResolvedValue('https://playback.example.test/synthetic');
    tts.listVoices.mockReturnValue([{ id: 'Joanna', label: 'Synthetic voice', language: 'en-US' }]);
    tts.synthesize.mockResolvedValue({ body: wav(), contentType: 'audio/wav', voice: 'Joanna' });
    auth = new FakeAuthStore();
    organizations = new FakeOrganizationStore();
    auth.users.push(aUser({ id: 'user-1', email: 'manager@example.test' }));
    await auth.createSession(aSession({ userId: 'user-1', tokenHash: hashToken('audio-session') }));
    await auth.recordTermsAcceptance('user-1', '2026-10-01');
    organizations.memberships.push(
      aMembership({ organizationId: 'org-1', userId: 'user-1', role: 'CAMPAIGN_MANAGER' }),
    );
    const module = await Test.createTestingModule({
      controllers: [AudioController],
      providers: [
        AudioService,
        SessionGuard,
        OrganizationGuard,
        CsrfGuard,
        { provide: AUDIO_STORE, useValue: store },
        { provide: AUDIO_OBJECT_STORE, useValue: objects },
        { provide: AUDIO_TTS_PROVIDER, useValue: tts },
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
  function call(method: 'get' | 'post', suffix = '', org = 'org-1') {
    return request(app.getHttpServer())
      [method](`/organizations/${org}/audio-assets${suffix}`)
      .set('cookie', `tv_session=audio-session; tv_csrf=${csrf}`)
      .set('x-truevine-csrf', csrf)
      .set('idempotency-key', 'synthetic-operation');
  }
  function noOperations() {
    for (const operation of [
      ...Object.values(store),
      ...Object.values(objects),
      tts.listVoices,
      tts.synthesize,
    ].filter((value) => typeof value === 'function'))
      expect(operation).not.toHaveBeenCalled();
  }
  const routes = [
    ['get', ''],
    ['get', '/voices'],
    ['post', '/recordings'],
    ['post', '/tts'],
    ['post', '/asset-a/playback-link'],
    ['get', '/asset-a/content'],
  ] as const;
  it('plays saved upload bytes and serves authorized seek ranges on later requests', async () => {
    store.completeOperation.mockImplementationOnce(async (input, blob) => {
      if (!blob) throw new Error('Expected audio bytes with the stored asset');
      const saved = { ...asset, ...input, byteSize: BigInt(input.byteSize) };
      store.findPlaybackTarget.mockImplementation(async (org, id) =>
        org === input.organizationId && id === input.id ? saved : undefined,
      );
      objects.getObject.mockImplementation(async (key) => {
        if (key !== saved.storageKey) throw new Error('Unexpected storage key');
        return blob;
      });
      return saved;
    });
    const saved = await call('post', '/recordings')
      .field('name', 'Synthetic upload')
      .attach('file', wav(), { filename: 'sample.wav', contentType: 'audio/wav' });
    expect(saved.status).toBe(201);
    const path = `/${saved.body.id}/content`;
    const playback = await call('get', path).responseType('blob');
    expect(playback.status).toBe(200);
    expect(playback.headers['content-type']).toBe('audio/wav');
    expect(playback.headers['content-length']).toBe('46');
    expect(playback.headers['cache-control']).toBe('private, no-store');
    expect(playback.body).toEqual(wav());
    const range = await call('get', path).set('range', 'bytes=0-1').responseType('blob');
    expect(range.status).toBe(206);
    expect(range.headers['content-range']).toBe('bytes 0-1/46');
    expect(range.headers['content-length']).toBe('2');
    expect(range.body).toEqual(wav().subarray(0, 2));
    const unsatisfiable = await call('get', path).set('range', 'bytes=46-');
    expect(unsatisfiable.status).toBe(416);
    expect(unsatisfiable.headers['content-range']).toBe('bytes */46');
    expect(store.completeOperation).toHaveBeenCalledTimes(1);
    expect(tts.synthesize).not.toHaveBeenCalled();
  });

  it('returns a controlled error when the stored blob is missing', async () => {
    objects.getObject.mockRejectedValueOnce(new Error('Missing synthetic blob'));
    const response = await call('get', '/asset-a/content');
    expect(response.body.error.code).toBe('audio_provider_unavailable');
    expect(store.recordPlaybackLink).not.toHaveBeenCalled();
  });

  it('rejects a mismatched upload MIME type before storing an asset', async () => {
    const response = await call('post', '/recordings')
      .field('name', 'Wrong format')
      .attach('file', wav(), { filename: 'sample.mp3', contentType: 'audio/mpeg' });
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('invalid_audio');
    expect(store.completeOperation).not.toHaveBeenCalled();
  });

  it('refuses playback after the session expires', async () => {
    await auth.createSession(aSession({
      userId: 'user-1',
      tokenHash: hashToken('expired-audio-session'),
      expiresAt: new Date(0),
    }));
    const response = await call('get', '/asset-a/content').set('cookie', 'tv_session=expired-audio-session');
    expect(response.status).toBe(401);
    noOperations();
  });
  it('allows Campaign Manager listing, voices, recording, synthesis and playback through fake ports', async () => {
    const list = await call('get');
    expect(list.status).toBe(200);
    expect(list.body[0]).toMatchObject({ id: asset.id, byteSize: '46' });
    expect(list.body[0]).not.toHaveProperty('storageKey');
    expect(store.listAssets).toHaveBeenCalledWith('org-1');
    expect((await call('get', '/voices')).status).toBe(200);
    const recorded = await call('post', '/recordings')
      .field('name', 'Synthetic recording')
      .attach('file', wav(), { filename: 'sample.wav', contentType: 'audio/wav' });
    expect(recorded.status, JSON.stringify(recorded.body)).toBe(201);
    expect(store.completeOperation).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 'org-1',
        actorUserId: 'user-1',
        source: 'RECORDING',
        storageBackend: 'POSTGRESQL',
      }),
      expect.objectContaining({ contentType: 'audio/wav', body: expect.any(Uint8Array) }),
    );
    expect(objects.putObject).not.toHaveBeenCalled();
    const speech = await call('post', '/tts').send({
      name: 'Synthetic speech',
      text: 'Synthetic test',
      voice: 'Joanna',
      organizationId: 'foreign',
    });
    expect(speech.status, JSON.stringify(speech.body)).toBe(201);
    expect(tts.synthesize).toHaveBeenCalledWith({ text: 'Synthetic test', voice: 'Joanna' });
    expect(store.completeOperation).toHaveBeenLastCalledWith(
      expect.objectContaining({
        organizationId: 'org-1',
        actorUserId: 'user-1',
        source: 'TTS',
        storageBackend: 'POSTGRESQL',
      }),
      expect.objectContaining({ contentType: 'audio/wav', body: expect.any(Uint8Array) }),
    );
    expect((await call('post', '/asset-a/playback-link')).status).toBe(201);
    expect(store.recordPlaybackLink).toHaveBeenCalledWith({
      organizationId: 'org-1',
      actorUserId: 'user-1',
      assetId: 'asset-a',
    });
  });
  it.each(routes)(
    'refuses foreign tenant %s %s before any port operation',
    async (method, path) => {
      const response = await call(method, path, 'foreign').send({ organizationId: 'org-1' });
      expect(response.status).toBe(403);
      expect(response.body.error.code).toBe('permission_denied');
      noOperations();
    },
  );
  it.each(['BILLING', 'VIEWER'] as const)(
    'refuses audio creation for %s before fake storage or TTS',
    async (role) => {
      organizations.memberships[0]!.role = role;
      for (const path of ['/recordings', '/tts']) {
        const response = await call('post', path).send({
          name: 'Synthetic',
          text: 'Synthetic test',
          voice: 'Joanna',
        });
        expect(response.status).toBe(403);
        expect(response.body.error.code).toBe('permission_denied');
      }
      noOperations();
    },
  );
  it('conceals foreign and missing asset IDs without signing playback URLs', async () => {
    for (const id of ['foreign-asset', 'missing-asset']) {
      const response = await call('post', `/${id}/playback-link`);
      expect(response.status).toBe(404);
      expect(response.body.error.code).toBe('audio_asset_not_found');
      expect(store.findPlaybackTarget).toHaveBeenCalledWith('org-1', id);
    }
    expect(objects.createPlaybackUrl).not.toHaveBeenCalled();
    expect(store.recordPlaybackLink).not.toHaveBeenCalled();
  });
  it('rechecks membership on the next request without replacing the session', async () => {
    organizations.memberships[0]!.role = 'BILLING';
    expect((await call('get')).status).toBe(403);
    noOperations();
  });
  it('requires accepted terms and CSRF before audio operations', async () => {
    auth.terms.length = 0;
    expect((await call('get')).status).toBe(403);
    await auth.recordTermsAcceptance('user-1', '2026-10-01');
    const response = await request(app.getHttpServer())
      .post('/organizations/org-1/audio-assets/tts')
      .set('cookie', 'tv_session=audio-session')
      .send({ name: 'Synthetic', text: 'Synthetic test', voice: 'Joanna' });
    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('csrf_token_invalid');
    noOperations();
  });
});
