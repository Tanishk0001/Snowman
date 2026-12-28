import { useCallback, useEffect, useRef, useState } from 'react';
import { Pause, Play, RotateCcw, Volume2, VolumeX } from 'lucide-react';
import { NumericPortraitCanvas } from './components/NumericPortraitCanvas';
import { AUDIO_SRC, TRACK_DURATION } from './lib/numericPortrait';

function formatClock(sec: number): string {
  const clamped = Math.max(0, Math.min(TRACK_DURATION, sec));
  const m = Math.floor(clamped / 60);
  const s = Math.floor(clamped % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export default function App() {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const idleTimerRef = useRef<number | null>(null);

  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [started, setStarted] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [replayToken, setReplayToken] = useState(0);
  const [controlsVisible, setControlsVisible] = useState(true);

  const scheduleHideControls = useCallback(() => {
    if (idleTimerRef.current) {
      window.clearTimeout(idleTimerRef.current);
    }
    setControlsVisible(true);
    idleTimerRef.current = window.setTimeout(() => {
      setControlsVisible(false);
    }, 2800);
  }, []);

  useEffect(() => {
    if (!started) {
      setControlsVisible(true);
      return;
    }
    scheduleHideControls();
    const onMove = () => scheduleHideControls();
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerdown', onMove);
    window.addEventListener('keydown', onMove);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerdown', onMove);
      window.removeEventListener('keydown', onMove);
      if (idleTimerRef.current) window.clearTimeout(idleTimerRef.current);
    };
  }, [started, scheduleHideControls]);

  const startExperience = useCallback(async () => {
    if (!ready) return;
    setStarted(true);
    setPlaying(true);
    setReplayToken((n) => n + 1);
    setCurrentTime(0);

    const audio = audioRef.current;
    if (audio) {
      audio.currentTime = 0;
      audio.muted = muted;
      try {
        await audio.play();
      } catch {
        // Fallback: keep visual running smoothly even if audio play was restricted
      }
    }
  }, [ready, muted]);

  const togglePlay = useCallback(async () => {
    if (!started) {
      await startExperience();
      return;
    }
    const audio = audioRef.current;
    if (playing) {
      setPlaying(false);
      audio?.pause();
    } else {
      if (currentTime >= TRACK_DURATION - 0.15) {
        await startExperience();
        return;
      }
      setPlaying(true);
      if (audio) {
        audio.muted = muted;
        try {
          await audio.play();
        } catch {
          // ignore autoplay error
        }
      }
    }
    scheduleHideControls();
  }, [started, playing, currentTime, muted, startExperience, scheduleHideControls]);

  const handleReplay = useCallback(async () => {
    setStarted(true);
    setPlaying(true);
    setCurrentTime(0);
    setReplayToken((n) => n + 1);
    const audio = audioRef.current;
    if (audio) {
      audio.currentTime = 0;
      audio.muted = muted;
      try {
        await audio.play();
      } catch {
        // ignore autoplay error
      }
    }
    scheduleHideControls();
  }, [muted, scheduleHideControls]);

  const toggleMute = useCallback(() => {
    const next = !muted;
    setMuted(next);
    if (audioRef.current) {
      audioRef.current.muted = next;
    }
    scheduleHideControls();
  }, [muted, scheduleHideControls]);

  const handleScrub = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const next = Number(e.target.value);
      setCurrentTime(next);
      if (audioRef.current) {
        audioRef.current.currentTime = next;
      }
      scheduleHideControls();
    },
    [scheduleHideControls],
  );

  // Keyboard shortcuts (Space = Play/Pause, R = Replay, M = Mute)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'r' || e.key === 'R') {
        handleReplay();
      } else if (e.key === 'm' || e.key === 'M') {
        toggleMute();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [togglePlay, handleReplay, toggleMute]);

  const handleReady = useCallback(() => setReady(true), []);
  const handleError = useCallback((msg: string) => setError(msg), []);
  const handleTimeUpdate = useCallback((sec: number) => setCurrentTime(sec), []);

  const progressPct = Math.min(100, Math.max(0, (currentTime / TRACK_DURATION) * 100));

  return (
    <main className="relative h-screen w-screen overflow-hidden bg-black text-[#f5efe6]">
      <audio
        ref={audioRef}
        src={AUDIO_SRC}
        preload="auto"
        playsInline
        onEnded={() => {
          setPlaying(false);
          setCurrentTime(TRACK_DURATION);
          setControlsVisible(true);
        }}
      />

      <NumericPortraitCanvas
        started={started}
        playing={playing}
        audioRef={audioRef}
        replayToken={replayToken}
        onTimeUpdate={handleTimeUpdate}
        onReady={handleReady}
        onError={handleError}
        onCanvasTap={startExperience}
      />

      {/* Quiet opening overlay — lets browsers unlock Snowman audio cleanly on first tap */}
      {!started && (
        <div
          className="fixed inset-0 z-20 flex flex-col items-center justify-center bg-black/25 transition-opacity duration-500"
          role="dialog"
          aria-label="Start portrait animation with audio"
        >
          {error ? (
            <p className="text-sm text-[#e8dfd2] px-6 text-center">{error}</p>
          ) : (
            <button
              type="button"
              onClick={startExperience}
              disabled={!ready}
              className="group flex flex-col items-center gap-5 cursor-pointer focus-visible:outline-none disabled:opacity-50"
            >
              <span className="flex h-16 w-16 items-center justify-center rounded-full border border-[#f5efe6]/35 bg-black/65 text-[#f5efe6] transition-all duration-200 group-hover:scale-105 group-hover:border-[#f5efe6]/75 group-hover:bg-[#f5efe6]/10 group-focus-visible:ring-2 group-focus-visible:ring-[#f5efe6]/80">
                <Play className="h-6 w-6 translate-x-0.5" strokeWidth={1.5} />
              </span>
              <div className="flex flex-col items-center gap-1.5 text-center">
                <span className="font-[family-name:var(--font-display)] text-2xl tracking-wide text-[#f5efe6]">
                  {ready ? 'Snowman' : 'Loading'}
                </span>
                <span className="text-xs tracking-[0.08em] text-[#b8aea2]">
                  {ready ? 'Tap anywhere to play with sound' : 'Preparing numeric portrait'}
                </span>
              </div>
            </button>
          )}
        </div>
      )}

      {/* Minimal fade-away bottom playback strip (stays out of the way of the artwork) */}
      {started && (
        <div
          className={`fixed inset-x-0 bottom-0 z-10 flex justify-center px-4 pb-5 pt-10 bg-gradient-to-t from-black/80 via-black/30 to-transparent transition-opacity duration-300 ${
            controlsVisible || !playing ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
        >
          <div className="flex w-full max-w-md items-center gap-3 px-4 py-2.5 bg-black/55 backdrop-blur-md border border-white/10 rounded-full">
            <button
              type="button"
              onClick={togglePlay}
              aria-label={playing ? 'Pause' : 'Play'}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#f5efe6] hover:bg-white/10 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f5efe6]/70"
            >
              {playing ? (
                <Pause className="h-4 w-4" strokeWidth={1.75} />
              ) : (
                <Play className="h-4 w-4 translate-x-[1px]" strokeWidth={1.75} />
              )}
            </button>

            <span className="font-[family-name:var(--font-mono)] text-[11px] tabular-nums text-[#c8bfb3] shrink-0 w-8">
              {formatClock(currentTime)}
            </span>

            <div className="relative flex flex-1 items-center">
              <div className="h-[2px] w-full bg-white/15 rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#f5efe6]"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
              <input
                type="range"
                min={0}
                max={TRACK_DURATION}
                step={0.05}
                value={currentTime}
                onChange={handleScrub}
                aria-label="Playback position"
                className="absolute inset-0 h-6 w-full opacity-0 cursor-pointer"
              />
            </div>

            <span className="font-[family-name:var(--font-mono)] text-[11px] tabular-nums text-[#8f867b] shrink-0 w-8 text-right">
              {formatClock(TRACK_DURATION)}
            </span>

            <button
              type="button"
              onClick={handleReplay}
              aria-label="Replay"
              title="Replay"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#d9d0c3] hover:text-[#f5efe6] hover:bg-white/10 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f5efe6]/70"
            >
              <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.75} />
            </button>

            <button
              type="button"
              onClick={toggleMute}
              aria-label={muted ? 'Unmute' : 'Mute'}
              title={muted ? 'Unmute' : 'Mute'}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#d9d0c3] hover:text-[#f5efe6] hover:bg-white/10 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f5efe6]/70"
            >
              {muted ? (
                <VolumeX className="h-4 w-4" strokeWidth={1.75} />
              ) : (
                <Volume2 className="h-4 w-4" strokeWidth={1.75} />
              )}
            </button>
          </div>
        </div>
      )}
    </main>
  );
}
