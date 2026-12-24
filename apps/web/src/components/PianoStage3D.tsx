import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Clapperboard,
  Hand,
  Layers,
  RotateCcw,
  Sparkles,
  Star,
  Trophy,
  Video,
  X,
} from 'lucide-react';
import type { NotePlayer } from '../audio/pianoSynth';
import type { PlaybackClock, PlaybackSnapshot, PracticeScoreState } from '../audio/playbackClock';
import type {
  Camera3DPreset,
  HandSplitMode,
  Language,
  NoteColorMode,
  Song,
} from '../core/types';
import { PianoStage3DEngine } from '../renderer/pianoStage3dEngine';

export interface PianoStage3DProps {
  language?: Language;
  song: Song;
  clock: PlaybackClock;
  player: NotePlayer;
  leftHandColor?: string;
  rightHandColor?: string;
  noteColorMode?: NoteColorMode;
  handSplitMode?: HandSplitMode;
  show3dHands?: boolean;
  show3dWaterfall?: boolean;
  cameraPreset?: Camera3DPreset;
  cinematic?: boolean;
  externalPressedMidis: Set<number>;
  score?: PracticeScoreState;
  isSongFinished?: boolean;
  onChangeCameraPreset?: (preset: Camera3DPreset) => void;
  onToggle3dHands?: () => void;
  onToggle3dWaterfall?: () => void;
  onToggleCinematic?: () => void;
  onOpenVideoExport?: () => void;
  onSwitchTo2D?: () => void;
  onRestart?: () => void;
  onUserNotePlayed?: () => void;
  onSnapshotTick: (snapshot: PlaybackSnapshot) => void;
}

const CAMERA_PRESETS: ReadonlyArray<{
  id: Camera3DPreset;
  labelEn: string;
  labelVi: string;
}> = [
  { id: 'angle', labelEn: '3/4 Stage', labelVi: 'Góc 3/4' },
  { id: 'auto', labelEn: 'Auto Director', labelVi: 'Auto Đạo diễn' },
  { id: 'overhead', labelEn: 'Overhead', labelVi: 'Từ trên xuống' },
  { id: 'keylevel', labelEn: 'Key Level', labelVi: 'Ngang phím' },
  { id: 'firstperson', labelEn: 'First Person', labelVi: 'Góc người chơi' },
];

export const PianoStage3D: React.FC<PianoStage3DProps> = ({
  language = 'en',
  song,
  clock,
  player,
  leftHandColor = '#4ade80',
  rightHandColor = '#22d3ee',
  noteColorMode = 'hands',
  handSplitMode = 'auto',
  show3dHands = true,
  show3dWaterfall = true,
  cameraPreset = 'angle',
  cinematic = false,
  externalPressedMidis,
  score,
  isSongFinished = false,
  onChangeCameraPreset,
  onToggle3dHands,
  onToggle3dWaterfall,
  onToggleCinematic,
  onOpenVideoExport,
  onSwitchTo2D,
  onRestart,
  onUserNotePlayed,
  onSnapshotTick,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<PianoStage3DEngine | null>(null);
  const manualPressedRef = useRef<Set<number>>(new Set());
  const activeKeyPointersRef = useRef<Map<number, number>>(new Map());
  const orbitDragRef = useRef<{ active: boolean; pointerId: number; lastX: number; lastY: number }>({
    active: false,
    pointerId: -1,
    lastX: 0,
    lastY: 0,
  });

  const [webglError, setWebglError] = useState<string | null>(null);
  const [cameraMenuOpen, setCameraMenuOpen] = useState(false);
  const [recentJudgment, setRecentJudgment] = useState<'perfect' | 'good' | 'miss' | null>(null);
  const [dismissedSummary, setDismissedSummary] = useState(false);
  const isVi = language === 'vi';

  const latestPropsRef = useRef({
    song,
    leftHandColor,
    rightHandColor,
    noteColorMode,
    handSplitMode,
    show3dHands,
    show3dWaterfall,
    cameraPreset,
    externalPressedMidis,
    onSnapshotTick,
  });
  latestPropsRef.current = {
    song,
    leftHandColor,
    rightHandColor,
    noteColorMode,
    handSplitMode,
    show3dHands,
    show3dWaterfall,
    cameraPreset,
    externalPressedMidis,
    onSnapshotTick,
  };

  useEffect(() => {
    if (!isSongFinished) setDismissedSummary(false);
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

  // Reset user orbit offset when switching camera presets
  useEffect(() => {
    engineRef.current?.resetOrbit();
  }, [cameraPreset]);

  // Mount Three.js WebGL2 engine + 60fps animation loop
  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;

    let engine: PianoStage3DEngine | null = null;
    try {
      engine = new PianoStage3DEngine(el);
      engineRef.current = engine;
      setWebglError(null);
    } catch (err) {
      setWebglError(
        err instanceof Error
          ? err.message
          : 'WebGL 3D is not available on this device/browser.',
      );
      return;
    }

    const handleResize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        engine?.resize(Math.floor(rect.width), Math.floor(rect.height));
      }
    };
    handleResize();

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(handleResize);
      ro.observe(el);
    } else {
      window.addEventListener('resize', handleResize);
    }

    let rafId = 0;
    let lastTs = performance.now();
    let lastUiReport = 0;
    let wasPlaying = clock.getVisualState().isPlaying;

    const bgTimer = window.setInterval(() => {
      if (!clock.getVisualState().isPlaying) return;
      const now = performance.now();
      const elapsed = Math.max(0, (now - lastTs) / 1000);
      if (document.hidden || elapsed >= 0.25) {
        lastTs = now;
        const snap = clock.advance(Math.min(elapsed, 2.0));
        wasPlaying = snap.isPlaying;
        latestPropsRef.current.onSnapshotTick(snap);
      }
    }, 200);

    const frame = () => {
      const now = performance.now();
      const rawDelta = Math.max(0, (now - lastTs) / 1000);
      lastTs = now;
      const clampedDelta = Math.min(rawDelta, 0.25);

      const snap = clock.advance(clampedDelta);
      const p = latestPropsRef.current;

      const combinedPressed = new Set<number>(manualPressedRef.current);
      for (const m of p.externalPressedMidis) combinedPressed.add(m);

      engine?.renderFrame({
        song: p.song,
        currentTimeSec: snap.currentTimeSec,
        transpose: snap.transpose,
        hands: snap.hands,
        handSplitMode: p.handSplitMode,
        noteColorMode: p.noteColorMode,
        leftHandColor: p.leftHandColor,
        rightHandColor: p.rightHandColor,
        show3dHands: p.show3dHands,
        show3dWaterfall: p.show3dWaterfall,
        cameraPreset: p.cameraPreset,
        manualPressedMidis: combinedPressed,
        waitingMidis: new Set(snap.waitingMidis),
        isPlaying: snap.isPlaying,
        dtSec: clampedDelta,
      });

      if ((snap.isPlaying && now - lastUiReport > 100) || (wasPlaying && !snap.isPlaying)) {
        lastUiReport = now;
        p.onSnapshotTick(snap);
      }
      wasPlaying = snap.isPlaying;

      rafId = requestAnimationFrame(frame);
    };

    rafId = requestAnimationFrame(frame);

    return () => {
      window.clearInterval(bgTimer);
      cancelAnimationFrame(rafId);
      if (ro) ro.disconnect();
      else window.removeEventListener('resize', handleResize);
      engine?.dispose();
      engineRef.current = null;
    };
  }, [clock]);

  const releaseKeyIfUnheld = (midi: number) => {
    for (const held of activeKeyPointersRef.current.values()) {
      if (held === midi) return;
    }
    manualPressedRef.current.delete(midi);
    clock.handleUserNoteOff(midi);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const engine = engineRef.current;
    if (!engine) return;
    const hitMidi = engine.hitTestKey(e.clientX, e.clientY);

    if (hitMidi !== null) {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      activeKeyPointersRef.current.set(e.pointerId, hitMidi);
      manualPressedRef.current.add(hitMidi);
      void player.unlock();
      player.playNote(hitMidi, 1.0, 0.85);
      clock.handleUserNoteOn(hitMidi);
      onUserNotePlayed?.();
      onSnapshotTick(clock.getSnapshot());
      return;
    }

    // Dragging on studio background gently orbits camera angle
    orbitDragRef.current = {
      active: true,
      pointerId: e.pointerId,
      lastX: e.clientX,
      lastY: e.clientY,
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const engine = engineRef.current;
    if (!engine) return;

    if (activeKeyPointersRef.current.has(e.pointerId)) {
      const prevMidi = activeKeyPointersRef.current.get(e.pointerId)!;
      const nextMidi = engine.hitTestKey(e.clientX, e.clientY);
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

    if (orbitDragRef.current.active && orbitDragRef.current.pointerId === e.pointerId) {
      const dx = e.clientX - orbitDragRef.current.lastX;
      const dy = e.clientY - orbitDragRef.current.lastY;
      orbitDragRef.current.lastX = e.clientX;
      orbitDragRef.current.lastY = e.clientY;
      engine.adjustOrbit(dx, dy);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activeKeyPointersRef.current.has(e.pointerId)) {
      const midi = activeKeyPointersRef.current.get(e.pointerId)!;
      activeKeyPointersRef.current.delete(e.pointerId);
      releaseKeyIfUnheld(midi);
      onSnapshotTick(clock.getSnapshot());
      return;
    }
    if (orbitDragRef.current.pointerId === e.pointerId) {
      orbitDragRef.current.active = false;
    }
  };

  const currentCamMeta =
    CAMERA_PRESETS.find((c) => c.id === cameraPreset) ?? CAMERA_PRESETS[0];

  const totalJudged = score ? score.perfect + score.good + score.miss : 0;
  const stars =
    score && score.accuracyPct >= 90 ? 3 : score && score.accuracyPct >= 72 ? 2 : 1;

  return (
    <div className="relative flex-1 w-full h-full overflow-hidden bg-[#0a090d] select-none">
      {/* Three.js WebGL2 Canvas Mount */}
      <div
        ref={mountRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className="w-full h-full touch-none cursor-grab active:cursor-grabbing"
        aria-label="3D Concert Piano Stage"
      />

      {/* WebGL unavailable fallback */}
      {webglError && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#0a090d] p-4 text-center">
          <div className="max-w-sm rounded-2xl bg-[#181924] border border-white/15 p-5 text-slate-200 space-y-3">
            <div className="text-sm font-bold text-amber-300">
              {isVi ? 'Thiết bị chưa hỗ trợ WebGL 3D' : 'WebGL 3D Unavailable'}
            </div>
            <p className="text-xs text-slate-400">{webglError}</p>
            {onSwitchTo2D && (
              <button
                type="button"
                onClick={onSwitchTo2D}
                className="px-4 py-2 rounded-full bg-indigo-600 text-white text-xs font-bold"
              >
                {isVi ? 'Chuyển về chế độ 2D Waterfall' : 'Switch to 2D Waterfall'}
              </button>
            )}
          </div>
        </div>
      )}

      {/* OpenPiano-inspired Cinematic 21:9 Letterbox Bars */}
      {cinematic && (
        <>
          <div className="pointer-events-none absolute top-0 left-0 right-0 h-[9%] bg-black z-10 transition-all" />
          <div className="pointer-events-none absolute bottom-0 left-0 right-0 h-[9%] bg-black z-10 transition-all" />
        </>
      )}

      {/* OpenPiano-Style Floating Bottom-Right 3D Studio HUD */}
      <div className="absolute bottom-2.5 right-2.5 left-2.5 sm:left-auto z-20 flex flex-wrap items-center justify-end gap-1.5 pointer-events-none">
        {/* Camera Angle Selector */}
        <div className="relative pointer-events-auto">
          <button
            type="button"
            onClick={() => setCameraMenuOpen((v) => !v)}
            aria-label={isVi ? 'Chọn góc máy 3D' : '3D Camera Angle'}
            className="inline-flex items-center gap-1.5 px-2.5 h-8 rounded-full bg-black/65 hover:bg-black/85 backdrop-blur border border-amber-300/35 text-amber-100 text-[11px] font-semibold shadow-lg transition"
          >
            <Camera className="w-3.5 h-3.5 text-amber-300" />
            <span>{isVi ? currentCamMeta.labelVi : currentCamMeta.labelEn}</span>
          </button>

          {cameraMenuOpen && (
            <div className="absolute right-0 bottom-10 w-44 rounded-xl bg-[#14151e]/95 backdrop-blur border border-amber-200/20 shadow-2xl p-1.5 space-y-0.5 text-[11px]">
              {CAMERA_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => {
                    onChangeCameraPreset?.(preset.id);
                    setCameraMenuOpen(false);
                  }}
                  className={`w-full text-left px-2.5 py-1.5 rounded-lg font-semibold transition ${
                    cameraPreset === preset.id
                      ? 'bg-amber-400/20 text-amber-200 border border-amber-300/40'
                      : 'text-slate-200 hover:bg-white/10'
                  }`}
                >
                  {isVi ? preset.labelVi : preset.labelEn}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Toggle 3D Articulated Hands */}
        <button
          type="button"
          onClick={onToggle3dHands}
          aria-pressed={show3dHands}
          className={`pointer-events-auto inline-flex items-center gap-1 px-2.5 h-8 rounded-full backdrop-blur border text-[11px] font-semibold shadow-lg transition ${
            show3dHands
              ? 'bg-amber-500/25 border-amber-400/50 text-amber-100'
              : 'bg-black/60 border-white/15 text-slate-300 hover:bg-black/80'
          }`}
        >
          <Hand className="w-3.5 h-3.5" />
          <span>{isVi ? 'Tay 3D' : 'Hands'}</span>
        </button>

        {/* Toggle 3D Neon Waterfall (Rousseau/SeeMusic vs Pure OpenPiano) */}
        <button
          type="button"
          onClick={onToggle3dWaterfall}
          aria-pressed={show3dWaterfall}
          className={`pointer-events-auto inline-flex items-center gap-1 px-2.5 h-8 rounded-full backdrop-blur border text-[11px] font-semibold shadow-lg transition ${
            show3dWaterfall
              ? 'bg-cyan-500/25 border-cyan-400/50 text-cyan-100'
              : 'bg-black/60 border-white/15 text-slate-300 hover:bg-black/80'
          }`}
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span>{isVi ? 'Thác 3D' : '3D Notes'}</span>
        </button>

        {/* Toggle Cinematic 21:9 Bars */}
        <button
          type="button"
          onClick={onToggleCinematic}
          aria-pressed={cinematic}
          className={`pointer-events-auto inline-flex items-center gap-1 px-2.5 h-8 rounded-full backdrop-blur border text-[11px] font-semibold shadow-lg transition ${
            cinematic
              ? 'bg-amber-400/25 border-amber-300/60 text-amber-200'
              : 'bg-black/60 border-white/15 text-slate-300 hover:bg-black/80'
          }`}
        >
          <Clapperboard className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Cinematic</span>
        </button>

        {/* Quick Record / Export Video Studio */}
        {onOpenVideoExport && (
          <button
            type="button"
            onClick={onOpenVideoExport}
            aria-label={isVi ? 'Quay Video 3D' : 'Record 3D Video'}
            className="pointer-events-auto inline-flex items-center gap-1 px-2.5 h-8 rounded-full bg-rose-600/85 hover:bg-rose-500 backdrop-blur border border-rose-400/50 text-white text-[11px] font-bold shadow-lg transition"
          >
            <Video className="w-3.5 h-3.5" />
            <span>{isVi ? 'Video' : 'Rec'}</span>
          </button>
        )}

        {/* Quick Return to 2D Waterfall */}
        {onSwitchTo2D && (
          <button
            type="button"
            onClick={onSwitchTo2D}
            className="pointer-events-auto inline-flex items-center gap-1 px-2.5 h-8 rounded-full bg-black/65 hover:bg-black/85 backdrop-blur border border-white/20 text-white text-[11px] font-bold shadow-lg transition"
          >
            <Layers className="w-3.5 h-3.5 text-indigo-300" />
            <span>2D</span>
          </button>
        )}
      </div>

      {/* Live Accuracy HUD */}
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
              {recentJudgment.toUpperCase()}
            </span>
          )}
          <div className="px-2.5 py-1 rounded-full bg-black/65 border border-white/15 backdrop-blur text-[11px] font-mono font-bold text-slate-100 flex items-center gap-2 shadow-md">
            <span className="text-emerald-300">{score.accuracyPct}%</span>
            {score.combo >= 2 && <span className="text-amber-300">x{score.combo}</span>}
          </div>
        </div>
      )}

      {/* End-of-Song Summary Card */}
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
            <div className="text-3xl font-extrabold font-mono text-white">
              {score.accuracyPct}%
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

export default PianoStage3D;
