import { describe, expect, it } from 'vitest';
import { MAX_PIANO_MIDI, MIN_PIANO_MIDI } from '../../core/noteNames';
import {
  getPiano3DKeySpecs,
  KEYBOARD_TOTAL_WIDTH,
  TOTAL_WHITE_KEYS_88,
} from '../piano3dGeometry';

describe('3D Concert Piano Key Geometry (88 keys)', () => {
  it('generates all 88 keys centered symmetrically around X = 0 with 52 white and 36 black keys', () => {
    const { keys, byMidi } = getPiano3DKeySpecs();
    expect(keys.length).toBe(88);
    expect(byMidi.size).toBe(88);

    const whites = keys.filter((k) => !k.isBlack);
    const blacks = keys.filter((k) => k.isBlack);
    expect(whites.length).toBe(TOTAL_WHITE_KEYS_88);
    expect(blacks.length).toBe(36);

    // Strictly monotonic X order across all 88 keys from A0 (21) to C8 (108)
    for (let i = 1; i < keys.length; i++) {
      expect(keys[i].x).toBeGreaterThan(keys[i - 1].x);
    }

    // Symmetrical span centered around 0
    const first = byMidi.get(MIN_PIANO_MIDI)!;
    const last = byMidi.get(MAX_PIANO_MIDI)!;
    expect(first.x + last.x).toBeCloseTo(0, 4);
    expect(last.x - first.x).toBeLessThan(KEYBOARD_TOTAL_WIDTH);
  });

  it('places black keys higher (topY > 0) and shorter than white keys', () => {
    const { byMidi } = getPiano3DKeySpecs();
    const c4 = byMidi.get(60)!;
    const cs4 = byMidi.get(61)!;
    const d4 = byMidi.get(62)!;

    expect(c4.isBlack).toBe(false);
    expect(cs4.isBlack).toBe(true);
    expect(cs4.topY).toBeGreaterThan(c4.topY);
    expect(cs4.length).toBeLessThan(c4.length);
    expect(cs4.x).toBeGreaterThan(c4.x);
    expect(cs4.x).toBeLessThan(d4.x);
  });
});
