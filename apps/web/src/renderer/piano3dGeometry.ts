import { MAX_PIANO_MIDI, MIN_PIANO_MIDI } from '../core/noteNames';

export interface Key3DSpec {
  midi: number;
  isBlack: boolean;
  /** Center X in Three.js world units (centered around 0 across 88 keys). */
  x: number;
  /** Key width along X. */
  width: number;
  /** Key length along +Z from hinge line (z = 0). */
  length: number;
  /** Top resting surface Y. */
  topY: number;
  /** Center Z of key geometry. */
  centerZ: number;
  /** Natural finger landing Z on this key. */
  touchZ: number;
}

const BLACK_PCS = new Set([1, 3, 6, 8, 10]);

// Authentic piano black-key offset fractions relative to the seam between adjacent white keys
const BLACK_OFFSET_FROM_LEFT_WHITE: Record<number, number> = {
  1: 0.44, // C# slightly left
  3: 0.56, // D# slightly right
  6: 0.42, // F# slightly left
  8: 0.50, // G# centered
  10: 0.58, // A# slightly right
};

export const WHITE_KEY_PITCH_X = 0.236;
export const WHITE_KEY_WIDTH = 0.224;
export const WHITE_KEY_LENGTH = 1.48;
export const WHITE_KEY_HEIGHT = 0.21;

export const BLACK_KEY_WIDTH = 0.132;
export const BLACK_KEY_LENGTH = 0.92;
export const BLACK_KEY_HEIGHT = 0.16;

export const TOTAL_WHITE_KEYS_88 = 52;
export const KEYBOARD_TOTAL_WIDTH = TOTAL_WHITE_KEYS_88 * WHITE_KEY_PITCH_X;

let cachedSpecs: Key3DSpec[] | null = null;
let cachedByMidi: Map<number, Key3DSpec> | null = null;

/**
 * Computes exact real-world 3D layout coordinates for all 88 piano keys (A0=21 .. C8=108),
 * centered symmetrically around X = 0 with hinge line at Z = 0 and white key top at Y = 0.
 */
export function getPiano3DKeySpecs(): {
  keys: Key3DSpec[];
  byMidi: Map<number, Key3DSpec>;
} {
  if (cachedSpecs && cachedByMidi) {
    return { keys: cachedSpecs, byMidi: cachedByMidi };
  }

  const startX = -KEYBOARD_TOTAL_WIDTH / 2;
  const keys: Key3DSpec[] = [];
  const byMidi = new Map<number, Key3DSpec>();

  let whiteIdx = 0;
  let lastWhiteLeftX = startX;

  for (let midi = MIN_PIANO_MIDI; midi <= MAX_PIANO_MIDI; midi++) {
    const pc = midi % 12;
    const isBlack = BLACK_PCS.has(pc);

    if (!isBlack) {
      const leftX = startX + whiteIdx * WHITE_KEY_PITCH_X;
      const centerX = leftX + WHITE_KEY_PITCH_X / 2;
      const spec: Key3DSpec = {
        midi,
        isBlack: false,
        x: centerX,
        width: WHITE_KEY_WIDTH,
        length: WHITE_KEY_LENGTH,
        topY: 0,
        centerZ: WHITE_KEY_LENGTH / 2,
        touchZ: WHITE_KEY_LENGTH * 0.78,
      };
      keys.push(spec);
      byMidi.set(midi, spec);
      lastWhiteLeftX = leftX;
      whiteIdx++;
    } else {
      const seamOffset = BLACK_OFFSET_FROM_LEFT_WHITE[pc] ?? 0.5;
      const centerX = lastWhiteLeftX + WHITE_KEY_PITCH_X * (0.5 + seamOffset);
      const spec: Key3DSpec = {
        midi,
        isBlack: true,
        x: centerX,
        width: BLACK_KEY_WIDTH,
        length: BLACK_KEY_LENGTH,
        topY: 0.115,
        centerZ: BLACK_KEY_LENGTH / 2,
        touchZ: BLACK_KEY_LENGTH * 0.74,
      };
      keys.push(spec);
      byMidi.set(midi, spec);
    }
  }

  cachedSpecs = keys;
  cachedByMidi = byMidi;
  return { keys, byMidi };
}
