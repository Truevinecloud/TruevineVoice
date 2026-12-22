'use client';

import { useCallback, useRef, useState } from 'react';
import { browserApiUrl } from '../../../lib/api-target';
import { ContactIcon } from '../contacts/contact-overlays';
import styles from './audio-library.module.css';

export function formatDuration(milliseconds: number): string {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export function SavedAudioPlayer({
  organizationId,
  assetId,
  name,
  durationMs,
  showNativeControls = true,
}: {
  organizationId: string;
  assetId: string;
  name: string;
  durationMs?: number | null;
  /** Use the custom transport as the only visible player when false. */
  showNativeControls?: boolean;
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
  const src = browserApiUrl(`/organizations/${organizationId}/audio-assets/${assetId}/content`);
  const total = duration ?? (durationMs == null ? null : durationMs / 1000);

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
      if (
        media.current === audio &&
        !(cause instanceof DOMException && cause.name === 'AbortError')
      )
        fail();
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

  const handleNativeVolumeChange = useCallback((): void => {
    const audio = media.current;
    if (!audio) return;
    const v = audio.volume;
    setVolume(v);
    setMuted(v === 0);
    if (v > 0) setPreviousVolume(v);
  }, []);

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
            {formatDuration(position * 1000)} /{' '}
            {total === null ? '—' : formatDuration(Math.round(total) * 1000)}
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
            {muted ? (
              <ContactIcon name="volumeOff" size={14} />
            ) : (
              <ContactIcon name="volume" size={14} />
            )}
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
      {showNativeControls ? (
        <details className={styles.native}>
          <summary>Browser controls and volume</summary>
          <audio
            key={attempt}
            ref={media}
            controls
            preload="none"
            src={src}
            aria-label={`Playback for ${name}`}
            aria-busy={waiting}
            onPlay={() => setPlaying(true)}
            onPlaying={() => {
              setPlaying(true);
              setWaiting(false);
            }}
            onWaiting={() => setWaiting(true)}
            onCanPlay={() => setWaiting(false)}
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
            }}
            onVolumeChange={handleNativeVolumeChange}
            onError={fail}
          />
        </details>
      ) : (
        <audio
          key={attempt}
          className={styles.hiddenMedia}
          ref={media}
          preload="none"
          src={src}
          aria-hidden="true"
          tabIndex={-1}
          onPlay={() => setPlaying(true)}
          onPlaying={() => {
            setPlaying(true);
            setWaiting(false);
          }}
          onWaiting={() => setWaiting(true)}
          onCanPlay={() => setWaiting(false)}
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
          }}
          onVolumeChange={handleNativeVolumeChange}
          onError={fail}
        />
      )}
      {waiting && <p role="status">Loading audio…</p>}
      {failed && (
        <div className="notice notice-error" role="alert">
          <p>
            Could not play this audio. Reset the player and try again. If your session expired, sign
            in again.
          </p>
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
            Reset player
          </button>
        </div>
      )}
    </div>
  );
}
