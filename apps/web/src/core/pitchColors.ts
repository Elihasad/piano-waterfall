import type { Hand, NoteColorMode } from './types';

/**
 * Standard 12-pitch pedagogical ChromaNotes / Boomwhackers palette
 * (inspired by MuseScore Studio's built-in `colornotes` extension):
 * C=Red, D=Orange, E=Yellow, F=Green, G=Cyan/Teal, A=Indigo, B=Magenta.
 */
export const PITCH_CLASS_COLORS: readonly [
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  string,
] = [
  '#ef4444', // C  - Red
  '#f97316', // C# - Red-Orange
  '#fb923c', // D  - Orange
  '#f59e0b', // D# - Amber
  '#facc15', // E  - Yellow
  '#4ade80', // F  - Green
  '#10b981', // F# - Emerald
  '#06b6d4', // G  - Teal / Cyan
  '#38bdf8', // G# - Sky Blue
  '#6366f1', // A  - Indigo
  '#a855f7', // A# - Purple
  '#ec4899', // B  - Magenta
];

export function getPitchClassColor(midi: number): string {
  const pc = ((Math.round(midi) % 12) + 12) % 12;
  return PITCH_CLASS_COLORS[pc];
}

export function resolveNoteBarColor(
  midi: number,
  hand: Hand,
  mode: NoteColorMode,
  leftHandColor: string,
  rightHandColor: string,
): string {
  if (mode === 'pitch') {
    return getPitchClassColor(midi);
  }
  return hand === 'left' ? leftHandColor : rightHandColor;
}
