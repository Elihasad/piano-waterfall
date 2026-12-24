import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Expand,
  Hand,
  Layers,
  Loader2,
  Minimize,
  Pause,
  Play,
  RotateCcw,
  SkipBack,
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
  onStepMeasure?: (delta: -1 | 1) => void;
  onRestart?: () => void;
  onUserNotePlayed?: () => void;
  onSnapshotTick: (snapshot: PlaybackSnapshot) => void;
}

const ASPECT_16_9 = 16 / 9;

/**
 * Computes exact 16:9 CSS box + Retina WebGL pixel buffer dimensions so OpenPiano's
 * 16:9 camera & baked Blender plates NEVER stretch vertically on portrait phones or ultrawide screens.
 */
function computeStage16x9Box(
  containerW: number,
  containerH: number,
  fillMode: 'fit' | 'cover',
): { cssW: number; cssH: number; renderW: number; renderH: number } {
  const safeW = Math.max(1, containerW);
  const safeH = Math.max(1, containerH);
  const containerAspect = safeW / safeH;

  let cssW: number;
  let cssH: number;

  if (fillMode === 'fit') {
    if (containerAspect > ASPECT_16_9) {
      cssH = safeH;
      cssW = cssH * ASPECT_16_9;
    } else {
      cssW = safeW;
      cssH = cssW / ASPECT_16_9;
    }
  } else {
    if (containerAspect > ASPECT_16_9) {
      cssW = safeW;
      cssH = cssW / ASPECT_16_9;
    } else {
      cssH = safeH;
      cssW = cssH * ASPECT_16_9;
    }
  }

  const dpr = Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 1.75);
  const isSmallScreen = Math.min(safeW, safeH) < 768;
  const maxRenderW = isSmallScreen ? 1280 : 1920;

  let renderW = Math.round(Math.min(maxRenderW, Math.max(640, cssW * dpr)));
  let renderH = Math.round(renderW / ASPECT_16_9);
  // Keep even pixel dimensions for crisp WebGL2 MSAA & Video encoding
  renderW = renderW - (renderW % 2);
  renderH = renderH - (renderH % 2);

  return {
    cssW: Math.round(cssW),
    cssH: Math.round(cssH),
    renderW: Math.max(320, renderW),
    renderH: Math.max(180, renderH),
  };
}

/**
 * Photorealistic 3D Open-Front Concert Upright Piano Stage powered by
 * OpenPiano's MIT WebGL2 engine (`@openpiano/stage`, `@openpiano/motion`, `@openpiano/fingering`)
 * and Blender Studio CC0 realistic human hand rig, synced 60fps to Piano Waterfall's clock.
 * Strictly preserves 16:9 aspect ratio on every screen (Portrait Phone Concert Card + Landscape Full-Bleed).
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
  onStepMeasure,
  onRestart,
  onSnapshotTick,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const stageBoxRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<Stage | null>(null);

  const [containerSize, setContainerSize] = useState({ width: 800, height: 450 });
  const [portraitFillMode, setPortraitFillMode] = useState<'fit' | 'cover'>('fit');
  const [stageLoading, setStageLoading] = useState(true);
  const [webglError, setWebglError] = useState<string | null>(null);
  const [cameraMenuOpen, setCameraMenuOpen] = useState(false);
  const [isPlayingUi, setIsPlayingUi] = useState(() => clock.getVisualState().isPlaying);
  const [recentJudgment, setRecentJudgment] = useState<'perfect' | 'good' | 'miss' | null>(null);
  const [dismissedSummary, setDismissedSummary] = useState(false);

  const isVi = language === 'vi';
  const isPortrait = containerSize.height > containerSize.width * 1.05;
  const effectiveFillMode: 'fit' | 'cover' = isPortrait ? portraitFillMode : 'cover';

  const normalizedView = normalizeOpenPianoView(cameraPreset);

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

  // Observe container dimensions
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setContainerSize({ width: Math.floor(rect.width), height: Math.floor(rect.height) });
      }
    };
    measure();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);

  // Exact 16:9 stage box geometry (zero stretch on portrait phones!)
  const stageBox = useMemo(() => {
    // On portrait in Fit mode, reserve clean studio dock area below the 16:9 piano
    const availH =
      isPortrait && effectiveFillMode === 'fit'
        ? Math.max(200, Math.round(containerSize.width / ASPECT_16_9))
        : containerSize.height;
    return computeStage16x9Box(containerSize.width, availH, effectiveFillMode);
  }, [containerSize.width, containerSize.height, isPortrait, effectiveFillMode]);

  // Keep WebGL2 stage buffer strictly synced to our exact 16:9 render dimensions
  useEffect(() => {
    stageRef.current?.size(stageBox.renderW, stageBox.renderH);
  }, [stageBox.renderW, stageBox.renderH]);

  const plannedPerformance = useMemo(
    () =>
      buildOpenPianoPerformance(song, handSplitMode, perfKey.transpose, {
        left: { audio: true, visual: perfKey.leftVisual },
        right: { audio: true, visual: perfKey.rightVisual },
      }),
    [song, handSplitMode, perfKey.transpose, perfKey.leftVisual, perfKey.rightVisual],
  );

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    stage.setNotes(plannedPerformance, 420);
  }, [plannedPerformance]);

  useEffect(() => {
    stageRef.current?.showHands(show3dHands);
  }, [show3dHands]);

  // Mount OpenPiano photorealistic WebGL2 stage + 60fps loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let cancelled = false;
    let rafId = 0;
    let bgTimer = 0;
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

        const rect = containerRef.current?.getBoundingClientRect();
        const box = computeStage16x9Box(
          rect?.width || 800,
          rect?.height || 450,
          rect && rect.height > rect.width * 1.05 ? 'fit' : 'cover',
        );
        stage.size(box.renderW, box.renderH);
        stage.showHands(latestRef.current.show3dHands);
        stage.setNotes(plannedPerformance);
        setStageLoading(false);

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
            setIsPlayingUi(snap.isPlaying);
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

          if ((snap.isPlaying && now - lastUiReport > 100) || wasPlaying !== snap.isPlaying) {
            lastUiReport = now;
            setIsPlayingUi(snap.isPlaying);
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
      if (mountedStage) mountedStage.dispose();
      stageRef.current = null;
    };
  }, [clock]);

  const currentCamMeta =
    OPENPIANO_CAMERA_OPTIONS.find((c) => c.id === normalizedView) ?? OPENPIANO_CAMERA_OPTIONS[0];

  const totalJudged = score ? score.perfect + score.good + score.miss : 0;
  const stars =
    score && score.accuracyPct >= 90 ? 3 : score && score.accuracyPct >= 72 ? 2 : 1;

  const showPortraitConcertDeck = isPortrait && effectiveFillMode === 'fit';

  return (
    <div
      ref={containerRef}
      aria-label="3D Concert Piano Stage"
      className="relative flex-1 flex flex-col w-full h-full overflow-hidden bg-[#08080b] select-none"
    >
      {/* Strictly 16:9 Stage Frame (NEVER stretches vertically!) */}
      <div
        ref={stageBoxRef}
        className={`relative w-full overflow-hidden flex items-center justify-center bg-black ${
          showPortraitConcertDeck ? 'shrink-0' : 'flex-1'
        }`}
        style={
          showPortraitConcertDeck
            ? { height: `${Math.min(Math.round(containerSize.height * 0.56), stageBox.cssH)}px` }
            : undefined
        }
      >
        <canvas
          ref={canvasRef}
          onClick={() => {
            if (cameraMenuOpen) {
              setCameraMenuOpen(false);
              return;
            }
            onTogglePlay?.();
          }}
          style={{
            width: `${stageBox.cssW}px`,
            height: `${stageBox.cssH}px`,
          }}
          className="block shrink-0 cursor-pointer"
        />

        {/* Subtle warm bottom vignette seam into portrait deck */}
        {showPortraitConcertDeck && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-[#08080b] to-transparent" />
        )}

        {/* Cinematic 21:9 Letterbox Bars */}
        {cinematic && (
          <>
            <div className="pointer-events-none absolute top-0 left-0 right-0 h-[9%] bg-black z-10" />
            <div className="pointer-events-none absolute bottom-0 left-0 right-0 h-[9%] bg-black z-10" />
          </>
        )}

        {/* Preparing Piano Pill */}
        {stageLoading && !webglError && (
          <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-black/75 backdrop-blur-sm">
            <div className="px-4 py-2 rounded-full bg-[#141210]/95 border border-amber-200/25 text-amber-100 text-xs font-medium inline-flex items-center gap-2 shadow-2xl">
              <Loader2 className="w-4 h-4 animate-spin text-amber-300" />
              <span>
                {isVi ? 'Đang dựng sân khấu Piano 3D...' : 'Preparing the concert piano...'}
              </span>
            </div>
          </div>
        )}

        {/* Portrait Fit/Cover Quick Toggle Badge on Stage Corner */}
        {isPortrait && !stageLoading && (
          <button
            type="button"
            onClick={() => setPortraitFillMode((m) => (m === 'fit' ? 'cover' : 'fit'))}
            aria-label={isVi ? 'Chuyển khung hình Fit / Đầy màn' : 'Toggle Fit / Fill'}
            className="absolute top-2.5 right-2.5 z-20 inline-flex items-center gap-1 px-2.5 h-7 rounded-full bg-black/60 hover:bg-black/80 backdrop-blur border border-white/15 text-[10.5px] font-semibold text-amber-100 shadow"
          >
            {effectiveFillMode === 'fit' ? (
              <>
                <Expand className="w-3 h-3 text-amber-300" />
                <span>{isVi ? 'Phóng đầy' : 'Fill'}</span>
              </>
            ) : (
              <>
                <Minimize className="w-3 h-3 text-amber-300" />
                <span>{isVi ? '16:9 Chuẩn' : '16:9 Fit'}</span>
              </>
            )}
          </button>
        )}
      </div>

      {/* Portrait Mobile Concert Control Deck (Zero wasted space, thumb-zone ergonomics!) */}
      {showPortraitConcertDeck ? (
        <div className="flex-1 flex flex-col justify-between px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] bg-gradient-to-b from-[#08080b] via-[#0e0f16] to-[#0a0b10] text-slate-100 overflow-y-auto">
          {/* Piece Title & Composer */}
          <div className="text-center space-y-0.5">
            <h2 className="display-serif text-lg font-semibold text-[#f5efe2] truncate px-2">
              {song.title}
            </h2>
            <p className="text-[11px] uppercase tracking-wider text-amber-200/70 font-medium truncate">
              {song.composer || 'Piano Waterfall Concert'}
            </p>
          </div>

          {/* Primary Thumb-Zone Transport Controls */}
          <div className="flex items-center justify-center gap-4 py-2">
            <button
              type="button"
              onClick={onRestart}
              aria-label={isVi ? 'Phát lại' : 'Restart'}
              className="w-11 h-11 rounded-full bg-white/8 hover:bg-white/15 border border-white/12 flex items-center justify-center text-slate-200 active:scale-95 transition"
            >
              <SkipBack className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => onStepMeasure?.(-1)}
              aria-label={isVi ? 'Lùi ô nhịp' : 'Previous bar'}
              className="w-11 h-11 rounded-full bg-white/8 hover:bg-white/15 border border-white/12 flex items-center justify-center text-slate-200 active:scale-95 transition"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={onTogglePlay}
              aria-label={isPlayingUi ? 'Pause' : 'Play'}
              className="w-14 h-14 rounded-full bg-amber-300/15 hover:bg-amber-300/25 border-2 border-amber-300/80 flex items-center justify-center text-amber-200 shadow-[0_0_24px_rgba(251,191,36,0.2)] active:scale-95 transition"
            >
              {isPlayingUi ? (
                <Pause className="w-6 h-6 fill-current" />
              ) : (
                <Play className="w-6 h-6 fill-current ml-0.5" />
              )}
            </button>
            <button
              type="button"
              onClick={() => onStepMeasure?.(1)}
              aria-label={isVi ? 'Tiến ô nhịp' : 'Next bar'}
              className="w-11 h-11 rounded-full bg-white/8 hover:bg-white/15 border border-white/12 flex items-center justify-center text-slate-200 active:scale-95 transition"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
            {onOpenVideoExport && (
              <button
                type="button"
                onClick={onOpenVideoExport}
                aria-label={isVi ? 'Quay Video' : 'Record Video'}
                className="w-11 h-11 rounded-full bg-rose-600/85 hover:bg-rose-500 border border-rose-400/50 flex items-center justify-center text-white active:scale-95 transition shadow-lg"
              >
                <Video className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* 7 Camera Angle Pills (Clean wrap grid, zero clipping!) */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-center gap-1.5">
              {OPENPIANO_CAMERA_OPTIONS.map((preset) => {
                const active = normalizedView === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => onChangeCameraPreset?.(preset.id)}
                    className={`px-2.5 py-1.5 rounded-full text-[11px] font-semibold border transition active:scale-95 ${
                      active
                        ? 'bg-amber-400/20 border-amber-300/70 text-amber-200'
                        : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'
                    }`}
                  >
                    {isVi ? preset.labelVi : preset.labelEn}
                  </button>
                );
              })}
            </div>

            {/* Secondary Toggles Row */}
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={onToggle3dHands}
                aria-pressed={show3dHands}
                className={`py-2 rounded-xl border text-[11px] font-semibold inline-flex items-center justify-center gap-1.5 transition ${
                  show3dHands
                    ? 'bg-amber-500/20 border-amber-400/50 text-amber-100'
                    : 'bg-white/5 border-white/10 text-slate-400'
                }`}
              >
                <Hand className="w-3.5 h-3.5" />
                <span>{isVi ? 'Tay 3D' : 'Hands'}</span>
              </button>

              <button
                type="button"
                onClick={onToggleCinematic}
                aria-pressed={cinematic}
                className={`py-2 rounded-xl border text-[11px] font-semibold inline-flex items-center justify-center gap-1.5 transition ${
                  cinematic
                    ? 'bg-amber-400/20 border-amber-300/60 text-amber-200'
                    : 'bg-white/5 border-white/10 text-slate-400'
                }`}
              >
                <Clapperboard className="w-3.5 h-3.5" />
                <span>Cinematic</span>
              </button>

              {onSwitchTo2D && (
                <button
                  type="button"
                  onClick={onSwitchTo2D}
                  className="py-2 rounded-xl border border-indigo-400/40 bg-indigo-500/20 text-indigo-200 text-[11px] font-bold inline-flex items-center justify-center gap-1.5"
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span>{isVi ? 'Thác 2D' : '2D View'}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      ) : (
        /* Landscape / Desktop Floating OpenPiano-Style Bottom-Right Controls */
        <div className="absolute bottom-3 right-3 left-3 sm:left-auto z-20 flex flex-wrap items-center justify-end gap-1.5 pointer-events-none">
          <div className="relative pointer-events-auto">
            <button
              type="button"
              onClick={() => setCameraMenuOpen((v) => !v)}
              aria-label={isVi ? 'Chọn góc máy 3D' : '3D Camera Angle'}
              className="inline-flex items-center gap-1.5 px-3 h-8 rounded-full bg-black/65 hover:bg-black/85 backdrop-blur border border-amber-300/35 text-amber-100 text-[11px] font-semibold shadow-lg transition"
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

      {/* Live Accuracy HUD */}
      {score && totalJudged > 0 && (
        <div className="pointer-events-none absolute top-2.5 left-3 z-20 flex items-center gap-2">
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
