import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Play,
  Pause,
  SkipBack,
  ChevronLeft,
  ChevronRight,
  Repeat,
  Sliders,
  SlidersHorizontal,
  Sparkles,
  Library,
  Settings,
  Volume2,
  VolumeX,
  Eye,
  EyeOff,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  Piano,
  Usb,
  Compass,
  Bell,
  Moon,
  Sun,
  Home,
  Music2,
  Palette,
  Hand as HandIcon,
  Box,
  Wrench,
  Video,
  X,
} from 'lucide-react';
import { t } from '../core/i18n';
import { midiToNoteLabel } from '../core/noteNames';
import type {
  AppSettings,
  HandControlState,
  HandSplitMode,
  KeyboardLabelMode,
  Language,
  NoteColorMode,
  NoteLabelMode,
  PracticeMode,
  Song,
  SoundPreset,
  StageMode,
} from '../core/types';

const COLOR_PRESETS: Array<{ name: string; left: string; right: string }> = [
  { name: 'Classic', left: '#4ade80', right: '#22d3ee' },
  { name: 'Synthesia', left: '#fb923c', right: '#38bdf8' },
  { name: 'Neon', left: '#f472b6', right: '#2dd4bf' },
  { name: 'Royal', left: '#a78bfa', right: '#fbbf24' },
];

interface TopBarProps {
  language: Language;
  song: Song;
  isPlaying: boolean;
  currentTimeSec: number;
  speedRatio: number;
  transpose: number;
  loopEnabled: boolean;
  loopStartMeasure: number;
  loopEndMeasure: number;
  metronomeEnabled?: boolean;
  practiceMode: PracticeMode;
  waitingMidis: number[];
  midiDevices: string[];
  soundPreset: SoundPreset;
  hands: HandControlState;
  noteLabelMode: NoteLabelMode;
  effectsEnabled: boolean;
  showFallingNoteLabels?: boolean;
  keyboardLabelMode?: KeyboardLabelMode;
  leftHandColor?: string;
  rightHandColor?: string;
  noteColorMode?: NoteColorMode;
  showGrandStaff?: boolean;
  showFingerings?: boolean;
  acousticRealism?: boolean;
  stageMode?: StageMode;
  leftHandVolume?: number;
  rightHandVolume?: number;
  reverbMix?: number;
  stringsPadEnabled?: boolean;
  stringsPadVolume?: number;
  countInEnabled?: boolean;
  midiRemoteEnabled?: boolean;
  handSplitMode?: HandSplitMode;
  qwertyPianoEnabled?: boolean;
  qwertyOctave?: number;
  fullKeyboard: boolean;
  darkTheme?: boolean;
  isAccompanimentActive?: boolean;
  onTogglePlay: () => void;
  onRestart: () => void;
  onStepMeasure: (delta: -1 | 1) => void;
  onSeek: (timeSec: number) => void;
  onSpeedChange: (ratio: number) => void;
  onTransposeChange: (semitones: number) => void;
  onLoopChange: (enabled: boolean, start?: number, end?: number) => void;
  onPracticeModeChange: (mode: PracticeMode) => void;
  onSoundPresetChange: (preset: SoundPreset) => void;
  onHandsChange: (hands: HandControlState) => void;
  onCycleNoteLabelMode: () => void;
  onToggleEffects: () => void;
  onUpdateDisplaySettings?: (partial: Partial<AppSettings>) => void;
  onToggleFullKeyboard: () => void;
  onToggleFocusMode?: () => void;
  onToggleTheme?: () => void;
  onToggleMetronome?: () => void;
  onOpenPracticePath?: () => void;
  onOpenAccompaniment?: () => void;
  onOpenTheory?: () => void;
  onOpenQuiz?: () => void;
  onOpenHome?: () => void;
  onOpenLibrary: () => void;
  onOpenSettings: () => void;
  onOpenVideoExport?: () => void;
  isRecordingVideo?: boolean;
  requestedPopover?: 'hands' | 'display' | null;
  onClearRequestedPopover?: () => void;
}

function formatTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export const TopBar: React.FC<TopBarProps> = ({
  language,
  song,
  isPlaying,
  currentTimeSec,
  speedRatio,
  transpose,
  loopEnabled,
  loopStartMeasure,
  loopEndMeasure,
  metronomeEnabled = false,
  practiceMode,
  waitingMidis,
  midiDevices,
  soundPreset,
  hands,
  noteLabelMode,
  effectsEnabled,
  showFallingNoteLabels = true,
  keyboardLabelMode = 'c-only',
  leftHandColor = '#4ade80',
  rightHandColor = '#22d3ee',
  noteColorMode = 'hands',
  showGrandStaff = false,
  showFingerings = true,
  acousticRealism = true,
  stageMode = '2d',
  leftHandVolume = 1.0,
  rightHandVolume = 1.0,
  reverbMix = 0.35,
  stringsPadEnabled = false,
  stringsPadVolume = 0.45,
  countInEnabled = true,
  midiRemoteEnabled = false,
  handSplitMode = 'auto',
  qwertyPianoEnabled = true,
  qwertyOctave = 4,
  fullKeyboard,
  darkTheme = false,
  onTogglePlay,
  onRestart,
  onStepMeasure,
  onSeek,
  onSpeedChange,
  onTransposeChange,
  onLoopChange,
  onPracticeModeChange,
  onSoundPresetChange,
  onHandsChange,
  onCycleNoteLabelMode,
  onToggleEffects,
  onUpdateDisplaySettings,
  onToggleFullKeyboard,
  onToggleFocusMode,
  onToggleTheme,
  onToggleMetronome,
  onOpenPracticePath,
  onOpenHome,
  onOpenLibrary,
  onOpenSettings,
  onOpenVideoExport,
  isRecordingVideo = false,
  requestedPopover = null,
  onClearRequestedPopover,
}) => {
  const isVi = language === 'vi';
  const [openPopover, setOpenPopover] = useState<
    'hands' | 'tools' | 'sound' | 'display' | 'mobile-sheet' | null
  >(requestedPopover);
  const [mobileSheetTab, setMobileSheetTab] = useState<'practice' | 'mixer' | 'display'>('practice');

  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const updateScrollArrows = useCallback(() => {
    const el = toolbarRef.current;
    if (!el) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    setCanScrollLeft(el.scrollLeft > 4);
    setCanScrollRight(maxScroll - el.scrollLeft > 4);
  }, []);

  useEffect(() => {
    updateScrollArrows();
    const el = toolbarRef.current;
    if (!el) return;
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(updateScrollArrows);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', updateScrollArrows);
    return () => window.removeEventListener('resize', updateScrollArrows);
  }, [updateScrollArrows, song.title, stageMode, loopEnabled, transpose, metronomeEnabled]);

  const handleToolbarWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const el = toolbarRef.current;
    if (!el || el.scrollWidth <= el.clientWidth) return;
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      el.scrollLeft += e.deltaY;
      updateScrollArrows();
    }
  };

  const scrollToolbarBy = (delta: number) => {
    toolbarRef.current?.scrollBy({ left: delta, behavior: 'smooth' });
  };

  useEffect(() => {
    if (requestedPopover) {
      setOpenPopover(requestedPopover);
      onClearRequestedPopover?.();
    }
  }, [requestedPopover, onClearRequestedPopover]);

  const effectiveBpm = Math.round(song.defaultBpm * speedRatio);
  const currentMeasure =
    song.measures.find(
      (m) => currentTimeSec >= m.startTimeSec - 0.01 && currentTimeSec < m.endTimeSec,
    )?.number ?? song.measures.length;

  const labelButtonText =
    noteLabelMode === 'letters'
      ? t(language, 'labelLetters')
      : noteLabelMode === 'solfege'
        ? t(language, 'labelSolfege')
        : t(language, 'labelOff');

  const soundShortLabel =
    soundPreset === 'grand'
      ? 'Steinway'
      : soundPreset === 'studio'
        ? 'Yamaha C5'
        : soundPreset === 'bright'
          ? 'Felt'
          : 'Rhodes';

  const maxMeasure = Math.max(1, song.measures.length);
  const midiConnected = midiDevices.length > 0;
  const hasActiveTool = loopEnabled || transpose !== 0 || metronomeEnabled;

  return (
    <header className="relative z-20 safe-top bg-[#11121a]/95 backdrop-blur-md border-b border-white/10 px-2 sm:px-2.5 lg:px-3 pt-1.5 pb-1.5 select-none text-slate-100">
      {/* MOBILE NATIVE HEADER (< md): Zero horizontal scrolling, zero overlapping arrows! */}
      <div className="flex md:hidden items-center gap-1.5 pb-1.5">
        {onOpenHome && (
          <button
            type="button"
            onClick={onOpenHome}
            aria-label={isVi ? 'Trang chủ' : 'Home'}
            className="w-8 h-8 flex items-center justify-center rounded-full bg-white/8 hover:bg-white/15 border border-white/10 text-slate-200 shrink-0 active:scale-95 transition"
          >
            <Home className="w-3.5 h-3.5" />
          </button>
        )}

        <button
          type="button"
          onClick={onOpenLibrary}
          title={song.title}
          className="flex-1 min-w-0 flex items-center gap-1.5 px-2.5 h-8 rounded-full bg-white/8 hover:bg-white/14 border border-white/10 text-slate-100 active:scale-[0.99] transition"
        >
          <Library className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
          <span className="text-xs font-semibold truncate">{song.title}</span>
        </button>

        <button
          type="button"
          onClick={() =>
            onUpdateDisplaySettings?.({ stageMode: stageMode === '3d' ? '2d' : '3d' })
          }
          aria-pressed={stageMode === '3d'}
          className={`flex items-center gap-1 px-2.5 h-8 rounded-full text-[11px] font-extrabold shrink-0 border transition active:scale-95 ${
            stageMode === '3d'
              ? 'bg-amber-400/20 text-amber-200 border-amber-300/60'
              : 'bg-white/8 text-amber-200/90 border-white/12'
          }`}
        >
          <Box className="w-3.5 h-3.5" />
          <span>{stageMode === '3d' ? '3D' : '2D'}</span>
        </button>

        <button
          type="button"
          onClick={() => onUpdateDisplaySettings?.({ showGrandStaff: !showGrandStaff })}
          aria-pressed={showGrandStaff}
          aria-label={isVi ? 'Khuông nhạc' : 'Sheet'}
          className={`w-8 h-8 flex items-center justify-center rounded-full shrink-0 border transition active:scale-95 ${
            showGrandStaff
              ? 'bg-indigo-500 text-white border-indigo-400'
              : 'bg-white/8 text-slate-200 border-white/10'
          }`}
        >
          <Music2 className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={() =>
            setOpenPopover(openPopover === 'mobile-sheet' ? null : 'mobile-sheet')
          }
          aria-label={isVi ? 'Bảng điều khiển Studio' : 'Studio Controls'}
          className={`flex items-center gap-1 px-2.5 h-8 rounded-full text-[11px] font-bold shrink-0 border transition active:scale-95 ${
            openPopover === 'mobile-sheet' || hasActiveTool
              ? 'bg-indigo-500/30 text-indigo-100 border-indigo-400/60'
              : 'bg-white/10 text-slate-100 border-white/12'
          }`}
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
        </button>

        {onToggleFocusMode && (
          <button
            type="button"
            onClick={onToggleFocusMode}
            aria-label={isVi ? 'Chế độ Zen' : 'Zen Focus'}
            className="w-8 h-8 flex items-center justify-center rounded-full bg-white/12 hover:bg-white/20 border border-white/15 text-white shrink-0 active:scale-95 transition"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* DESKTOP & TABLET DARK STUDIO TOOLBAR (>= md): Non-overlapping scroll arrows + mouse-wheel scroll! */}
      <div className="hidden md:flex items-center gap-1 pb-1.5">
        {canScrollLeft && (
          <button
            type="button"
            onClick={() => scrollToolbarBy(-220)}
            aria-label={isVi ? 'Cuộn trái' : 'Scroll left'}
            className="w-7 h-7 rounded-full bg-white/12 hover:bg-white/20 border border-white/15 flex items-center justify-center text-white shrink-0 transition"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
        )}

        <div
          ref={toolbarRef}
          onScroll={updateScrollArrows}
          onWheel={handleToolbarWheel}
          className="flex-1 min-w-0 flex items-center justify-between gap-1.5 overflow-x-auto no-scrollbar touch-pan-x"
        >
          {/* Cluster A: Navigation + Transport */}
          <div className="flex items-center gap-1 shrink-0">
            {onOpenHome && (
              <button
                type="button"
                onClick={onOpenHome}
                aria-label={isVi ? 'Trang chủ' : 'Home'}
                title={isVi ? 'Trang chủ' : 'Home'}
                className="w-8 h-8 flex items-center justify-center rounded-full bg-white/8 hover:bg-white/15 border border-white/10 text-slate-200 shrink-0 transition"
              >
                <Home className="w-3.5 h-3.5" />
              </button>
            )}

            <button
              type="button"
              onClick={onOpenLibrary}
              aria-label={t(language, 'libraryBtn')}
              title={song.title}
              className="flex items-center gap-1.5 px-2.5 h-8 rounded-full bg-white/8 hover:bg-white/15 border border-white/10 active:scale-95 text-slate-100 shrink-0 transition"
            >
              <Library className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
              <span className="text-[11px] font-bold max-w-[116px] lg:max-w-[150px] truncate">
                {song.title}
              </span>
            </button>

            <div className="flex items-center gap-0.5 bg-white/6 border border-white/10 rounded-full p-0.5 shrink-0">
              <button
                type="button"
                onClick={onRestart}
                aria-label={t(language, 'restart')}
                className="w-7 h-7 flex items-center justify-center rounded-full hover:bg-white/12 active:scale-95 text-slate-300"
              >
                <SkipBack className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => onStepMeasure(-1)}
                aria-label={t(language, 'prevMeasure')}
                className="w-7 h-7 flex items-center justify-center rounded-full hover:bg-white/12 active:scale-95 text-slate-300"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={onTogglePlay}
                aria-label={isPlaying ? t(language, 'pause') : t(language, 'play')}
                className="w-8 h-7 flex items-center justify-center rounded-full bg-amber-300/20 hover:bg-amber-300/30 border border-amber-300/60 active:scale-95 text-amber-200 shadow-sm"
              >
                {isPlaying ? (
                  <Pause className="w-3.5 h-3.5 fill-current" />
                ) : (
                  <Play className="w-3.5 h-3.5 ml-0.5 fill-current" />
                )}
              </button>
              <button
                type="button"
                onClick={() => onStepMeasure(1)}
                aria-label={t(language, 'nextMeasure')}
                className="w-7 h-7 flex items-center justify-center rounded-full hover:bg-white/12 active:scale-95 text-slate-300"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Cluster B: Stage Mode, Sheet, Fingerings, Practice Mode, BPM, Note Labels */}
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() =>
                onUpdateDisplaySettings?.({ stageMode: stageMode === '3d' ? '2d' : '3d' })
              }
              aria-label={isVi ? 'Chuyển chế độ Sân khấu 3D' : 'Toggle 3D Concert Stage'}
              aria-pressed={stageMode === '3d'}
              className={`flex items-center gap-1 px-2.5 h-8 rounded-full text-[11px] font-extrabold shrink-0 border transition ${
                stageMode === '3d'
                  ? 'bg-amber-400/20 text-amber-200 border-amber-300/70 shadow-sm'
                  : 'bg-white/8 text-amber-200/85 border-white/12 hover:bg-white/15'
              }`}
            >
              <Box className="w-3 h-3" />
              <span>3D</span>
            </button>

            <button
              type="button"
              onClick={() => onUpdateDisplaySettings?.({ showGrandStaff: !showGrandStaff })}
              aria-label={isVi ? 'Bản nhạc 5 dòng' : 'Grand Staff Sheet'}
              aria-pressed={showGrandStaff}
              className={`flex items-center gap-1 px-2.5 h-8 rounded-full text-[11px] font-bold shrink-0 border transition ${
                showGrandStaff
                  ? 'bg-indigo-500 text-white border-indigo-400 shadow-sm'
                  : 'bg-white/8 text-indigo-200 border-white/12 hover:bg-white/15'
              }`}
            >
              <Music2 className="w-3 h-3" />
              <span>Sheet</span>
            </button>

            <button
              type="button"
              onClick={() => onUpdateDisplaySettings?.({ showFingerings: !showFingerings })}
              aria-label={isVi ? 'Gợi ý ngón tay 1-5' : 'Auto 1-5 Fingerings'}
              aria-pressed={showFingerings}
              className={`flex items-center gap-1 px-2 h-8 rounded-full text-[11px] font-bold shrink-0 border transition ${
                showFingerings
                  ? 'bg-amber-500/20 text-amber-200 border-amber-400/50'
                  : 'bg-white/8 text-slate-300 border-white/10 hover:bg-white/15'
              }`}
            >
              <HandIcon className="w-3 h-3" />
              <span>1-5</span>
            </button>

            <button
              type="button"
              onClick={() => onPracticeModeChange(practiceMode === 'listen' ? 'wait' : 'listen')}
              aria-label={t(language, 'practiceMode')}
              className={`flex items-center gap-1 px-2.5 h-8 rounded-full text-[11px] font-semibold shrink-0 border transition ${
                practiceMode === 'wait'
                  ? 'bg-amber-500/20 text-amber-200 border-amber-400/55'
                  : 'bg-white/8 text-slate-200 border-white/10 hover:bg-white/15'
              }`}
            >
              <Usb
                className={`w-3 h-3 ${midiConnected ? 'text-emerald-400' : 'text-slate-400'}`}
              />
              <span>
                {practiceMode === 'wait' ? t(language, 'modeWait') : t(language, 'modeListen')}
              </span>
            </button>

            <div className="flex items-center gap-0.5 bg-white/8 border border-white/10 rounded-full px-1.5 h-8 shrink-0">
              <button
                type="button"
                onClick={() => onSpeedChange(Math.max(0.25, +(speedRatio - 0.1).toFixed(2)))}
                aria-label={t(language, 'decreaseSpeed')}
                className="w-5 h-5 flex items-center justify-center rounded-full hover:bg-white/15 text-slate-300"
              >
                <Minus className="w-2.5 h-2.5" />
              </button>
              <button
                type="button"
                onClick={() => onSpeedChange(speedRatio === 1 ? 0.7 : speedRatio === 0.7 ? 0.5 : 1)}
                title={t(language, 'bpm')}
                className="text-[11px] font-bold font-mono text-white min-w-[30px] text-center tabular-nums"
              >
                {effectiveBpm}
              </button>
              <button
                type="button"
                onClick={() => onSpeedChange(Math.min(2.0, +(speedRatio + 0.1).toFixed(2)))}
                aria-label={t(language, 'increaseSpeed')}
                className="w-5 h-5 flex items-center justify-center rounded-full hover:bg-white/15 text-slate-300"
              >
                <Plus className="w-2.5 h-2.5" />
              </button>
            </div>

            <button
              type="button"
              onClick={onCycleNoteLabelMode}
              aria-label={t(language, 'noteLabels')}
              className="px-2.5 h-8 rounded-full bg-white/8 hover:bg-white/15 border border-white/10 text-[11px] font-bold text-indigo-300 shrink-0"
            >
              {labelButtonText}
            </button>
          </div>

          {/* Cluster C: Grouped Popovers */}
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setOpenPopover(openPopover === 'sound' ? null : 'sound')}
              aria-label={t(language, 'soundPreset')}
              className={`flex items-center gap-1 px-2.5 h-8 rounded-full text-[11px] font-semibold shrink-0 border transition ${
                openPopover === 'sound'
                  ? 'bg-indigo-500/25 text-indigo-200 border-indigo-400/50'
                  : 'bg-white/8 text-slate-200 border-white/10 hover:bg-white/15'
              }`}
            >
              <Piano className="w-3 h-3 text-indigo-300" />
              <span>{soundShortLabel}</span>
            </button>

            <button
              type="button"
              onClick={() => setOpenPopover(openPopover === 'hands' ? null : 'hands')}
              aria-label={t(language, 'handsTitle')}
              className={`flex items-center gap-1 px-2.5 h-8 rounded-full text-[11px] font-bold shrink-0 border transition ${
                openPopover === 'hands' || stringsPadEnabled || midiRemoteEnabled
                  ? 'bg-indigo-500/25 text-indigo-200 border-indigo-400/50'
                  : 'bg-white/8 text-slate-100 border-white/10 hover:bg-white/15'
              }`}
            >
              <Sliders className="w-3 h-3 text-indigo-300" />
              <span>Mixer</span>
              <span className="inline-flex items-center gap-0.5">
                <span
                  className="w-2 h-2 rounded-full"
                  style={{ background: hands.left.visual ? leftHandColor : '#475569' }}
                />
                <span
                  className="w-2 h-2 rounded-full"
                  style={{ background: hands.right.visual ? rightHandColor : '#475569' }}
                />
              </span>
            </button>

            <button
              type="button"
              onClick={() => setOpenPopover(openPopover === 'tools' ? null : 'tools')}
              aria-label={isVi ? 'Công cụ luyện tập (Loop, Tone, Nhịp)' : 'Practice Tools'}
              className={`flex items-center gap-1 px-2.5 h-8 rounded-full text-[11px] font-semibold shrink-0 border transition ${
                openPopover === 'tools' || hasActiveTool
                  ? 'bg-indigo-500/25 text-indigo-200 border-indigo-400/50'
                  : 'bg-white/8 text-slate-200 border-white/10 hover:bg-white/15'
              }`}
            >
              <Wrench className="w-3 h-3" />
              <span>{isVi ? 'Công cụ' : 'Tools'}</span>
              {loopEnabled && (
                <span className="px-1 rounded bg-indigo-500 text-white text-[9px] font-mono">
                  {loopStartMeasure}-{loopEndMeasure}
                </span>
              )}
              {transpose !== 0 && (
                <span className="px-1 rounded bg-amber-500 text-black text-[9px] font-mono font-bold">
                  {transpose > 0 ? `+${transpose}` : transpose}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setOpenPopover(openPopover === 'display' ? null : 'display')}
              aria-label={isVi ? 'Màu sắc & Hiệu ứng' : 'Display & Colors'}
              className={`flex items-center gap-1 px-2 h-8 rounded-full text-[11px] font-semibold shrink-0 border transition ${
                openPopover === 'display' || noteColorMode === 'pitch'
                  ? 'bg-indigo-500 text-white border-indigo-400'
                  : 'bg-white/8 text-slate-200 border-white/10 hover:bg-white/15'
              }`}
            >
              <Palette className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">{isVi ? 'Hiển thị' : 'Display'}</span>
            </button>

            {onToggleFocusMode && (
              <button
                type="button"
                onClick={onToggleFocusMode}
                aria-label={isVi ? 'Chế độ Zen toàn màn hình' : 'Zen Focus Mode'}
                title={isVi ? 'Chế độ Zen toàn màn hình (Esc thoát)' : 'Zen Focus Mode (Esc to exit)'}
                className="flex items-center gap-1 px-2.5 h-8 rounded-full bg-white/14 hover:bg-white/22 border border-white/15 text-white text-[11px] font-semibold shrink-0 transition"
              >
                <Maximize2 className="w-3 h-3" />
                <span>Zen</span>
              </button>
            )}
          </div>
        </div>

        {canScrollRight && (
          <button
            type="button"
            onClick={() => scrollToolbarBy(220)}
            aria-label={isVi ? 'Cuộn phải' : 'Scroll right'}
            className="w-7 h-7 rounded-full bg-white/12 hover:bg-white/20 border border-white/15 flex items-center justify-center text-white shrink-0 transition"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Row 2: Slim Scrubber Progress Bar (includes quick Play on mobile 2D!) */}
      <div className="flex items-center gap-2 text-[10px] lg:text-[11px] text-slate-400">
        {/* Compact Play/Pause inline on Mobile when in 2D mode (3D portrait has big Play deck below!) */}
        {stageMode !== '3d' && (
          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={isPlaying ? t(language, 'pause') : t(language, 'play')}
            className="md:hidden w-6 h-6 rounded-full bg-amber-300/20 border border-amber-300/60 text-amber-200 flex items-center justify-center shrink-0"
          >
            {isPlaying ? (
              <Pause className="w-3 h-3 fill-current" />
            ) : (
              <Play className="w-3 h-3 fill-current ml-0.5" />
            )}
          </button>
        )}
        <span className="font-mono tabular-nums min-w-[66px] lg:min-w-[74px] text-slate-300">
          {formatTime(currentTimeSec)} / {formatTime(song.durationSec)}
        </span>
        <input
          type="range"
          min={0}
          max={song.durationSec}
          step={0.05}
          value={Math.max(0, currentTimeSec)}
          onChange={(e) => onSeek(Number(e.target.value))}
          aria-label={t(language, 'timelineScrubber')}
          className="flex-1 h-1 lg:h-1.5 accent-amber-400 bg-white/15 rounded-lg cursor-pointer"
        />
        {practiceMode === 'wait' && waitingMidis.length > 0 && (
          <span className="px-2 py-0.5 rounded bg-amber-500/20 border border-amber-400/50 text-amber-300 font-semibold text-[10px] shrink-0">
            {t(language, 'waitingForKeys')}{' '}
            {waitingMidis
              .map((m) =>
                midiToNoteLabel(m, noteLabelMode === 'off' ? 'letters' : noteLabelMode, true),
              )
              .join(' + ')}
          </span>
        )}
        <span className="font-mono tabular-nums text-slate-400 min-w-[44px] text-right">
          {t(language, 'measureShort')} {currentMeasure}/{maxMeasure}
        </span>
      </div>

      {/* Click-outside backdrop */}
      {openPopover && (
        <div
          className="fixed inset-0 z-30 bg-black/50 sm:bg-black/25 backdrop-blur-[1px]"
          onClick={() => setOpenPopover(null)}
        />
      )}

      {/* NATIVE MOBILE STUDIO BOTTOM SHEET (< md): All controls thumb-friendly, zero horizontal clutter! */}
      {openPopover === 'mobile-sheet' && (
        <div className="fixed inset-x-2.5 bottom-2.5 z-40 max-h-[80dvh] flex flex-col rounded-2xl bg-[#161722] border border-white/15 shadow-2xl overflow-hidden text-xs text-slate-100">
          <div className="flex items-center justify-between px-3.5 py-2.5 bg-[#10111a] border-b border-white/10">
            <div className="flex items-center gap-1 bg-white/6 p-0.5 rounded-full">
              {(
                [
                  ['practice', isVi ? 'Luyện tập' : 'Practice'],
                  ['mixer', isVi ? 'Mixer & Tiếng' : 'Sound & Mixer'],
                  ['display', isVi ? 'Hiển thị' : 'Display'],
                ] as const
              ).map(([tabId, label]) => (
                <button
                  key={tabId}
                  type="button"
                  onClick={() => setMobileSheetTab(tabId)}
                  className={`px-3 py-1 rounded-full text-[11px] font-bold transition ${
                    mobileSheetTab === tabId
                      ? 'bg-indigo-600 text-white shadow'
                      : 'text-slate-300'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setOpenPopover(null)}
              aria-label={t(language, 'close')}
              className="w-7 h-7 rounded-full bg-white/8 flex items-center justify-center text-slate-300"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="p-3.5 overflow-y-auto space-y-3">
            {mobileSheetTab === 'practice' && (
              <>
                {/* Speed (BPM) & Transpose */}
                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-xl bg-[#10111a] border border-white/10 p-2.5 space-y-1.5">
                    <div className="text-[10px] text-slate-400 font-semibold">
                      {isVi ? 'Tốc độ (BPM)' : 'Tempo (BPM)'}
                    </div>
                    <div className="flex items-center justify-between">
                      <button
                        type="button"
                        onClick={() =>
                          onSpeedChange(Math.max(0.25, +(speedRatio - 0.1).toFixed(2)))
                        }
                        className="w-8 h-8 rounded-lg bg-white/10 flex items-center justify-center"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <span className="font-mono font-bold text-sm text-amber-200 tabular-nums">
                        {effectiveBpm}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          onSpeedChange(Math.min(2.0, +(speedRatio + 0.1).toFixed(2)))
                        }
                        className="w-8 h-8 rounded-lg bg-white/10 flex items-center justify-center"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="rounded-xl bg-[#10111a] border border-white/10 p-2.5 space-y-1.5">
                    <div className="text-[10px] text-slate-400 font-semibold">
                      {isVi ? 'Dịch tông (Tone)' : 'Transpose'}
                    </div>
                    <div className="flex items-center justify-between">
                      <button
                        type="button"
                        onClick={() => onTransposeChange(transpose - 1)}
                        className="w-8 h-8 rounded-lg bg-white/10 flex items-center justify-center"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <span className="font-mono font-bold text-sm text-indigo-300 tabular-nums">
                        {transpose > 0 ? `+${transpose}` : transpose}
                      </span>
                      <button
                        type="button"
                        onClick={() => onTransposeChange(transpose + 1)}
                        className="w-8 h-8 rounded-lg bg-white/10 flex items-center justify-center"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>

                {/* Quick Practice Action Grid */}
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      onPracticeModeChange(practiceMode === 'listen' ? 'wait' : 'listen')
                    }
                    className={`py-2.5 px-3 rounded-xl font-bold border inline-flex items-center justify-center gap-1.5 ${
                      practiceMode === 'wait'
                        ? 'bg-amber-500/20 border-amber-400/60 text-amber-200'
                        : 'bg-[#10111a] border-white/10 text-slate-200'
                    }`}
                  >
                    <Usb className="w-3.5 h-3.5" />
                    <span>
                      {practiceMode === 'wait'
                        ? t(language, 'modeWait')
                        : t(language, 'modeListen')}
                    </span>
                  </button>

                  {onToggleMetronome && (
                    <button
                      type="button"
                      onClick={onToggleMetronome}
                      className={`py-2.5 px-3 rounded-xl font-bold border inline-flex items-center justify-center gap-1.5 ${
                        metronomeEnabled
                          ? 'bg-indigo-600 border-indigo-400 text-white'
                          : 'bg-[#10111a] border-white/10 text-slate-200'
                      }`}
                    >
                      <Bell className="w-3.5 h-3.5" />
                      <span>{isVi ? 'Đếm nhịp' : 'Metronome'}</span>
                    </button>
                  )}

                  {onOpenPracticePath && (
                    <button
                      type="button"
                      onClick={() => {
                        setOpenPopover(null);
                        onOpenPracticePath();
                      }}
                      className="py-2.5 px-3 rounded-xl font-bold text-white inline-flex items-center justify-center gap-1.5"
                      style={{ background: 'linear-gradient(135deg, #0f766e 0%, #4338ca 100%)' }}
                    >
                      <Compass className="w-3.5 h-3.5" />
                      <span>{isVi ? 'Lộ trình 4 ô' : '4-Bar Path'}</span>
                    </button>
                  )}

                  {onOpenVideoExport && (
                    <button
                      type="button"
                      onClick={() => {
                        setOpenPopover(null);
                        onOpenVideoExport();
                      }}
                      className="py-2.5 px-3 rounded-xl font-bold bg-rose-600 text-white inline-flex items-center justify-center gap-1.5"
                    >
                      <Video className="w-3.5 h-3.5" />
                      <span>{isVi ? 'Xuất Video' : 'Export Video'}</span>
                    </button>
                  )}
                </div>

                {/* Loop A-B */}
                <div className="rounded-xl bg-[#10111a] border border-white/10 p-2.5 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-200 inline-flex items-center gap-1.5">
                      <Repeat className="w-3.5 h-3.5 text-violet-400" />
                      {t(language, 'loopSectionTitle')}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        onLoopChange(!loopEnabled, loopStartMeasure, loopEndMeasure)
                      }
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold ${
                        loopEnabled ? 'bg-violet-600 text-white' : 'bg-white/10 text-slate-300'
                      }`}
                    >
                      {loopEnabled ? t(language, 'loopOn') : t(language, 'loopOff')}
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="number"
                      min={1}
                      max={maxMeasure}
                      value={loopStartMeasure}
                      onChange={(e) => {
                        const val = Math.max(1, Math.min(maxMeasure, Number(e.target.value) || 1));
                        onLoopChange(true, val, Math.max(val, loopEndMeasure));
                      }}
                      className="bg-[#181924] border border-white/10 rounded-lg px-2.5 py-1.5 text-slate-100 font-mono"
                    />
                    <input
                      type="number"
                      min={loopStartMeasure}
                      max={maxMeasure}
                      value={loopEndMeasure}
                      onChange={(e) => {
                        const val = Math.max(
                          loopStartMeasure,
                          Math.min(maxMeasure, Number(e.target.value) || loopStartMeasure),
                        );
                        onLoopChange(true, loopStartMeasure, val);
                      }}
                      className="bg-[#181924] border border-white/10 rounded-lg px-2.5 py-1.5 text-slate-100 font-mono"
                    />
                  </div>
                </div>
              </>
            )}

            {mobileSheetTab === 'mixer' && (
              <>
                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      ['grand', 'Steinway Grand'],
                      ['studio', 'Yamaha C5'],
                      ['bright', 'Felt Piano'],
                      ['electric', 'Rhodes Mk1'],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => onSoundPresetChange(id)}
                      className={`py-2 px-2.5 rounded-xl font-semibold border transition ${
                        soundPreset === id
                          ? 'bg-violet-600 text-white border-violet-400'
                          : 'bg-[#10111a] text-slate-300 border-white/10'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      onHandsChange({
                        left: { audio: true, visual: true },
                        right: { audio: true, visual: true },
                      })
                    }
                    className="py-2 rounded-xl bg-white/10 font-semibold"
                  >
                    {t(language, 'bothHands')}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onHandsChange({
                        left: { audio: false, visual: false },
                        right: { audio: true, visual: true },
                      })
                    }
                    className="py-2 rounded-xl bg-cyan-950/70 text-cyan-300 font-semibold"
                  >
                    {t(language, 'rightOnly')}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onHandsChange({
                        left: { audio: true, visual: true },
                        right: { audio: false, visual: false },
                      })
                    }
                    className="py-2 rounded-xl bg-emerald-950/70 text-emerald-300 font-semibold"
                  >
                    {t(language, 'leftOnly')}
                  </button>
                </div>

                <div className="rounded-xl bg-[#10111a] border border-white/10 p-3 space-y-2.5">
                  <label className="block space-y-1">
                    <div className="flex justify-between text-[11px]">
                      <span>{isVi ? 'Âm lượng Tay phải' : 'Right Hand Volume'}</span>
                      <span className="font-mono text-cyan-300">
                        {Math.round(rightHandVolume * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1.2}
                      step={0.05}
                      value={rightHandVolume}
                      onChange={(e) =>
                        onUpdateDisplaySettings?.({ rightHandVolume: Number(e.target.value) })
                      }
                      className="w-full h-1.5 accent-cyan-400"
                    />
                  </label>
                  <label className="block space-y-1">
                    <div className="flex justify-between text-[11px]">
                      <span>{isVi ? 'Âm lượng Tay trái' : 'Left Hand Volume'}</span>
                      <span className="font-mono text-emerald-300">
                        {Math.round(leftHandVolume * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1.2}
                      step={0.05}
                      value={leftHandVolume}
                      onChange={(e) =>
                        onUpdateDisplaySettings?.({ leftHandVolume: Number(e.target.value) })
                      }
                      className="w-full h-1.5 accent-emerald-400"
                    />
                  </label>
                  <label className="block space-y-1">
                    <div className="flex justify-between text-[11px]">
                      <span>Reverb</span>
                      <span className="font-mono text-violet-300">
                        {Math.round(reverbMix * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={reverbMix}
                      onChange={(e) =>
                        onUpdateDisplaySettings?.({ reverbMix: Number(e.target.value) })
                      }
                      className="w-full h-1.5 accent-violet-400"
                    />
                  </label>
                  <label className="flex items-center justify-between pt-1">
                    <span>{isVi ? 'Âm búa cơ & Cộng hưởng dây' : 'Acoustic Realism'}</span>
                    <input
                      type="checkbox"
                      checked={acousticRealism}
                      onChange={(e) =>
                        onUpdateDisplaySettings?.({ acousticRealism: e.target.checked })
                      }
                      className="w-4 h-4 accent-amber-400"
                    />
                  </label>
                  <label className="flex items-center justify-between">
                    <span>{isVi ? 'Đếm nhịp vào bài (1-2-3-4)' : 'Count-In (1-2-3-4)'}</span>
                    <input
                      type="checkbox"
                      checked={countInEnabled}
                      onChange={(e) =>
                        onUpdateDisplaySettings?.({ countInEnabled: e.target.checked })
                      }
                      className="w-4 h-4 accent-indigo-500"
                    />
                  </label>
                </div>
              </>
            )}

            {mobileSheetTab === 'display' && (
              <>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={onCycleNoteLabelMode}
                    className="py-2.5 px-3 rounded-xl bg-[#10111a] border border-white/10 font-bold text-indigo-300"
                  >
                    {isVi ? `Tên nốt: ${labelButtonText}` : `Labels: ${labelButtonText}`}
                  </button>
                  <button
                    type="button"
                    onClick={onToggleFullKeyboard}
                    className="py-2.5 px-3 rounded-xl bg-[#10111a] border border-white/10 font-bold text-cyan-300"
                  >
                    {fullKeyboard ? '88 Phím' : 'Zoom Auto'}
                  </button>
                </div>

                <div className="rounded-xl bg-[#10111a] border border-white/10 p-3 space-y-2.5">
                  <label className="flex items-center justify-between">
                    <span>{isVi ? 'Số ngón tay 1–5 tự động' : 'Auto 1–5 Fingerings'}</span>
                    <input
                      type="checkbox"
                      checked={showFingerings}
                      onChange={(e) =>
                        onUpdateDisplaySettings?.({ showFingerings: e.target.checked })
                      }
                      className="w-4 h-4 accent-amber-400"
                    />
                  </label>
                  <label className="flex items-center justify-between">
                    <span>{isVi ? 'Tên nốt trên thanh rơi' : 'Falling Note Labels'}</span>
                    <input
                      type="checkbox"
                      checked={showFallingNoteLabels}
                      onChange={(e) =>
                        onUpdateDisplaySettings?.({ showFallingNoteLabels: e.target.checked })
                      }
                      className="w-4 h-4 accent-indigo-500"
                    />
                  </label>
                  <label className="flex items-center justify-between">
                    <span>{isVi ? 'Hiệu ứng ánh sáng & hạt' : 'Glow & Spark Effects'}</span>
                    <input
                      type="checkbox"
                      checked={effectsEnabled}
                      onChange={onToggleEffects}
                      className="w-4 h-4 accent-indigo-500"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  {onToggleTheme && (
                    <button
                      type="button"
                      onClick={onToggleTheme}
                      className="py-2.5 px-3 rounded-xl bg-[#10111a] border border-white/10 font-semibold inline-flex items-center justify-center gap-1.5"
                    >
                      {darkTheme ? (
                        <Sun className="w-3.5 h-3.5 text-amber-400" />
                      ) : (
                        <Moon className="w-3.5 h-3.5 text-indigo-300" />
                      )}
                      <span>
                        {darkTheme
                          ? isVi
                            ? 'Nền giấy'
                            : 'Paper'
                          : isVi
                            ? 'Nền tối'
                            : 'Dark'}
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setOpenPopover(null);
                      onOpenSettings();
                    }}
                    className="py-2.5 px-3 rounded-xl bg-[#10111a] border border-white/10 font-semibold inline-flex items-center justify-center gap-1.5"
                  >
                    <Settings className="w-3.5 h-3.5" />
                    <span>{t(language, 'settingsTitle')}</span>
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Desktop Popover: Sound Presets */}
      {openPopover === 'sound' && (
        <div className="max-sm:fixed max-sm:inset-x-3 max-sm:bottom-3 max-sm:top-auto max-sm:w-auto sm:absolute sm:right-24 sm:top-[50px] z-40 w-60 rounded-2xl bg-[#1a1c28] border border-white/15 shadow-2xl p-3 space-y-1.5">
          <div className="flex items-center justify-between px-1 pb-1">
            <span className="text-xs font-bold text-slate-200">{t(language, 'soundPreset')}</span>
            <button
              type="button"
              onClick={() => setOpenPopover(null)}
              className="text-xs text-slate-400 hover:text-white"
            >
              {t(language, 'close')}
            </button>
          </div>
          {(
            [
              ['grand', t(language, 'soundGrand')],
              ['studio', t(language, 'soundStudio')],
              ['bright', t(language, 'soundBright')],
              ['electric', t(language, 'soundElectric')],
            ] as const
          ).map(([id, name]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                onSoundPresetChange(id);
                setOpenPopover(null);
              }}
              className={`w-full text-left px-3 py-2 rounded-xl text-xs font-semibold transition ${
                soundPreset === id
                  ? 'bg-violet-600 text-white'
                  : 'bg-[#12131c] text-slate-200 hover:bg-white/10'
              }`}
            >
              {name}
            </button>
          ))}
        </div>
      )}

      {/* Desktop Popover: Hands & Mixer */}
      {openPopover === 'hands' && (
        <div className="max-sm:fixed max-sm:inset-x-3 max-sm:bottom-3 max-sm:top-auto max-sm:w-auto max-sm:max-h-[75dvh] max-sm:overflow-y-auto sm:absolute sm:right-14 sm:top-[50px] z-40 w-72 rounded-2xl bg-[#1a1c28] border border-white/15 shadow-2xl p-3 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-200">{t(language, 'handsTitle')}</span>
            <button
              type="button"
              onClick={() => setOpenPopover(null)}
              className="text-xs text-slate-400 hover:text-white"
            >
              {t(language, 'close')}
            </button>
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            <button
              type="button"
              onClick={() =>
                onHandsChange({
                  left: { audio: true, visual: true },
                  right: { audio: true, visual: true },
                })
              }
              className="py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] font-semibold text-slate-100"
            >
              {t(language, 'bothHands')}
            </button>
            <button
              type="button"
              onClick={() =>
                onHandsChange({
                  left: { audio: false, visual: false },
                  right: { audio: true, visual: true },
                })
              }
              className="py-1.5 rounded-lg bg-cyan-950/70 hover:bg-cyan-900/70 text-[11px] font-semibold text-cyan-300"
            >
              {t(language, 'rightOnly')}
            </button>
            <button
              type="button"
              onClick={() =>
                onHandsChange({
                  left: { audio: true, visual: true },
                  right: { audio: false, visual: false },
                })
              }
              className="py-1.5 rounded-lg bg-emerald-950/70 hover:bg-emerald-900/70 text-[11px] font-semibold text-emerald-300"
            >
              {t(language, 'leftOnly')}
            </button>
          </div>

          <div className="flex items-center justify-between bg-[#12131c] rounded-lg px-2.5 py-2">
            <div className="flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full bg-cyan-400" />
              <span className="text-xs font-semibold text-slate-200">
                {t(language, 'rightHand')}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                aria-label={t(language, 'rightAudio')}
                aria-pressed={hands.right.audio}
                onClick={() =>
                  onHandsChange({
                    ...hands,
                    right: { ...hands.right, audio: !hands.right.audio },
                  })
                }
                className={`px-2 py-1 rounded text-xs flex items-center gap-1 ${
                  hands.right.audio
                    ? 'bg-cyan-600/30 text-cyan-300'
                    : 'bg-white/6 text-slate-500'
                }`}
              >
                {hands.right.audio ? (
                  <Volume2 className="w-3.5 h-3.5" />
                ) : (
                  <VolumeX className="w-3.5 h-3.5" />
                )}
                {t(language, 'sound')}
              </button>
              <button
                type="button"
                aria-label={t(language, 'rightVisual')}
                aria-pressed={hands.right.visual}
                onClick={() =>
                  onHandsChange({
                    ...hands,
                    right: { ...hands.right, visual: !hands.right.visual },
                  })
                }
                className={`px-2 py-1 rounded text-xs flex items-center gap-1 ${
                  hands.right.visual
                    ? 'bg-cyan-600/30 text-cyan-300'
                    : 'bg-white/6 text-slate-500'
                }`}
              >
                {hands.right.visual ? (
                  <Eye className="w-3.5 h-3.5" />
                ) : (
                  <EyeOff className="w-3.5 h-3.5" />
                )}
                {t(language, 'show')}
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between bg-[#12131c] rounded-lg px-2.5 py-2">
            <div className="flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full bg-green-400" />
              <span className="text-xs font-semibold text-slate-200">
                {t(language, 'leftHand')}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                aria-label={t(language, 'leftAudio')}
                aria-pressed={hands.left.audio}
                onClick={() =>
                  onHandsChange({
                    ...hands,
                    left: { ...hands.left, audio: !hands.left.audio },
                  })
                }
                className={`px-2 py-1 rounded text-xs flex items-center gap-1 ${
                  hands.left.audio
                    ? 'bg-emerald-600/30 text-emerald-300'
                    : 'bg-white/6 text-slate-500'
                }`}
              >
                {hands.left.audio ? (
                  <Volume2 className="w-3.5 h-3.5" />
                ) : (
                  <VolumeX className="w-3.5 h-3.5" />
                )}
                {t(language, 'sound')}
              </button>
              <button
                type="button"
                aria-label={t(language, 'leftVisual')}
                aria-pressed={hands.left.visual}
                onClick={() =>
                  onHandsChange({
                    ...hands,
                    left: { ...hands.left, visual: !hands.left.visual },
                  })
                }
                className={`px-2 py-1 rounded text-xs flex items-center gap-1 ${
                  hands.left.visual
                    ? 'bg-emerald-600/30 text-emerald-300'
                    : 'bg-white/6 text-slate-500'
                }`}
              >
                {hands.left.visual ? (
                  <Eye className="w-3.5 h-3.5" />
                ) : (
                  <EyeOff className="w-3.5 h-3.5" />
                )}
                {t(language, 'show')}
              </button>
            </div>
          </div>

          <div className="pt-2 border-t border-white/10 space-y-2 text-[11px]">
            <div className="font-bold text-slate-300">
              {isVi ? 'Bàn trộn Mixer & Đếm nhịp' : 'Studio Mixer & Count-In'}
            </div>

            <label className="block space-y-0.5">
              <div className="flex justify-between text-slate-300">
                <span>{isVi ? 'Âm lượng Tay phải (RH)' : 'Right Hand Volume'}</span>
                <span className="font-mono text-cyan-300">{Math.round(rightHandVolume * 100)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={1.2}
                step={0.05}
                value={rightHandVolume}
                onChange={(e) =>
                  onUpdateDisplaySettings?.({ rightHandVolume: Number(e.target.value) })
                }
                className="w-full h-1.5 accent-cyan-400 bg-[#121216] rounded cursor-pointer"
              />
            </label>

            <label className="block space-y-0.5">
              <div className="flex justify-between text-slate-300">
                <span>{isVi ? 'Âm lượng Tay trái (LH)' : 'Left Hand Volume'}</span>
                <span className="font-mono text-emerald-300">
                  {Math.round(leftHandVolume * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={1.2}
                step={0.05}
                value={leftHandVolume}
                onChange={(e) =>
                  onUpdateDisplaySettings?.({ leftHandVolume: Number(e.target.value) })
                }
                className="w-full h-1.5 accent-emerald-400 bg-[#121216] rounded cursor-pointer"
              />
            </label>

            <label className="block space-y-0.5">
              <div className="flex justify-between text-slate-300">
                <span>{isVi ? 'Độ vang phòng hòa nhạc (Reverb)' : 'Concert Hall Reverb'}</span>
                <span className="font-mono text-violet-300">{Math.round(reverbMix * 100)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={reverbMix}
                onChange={(e) => onUpdateDisplaySettings?.({ reverbMix: Number(e.target.value) })}
                className="w-full h-1.5 accent-violet-400 bg-[#121216] rounded cursor-pointer"
              />
            </label>

            <div className="pt-1 border-t border-white/10 space-y-1.5">
              <label className="flex items-center justify-between cursor-pointer text-slate-200">
                <span>{isVi ? 'Lớp đệm dàn dây (Warm Strings)' : 'Warm Strings Pad Layer'}</span>
                <input
                  type="checkbox"
                  checked={stringsPadEnabled}
                  onChange={(e) =>
                    onUpdateDisplaySettings?.({ stringsPadEnabled: e.target.checked })
                  }
                  className="w-4 h-4 accent-violet-500"
                />
              </label>

              {stringsPadEnabled && (
                <input
                  type="range"
                  min={0.1}
                  max={1}
                  step={0.05}
                  value={stringsPadVolume}
                  onChange={(e) =>
                    onUpdateDisplaySettings?.({ stringsPadVolume: Number(e.target.value) })
                  }
                  aria-label="Strings Pad Volume"
                  className="w-full h-1.5 accent-violet-400 bg-[#121216] rounded cursor-pointer"
                />
              )}

              <label className="flex items-center justify-between cursor-pointer text-slate-200">
                <span>
                  {isVi
                    ? 'Âm búa cơ & Cộng hưởng dây (Realism)'
                    : 'Hammer, Damper & String Resonance'}
                </span>
                <input
                  type="checkbox"
                  checked={acousticRealism}
                  onChange={(e) =>
                    onUpdateDisplaySettings?.({ acousticRealism: e.target.checked })
                  }
                  className="w-4 h-4 accent-amber-500"
                />
              </label>

              <label className="flex items-center justify-between cursor-pointer text-slate-200">
                <span>
                  {isVi ? 'Đếm nhịp vào bài (Count-In 1-2-3-4)' : 'Count-In (1-2-3-4 click)'}
                </span>
                <input
                  type="checkbox"
                  checked={countInEnabled}
                  onChange={(e) => onUpdateDisplaySettings?.({ countInEnabled: e.target.checked })}
                  className="w-4 h-4 accent-indigo-500"
                />
              </label>

              <label className="flex items-center justify-between cursor-pointer text-slate-200">
                <div>
                  <div>{isVi ? 'Điều khiển từ đàn MIDI (Remote)' : 'MIDI Remote Keys'}</div>
                  <div className="text-[9px] text-slate-400 font-mono">
                    A0: Play · A#0: Restart · B0: Wait
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={midiRemoteEnabled}
                  onChange={(e) =>
                    onUpdateDisplaySettings?.({ midiRemoteEnabled: e.target.checked })
                  }
                  className="w-4 h-4 accent-indigo-500"
                />
              </label>
            </div>
          </div>
        </div>
      )}

      {/* Desktop Popover: Practice Tools */}
      {openPopover === 'tools' && (
        <div className="max-sm:fixed max-sm:inset-x-3 max-sm:bottom-3 max-sm:top-auto max-sm:w-auto max-sm:max-h-[78dvh] max-sm:overflow-y-auto sm:absolute sm:right-6 sm:top-[50px] z-40 w-72 rounded-2xl bg-[#1a1c28] border border-white/15 shadow-2xl p-3.5 space-y-3 text-xs text-slate-100">
          <div className="flex items-center justify-between">
            <span className="font-bold text-slate-100 flex items-center gap-1.5">
              <Wrench className="w-3.5 h-3.5 text-indigo-400" />
              {isVi ? 'Công cụ Luyện tập & Hệ thống' : 'Practice Tools & Controls'}
            </span>
            <button
              type="button"
              onClick={() => setOpenPopover(null)}
              className="text-[11px] text-slate-400 hover:text-white font-semibold"
            >
              {t(language, 'done')}
            </button>
          </div>

          <div className="grid grid-cols-1 gap-1.5">
            {onOpenPracticePath && (
              <button
                type="button"
                onClick={() => {
                  setOpenPopover(null);
                  onOpenPracticePath();
                }}
                className="w-full py-2 px-3 rounded-xl font-bold text-white inline-flex items-center justify-center gap-1.5 shadow-sm transition hover:opacity-95"
                style={{ background: 'linear-gradient(135deg, #0f766e 0%, #4338ca 100%)' }}
              >
                <Compass className="w-4 h-4" />
                <span>{isVi ? 'Mở Lộ trình tập 4 ô nhịp' : 'Open 4-Bar Practice Path'}</span>
              </button>
            )}

            {onOpenVideoExport && (
              <button
                type="button"
                onClick={() => {
                  setOpenPopover(null);
                  onOpenVideoExport();
                }}
                className="w-full py-2 px-3 rounded-xl font-bold text-white bg-rose-600 hover:bg-rose-500 inline-flex items-center justify-center gap-1.5 shadow-sm transition"
              >
                <Video className="w-4 h-4" />
                <span>
                  {isRecordingVideo
                    ? isVi
                      ? 'Đang quay Video...'
                      : 'Recording Video...'
                    : isVi
                      ? 'Quay & Xuất Video (16:9 / 9:16)'
                      : 'Record & Export Video (16:9 / 9:16)'}
                </span>
              </button>
            )}
          </div>

          <div className="rounded-xl bg-[#12131c] border border-white/10 p-2.5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-200 inline-flex items-center gap-1.5">
                <Repeat className="w-3.5 h-3.5 text-violet-400" />
                {t(language, 'loopSectionTitle')}
              </span>
              <button
                type="button"
                onClick={() => onLoopChange(!loopEnabled, loopStartMeasure, loopEndMeasure)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold ${
                  loopEnabled ? 'bg-violet-600 text-white' : 'bg-white/10 text-slate-300'
                }`}
              >
                {loopEnabled ? t(language, 'loopOn') : t(language, 'loopOff')}
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1 text-[11px] text-slate-300">
                <span>{t(language, 'fromMeasure')}</span>
                <input
                  type="number"
                  min={1}
                  max={maxMeasure}
                  value={loopStartMeasure}
                  onChange={(e) => {
                    const val = Math.max(1, Math.min(maxMeasure, Number(e.target.value) || 1));
                    onLoopChange(true, val, Math.max(val, loopEndMeasure));
                  }}
                  className="bg-[#181924] border border-white/10 rounded-lg px-2 py-1 text-slate-100 font-mono"
                />
              </label>
              <label className="flex flex-col gap-1 text-[11px] text-slate-300">
                <span>{t(language, 'toMeasure')}</span>
                <input
                  type="number"
                  min={loopStartMeasure}
                  max={maxMeasure}
                  value={loopEndMeasure}
                  onChange={(e) => {
                    const val = Math.max(
                      loopStartMeasure,
                      Math.min(maxMeasure, Number(e.target.value) || loopStartMeasure),
                    );
                    onLoopChange(true, loopStartMeasure, val);
                  }}
                  className="bg-[#181924] border border-white/10 rounded-lg px-2 py-1 text-slate-100 font-mono"
                />
              </label>
            </div>
          </div>

          <div className="flex items-center justify-between rounded-xl bg-[#12131c] border border-white/10 px-3 py-2">
            <span className="font-semibold text-slate-200">
              {isVi ? 'Dịch tông (Transpose)' : 'Transpose (Tone)'}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => onTransposeChange(transpose - 1)}
                aria-label={t(language, 'decreaseTone')}
                className="w-7 h-7 rounded-lg bg-white/10 hover:bg-white/15 flex items-center justify-center"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onTransposeChange(0)}
                className="font-mono font-bold text-amber-300 min-w-[28px] text-center"
              >
                {transpose > 0 ? `+${transpose}` : transpose}
              </button>
              <button
                type="button"
                onClick={() => onTransposeChange(transpose + 1)}
                aria-label={t(language, 'increaseTone')}
                className="w-7 h-7 rounded-lg bg-white/10 hover:bg-white/15 flex items-center justify-center"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            {onToggleMetronome && (
              <button
                type="button"
                onClick={onToggleMetronome}
                aria-label={isVi ? 'Máy đếm nhịp' : 'Metronome'}
                className={`py-2 px-2.5 rounded-xl font-semibold border inline-flex items-center justify-center gap-1.5 transition ${
                  metronomeEnabled
                    ? 'bg-indigo-600 text-white border-indigo-500'
                    : 'bg-[#12131c] text-slate-300 border-white/10 hover:bg-white/10'
                }`}
              >
                <Bell className="w-3.5 h-3.5" />
                <span>{isVi ? 'Đếm nhịp' : 'Metronome'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={onToggleFullKeyboard}
              aria-label={t(language, 'keyboardZoom')}
              className="py-2 px-2.5 rounded-xl font-semibold border bg-[#12131c] text-slate-200 border-white/10 hover:bg-white/10 inline-flex items-center justify-center gap-1.5 transition"
            >
              {fullKeyboard ? (
                <Minimize2 className="w-3.5 h-3.5 text-cyan-400" />
              ) : (
                <Maximize2 className="w-3.5 h-3.5 text-cyan-400" />
              )}
              <span>{fullKeyboard ? '88 Phím' : 'Zoom Auto'}</span>
            </button>

            {onToggleTheme && (
              <button
                type="button"
                onClick={onToggleTheme}
                className="py-2 px-2.5 rounded-xl font-semibold border bg-[#12131c] text-slate-200 border-white/10 hover:bg-white/10 inline-flex items-center justify-center gap-1.5 transition"
              >
                {darkTheme ? (
                  <Sun className="w-3.5 h-3.5 text-amber-400" />
                ) : (
                  <Moon className="w-3.5 h-3.5 text-indigo-300" />
                )}
                <span>
                  {darkTheme
                    ? isVi
                      ? 'Nền giấy'
                      : 'Paper'
                    : isVi
                      ? 'Nền tối'
                      : 'Dark'}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setOpenPopover(null);
                onOpenSettings();
              }}
              aria-label={t(language, 'settingsTitle')}
              className="py-2 px-2.5 rounded-xl font-semibold border bg-[#12131c] text-slate-200 border-white/10 hover:bg-white/10 inline-flex items-center justify-center gap-1.5 transition"
            >
              <Settings className="w-3.5 h-3.5 text-slate-300" />
              <span>{t(language, 'settingsTitle')}</span>
            </button>
          </div>
        </div>
      )}

      {/* Desktop Popover: Display & Colors */}
      {openPopover === 'display' && (
        <div className="max-sm:fixed max-sm:inset-x-3 max-sm:bottom-3 max-sm:top-auto max-sm:w-auto max-sm:max-h-[78dvh] max-sm:overflow-y-auto sm:absolute sm:right-3 sm:top-[50px] z-40 w-80 max-w-[94vw] rounded-2xl bg-[#181924] border border-white/15 shadow-2xl p-3.5 space-y-3 text-xs text-slate-100">
          <div className="flex items-center justify-between">
            <span className="font-bold text-slate-100 flex items-center gap-1.5">
              <Palette className="w-4 h-4 text-cyan-400" />
              {isVi ? 'Màu sắc, Hiệu ứng & Nốt nhạc' : 'Colors, Effects & Labels'}
            </span>
            <button
              type="button"
              onClick={() => setOpenPopover(null)}
              className="text-slate-400 hover:text-white text-[11px] font-semibold"
            >
              {t(language, 'done')}
            </button>
          </div>

          <div className="space-y-1.5">
            <div className="text-[11px] text-slate-400 font-semibold">
              {isVi ? 'Chế độ màu thanh nhạc rơi' : 'Note Color Mode'}
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => onUpdateDisplaySettings?.({ noteColorMode: 'hands' })}
                className={`py-1.5 px-2 rounded-lg font-semibold border transition ${
                  noteColorMode === 'hands'
                    ? 'bg-indigo-600 text-white border-indigo-500'
                    : 'bg-[#12131c] text-slate-300 border-white/10'
                }`}
              >
                {isVi ? 'Theo Tay Trái / Phải' : 'By Left / Right Hand'}
              </button>
              <button
                type="button"
                onClick={() => onUpdateDisplaySettings?.({ noteColorMode: 'pitch' })}
                className={`py-1.5 px-2 rounded-lg font-semibold border transition ${
                  noteColorMode === 'pitch'
                    ? 'bg-indigo-600 text-white border-indigo-500'
                    : 'bg-[#12131c] text-slate-300 border-white/10'
                }`}
              >
                {isVi ? '12 Màu Nốt (ColorNotes)' : '12-Pitch Chroma'}
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="text-[11px] text-slate-400 font-semibold">
              {isVi ? 'Màu phím nhạc rơi (Tay trái / Tay phải)' : 'Falling Note Colors (LH / RH)'}
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {COLOR_PRESETS.map((p) => {
                const active = leftHandColor === p.left && rightHandColor === p.right;
                return (
                  <button
                    key={p.name}
                    type="button"
                    onClick={() =>
                      onUpdateDisplaySettings?.({ leftHandColor: p.left, rightHandColor: p.right })
                    }
                    className={`py-1.5 px-1 rounded-lg border text-[10px] font-semibold flex flex-col items-center gap-1 transition ${
                      active
                        ? 'border-cyan-400 bg-cyan-500/15 text-white'
                        : 'border-white/10 bg-[#12131c] text-slate-300 hover:border-slate-500'
                    }`}
                  >
                    <span className="flex items-center gap-1">
                      <span className="w-3 h-3 rounded-full" style={{ background: p.left }} />
                      <span className="w-3 h-3 rounded-full" style={{ background: p.right }} />
                    </span>
                    <span>{p.name}</span>
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1">
              <label className="flex items-center justify-between bg-[#12131c] border border-white/10 rounded-lg px-2.5 py-1.5 cursor-pointer">
                <span className="text-slate-200">{isVi ? 'Tay trái' : 'Left Hand'}</span>
                <input
                  type="color"
                  value={leftHandColor}
                  onChange={(e) => onUpdateDisplaySettings?.({ leftHandColor: e.target.value })}
                  className="w-6 h-5 bg-transparent border-0 cursor-pointer"
                />
              </label>
              <label className="flex items-center justify-between bg-[#12131c] border border-white/10 rounded-lg px-2.5 py-1.5 cursor-pointer">
                <span className="text-slate-200">{isVi ? 'Tay phải' : 'Right Hand'}</span>
                <input
                  type="color"
                  value={rightHandColor}
                  onChange={(e) => onUpdateDisplaySettings?.({ rightHandColor: e.target.value })}
                  className="w-6 h-5 bg-transparent border-0 cursor-pointer"
                />
              </label>
            </div>
          </div>

          <div className="space-y-1.5 pt-2 border-t border-white/10">
            <div className="text-[11px] text-slate-400 font-semibold">
              {isVi ? 'Tên nốt trên phím đàn' : 'Keyboard Labels'}
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  ['c-only', isVi ? 'Chỉ nốt C' : 'C Only'],
                  ['all', isVi ? 'Tất cả' : 'All Keys'],
                  ['off', isVi ? 'Ẩn' : 'Hidden'],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() =>
                    onUpdateDisplaySettings?.({
                      keyboardLabelMode: mode,
                      showKeyLabels: mode !== 'off',
                    })
                  }
                  className={`py-1.5 rounded-lg font-semibold border transition ${
                    keyboardLabelMode === mode
                      ? 'bg-indigo-600 text-white border-indigo-500'
                      : 'bg-[#12131c] text-slate-300 border-white/10'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5 pt-2 border-t border-white/10">
            <div className="text-[11px] text-slate-400 font-semibold">
              {isVi ? 'Chia tay trái / phải' : 'Hand Separation'}
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  ['auto', isVi ? 'Tự động' : 'Auto'],
                  ['pitch', isVi ? 'Chia tại C4' : 'Split C4'],
                  ['swap', isVi ? 'Đảo tay' : 'Swap'],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => onUpdateDisplaySettings?.({ handSplitMode: mode })}
                  className={`py-1.5 rounded-lg font-semibold border transition ${
                    handSplitMode === mode
                      ? 'bg-indigo-600 text-white border-indigo-500'
                      : 'bg-[#12131c] text-slate-300 border-white/10'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2 pt-2 border-t border-white/10">
            <label className="flex items-center justify-between cursor-pointer">
              <span className="text-slate-200 font-medium">
                {isVi
                  ? 'Gợi ý ngón tay 1–5 tự động (Biomechanical)'
                  : 'Biomechanical 1–5 Auto Fingerings'}
              </span>
              <input
                type="checkbox"
                checked={showFingerings}
                onChange={(e) =>
                  onUpdateDisplaySettings?.({ showFingerings: e.target.checked })
                }
                className="w-4 h-4 accent-amber-500"
              />
            </label>
            <label className="flex items-center justify-between cursor-pointer">
              <span className="text-slate-200 font-medium">
                {isVi ? 'Tên nốt trên phím nhạc rơi' : 'Labels on falling notes'}
              </span>
              <input
                type="checkbox"
                checked={showFallingNoteLabels}
                onChange={(e) =>
                  onUpdateDisplaySettings?.({ showFallingNoteLabels: e.target.checked })
                }
                className="w-4 h-4 accent-indigo-500"
              />
            </label>
            <label className="flex items-center justify-between cursor-pointer">
              <span className="text-slate-200 font-medium inline-flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
                {isVi ? 'Hiệu ứng phát sáng & hạt' : 'Glow & spark effects'}
              </span>
              <input
                type="checkbox"
                checked={effectsEnabled}
                onChange={onToggleEffects}
                className="w-4 h-4 accent-indigo-500"
              />
            </label>
            <div className="pt-1.5 border-t border-white/10 space-y-1">
              <label className="flex items-center justify-between cursor-pointer">
                <span className="text-slate-200 font-medium">
                  {isVi
                    ? `Đánh bằng phím máy tính (C${qwertyOctave} · Z/X đổi quãng)`
                    : `Computer QWERTY Piano (C${qwertyOctave} · Z/X octave)`}
                </span>
                <input
                  type="checkbox"
                  checked={qwertyPianoEnabled}
                  onChange={(e) =>
                    onUpdateDisplaySettings?.({ qwertyPianoEnabled: e.target.checked })
                  }
                  className="w-4 h-4 accent-indigo-500"
                />
              </label>
              {qwertyPianoEnabled && (
                <div className="text-[10px] text-slate-400 font-mono">
                  A S D F G H J K L ; &apos; (trắng) · W E T Y U O P (đen)
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </header>
  );
};
