import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Box, ChevronDown, Hand, Loader2, Music2, Pause, Play, SkipBack, SlidersHorizontal, Square } from 'lucide-react';
import { MidiInputManager, type MidiDeviceState } from './audio/midiInput';
import { PianoSynth } from './audio/pianoSynth';
import { PlaybackClock, type PlaybackSnapshot } from './audio/playbackClock';
import { AppShell, type AppView } from './components/AppShell';
import { ArrangeView } from './components/ArrangeView';
import { ChordRibbon } from './components/ChordRibbon';
import { GrandStaffStrip } from './components/GrandStaffStrip';
import { HomeView } from './components/HomeView';
import { LibraryView } from './components/LibraryView';
import { NoteQuizView } from './components/NoteQuizView';
import { PianoStage } from './components/PianoStage';
import { PracticePathDrawer, type PracticeStepConfig } from './components/PracticePathDrawer';
import { SettingsModal } from './components/SettingsModal';
import { TheoryView } from './components/TheoryView';
import { TopBar } from './components/TopBar';
import { VideoExportModal, type VideoExportConfig } from './components/VideoExportModal';
import {
  StudioVideoRecorder,
  type RecordedVideoResult,
} from './core/videoExporter';
import { ACCOMPANIMENT_STYLES } from './core/accompaniment/accompanimentGenerator';
import { analyzeSongHarmony } from './core/accompaniment/harmonyAnalyzer';
import { t } from './core/i18n';
import {
  loadFavoriteIds,
  loadPracticeStats,
  recordPracticeDelta,
  toggleFavoriteId,
} from './core/practiceStats';
import { MAX_QWERTY_OCTAVE, MIN_QWERTY_OCTAVE, qwertyCodeToMidi } from './core/qwertyPiano';
import {
  deleteSong,
  getSettings,
  saveSettings,
  saveSong,
  seedDemoSongsIfEmpty,
} from './core/storage';
import { useScreenWakeLock } from './core/wakeLock';
import type {
  AccompanimentStyleId,
  AppSettings,
  HandControlState,
  NoteLabelMode,
  PracticeMode,
  Song,
  SoundPreset,
} from './core/types';
import { DEMO_SONGS } from './data/demoSongs';

const LABEL_CYCLE: NoteLabelMode[] = ['letters', 'solfege', 'off'];
const LazyPianoStage3D = lazy(() => import('./components/PianoStage3D'));

export default function App() {
  const player = useMemo(() => new PianoSynth(), []);
  const clock = useMemo(() => {
    const c = new PlaybackClock(player);
    c.setLeadInSec(2.4);
    return c;
  }, [player]);

  const [activeView, setActiveView] = useState<AppView>('home');
  const [songs, setSongs] = useState<Song[]>(DEMO_SONGS);
  const [originalSong, setOriginalSong] = useState<Song>(DEMO_SONGS[0]);
  const [accompanimentSong, setAccompanimentSong] = useState<Song | null>(null);
  const [activeStyleId, setActiveStyleId] = useState<AccompanimentStyleId>('ballad-basic');
  const currentSong = accompanimentSong ?? originalSong;

  const [settings, setSettings] = useState<AppSettings>(() => {
    const loaded = getSettings();
    player.setPreset(loaded.soundPreset);
    player.setReverbMix?.(loaded.reverbMix ?? 0.35);
    player.setStringsPad?.(loaded.stringsPadEnabled ?? false, loaded.stringsPadVolume ?? 0.45);
    player.setAcousticRealism?.(loaded.acousticRealism ?? true);
    clock.setHandSplitMode(loaded.handSplitMode ?? 'auto');
    clock.setHandVolumes(loaded.leftHandVolume ?? 1.0, loaded.rightHandVolume ?? 1.0);
    clock.setCountIn(loaded.countInEnabled ?? true);
    return loaded;
  });
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const [fullKeyboard, setFullKeyboard] = useState(false);
  const [darkTheme, setDarkTheme] = useState<boolean>(() => {
    try {
      return localStorage.getItem('pw-theme') === 'dark';
    } catch {
      return false;
    }
  });
  const [showPracticePath, setShowPracticePath] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showVideoExport, setShowVideoExport] = useState(false);
  const [isRecordingVideo, setIsRecordingVideo] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);
  const [recordedVideo, setRecordedVideo] = useState<RecordedVideoResult | null>(null);
  const [videoExportError, setVideoExportError] = useState<string | null>(null);
  const videoRecorderRef = useRef<StudioVideoRecorder | null>(null);
  const playerContainerRef = useRef<HTMLDivElement | null>(null);
  const [focusMode, setFocusMode] = useState(false);
  const [requestedPopover, setRequestedPopover] = useState<'hands' | 'display' | null>(null);
  const [libraryInitialTab, setLibraryInitialTab] = useState<'my' | 'catalog' | 'favorites'>('my');
  const [practiceStats, setPracticeStats] = useState(() => loadPracticeStats());
  const [favoriteIds, setFavoriteIds] = useState<string[]>(() => loadFavoriteIds());

  const handleUserNoteRecorded = useCallback(() => {
    setPracticeStats(recordPracticeDelta(0, 1));
  }, []);

  const handleToggleFavorite = useCallback((songId: string) => {
    setFavoriteIds(toggleFavoriteId(songId));
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.classList.toggle('theme-dark', darkTheme);
    try {
      localStorage.setItem('pw-theme', darkTheme ? 'dark' : 'paper');
    } catch {
      // ignore
    }
  }, [darkTheme]);
  const [isPortraitMobile, setIsPortraitMobile] = useState(false);
  const [midiState, setMidiState] = useState<MidiDeviceState>({
    supported: false,
    connectedNames: [],
  });
  const externalPressedRef = useRef<Set<number>>(new Set());
  const heldQwertyRef = useRef<Map<string, number>>(new Map());
  const midiManagerRef = useRef<MidiInputManager | null>(null);

  const [snapshot, setSnapshot] = useState<PlaybackSnapshot>(() => {
    clock.loadSong(DEMO_SONGS[0]);
    return clock.getSnapshot();
  });

  useEffect(() => {
    let mounted = true;
    void seedDemoSongsIfEmpty().then((loaded) => {
      if (!mounted || loaded.length === 0) return;
      setSongs(loaded);
      setOriginalSong(loaded[0]);
      setAccompanimentSong(null);
      clock.loadSong(loaded[0]);
      setSnapshot(clock.getSnapshot());
    });
    return () => {
      mounted = false;
    };
  }, [clock]);

  const connectMidi = useCallback(() => {
    midiManagerRef.current?.disconnect();
    const manager = new MidiInputManager({
      onNoteOn: (midi, velocity) => {
        if (settingsRef.current.midiRemoteEnabled) {
          if (midi === 21) {
            void player.unlock();
            clock.togglePlay();
            setSnapshot(clock.getSnapshot());
            return;
          }
          if (midi === 22) {
            clock.restart();
            setSnapshot(clock.getSnapshot());
            return;
          }
          if (midi === 23) {
            const nextMode = clock.getSnapshot().practiceMode === 'wait' ? 'listen' : 'wait';
            clock.setPracticeMode(nextMode);
            setSnapshot(clock.getSnapshot());
            return;
          }
        }
        externalPressedRef.current.add(midi);
        void player.unlock();
        player.playNote(midi, 1.2, velocity);
        clock.handleUserNoteOn(midi);
        handleUserNoteRecorded();
        setSnapshot(clock.getSnapshot());
      },
      onNoteOff: (midi) => {
        externalPressedRef.current.delete(midi);
        clock.handleUserNoteOff(midi);
      },
      onDevicesChange: (state) => {
        setMidiState(state);
      },
    });
    midiManagerRef.current = manager;
    void manager.connect();
  }, [clock, player, handleUserNoteRecorded]);

  useEffect(() => {
    connectMidi();
    return () => midiManagerRef.current?.disconnect();
  }, [connectMidi]);

  // Keep mobile screen awake while actively playing or practicing hands-free in Wait Mode
  useScreenWakeLock(
    activeView === 'player' && (snapshot.isPlaying || snapshot.practiceMode === 'wait'),
  );

  // Track active practice duration in 5-second ticks while playing
  useEffect(() => {
    if (!snapshot.isPlaying) return;
    const timerId = window.setInterval(() => {
      setPracticeStats(recordPracticeDelta(5, 0));
    }, 5000);
    return () => window.clearInterval(timerId);
  }, [snapshot.isPlaying]);

  useEffect(() => {
    const checkOrientation = () => {
      setIsPortraitMobile(window.innerWidth < 600 && window.innerHeight > window.innerWidth);
    };
    checkOrientation();
    window.addEventListener('resize', checkOrientation);
    return () => window.removeEventListener('resize', checkOrientation);
  }, []);

  const selectSong = useCallback(
    (song: Song) => {
      setOriginalSong(song);
      setAccompanimentSong(null);
      clock.loadSong(song);
      setSnapshot(clock.getSnapshot());
      setActiveView('player');
    },
    [clock],
  );

  const handleApplyAccompaniment = useCallback(
    (accSong: Song, styleId: AccompanimentStyleId) => {
      setActiveStyleId(styleId);
      setAccompanimentSong(accSong);
      clock.loadSong(accSong);
      clock.play();
      setSnapshot(clock.getSnapshot());
      setActiveView('player');
    },
    [clock],
  );

  const handleReturnOriginal = useCallback(() => {
    setAccompanimentSong(null);
    clock.loadSong(originalSong);
    setSnapshot(clock.getSnapshot());
  }, [clock, originalSong]);

  const liveHarmony = useMemo(() => {
    if (currentSong.chords && currentSong.detectedKey) {
      return { key: currentSong.detectedKey, chords: currentSong.chords };
    }
    return analyzeSongHarmony(currentSong);
  }, [currentSong]);

  const activeStyleMeta = useMemo(
    () => ACCOMPANIMENT_STYLES.find((s) => s.id === activeStyleId),
    [activeStyleId],
  );

  const handleImportSong = useCallback(async (song: Song) => {
    await saveSong(song);
    setSongs((prev) => [song, ...prev.filter((s) => s.id !== song.id)]);
  }, []);

  const handleDeleteSong = useCallback(
    async (id: string) => {
      await deleteSong(id);
      const next = songs.filter((s) => s.id !== id);
      setSongs(next);
      if (originalSong.id === id && next.length > 0) {
        // Silently switch active song in background without leaving the Library view
        setOriginalSong(next[0]);
        setAccompanimentSong(null);
        clock.loadSong(next[0]);
        setSnapshot(clock.getSnapshot());
      }
    },
    [songs, originalSong.id, clock],
  );

  const handleUpdateSettings = useCallback(
    (partial: Partial<AppSettings>) => {
      const updated = saveSettings(partial);
      if (partial.soundPreset) {
        player.setPreset(partial.soundPreset);
      }
      if (partial.reverbMix !== undefined) {
        player.setReverbMix?.(partial.reverbMix);
      }
      if (partial.stringsPadEnabled !== undefined || partial.stringsPadVolume !== undefined) {
        player.setStringsPad?.(
          updated.stringsPadEnabled ?? false,
          updated.stringsPadVolume ?? 0.45,
        );
      }
      if (partial.acousticRealism !== undefined) {
        player.setAcousticRealism?.(updated.acousticRealism ?? true);
      }
      if (partial.leftHandVolume !== undefined || partial.rightHandVolume !== undefined) {
        clock.setHandVolumes(updated.leftHandVolume ?? 1.0, updated.rightHandVolume ?? 1.0);
      }
      if (partial.countInEnabled !== undefined) {
        clock.setCountIn(updated.countInEnabled ?? true);
        setSnapshot(clock.getSnapshot());
      }
      if (partial.handSplitMode) {
        clock.setHandSplitMode(partial.handSplitMode);
        setSnapshot(clock.getSnapshot());
      }
      setSettings(updated);
    },
    [player, clock],
  );

  const handleTogglePlay = useCallback(() => {
    void player.unlock();
    const willPlay = !clock.getSnapshot().isPlaying;
    clock.togglePlay();
    setSnapshot(clock.getSnapshot());
    // Auto-collapse toolbar on short mobile landscape screens when starting playback
    if (willPlay && typeof window !== 'undefined' && window.innerHeight < 500) {
      setFocusMode(true);
    }
  }, [clock, player]);

  const handleRestart = useCallback(() => {
    clock.restart();
    setSnapshot(clock.getSnapshot());
  }, [clock]);

  const handleStepMeasure = useCallback(
    (delta: -1 | 1) => {
      clock.stepMeasure(delta);
      setSnapshot(clock.getSnapshot());
    },
    [clock],
  );

  const handleSeek = useCallback(
    (sec: number) => {
      clock.seek(sec);
      setSnapshot(clock.getSnapshot());
    },
    [clock],
  );

  const handleSpeedChange = useCallback(
    (ratio: number) => {
      clock.setSpeedRatio(ratio);
      setSnapshot(clock.getSnapshot());
    },
    [clock],
  );

  const handleTransposeChange = useCallback(
    (semitones: number) => {
      clock.setTranspose(semitones);
      setSnapshot(clock.getSnapshot());
    },
    [clock],
  );

  const handlePracticeModeChange = useCallback(
    (mode: PracticeMode) => {
      clock.setPracticeMode(mode);
      setSnapshot(clock.getSnapshot());
    },
    [clock],
  );

  const handleSoundPresetChange = useCallback(
    (preset: SoundPreset) => {
      handleUpdateSettings({ soundPreset: preset });
    },
    [handleUpdateSettings],
  );

  const handleLoopChange = useCallback(
    (enabled: boolean, start?: number, end?: number) => {
      clock.setLoop(enabled, start, end);
      setSnapshot(clock.getSnapshot());
    },
    [clock],
  );

  const handleHandsChange = useCallback(
    (hands: HandControlState) => {
      clock.setHands(hands);
      setSnapshot(clock.getSnapshot());
    },
    [clock],
  );

  const handleToggleMetronome = useCallback(() => {
    const next = !clock.getSnapshot().metronomeEnabled;
    clock.setMetronome(next);
    setSnapshot(clock.getSnapshot());
  }, [clock]);

  const stopVideoRecording = useCallback(async () => {
    const rec = videoRecorderRef.current;
    if (!rec) return;
    videoRecorderRef.current = null;
    setIsRecordingVideo(false);
    try {
      const result = await rec.stop();
      setRecordedVideo((prev) => {
        if (prev?.url) URL.revokeObjectURL(prev.url);
        return result;
      });
      setShowVideoExport(true);
    } catch (err) {
      setVideoExportError(err instanceof Error ? err.message : String(err));
      setShowVideoExport(true);
    }
  }, []);

  const handleStartVideoRecording = useCallback(
    async (cfg: VideoExportConfig) => {
      setVideoExportError(null);
      try {
        await player.unlock();
        if (cfg.restartFromBeginning) {
          clock.restart();
          clock.play();
          setSnapshot(clock.getSnapshot());
        } else if (!clock.getVisualState().isPlaying) {
          clock.play();
          setSnapshot(clock.getSnapshot());
        }

        const recorder = new StudioVideoRecorder({
          preset: cfg.preset,
          title: currentSong.title,
          composer: currentSong.composer,
          keyLabel: liveHarmony.key?.label,
          bpm: currentSong.defaultBpm * clock.getSnapshot().speedRatio,
          durationSec: currentSong.durationSec,
          showIntroTitle: cfg.showIntroTitle,
          showProgressBar: cfg.showProgressBar,
          includeGrandStaff: cfg.includeGrandStaff,
          audioStream: player.getRecordingStream?.() ?? null,
          getSourceCanvases: () => {
            const root = playerContainerRef.current;
            if (!root) return { stageCanvas: null, staffCanvas: null };
            const stageCanvas = root.querySelector<HTMLCanvasElement>(
              'canvas[aria-label="Piano Waterfall Canvas"], [aria-label="3D Concert Piano Stage"] canvas',
            );
            const staffCanvas = root.querySelector<HTMLCanvasElement>(
              '[title*="Grand Staff"] canvas',
            );
            return { stageCanvas, staffCanvas };
          },
          getPlaybackState: () => {
            const vis = clock.getVisualState();
            const activeChord = liveHarmony.chords.find(
              (c) => vis.currentTimeSec >= c.startTimeSec && vis.currentTimeSec < c.endTimeSec,
            );
            return {
              currentTimeSec: vis.currentTimeSec,
              chordSymbol: activeChord?.symbol,
            };
          },
        });

        recorder.start();
        videoRecorderRef.current = recorder;
        setRecordingSec(0);
        setIsRecordingVideo(true);
        setShowVideoExport(false);
      } catch (err) {
        setVideoExportError(err instanceof Error ? err.message : String(err));
      }
    },
    [clock, currentSong, liveHarmony.chords, liveHarmony.key?.label, player],
  );

  // Live REC duration counter & automatic stop when song finishes
  useEffect(() => {
    if (!isRecordingVideo) return;
    const tId = window.setInterval(() => {
      setRecordingSec((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(tId);
  }, [isRecordingVideo]);

  useEffect(() => {
    if (
      isRecordingVideo &&
      !snapshot.isPlaying &&
      snapshot.currentTimeSec >= currentSong.durationSec - 0.05
    ) {
      void stopVideoRecording();
    }
  }, [isRecordingVideo, snapshot.isPlaying, snapshot.currentTimeSec, currentSong.durationSec, stopVideoRecording]);

  const handleApplyPracticeStep = useCallback(
    (cfg: PracticeStepConfig) => {
      clock.setLoop(cfg.loopEnabled, cfg.startMeasure, cfg.endMeasure);
      clock.setSpeedRatio(cfg.speedRatio);
      clock.setHands(cfg.hands);
      clock.setPracticeMode(cfg.practiceMode);
      const startMeasureObj = currentSong.measures[cfg.startMeasure - 1];
      clock.seek(startMeasureObj ? startMeasureObj.startTimeSec : 0);
      void player.unlock();
      clock.play();
      setSnapshot(clock.getSnapshot());
    },
    [clock, currentSong.measures, player],
  );

  const handleCycleNoteLabelMode = useCallback(() => {
    const idx = LABEL_CYCLE.indexOf(settings.noteLabelMode);
    const nextMode = LABEL_CYCLE[(idx + 1) % LABEL_CYCLE.length];
    handleUpdateSettings({ noteLabelMode: nextMode });
  }, [settings.noteLabelMode, handleUpdateSettings]);

  // Desktop keyboard shortcuts + Computer QWERTY Piano (active in Player view)
  useEffect(() => {
    const qwertyEnabled = settings.qwertyPianoEnabled ?? true;
    const qwertyOctave = settings.qwertyOctave ?? 4;

    const releaseAllQwerty = () => {
      if (heldQwertyRef.current.size === 0) return;
      const midis = new Set(heldQwertyRef.current.values());
      heldQwertyRef.current.clear();
      for (const midi of midis) {
        externalPressedRef.current.delete(midi);
        clock.handleUserNoteOff(midi);
      }
      setSnapshot(clock.getSnapshot());
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (activeView !== 'player' || showSettings || showPracticePath) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }

      if (qwertyEnabled) {
        if (e.code === 'KeyZ') {
          e.preventDefault();
          if (!e.repeat) {
            handleUpdateSettings({
              qwertyOctave: Math.max(MIN_QWERTY_OCTAVE, qwertyOctave - 1),
            });
          }
          return;
        }
        if (e.code === 'KeyX') {
          e.preventDefault();
          if (!e.repeat) {
            handleUpdateSettings({
              qwertyOctave: Math.min(MAX_QWERTY_OCTAVE, qwertyOctave + 1),
            });
          }
          return;
        }

        const midi = qwertyCodeToMidi(e.code, qwertyOctave);
        if (midi !== null) {
          e.preventDefault();
          if (!e.repeat && !heldQwertyRef.current.has(e.code)) {
            heldQwertyRef.current.set(e.code, midi);
            externalPressedRef.current.add(midi);
            void player.unlock();
            player.playNote(midi, 1.1, 0.82);
            clock.handleUserNoteOn(midi);
            handleUserNoteRecorded();
            setSnapshot(clock.getSnapshot());
          }
          return;
        }
      }

      if (e.code === 'Escape' && focusMode) {
        e.preventDefault();
        setFocusMode(false);
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        handleTogglePlay();
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        handleStepMeasure(-1);
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        handleStepMeasure(1);
      } else if (e.key.toLowerCase() === 'r') {
        handleRestart();
      } else if (e.code === 'BracketLeft' || (!qwertyEnabled && e.key.toLowerCase() === 'l')) {
        const s = clock.getSnapshot();
        handleLoopChange(!s.loopEnabled, s.loopStartMeasure, s.loopEndMeasure);
      } else if (e.key.toLowerCase() === 'm') {
        handleToggleMetronome();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      const midi = heldQwertyRef.current.get(e.code);
      if (midi === undefined) return;
      heldQwertyRef.current.delete(e.code);
      const stillHeld = Array.from(heldQwertyRef.current.values()).includes(midi);
      if (!stillHeld) {
        externalPressedRef.current.delete(midi);
        clock.handleUserNoteOff(midi);
        setSnapshot(clock.getSnapshot());
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', releaseAllQwerty);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', releaseAllQwerty);
      releaseAllQwerty();
    };
  }, [
    activeView,
    focusMode,
    showSettings,
    showPracticePath,
    settings.qwertyPianoEnabled,
    settings.qwertyOctave,
    clock,
    player,
    handleUpdateSettings,
    handleUserNoteRecorded,
    handleTogglePlay,
    handleStepMeasure,
    handleRestart,
    handleLoopChange,
    handleToggleMetronome,
  ]);

  return (
    <AppShell
      activeView={activeView}
      language={settings.language}
      darkTheme={darkTheme}
      midiDevices={midiState.connectedNames}
      onNavigate={(view) => {
        if (view !== 'player' && snapshot.isPlaying) {
          clock.pause();
          setSnapshot(clock.getSnapshot());
        }
        setActiveView(view);
      }}
      onToggleLanguage={() =>
        handleUpdateSettings({ language: settings.language === 'en' ? 'vi' : 'en' })
      }
      onToggleTheme={() => setDarkTheme((d) => !d)}
      onOpenSettings={() => setShowSettings(true)}
    >
      {activeView === 'home' && (
        <HomeView
          language={settings.language}
          songs={songs}
          currentSong={currentSong}
          practiceStats={practiceStats}
          onNavigate={setActiveView}
          onSelectSong={selectSong}
          onOpenGrandStaffPlayer={() => {
            handleUpdateSettings({ showGrandStaff: true });
            setActiveView('player');
          }}
          onOpen3DStagePlayer={() => {
            handleUpdateSettings({ stageMode: '3d' });
            setActiveView('player');
          }}
          onOpenMixerPlayer={() => {
            setRequestedPopover('hands');
            setActiveView('player');
          }}
          onOpenColorDisplayPlayer={() => {
            setRequestedPopover('display');
            setActiveView('player');
          }}
          onOpenFavoritesLibrary={() => {
            setLibraryInitialTab('favorites');
            setActiveView('library');
          }}
          onArrangeSong={(song) => {
            setOriginalSong(song);
            setAccompanimentSong(null);
            clock.loadSong(song);
            setSnapshot(clock.getSnapshot());
            setActiveView('arrange');
          }}
        />
      )}

      {activeView === 'player' && (
        <div ref={playerContainerRef} className="relative flex flex-col w-full h-full bg-[#0c0e16]">
          {!focusMode && (
            <>
              <TopBar
                language={settings.language}
                song={currentSong}
                isPlaying={snapshot.isPlaying}
                currentTimeSec={snapshot.currentTimeSec}
                speedRatio={snapshot.speedRatio}
                transpose={snapshot.transpose}
                loopEnabled={snapshot.loopEnabled}
                loopStartMeasure={snapshot.loopStartMeasure}
                loopEndMeasure={snapshot.loopEndMeasure}
                metronomeEnabled={snapshot.metronomeEnabled}
                practiceMode={snapshot.practiceMode}
                waitingMidis={snapshot.waitingMidis}
                midiDevices={midiState.connectedNames}
                soundPreset={settings.soundPreset}
                hands={snapshot.hands}
                noteLabelMode={settings.noteLabelMode}
                effectsEnabled={settings.effectsEnabled}
                showFallingNoteLabels={settings.showFallingNoteLabels ?? true}
                keyboardLabelMode={settings.keyboardLabelMode ?? 'c-only'}
                leftHandColor={settings.leftHandColor ?? '#4ade80'}
                rightHandColor={settings.rightHandColor ?? '#22d3ee'}
                noteColorMode={settings.noteColorMode ?? 'hands'}
                showGrandStaff={settings.showGrandStaff ?? false}
                showFingerings={settings.showFingerings ?? true}
                acousticRealism={settings.acousticRealism ?? true}
                stageMode={settings.stageMode ?? '2d'}
                leftHandVolume={settings.leftHandVolume ?? 1.0}
                rightHandVolume={settings.rightHandVolume ?? 1.0}
                reverbMix={settings.reverbMix ?? 0.35}
                stringsPadEnabled={settings.stringsPadEnabled ?? false}
                stringsPadVolume={settings.stringsPadVolume ?? 0.45}
                countInEnabled={settings.countInEnabled ?? true}
                midiRemoteEnabled={settings.midiRemoteEnabled ?? false}
                handSplitMode={settings.handSplitMode ?? 'auto'}
                qwertyPianoEnabled={settings.qwertyPianoEnabled ?? true}
                qwertyOctave={settings.qwertyOctave ?? 4}
                fullKeyboard={fullKeyboard}
                darkTheme={darkTheme}
                isAccompanimentActive={Boolean(accompanimentSong)}
                onTogglePlay={handleTogglePlay}
                onRestart={handleRestart}
                onStepMeasure={handleStepMeasure}
                onSeek={handleSeek}
                onSpeedChange={handleSpeedChange}
                onTransposeChange={handleTransposeChange}
                onLoopChange={handleLoopChange}
                onPracticeModeChange={handlePracticeModeChange}
                onSoundPresetChange={handleSoundPresetChange}
                onHandsChange={handleHandsChange}
                onCycleNoteLabelMode={handleCycleNoteLabelMode}
                onToggleEffects={() =>
                  handleUpdateSettings({ effectsEnabled: !settings.effectsEnabled })
                }
                onUpdateDisplaySettings={handleUpdateSettings}
                onToggleFullKeyboard={() => setFullKeyboard((v) => !v)}
                onToggleFocusMode={() => setFocusMode(true)}
                onToggleTheme={() => setDarkTheme((d) => !d)}
                onToggleMetronome={handleToggleMetronome}
                onOpenPracticePath={() => setShowPracticePath(true)}
                onOpenAccompaniment={() => {
                  if (snapshot.isPlaying) {
                    clock.pause();
                    setSnapshot(clock.getSnapshot());
                  }
                  setActiveView('arrange');
                }}
                onOpenTheory={() => {
                  if (snapshot.isPlaying) {
                    clock.pause();
                    setSnapshot(clock.getSnapshot());
                  }
                  setActiveView('theory');
                }}
                onOpenQuiz={() => {
                  if (snapshot.isPlaying) {
                    clock.pause();
                    setSnapshot(clock.getSnapshot());
                  }
                  setActiveView('quiz');
                }}
                onOpenHome={() => {
                  if (snapshot.isPlaying) {
                    clock.pause();
                    setSnapshot(clock.getSnapshot());
                  }
                  setActiveView('home');
                }}
                onOpenLibrary={() => {
                  if (snapshot.isPlaying) {
                    clock.pause();
                    setSnapshot(clock.getSnapshot());
                  }
                  setActiveView('library');
                }}
                onOpenSettings={() => setShowSettings(true)}
                onOpenVideoExport={() => {
                  setVideoExportError(null);
                  setShowVideoExport(true);
                }}
                isRecordingVideo={isRecordingVideo}
                requestedPopover={requestedPopover}
                onClearRequestedPopover={() => setRequestedPopover(null)}
              />

              {!isPortraitMobile && (
                <ChordRibbon
                  language={settings.language}
                  detectedKey={liveHarmony.key}
                  chords={liveHarmony.chords}
                  currentTimeSec={snapshot.currentTimeSec}
                  transpose={snapshot.transpose}
                  noteLabelMode={settings.noteLabelMode}
                  isAccompanimentActive={Boolean(accompanimentSong)}
                  activeStyleLabel={
                    activeStyleMeta
                      ? settings.language === 'vi'
                        ? activeStyleMeta.nameVi
                        : activeStyleMeta.nameEn
                      : undefined
                  }
                  onOpenStudio={() => setActiveView('arrange')}
                  onReturnOriginal={handleReturnOriginal}
                />
              )}
            </>
          )}

          {/* Keep 60fps Live Grand Staff Strip available even in Zen Focus Mode */}
          {(settings.showGrandStaff ?? false) && (
            <GrandStaffStrip
              song={currentSong}
              clock={clock}
              transpose={snapshot.transpose}
              hands={snapshot.hands}
              handSplitMode={settings.handSplitMode ?? 'auto'}
              noteColorMode={settings.noteColorMode ?? 'hands'}
              leftHandColor={settings.leftHandColor ?? '#4ade80'}
              rightHandColor={settings.rightHandColor ?? '#22d3ee'}
              waitingMidis={snapshot.waitingMidis}
              detectedKey={liveHarmony.key}
              showFingerings={settings.showFingerings ?? true}
              darkTheme={darkTheme}
              onSeek={handleSeek}
            />
          )}

          {/* Ultra-minimal OpenPiano-style floating pills in Zen Focus Mode */}
          {focusMode && (
            <div className="pointer-events-none absolute top-2 left-2 right-2 z-30 safe-top flex items-center justify-between gap-1.5">
              <div className="pointer-events-auto flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleTogglePlay}
                  aria-label={snapshot.isPlaying ? t(settings.language, 'pause') : t(settings.language, 'play')}
                  className="w-9 h-9 flex items-center justify-center rounded-full bg-black/65 hover:bg-black/85 backdrop-blur border border-amber-300/40 text-amber-200 shadow-lg active:scale-95 transition"
                >
                  {snapshot.isPlaying ? (
                    <Pause className="w-4 h-4 fill-current" />
                  ) : (
                    <Play className="w-4 h-4 fill-current ml-0.5" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleRestart}
                  aria-label={t(settings.language, 'restart')}
                  className="w-8 h-8 flex items-center justify-center rounded-full bg-black/55 hover:bg-black/80 backdrop-blur border border-white/15 text-white/90 shadow-lg active:scale-95 transition"
                >
                  <SkipBack className="w-3.5 h-3.5" />
                </button>
                <span className="hidden sm:inline-block px-2.5 py-1 rounded-full bg-black/50 backdrop-blur border border-white/10 text-[11px] font-medium text-white/90 max-w-[200px] truncate">
                  {currentSong.title}
                </span>
              </div>

              <div className="pointer-events-auto flex items-center gap-1">
                <button
                  type="button"
                  onClick={() =>
                    handleUpdateSettings({
                      stageMode: (settings.stageMode ?? '2d') === '3d' ? '2d' : '3d',
                    })
                  }
                  aria-label="Toggle 3D Stage"
                  className={`inline-flex items-center gap-1 px-2.5 h-8 rounded-full backdrop-blur border text-[11px] font-bold shadow-lg active:scale-95 transition ${
                    (settings.stageMode ?? '2d') === '3d'
                      ? 'bg-amber-400/25 border-amber-300/60 text-amber-200'
                      : 'bg-black/55 border-white/15 text-white/80'
                  }`}
                >
                  <Box className="w-3 h-3" />
                  <span>{(settings.stageMode ?? '2d') === '3d' ? '3D' : '2D'}</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    handleUpdateSettings({ showFingerings: !(settings.showFingerings ?? true) })
                  }
                  aria-label="Toggle 1-5 fingerings"
                  className={`inline-flex items-center gap-1 px-2.5 h-8 rounded-full backdrop-blur border text-[11px] font-bold shadow-lg active:scale-95 transition ${
                    (settings.showFingerings ?? true)
                      ? 'bg-amber-500/25 border-amber-400/50 text-amber-200'
                      : 'bg-black/55 border-white/15 text-white/75'
                  }`}
                >
                  <Hand className="w-3 h-3" />
                  <span>1-5</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    handleUpdateSettings({ showGrandStaff: !(settings.showGrandStaff ?? false) })
                  }
                  aria-label="Toggle Grand Staff"
                  className={`inline-flex items-center gap-1 px-2.5 h-8 rounded-full backdrop-blur border text-[11px] font-bold shadow-lg active:scale-95 transition ${
                    (settings.showGrandStaff ?? false)
                      ? 'bg-indigo-500/35 border-indigo-400/60 text-indigo-100'
                      : 'bg-black/55 border-white/15 text-white/75'
                  }`}
                >
                  <Music2 className="w-3 h-3" />
                  <span className="hidden sm:inline">
                    {settings.language === 'vi' ? 'Sheet' : 'Sheet'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setFocusMode(false)}
                  aria-label={settings.language === 'vi' ? 'Hiện thanh điều khiển' : 'Show controls'}
                  className="inline-flex items-center gap-1 px-2.5 h-8 rounded-full bg-black/65 hover:bg-black/85 backdrop-blur border border-white/20 text-white text-[11px] font-semibold shadow-lg active:scale-95 transition"
                >
                  <SlidersHorizontal className="w-3 h-3" />
                  <span>{settings.language === 'vi' ? 'Menu' : 'Menu'}</span>
                  <ChevronDown className="w-3 h-3" />
                </button>
              </div>
            </div>
          )}

          {/* Live Floating REC Pill while Recording Video (excluded from captured canvas!) */}
          {isRecordingVideo && (
            <div className="absolute top-14 left-1/2 -translate-x-1/2 z-40 flex items-center gap-2 px-3 py-1.5 rounded-full bg-rose-600/95 text-white text-xs font-bold shadow-2xl border border-rose-300/50 backdrop-blur">
              <span className="w-2.5 h-2.5 rounded-full bg-white animate-pulse" />
              <span className="font-mono tabular-nums">
                REC {String(Math.floor(recordingSec / 60)).padStart(2, '0')}:
                {String(recordingSec % 60).padStart(2, '0')}
              </span>
              <button
                type="button"
                onClick={() => void stopVideoRecording()}
                className="ml-1 px-2.5 py-0.5 rounded-full bg-black/35 hover:bg-black/55 text-[11px] font-bold inline-flex items-center gap-1 transition"
              >
                <Square className="w-2.5 h-2.5 fill-current" />
                <span>{settings.language === 'vi' ? 'Dừng & Xuất' : 'Stop & Save'}</span>
              </button>
            </div>
          )}

          {(settings.stageMode ?? '2d') === '3d' ? (
            <Suspense
              fallback={
                <div className="flex-1 w-full h-full bg-[#0a090d] flex flex-col items-center justify-center gap-2.5 text-amber-200/90">
                  <Loader2 className="w-6 h-6 animate-spin text-amber-300" />
                  <span className="text-xs font-semibold tracking-wide">
                    {settings.language === 'vi'
                      ? 'Đang dựng sân khấu Piano 3D...'
                      : 'Preparing 3D Concert Piano...'}
                  </span>
                </div>
              }
            >
              <LazyPianoStage3D
                language={settings.language}
                song={currentSong}
                clock={clock}
                player={player}
                leftHandColor={settings.leftHandColor ?? '#4ade80'}
                rightHandColor={settings.rightHandColor ?? '#22d3ee'}
                noteColorMode={settings.noteColorMode ?? 'hands'}
                handSplitMode={settings.handSplitMode ?? 'auto'}
                show3dHands={settings.show3dHands ?? true}
                show3dWaterfall={settings.show3dWaterfall ?? true}
                cameraPreset={settings.camera3dPreset ?? 'auto'}
                cinematic={settings.cinematic3d ?? false}
                externalPressedMidis={externalPressedRef.current}
                score={snapshot.score}
                isSongFinished={
                  !snapshot.isPlaying && snapshot.currentTimeSec >= currentSong.durationSec - 0.02
                }
                onChangeCameraPreset={(preset) =>
                  handleUpdateSettings({ camera3dPreset: preset })
                }
                onToggle3dHands={() =>
                  handleUpdateSettings({ show3dHands: !(settings.show3dHands ?? true) })
                }
                onToggle3dWaterfall={() =>
                  handleUpdateSettings({ show3dWaterfall: !(settings.show3dWaterfall ?? true) })
                }
                onToggleCinematic={() =>
                  handleUpdateSettings({ cinematic3d: !(settings.cinematic3d ?? false) })
                }
                onOpenVideoExport={() => {
                  setVideoExportError(null);
                  setShowVideoExport(true);
                }}
                onSwitchTo2D={() => handleUpdateSettings({ stageMode: '2d' })}
                onTogglePlay={handleTogglePlay}
                onStepMeasure={handleStepMeasure}
                onRestart={handleRestart}
                onUserNotePlayed={handleUserNoteRecorded}
                onSnapshotTick={setSnapshot}
              />
            </Suspense>
          ) : (
            <PianoStage
              language={settings.language}
              song={currentSong}
              clock={clock}
              player={player}
              transpose={snapshot.transpose}
              noteLabelMode={settings.noteLabelMode}
              showKeyLabels={settings.showKeyLabels}
              showFallingNoteLabels={settings.showFallingNoteLabels ?? true}
              keyboardLabelMode={settings.keyboardLabelMode ?? 'c-only'}
              leftHandColor={settings.leftHandColor ?? '#4ade80'}
              rightHandColor={settings.rightHandColor ?? '#22d3ee'}
              noteColorMode={settings.noteColorMode ?? 'hands'}
              handSplitMode={settings.handSplitMode ?? 'auto'}
              showFingerings={settings.showFingerings ?? true}
              effectsEnabled={settings.effectsEnabled}
              fullKeyboard={fullKeyboard}
              externalPressedMidis={externalPressedRef.current}
              score={snapshot.score}
              isSongFinished={
                !snapshot.isPlaying && snapshot.currentTimeSec >= currentSong.durationSec - 0.02
              }
              onRestart={handleRestart}
              onUserNotePlayed={handleUserNoteRecorded}
              onSnapshotTick={setSnapshot}
            />
          )}

          {showPracticePath && (
            <PracticePathDrawer
              key={currentSong.id}
              language={settings.language}
              song={currentSong}
              onApplyStep={handleApplyPracticeStep}
              onClose={() => setShowPracticePath(false)}
            />
          )}
        </div>
      )}

      {activeView === 'library' && (
        <LibraryView
          language={settings.language}
          songs={songs}
          currentSongId={originalSong.id}
          initialTab={libraryInitialTab}
          favoriteIds={favoriteIds}
          onToggleFavorite={handleToggleFavorite}
          onSelectSong={selectSong}
          onArrangeSong={(song) => {
            setOriginalSong(song);
            setAccompanimentSong(null);
            clock.loadSong(song);
            setSnapshot(clock.getSnapshot());
            setActiveView('arrange');
          }}
          onImportSong={handleImportSong}
          onDeleteSong={handleDeleteSong}
        />
      )}

      {activeView === 'arrange' && (
        <ArrangeView
          key={originalSong.id}
          language={settings.language}
          originalSong={originalSong}
          isAccompanimentActive={Boolean(accompanimentSong)}
          activeStyleId={activeStyleId}
          onApplyAccompaniment={handleApplyAccompaniment}
          onReturnOriginal={() => {
            handleReturnOriginal();
            setActiveView('player');
          }}
        />
      )}

      {activeView === 'theory' && (
        <TheoryView
          language={settings.language}
          player={player}
          detectedKey={liveHarmony.key}
          onStartLessonSong={selectSong}
        />
      )}

      {activeView === 'quiz' && (
        <NoteQuizView
          key={currentSong.id}
          language={settings.language}
          song={currentSong}
          player={player}
        />
      )}

      {showSettings && (
        <SettingsModal
          settings={settings}
          midiDevices={midiState.connectedNames}
          midiSupported={midiState.supported}
          onReconnectMidi={connectMidi}
          onSave={handleUpdateSettings}
          onClose={() => setShowSettings(false)}
        />
      )}

      {showVideoExport && (
        <VideoExportModal
          language={settings.language}
          songTitle={currentSong.title}
          stageMode={settings.stageMode ?? '2d'}
          hasGrandStaffVisible={settings.showGrandStaff ?? false}
          recordedResult={recordedVideo}
          errorMessage={videoExportError}
          onStartRecording={(cfg) => void handleStartVideoRecording(cfg)}
          onDiscardResult={() => {
            if (recordedVideo?.url) URL.revokeObjectURL(recordedVideo.url);
            setRecordedVideo(null);
            setVideoExportError(null);
          }}
          onClose={() => setShowVideoExport(false)}
        />
      )}
    </AppShell>
  );
}
