'use client';

import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';

import { messageFor, request, upload } from '../../../lib/api';
import { EmptyState, SectionCard } from '../AppUI';
import { formatDuration, SavedAudioPlayer } from './audio-player';
import styles from './audio-library.module.css';

interface Asset {
  id: string;
  name: string;
  source: 'RECORDING' | 'TTS';
  mimeType: string;
  durationMs: number | null;
  byteSize: string;
  campaignCount: number;
  createdAt: string;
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
const PREFERRED_RECORDER_TYPES = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'];

async function fetchLibrary(
  organizationId: string,
): Promise<{ assets: Asset[]; voiceInfo: VoiceInfo }> {
  const [assets, voiceInfo] = await Promise.all([
    request<Asset[]>(`/organizations/${organizationId}/audio-assets`),
    request<VoiceInfo>(`/organizations/${organizationId}/audio-assets/voices`),
  ]);
  return { assets, voiceInfo };
}

const assetDate = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: 'UTC' });

function displayName(name: string): string {
  const match = /^Recording (\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)$/.exec(name);
  if (!match?.[1] || !Number.isFinite(Date.parse(match[1]))) return name;
  return `Recording · ${assetDate.format(new Date(match[1]))} · ${match[1].slice(11, 16)} UTC`;
}

function MicrophoneLevel({
  recorder,
}: {
  recorder: RefObject<MediaRecorder | null>;
}): React.JSX.Element {
  const meter = useRef<HTMLMeterElement>(null);
  useEffect(() => {
    const stream = recorder.current?.stream;
    if (
      !stream ||
      typeof AudioContext === 'undefined' ||
      typeof stream.getAudioTracks !== 'function'
    )
      return;
    let context: AudioContext;
    try {
      context = new AudioContext();
    } catch {
      return;
    }
    let frame = 0;
    const element = meter.current;
    try {
      const input = context.createMediaStreamSource(stream);
      const analyser = context.createAnalyser();
      input.connect(analyser);
      const data = new Float32Array(analyser.fftSize);
      function sample(): void {
        analyser.getFloatTimeDomainData(data);
        const meanSquare = data.reduce((sum, value) => sum + value * value, 0) / data.length;
        if (element) element.value = Math.sqrt(meanSquare);
        frame = requestAnimationFrame(sample);
      }
      void context
        .resume()
        .then(() => {
          if (element?.isConnected) {
            element.hidden = false;
            sample();
          }
        })
        .catch(() => undefined);
    } catch {
      // Recording remains available if this browser cannot analyze the stream.
    }
    return () => {
      cancelAnimationFrame(frame);
      void context.close().catch(() => undefined);
    };
  }, [recorder]);
  return <meter ref={meter} hidden min={0} max={1} value={0} aria-label="Microphone input level" />;
}

function audioValidationError(blob: Blob): string {
  if (!SUPPORTED_MIME_TYPES.includes(blob.type.split(';', 1)[0]!.toLowerCase())) {
    return 'Choose a supported audio format: WebM, Ogg, MP4, MP3 or WAV.';
  }
  return blob.size === 0 || blob.size > MAX_AUDIO_BYTES
    ? 'Audio must be a non-empty file of 10 MiB or less.'
    : '';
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
  const [speechName, setSpeechName] = useState('');
  const [text, setText] = useState('');
  const [language, setLanguage] = useState('');
  const [voice, setVoice] = useState('');
  const [busy, setBusy] = useState(false);
  const [busyAction, setBusyAction] = useState<'recording' | 'upload' | 'tts' | null>(null);
  const [loading, setLoading] = useState(true);
  const [libraryError, setLibraryError] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [recording, setRecording] = useState(false);
  const [requestingMic, setRequestingMic] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [recordedUrl, setRecordedUrlState] = useState<string | null>(null);
  const [ttsPreview, setTtsPreview] = useState<{ id: string; name: string } | null>(null);
  const [ttsAttemptFailed, setTtsAttemptFailed] = useState(false);
  const [selectedFile, setSelectedFile] = useState<{ file: File; url: string; key: string } | null>(
    null,
  );
  const [fileTooLong, setFileTooLong] = useState(false);
  const [query, setQuery] = useState('');

  const fileInput = useRef<HTMLInputElement>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const timer = useRef<number | null>(null);
  const keepRecording = useRef(false);
  const recordingKey = useRef<string | null>(null);
  const ttsKey = useRef<string | null>(null);
  const recordedUrlRef = useRef<string | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    if (selectedFile?.url) return () => URL.revokeObjectURL(selectedFile.url);
  }, [selectedFile]);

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

  async function saveRecording(blob: Blob, suggestedName: string, fileKey?: string): Promise<void> {
    const validation = audioValidationError(blob);
    if (validation) {
      setError(validation);
      return;
    }
    if (fileKey ? fileTooLong : elapsedMs > MAX_AUDIO_DURATION_MS) {
      setError('Audio must be five minutes or shorter.');
      return;
    }

    const key = fileKey ?? (recordingKey.current ??= crypto.randomUUID());
    setBusy(true);
    setBusyAction(fileKey ? 'upload' : 'recording');
    setError('');
    setNotice('');
    try {
      await upload(
        `/organizations/${organizationId}/audio-assets/recordings`,
        blob,
        fileKey ? suggestedName : name.trim() || suggestedName,
        key,
      );
      if (!mounted.current) return;
      setNotice('Audio saved to this organization.');
      if (fileKey) setSelectedFile(null);
      else {
        setName('');
        releaseRecording();
      }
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

  function selectFile(file: File): void {
    if (busy || !storageAvailable) return;
    setNotice('');
    const validation = audioValidationError(file);
    setError(validation);
    if (validation) return;
    setFileTooLong(false);
    setSelectedFile({
      file,
      url: typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : '',
      key: crypto.randomUUID(),
    });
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
    setRequestingMic(true);
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      if (mounted.current)
        setError(
          'Microphone permission was denied or unavailable. Allow microphone access in your browser settings, then try again, or choose an audio file.',
        );
      return;
    } finally {
      if (mounted.current) setRequestingMic(false);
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

    let instance: MediaRecorder;
    try {
      instance = new MediaRecorder(stream, { mimeType });
      instance.start();
    } catch {
      stream.getTracks().forEach((track) => track.stop());
      setError('The microphone could not start recording. Try again or upload an audio file.');
      return;
    }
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
      if (!mounted.current) return;
      const elapsed = Date.now() - startedAt;
      setElapsedMs(Math.min(elapsed, MAX_AUDIO_DURATION_MS));
      if (elapsed >= MAX_AUDIO_DURATION_MS) stopRecording();
    }, 250);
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
    if (!speechName.trim() || !text.trim() || !voice) return;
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
          body: { name: speechName.trim(), text, voice },
        },
      );
      if (!mounted.current) return;
      setNotice('Generated audio saved to this organization.');
      setTtsPreview(result);
      setSpeechName('');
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

  const search = query.trim().toLowerCase();
  const visibleAssets = assets.filter(
    (asset) =>
      !search ||
      asset.name.toLowerCase().includes(search) ||
      displayName(asset.name).toLowerCase().includes(search),
  );

  return (
    <div className={styles.library}>
      {loading && <p role="status">Loading the audio library…</p>}
      {error && (
        <p className="notice notice-error" role="alert">
          {error}
        </p>
      )}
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
              Audio storage is currently unavailable. Contact your workspace administrator if this
              persists.
            </p>
          )}
          <div className={styles.createGrid}>
            <SectionCard
              title="Record audio"
              description="Capture and preview audio from your microphone."
              className={styles.card}
            >
              <div className="field">
                <label htmlFor="audio-asset-name">Asset name</label>
                <input
                  id="audio-asset-name"
                  value={name}
                  maxLength={120}
                  onChange={(event) => setName(event.target.value)}
                  disabled={busy || !storageAvailable}
                />
                <span className="field-hint">
                  Optional for a recording; a timestamped name is used if blank.
                </span>
              </div>
              <div className={styles.actions}>
                {!recording && !recordedBlob ? (
                  <button
                    type="button"
                    disabled={busy || !storageAvailable || requestingMic}
                    onClick={() => void startRecording()}
                  >
                    <span className={styles.micIcon} aria-hidden="true" />
                    Start recording
                  </button>
                ) : recording ? (
                  <>
                    <button type="button" onClick={stopRecording}>
                      Stop recording
                    </button>
                    <button className="button-secondary" type="button" onClick={discardRecording}>
                      Discard recording
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        void saveRecording(
                          recordedBlob!,
                          name.trim() || `Recording ${new Date().toISOString()}`,
                        )
                      }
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
              </div>
              {requestingMic && <p role="status">Waiting for microphone access…</p>}
              {recording && (
                <div className={styles.recording}>
                  <span role="status">Recording</span>
                  <time aria-label="Elapsed recording time">{formatDuration(elapsedMs)}</time>
                  <MicrophoneLevel recorder={recorder} />
                </div>
              )}
              {busyAction === 'recording' && (
                <p role="status">Saving recording… Do not close this page.</p>
              )}
              {recordedUrl && (
                <div className={styles.preview}>
                  <p className="field-hint">Preview before saving</p>
                  <audio
                    controls
                    preload="metadata"
                    src={recordedUrl}
                    aria-label="Recording preview"
                  />
                </div>
              )}
              <p className="field-hint">Maximum recording length is five minutes.</p>
            </SectionCard>
            <SectionCard
              title="Upload audio"
              description="Add a file from your device."
              className={styles.card}
            >
              <div
                className={styles.dropZone}
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => {
                  event.preventDefault();
                  if (event.dataTransfer.files.length > 1) {
                    setError('Choose one audio file at a time.');
                    return;
                  }
                  const file = event.dataTransfer.files[0];
                  if (file) selectFile(file);
                }}
              >
                <span aria-hidden="true" className={styles.uploadIcon}>
                  ↑
                </span>
                <strong>Drop an audio file here</strong>
                <span className="field-hint">
                  WebM, Ogg, MP4, MP3 or WAV · Up to 10 MiB and five minutes
                </span>
                <input
                  ref={fileInput}
                  aria-label="Audio file"
                  type="file"
                  hidden
                  accept={SUPPORTED_MIME_TYPES.join(',')}
                  disabled={busy || !storageAvailable}
                  onChange={(event) => {
                    const file = event.currentTarget.files?.[0];
                    event.currentTarget.value = '';
                    if (file) selectFile(file);
                  }}
                />
                <button
                  type="button"
                  className="button-secondary"
                  disabled={busy || !storageAvailable}
                  onClick={() => fileInput.current?.click()}
                >
                  {selectedFile ? 'Replace file' : 'Browse files'}
                </button>
              </div>
              {selectedFile && (
                <div className={styles.preview}>
                  <strong>{selectedFile.file.name}</strong>
                  <span className="field-hint">
                    {new Intl.NumberFormat('en', { maximumFractionDigits: 1 }).format(
                      selectedFile.file.size / 1024,
                    )}{' '}
                    KiB
                  </span>
                  {selectedFile.url && (
                    <audio
                      key={selectedFile.url}
                      src={selectedFile.url}
                      controls
                      preload="metadata"
                      aria-label="Upload preview"
                      onLoadedMetadata={(event) =>
                        setFileTooLong(event.currentTarget.duration * 1000 > MAX_AUDIO_DURATION_MS)
                      }
                    />
                  )}
                  {fileTooLong && <p role="alert">Choose audio that is five minutes or shorter.</p>}
                  <div className={styles.actions}>
                    <button
                      type="button"
                      disabled={busy || recording || requestingMic || fileTooLong}
                      onClick={() =>
                        void saveRecording(
                          selectedFile.file,
                          selectedFile.file.name,
                          selectedFile.key,
                        )
                      }
                    >
                      Save audio file
                    </button>
                    <button
                      type="button"
                      className="button-secondary"
                      disabled={busy}
                      onClick={() => {
                        setSelectedFile(null);
                        setError('');
                      }}
                    >
                      Remove file
                    </button>
                  </div>
                  {busyAction === 'upload' && <p role="status">Uploading audio…</p>}
                </div>
              )}
            </SectionCard>
          </div>
          <SectionCard
            title="Generate speech"
            className={styles.card}
            description={ttsAvailable ? 'Turn written text into an audio asset.' : undefined}
          >
            {!ttsAvailable ? (
              <p className="notice notice-info" role="status">
                Text-to-speech is currently unavailable. You can still record or upload your own
                audio.
              </p>
            ) : (
              <>
                <div className="field">
                  <label htmlFor="audio-tts-name">Speech asset name</label>
                  <input
                    id="audio-tts-name"
                    value={speechName}
                    maxLength={120}
                    onChange={(event) => {
                      setSpeechName(event.target.value);
                      invalidateTtsRequest();
                    }}
                    disabled={busy || !storageAvailable}
                  />
                </div>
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
                <div className={styles.actions}>
                  <button
                    type="button"
                    disabled={
                      busy ||
                      recording ||
                      requestingMic ||
                      !storageAvailable ||
                      !ttsAvailable ||
                      !text.trim() ||
                      !speechName.trim() ||
                      !voice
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
                        disabled={busy || recording || requestingMic}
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
                {busyAction === 'tts' && (
                  <p role="status">Generating speech… Do not close this page.</p>
                )}
                {ttsPreview && (
                  <div className={styles.preview}>
                    <p className="field-hint">Preview generated audio</p>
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
          className={styles.card}
          description={
            assets.length === 1
              ? '1 asset in this workspace'
              : `${assets.length} assets in this workspace`
          }
          actions={
            assets.length > 0 && (
              <label className={styles.search}>
                Search audio
                <input
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search by name"
                />
              </label>
            )
          }
        >
          {assets.length === 0 ? (
            <EmptyState
              title={storageAvailable ? 'No audio assets yet' : 'Audio storage is not configured'}
            >
              {storageAvailable
                ? 'Record, upload or generate audio to make it selectable in a campaign draft.'
                : 'When secure storage is configured for this environment, recordings and generated audio will appear here.'}
            </EmptyState>
          ) : visibleAssets.length === 0 ? (
            <EmptyState title="No matching audio">Try a different asset name.</EmptyState>
          ) : (
            <ul className={styles.assets}>
              {visibleAssets.map((asset) => (
                <li className={styles.asset} key={asset.id}>
                  <div className={styles.assetDetails}>
                    <strong title={asset.name}>{displayName(asset.name)}</strong>
                    <div className={styles.metadata}>
                      <span>
                        {asset.source === 'TTS' ? 'Generated speech' : 'Recording or upload'}
                      </span>
                      {asset.createdAt && (
                        <time dateTime={asset.createdAt}>
                          {assetDate.format(new Date(asset.createdAt))}
                        </time>
                      )}
                      <span>
                        {asset.campaignCount} {asset.campaignCount === 1 ? 'campaign' : 'campaigns'}
                      </span>
                    </div>
                  </div>
                  <SavedAudioPlayer
                    organizationId={organizationId}
                    assetId={asset.id}
                    name={displayName(asset.name)}
                    durationMs={asset.durationMs}
                  />
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
      )}
    </div>
  );
}
