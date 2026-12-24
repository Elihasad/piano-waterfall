import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Play,
  Pause,
  SkipBack,
  ChevronLeft,
  ChevronRight,
  Repeat,
  Sliders,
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
  const [openPopover, setOpenPopover] = useState<'hands' | 'tools' | 'sound' | 'display' | null>(
    requestedPopover,
  );

  // Desktop mouse-wheel + left/right chevron scroll support (never traps controls off-screen!)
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
    const el = toolbarRef.current;
    if (!el) return;
    el.scrollBy({ left: delta, behavior: 'smooth' });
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
    <header className="relative z-20 safe-top bg-white border-b border-[#e7e3d9] px-1.5 sm:px-2 lg:px-3 pt-1 lg:pt-1.5 pb-1 select-none text-[#14151c]">
      {/* Row 1: Grouped Zero-Clip Studio Toolbar + Mouse-Wheel & Chevron Scroll Guard */}
      <div className="relative flex items-center">
        {/* Left Scroll Chevron Cue (only appears when scrolled right) */}
        {canScrollLeft && (
          <button
            type="button"
            onClick={() => scrollToolbarBy(-220)}
            aria-label={isVi ? 'Cuộn trái' : 'Scroll left'}
            className="absolute left-0 top-1/2 -translate-y-1/2 z-20 w-7 h-7 rounded-full bg-white/95 border border-[#e7e3d9] shadow-md flex items-center justify-center text-[#14151c] hover:bg-[#eceefe] transition"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
        )}

        <div
          ref={toolbarRef}
          onScroll={updateScrollArrows}
          onWheel={handleToolbarWheel}
          className="flex items-center justify-between gap-1 lg:gap-1.5 w-full overflow-x-auto no-scrollbar pb-1 touch-pan-x"
        >
          {/* Cluster A: Navigation + Transport */}
          <div className="flex items-center gap-1 shrink-0">
            {onOpenHome && (
              <button
                type="button"
                onClick={onOpenHome}
                aria-label={isVi ? 'Trang chủ' : 'Home'}
                title={isVi ? 'Trang chủ' : 'Home'}
                className="w-7 h-7 sm:w-8 sm:h-8 flex items-center justify-center rounded-full bg-[#f8f6f1] hover:bg-[#edeae2] border border-[#e7e3d9] text-[#4a4f5e] shrink-0 transition"
              >
                <Home className="w-3.5 h-3.5" />
              </button>
            )}

            <button
              type="button"
              onClick={onOpenLibrary}
              aria-label={t(language, 'libraryBtn')}
              title={song.title}
              className="flex items-center gap-1 px-2 sm:px-2.5 h-7 sm:h-8 rounded-full bg-[#f8f6f1] hover:bg-[#edeae2] border border-[#e7e3d9] active:scale-95 text-[#14151c] shrink-0 transition"
            >
              <Library className="w-3.5 h-3.5 text-[#4f46e5] shrink-0" />
              <span className="text-[11px] font-bold max-w-[82px] sm:max-w-[116px] lg:max-w-[144px] truncate">
                {song.title}
              </span>
            </button>

            {/* Tight Transport Capsule */}
            <div className="flex items-center gap-0.5 bg-[#f8f6f1] border border-[#e7e3d9] rounded-full p-0.5 shrink-0">
              <button
                type="button"
                onClick={onRestart}
                aria-label={t(language, 'restart')}
                className="w-6 h-6 sm:w-7 sm:h-7 flex items-center justify-center rounded-full hover:bg-[#edeae2] active:scale-95 text-[#4a4f5e]"
              >
                <SkipBack className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => onStepMeasure(-1)}
                aria-label={t(language, 'prevMeasure')}
                className="w-6 h-6 sm:w-7 sm:h-7 flex items-center justify-center rounded-full hover:bg-[#edeae2] active:scale-95 text-[#4a4f5e]"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={onTogglePlay}
                aria-label={isPlaying ? t(language, 'pause') : t(language, 'play')}
                className="w-7 h-6 sm:w-8 sm:h-7 flex items-center justify-center rounded-full bg-[#14151c] hover:bg-[#2a2d3d] active:scale-95 text-white shadow-sm"
              >
                {isPlaying ? (
                  <Pause className="w-3.5 h-3.5" />
                ) : (
                  <Play className="w-3.5 h-3.5 ml-0.5 fill-current" />
                )}
              </button>
              <button
                type="button"
                onClick={() => onStepMeasure(1)}
                aria-label={t(language, 'nextMeasure')}
                className="w-6 h-6 sm:w-7 sm:h-7 flex items-center justify-center rounded-full hover:bg-[#edeae2] active:scale-95 text-[#4a4f5e]"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Cluster B: Primary Stage, Practice Mode & Tempo */}
          <div className="flex items-center gap-1 shrink-0">
            {/* 2D <-> 3D Concert Stage */}
            <button
              type="button"
              onClick={() =>
                onUpdateDisplaySettings?.({ stageMode: stageMode === '3d' ? '2d' : '3d' })
              }
              aria-label={isVi ? 'Chuyển chế độ Sân khấu 3D' : 'Toggle 3D Concert Stage'}
              aria-pressed={stageMode === '3d'}
              className={`flex items-center gap-1 px-2 h-7 sm:h-8 rounded-full text-[11px] font-extrabold shrink-0 border transition ${
                stageMode === '3d'
                  ? 'bg-[#14151c] text-amber-300 border-amber-400/70 shadow-sm'
                  : 'bg-[#fef9e7] text-[#9a6700] border-[#e5c158]/60 hover:bg-[#fcf0c8]'
              }`}
            >
              <Box className="w-3 h-3" />
              <span>{stageMode === '3d' ? '3D' : '3D'}</span>
            </button>

            {/* Live Grand Staff Sheet */}
            <button
              type="button"
              onClick={() => onUpdateDisplaySettings?.({ showGrandStaff: !showGrandStaff })}
              aria-label={isVi ? 'Bản nhạc 5 dòng' : 'Grand Staff Sheet'}
              aria-pressed={showGrandStaff}
              className={`flex items-center gap-1 px-2 h-7 sm:h-8 rounded-full text-[11px] font-bold shrink-0 border transition ${
                showGrandStaff
                  ? 'bg-[#4f46e5] text-white border-[#4f46e5] shadow-sm'
                  : 'bg-[#eceefe] text-[#4f46e5] border-[#4f46e5]/35 hover:bg-[#dfe2fd]'
              }`}
            >
              <Music2 className="w-3 h-3" />
              <span>{isVi ? 'Sheet' : 'Sheet'}</span>
            </button>

            {/* Biomechanical 1-5 Auto Fingerings */}
            <button
              type="button"
              onClick={() => onUpdateDisplaySettings?.({ showFingerings: !showFingerings })}
              aria-label={isVi ? 'Gợi ý ngón tay 1-5' : 'Auto 1-5 Fingerings'}
              aria-pressed={showFingerings}
              className={`flex items-center gap-1 px-2 h-7 sm:h-8 rounded-full text-[11px] font-bold shrink-0 border transition ${
                showFingerings
                  ? 'bg-[#fef3c7] text-[#92400e] border-[#f59e0b]/60'
                  : 'bg-[#f8f6f1] text-[#4a4f5e] border-[#e7e3d9] hover:bg-[#edeae2]'
              }`}
            >
              <HandIcon className="w-3 h-3" />
              <span>1-5</span>
            </button>

            {/* Practice Mode: Listen vs Wait (MIDI) */}
            <button
              type="button"
              onClick={() => onPracticeModeChange(practiceMode === 'listen' ? 'wait' : 'listen')}
              aria-label={t(language, 'practiceMode')}
              className={`flex items-center gap-1 px-2 h-7 sm:h-8 rounded-full text-[11px] font-semibold shrink-0 border transition ${
                practiceMode === 'wait'
                  ? 'bg-[#faefdb] text-[#c0822a] border-[#c0822a]/50'
                  : 'bg-[#f8f6f1] text-[#4a4f5e] border-[#e7e3d9] hover:bg-[#edeae2]'
              }`}
            >
              <Usb
                className={`w-3 h-3 ${midiConnected ? 'text-[#2f9e6c]' : 'text-[#888d9c]'}`}
              />
              <span>
                {practiceMode === 'wait' ? t(language, 'modeWait') : t(language, 'modeListen')}
              </span>
            </button>

            {/* BPM Compact Stepper */}
            <div className="flex items-center gap-0.5 bg-[#f8f6f1] border border-[#e7e3d9] rounded-full px-1.5 h-7 sm:h-8 shrink-0">
              <button
                type="button"
                onClick={() => onSpeedChange(Math.max(0.25, +(speedRatio - 0.1).toFixed(2)))}
                aria-label={t(language, 'decreaseSpeed')}
                className="w-5 h-5 flex items-center justify-center rounded-full hover:bg-[#edeae2] text-[#4a4f5e]"
              >
                <Minus className="w-2.5 h-2.5" />
              </button>
              <button
                type="button"
                onClick={() => onSpeedChange(speedRatio === 1 ? 0.7 : speedRatio === 0.7 ? 0.5 : 1)}
                title={t(language, 'bpm')}
                className="text-[11px] font-bold font-mono text-[#14151c] min-w-[30px] text-center tabular-nums"
              >
                {effectiveBpm}
              </button>
              <button
                type="button"
                onClick={() => onSpeedChange(Math.min(2.0, +(speedRatio + 0.1).toFixed(2)))}
                aria-label={t(language, 'increaseSpeed')}
                className="w-5 h-5 flex items-center justify-center rounded-full hover:bg-[#edeae2] text-[#4a4f5e]"
              >
                <Plus className="w-2.5 h-2.5" />
              </button>
            </div>

            {/* Note Label Mode (C D E / Do Re / Off) */}
            <button
              type="button"
              onClick={onCycleNoteLabelMode}
              aria-label={t(language, 'noteLabels')}
              className="px-2 h-7 sm:h-8 rounded-full bg-[#f8f6f1] hover:bg-[#edeae2] border border-[#e7e3d9] text-[11px] font-bold text-[#4f46e5] shrink-0"
            >
              {labelButtonText}
            </button>
          </div>

          {/* Cluster C: Grouped Studio Popovers (Zero Overflow on Desktop!) */}
          <div className="flex items-center gap-1 shrink-0">
            {/* Sound Preset Popover */}
            <button
              type="button"
              onClick={() => setOpenPopover(openPopover === 'sound' ? null : 'sound')}
              aria-label={t(language, 'soundPreset')}
              className={`flex items-center gap-1 px-2 h-7 sm:h-8 rounded-full text-[11px] font-semibold shrink-0 border transition ${
                openPopover === 'sound'
                  ? 'bg-[#eceefe] text-[#4f46e5] border-[#4f46e5]/40'
                  : 'bg-[#f8f6f1] text-[#4a4f5e] border-[#e7e3d9] hover:bg-[#edeae2]'
              }`}
            >
              <Piano className="w-3 h-3 text-[#4f46e5]" />
              <span>{soundShortLabel}</span>
            </button>

            {/* Mixer & Hands Popover */}
            <button
              type="button"
              onClick={() => setOpenPopover(openPopover === 'hands' ? null : 'hands')}
              aria-label={t(language, 'handsTitle')}
              className={`flex items-center gap-1 px-2 h-7 sm:h-8 rounded-full text-[11px] font-bold shrink-0 border transition ${
                openPopover === 'hands' || stringsPadEnabled || midiRemoteEnabled
                  ? 'bg-[#eceefe] text-[#4f46e5] border-[#4f46e5]/40'
                  : 'bg-[#f8f6f1] text-[#14151c] border-[#e7e3d9] hover:bg-[#edeae2]'
              }`}
            >
              <Sliders className="w-3 h-3 text-[#4f46e5]" />
              <span>Mixer</span>
              <span className="inline-flex items-center gap-0.5">
                <span
                  className="w-2 h-2 rounded-full"
                  style={{ background: hands.left.visual ? leftHandColor : '#d0ccc2' }}
                />
                <span
                  className="w-2 h-2 rounded-full"
                  style={{ background: hands.right.visual ? rightHandColor : '#d0ccc2' }}
                />
              </span>
            </button>

            {/* Practice Tools Popover (Path, Loop A-B, Tone, Metronome, Zoom 88, Theme, Settings) */}
            <button
              type="button"
              onClick={() => setOpenPopover(openPopover === 'tools' ? null : 'tools')}
              aria-label={isVi ? 'Công cụ luyện tập (Loop, Tone, Nhịp)' : 'Practice Tools'}
              className={`flex items-center gap-1 px-2 h-7 sm:h-8 rounded-full text-[11px] font-semibold shrink-0 border transition ${
                openPopover === 'tools' || hasActiveTool
                  ? 'bg-[#eceefe] text-[#4f46e5] border-[#4f46e5]/45'
                  : 'bg-[#f8f6f1] text-[#4a4f5e] border-[#e7e3d9] hover:bg-[#edeae2]'
              }`}
            >
              <Wrench className="w-3 h-3" />
              <span>{isVi ? 'Công cụ' : 'Tools'}</span>
              {loopEnabled && (
                <span className="px-1 rounded bg-[#4f46e5] text-white text-[9px] font-mono">
                  {loopStartMeasure}-{loopEndMeasure}
                </span>
              )}
              {transpose !== 0 && (
                <span className="px-1 rounded bg-amber-500 text-white text-[9px] font-mono">
                  {transpose > 0 ? `+${transpose}` : transpose}
                </span>
              )}
              {metronomeEnabled && <Bell className="w-2.5 h-2.5 text-[#4f46e5]" />}
            </button>

            {/* Display & Colors Popover */}
            <button
              type="button"
              onClick={() => setOpenPopover(openPopover === 'display' ? null : 'display')}
              aria-label={isVi ? 'Màu sắc & Hiệu ứng' : 'Display & Colors'}
              className={`flex items-center gap-1 px-2 h-7 sm:h-8 rounded-full text-[11px] font-semibold shrink-0 border transition ${
                openPopover === 'display' || noteColorMode === 'pitch'
                  ? 'bg-[#4f46e5] text-white border-[#4f46e5]'
                  : 'bg-[#f8f6f1] text-[#4a4f5e] border-[#e7e3d9] hover:bg-[#edeae2]'
              }`}
            >
              <Palette className="w-3 h-3" />
              <span className="hidden xl:inline">{isVi ? 'Hiển thị' : 'Display'}</span>
            </button>

            {/* 1-Tap Zen Fullscreen */}
            {onToggleFocusMode && (
              <button
                type="button"
                onClick={onToggleFocusMode}
                aria-label={isVi ? 'Chế độ Zen toàn màn hình' : 'Zen Focus Mode'}
                title={isVi ? 'Chế độ Zen toàn màn hình (Esc thoát)' : 'Zen Focus Mode (Esc to exit)'}
                className="flex items-center gap-1 px-2 h-7 sm:h-8 rounded-full bg-[#14151c] hover:bg-[#2a2d3d] text-white text-[11px] font-semibold shrink-0 transition"
              >
                <Maximize2 className="w-3 h-3" />
                <span className="hidden sm:inline">Zen</span>
              </button>
            )}
          </div>
        </div>

        {/* Right Scroll Chevron Cue (only appears when toolbar has hidden items on narrow viewports) */}
        {canScrollRight && (
          <button
            type="button"
            onClick={() => scrollToolbarBy(220)}
            aria-label={isVi ? 'Cuộn phải' : 'Scroll right'}
            className="absolute right-0 top-1/2 -translate-y-1/2 z-20 w-7 h-7 rounded-full bg-white/95 border border-[#e7e3d9] shadow-md flex items-center justify-center text-[#14151c] hover:bg-[#eceefe] transition"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Row 2: Slim Scrubber Progress Bar + Wait Mode indicator */}
      <div className="flex items-center gap-1.5 lg:gap-2 text-[10px] lg:text-[11px] text-slate-400">
        <span className="font-mono tabular-nums min-w-[66px] lg:min-w-[76px]">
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
          className="flex-1 h-1 lg:h-1.5 accent-violet-500 bg-[#2c2e3b] rounded-lg cursor-pointer"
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
        <span className="font-mono tabular-nums text-slate-400 min-w-[48px] text-right">
          {t(language, 'measureShort')} {currentMeasure}/{maxMeasure}
        </span>
      </div>

      {/* Click-outside backdrop when any popover is open */}
      {openPopover && (
        <div
          className="fixed inset-0 z-30 bg-black/25 sm:bg-transparent"
          onClick={() => setOpenPopover(null)}
        />
      )}

      {/* Popover: Sound Presets */}
      {openPopover === 'sound' && (
        <div className="max-sm:fixed max-sm:inset-x-3 max-sm:bottom-3 max-sm:top-auto max-sm:w-auto sm:absolute sm:right-24 sm:top-[48px] z-40 w-60 rounded-2xl bg-[#1e202b] border border-[#323548] shadow-2xl p-3 space-y-1.5">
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
                  : 'bg-[#15161f] text-slate-200 hover:bg-[#2a2d3d]'
              }`}
            >
              {name}
            </button>
          ))}
        </div>
      )}

      {/* Popover: Hands Independent Controls + Studio Mixer */}
      {openPopover === 'hands' && (
        <div className="max-sm:fixed max-sm:inset-x-3 max-sm:bottom-3 max-sm:top-auto max-sm:w-auto max-sm:max-h-[75dvh] max-sm:overflow-y-auto sm:absolute sm:right-14 sm:top-[48px] z-40 w-72 rounded-2xl bg-[#1e202b] border border-[#323548] shadow-2xl p-3 space-y-2.5">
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
              className="py-1.5 rounded-lg bg-[#2a2d3d] hover:bg-[#35394d] text-[11px] font-semibold text-slate-100"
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
              className="py-1.5 rounded-lg bg-cyan-950/60 hover:bg-cyan-900/60 text-[11px] font-semibold text-cyan-300"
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
              className="py-1.5 rounded-lg bg-emerald-950/60 hover:bg-emerald-900/60 text-[11px] font-semibold text-emerald-300"
            >
              {t(language, 'leftOnly')}
            </button>
          </div>

          <div className="flex items-center justify-between bg-[#15161f] rounded-lg px-2.5 py-2">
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
                    : 'bg-[#242632] text-slate-500'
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
                    : 'bg-[#242632] text-slate-500'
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

          <div className="flex items-center justify-between bg-[#15161f] rounded-lg px-2.5 py-2">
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
                    : 'bg-[#242632] text-slate-500'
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
                    : 'bg-[#242632] text-slate-500'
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

          <div className="pt-2 border-t border-[#323548] space-y-2 text-[11px]">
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

            <div className="pt-1 border-t border-[#323548]/70 space-y-1.5">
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

      {/* Popover: Consolidated Practice Tools (Path, Loop A-B, Tone, Metronome, 88-Key Zoom, Theme, Settings) */}
      {openPopover === 'tools' && (
        <div className="max-sm:fixed max-sm:inset-x-3 max-sm:bottom-3 max-sm:top-auto max-sm:w-auto max-sm:max-h-[78dvh] max-sm:overflow-y-auto sm:absolute sm:right-6 sm:top-[48px] z-40 w-72 rounded-2xl bg-[#1e202b] border border-[#323548] shadow-2xl p-3.5 space-y-3 text-xs text-slate-100">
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

          {/* 4-Bar Practice Path & Export Video CTAs */}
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

          {/* A-B Loop Section */}
          <div className="rounded-xl bg-[#15161f] border border-[#2c2e3b] p-2.5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-200 inline-flex items-center gap-1.5">
                <Repeat className="w-3.5 h-3.5 text-violet-400" />
                {t(language, 'loopSectionTitle')}
              </span>
              <button
                type="button"
                onClick={() => onLoopChange(!loopEnabled, loopStartMeasure, loopEndMeasure)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold ${
                  loopEnabled ? 'bg-violet-600 text-white' : 'bg-[#2a2d3d] text-slate-300'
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
                  className="bg-[#121216] border border-[#2c2e3b] rounded-lg px-2 py-1 text-slate-100 font-mono"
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
                  className="bg-[#121216] border border-[#2c2e3b] rounded-lg px-2 py-1 text-slate-100 font-mono"
                />
              </label>
            </div>
          </div>

          {/* Transpose (Tone) */}
          <div className="flex items-center justify-between rounded-xl bg-[#15161f] border border-[#2c2e3b] px-3 py-2">
            <span className="font-semibold text-slate-200">
              {isVi ? 'Dịch tông (Transpose)' : 'Transpose (Tone)'}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => onTransposeChange(transpose - 1)}
                aria-label={t(language, 'decreaseTone')}
                className="w-7 h-7 rounded-lg bg-[#242632] hover:bg-[#323548] flex items-center justify-center"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onTransposeChange(0)}
                className="font-mono font-bold text-amber-300 min-w-[28px] text-center"
                title={isVi ? 'Nhấn để đặt lại 0' : 'Click to reset to 0'}
              >
                {transpose > 0 ? `+${transpose}` : transpose}
              </button>
              <button
                type="button"
                onClick={() => onTransposeChange(transpose + 1)}
                aria-label={t(language, 'increaseTone')}
                className="w-7 h-7 rounded-lg bg-[#242632] hover:bg-[#323548] flex items-center justify-center"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Quick Toggles Grid: Metronome, Keyboard Zoom 88/Auto, Theme, Settings */}
          <div className="grid grid-cols-2 gap-1.5">
            {onToggleMetronome && (
              <button
                type="button"
                onClick={onToggleMetronome}
                aria-label={isVi ? 'Máy đếm nhịp' : 'Metronome'}
                className={`py-2 px-2.5 rounded-xl font-semibold border inline-flex items-center justify-center gap-1.5 transition ${
                  metronomeEnabled
                    ? 'bg-indigo-600 text-white border-indigo-500'
                    : 'bg-[#15161f] text-slate-300 border-[#2c2e3b] hover:bg-[#242632]'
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
              className="py-2 px-2.5 rounded-xl font-semibold border bg-[#15161f] text-slate-200 border-[#2c2e3b] hover:bg-[#242632] inline-flex items-center justify-center gap-1.5 transition"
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
                className="py-2 px-2.5 rounded-xl font-semibold border bg-[#15161f] text-slate-200 border-[#2c2e3b] hover:bg-[#242632] inline-flex items-center justify-center gap-1.5 transition"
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
              className="py-2 px-2.5 rounded-xl font-semibold border bg-[#15161f] text-slate-200 border-[#2c2e3b] hover:bg-[#242632] inline-flex items-center justify-center gap-1.5 transition"
            >
              <Settings className="w-3.5 h-3.5 text-slate-300" />
              <span>{t(language, 'settingsTitle')}</span>
            </button>
          </div>
        </div>
      )}

      {/* Popover: Live Display, Colors, Effects & Note Labels */}
      {openPopover === 'display' && (
        <div className="max-sm:fixed max-sm:inset-x-3 max-sm:bottom-3 max-sm:top-auto max-sm:w-auto max-sm:max-h-[78dvh] max-sm:overflow-y-auto sm:absolute sm:right-3 sm:top-[48px] z-40 w-80 max-w-[94vw] rounded-2xl bg-[#181922] border border-[#2c2e3b] shadow-2xl p-3.5 space-y-3 text-xs text-slate-100">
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

          {/* Color Mode: Hands vs 12-Pitch ColorNotes */}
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
                    : 'bg-[#121216] text-slate-300 border-[#2c2e3b]'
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
                    : 'bg-[#121216] text-slate-300 border-[#2c2e3b]'
                }`}
              >
                {isVi ? '12 Màu Nốt (ColorNotes)' : '12-Pitch Chroma'}
              </button>
            </div>
          </div>

          {/* Preset Palettes */}
          <div className="space-y-1.5">
            <div className="text-[11px] text-slate-400 font-semibold">
              {isVi
                ? 'Màu phím nhạc rơi (Tay trái / Tay phải)'
                : 'Falling Note Colors (LH / RH)'}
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
                        : 'border-[#2c2e3b] bg-[#121216] text-slate-300 hover:border-slate-500'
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
              <label className="flex items-center justify-between bg-[#121216] border border-[#2c2e3b] rounded-lg px-2.5 py-1.5 cursor-pointer">
                <span className="text-slate-200">{isVi ? 'Tay trái' : 'Left Hand'}</span>
                <input
                  type="color"
                  value={leftHandColor}
                  onChange={(e) => onUpdateDisplaySettings?.({ leftHandColor: e.target.value })}
                  className="w-6 h-5 bg-transparent border-0 cursor-pointer"
                />
              </label>
              <label className="flex items-center justify-between bg-[#121216] border border-[#2c2e3b] rounded-lg px-2.5 py-1.5 cursor-pointer">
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

          {/* Piano Keyboard Labels */}
          <div className="space-y-1.5 pt-2 border-t border-[#2c2e3b]">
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
                      : 'bg-[#121216] text-slate-300 border-[#2c2e3b]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Hand Split Override */}
          <div className="space-y-1.5 pt-2 border-t border-[#2c2e3b]">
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
                      : 'bg-[#121216] text-slate-300 border-[#2c2e3b]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Toggles: Fingerings, Falling Note Labels, Effects & QWERTY */}
          <div className="space-y-2 pt-2 border-t border-[#2c2e3b]">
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
            <div className="pt-1.5 border-t border-[#2c2e3b] space-y-1">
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
