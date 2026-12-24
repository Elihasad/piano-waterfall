import { clampMidi } from './noteNames';
import { resolveEffectiveHand } from './parsers/handSeparation';
import type { FingerNumber, Hand, HandSplitMode, NoteEvent, Song } from './types';

/**
 * Biomechanical Two-Hand Piano Fingering Solver (Viterbi Dynamic Programming).
 * Inspired by openpiano's biomechanical fingering model (MIT):
 * - Computes anatomically natural finger assignments (1=thumb .. 5=pinky)
 *   independently for Right Hand and Left Hand across single lines, scales,
 *   arpeggios, and simultaneous chords.
 * - Accounts for physical white/black key geometry, finger-pair comfort spans,
 *   thumb-under / finger-over crossings, black-key thumb/pinky avoidance,
 *   repeated-note fluency, and phrase resets.
 */

const WHITE_KEY_OFFSET = [0, 0.6, 1, 1.7, 2, 3, 3.55, 4, 4.65, 5, 5.75, 6] as const;
const IS_BLACK_PC = [
  false,
  true,
  false,
  true,
  false,
  false,
  true,
  false,
  true,
  false,
  true,
  false,
] as const;

interface SpanSpec {
  minComfort: number;
  ideal: number;
  maxComfort: number;
  maxReach: number;
}

// Indexed by `${lowFinger}-${highFinger}` where lowFinger < highFinger in directed hand space.
// Units are white-key widths (1.0 ≈ 23.5mm; 1 octave = 7.0).
const SPAN_TABLE: Record<string, SpanSpec> = {
  '1-2': { minComfort: 0.5, ideal: 1.15, maxComfort: 3.3, maxReach: 5.0 },
  '1-3': { minComfort: 1.0, ideal: 2.1, maxComfort: 4.6, maxReach: 6.2 },
  '1-4': { minComfort: 1.8, ideal: 3.1, maxComfort: 5.5, maxReach: 7.0 },
  '1-5': { minComfort: 2.5, ideal: 4.2, maxComfort: 6.8, maxReach: 8.5 },
  '2-3': { minComfort: 0.45, ideal: 1.0, maxComfort: 2.1, maxReach: 3.2 },
  '2-4': { minComfort: 1.0, ideal: 2.0, maxComfort: 3.3, maxReach: 4.6 },
  '2-5': { minComfort: 1.8, ideal: 3.0, maxComfort: 4.6, maxReach: 6.0 },
  '3-4': { minComfort: 0.45, ideal: 1.0, maxComfort: 1.7, maxReach: 2.7 },
  '3-5': { minComfort: 1.0, ideal: 2.0, maxComfort: 3.1, maxReach: 4.3 },
  '4-5': { minComfort: 0.45, ideal: 1.0, maxComfort: 1.9, maxReach: 2.9 },
};

const FINGER_PREFERENCE_COST: Record<FingerNumber, number> = {
  1: 0.02,
  2: 0.0,
  3: 0.0,
  4: 0.22,
  5: 0.34,
};

// Precomputed strictly ascending finger combinations for chord sizes 1..5
const FINGER_COMBOS: Record<number, FingerNumber[][]> = {
  1: [[1], [2], [3], [4], [5]],
  2: [
    [1, 2],
    [1, 3],
    [1, 4],
    [1, 5],
    [2, 3],
    [2, 4],
    [2, 5],
    [3, 4],
    [3, 5],
    [4, 5],
  ],
  3: [
    [1, 2, 3],
    [1, 2, 4],
    [1, 2, 5],
    [1, 3, 4],
    [1, 3, 5],
    [1, 4, 5],
    [2, 3, 4],
    [2, 3, 5],
    [2, 4, 5],
    [3, 4, 5],
  ],
  4: [
    [1, 2, 3, 4],
    [1, 2, 3, 5],
    [1, 2, 4, 5],
    [1, 3, 4, 5],
    [2, 3, 4, 5],
  ],
  5: [[1, 2, 3, 4, 5]],
};

function keyPosition(midi: number): { x: number; isBlack: boolean } {
  const clamped = clampMidi(midi);
  const pc = ((clamped % 12) + 12) % 12;
  const octave = Math.floor(clamped / 12) - 1;
  return {
    x: octave * 7 + WHITE_KEY_OFFSET[pc],
    isBlack: IS_BLACK_PC[pc],
  };
}

function spanCost(fLow: FingerNumber, fHigh: FingerNumber, dist: number): number {
  const spec = SPAN_TABLE[`${fLow}-${fHigh}`];
  if (!spec) return 10;
  if (dist < spec.minComfort) {
    const deficit = spec.minComfort - dist;
    return 1.6 * deficit + 2.4 * deficit * deficit;
  }
  if (dist <= spec.maxComfort) {
    const dev = Math.abs(dist - spec.ideal);
    return 0.35 * dev;
  }
  if (dist <= spec.maxReach) {
    const over = dist - spec.maxComfort;
    return 1.2 + 2.4 * over + 1.1 * over * over;
  }
  const excess = dist - spec.maxReach;
  return 16 + 10 * excess;
}

interface DirectedNote {
  note: NoteEvent;
  midi: number;
  /** Directed key position: increases from finger 1 -> 5 for BOTH Right Hand and Left Hand. */
  pos: number;
  isBlack: boolean;
}

interface OnsetCluster {
  timeSec: number;
  items: DirectedNote[];
}

function wristCenter(items: DirectedNote[], fingers: FingerNumber[]): number {
  let sum = 0;
  for (let i = 0; i < items.length; i++) {
    // Estimate center of hand (finger 3 anchor in natural 5-finger position)
    const f = fingers[i];
    const offsetFrom3 = f === 1 ? -2.0 : f === 2 ? -1.0 : f === 3 ? 0 : f === 4 ? 1.0 : 2.0;
    sum += items[i].pos - offsetFrom3;
  }
  return sum / Math.max(1, items.length);
}

function staticChordCost(items: DirectedNote[], fingers: FingerNumber[]): number {
  let cost = 0;
  const n = items.length;
  for (let i = 0; i < n; i++) {
    const f = fingers[i];
    const item = items[i];
    cost += FINGER_PREFERENCE_COST[f];

    // Penalize thumb or pinky on black keys (stronger penalty when mixed with white keys)
    if (item.isBlack) {
      if (f === 1) cost += n > 1 ? 2.4 : 1.9;
      else if (f === 5) cost += n > 1 ? 1.3 : 0.9;
    }

    // Check pairwise biomechanical spans within simultaneous chord
    for (let j = i + 1; j < n; j++) {
      const dist = items[j].pos - item.pos;
      cost += spanCost(f, fingers[j], dist) * 1.45;
    }
  }
  return cost;
}

function transitionCost(
  prevCluster: OnsetCluster,
  prevFingers: FingerNumber[],
  currCluster: OnsetCluster,
  currFingers: FingerNumber[],
): number {
  const dt = Math.max(0.01, currCluster.timeSec - prevCluster.timeSec);
  // Long rest/pause allows completely relaxed hand reposition
  const tempoUrgency = dt >= 1.2 ? 0.15 : dt >= 0.55 ? 0.55 : dt <= 0.16 ? 1.25 : 1.0;

  const prevCenter = wristCenter(prevCluster.items, prevFingers);
  const currCenter = wristCenter(currCluster.items, currFingers);
  const shiftDist = Math.abs(currCenter - prevCenter);

  let cost = shiftDist * 0.42 * tempoUrgency;

  // Single-note -> single-note fine biomechanical rules (scales, arpeggios, runs, crossings)
  if (prevCluster.items.length === 1 && currCluster.items.length === 1) {
    const a = prevCluster.items[0];
    const b = currCluster.items[0];
    const fa = prevFingers[0];
    const fb = currFingers[0];
    const dPos = b.pos - a.pos;

    if (a.midi === b.midi) {
      // Repeated pitch
      if (fa === fb) {
        cost += dt < 0.14 ? 1.6 : 0.15;
      } else {
        cost += dt < 0.18 ? 0.45 : 0.9;
      }
      return cost;
    }

    if (fa === fb) {
      // Same finger sliding to a different key: hurts legato at fast/moderate speeds
      cost += (3.8 + Math.abs(dPos) * 1.1) * tempoUrgency;
      return cost;
    }

    const dFinger = fb - fa;
    if (dPos > 0) {
      // Moving in natural 1 -> 5 direction (up for RH, down for LH)
      if (dFinger > 0) {
        // Monotonic natural stretch
        cost += spanCost(fa, fb, dPos) * tempoUrgency;
      } else {
        // Finger crossing while moving in +pos direction (typically thumb-under: e.g. 3 -> 1 or 4 -> 1)
        if (fb === 1 && (fa === 2 || fa === 3 || fa === 4)) {
          const underDist = Math.abs(dPos);
          // Classic scale thumb-under (stepwise 1-2 white keys) is very idiomatic
          let underPenalty = 0.85 + Math.max(0, underDist - 2.2) * 1.3;
          if (fa === 2 && underDist <= 1.2) underPenalty += 0.45;
          if (b.isBlack) underPenalty += 2.6; // Thumb-under onto a black key is awkward
          if (a.isBlack && !b.isBlack) underPenalty -= 0.25; // High black key -> white thumb-under is super ergonomic!
          cost += underPenalty * tempoUrgency;
        } else {
          // Non-thumb crossing (e.g. 4 -> 2 ascending): awkward
          cost += (7.5 + Math.abs(dPos) * 1.4) * tempoUrgency;
        }
      }
    } else {
      // Moving in reverse 5 -> 1 direction (down for RH, up for LH)
      const absDist = -dPos;
      if (dFinger < 0) {
        // Monotonic reverse motion
        cost += spanCost(fb, fa, absDist) * tempoUrgency;
      } else {
        // Crossing finger over thumb (e.g. 1 -> 3 or 1 -> 4)
        if (fa === 1 && (fb === 2 || fb === 3 || fb === 4)) {
          let overPenalty = 0.9 + Math.max(0, absDist - 2.2) * 1.3;
          if (a.isBlack) overPenalty += 2.4;
          if (!a.isBlack && b.isBlack) overPenalty -= 0.2;
          cost += overPenalty * tempoUrgency;
        } else {
          cost += (7.5 + absDist * 1.4) * tempoUrgency;
        }
      }
    }
    return cost;
  }

  // Chord-to-note or chord-to-chord boundary smoothness
  const prevTop = prevCluster.items[prevCluster.items.length - 1];
  const prevBot = prevCluster.items[0];
  const currTop = currCluster.items[currCluster.items.length - 1];
  const currBot = currCluster.items[0];

  const prevTopF = prevFingers[prevFingers.length - 1];
  const prevBotF = prevFingers[0];
  const currTopF = currFingers[currFingers.length - 1];
  const currBotF = currFingers[0];

  if (prevTop.midi !== currTop.midi && prevTopF === currTopF) {
    cost += 1.4 * tempoUrgency;
  }
  if (prevBot.midi !== currBot.midi && prevBotF === currBotF) {
    cost += 1.4 * tempoUrgency;
  }

  return cost;
}

function solveSingleHand(notes: NoteEvent[], hand: Hand, transpose: number): Map<string, FingerNumber> {
  const result = new Map<string, FingerNumber>();
  if (notes.length === 0) return result;

  const dir = hand === 'right' ? 1 : -1;

  // Group chronologically close onsets (<= 45ms) into simultaneous chords
  const sorted = [...notes].sort(
    (a, b) => a.startTimeSec - b.startTimeSec || (a.midi - b.midi) * dir,
  );

  const clusters: OnsetCluster[] = [];
  let idx = 0;
  while (idx < sorted.length) {
    const startSec = sorted[idx].startTimeSec;
    const rawGroup: NoteEvent[] = [sorted[idx]];
    idx++;
    while (idx < sorted.length && sorted[idx].startTimeSec - startSec <= 0.045) {
      rawGroup.push(sorted[idx]);
      idx++;
    }

    // Deduplicate identical MIDI pitches within the same instant
    const byMidi = new Map<number, NoteEvent[]>();
    for (const n of rawGroup) {
      const m = clampMidi(n.midi + transpose);
      const list = byMidi.get(m);
      if (list) list.push(n);
      else byMidi.set(m, [n]);
    }

    const directed: DirectedNote[] = Array.from(byMidi.entries())
      .map(([midi, group]) => {
        const kp = keyPosition(midi);
        return {
          note: group[0],
          midi,
          pos: kp.x * dir,
          isBlack: kp.isBlack,
        };
      })
      .sort((a, b) => a.pos - b.pos);

    // Cap simultaneous active chord to 5 physical fingers per hand (keeping outer voices)
    let activeItems = directed;
    if (directed.length > 5) {
      activeItems = [
        directed[0],
        directed[1],
        directed[Math.floor(directed.length / 2)],
        directed[directed.length - 2],
        directed[directed.length - 1],
      ];
    }

    clusters.push({ timeSec: startSec, items: activeItems });
  }

  // Viterbi DP across all onset clusters
  const T = clusters.length;
  const statesPerStep: FingerNumber[][][] = new Array(T);
  const dpCost: number[][] = new Array(T);
  const backPtr: number[][] = new Array(T);

  for (let t = 0; t < T; t++) {
    const cluster = clusters[t];
    const k = cluster.items.length;
    const candidates = FINGER_COMBOS[k] ?? FINGER_COMBOS[1];
    statesPerStep[t] = candidates;
    dpCost[t] = new Array(candidates.length);
    backPtr[t] = new Array(candidates.length).fill(-1);

    for (let s = 0; s < candidates.length; s++) {
      const fingers = candidates[s];
      // Respect explicit pre-assigned finger annotations when present on all notes of cluster
      let explicitBonus = 0;
      for (let i = 0; i < k; i++) {
        const exp = cluster.items[i].note.finger;
        if (exp !== undefined && exp !== fingers[i]) {
          explicitBonus += 25;
        }
      }
      const sCost = staticChordCost(cluster.items, fingers) + explicitBonus;

      if (t === 0) {
        dpCost[t][s] = sCost;
      } else {
        const prevCandidates = statesPerStep[t - 1];
        const prevCosts = dpCost[t - 1];
        let bestCost = Infinity;
        let bestPrev = 0;

        for (let ps = 0; ps < prevCandidates.length; ps++) {
          const total =
            prevCosts[ps] +
            transitionCost(clusters[t - 1], prevCandidates[ps], cluster, fingers);
          if (total < bestCost) {
            bestCost = total;
            bestPrev = ps;
          }
        }
        dpCost[t][s] = bestCost + sCost;
        backPtr[t][s] = bestPrev;
      }
    }
  }

  // Backtrack optimal path
  let bestFinal = 0;
  let minFinalCost = Infinity;
  for (let s = 0; s < dpCost[T - 1].length; s++) {
    if (dpCost[T - 1][s] < minFinalCost) {
      minFinalCost = dpCost[T - 1][s];
      bestFinal = s;
    }
  }

  const chosenPath: FingerNumber[][] = new Array(T);
  let curState = bestFinal;
  for (let t = T - 1; t >= 0; t--) {
    chosenPath[t] = statesPerStep[t][curState];
    curState = backPtr[t][curState];
    if (curState < 0) curState = 0;
  }

  // Map solved fingerings back to every note ID (including any same-pitch duplicates in cluster)
  const fingerByTimeAndMidi = new Map<string, FingerNumber>();
  for (let t = 0; t < T; t++) {
    const cluster = clusters[t];
    const fingers = chosenPath[t];
    for (let i = 0; i < cluster.items.length; i++) {
      const item = cluster.items[i];
      result.set(item.note.id, fingers[i]);
      fingerByTimeAndMidi.set(`${cluster.timeSec.toFixed(3)}:${item.midi}`, fingers[i]);
    }
  }

  // Ensure any duplicate/overflow notes at the same instant still get a valid finger
  for (const n of sorted) {
    if (!result.has(n.id)) {
      const m = clampMidi(n.midi + transpose);
      const fallback = fingerByTimeAndMidi.get(`${n.startTimeSec.toFixed(3)}:${m}`) ?? 3;
      result.set(n.id, fallback);
    }
  }

  return result;
}

const songCache = new WeakMap<Song, Map<string, Map<string, FingerNumber>>>();

/**
 * Computes (and memoizes) biomechanical 1–5 piano fingerings for every note in a `Song`.
 * Cached per `(song, handSplitMode, transpose)` so 60–120fps renderers pay O(1) lookup cost.
 */
export function computeSongFingerings(
  song: Song,
  handSplitMode: HandSplitMode = 'auto',
  transpose = 0,
): Map<string, FingerNumber> {
  const key = `${handSplitMode}:${transpose}`;
  let byConfig = songCache.get(song);
  if (!byConfig) {
    byConfig = new Map();
    songCache.set(song, byConfig);
  }
  const cached = byConfig.get(key);
  if (cached) return cached;

  const leftNotes: NoteEvent[] = [];
  const rightNotes: NoteEvent[] = [];

  for (const note of song.notes) {
    const hand = resolveEffectiveHand(note, handSplitMode);
    if (hand === 'left') leftNotes.push(note);
    else rightNotes.push(note);
  }

  const combined = new Map<string, FingerNumber>();
  const rh = solveSingleHand(rightNotes, 'right', transpose);
  const lh = solveSingleHand(leftNotes, 'left', transpose);
  for (const [id, f] of rh) combined.set(id, f);
  for (const [id, f] of lh) combined.set(id, f);

  byConfig.set(key, combined);
  return combined;
}
