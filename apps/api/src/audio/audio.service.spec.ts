import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { AudioObjectStore, TextToSpeechProvider } from '@truevine/audio';
import { permissionDenied } from '@truevine/auth';

import type { AudioStore } from './audio.store.js';
import { AudioService } from './audio.service.js';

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

const storedAsset = {
  id: 'asset-a',
  name: 'test',
  source: 'RECORDING' as const,
  mimeType: 'audio/wav' as const,
  storageBackend: 'POSTGRESQL' as const,
  storageKey: 'org/audio/asset-a.wav',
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
const s3Objects = {
  backend: 'S3' as const,
  putObject: vi.fn<AudioObjectStore['putObject']>(),
  deleteObject: vi.fn<AudioObjectStore['deleteObject']>(),
  getObject: vi.fn<AudioObjectStore['getObject']>(),
  createPlaybackUrl: vi.fn<AudioObjectStore['createPlaybackUrl']>(),
} satisfies AudioObjectStore;
const tts: TextToSpeechProvider = {
  providerId: 'test',
  listVoices: () => [{ id: 'Joanna', label: 'Joanna', language: 'en-US' }],
  synthesize: vi.fn(),
};

const recording = {
  organizationId: 'org',
  actorUserId: 'user',
  idempotencyKey: 'record-0001',
  name: 'test',
  declaredMimeType: 'audio/wav',
  bytes: wav(),
};

beforeEach(() => {
  vi.resetAllMocks();
  store.completeOperation.mockResolvedValue(storedAsset);
  store.failOperation.mockResolvedValue(undefined);
  store.findPlaybackTarget.mockResolvedValue(storedAsset);
  store.recordPlaybackLink.mockResolvedValue(undefined);
  objects.getObject.mockResolvedValue({ body: wav(), contentType: 'audio/wav' });
  objects.deleteObject.mockResolvedValue(undefined);
  s3Objects.getObject.mockResolvedValue({ body: wav(), contentType: 'audio/wav' });
  s3Objects.deleteObject.mockResolvedValue(undefined);
});

describe('AudioService', () => {
  it('rejects MIME spoofing before storage or database writes', async () => {
    const service = new AudioService(store, objects, tts);
    await expect(
      service.record({
        ...recording,
        declaredMimeType: 'audio/mpeg',
        bytes: Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3]),
      }),
    ).rejects.toMatchObject({ code: 'invalid_audio' });
    expect(store.beginOperation).not.toHaveBeenCalled();
    expect(objects.putObject).not.toHaveBeenCalled();
  });

  it('rejects blank TTS input before calling the provider', async () => {
    const service = new AudioService(store, objects, tts);
    await expect(
      service.synthesize({
        organizationId: 'org',
        actorUserId: 'user',
        idempotencyKey: 'tts-0000001',
        name: 'script',
        text: ' ',
        voice: 'Joanna',
      }),
    ).rejects.toMatchObject({ code: 'invalid_audio' });
    expect(tts.synthesize).not.toHaveBeenCalled();
    expect(store.beginOperation).not.toHaveBeenCalled();
  });

  it('does not call a paid TTS provider again for a durably failed idempotency key', async () => {
    store.beginOperation.mockResolvedValue({ state: 'FAILED' });
    const service = new AudioService(store, objects, tts);

    await expect(
      service.synthesize({
        organizationId: 'org',
        actorUserId: 'user',
        idempotencyKey: 'tts-0000002',
        name: 'script',
        text: 'Hello there',
        voice: 'Joanna',
      }),
    ).rejects.toMatchObject({ code: 'audio_provider_unavailable' });

    expect(tts.synthesize).not.toHaveBeenCalled();
    expect(store.completeOperation).not.toHaveBeenCalled();
  });

  it('reports provider availability without exposing configuration details', () => {
    expect(new AudioService(store, null, null).voices()).toEqual({
      available: false,
      storageAvailable: false,
      voices: [],
    });
  });

  it('commits PostgreSQL bytes through the store instead of a second object write', async () => {
    store.beginOperation.mockResolvedValue({ state: 'STARTED' });
    const service = new AudioService(store, objects, tts);

    await service.record(recording);

    expect(store.completeOperation).toHaveBeenCalledWith(
      expect.objectContaining({ storageBackend: 'POSTGRESQL' }),
      expect.objectContaining({ contentType: 'audio/wav', body: expect.any(Uint8Array) }),
    );
    expect(objects.putObject).not.toHaveBeenCalled();
  });

  it('compensates an S3 object when metadata cannot commit', async () => {
    store.beginOperation.mockResolvedValue({ state: 'STARTED' });
    store.completeOperation.mockRejectedValue(permissionDenied());
    const service = new AudioService(store, s3Objects, tts);

    await expect(service.record(recording)).rejects.toMatchObject({ code: 'permission_denied' });

    expect(s3Objects.putObject).toHaveBeenCalledOnce();
    expect(s3Objects.deleteObject).toHaveBeenCalledOnce();
    expect(store.beginOperation).toHaveBeenCalledWith(
      expect.objectContaining({ source: 'RECORDING' }),
    );
  });

  it('does not return playback bytes when usage attribution is refused', async () => {
    store.recordPlaybackLink.mockRejectedValue(permissionDenied());
    const service = new AudioService(store, objects, tts);

    await expect(service.playbackContent('org', 'user', 'asset-a')).rejects.toMatchObject({
      code: 'permission_denied',
    });
  });

  it('deletes audio asset and returns byte size and storage key', async () => {
    store.deleteAsset.mockResolvedValue({ byteSize: 46, storageKey: 'org/audio/asset-a.wav' });
    const service = new AudioService(store, objects, tts);

    const result = await service.deleteAsset('org', 'user', 'asset-a');

    expect(store.deleteAsset).toHaveBeenCalledWith({
      organizationId: 'org',
      actorUserId: 'user',
      assetId: 'asset-a',
    });
    expect(objects.deleteObject).toHaveBeenCalledWith('org/audio/asset-a.wav');
    expect(result).toEqual({ byteSize: 46, storageKey: 'org/audio/asset-a.wav' });
  });

  it('does not fail deletion when object storage delete fails', async () => {
    store.deleteAsset.mockResolvedValue({ byteSize: 46, storageKey: 'org/audio/asset-a.wav' });
    objects.deleteObject.mockRejectedValue(new Error('storage unavailable'));
    const service = new AudioService(store, objects, tts);

    const result = await service.deleteAsset('org', 'user', 'asset-a');

    expect(result).toEqual({ byteSize: 46, storageKey: 'org/audio/asset-a.wav' });
  });

  it('preserves tenant isolation on delete — organizationId is passed to store', async () => {
    store.deleteAsset.mockResolvedValue({ byteSize: 46, storageKey: 'org-a/audio/asset-a.wav' });
    const service = new AudioService(store, objects, tts);

    await service.deleteAsset('org-a', 'user', 'asset-a');

    expect(store.deleteAsset).toHaveBeenCalledWith({
      organizationId: 'org-a',
      actorUserId: 'user',
      assetId: 'asset-a',
    });
  });
});
