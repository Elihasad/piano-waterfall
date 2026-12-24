import { describe, expect, it } from 'vitest';
import { DEMO_SONGS } from '../../data/demoSongs';
import { buildOpenPianoPerformance, normalizeOpenPianoView } from '../bridge';

describe('OpenPiano Photorealistic 3D Stage Bridge', () => {
  it('normalizes both current and legacy camera preset keys safely', () => {
    expect(normalizeOpenPianoView('auto')).toBe('auto');
    expect(normalizeOpenPianoView('treble')).toBe('treble');
    expect(normalizeOpenPianoView('intimate')).toBe('intimate');
    expect(normalizeOpenPianoView('angle')).toBe('treble');
    expect(normalizeOpenPianoView('overhead')).toBe('intimate');
    expect(normalizeOpenPianoView('keylevel')).toBe('touch');
    expect(normalizeOpenPianoView('firstperson')).toBe('pov');
    expect(normalizeOpenPianoView(undefined)).toBe('auto');
  });

  it('plans biomechanical two-hand PlayedNote[] via OpenPiano fingering solver and memoizes results', () => {
    const song = DEMO_SONGS[0];
    const hands = {
      left: { audio: true, visual: true },
      right: { audio: true, visual: true },
    };
    const planned = buildOpenPianoPerformance(song, 'auto', 0, hands);
    expect(planned.length).toBeGreaterThan(0);
    expect(planned.every((n) => n.finger >= 1 && n.finger <= 5)).toBe(true);
    expect(planned.every((n) => n.hand === 'left' || n.hand === 'right')).toBe(true);
    expect(planned.every((n) => n.release >= n.time)).toBe(true);

    // Memoized exact reference
    expect(buildOpenPianoPerformance(song, 'auto', 0, hands)).toBe(planned);
  });
});
