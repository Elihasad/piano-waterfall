export type Hand = 'left' | 'right';

export type NoteLabelMode = 'letters' | 'solfege' | 'off';

export type KeyboardLabelMode = 'c-only' | 'all' | 'off';

export type HandSplitMode = 'auto' | 'pitch' | 'swap';

export type NoteColorMode = 'hands' | 'pitch';

export type StageMode = '2d' | '3d';

export type Camera3DPreset =
  | 'auto'
  | 'treble'
  | 'bass'
  | 'touch'
  | 'level'
  | 'intimate'
  | 'pov';

export type SourceFormat = 'musicxml' | 'mscz' | 'midi' | 'pdf' | 'abc';

export type Language = 'en' | 'vi';

export type SoundPreset = 'grand' | 'studio' | 'bright' | 'electric';

export type PracticeMode = 'listen' | 'wait';

export type FingerNumber = 1 | 2 | 3 | 4 | 5;

export interface NoteEvent {
  id: string;
  midi: number;
  startTimeSec: number;
  durationSec: number;
  /** Optional acoustic sustain duration (extended by MIDI CC64 sustain pedal without cluttering visual bars). */
  sustainSec?: number;
  velocity: number;
  hand: Hand;
  measureNumber: number;
  /** Optional explicit or solver-assigned piano finger (1=thumb .. 5=pinky). */
  finger?: FingerNumber;
}

export interface MeasureEvent {
  number: number;
  startTimeSec: number;
  endTimeSec: number;
  beats: number;
  beatType: number;
}

export interface TempoEvent {
  timeSec: number;
  bpm: number;
}

export type ChordQuality =
  | 'maj'
  | 'min'
  | 'dim'
  | 'aug'
  | 'sus2'
  | 'sus4'
  | 'maj7'
  | 'm7'
  | '7'
  | 'm7b5';

export interface ChordEvent {
  measureNumber: number;
  startTimeSec: number;
  endTimeSec: number;
  rootPc: number; // 0=C .. 11=B
  bassPc: number; // equals rootPc unless slash chord
  quality: ChordQuality;
  symbol: string; // e.g. "C", "Am7", "G/B"
  pitchClasses: number[]; // chord tones in 0..11
}

export interface DetectedKey {
  tonicPc: number; // 0..11
  mode: 'major' | 'minor';
  label: string; // e.g. "C Major", "A Minor"
  scalePcs: number[]; // 7 pitch classes
  diatonicChords: Array<{ roman: string; symbol: string; rootPc: number; quality: ChordQuality }>;
}

export type AccompanimentStyleId =
  | 'ballad-basic'
  | 'ballad-arpeggio'
  | 'pop-groove'
  | 'slow-rock-68'
  | 'waltz-34'
  | 'bolero'
  | 'bossa-nova'
  | 'jazz-swing'
  | 'jazz-ballad'
  | 'jazz-lofi'
  | 'scale-drill';

export type DifficultyTier = 'beginner' | 'intermediate' | 'advanced';

export type PianoGrade =
  | 'Grade 1'
  | 'Grade 2'
  | 'Grade 3'
  | 'Grade 4'
  | 'Grade 5'
  | 'Grade 6'
  | 'Grade 7'
  | 'Grade 8'
  | 'Diploma';

export interface Song {
  id: string;
  title: string;
  composer: string;
  sourceFormat: SourceFormat;
  createdAt: number;
  defaultBpm: number;
  durationSec: number;
  tempoEvents: TempoEvent[];
  measures: MeasureEvent[];
  notes: NoteEvent[];
  minMidi: number;
  maxMidi: number;
  chords?: ChordEvent[];
  detectedKey?: DetectedKey;
  difficulty?: DifficultyTier;
  grade?: PianoGrade;
  gradeNum?: number; // 1..9 (9 = Diploma)
}

export interface HandControlState {
  left: { audio: boolean; visual: boolean };
  right: { audio: boolean; visual: boolean };
}

export interface AppSettings {
  language: Language;
  soundPreset: SoundPreset;
  omrServerUrl: string;
  noteLabelMode: NoteLabelMode;
  showKeyLabels: boolean;
  showFallingNoteLabels: boolean;
  keyboardLabelMode: KeyboardLabelMode;
  leftHandColor: string;
  rightHandColor: string;
  noteColorMode?: NoteColorMode;
  showGrandStaff?: boolean;
  showFingerings?: boolean;
  acousticRealism?: boolean;
  stageMode?: StageMode;
  show3dHands?: boolean;
  show3dWaterfall?: boolean;
  camera3dPreset?: Camera3DPreset;
  cinematic3d?: boolean;
  leftHandVolume?: number;
  rightHandVolume?: number;
  reverbMix?: number;
  stringsPadEnabled?: boolean;
  stringsPadVolume?: number;
  countInEnabled?: boolean;
  midiRemoteEnabled?: boolean;
  handSplitMode: HandSplitMode;
  qwertyPianoEnabled?: boolean;
  qwertyOctave?: number;
  effectsEnabled: boolean;
}
