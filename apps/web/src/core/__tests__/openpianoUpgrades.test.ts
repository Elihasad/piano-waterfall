import { describe, expect, it } from 'vitest';
import { PianoSynth } from '../../audio/pianoSynth';
import { computeSongFingerings } from '../fingering';
import { ABC_STARTER_PRESETS, parseAbcNotation } from '../parsers/abcParser';
import type { NoteEvent, Song } from '../types';

function makeSong(notes: NoteEvent[], id = 'test-song'): Song {
  const durationSec = Math.max(1, ...notes.map((n) => n.startTimeSec + n.durationSec));
  const minMidi = Math.min(...notes.map((n) => n.midi));
  const maxMidi = Math.max(...notes.map((n) => n.midi));
  return {
    id,
    title: 'Test Song',
    composer: 'Test',
    sourceFormat: 'midi',
    createdAt: 0,
    defaultBpm: 120,
    durationSec,
    tempoEvents: [{ timeSec: 0, bpm: 120 }],
    measures: [{ number: 1, startTimeSec: 0, endTimeSec: durationSec, beats: 4, beatType: 4 }],
    notes,
    minMidi,
    maxMidi,
  };
}

describe('Biomechanical 1-5 Piano Fingering Solver', () => {
  it('assigns idiomatic thumb-under fingering for a C-major ascending right-hand scale', () => {
    const scaleMidis = [60, 62, 64, 65, 67, 69, 71, 72];
    const notes: NoteEvent[] = scaleMidis.map((midi, i) => ({
      id: `n-${i}`,
      midi,
      startTimeSec: i * 0.25,
      durationSec: 0.22,
      velocity: 0.8,
      hand: 'right',
      measureNumber: 1,
    }));
    const song = makeSong(notes, 'c-scale');
    const map = computeSongFingerings(song, 'auto', 0);

    const fingers = notes.map((n) => map.get(n.id));
    expect(fingers.every((f) => f !== undefined && f >= 1 && f <= 5)).toBe(true);
    // Must cross thumb under at least once across an 8-note ascending octave
    expect(fingers.filter((f) => f === 1).length).toBeGreaterThanOrEqual(2);
    // Starts with thumb (1) or index (2) and finishes on pinky (5) or ring (4)
    expect(fingers[0]).toBeLessThanOrEqual(2);
    expect(fingers[7]).toBeGreaterThanOrEqual(4);
  });

  it('orders chord fingers strictly anatomically for both Right Hand and Left Hand', () => {
    const notes: NoteEvent[] = [
      // Right Hand D major triad: D4, F#4, A4 -> strictly ascending 1 < f(F#) < f(A)
      { id: 'rh-d', midi: 62, startTimeSec: 0, durationSec: 1, velocity: 0.8, hand: 'right', measureNumber: 1 },
      { id: 'rh-fs', midi: 66, startTimeSec: 0, durationSec: 1, velocity: 0.8, hand: 'right', measureNumber: 1 },
      { id: 'rh-a', midi: 69, startTimeSec: 0, durationSec: 1, velocity: 0.8, hand: 'right', measureNumber: 1 },
      // Left Hand bass octave: C2, C3 -> pinky (5) on low C2, thumb (1) on high C3
      { id: 'lh-c2', midi: 36, startTimeSec: 0, durationSec: 1, velocity: 0.8, hand: 'left', measureNumber: 1 },
      { id: 'lh-c3', midi: 48, startTimeSec: 0, durationSec: 1, velocity: 0.8, hand: 'left', measureNumber: 1 },
    ];
    const song = makeSong(notes, 'chord-test');
    const map = computeSongFingerings(song, 'auto', 0);

    const fD = map.get('rh-d')!;
    const fFs = map.get('rh-fs')!;
    const fA = map.get('rh-a')!;
    expect(fD).toBeLessThan(fFs);
    expect(fFs).toBeLessThan(fA);
    expect(fFs).not.toBe(1); // never thumb on black F#4 in D major root chord

    expect(map.get('lh-c2')).toBe(5);
    expect(map.get('lh-c3')).toBe(1);
  });

  it('solves 1,200 notes rapidly and memoizes per (song, handSplitMode, transpose)', () => {
    const notes: NoteEvent[] = [];
    for (let i = 0; i < 1200; i++) {
      notes.push({
        id: `perf-${i}`,
        midi: i % 2 === 0 ? 60 + (i % 12) : 48 - (i % 8),
        startTimeSec: i * 0.12,
        durationSec: 0.1,
        velocity: 0.75,
        hand: i % 2 === 0 ? 'right' : 'left',
        measureNumber: Math.floor(i / 8) + 1,
      });
    }
    const song = makeSong(notes, 'perf-1200');
    const t0 = performance.now();
    const first = computeSongFingerings(song, 'auto', 0);
    const elapsedMs = performance.now() - t0;

    expect(first.size).toBe(1200);
    expect(elapsedMs).toBeLessThan(150);

    const cached = computeSongFingerings(song, 'auto', 0);
    expect(cached).toBe(first);
  });
});

describe('ABC Notation Parser', () => {
  it('parses key signatures, measure accidentals, octaves, chords, ties, and multi-voice hands', () => {
    const abc = `X:1
T:G Major Test
C:Tester
M:4/4
L:1/4
Q:1/4=120
K:G
V:1 clef=treble
F =F F | [GBd]2- [GBd]2 |]
V:2 clef=bass
G,2 D,2 | G,,4 |]`;

    const song = parseAbcNotation(abc);
    expect(song.title).toBe('G Major Test');
    expect(song.composer).toBe('Tester');
    expect(song.sourceFormat).toBe('abc');
    expect(song.defaultBpm).toBe(120);

    const rh = song.notes.filter((n) => n.hand === 'right');
    const lh = song.notes.filter((n) => n.hand === 'left');
    expect(lh.length).toBe(3);

    // K:G => first F is F#4 (66), second =F is natural F4 (65), third F stays natural F4 (65) in same bar!
    expect(rh[0].midi).toBe(66);
    expect(rh[1].midi).toBe(65);
    expect(rh[2].midi).toBe(65);

    // Tied [GBd]2- [GBd]2 should merge into 3 notes of duration 2.0s (4 quarters at 120 BPM)
    const tiedChord = rh.slice(3);
    expect(tiedChord.length).toBe(3);
    expect(tiedChord.map((n) => n.midi)).toEqual([67, 71, 74]);
    expect(tiedChord[0].durationSec).toBeCloseTo(2.0, 2);
  });

  it('parses all built-in ABC starter presets cleanly', () => {
    for (const preset of ABC_STARTER_PRESETS) {
      const song = parseAbcNotation(preset.abc);
      expect(song.notes.length).toBeGreaterThanOrEqual(16);
      expect(song.measures.length).toBeGreaterThanOrEqual(2);
      const fingers = computeSongFingerings(song);
      expect(fingers.size).toBe(song.notes.length);
    }
  });
});

describe('PianoSynth Acoustic Realism Toggle', () => {
  it('toggles acoustic realism safely without throwing in headless environment', () => {
    const synth = new PianoSynth();
    expect(() => synth.setAcousticRealism(true)).not.toThrow();
    expect(() => synth.playNote(60, 0.5, 0.8)).not.toThrow();
    expect(() => synth.setAcousticRealism(false)).not.toThrow();
    expect(() => synth.stopAll()).not.toThrow();
  });
});
