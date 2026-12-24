import React, { useEffect, useMemo, useRef, useState } from 'react';
import { RotateCcw, Star, Trophy, X } from 'lucide-react';
import type { NotePlayer } from '../audio/pianoSynth';
import type { PlaybackClock, PlaybackSnapshot, PracticeScoreState } from '../audio/playbackClock';
import { computeSongFingerings } from '../core/fingering';
import { computeAutoKeyRange, MAX_PIANO_MIDI, MIN_PIANO_MIDI } from '../core/noteNames';
import type {
  HandSplitMode,
  KeyboardLabelMode,
  Language,
  NoteColorMode,
  NoteLabelMode,
  Song,
} from '../core/types';
import { buildKeyboardLayout, hitTestKey } from '../renderer/keyboardLayout';
import { renderWaterfallFrame, type Particle } from '../renderer/waterfallRenderer';

interface PianoStageProps {
  language?: Language;
  song: Song;
  clock: PlaybackClock;
  player: NotePlayer;
  transpose: number;
  noteLabelMode: NoteLabelMode;
  showKeyLabels: boolean;
  showFallingNoteLabels?: boolean;
  keyboardLabelMode?: KeyboardLabelMode;
  leftHandColor?: string;
  rightHandColor?: string;
  noteColorMode?: NoteColorMode;
  handSplitMode?: HandSplitMode;
  showFingerings?: boolean;
  effectsEnabled: boolean;
  fullKeyboard: boolean;
  externalPressedMidis: Set<number>;
  score?: PracticeScoreState;
  isSongFinished?: boolean;
  onRestart?: () => void;
  onUserNotePlayed?: () => void;
  onSnapshotTick: (snapshot: PlaybackSnapshot) => void;
}

const LOOK_AHEAD_SEC = 2.8;

export const PianoStage: React.FC<PianoStageProps> = ({
  language = 'en',
  song,
  clock,
  player,
  transpose,
  noteLabelMode,
  showKeyLabels,
  showFallingNoteLabels = true,
  keyboardLabelMode = 'c-only',
  leftHandColor = '#4ade80',
  rightHandColor = '#22d3ee',
  noteColorMode = 'hands',
  handSplitMode = 'auto',
  showFingerings = true,
  effectsEnabled,
  fullKeyboard,
  externalPressedMidis,
  score,
  isSongFinished = false,
  onRestart,
  onUserNotePlayed,
  onSnapshotTick,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const particlesRef = useRef<Particle[]>([]);
  const manualPressedRef = useRef<Set<number>>(new Set());
  const activeKeyPointersRef = useRef<Map<number, number>>(new Map());
  const scrubRef = useRef<{
    active: boolean;
    startY: number;
    startTimeSec: number;
    wasPlaying: boolean;
  }>({ active: false, startY: 0, startTimeSec: 0, wasPlaying: false });

  const [size, setSize] = useState({ width: 800, height: 420 });
  const [recentJudgment, setRecentJudgment] = useState<'perfect' | 'good' | 'miss' | null>(null);
  const [dismissedSummary, setDismissedSummary] = useState(false);
  const isVi = language === 'vi';

  useEffect(() => {
    if (!isSongFinished) {
      setDismissedSummary(false);
    }
  }, [isSongFinished, song.id]);

  useEffect(() => {
    if (!score?.lastJudgment || score.lastJudgmentSeq === 0) {
      setRecentJudgment(null);
      return;
    }
    setRecentJudgment(score.lastJudgment);
    const timer = window.setTimeout(() => setRecentJudgment(null), 850);
    return () => window.clearTimeout(timer);
  }, [score?.lastJudgment, score?.lastJudgmentSeq]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setSize({ width: Math.floor(rect.width), height: Math.floor(rect.height) });
      }
    };
    update();

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(update);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);

  const keyboardHeight = Math.max(50, Math.min(118, Math.floor(size.height * 0.25)));
  const waterfallHeight = Math.max(96, size.height - keyboardHeight);

  const keyRange = useMemo(() => {
    if (fullKeyboard) {
      return { startMidi: MIN_PIANO_MIDI, endMidi: MAX_PIANO_MIDI };
    }
    return computeAutoKeyRange(song.minMidi + transpose, song.maxMidi + transpose);
  }, [fullKeyboard, song.minMidi, song.maxMidi, transpose]);

  const layout = useMemo(
    () => buildKeyboardLayout(keyRange.startMidi, keyRange.endMidi, size.width, keyboardHeight),
    [keyRange.startMidi, keyRange.endMidi, size.width, keyboardHeight],
  );

  const fingerMap = useMemo(
    () => (showFingerings ? computeSongFingerings(song, handSplitMode, transpose) : undefined),
    [showFingerings, song, handSplitMode, transpose],
  );

  useEffect(() => {
    let rafId = 0;
    let lastTs = performance.now();
    let lastUiReport = 0;
    let wasPlaying = clock.getVisualState().isPlaying;

    // Background heartbeat so music continues smoothly when switching browser tabs
    // (skip completely when paused to save mobile CPU & battery!)
    const bgTimer = window.setInterval(() => {
      if (!clock.getVisualState().isPlaying) return;
      const now = performance.now();
      const elapsed = Math.max(0, (now - lastTs) / 1000);
      if (document.hidden || elapsed >= 0.25) {
        lastTs = now;
        const snap = clock.advance(Math.min(elapsed, 2.0));
        wasPlaying = snap.isPlaying;
        onSnapshotTick(snap);
      }
    }, 200);

    const frame = () => {
      const now = performance.now();
      const rawDelta = Math.max(0, (now - lastTs) / 1000);
      lastTs = now;
      const clampedDelta = Math.min(rawDelta, 0.25);

      const snap = clock.advance(clampedDelta);

      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      if (canvas && ctx) {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const targetW = Math.floor(size.width * dpr);
        const targetH = Math.floor(size.height * dpr);
        if (canvas.width !== targetW || canvas.height !== targetH) {
          canvas.width = targetW;
          canvas.height = targetH;
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        const combinedPressed = new Set<number>(manualPressedRef.current);
        for (const m of externalPressedMidis) combinedPressed.add(m);

        renderWaterfallFrame(ctx, {
          song,
          layout,
          width: size.width,
          waterfallHeight,
          keyboardHeight,
          currentTimeSec: snap.currentTimeSec,
          lookAheadSec: LOOK_AHEAD_SEC,
          transpose: snap.transpose,
          hands: snap.hands,
          noteLabelMode,
          showKeyLabels,
          showFallingNoteLabels,
          keyboardLabelMode,
          leftHandColor,
          rightHandColor,
          noteColorMode,
          handSplitMode,
          showFingerings,
          fingerMap,
          countInBeat: snap.countInBeat,
          effectsEnabled,
          loopEnabled: snap.loopEnabled,
          loopStartMeasure: snap.loopStartMeasure,
          loopEndMeasure: snap.loopEndMeasure,
          particles: particlesRef.current,
          manualPressedMidis: combinedPressed,
          waitingMidis: new Set(snap.waitingMidis),
          isPlaying: snap.isPlaying,
        });
      }

      // Only push 10Hz UI ticks while playing or on play->stop transition (eliminates idle React re-renders!)
      if ((snap.isPlaying && now - lastUiReport > 100) || (wasPlaying && !snap.isPlaying)) {
        lastUiReport = now;
        onSnapshotTick(snap);
      }
      wasPlaying = snap.isPlaying;

      rafId = requestAnimationFrame(frame);
    };

    rafId = requestAnimationFrame(frame);
    return () => {
      window.clearInterval(bgTimer);
      cancelAnimationFrame(rafId);
    };
  }, [
    song,
    clock,
    layout,
    size.width,
    size.height,
    waterfallHeight,
    keyboardHeight,
    noteLabelMode,
    showKeyLabels,
    showFallingNoteLabels,
    keyboardLabelMode,
    leftHandColor,
    rightHandColor,
    noteColorMode,
    handSplitMode,
    showFingerings,
    fingerMap,
    effectsEnabled,
    externalPressedMidis,
    onSnapshotTick,
  ]);

  const releaseKeyIfUnheld = (midi: number) => {
    for (const heldMidi of activeKeyPointersRef.current.values()) {
      if (heldMidi === midi) return;
    }
    manualPressedRef.current.delete(midi);
    clock.handleUserNoteOff(midi);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    if (y >= waterfallHeight) {
      const midi = hitTestKey(layout, x, y - waterfallHeight);
      if (midi !== null) {
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // ignore if unsupported in synthetic test events
        }
        activeKeyPointersRef.current.set(e.pointerId, midi);
        manualPressedRef.current.add(midi);
        void player.unlock();
        player.playNote(midi, 1.0, 0.85);
        clock.handleUserNoteOn(midi);
        onUserNotePlayed?.();
        onSnapshotTick(clock.getSnapshot());
      }
      return;
    }

    const snap = clock.getSnapshot();
    scrubRef.current = {
      active: true,
      startY: y,
      startTimeSec: snap.currentTimeSec,
      wasPlaying: snap.isPlaying,
    };
    if (snap.isPlaying) clock.pause();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (activeKeyPointersRef.current.has(e.pointerId)) {
      const rect = e.currentTarget.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const prevMidi = activeKeyPointersRef.current.get(e.pointerId)!;
      const nextMidi = y >= waterfallHeight ? hitTestKey(layout, x, y - waterfallHeight) : null;
      if (nextMidi !== null && nextMidi !== prevMidi) {
        activeKeyPointersRef.current.set(e.pointerId, nextMidi);
        releaseKeyIfUnheld(prevMidi);
        manualPressedRef.current.add(nextMidi);
        player.playNote(nextMidi, 1.0, 0.82);
        clock.handleUserNoteOn(nextMidi);
        onSnapshotTick(clock.getSnapshot());
      }
      return;
    }

    if (!scrubRef.current.active) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const y = e.clientY - rect.top;
    const dy = y - scrubRef.current.startY;
    const pxPerSec = waterfallHeight / LOOK_AHEAD_SEC;
    const nextTime = scrubRef.current.startTimeSec + dy / pxPerSec;
    clock.seek(nextTime);
    onSnapshotTick(clock.getSnapshot());
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (activeKeyPointersRef.current.has(e.pointerId)) {
      const midi = activeKeyPointersRef.current.get(e.pointerId)!;
      activeKeyPointersRef.current.delete(e.pointerId);
      releaseKeyIfUnheld(midi);
      onSnapshotTick(clock.getSnapshot());
      return;
    }

    if (!scrubRef.current.active) return;
    const shouldResume = scrubRef.current.wasPlaying;
    scrubRef.current.active = false;
    if (shouldResume) clock.play();
    onSnapshotTick(clock.getSnapshot());
  };

  const totalJudged = score ? score.perfect + score.good + score.miss : 0;
  const stars =
    score && score.accuracyPct >= 90 ? 3 : score && score.accuracyPct >= 72 ? 2 : 1;

  return (
    <div ref={containerRef} className="relative flex-1 w-full h-full overflow-hidden bg-[#121216]">
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className="block w-full h-full touch-none cursor-ns-resize"
        aria-label="Piano Waterfall Canvas"
      />

      {/* Live Accuracy & Timing Judgment HUD (only visible once user starts playing keys) */}
      {score && totalJudged > 0 && (
        <div className="pointer-events-none absolute top-2.5 right-3 z-20 flex items-center gap-2">
          {recentJudgment && (
            <span
              className={`px-2.5 py-0.5 rounded-full text-[11px] font-extrabold tracking-wide shadow-lg border backdrop-blur ${
                recentJudgment === 'perfect'
                  ? 'bg-emerald-500/25 border-emerald-400/50 text-emerald-300'
                  : recentJudgment === 'good'
                    ? 'bg-sky-500/25 border-sky-400/50 text-sky-300'
                    : 'bg-rose-500/25 border-rose-400/50 text-rose-300'
              }`}
            >
              {recentJudgment === 'perfect'
                ? 'PERFECT'
                : recentJudgment === 'good'
                  ? 'GOOD'
                  : 'MISS'}
            </span>
          )}

          <div className="px-2.5 py-1 rounded-full bg-black/65 border border-white/15 backdrop-blur text-[11px] font-mono font-bold text-slate-100 flex items-center gap-2 shadow-md">
            <span className="text-emerald-300">{score.accuracyPct}%</span>
            {score.combo >= 2 && <span className="text-amber-300">x{score.combo}</span>}
          </div>
        </div>
      )}

      {/* End-of-Song Practice Result Card */}
      {score && isSongFinished && totalJudged >= 3 && !dismissedSummary && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4">
          <div className="w-full max-w-xs rounded-2xl bg-[#181a24] border border-white/15 p-5 text-center text-white shadow-2xl space-y-3.5">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-300">
                <Trophy className="w-4 h-4" />
                {isVi ? 'Hoàn thành lượt tập!' : 'Practice Complete!'}
              </span>
              <button
                type="button"
                onClick={() => setDismissedSummary(true)}
                aria-label="Close summary"
                className="w-7 h-7 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-slate-300"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex items-center justify-center gap-1.5 py-1">
              {[1, 2, 3].map((idx) => (
                <Star
                  key={idx}
                  className={`w-7 h-7 ${
                    idx <= stars ? 'fill-amber-400 text-amber-400' : 'text-slate-600'
                  }`}
                />
              ))}
            </div>

            <div>
              <div className="text-3xl font-extrabold font-mono text-white">
                {score.accuracyPct}%
              </div>
              <div className="text-[11px] text-slate-400">
                {isVi ? `Chuỗi đúng cao nhất: x${score.maxCombo}` : `Best combo: x${score.maxCombo}`}
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2 text-[11px] font-mono bg-black/30 rounded-xl p-2.5 border border-white/10">
              <div>
                <div className="text-emerald-400 font-bold">{score.perfect}</div>
                <div className="text-slate-400 text-[10px]">Perfect</div>
              </div>
              <div>
                <div className="text-sky-400 font-bold">{score.good}</div>
                <div className="text-slate-400 text-[10px]">Good</div>
              </div>
              <div>
                <div className="text-rose-400 font-bold">{score.miss}</div>
                <div className="text-slate-400 text-[10px]">Miss</div>
              </div>
            </div>

            {onRestart && (
              <button
                type="button"
                onClick={() => {
                  setDismissedSummary(false);
                  onRestart();
                }}
                className="w-full py-2 rounded-full bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                {isVi ? 'Tập lại bài này' : 'Practice Again'}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
