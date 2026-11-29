import { beforeEach, describe, expect, it } from 'vitest';
import {
  computeStreakDays,
  getLast7DaysActivity,
  loadFavoriteIds,
  loadPracticeStats,
  recordPracticeDelta,
  toggleFavoriteId,
} from '../practiceStats';
import { MAX_QWERTY_OCTAVE, MIN_QWERTY_OCTAVE, qwertyCodeToMidi } from '../qwertyPiano';

describe('qwertyPiano', () => {
  it('maps white and black physical keys accurately around base octave C4 (MIDI 60)', () => {
    expect(qwertyCodeToMidi('KeyA', 4)).toBe(60); // C4
    expect(qwertyCodeToMidi('KeyW', 4)).toBe(61); // C#4
    expect(qwertyCodeToMidi('KeyS', 4)).toBe(62); // D4
    expect(qwertyCodeToMidi('KeyD', 4)).toBe(64); // E4
    expect(qwertyCodeToMidi('KeyF', 4)).toBe(65); // F4
    expect(qwertyCodeToMidi('KeyK', 4)).toBe(72); // C5
    expect(qwertyCodeToMidi('KeyL', 4)).toBe(74); // D5
    expect(qwertyCodeToMidi('Quote', 4)).toBe(77); // F5
  });

  it('clamps base octave safely within [MIN_QWERTY_OCTAVE, MAX_QWERTY_OCTAVE] and ignores unmapped keys', () => {
    expect(qwertyCodeToMidi('KeyA', 0)).toBe((MIN_QWERTY_OCTAVE + 1) * 12);
    expect(qwertyCodeToMidi('KeyA', 9)).toBe((MAX_QWERTY_OCTAVE + 1) * 12);
    expect(qwertyCodeToMidi('Space', 4)).toBeNull();
    expect(qwertyCodeToMidi('KeyZ', 4)).toBeNull();
  });
});

describe('practiceStats & favorites', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('records daily seconds, total seconds, and played notes and computes multi-day streaks', () => {
    const day1 = new Date(2026, 10, 27, 10, 0, 0);
    const day2 = new Date(2026, 10, 28, 15, 0, 0);
    const day3 = new Date(2026, 10, 29, 9, 0, 0);

    recordPracticeDelta(120, 45, day1);
    recordPracticeDelta(180, 60, day2);

    // Before practicing on day3, yesterday's 2-day streak remains alive
    const beforeToday = loadPracticeStats();
    expect(computeStreakDays(beforeToday, day3)).toBe(2);

    // Practicing on day3 advances streak to 3 days
    const afterToday = recordPracticeDelta(60, 20, day3);
    expect(computeStreakDays(afterToday, day3)).toBe(3);
    expect(afterToday.totalSeconds).toBe(360);
    expect(afterToday.totalNotesPlayed).toBe(125);

    const week = getLast7DaysActivity(afterToday, day3);
    expect(week).toHaveLength(7);
    expect(week[6].isToday).toBe(true);
    expect(week[6].minutes).toBe(1);
    expect(week[5].minutes).toBe(3);
    expect(week[4].minutes).toBe(2);
  });

  it('toggles favorite song IDs persistently', () => {
    expect(loadFavoriteIds()).toEqual([]);
    const afterAdd1 = toggleFavoriteId('pd-101');
    expect(afterAdd1).toEqual(['pd-101']);
    const afterAdd2 = toggleFavoriteId('demo-canon');
    expect(afterAdd2).toEqual(['demo-canon', 'pd-101']);
    const afterRemove = toggleFavoriteId('pd-101');
    expect(afterRemove).toEqual(['demo-canon']);
    expect(loadFavoriteIds()).toEqual(['demo-canon']);
  });
});
