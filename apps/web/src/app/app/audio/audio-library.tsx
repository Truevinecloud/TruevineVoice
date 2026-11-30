'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

import { messageFor, request, upload } from '../../../lib/api';
import { browserApiUrl } from '../../../lib/api-target';
import { EmptyState, SectionCard } from '../AppUI';

interface Asset {
  id: string;
  name: string;
  source: 'RECORDING' | 'TTS';
  mimeType: string;
  durationMs: number | null;
  byteSize: string;
  campaignCount: number;
}
interface Voice {
  id: string;
  label: string;
  language: string;
}
interface VoiceInfo {
  available: boolean;
  storageAvailable: boolean;
  voices: Voice[];
}

// Mirrors the server contract in @truevine/audio. The API remains authoritative;
// these checks give immediate, actionable feedback before a request is sent.
const MAX_AUDIO_BYTES = 10 * 1024 * 1024;
const MAX_AUDIO_DURATION_MS = 5 * 60 * 1000;
const MAX_TTS_CHARACTERS = 3000;
const SUPPORTED_MIME_TYPES = ['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/wav'];
const PREFERRED_RECORDER_TYPES = [
  'audio/webm;codecs=opus',
  'audio/ogg;codecs=opus',
  'audio/mp4',
];

async function fetchLibrary(organizationId: string): Promise<{ assets: Asset[]; voiceInfo: VoiceInfo }> {
  const [assets, voiceInfo] = await Promise.all([
    request<Asset[]>(`/organizations/${organizationId}/audio-assets`),
    request<VoiceInfo>(`/organizations/${organizationId}/audio-assets/voices`),
  ]);
  return { assets, voiceInfo };
}

function formatDuration(milliseconds: number): string {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function SavedAudioPlayer({
  organizationId,
  assetId,
  name,
}: {
  organizationId: string;
  assetId: string;
  name: string;
}): React.JSX.Element {
  const [waiting, setWaiting] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const src = browserApiUrl(`/organizations/${organizationId}/audio-assets/${assetId}/content`);
  return (
    <div className="audio-preview saved-audio-player">
      <audio
        key={attempt}
        controls
        preload="none"
        src={src}
        aria-label={`Playback for ${name}`}
        aria-busy={waiting}
        onWaiting={() => setWaiting(true)}
        onCanPlay={() => setWaiting(false)}
        onPlaying={() => setWaiting(false)}
        onPause={() => setWaiting(false)}
        onError={() => {
          setWaiting(false);
          setFailed(true);
        }}
      />
      {waiting && <p role="status">Loading audio…</p>}
      {failed && (
        <div className="notice notice-error" role="alert">
          <p>Could not play this audio. Retry playback or sign in again if your session expired. If the problem persists, try a browser that supports this audio format.</p>
          <button className="button-secondary" type="button" onClick={() => {
            setFailed(false);
            setAttempt((current) => current + 1);
          }}>
            Reset player
          </button>
        </div>
      )}
    </div>
  );
}

export function AudioLibrary({
  organizationId,
  canCreate,
}: {
  organizationId: string;
  canCreate: boolean;
}): React.JSX.Element {
  const [assets, setAssets] = useState<Asset[]>([]);
  const [voices, setVoices] = useState<Voice[]>([]);
  const [ttsAvailable, setTtsAvailable] = useState(false);
  const [storageAvailable, setStorageAvailable] = useState(false);
  const [name, setName] = useState('');
  const [text, setText] = useState('');
  const [language, setLanguage] = useState('');
  const [voice, setVoice] = useState('');
  const [busy, setBusy] = useState(false);
  const [busyAction, setBusyAction] = useState<'recording' | 'tts' | null>(null);
  const [loading, setLoading] = useState(true);
  const [libraryError, setLibraryError] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [recording, setRecording] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [recordedUrl, setRecordedUrlState] = useState<string | null>(null);
  const [ttsPreview, setTtsPreview] = useState<{ id: string; name: string } | null>(null);
  const [ttsAttemptFailed, setTtsAttemptFailed] = useState(false);

  const recorder = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const timer = useRef<number | null>(null);
  const keepRecording = useRef(false);
  const recordingKey = useRef<string | null>(null);
  const ttsKey = useRef<string | null>(null);
  const recordedUrlRef = useRef<string | null>(null);
  const mounted = useRef(true);

  const languages = useMemo(
    () => [...new Set(voices.map((item) => item.language))].sort(),
    [voices],
  );
  const filteredVoices = useMemo(
    () => (language ? voices.filter((item) => item.language === language) : voices),
    [voices, language],
  );

  function clearTimer(): void {
    if (timer.current !== null) {
      window.clearInterval(timer.current);
      timer.current = null;
    }
  }

  function setRecordedUrl(url: string | null): void {
    if (recordedUrlRef.current === url) return;
    if (recordedUrlRef.current) URL.revokeObjectURL(recordedUrlRef.current);
    recordedUrlRef.current = url;
    setRecordedUrlState(url);
  }

  function invalidateTtsRequest(): void {
    ttsKey.current = null;
    setTtsAttemptFailed(false);
  }

  function stopTracks(): void {
    const instance = recorder.current;
    instance?.stream.getTracks().forEach((track) => track.stop());
  }

  function releaseRecording(): void {
    keepRecording.current = false;
    clearTimer();
    const instance = recorder.current;
    if (instance) {
      instance.onstop = null;
      instance.onerror = null;
      if (instance.state !== 'inactive') instance.stop();
    }
    stopTracks();
    recorder.current = null;
    chunks.current = [];
    setRecordedUrl(null);
    setRecordedBlob(null);
    setRecording(false);
    setElapsedMs(0);
    recordingKey.current = null;
  }

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      keepRecording.current = false;
      if (timer.current !== null) window.clearInterval(timer.current);
      timer.current = null;
      const instance = recorder.current;
      if (instance) {
        instance.onstop = null;
        instance.onerror = null;
        if (instance.state !== 'inactive') instance.stop();
        instance.stream.getTracks().forEach((track) => track.stop());
      }
      recorder.current = null;
      chunks.current = [];
      if (recordedUrlRef.current) URL.revokeObjectURL(recordedUrlRef.current);
      recordedUrlRef.current = null;
      recordingKey.current = null;
    };
  }, []);

  async function refresh(): Promise<void> {
    setLoading(true);
    setLibraryError('');
    try {
      const { assets: items, voiceInfo } = await fetchLibrary(organizationId);
      if (!mounted.current) return;
      setAssets(items);
      setVoices(voiceInfo.voices);
      setTtsAvailable(voiceInfo.available);
      setStorageAvailable(voiceInfo.storageAvailable);
      setLanguage((current) => current || voiceInfo.voices[0]?.language || '');
      setVoice((current) => current || voiceInfo.voices[0]?.id || '');
    } catch (cause) {
      if (mounted.current) setLibraryError(messageFor(cause));
    } finally {
      if (mounted.current) setLoading(false);
    }
  }

  useEffect(() => {
    let active = true;
    void fetchLibrary(organizationId)
      .then(({ assets: items, voiceInfo }) => {
        if (!active) return;
        setAssets(items);
        setVoices(voiceInfo.voices);
        setTtsAvailable(voiceInfo.available);
        setStorageAvailable(voiceInfo.storageAvailable);
        setLanguage((current) => current || voiceInfo.voices[0]?.language || '');
        setVoice((current) => current || voiceInfo.voices[0]?.id || '');
      })
      .catch((cause: unknown) => {
        if (active) setLibraryError(messageFor(cause));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [organizationId]);

  async function saveRecording(blob: Blob, suggestedName: string): Promise<void> {
    const mimeType = blob.type.split(';', 1)[0]!.toLowerCase();
    if (!SUPPORTED_MIME_TYPES.includes(mimeType)) {
      setError('Choose a supported audio format: WebM, Ogg, MP4, MP3 or WAV.');
      return;
    }
    if (blob.size === 0 || blob.size > MAX_AUDIO_BYTES) {
      setError('Audio must be a non-empty file of 10 MiB or less.');
      return;
    }
    if (elapsedMs > MAX_AUDIO_DURATION_MS) {
      setError('Audio must be five minutes or shorter.');
      return;
    }

    recordingKey.current ??= crypto.randomUUID();
    setBusy(true);
    setBusyAction('recording');
    setError('');
    setNotice('');
    try {
      await upload(
        `/organizations/${organizationId}/audio-assets/recordings`,
        blob,
        name.trim() || suggestedName,
        recordingKey.current,
      );
      if (!mounted.current) return;
      setNotice('Audio saved to this organization.');
      setName('');
      recordingKey.current = null;
      releaseRecording();
      await refresh();
    } catch (cause) {
      if (mounted.current) setError(messageFor(cause));
    } finally {
      if (mounted.current) {
        setBusy(false);
        setBusyAction(null);
      }
    }
  }

  function discardRecording(): void {
    releaseRecording();
    setError('');
    setNotice('Recording discarded. Nothing was saved.');
  }

  async function startRecording(): Promise<void> {
    setError('');
    setNotice('');
    if (
      typeof navigator.mediaDevices?.getUserMedia !== 'function' ||
      typeof MediaRecorder === 'undefined'
    ) {
      setError(
        'This browser cannot record microphone audio. Use a current desktop or mobile browser, or choose an audio file instead.',
      );
      return;
    }

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      setError(
        'Microphone permission was denied or unavailable. Allow microphone access in your browser settings, then try again, or choose an audio file.',
      );
      return;
    }
    if (!mounted.current) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    const mimeType = PREFERRED_RECORDER_TYPES.find((type) => MediaRecorder.isTypeSupported(type));
    if (!mimeType) {
      stream.getTracks().forEach((track) => track.stop());
      setError(
        'This browser cannot record a supported audio format. Use a browser that records WebM, Ogg or MP4 audio, or choose a supported audio file.',
      );
      return;
    }

    const instance = new MediaRecorder(stream, { mimeType });
    chunks.current = [];
    keepRecording.current = false;
    recordingKey.current = crypto.randomUUID();
    setRecordedBlob(null);
    setRecordedUrl(null);

    instance.ondataavailable = (event) => {
      if (event.data.size) chunks.current.push(event.data);
    };
    instance.onerror = () => {
      clearTimer();
      stream.getTracks().forEach((track) => track.stop());
      recorder.current = null;
      if (!mounted.current) return;
      setRecording(false);
      setRecordedBlob(null);
      setError('Recording was interrupted. Discard it and try again.');
    };
    instance.onstop = () => {
      clearTimer();
      stream.getTracks().forEach((track) => track.stop());
      const keep = keepRecording.current;
      keepRecording.current = false;
      if (!mounted.current || !keep) return;
      const blob = new Blob(chunks.current, { type: instance.mimeType });
      chunks.current = [];
      if (blob.size === 0) {
        setError('No audio was captured. Record again.');
        setRecording(false);
        return;
      }
      if (blob.size > MAX_AUDIO_BYTES) {
        setError('This recording exceeds the 10 MiB limit. Record a shorter clip.');
        setRecording(false);
        recordingKey.current = null;
        return;
      }
      setRecordedBlob(blob);
      setRecordedUrl(typeof URL.createObjectURL === 'function' ? URL.createObjectURL(blob) : null);
      setRecording(false);
    };

    recorder.current = instance;
    const startedAt = Date.now();
    setElapsedMs(0);
    clearTimer();
    timer.current = window.setInterval(() => {
      if (mounted.current) setElapsedMs(Date.now() - startedAt);
    }, 250);
    instance.start();
    setRecording(true);
  }

  function stopRecording(): void {
    const instance = recorder.current;
    if (!instance || instance.state === 'inactive') return;
    keepRecording.current = true;
    instance.stop();
  }

  async function reRecord(): Promise<void> {
    discardRecording();
    await startRecording();
  }

  async function synthesize(): Promise<void> {
    if (!name.trim() || !text.trim() || !voice) return;
    ttsKey.current ??= crypto.randomUUID();
    setBusy(true);
    setBusyAction('tts');
    setError('');
    setNotice('');
    setTtsAttemptFailed(false);
    try {
      const result = await request<{ id: string; name: string }>(
        `/organizations/${organizationId}/audio-assets/tts`,
        {
          method: 'POST',
          headers: { 'idempotency-key': ttsKey.current },
          body: { name: name.trim(), text, voice },
        },
      );
      if (!mounted.current) return;
      setNotice('Generated audio saved to this organization.');
      setTtsPreview(result);
      setName('');
      setText('');
      ttsKey.current = null;
      await refresh();
    } catch (cause) {
      if (!mounted.current) return;
      setError(messageFor(cause));
      setTtsAttemptFailed(true);
    } finally {
      if (mounted.current) {
        setBusy(false);
        setBusyAction(null);
      }
    }
  }

  function startNewTtsRequest(): void {
    ttsKey.current = null;
    setTtsAttemptFailed(false);
    setError('');
    setNotice('Ready for a new generation request.');
  }

  return (
    <div className="audio-library">
      {loading && <p role="status">Loading the audio library…</p>}
      {error && <p className="notice notice-error" role="alert">{error}</p>}
      {libraryError && (
        <div className="notice notice-error" role="alert">
          <p>{libraryError}</p>
          {!loading && (
            <button
              className="button-secondary"
              type="button"
              onClick={() => void refresh()}
              disabled={busy}
            >
              Retry loading the library
            </button>
          )}
        </div>
      )}
      {notice && (
        <p className="notice notice-success" role="status">
          {notice}
        </p>
      )}
      {!loading && canCreate && (
        <>
          {!storageAvailable && (
            <p className="notice notice-info" role="status">
              Secure audio storage is not configured for this environment. Recording, uploads and
              generated audio are unavailable until an administrator configures a private storage
              backend. Nothing on this page activates a paid provider.
            </p>
          )}
          <SectionCard
            title="Record or upload"
            description="Create an organization audio asset. Recordings stay private until you choose Save."
          >
            <div className="field">
              <label htmlFor="audio-asset-name">Asset name</label>
              <input
                id="audio-asset-name"
                value={name}
                maxLength={120}
                onChange={(event) => {
                  setName(event.target.value);
                  invalidateTtsRequest();
                }}
                disabled={busy || !storageAvailable}
              />
              <span className="field-hint">Optional for a recording; a timestamped name is used if blank.</span>
            </div>
            <div className="audio-actions">
              {!recording && !recordedBlob ? (
                <button
                  type="button"
                  disabled={busy || !storageAvailable}
                  onClick={() => void startRecording()}
                >
                  Start recording
                </button>
              ) : recording ? (
                <>
                  <button type="button" onClick={stopRecording}>
                    Stop recording
                  </button>
                  <button
                    className="button-secondary"
                    type="button"
                    onClick={discardRecording}
                  >
                    Discard recording
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => void saveRecording(recordedBlob!, name.trim() || `Recording ${new Date().toISOString()}`)}
                    disabled={busy || !recordedBlob}
                  >
                    Save recording
                  </button>
                  <button
                    className="button-secondary"
                    type="button"
                    disabled={busy}
                    onClick={() => void reRecord()}
                  >
                    Re-record
                  </button>
                  <button
                    className="button-secondary"
                    type="button"
                    disabled={busy}
                    onClick={discardRecording}
                  >
                    Discard recording
                  </button>
                </>
              )}
              <label className="file-picker">
                <span>Upload audio</span>
                <input
                  type="file"
                  accept={SUPPORTED_MIME_TYPES.join(',')}
                  disabled={busy || !storageAvailable}
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = '';
                    if (file) void saveRecording(file, file.name);
                  }}
                />
              </label>
            </div>
            {recording && (
              <p className="recording-meter" role="status" aria-live="polite">
                Recording… {formatDuration(elapsedMs)}. Maximum five minutes.
              </p>
            )}
            {busyAction === 'recording' && (
              <p role="status">Saving recording… Do not close this page.</p>
            )}
            {recordedUrl && (
              <div className="audio-preview">
                <p className="field-hint">Preview before saving:</p>
                <audio controls preload="metadata" src={recordedUrl} aria-label="Recording preview" />
              </div>
            )}
            <p className="field-hint">
              Supported formats: WebM, Ogg, MP4, MP3 and WAV. Maximum 10 MiB and five minutes. The
              server validates the file bytes and storage quota before saving.
            </p>
          </SectionCard>
          <SectionCard
            title="Generate speech"
            description="Use the configured text-to-speech provider to create a reusable audio asset."
          >
            {!ttsAvailable ? (
              <p className="notice notice-info" role="status">
                Text to speech is not configured for this environment. Set{' '}
                <code>AUDIO_TTS_REGION</code> and approved provider credentials on the server to
                enable it. No generated audio can be created and this page does not contact a
                provider.
              </p>
            ) : (
              <>
                <div className="field">
                  <label htmlFor="audio-tts-text">Text</label>
                  <textarea
                    id="audio-tts-text"
                    value={text}
                    maxLength={MAX_TTS_CHARACTERS}
                    onChange={(event) => {
                      setText(event.target.value);
                      invalidateTtsRequest();
                    }}
                    disabled={busy || !storageAvailable}
                  />
                  <span className="field-hint" aria-live="polite">
                    {text.length}/{MAX_TTS_CHARACTERS} characters
                  </span>
                </div>
                {languages.length > 0 && (
                  <div className="field">
                    <label htmlFor="audio-tts-language">Language</label>
                    <select
                      id="audio-tts-language"
                      value={language}
                      onChange={(event) => {
                        const next = event.target.value;
                        setLanguage(next);
                        setVoice(voices.find((item) => item.language === next)?.id ?? '');
                        invalidateTtsRequest();
                      }}
                      disabled={busy || !storageAvailable}
                    >
                      {languages.map((item) => (
                        <option key={item} value={item}>
                          {item}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                <div className="field">
                  <label htmlFor="audio-tts-voice">Voice</label>
                  <select
                    id="audio-tts-voice"
                    value={voice}
                    onChange={(event) => {
                      setVoice(event.target.value);
                      invalidateTtsRequest();
                    }}
                    disabled={busy || !storageAvailable}
                  >
                    {filteredVoices.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.label} · {item.language}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="audio-actions">
                  <button
                    type="button"
                    disabled={
                      busy || !storageAvailable || !ttsAvailable || !text.trim() || !name.trim() || !voice
                    }
                    onClick={() => void synthesize()}
                  >
                    Generate and save
                  </button>
                  <button
                    className="button-secondary"
                    type="button"
                    disabled={busy || !text}
                    onClick={() => {
                      setText('');
                      invalidateTtsRequest();
                      setError('');
                      setNotice('');
                    }}
                  >
                    Clear text
                  </button>
                  {ttsAttemptFailed && (
                    <>
                      <button
                        className="button-secondary"
                        type="button"
                        disabled={busy}
                        onClick={() => void synthesize()}
                      >
                        Retry same request
                      </button>
                      <button
                        className="button-secondary"
                        type="button"
                        disabled={busy}
                        onClick={startNewTtsRequest}
                      >
                        Start new request
                      </button>
                    </>
                  )}
                </div>
                {busyAction === 'tts' && <p role="status">Generating speech… Do not close this page.</p>}
                {ttsPreview && (
                  <div className="audio-preview">
                    <p className="field-hint">Preview the generated audio:</p>
                    <SavedAudioPlayer
                      organizationId={organizationId}
                      assetId={ttsPreview.id}
                      name={ttsPreview.name}
                    />
                  </div>
                )}
              </>
            )}
          </SectionCard>
        </>
      )}
      {!loading && (
        <SectionCard
          title="Audio assets"
          description="Assets are private to this organization and can be selected in a campaign draft."
        >
          {assets.length === 0 ? (
            <EmptyState
              title={storageAvailable ? 'No audio assets yet' : 'Audio storage is not configured'}
            >
              {storageAvailable
                ? 'Record, upload or generate audio to make it selectable in a campaign draft.'
                : 'When secure storage is configured for this environment, recordings and generated audio will appear here.'}
            </EmptyState>
          ) : (
            <ul>
              {assets.map((asset) => (
                <li key={asset.id}>
                  <div className="audio-asset-details">
                    <strong>{asset.name}</strong>
                    <span className="field-hint">
                      {asset.durationMs === null ? 'Duration unavailable' : formatDuration(asset.durationMs)}
                      {' · '}{asset.campaignCount} campaigns
                    </span>
                  </div>
                  <SavedAudioPlayer organizationId={organizationId} assetId={asset.id} name={asset.name} />
                </li>
              ))}
            </ul>
          )}
          <p className="field-hint">
            Audio is available only within this organization. Campaign selection stores a
            reference; call execution is not connected.
          </p>
        </SectionCard>
      )}
    </div>
  );
}
