import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Clapperboard,
  Hand,
  Layers,
  Loader2,
  RotateCcw,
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
import {
  buildOpenPianoPerformance,
  normalizeOpenPianoView,
  OPENPIANO_CAMERA_OPTIONS,
} from '../openpiano/bridge';
import { createStage, type Stage } from '../openpiano/stage';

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
  onTogglePlay?: () => void;
  onRestart?: () => void;
  onUserNotePlayed?: () => void;
  onSnapshotTick: (snapshot: PlaybackSnapshot) => void;
}

/**
 * Photorealistic 3D Open-Front Concert Upright Piano Stage powered by
 * OpenPiano's MIT WebGL2 engine (`@openpiano/stage`, `@openpiano/motion`, `@openpiano/fingering`)
 * and Blender Studio CC0 realistic human hand rig, synced 60fps to Piano Waterfall's clock.
 */
export const PianoStage3D: React.FC<PianoStage3DProps> = ({
  language = 'en',
  song,
  clock,
  handSplitMode = 'auto',
  show3dHands = true,
  cameraPreset = 'auto',
  cinematic = false,
  score,
  isSongFinished = false,
  onChangeCameraPreset,
  onToggle3dHands,
  onToggleCinematic,
  onOpenVideoExport,
  onSwitchTo2D,
  onTogglePlay,
  onRestart,
  onSnapshotTick,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<Stage | null>(null);

  const [stageLoading, setStageLoading] = useState(true);
  const [webglError, setWebglError] = useState<string | null>(null);
  const [cameraMenuOpen, setCameraMenuOpen] = useState(false);
  const [recentJudgment, setRecentJudgment] = useState<'perfect' | 'good' | 'miss' | null>(null);
  const [dismissedSummary, setDismissedSummary] = useState(false);

  const isVi = language === 'vi';
  const normalizedView = normalizeOpenPianoView(cameraPreset);

  // Track hands visual & transpose from clock snapshot so performance updates automatically
  const initialSnap = clock.getSnapshot();
  const [perfKey, setPerfKey] = useState({
    transpose: initialSnap.transpose,
    leftVisual: initialSnap.hands.left.visual,
    rightVisual: initialSnap.hands.right.visual,
  });

  const latestRef = useRef({
    view: normalizedView,
    show3dHands,
    onSnapshotTick,
  });
  latestRef.current = {
    view: normalizedView,
    show3dHands,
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

  // Pre-compute OpenPiano biomechanical two-hand performance for the active song
  const plannedPerformance = useMemo(
    () =>
      buildOpenPianoPerformance(song, handSplitMode, perfKey.transpose, {
        left: { audio: true, visual: perfKey.leftVisual },
        right: { audio: true, visual: perfKey.rightVisual },
      }),
    [song, handSplitMode, perfKey.transpose, perfKey.leftVisual, perfKey.rightVisual],
  );

  // Sync updated song notes into the live OpenPiano stage smoothly
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    stage.setNotes(plannedPerformance, 420);
  }, [plannedPerformance]);

  // Sync hands visibility toggle immediately
  useEffect(() => {
    stageRef.current?.showHands(show3dHands);
  }, [show3dHands]);

  // Mount OpenPiano photorealistic WebGL2 stage + 60fps render loop
  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    let cancelled = false;
    let rafId = 0;
    let bgTimer = 0;
    let ro: ResizeObserver | null = null;
    let mountedStage: Stage | null = null;

    setStageLoading(true);
    setWebglError(null);

    void createStage(canvas)
      .then((stage) => {
        if (cancelled) {
          stage.dispose();
          return;
        }
        mountedStage = stage;
        stageRef.current = stage;

        const rect = container.getBoundingClientRect();
        stage.size(Math.max(1, Math.floor(rect.width)), Math.max(1, Math.floor(rect.height)));
        stage.showHands(latestRef.current.show3dHands);
        stage.setNotes(plannedPerformance);
        setStageLoading(false);

        const handleResize = () => {
          const r = container.getBoundingClientRect();
          if (r.width > 0 && r.height > 0) {
            stage.size(Math.floor(r.width), Math.floor(r.height));
          }
        };

        if (typeof ResizeObserver !== 'undefined') {
          ro = new ResizeObserver(handleResize);
          ro.observe(container);
        } else {
          window.addEventListener('resize', handleResize);
        }

        let lastTs = performance.now();
        let lastUiReport = 0;
        let wasPlaying = clock.getVisualState().isPlaying;

        bgTimer = window.setInterval(() => {
          if (!clock.getVisualState().isPlaying) return;
          const now = performance.now();
          const elapsed = Math.max(0, (now - lastTs) / 1000);
          if (document.hidden || elapsed >= 0.25) {
            lastTs = now;
            const snap = clock.advance(Math.min(elapsed, 2.0));
            wasPlaying = snap.isPlaying;
            latestRef.current.onSnapshotTick(snap);
          }
        }, 200);

        const renderLoop = () => {
          if (cancelled) return;
          const now = performance.now();
          const rawDelta = Math.max(0, (now - lastTs) / 1000);
          lastTs = now;
          const clampedDelta = Math.min(rawDelta, 0.25);

          const snap = clock.advance(clampedDelta);

          // Keep performance planning synced if user toggles hand visibility or transpose
          setPerfKey((prev) =>
            prev.transpose === snap.transpose &&
            prev.leftVisual === snap.hands.left.visual &&
            prev.rightVisual === snap.hands.right.visual
              ? prev
              : {
                  transpose: snap.transpose,
                  leftVisual: snap.hands.left.visual,
                  rightVisual: snap.hands.right.visual,
                },
          );

          stage.frame(Math.max(0, snap.currentTimeSec), latestRef.current.view);

          if ((snap.isPlaying && now - lastUiReport > 100) || (wasPlaying && !snap.isPlaying)) {
            lastUiReport = now;
            latestRef.current.onSnapshotTick(snap);
          }
          wasPlaying = snap.isPlaying;

          rafId = requestAnimationFrame(renderLoop);
        };

        rafId = requestAnimationFrame(renderLoop);
      })
      .catch((err) => {
        if (cancelled) return;
        setStageLoading(false);
        setWebglError(
          err instanceof Error
            ? err.message
            : 'WebGL 2 photorealistic piano stage could not initialize on this device.',
        );
      });

    return () => {
      cancelled = true;
      if (bgTimer) window.clearInterval(bgTimer);
      if (rafId) cancelAnimationFrame(rafId);
      if (ro) ro.disconnect();
      if (mountedStage) {
        mountedStage.dispose();
      }
      stageRef.current = null;
    };
  }, [clock]);

  const currentCamMeta =
    OPENPIANO_CAMERA_OPTIONS.find((c) => c.id === normalizedView) ?? OPENPIANO_CAMERA_OPTIONS[0];

  const totalJudged = score ? score.perfect + score.good + score.miss : 0;
  const stars =
    score && score.accuracyPct >= 90 ? 3 : score && score.accuracyPct >= 72 ? 2 : 1;

  return (
    <div
      ref={containerRef}
      aria-label="3D Concert Piano Stage"
      className="relative flex-1 w-full h-full overflow-hidden bg-black select-none"
    >
      {/* Photorealistic OpenPiano WebGL2 Canvas (click to Play/Pause like openpiano.net) */}
      <canvas
        ref={canvasRef}
        onClick={() => {
          if (cameraMenuOpen) {
            setCameraMenuOpen(false);
            return;
          }
          onTogglePlay?.();
        }}
        className="block w-full h-full cursor-pointer"
      />

      {/* OpenPiano-style Preparing Piano Pill while meshes & studio plate load */}
      {stageLoading && !webglError && (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-black/75 backdrop-blur-sm">
          <div className="px-4 py-2.5 rounded-full bg-[#141210]/90 border border-amber-200/25 text-amber-100 text-xs font-medium inline-flex items-center gap-2.5 shadow-2xl">
            <Loader2 className="w-4 h-4 animate-spin text-amber-300" />
            <span>
              {isVi
                ? 'Đang dựng sân khấu Piano 3D Photorealistic...'
                : 'Preparing the concert piano...'}
            </span>
          </div>
        </div>
      )}

      {/* WebGL2 unavailable fallback */}
      {webglError && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#0a090d] p-4 text-center">
          <div className="max-w-sm rounded-2xl bg-[#181924] border border-white/15 p-5 text-slate-200 space-y-3">
            <div className="text-sm font-bold text-amber-300">
              {isVi ? 'Không thể khởi tạo WebGL2 3D' : 'WebGL2 3D Unavailable'}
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

      {/* OpenPiano-style Cinematic 21:9 Letterbox Bars */}
      {cinematic && (
        <>
          <div className="pointer-events-none absolute top-0 left-0 right-0 h-[9%] bg-black z-10 transition-all" />
          <div className="pointer-events-none absolute bottom-0 left-0 right-0 h-[9%] bg-black z-10 transition-all" />
        </>
      )}

      {/* OpenPiano-Style Floating Bottom-Right Studio Controls */}
      <div className="absolute bottom-2.5 right-2.5 left-2.5 sm:left-auto z-20 flex flex-wrap items-center justify-end gap-1.5 pointer-events-none">
        {/* 7 Studio Camera Angles Popover */}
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
            <div className="absolute right-0 bottom-10 w-44 rounded-xl bg-[#141311]/95 backdrop-blur border border-amber-200/20 shadow-2xl p-1.5 space-y-0.5 text-[11px]">
              {OPENPIANO_CAMERA_OPTIONS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => {
                    onChangeCameraPreset?.(preset.id);
                    setCameraMenuOpen(false);
                  }}
                  className={`w-full text-left px-2.5 py-1.5 rounded-lg font-semibold transition ${
                    normalizedView === preset.id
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

        {/* Toggle Photorealistic 3D Hands */}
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
