'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';

import { browserApiUrl } from '../../../lib/api-target';
import { messageFor, request, upload } from '../../../lib/api';
import { EmptyState, SectionCard } from '../AppUI';
import { ContactIcon } from '../contacts/contact-overlays';
import { formatDuration, SavedAudioPlayer } from './audio-player';
import styles from './audio-library.module.css';

interface Asset {
  id: string;
  name: string;
  description: string | null;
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
interface QuotaInfo {
  currentTotalBytes: number;
  currentFileCount: number;
  maxTotalBytes: number;
  maxSingleFileBytes: number;
  maxFiles: number;
}

// Mirrors the server contract in @truevine/audio. The API remains authoritative;
// these checks give immediate, actionable feedback before a request is sent.
const MAX_AUDIO_BYTES = 10 * 1024 * 1024;
const MAX_AUDIO_DURATION_MS = 5 * 60 * 1000;
const MAX_TTS_CHARACTERS = 3000;
const SUPPORTED_MIME_TYPES = ['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/wav'];
const PREFERRED_RECORDER_TYPES = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'];

/** MediaRecorder.pause/resume are not in the stable DOM type lib but exist in Chromium. */
type PausableRecorder = MediaRecorder & {
  pause?: () => void;
  resume?: () => void;
};

async function fetchLibrary(
  organizationId: string,
): Promise<{ assets: Asset[]; voiceInfo: VoiceInfo }> {
  const [assets, voiceInfo] = await Promise.all([
    request<Asset[]>(`/organizations/${organizationId}/audio-assets`),
    request<VoiceInfo>(`/organizations/${organizationId}/audio-assets/voices`),
  ]);
  return { assets, voiceInfo };
}

async function fetchQuota(organizationId: string): Promise<QuotaInfo> {
  return request<QuotaInfo>(`/organizations/${organizationId}/audio-assets/quota`);
}

async function deleteAsset(organizationId: string, assetId: string): Promise<void> {
  await request<void>(`/organizations/${organizationId}/audio-assets/${assetId}`, { method: 'DELETE' });
}

async function downloadAudio(organizationId: string, assetId: string, name: string): Promise<void> {
  const url = browserApiUrl(`/organizations/${organizationId}/audio-assets/${assetId}/content`);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
}

async function updateAsset(
  organizationId: string,
  assetId: string,
  name?: string,
  description?: string | null,
): Promise<Asset> {
  return request<Asset>(`/organizations/${organizationId}/audio-assets/${assetId}`, {
    method: 'PATCH',
    body: { name, description },
  });
}

const assetDate = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: 'UTC' });
const byteFormat = new Intl.NumberFormat('en', { maximumFractionDigits: 1 });
const quotaPercentFormat = new Intl.NumberFormat('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function displayName(name: string): string {
  const match = /^Recording (\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)$/.exec(name);
  if (!match?.[1] || !Number.isFinite(Date.parse(match[1]))) return name;
  return `Recording · ${assetDate.format(new Date(match[1]))} · ${match[1].slice(11, 16)} UTC`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${byteFormat.format(bytes / 1024)} KiB`;
  return `${byteFormat.format(bytes / (1024 * 1024))} MiB`;
}

function formatDurationMs(ms: number | null): string {
  if (ms == null) return '—';
  return formatDuration(Math.round(ms / 1000) * 1000);
}

function getMimeTypeLabel(mimeType: string): string {
  const base = mimeType.split(';', 1)[0]!.toLowerCase();
  const map: Record<string, string> = {
    'audio/webm': 'WebM',
    'audio/ogg': 'Ogg',
    'audio/mp4': 'MP4',
    'audio/mpeg': 'MP3',
    'audio/wav': 'WAV',
  };
  return map[base] || base;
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

function LocalAudioPlayer({
  src,
  name,
  onDurationChange,
}: {
  src: string;
  name: string;
  onDurationChange?: (durationMs: number) => void;
}): React.JSX.Element {
  const media = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState<number | null>(null);
  const [volume, setVolume] = useState(1);
  const [previousVolume, setPreviousVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const total = duration ?? null;

  const fail = useCallback((): void => {
    setWaiting(false);
    setPlaying(false);
    setFailed(true);
  }, []);

  const toggle = useCallback((): void => {
    const audio = media.current;
    if (!audio) return;
    if (!audio.paused) {
      audio.pause();
      return;
    }
    setWaiting(true);
    void audio.play().catch((cause: unknown) => {
      if (media.current === audio && !(cause instanceof DOMException && cause.name === 'AbortError')) fail();
    });
  }, [fail]);

  const setVolumeLevel = useCallback((next: number): void => {
    const audio = media.current;
    const clamped = Math.max(0, Math.min(1, next));
    setVolume(clamped);
    setMuted(clamped === 0);
    if (clamped > 0) setPreviousVolume(clamped);
    if (audio) audio.volume = clamped;
  }, []);

  const toggleMute = useCallback((): void => {
    const audio = media.current;
    if (muted) {
      setMuted(false);
      const restore = previousVolume > 0 ? previousVolume : 1;
      setVolume(restore);
      if (audio) audio.volume = restore;
    } else {
      setPreviousVolume(volume > 0 ? volume : 1);
      setMuted(true);
      setVolume(0);
      if (audio) audio.volume = 0;
    }
  }, [muted, volume, previousVolume]);

  return (
    <div className={styles.player}>
      <div className={styles.transport}>
        <button
          type="button"
          className={styles.play}
          onClick={toggle}
          disabled={failed}
          aria-label={`${playing ? 'Pause' : 'Play'} ${name}`}
        >
          <span aria-hidden="true">{playing ? 'Ⅱ' : '▶'}</span>
        </button>
        <div className={styles.timeline}>
          <input
            type="range"
            aria-label={`Seek in ${name}`}
            min={0}
            max={total ?? 1}
            step="0.1"
            value={Math.min(position, total ?? 1)}
            disabled={duration === null || failed}
            aria-valuetext={formatDuration(position * 1000)}
            onChange={(event) => {
              if (!media.current) return;
              media.current.currentTime = event.currentTarget.valueAsNumber;
              setPosition(media.current.currentTime);
            }}
          />
          <span data-testid="audio-duration" className={styles.durationText}>
            {formatDuration(position * 1000)} /{total === null ? '—' : formatDuration(Math.round(total) * 1000)}
          </span>
        </div>
        <div className={styles.volumeControl}>
          <button
            type="button"
            className={styles.volumeButton}
            onClick={toggleMute}
            disabled={failed}
            aria-label={muted ? 'Unmute' : 'Mute'}
          >
            {muted ? <ContactIcon name="volumeOff" size={14} /> : <ContactIcon name="volume" size={14} />}
          </button>
          <input
            type="range"
            min={0}
            max={1}
            step={0.1}
            value={muted ? 0 : volume}
            onChange={(event) => setVolumeLevel(parseFloat(event.currentTarget.value))}
            aria-label="Volume"
            disabled={duration === null || failed || muted}
          />
          <button
            type="button"
            className={styles.replay}
            disabled={duration === null || failed}
            onClick={() => {
              const audio = media.current;
              if (!audio) return;
              audio.currentTime = 0;
              setPosition(0);
              if (audio.paused) toggle();
            }}
          >
            Replay
          </button>
        </div>
      </div>
      <audio
        key={attempt}
        ref={media}
        controls
        className={styles.hiddenMedia}
        preload="metadata"
        src={src}
        aria-label="Recording preview playback engine"
        aria-hidden="true"
        tabIndex={-1}
        aria-busy={waiting}
        onPlay={() => setPlaying(true)}
        onPlaying={() => {
          setPlaying(true);
          setWaiting(false);
        }}
        onWaiting={() => setWaiting(true)}
        onCanPlay={() => {
          setWaiting(false);
          const value = media.current?.duration ?? null;
          setDuration(value);
          if (value !== null && Number.isFinite(value) && value > 0) {
            onDurationChange?.(Math.round(value * 1000));
          }
        }}
        onPause={() => {
          setPlaying(false);
          setWaiting(false);
        }}
        onEnded={() => {
          setPlaying(false);
          setWaiting(false);
        }}
        onTimeUpdate={(event) => setPosition(event.currentTarget.currentTime)}
        onDurationChange={(event) => {
          const value = event.currentTarget.duration;
          setDuration(Number.isFinite(value) && value > 0 ? value : null);
          if (Number.isFinite(value) && value > 0) {
            onDurationChange?.(Math.round(value * 1000));
          }
        }}
        onVolumeChange={() => {
          const audio = media.current;
          if (!audio) return;
          const v = audio.volume;
          setVolume(v);
          setMuted(v === 0);
          if (v > 0) setPreviousVolume(v);
        }}
        onError={fail}
      />
      {waiting && <p role="status">Loading audio…</p>}
      {failed && (
        <div className="notice notice-error" role="alert">
          <p>Could not play this recording. Try re-recording.</p>
          <button
            type="button"
            className={styles.replay}
            onClick={() => {
              setFailed(false);
              setPosition(0);
              setDuration(null);
              setAttempt((current) => current + 1);
            }}
          >
            Retry preview
          </button>
        </div>
      )}
    </div>
  );
}

export function AudioLibrary({
  organizationId,
  canCreate,
  canDelete,
  canUpdate,
}: {
  organizationId: string;
  canCreate: boolean;
  canDelete: boolean;
  canUpdate: boolean;
}): React.JSX.Element {
  const [assets, setAssets] = useState<Asset[]>([]);
  const [voices, setVoices] = useState<Voice[]>([]);
  const [ttsAvailable, setTtsAvailable] = useState(false);
  const [storageAvailable, setStorageAvailable] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [speechName, setSpeechName] = useState('');
  const [text, setText] = useState('');
  const [language, setLanguage] = useState('');
  const [voice, setVoice] = useState('');
  const [busy, setBusy] = useState(false);
  const [busyAction, setBusyAction] = useState<'recording' | 'upload' | 'tts' | 'delete' | 'update' | null>(null);
  const [loading, setLoading] = useState(true);
  const [libraryError, setLibraryError] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [recording, setRecording] = useState(false);
  const [requestingMic, setRequestingMic] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [recordedDurationMs, setRecordedDurationMs] = useState(0);
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [recordedUrl, setRecordedUrlState] = useState<string | null>(null);
  const [ttsPreview, setTtsPreview] = useState<{ id: string; name: string } | null>(null);
  const [ttsAttemptFailed, setTtsAttemptFailed] = useState(false);
  const [selectedFile, setSelectedFile] = useState<{ file: File; url: string; key: string } | null>(
    null,
  );
  const [fileTooLong, setFileTooLong] = useState(false);
  const [paused, setPaused] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{ loaded: number; total: number } | null>(null);
  const [savePhase, setSavePhase] = useState<'idle' | 'saving' | 'ready' | 'failed'>('idle');
  const [micStatus, setMicStatus] = useState<'idle' | 'requesting' | 'granted' | 'denied' | 'blocked' | 'device-unavailable' | 'unsupported' | 'insecure'>('idle');
  const [discardConfirmOpen, setDiscardConfirmOpen] = useState(false);
  const [closeConfirmOpen, setCloseConfirmOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [quota, setQuota] = useState<QuotaInfo | null>(null);
  const [assetToDelete, setAssetToDelete] = useState<Asset | null>(null);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [deleteSuccess, setDeleteSuccess] = useState(false);
  const [assetDetailsOpen, setAssetDetailsOpen] = useState<Asset | null>(null);
  const [assetToEdit, setAssetToEdit] = useState<Asset | null>(null);
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editName, setEditName] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editError, setEditError] = useState('');
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [recordModalOpen, setRecordModalOpen] = useState(false);

  const fileInput = useRef<HTMLInputElement>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const timer = useRef<number | null>(null);
  const startedAt = useRef(0);
  const pauseStartedAt = useRef<number | null>(null);
  const keepRecording = useRef(false);
  const recordingKey = useRef<string | null>(null);
  const savingAudio = useRef(false);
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

  const stats = useMemo(() => ({
    total: assets.length,
    ready: assets.length,
    processing: 0,
    failed: 0,
  }), [assets]);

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
    setPaused(false);
    setUploadProgress(null);
    setSavePhase('idle');
    setMicStatus('idle');
    pauseStartedAt.current = null;
    startedAt.current = 0;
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
    setRecordedDurationMs(0);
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
      const [library, quotaInfo] = await Promise.all([
        fetchLibrary(organizationId),
        fetchQuota(organizationId),
      ]);
      if (!mounted.current) return;
      setAssets(library.assets);
      setVoices(library.voiceInfo.voices);
      setTtsAvailable(library.voiceInfo.available);
      setStorageAvailable(library.voiceInfo.storageAvailable);
      setQuota(quotaInfo);
      setLanguage((current) => current || library.voiceInfo.voices[0]?.language || '');
      setVoice((current) => current || library.voiceInfo.voices[0]?.id || '');
    } catch (cause) {
      if (mounted.current) setLibraryError(messageFor(cause));
    } finally {
      if (mounted.current) setLoading(false);
    }
  }

  useEffect(() => {
    let active = true;
    void Promise.all([
      fetchLibrary(organizationId),
      fetchQuota(organizationId),
    ])
      .then(([library, quotaInfo]) => {
        if (!active) return;
        setAssets(library.assets);
        setVoices(library.voiceInfo.voices);
        setTtsAvailable(library.voiceInfo.available);
        setStorageAvailable(library.voiceInfo.storageAvailable);
        setQuota(quotaInfo);
        setLanguage((current) => current || library.voiceInfo.voices[0]?.language || '');
        setVoice((current) => current || library.voiceInfo.voices[0]?.id || '');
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
    if (savingAudio.current) return;
    savingAudio.current = true;
    setBusy(true);
    setBusyAction(fileKey ? 'upload' : 'recording');
    setSavePhase('saving');
    setUploadProgress(null);
    setError('');
    setNotice('');
    try {
      await upload(
        `/organizations/${organizationId}/audio-assets/recordings`,
        blob,
        fileKey ? suggestedName : name.trim() || suggestedName,
        key,
        {
          onProgress: (loaded, total) => {
            setUploadProgress({ loaded, total });
          },
          description: description.trim() || undefined,
        },
      );
      if (!mounted.current) return;
      setSavePhase('ready');
      setUploadProgress(null);
      setNotice(fileKey ? 'Audio saved to this organization.' : 'Recording saved to this organization.');
      if (fileKey) setSelectedFile(null);
      else {
        setName('');
        setDescription('');
        setRecordModalOpen(false);
        releaseRecording();
      }
      await refresh();
    } catch (cause) {
      if (mounted.current) {
        setSavePhase('failed');
        setError(messageFor(cause));
      }
    } finally {
      savingAudio.current = false;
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
    if (recordedBlob) {
      setDiscardConfirmOpen(true);
      return;
    }
    releaseRecording();
    setError('');
    setNotice('Recording discarded. Nothing was saved.');
  }

  function confirmDiscardRecording(): void {
    setDiscardConfirmOpen(false);
    releaseRecording();
    setError('');
    setNotice('Recording discarded. Nothing was saved.');
  }

  function cancelDiscardRecording(): void {
    setDiscardConfirmOpen(false);
  }

  async function startRecording(): Promise<void> {
    setError('');
    setNotice('');
    setSavePhase('idle');
    setUploadProgress(null);
    if (!navigator.mediaDevices?.getUserMedia ||
      typeof navigator.mediaDevices.getUserMedia !== 'function' ||
      typeof MediaRecorder === 'undefined'
    ) {
      setMicStatus('unsupported');
      setError(
        'This browser cannot record microphone audio. Use a current desktop or mobile browser, or choose an audio file instead.',
      );
      return;
    }

    let stream: MediaStream | null = null;
    setMicStatus('requesting');
    setRequestingMic(true);
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (cause: unknown) {
      const domError = cause as DOMException | undefined;
      setRequestingMic(false);
      stream?.getTracks().forEach((track) => track.stop());
      const name = domError?.name;
      let message = 'Microphone access was denied or unavailable. Allow microphone access in your browser settings, then try again, or choose an audio file.';
      if (name === 'NotAllowedError') {
        setMicStatus('denied');
        message =
          'Microphone permission was denied. Allow microphone access in your browser settings or site permissions, then try again, or choose an audio file instead.';
      } else if (name === 'NotFoundError') {
        setMicStatus('device-unavailable');
        message =
          'No microphone device was found. Connect a microphone and try again, or choose an audio file instead.';
      } else if (name === 'NotSupportedError') {
        setMicStatus('unsupported');
        message =
          'Microphone recording is not supported in this browser or security context. Use a secure (HTTPS) connection and a current browser, or choose an audio file instead.';
      } else if (name === 'TypeError' || name === 'SecurityError') {
        setMicStatus('insecure');
        message =
          'Microphone access requires a secure context (HTTPS or localhost). Use a secure connection and try again, or choose an audio file instead.';
      } else {
        setMicStatus('denied');
      }
      if (mounted.current) setError(message);
      return;
    } finally {
      if (mounted.current) setRequestingMic(false);
    }
    if (!stream) {
      setMicStatus('denied');
      setError('Microphone access was denied or unavailable.');
      return;
    }
    if (!mounted.current) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    setMicStatus('granted');

    const mimeType = PREFERRED_RECORDER_TYPES.find((type) => MediaRecorder.isTypeSupported(type));
    if (!mimeType) {
      stream.getTracks().forEach((track) => track.stop());
      setMicStatus('unsupported');
      setError(
        'This browser cannot record a supported audio format. Use a browser that records WebM, Ogg or MP4 audio, or choose a supported audio file.',
      );
      return;
    }

    startedAt.current = Date.now();
    pauseStartedAt.current = null;
    let instance: MediaRecorder;
    try {
      instance = new MediaRecorder(stream, { mimeType });
      instance.start();
    } catch {
      stream.getTracks().forEach((track) => track.stop());
      setMicStatus('denied');
      setError('The microphone could not start recording. Try again or upload an audio file.');
      return;
    }
    chunks.current = [];
    keepRecording.current = false;
    recordingKey.current = crypto.randomUUID();
    setRecordedBlob(null);
    setRecordedUrl(null);
    setRecordedDurationMs(0);
    setPaused(false);

    instance.ondataavailable = (event) => {
      if (event.data.size) chunks.current.push(event.data);
    };
    instance.onerror = () => {
      clearTimer();
      setPaused(false);
      stream.getTracks().forEach((track) => track.stop());
      recorder.current = null;
      setMicStatus('idle');
      if (!mounted.current) return;
      setRecording(false);
      setRecordedBlob(null);
      setError('Recording was interrupted. Start a new recording.');
    };
    instance.onstop = () => {
      clearTimer();
      setPaused(false);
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
      setSavePhase('idle');
      setRecording(false);
    };

    recorder.current = instance;
    setElapsedMs(0);
    clearTimer();
    timer.current = window.setInterval(() => {
      if (!mounted.current || pauseStartedAt.current !== null) return;
      const elapsed = Date.now() - startedAt.current;
      setElapsedMs(Math.min(elapsed, MAX_AUDIO_DURATION_MS));
      setRecordedDurationMs(Math.min(elapsed, MAX_AUDIO_DURATION_MS));
      if (elapsed >= MAX_AUDIO_DURATION_MS) stopRecording();
    }, 250);
    setRecording(true);
  }

  function pauseRecording(): void {
    const instance = recorder.current as PausableRecorder | null;
    if (!instance || instance.state !== 'recording' || paused) return;
    if (typeof instance.pause !== 'function') return;
    try {
      instance.pause();
    } catch {
      return;
    }
    pauseStartedAt.current = Date.now();
    setPaused(true);
  }

  function resumeRecording(): void {
    const instance = recorder.current as PausableRecorder | null;
    if (!instance || !paused) return;
    if (typeof instance.resume !== 'function') return;
    try {
      instance.resume();
    } catch {
      return;
    }
    if (pauseStartedAt.current !== null) {
      startedAt.current += Date.now() - pauseStartedAt.current;
      pauseStartedAt.current = null;
    }
    setPaused(false);
  }

  function stopRecording(): void {
    const instance = recorder.current;
    if (!instance || instance.state === 'inactive') return;
    const elapsed = Math.min(Date.now() - startedAt.current, MAX_AUDIO_DURATION_MS);
    setElapsedMs(elapsed);
    setRecordedDurationMs(elapsed);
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

  async function handleDelete(): Promise<void> {
    if (!assetToDelete) return;
    setBusy(true);
    setBusyAction('delete');
    setError('');
    setNotice('');
    setDeleteError('');
    setDeleteSuccess(false);
    try {
      await deleteAsset(organizationId, assetToDelete.id);
      if (!mounted.current) return;
      setNotice(`"${assetToDelete.name}" deleted.`);
      setDeleteSuccess(true);
      setAssetToDelete(null);
      await refresh();
    } catch (cause) {
      if (mounted.current) {
        setDeleteError(messageFor(cause));
      }
    } finally {
      if (mounted.current) {
        setBusy(false);
        setBusyAction(null);
      }
    }
  }

  function openDeleteConfirm(asset: Asset): void {
    setAssetToDelete(asset);
    setDeleteConfirmOpen(true);
  }

  function openAssetDetails(asset: Asset): void {
    setAssetDetailsOpen(asset);
  }

  function closeAssetDetails(): void {
    setAssetDetailsOpen(null);
  }

  function openUploadModal(): void {
    setSelectedFile(null);
    setError('');
    setFileTooLong(false);
    setUploadModalOpen(true);
  }

  function closeUploadModal(): void {
    setUploadModalOpen(false);
    setSelectedFile(null);
    setError('');
    setFileTooLong(false);
  }

  function openRecordModal(): void {
    setName('');
    setError('');
    setRecordModalOpen(true);
  }

  function closeRecordModal(): void {
    if (recordedBlob) {
      setCloseConfirmOpen(true);
      return;
    }
    releaseRecording();
    setRecordModalOpen(false);
    setError('');
  }

  function confirmCloseRecording(): void {
    setCloseConfirmOpen(false);
    releaseRecording();
    setRecordModalOpen(false);
    setError('');
  }

  function cancelCloseRecording(): void {
    setCloseConfirmOpen(false);
  }

  function openEditModal(asset: Asset): void {
    setAssetToEdit(asset);
    setEditName(asset.name);
    setEditDescription(asset.description || '');
    setError('');
    setEditError('');
    setEditModalOpen(true);
  }

  function closeEditModal(): void {
    setEditModalOpen(false);
    setAssetToEdit(null);
    setEditName('');
    setEditDescription('');
    setEditError('');
    setError('');
  }

  async function handleEdit(): Promise<void> {
    if (!assetToEdit) return;
    setBusy(true);
    setBusyAction('update');
    setError('');
    setNotice('');
    try {
      await updateAsset(organizationId, assetToEdit.id, editName.trim() || undefined, editDescription.trim() || null);
      if (!mounted.current) return;
      setNotice(`"${editName.trim()}" updated.`);
      setAssetToEdit(null);
      setEditModalOpen(false);
      await refresh();
    } catch (cause) {
      if (mounted.current) setEditError(messageFor(cause));
    } finally {
      if (mounted.current) {
        setBusy(false);
        setBusyAction(null);
      }
    }
  }

  const search = query.trim().toLowerCase();
  const visibleAssets = assets.filter(
    (asset) =>
      !search ||
      asset.name.toLowerCase().includes(search) ||
      displayName(asset.name).toLowerCase().includes(search),
  );

  const quotaPercent = quota ? Math.min(100, (quota.currentTotalBytes / quota.maxTotalBytes) * 100) : 0;
  const quotaPercentDisplay = quota ? quotaPercentFormat.format(quotaPercent) : '0.00';
  const quotaWarning = quota && quotaPercent >= 90;
  const quotaCritical = quota && quotaPercent >= 100;

  return (
    <div className={styles.library}>
      {loading && <p role="status" className={styles.loading}>Loading the audio library…</p>}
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

      {!loading && (
        <>
          <div className={styles.statsGrid} role="region" aria-label="Audio library statistics">
            <SectionCard
              title="Total"
              className={styles.statCard}
              description={`${stats.total} asset${stats.total !== 1 ? 's' : ''}`}
            >
              <div className={styles.statValue}>{stats.total}</div>
            </SectionCard>
            <SectionCard
              title="Ready"
              className={styles.statCard}
              description={`${stats.ready} asset${stats.ready !== 1 ? 's' : ''} available`}
            >
              <div className={styles.statValue}>{stats.ready}</div>
            </SectionCard>
            <SectionCard
              title="Storage"
              className={styles.statCard}
              description={quota ? `${formatBytes(quota.currentTotalBytes)} of ${formatBytes(quota.maxTotalBytes)}` : '—'}
            >
              <div className={styles.statValue}>
                {quota ? formatBytes(quota.currentTotalBytes) : '—'}
              </div>
            </SectionCard>
          </div>

          {quota && (
            <SectionCard
              title="Storage quota"
              className={styles.quotaCard}
              description={quotaWarning ? 'Approaching storage limit' : 'Storage capacity'}
            >
              <div className={styles.quotaBar}>
                <div
                  className={`${styles.quotaFill} ${quotaCritical ? styles.quotaCritical : quotaWarning ? styles.quotaWarning : ''}`}
                  style={{ width: `${Math.min(100, quotaPercent)}%` }}
                  role="progressbar"
                  aria-valuenow={Math.round(quotaPercent)}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label={`Storage usage ${quotaPercentDisplay}%`}
                />
              </div>
              <div className={styles.quotaLabels}>
                <span>{formatBytes(quota.currentTotalBytes)} used</span>
                <span>{quotaPercentDisplay}%</span>
                <span>{formatBytes(quota.maxTotalBytes)} total</span>
              </div>
              {quotaCritical && (
                <p className="notice notice-error" role="alert">Storage quota exceeded. Delete assets or contact your administrator.</p>
              )}
              {quotaWarning && !quotaCritical && (
                <p className="notice notice-warning" role="status">Storage usage above 90%.</p>
              )}
            </SectionCard>
          )}

          {!loading && canCreate && (
            <>
              {!storageAvailable && (
                <p className="notice notice-info" role="status">
                  Audio storage is currently unavailable. Contact your workspace administrator if this
                  persists.
                </p>
              )}
              <div className={styles.headerActions}>
                <button
                  type="button"
                  className="button-primary"
                  disabled={busy || !storageAvailable || recording || requestingMic}
                  onClick={openRecordModal}
                >
                  <ContactIcon name="mic" size={16} />
                  Record audio
                </button>
                <button
                  type="button"
                  className="button-primary"
                  disabled={busy || !storageAvailable}
                  onClick={openUploadModal}
                >
                  <ContactIcon name="upload" size={16} aria-hidden="true" />
                  Upload audio
                </button>
              </div>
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
                    <li className={styles.asset} key={asset.id} role="listitem">
                      <div className={styles.assetDetails}>
                        <div className={styles.assetHeader}>
                          <span className={styles.assetIcon}><ContactIcon name="audio" size={16} /></span>
                          <strong title={asset.name}>{displayName(asset.name)}</strong>
                        </div>
                        <div className={styles.metadata}>
                          <span className={styles.sourceBadge}>
                            {asset.source === 'TTS' ? 'Generated speech' : 'Recording or upload'}
                          </span>
                          <span className={styles.formatBadge}>
                            {getMimeTypeLabel(asset.mimeType)}
                          </span>
                          {asset.durationMs != null && (
                            <span className={styles.durationBadge}>
                              {formatDurationMs(asset.durationMs)}
                            </span>
                          )}
                          <span className={styles.sizeBadge}>
                            {formatBytes(parseInt(asset.byteSize, 10))}
                          </span>
                          {asset.createdAt && (
                            <time dateTime={asset.createdAt}>
                              {assetDate.format(new Date(asset.createdAt))}
                            </time>
                          )}
                          <span className={styles.campaignBadge}>
                            {asset.campaignCount} {asset.campaignCount === 1 ? 'campaign' : 'campaigns'}
                          </span>
                        </div>
                      </div>
                      <div className={styles.assetPlayer}>
                        <SavedAudioPlayer
                          organizationId={organizationId}
                          assetId={asset.id}
                          name={displayName(asset.name)}
                          durationMs={asset.durationMs}
                        />
                      </div>
                      <div className={styles.crudRow}>
                        <button
                          type="button"
                          className={styles.actionButton}
                          onClick={() => openAssetDetails(asset)}
                          title="View details"
                        >
                          <ContactIcon name="eye" size={14} />
                          <span>Details</span>
                        </button>
                        {canUpdate && (
                          <button
                            type="button"
                            className={styles.actionButton}
                            onClick={() => openEditModal(asset)}
                            title="Edit audio"
                          >
                            <ContactIcon name="pencil" size={14} />
                            <span>Edit</span>
                          </button>
                        )}
                        <button
                          type="button"
                          className={styles.actionButton}
                          onClick={() => void downloadAudio(organizationId, asset.id, asset.name)}
                          title="Download audio"
                        >
                          <ContactIcon name="download" size={14} />
                          <span>Download</span>
                        </button>
                        {canDelete && asset.campaignCount === 0 ? (
                          <button
                            type="button"
                            className={`${styles.actionButton} ${styles.actionDelete}`}
                            onClick={() => openDeleteConfirm(asset)}
                            title="Delete audio"
                          >
                            <ContactIcon name="trash" size={14} />
                            <span>Delete</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            className={styles.actionButton}
                            disabled
                            title={asset.campaignCount > 0 ? `Used by ${asset.campaignCount} campaign${asset.campaignCount > 1 ? 's' : ''}; cannot delete.` : undefined}
                          >
                            <ContactIcon name="trash" size={14} />
                            <span>Delete</span>
                          </button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </SectionCard>
          )}

          {!loading && canCreate && ttsAvailable && storageAvailable && (
            <SectionCard
              title="Generate speech"
              className={styles.card}
              description="Turn written text into an audio asset."
            >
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
            </SectionCard>
          )}
          {!loading && canCreate && !ttsAvailable && storageAvailable && (
            <SectionCard
              title="Generate speech"
              className={styles.card}
              description="Text-to-speech is currently unavailable. You can still record or upload your own audio."
            >
              <p className="notice notice-info" role="status">
                Text-to-speech is currently unavailable. You can still record or upload your own audio.
              </p>
            </SectionCard>
          )}
        </>
      )}

      {uploadModalOpen && (
        <div className={styles.modalOverlay} onClick={closeUploadModal}>
          <div className={styles.modal} role="dialog" aria-modal="true" aria-labelledby="upload-modal-title" onClick={(e) => e.stopPropagation()}>
            <div className={styles.modalHeader}>
              <h2 id="upload-modal-title" className={styles.modalTitle}>Upload audio</h2>
              <button
                type="button"
                className={styles['audio-icon-button']}
                aria-label="Close"
                onClick={closeUploadModal}
                disabled={busy}
              >
                ×
              </button>
            </div>
            <div className={styles.modalBody}>
              <div className="field">
                <label htmlFor="upload-asset-name">Asset name</label>
                <input
                  id="upload-asset-name"
                  value={selectedFile?.file.name || ''}
                  maxLength={120}
                  disabled={busy || !selectedFile}
                />
              </div>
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
                <ContactIcon name="upload" size={16} />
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
                    {formatBytes(selectedFile.file.size)}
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
                </div>
              )}
              <div className={styles.modalFooter}>
                <button
                  type="button"
                  className="button-secondary"
                  onClick={closeUploadModal}
                  disabled={busy}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={busy || !selectedFile || fileTooLong}
                  onClick={() =>
                    void saveRecording(
                      selectedFile!.file,
                      selectedFile!.file.name,
                      selectedFile!.key,
                    )
                  }
                >
                  {busyAction === 'upload' ? 'Uploading…' : 'Save audio'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {recordModalOpen && (
        <div className={styles.modalOverlay} onClick={closeRecordModal}>
          <div className={styles.modal} role="dialog" aria-modal="true" aria-labelledby="record-modal-title" onClick={(e) => e.stopPropagation()}>
            <div className={styles.modalHeader}>
              <h2 id="record-modal-title" className={styles.modalTitle}>Record audio</h2>
              <button
                type="button"
                className={styles['audio-icon-button']}
                aria-label="Close"
                onClick={closeRecordModal}
                disabled={busy || recording}
              >
                ×
              </button>
            </div>
            <div className={styles.modalBody}>
              {!recordedBlob && micStatus === 'idle' && error && <p role="alert">{error}</p>}
              {micStatus !== 'idle' && micStatus !== 'granted' && micStatus !== 'requesting' && (
                <div className={styles.modalError} role="alert">
                  <ContactIcon name="alert" size={13} />
                  <span>
                    {micStatus === 'denied'
                      ? 'Microphone permission was denied or previously blocked. Allow microphone access in your browser settings, then try again.'
                      : micStatus === 'device-unavailable'
                        ? 'No microphone device was found. Connect a microphone, then try again.'
                        : micStatus === 'unsupported'
                          ? 'Microphone recording is not supported in this browser.'
                          : micStatus === 'insecure'
                            ? 'Microphone access requires a secure connection (HTTPS or localhost).'
                            : 'Microphone access is unavailable. Try again or choose an audio file.'}
                  </span>
                </div>
              )}
              {recording && (
                <div className={`${styles.recording} ${paused ? styles.recordingPaused : styles.recordingActive}`}>
                  <span
                    className={styles.recordingStatus}
                    data-recording-state={paused ? 'paused' : 'recording'}
                    role="status"
                  >
                    {paused ? 'Paused' : 'Recording'}
                  </span>
                  <time aria-label="Elapsed recording time">{formatDuration(elapsedMs)}</time>
                  <MicrophoneLevel recorder={recorder} />
                  <div className={styles.actions}>
                    {typeof (recorder.current as PausableRecorder | null)?.pause === 'function' && !paused ? (
                      <button type="button" className="button-secondary" onClick={pauseRecording}>
                        Pause
                      </button>
                    ) : null}
                    {typeof (recorder.current as PausableRecorder | null)?.resume === 'function' && paused ? (
                      <button type="button" className="button-secondary" onClick={resumeRecording}>
                        Resume
                      </button>
                    ) : null}
                    {!paused && (
                      <>
                        <button className="button-primary" type="button" onClick={stopRecording}>
                          Stop recording
                        </button>
                        <button className="button-secondary" type="button" onClick={discardRecording}>
                          Cancel recording
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )}
              {!recording && !recordedBlob ? (
                <>
                  <div className="field">
                    <label htmlFor="record-asset-name">Recording name</label>
                    <input
                      id="record-asset-name"
                      value={name}
                      maxLength={120}
                      onChange={(event) => setName(event.target.value)}
                      disabled={busy || recording || requestingMic}
                    />
                    <span className="field-hint">
                      Optional for a recording; a timestamped name is used if blank.
                    </span>
                  </div>
                  <div className="field">
                    <label htmlFor="record-asset-description">Description</label>
                    <textarea
                      id="record-asset-description"
                      value={description}
                      maxLength={500}
                      onChange={(event) => setDescription(event.target.value)}
                      disabled={busy || recording || requestingMic}
                      rows={2}
                    />
                    <span className="field-hint" aria-live="polite">
                      {description.length}/500 characters
                    </span>
                  </div>
                  {requestingMic && <p role="status">Waiting for microphone access…</p>}
                  <button
                    type="button"
                    className="button-primary"
                    disabled={busy || !storageAvailable || requestingMic}
                    onClick={() => void startRecording()}
                  >
                    <ContactIcon name="mic" size={16} />
                    Start recording
                  </button>
                  <p className="field-hint">Maximum recording length is five minutes.</p>
                </>
              ) : recordedBlob ? (
                <>
                  <div className={`${styles.recording} ${styles.recordingCaptured}`}>
                    <span
                      className={styles.recordingStatus}
                      data-recording-state="captured"
                      role="status"
                    >
                      Recording captured · {formatDurationMs(recordedDurationMs)}
                    </span>
                    <span className="field-hint">
                      {formatBytes(recordedBlob.size)} · {getMimeTypeLabel(recordedBlob.type)}
                    </span>
                  </div>
                  <div className={styles.preview}>
                    <p className="field-hint">Preview before saving</p>
                    {recordedUrl && (
                      <LocalAudioPlayer
                        src={recordedUrl}
                        name={name.trim() || 'Recording'}
                        onDurationChange={setRecordedDurationMs}
                      />
                    )}
                  </div>
                  <div className="field">
                    <label htmlFor="record-asset-name">Recording name</label>
                    <input
                      id="record-asset-name"
                      value={name}
                      maxLength={120}
                      onChange={(event) => setName(event.target.value)}
                      disabled={busy || recording}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="record-asset-description">Description</label>
                    <textarea
                      id="record-asset-description"
                      value={description}
                      maxLength={500}
                      onChange={(event) => setDescription(event.target.value)}
                      disabled={busy || recording}
                      rows={2}
                    />
                    <span className="field-hint" aria-live="polite">
                      {description.length}/500 characters
                    </span>
                  </div>
                  {error && (
                    <div className={styles.modalError} role="alert">
                      <ContactIcon name="alert" size={13} />
                      <span>{error}</span>
                    </div>
                  )}
                  {quota && (
                    <div className={styles.quotaCard} style={{ marginTop: '0.75rem' }}>
                      <span className="field-hint">Storage quota</span>
                      <div className={styles.quotaBar}>
                        <div
                          className={`${styles.quotaFill} ${quotaPercent >= 100 ? styles.quotaCritical : quotaPercent >= 90 ? styles.quotaWarning : ''}`}
                          style={{ width: `${Math.min(100, quotaPercent)}%` }}
                          role="progressbar"
                          aria-valuenow={Math.round(quotaPercent)}
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-label={`Storage usage ${quotaPercentDisplay}%`}
                        />
                      </div>
                      <div className={styles.quotaLabels}>
                        <span>{formatBytes(quota.currentTotalBytes)} used</span>
                        <span>{quotaPercentDisplay}%</span>
                        <span>{formatBytes(quota.maxTotalBytes)} total</span>
                      </div>
                    </div>
                  )}
                  {uploadProgress && (
                    <>
                      <div className={styles.quotaBar} style={{ marginTop: '0.5rem' }}>
                        <div
                          className={styles.quotaFill}
                          style={{ width: `${Math.min(100, (uploadProgress.loaded / uploadProgress.total) * 100)}%` }}
                          role="progressbar"
                          aria-valuenow={Math.min(100, (uploadProgress.loaded / uploadProgress.total) * 100)}
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-label={`Upload ${Math.min(100, (uploadProgress.loaded / uploadProgress.total) * 100)}%`}
                        />
                      </div>
                      <p className="field-hint" style={{ marginTop: '0.25rem' }}>
                        Uploading {Math.min(100, (uploadProgress.loaded / uploadProgress.total) * 100).toFixed(0)}%…
                      </p>
                    </>
                  )}
                  <div className={styles.actions}>
                    <button
                      className="button-primary"
                      type="button"
                      disabled={busy || !recordedBlob}
                      onClick={() =>
                        void saveRecording(
                          recordedBlob!,
                          name.trim() || `Recording ${new Date().toISOString()}`,
                          undefined,
                        )
                      }
                    >
                      {savePhase === 'failed' ? 'Retry save' : busy ? 'Saving…' : 'Save recording'}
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
                  </div>
                  {savePhase === 'saving' && (
                    <p className={styles.saveStatus} data-recording-state="saving" role="status">
                      Saving recording… Keep this window open.
                    </p>
                  )}
                  {savePhase === 'failed' && (
                    <p className={styles.saveError} data-recording-state="error" role="alert">
                      Save failed. The recording is preserved; retry Save or re-record.
                    </p>
                  )}
                  {savePhase === 'ready' && (
                    <p className={styles.saveSuccess} data-recording-state="success" role="status">
                      Recording saved to this organization.
                    </p>
                  )}
                  <p className="field-hint">Maximum recording length is five minutes.</p>
                </>
              ) : null}
            </div>
            <div className={styles.modalFooter}>
              <button
                type="button"
                className="button-secondary"
                onClick={closeRecordModal}
                disabled={busy || recording}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {discardConfirmOpen && recordedBlob && (
        <div className={styles.modalOverlay} onClick={() => { setDiscardConfirmOpen(false); }}>
          <div className={styles.modal} role="dialog" aria-modal="true" aria-labelledby="discard-confirm-title" onClick={(e) => e.stopPropagation()}>
            <div className={styles.modalHeader}>
              <h2 id="discard-confirm-title" className={styles.modalTitle}>Discard recording</h2>
              <button
                type="button"
                className={styles['audio-icon-button']}
                aria-label="Close discard confirmation"
                onClick={cancelDiscardRecording}
                disabled={busy}
              >
                <ContactIcon name="x" size={14} />
              </button>
            </div>
            <div className={styles.modalBody}>
              <div className={styles.deleteConfirmIcon} aria-hidden="true">
                <ContactIcon name="alert" size={24} />
              </div>
              <p className={styles.modalText}>
                You have an unsaved recording. Discard it?
              </p>
              <p className={styles.modalText}>
                The recording will not be saved and cannot be recovered.
              </p>
            </div>
            <div className={styles.modalActions}>
              <button
                type="button"
                className="button-secondary"
                onClick={cancelDiscardRecording}
                disabled={busy}
              >
                Keep recording
              </button>
              <button
                type="button"
                className="button-primary is-danger"
                onClick={confirmDiscardRecording}
                disabled={busy}
              >
                Discard
              </button>
            </div>
          </div>
        </div>
      )}

      {closeConfirmOpen && recordedBlob && (
        <div className={styles.modalOverlay} onClick={() => { setCloseConfirmOpen(false); }}>
          <div className={styles.modal} role="dialog" aria-modal="true" aria-labelledby="close-confirm-title" onClick={(e) => e.stopPropagation()}>
            <div className={styles.modalHeader}>
              <h2 id="close-confirm-title" className={styles.modalTitle}>Close recording modal</h2>
              <button
                type="button"
                className={styles['audio-icon-button']}
                aria-label="Close close confirmation"
                onClick={cancelCloseRecording}
                disabled={busy}
              >
                <ContactIcon name="x" size={14} />
              </button>
            </div>
            <div className={styles.modalBody}>
              <div className={styles.deleteConfirmIcon} aria-hidden="true">
                <ContactIcon name="alert" size={24} />
              </div>
              <p className={styles.modalText}>
                You have an unsaved recording. Close the modal anyway?
              </p>
              <p className={styles.modalText}>
                The recording will not be saved and cannot be recovered.
              </p>
            </div>
            <div className={styles.modalActions}>
              <button
                type="button"
                className="button-secondary"
                onClick={cancelCloseRecording}
                disabled={busy}
              >
                Keep recording
              </button>
              <button
                type="button"
                className="button-primary is-danger"
                onClick={confirmCloseRecording}
                disabled={busy}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {deleteConfirmOpen && assetToDelete && (
        <div className={styles.modalOverlay} onClick={() => { if (!busy) { setDeleteConfirmOpen(false); setAssetToDelete(null); setDeleteError(''); setDeleteSuccess(false); } }}>
          <div className={styles.modal} role="dialog" aria-modal="true" aria-labelledby="delete-confirm-title" onClick={(e) => e.stopPropagation()}>
            <div className={styles.modalHeader}>
              <h2 id="delete-confirm-title" className={styles.modalTitle}>Delete audio</h2>
              <button
                type="button"
                className={styles['audio-icon-button']}
                aria-label="Close delete confirmation"
                onClick={() => { setDeleteConfirmOpen(false); setAssetToDelete(null); setDeleteError(''); setDeleteSuccess(false); }}
                disabled={busy}
              >
                <ContactIcon name="x" size={14} />
              </button>
            </div>
            <div className={styles.modalBody}>
              {!deleteSuccess && (
                <>
                  <div className={styles.deleteConfirmIcon} aria-hidden="true">
                    <ContactIcon name="alert" size={24} />
                  </div>
                  <p className={styles.modalText}>
                    Are you sure you want to delete <strong>&quot;{assetToDelete.name}&quot;</strong>?
                  </p>
                  <p className={styles.modalText}>
                    This cannot be undone. The audio will be removed from your workspace.
                  </p>
                  {assetToDelete.campaignCount > 0 && (
                    <div className={styles.modalWarning}>
                      <ContactIcon name="alert" size={13} />
                      <span>
                        This audio is used by {assetToDelete.campaignCount} campaign{assetToDelete.campaignCount > 1 ? 's' : ''} and cannot be deleted. Remove it from those campaigns first.
                      </span>
                    </div>
                  )}
                  <div className={styles.deleteConfirmMeta}>
                    <span className={styles.metaLabel}>File size</span>
                    <span className={styles.metaValue}>{formatBytes(parseInt(assetToDelete.byteSize, 10))}</span>
                  </div>
                  {deleteError && (
                    <div className={styles.modalError} role="alert">
                      <ContactIcon name="alert" size={13} />
                      <span>{deleteError}</span>
                    </div>
                  )}
                </>
              )}
              {deleteSuccess && (
                <>
                  <div className={styles.deleteConfirmIcon} aria-hidden="true">
                    <ContactIcon name="check" size={24} />
                  </div>
                  <p className={styles.modalText}>
                    <strong>&quot;{assetToDelete.name}&quot;</strong> has been deleted.
                  </p>
                  <p className={styles.modalText}>
                    Refresh the library to confirm removal.
                  </p>
                </>
              )}
            </div>
            <div className={styles.modalActions}>
              {deleteSuccess ? (
                <button
                  type="button"
                  className="button-primary"
                  onClick={() => { setDeleteConfirmOpen(false); setAssetToDelete(null); setDeleteSuccess(false); setDeleteError(''); }}
                  disabled={busy}
                >
                  Close
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    className="button-secondary"
                    onClick={() => { setDeleteConfirmOpen(false); setAssetToDelete(null); setDeleteError(''); setDeleteSuccess(false); }}
                    disabled={busy}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="button-primary is-danger"
                    onClick={handleDelete}
                    disabled={busy || assetToDelete.campaignCount > 0}
                  >
                    {busyAction === 'delete' ? 'Deleting…' : 'Delete'}
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {assetDetailsOpen && (
        <div className={styles.modalOverlay} onClick={closeAssetDetails}>
          <div className={styles.modal} role="dialog" aria-modal="true" aria-labelledby="asset-details-title" onClick={(e) => e.stopPropagation()}>
            <div className={styles.modalHeader}>
              <h2 id="asset-details-title" className={styles.modalTitle}>{displayName(assetDetailsOpen.name)}</h2>
              <button
                type="button"
                className={styles['audio-icon-button']}
                aria-label="Close details"
                onClick={closeAssetDetails}
              >
                ×
              </button>
            </div>
            <div className={styles.modalBody}>
              <div className={styles.detailsGrid}>
                <div className={styles.detailRow}>
                  <span className={styles.detailLabel}>Name</span>
                  <span className={styles.detailValue}>{assetDetailsOpen.name}</span>
                </div>
                {assetDetailsOpen.description && (
                  <div className={styles.detailRow}>
                    <span className={styles.detailLabel}>Description</span>
                    <span className={styles.detailValue}>{assetDetailsOpen.description}</span>
                  </div>
                )}
                <div className={styles.detailRow}>
                  <span className={styles.detailLabel}>Source</span>
                  <span className={styles.detailValue}>
                    {assetDetailsOpen.source === 'TTS' ? 'Generated speech' : 'Recording or upload'}
                  </span>
                </div>
                <div className={styles.detailRow}>
                  <span className={styles.detailLabel}>Format</span>
                  <span className={styles.detailValue}>{getMimeTypeLabel(assetDetailsOpen.mimeType)}</span>
                </div>
                <div className={styles.detailRow}>
                  <span className={styles.detailLabel}>File size</span>
                  <span className={styles.detailValue}>{formatBytes(parseInt(assetDetailsOpen.byteSize, 10))}</span>
                </div>
                <div className={styles.detailRow}>
                  <span className={styles.detailLabel}>Duration</span>
                  <span className={styles.detailValue}>{formatDurationMs(assetDetailsOpen.durationMs)}</span>
                </div>
                <div className={styles.detailRow}>
                  <span className={styles.detailLabel}>Created</span>
                  <span className={styles.detailValue}>
                    {assetDetailsOpen.createdAt && assetDate.format(new Date(assetDetailsOpen.createdAt))}
                  </span>
                </div>
                <div className={styles.detailRow}>
                  <span className={styles.detailLabel}>Campaign usage</span>
                  <span className={styles.detailValue}>
                    {assetDetailsOpen.campaignCount} {assetDetailsOpen.campaignCount === 1 ? 'campaign' : 'campaigns'}
                  </span>
                </div>
              </div>
              <div className={styles.detailsPlayer}>
                <SavedAudioPlayer
                  organizationId={organizationId}
                  assetId={assetDetailsOpen.id}
                  name={displayName(assetDetailsOpen.name)}
                  durationMs={assetDetailsOpen.durationMs}
                />
              </div>
            </div>
            <div className={styles.modalFooter}>
              <button
                type="button"
                className="button-secondary"
                onClick={closeAssetDetails}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {editModalOpen && assetToEdit && (
        <div className={styles.modalOverlay} onClick={closeEditModal}>
          <div className={styles.modal} role="dialog" aria-modal="true" aria-labelledby="edit-modal-title" onClick={(e) => e.stopPropagation()}>
            <div className={styles.modalHeader}>
              <h2 id="edit-modal-title" className={styles.modalTitle}>Edit audio</h2>
              <button
                type="button"
                className={styles['audio-icon-button']}
                aria-label="Close"
                onClick={closeEditModal}
                disabled={busy}
              >
                ×
              </button>
            </div>
            <div className={styles.modalBody}>
              {editError && (
                <div className={styles.modalError} role="alert">
                  <ContactIcon name="alert" size={13} />
                  <span>{editError}</span>
                </div>
              )}
              <div className="field">
                <label htmlFor="edit-asset-name">Audio name</label>
                <input
                  id="edit-asset-name"
                  value={editName}
                  maxLength={120}
                  onChange={(event) => setEditName(event.target.value)}
                  disabled={busy}
                  autoFocus
                />
              </div>
              <div className="field">
                <label htmlFor="edit-asset-description">Description</label>
                <textarea
                  id="edit-asset-description"
                  value={editDescription}
                  maxLength={500}
                  onChange={(event) => setEditDescription(event.target.value)}
                  disabled={busy}
                  rows={3}
                />
                <span className="field-hint" aria-live="polite">
                  {editDescription.length}/500 characters
                </span>
              </div>
              <div className={styles.detailsPlayer}>
                <SavedAudioPlayer
                  organizationId={organizationId}
                  assetId={assetToEdit.id}
                  name={displayName(assetToEdit.name)}
                  durationMs={assetToEdit.durationMs}
                />
              </div>
              <div className={styles.detailRow}>
                <span className={styles.detailLabel}>Source</span>
                <span className={styles.detailValue}>
                  {assetToEdit.source === 'TTS' ? 'Generated speech' : 'Recording or upload'}
                </span>
              </div>
              <div className={styles.detailRow}>
                <span className={styles.detailLabel}>Format</span>
                <span className={styles.detailValue}>{getMimeTypeLabel(assetToEdit.mimeType)}</span>
              </div>
              <div className={styles.detailRow}>
                <span className={styles.detailLabel}>File size</span>
                <span className={styles.detailValue}>{formatBytes(parseInt(assetToEdit.byteSize, 10))}</span>
              </div>
              <div className={styles.detailRow}>
                <span className={styles.detailLabel}>Duration</span>
                <span className={styles.detailValue}>{formatDurationMs(assetToEdit.durationMs)}</span>
              </div>
              <div className={styles.detailRow}>
                <span className={styles.detailLabel}>Created</span>
                <span className={styles.detailValue}>
                  {assetToEdit.createdAt && assetDate.format(new Date(assetToEdit.createdAt))}
                </span>
              </div>
              {assetToEdit.campaignCount > 0 && (
                <div className={styles.detailRow}>
                  <span className={styles.detailLabel}>Campaign usage</span>
                  <span className={styles.detailValue}>
                    {assetToEdit.campaignCount} {assetToEdit.campaignCount === 1 ? 'campaign' : 'campaigns'}
                  </span>
                </div>
              )}
            </div>
            <div className={styles.modalFooter}>
              <button
                type="button"
                className="button-secondary"
                onClick={closeEditModal}
                disabled={busy}
              >
                Cancel
              </button>
              <button
                type="button"
                className="button-primary"
                onClick={handleEdit}
                disabled={busy || !editName.trim()}
              >
                {busyAction === 'update' ? 'Saving…' : 'Save changes'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
