import { clampMidi } from './noteNames';

/**
 * Standard DAW / Virtual-Piano QWERTY keymap (physical KeyboardEvent.code)
 * mapped as semitone offsets from base C (default C4 = MIDI 60):
 *
 *   Black keys:   W(C#)  E(D#)        T(F#)  Y(G#)  U(A#)        O(C#+1) P(D#+1)
 *   White keys:  A(C)   S(D)   D(E)  F(F)   G(G)   H(A)   J(B)  K(C+1)  L(D+1)  ;(E+1)  '(F+1)
 *
 * Octave shift: `KeyZ` = -1 octave, `KeyX` = +1 octave (clamped to C1..C6 base).
 */
export const QWERTY_SEMITONE_BY_CODE: Readonly<Record<string, number>> = {
  KeyA: 0, // C
  KeyW: 1, // C#
  KeyS: 2, // D
  KeyE: 3, // D#
  KeyD: 4, // E
  KeyF: 5, // F
  KeyT: 6, // F#
  KeyG: 7, // G
  KeyY: 8, // G#
  KeyU: 10, // A#
  KeyH: 9, // A
  KeyJ: 11, // B
  KeyK: 12, // C (+1 oct)
  KeyO: 13, // C# (+1 oct)
  KeyL: 14, // D (+1 oct)
  KeyP: 15, // D# (+1 oct)
  Semicolon: 16, // E (+1 oct)
  Quote: 17, // F (+1 oct)
};

export const MIN_QWERTY_OCTAVE = 2; // C2 = 36
export const MAX_QWERTY_OCTAVE = 6; // C6 = 84

export function qwertyCodeToMidi(code: string, baseOctave = 4): number | null {
  const offset = QWERTY_SEMITONE_BY_CODE[code];
  if (offset === undefined) return null;
  const clampedOct = Math.max(MIN_QWERTY_OCTAVE, Math.min(MAX_QWERTY_OCTAVE, baseOctave));
  const baseMidi = (clampedOct + 1) * 12; // C4 -> (4+1)*12 = 60
  return clampMidi(baseMidi + offset);
}
