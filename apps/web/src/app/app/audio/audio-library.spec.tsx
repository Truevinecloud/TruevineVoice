// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AudioLibrary } from './audio-library';

const api = vi.hoisted(() => ({
  request: vi.fn(),
  upload: vi.fn(),
  messageFor: vi.fn(() => 'Request failed.'),
}));
vi.mock('../../../lib/api', () => api);

class FakeMediaRecorder {
  static isTypeSupported(): boolean {
    return true;
  }
  mimeType = 'audio/webm;codecs=opus';
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: (() => void) | null = null;
  state: RecordingState = 'inactive';
  paused = false;
  empty = false;
  static emptyNext = false;
  constructor(
    readonly stream: MediaStream,
    _options?: MediaRecorderOptions,
  ) {
    this.empty = FakeMediaRecorder.emptyNext;
    FakeMediaRecorder.emptyNext = false;
  }
  start(): void {
    this.state = 'recording';
  }
  pause(): void {
    if (this.state === 'recording') {
      this.state = 'paused';
      this.paused = true;
    }
  }
  resume(): void {
    if (this.state === 'paused') {
      this.state = 'recording';
      this.paused = false;
    }
  }
  stop(): void {
    this.state = 'inactive';
    const bytes = this.empty ? [] : [0x1a, 0x45, 0xdf, 0xa3];
    this.ondataavailable?.({
      data: new Blob([Uint8Array.from(bytes)], { type: this.mimeType }),
    });
    this.onstop?.();
  }
}

describe('audio library UI', () => {
  let container: HTMLDivElement;
  let root: Root;

  function button(text: string, rootElement: Document | HTMLElement = container): HTMLButtonElement {
    const found = [...rootElement.querySelectorAll('button')].find(
      (item) => item.textContent === text,
    );
    if (!found) throw new Error(`Button not found: ${text}`);
    return found;
  }

  function setInputValue(element: HTMLInputElement | HTMLTextAreaElement, value: string): void {
    const prototype =
      element instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function ttsCalls(): Array<{ path: string; key: string | null }> {
    return api.request.mock.calls
      .filter(([path]) => String(path).endsWith('/tts'))
      .map(([path, init]) => ({
        path: String(path),
        key: new Headers((init as RequestInit | undefined)?.headers as HeadersInit | undefined).get(
          'idempotency-key',
        ),
      }));
  }

  beforeEach(async () => {
    vi.clearAllMocks();
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    globalThis.MediaRecorder = FakeMediaRecorder as unknown as typeof MediaRecorder;
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: vi.fn(async () => ({ getTracks: () => [{ stop: vi.fn() }] })) },
    });
    api.upload.mockResolvedValue({ id: 'asset-uploaded' });
    api.request.mockImplementation(async (path: string) => {
      if (path.endsWith('/voices'))
        return {
          available: true,
          storageAvailable: true,
          voices: [{ id: 'Joanna', label: 'Joanna', language: 'en-US' }],
        };
      if (path.endsWith('/audio-assets')) return [];
      if (path.endsWith('/tts')) return { id: 'asset-tts', name: 'Welcome' };
      return {};
    });
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root.render(<AudioLibrary organizationId="tenant-a" canCreate canDelete canUpdate />);
    });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it('sends bounded TTS input through the same-origin API with an idempotency key', async () => {
    setInputValue(container.querySelector('#audio-tts-name')!, 'Welcome');
    setInputValue(container.querySelector('textarea')!, 'Hello there');

    await act(async () => {
      button('Generate and save').click();
    });

    expect(api.request).toHaveBeenCalledWith(
      '/organizations/tenant-a/audio-assets/tts',
      expect.objectContaining({
        method: 'POST',
        headers: { 'idempotency-key': expect.any(String) },
        body: { name: 'Welcome', text: 'Hello there', voice: 'Joanna' },
      }),
    );
  });

  it('reuses the TTS idempotency key when the same request is retried', async () => {
    setInputValue(container.querySelector('#audio-tts-name')!, 'Welcome');
    setInputValue(container.querySelector('textarea')!, 'Hello there');
    api.request.mockImplementationOnce(async () => {
      throw new Error('provider failure');
    });

    await act(async () => {
      button('Generate and save').click();
    });
    expect(container.textContent).toContain('Request failed.');
    expect(button('Retry same request')).toBeDefined();

    api.request.mockImplementationOnce(async (path: string) => {
      if (path.endsWith('/tts')) return { id: 'asset-tts', name: 'Welcome' };
      return {};
    });
    await act(async () => {
      button('Retry same request').click();
    });

    const calls = ttsCalls();
    expect(calls).toHaveLength(2);
    expect(calls[0]!.key).toBeTruthy();
    expect(calls[1]!.key).toBe(calls[0]!.key);
  });

  it('starts a fresh TTS key after the operator chooses a new request', async () => {
    setInputValue(container.querySelector('#audio-tts-name')!, 'Welcome');
    setInputValue(container.querySelector('textarea')!, 'Hello there');
    api.request.mockImplementationOnce(async () => {
      throw new Error('provider failure');
    });

    await act(async () => {
      button('Generate and save').click();
    });
    await act(async () => {
      button('Start new request').click();
    });
    await act(async () => {
      button('Generate and save').click();
    });

    const calls = ttsCalls();
    expect(calls).toHaveLength(2);
    expect(calls[1]!.key).not.toBe(calls[0]!.key);
  });

  it('previews microphone audio and uploads it only after Save is chosen', async () => {
    await act(async () => {
      button('Record audio').click();
    });
    await act(async () => {
      button('Start recording').click();
    });
    await act(async () => {
      button('Stop recording').click();
    });
    expect(api.upload).not.toHaveBeenCalled();
    expect(
      container.querySelector('audio[aria-label="Recording preview playback engine"]'),
    ).not.toBeNull();
    expect(container.querySelectorAll('audio:not([aria-hidden="true"])')).toHaveLength(0);
    expect(container.querySelector('button[aria-label="Play Recording"]')).not.toBeNull();

    api.request.mockImplementationOnce(async () => [
      {
        id: 'asset-uploaded',
        name: 'Saved recording',
        source: 'RECORDING',
        mimeType: 'audio/webm',
        durationMs: 9000,
        byteSize: '4',
        campaignCount: 0,
      },
    ]);
    await act(async () => {
      button('Save recording').click();
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(api.upload).toHaveBeenCalledWith(
      '/organizations/tenant-a/audio-assets/recordings',
      expect.any(Blob),
      expect.stringMatching(/^Recording /),
      expect.any(String),
      expect.objectContaining({ onProgress: expect.any(Function) }),
    );
    expect(container.textContent).toContain('Recording saved to this organization.');
    const player = container.querySelector<HTMLAudioElement>(
      'audio[aria-label="Playback engine for Saved recording"]',
    )!;
    expect(player.controls).toBe(true);
    expect(player.getAttribute('aria-hidden')).toBe('true');
    expect(player.getAttribute('src')).toBe(
      '/api/organizations/tenant-a/audio-assets/asset-uploaded/content',
    );
    expect(container.textContent).toContain('0:09');
    await act(async () => player.dispatchEvent(new Event('waiting')));
    expect(container.textContent).toContain('Loading audio');
    await act(async () => player.dispatchEvent(new Event('error')));
    expect(container.textContent).toContain('Could not play this audio');
    expect(container.textContent).not.toContain('Retry loading the library');
    await act(async () => button('Reset player').click());
    expect(container.querySelector('audio[aria-label="Playback engine for Saved recording"]')).not.toBe(
      player,
    );
    expect(api.upload).toHaveBeenCalledTimes(1);
  });

  it('renders the same private playback controls for an uploaded file after a fresh mount', async () => {
    await act(async () => root.unmount());
    root = createRoot(container);
    api.request.mockImplementationOnce(async () => [
      {
        id: 'asset-wav',
        name: 'Uploaded WAV',
        source: 'RECORDING',
        mimeType: 'audio/wav',
        durationMs: null,
        byteSize: '46',
        campaignCount: 0,
      },
    ]);
    await act(async () => root.render(<AudioLibrary organizationId="tenant-a" canCreate canDelete canUpdate />));
    const player = container.querySelector<HTMLAudioElement>(
      'audio[aria-label="Playback engine for Uploaded WAV"]',
    )!;
    expect(player.controls).toBe(true);
    expect(player.getAttribute('aria-hidden')).toBe('true');
    expect(player.preload).toBe('none');
    expect(player.getAttribute('src')).toBe(
      '/api/organizations/tenant-a/audio-assets/asset-wav/content',
    );
    expect(api.upload).not.toHaveBeenCalled();
  });

  it('discards an active recording and stops its microphone on organization changes', async () => {
    const stop = vi.fn();
    vi.mocked(navigator.mediaDevices.getUserMedia).mockResolvedValueOnce({
      getTracks: () => [{ stop }],
    } as unknown as MediaStream);
    await act(async () => {
      button('Record audio').click();
    });
    await act(async () => {
      button('Start recording').click();
    });
      await act(async () =>
        root.render(<AudioLibrary key="tenant-b" organizationId="tenant-b" canCreate canDelete canUpdate />),
      );

    expect(stop).toHaveBeenCalled();
    expect(api.upload).not.toHaveBeenCalled();
    expect(api.request).toHaveBeenCalledWith('/organizations/tenant-b/audio-assets');
  });

  it('validates a selected file and uploads only after an explicit save', async () => {
    await act(async () => {
      button('Upload audio').click();
    });
    const input = container.querySelector<HTMLInputElement>('input[type=file]')!;
    async function select(file: File): Promise<void> {
      Object.defineProperty(input, 'files', { configurable: true, value: [file] });
      await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })));
    }

    await select(new File(['test'], 'notes.txt', { type: 'text/plain' }));
    expect(container.textContent).toContain('Choose a supported audio format');
    expect(api.upload).not.toHaveBeenCalled();

    const file = new File(['audio'], 'welcome.wav', { type: 'audio/wav' });
    await select(file);
    expect(container.textContent).toContain(file.name);
    expect(container.querySelector('audio[aria-label="Upload preview"]')).not.toBeNull();
    expect(api.upload).not.toHaveBeenCalled();
    await act(async () => button('Save audio').click());
    expect(api.upload).toHaveBeenCalledWith(
      '/organizations/tenant-a/audio-assets/recordings',
      file,
      file.name,
      expect.any(String),
      expect.objectContaining({ onProgress: expect.any(Function) }),
    );
    expect(container.querySelector('audio[aria-label="Upload preview"]')).toBeNull();
  });

  it('shows customer-facing unavailable speech and empty library states', async () => {
    api.request.mockImplementation(async (path: string) =>
      path.endsWith('/voices') ? { available: false, storageAvailable: true, voices: [] } : [],
    );
    await act(async () =>
      root.render(<AudioLibrary key="empty" organizationId="tenant-a" canCreate canDelete canUpdate />),
    );
    expect(container.textContent).toContain('No audio assets yet');
    expect(container.textContent).toContain('Text-to-speech is currently unavailable');
    expect(container.textContent).not.toContain('AUDIO_TTS_REGION');
  });

  it('opens edit modal and saves name and description changes', async () => {
    api.request.mockImplementation(async (path: string) => {
      if (path.endsWith('/voices'))
        return {
          available: true,
          storageAvailable: true,
          voices: [{ id: 'Joanna', label: 'Joanna', language: 'en-US' }],
        };
      if (path.endsWith('/audio-assets'))
        return [
          {
            id: 'asset-edit',
            name: 'Original name',
            description: 'Original description',
            source: 'RECORDING',
            mimeType: 'audio/webm',
            durationMs: 5000,
            byteSize: '100',
            campaignCount: 0,
            createdAt: '2026-01-01T00:00:00Z',
          },
        ];
      if (path.endsWith('/asset-edit')) return { id: 'asset-edit', name: 'Updated name', description: 'Updated description' };
      return {};
    });
    await act(async () =>
      root.render(<AudioLibrary key="edit" organizationId="tenant-a" canCreate canDelete canUpdate />),
    );
    expect(container.textContent).toContain('Original name');

    await act(async () => {
      button('Edit').click();
    });
    expect(document.body.querySelector('h2[id="edit-modal-title"]')?.textContent).toBe('Edit audio');

    const nameInput = container.querySelector<HTMLInputElement>('#edit-asset-name')!;
    const descInput = container.querySelector<HTMLTextAreaElement>('#edit-asset-description')!;
    setInputValue(nameInput, 'Updated name');
    setInputValue(descInput, 'Updated description');

    await act(async () => {
      button('Save changes').click();
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(api.request).toHaveBeenCalledWith(
      '/organizations/tenant-a/audio-assets/asset-edit',
      expect.objectContaining({
        method: 'PATCH',
        body: { name: 'Updated name', description: 'Updated description' },
      }),
    );
    expect(container.textContent).toContain('Updated name');
  });

  async function startRecordingFlow(): Promise<void> {
    await act(async () => {
      button('Record audio').click();
    });
    await act(async () => {
      button('Start recording').click();
    });
    expect(container.textContent).toContain('Recording');
  }

  it('freezes elapsed time while paused and resumes from the active duration', async () => {
    vi.useFakeTimers();
    try {
      await startRecordingFlow();
      const elapsed = () => container.querySelector('time[aria-label="Elapsed recording time"]')?.textContent;
      await act(async () => { vi.advanceTimersByTime(5000); });
      expect(elapsed()).toBe('0:05');
      await act(async () => button('Pause').click());
      await act(async () => { vi.advanceTimersByTime(300000); });
      expect(elapsed()).toBe('0:05');
      await act(async () => button('Resume').click());
      await act(async () => { vi.advanceTimersByTime(1000); });
      expect(elapsed()).toBe('0:06');
    } finally {
      vi.useRealTimers();
    }
  });

  it('submits once on rapid save and displays the nearest second for a WebM total', async () => {
    await startRecordingFlow();
    await act(async () => button('Stop recording').click());
    const preview = container.querySelector(
      'audio[aria-label="Recording preview playback engine"]',
    )!;
    Object.defineProperty(preview, 'duration', { value: 299.931 });
    await act(async () => { preview.dispatchEvent(new Event('durationchange')); });
    expect(container.textContent).toContain('5:00');
    expect(container.querySelector('[data-recording-state="captured"]')?.textContent).toContain(
      'Recording captured · 5:00',
    );
    await act(async () => {
      const save = button('Save recording');
      save.click();
      save.click();
    });
    expect(api.upload).toHaveBeenCalledTimes(1);
  });

  it('pauses and resumes a recording when the browser supports it', async () => {
    await startRecordingFlow();
    await act(async () => {
      button('Pause').click();
    });
    expect(container.textContent).toContain('Paused');
    expect(container.querySelector('[data-recording-state="paused"]')).not.toBeNull();
    expect(button('Resume')).toBeDefined();
    await act(async () => {
      button('Resume').click();
    });
    expect(container.textContent).toContain('Recording');
    await act(async () => {
      button('Stop recording').click();
    });
    expect(
      container.querySelector('audio[aria-label="Recording preview playback engine"]'),
    ).not.toBeNull();
  });

  it('reports a recorder interruption without claiming permission was denied', async () => {
    const start = vi.spyOn(FakeMediaRecorder.prototype, 'start');
    try {
      await startRecordingFlow();
      const recorder = start.mock.contexts[0];
      if (!(recorder instanceof FakeMediaRecorder)) throw new Error('Recorder did not start');
      await act(async () => recorder.onerror?.());
      const dialog = container.querySelector('[role="dialog"]');
      expect(dialog?.textContent).toContain('Recording was interrupted');
      expect(dialog?.textContent).not.toContain('permission was denied');
      expect(api.upload).not.toHaveBeenCalled();
    } finally {
      start.mockRestore();
    }
  });

  it('rejects an empty recording', async () => {
    FakeMediaRecorder.emptyNext = true;
    await startRecordingFlow();
    await act(async () => {
      button('Stop recording').click();
    });
    expect(container.textContent).toContain('No audio was captured');
    expect(api.upload).not.toHaveBeenCalled();
    FakeMediaRecorder.emptyNext = false;
  });

  it('reports a microphone permission denial with guidance', async () => {
    vi.mocked(navigator.mediaDevices.getUserMedia).mockRejectedValueOnce(
      Object.assign(new Error('permission denied'), { name: 'NotAllowedError' }),
    );
    await act(async () => {
      button('Record audio').click();
    });
    await act(async () => {
      button('Start recording').click();
    });
    expect(container.textContent).toContain('Microphone permission was denied');
    expect(container.textContent).toContain('Allow microphone access');
    expect(api.upload).not.toHaveBeenCalled();
  });

  it('keeps an unsaved recording available after a failed save and retries with the same key', async () => {
    await startRecordingFlow();
    await act(async () => {
      button('Stop recording').click();
    });

    api.upload.mockRejectedValueOnce(new Error('network down'));
    await act(async () => {
      button('Save recording').click();
    });
    expect(container.textContent).toContain('Save failed');
    expect(container.textContent).toContain('retry Save or re-record');
    expect(
      container.querySelector('audio[aria-label="Recording preview playback engine"]'),
    ).not.toBeNull();
    expect(container.querySelector('[data-recording-state="error"]')).not.toBeNull();

    const key = api.upload.mock.calls[0]?.[3];
    expect(key).toBeTruthy();

    api.upload.mockResolvedValue({ id: 'asset-retried' });
    api.request.mockImplementationOnce(async () => [
      {
        id: 'asset-retried',
        name: 'Saved recording',
        source: 'RECORDING',
        mimeType: 'audio/webm',
        durationMs: 9000,
        byteSize: '4',
        campaignCount: 0,
      },
    ]);
    await act(async () => {
      button('Retry save').click();
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(api.upload).toHaveBeenCalledTimes(2);
    expect(api.upload.mock.calls[1]![3]).toBe(key);
    expect(container.textContent).toContain('Recording saved to this organization.');
    expect(container.querySelector('.notice-success[role="status"]')).not.toBeNull();
  });
});
