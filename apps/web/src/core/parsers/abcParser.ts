import { clampMidi } from '../noteNames';
import type { Hand, MeasureEvent, NoteEvent, Song } from '../types';
import { normalizeHandSeparation } from './handSeparation';

/**
 * Lightweight 100% Offline ABC Notation Parser (ABC 2.1 subset).
 * Supports headers (T:, C:, M:, L:, Q:, K:, V:), key signatures, measure accidentals,
 * octaves (' and ,), durations (2, /2, 3/2, /), chords [CEG], rests z/x, ties -,
 * and multi-voice treble/bass piano scores.
 */

const LETTER_BASE_PC: Record<string, number> = {
  c: 0,
  d: 2,
  e: 4,
  f: 5,
  g: 7,
  a: 9,
  b: 11,
};

const SHARP_ORDER = ['f', 'c', 'g', 'd', 'a', 'e', 'b'] as const;
const FLAT_ORDER = ['b', 'e', 'a', 'd', 'g', 'c', 'f'] as const;

const MAJOR_KEY_FIFTHS: Record<string, number> = {
  C: 0,
  G: 1,
  D: 2,
  A: 3,
  E: 4,
  B: 5,
  'F#': 6,
  'C#': 7,
  F: -1,
  Bb: -2,
  Eb: -3,
  Ab: -4,
  Db: -5,
  Gb: -6,
  Cb: -7,
};

const MINOR_KEY_FIFTHS: Record<string, number> = {
  A: 0,
  E: 1,
  B: 2,
  'F#': 3,
  'C#': 4,
  'G#': 5,
  'D#': 6,
  'A#': 7,
  D: -1,
  G: -2,
  C: -3,
  F: -4,
  Bb: -5,
  Eb: -6,
  Ab: -7,
};

function parseKeySignature(rawKey: string): Record<string, number> {
  const map: Record<string, number> = { c: 0, d: 0, e: 0, f: 0, g: 0, a: 0, b: 0 };
  const cleaned = rawKey.trim().split(/\s+/)[0] || 'C';
  const match = /^([A-Ga-g])([#b]?)(m|min|minor|maj|major)?/i.exec(cleaned);
  if (!match) return map;

  const tonic = match[1].toUpperCase() + (match[2] || '');
  const isMinor = Boolean(match[3] && match[3].toLowerCase().startsWith('m') && !match[3].toLowerCase().startsWith('maj'));
  const fifths = (isMinor ? MINOR_KEY_FIFTHS[tonic] : MAJOR_KEY_FIFTHS[tonic]) ?? 0;

  if (fifths > 0) {
    for (let i = 0; i < Math.min(7, fifths); i++) {
      map[SHARP_ORDER[i]] = 1;
    }
  } else if (fifths < 0) {
    for (let i = 0; i < Math.min(7, -fifths); i++) {
      map[FLAT_ORDER[i]] = -1;
    }
  }
  return map;
}

function parseFraction(raw: string, fallbackNum: number, fallbackDen: number): [number, number] {
  const s = raw.trim();
  if (s === 'C') return [4, 4];
  if (s === 'C|') return [2, 2];
  const m = /^(\d+)\s*\/\s*(\d+)$/.exec(s);
  if (!m) return [fallbackNum, fallbackDen];
  return [Math.max(1, Number(m[1])), Math.max(1, Number(m[2]))];
}

function parseTempoBpm(raw: string): number {
  const s = raw.trim();
  // Format: "1/4=120" or "3/8=96" or "120"
  const eq = /(\d+)\s*\/\s*(\d+)\s*=\s*(\d+)/.exec(s);
  if (eq) {
    const num = Number(eq[1]);
    const den = Number(eq[2]);
    const bpm = Number(eq[3]);
    // Convert to quarter-note BPM
    const quarterFactor = (num / den) / 0.25;
    return Math.max(30, Math.min(260, Math.round(bpm * quarterFactor)));
  }
  const plain = /(\d+)/.exec(s);
  if (plain) {
    return Math.max(30, Math.min(260, Number(plain[1])));
  }
  return 112;
}

function parseDurationMultiplier(src: string, startIdx: number): { mult: number; nextIdx: number } {
  let i = startIdx;
  let numStr = '';
  while (i < src.length && src[i] >= '0' && src[i] <= '9') {
    numStr += src[i++];
  }
  let num = numStr ? Number(numStr) : 1;
  let den = 1;

  if (i < src.length && src[i] === '/') {
    let slashCount = 0;
    while (i < src.length && src[i] === '/') {
      slashCount++;
      i++;
    }
    let denStr = '';
    while (i < src.length && src[i] >= '0' && src[i] <= '9') {
      denStr += src[i++];
    }
    if (denStr) {
      den = Math.max(1, Number(denStr));
    } else {
      den = Math.pow(2, slashCount);
    }
  }

  return { mult: num / den, nextIdx: i };
}

function parseSinglePitch(
  src: string,
  startIdx: number,
  keySig: Record<string, number>,
  barAcc: Record<string, number>,
): { midi: number; nextIdx: number } | null {
  let i = startIdx;
  let explicitAcc: number | null = null;

  if (src[i] === '^') {
    explicitAcc = 1;
    i++;
    if (src[i] === '^') {
      explicitAcc = 2;
      i++;
    }
  } else if (src[i] === '_') {
    explicitAcc = -1;
    i++;
    if (src[i] === '_') {
      explicitAcc = -2;
      i++;
    }
  } else if (src[i] === '=') {
    explicitAcc = 0;
    i++;
  }

  const ch = src[i];
  if (!ch || !/[A-Ga-g]/.test(ch)) return null;
  i++;

  const lower = ch.toLowerCase();
  const isLower = ch === lower;
  let octave = isLower ? 5 : 4;

  while (i < src.length && (src[i] === "'" || src[i] === ',')) {
    if (src[i] === "'") octave += 1;
    else octave -= 1;
    i++;
  }

  const accKey = `${lower}${octave}`;
  let acc = 0;
  if (explicitAcc !== null) {
    acc = explicitAcc;
    barAcc[accKey] = acc;
  } else if (barAcc[accKey] !== undefined) {
    acc = barAcc[accKey];
  } else {
    acc = keySig[lower] ?? 0;
  }

  const midi = clampMidi((octave + 1) * 12 + LETTER_BASE_PC[lower] + acc);
  return { midi, nextIdx: i };
}

export const ABC_STARTER_PRESETS: ReadonlyArray<{
  id: string;
  labelEn: string;
  labelVi: string;
  abc: string;
}> = [
  {
    id: 'ode-to-joy',
    labelEn: 'Ode to Joy (2 Hands)',
    labelVi: 'Ode to Joy (2 tay)',
    abc: `X:1
T:Ode to Joy (ABC Quick Play)
C:Ludwig van Beethoven
M:4/4
L:1/4
Q:1/4=116
K:C
V:1 clef=treble
E E F G | G F E D | C C D E | E3/2 D/2 D2 |
E E F G | G F E D | C C D E | D3/2 C/2 C2 |]
V:2 clef=bass
[C,2G,2] [C,2G,2] | [G,,2G,2] [G,,2G,2] | [C,2G,2] [C,2G,2] | [G,,4G,4] |
[C,2G,2] [C,2G,2] | [G,,2G,2] [G,,2G,2] | [C,2G,2] [F,,2F,2] | [G,,2G,2] [C,2G,2] |]`,
  },
  {
    id: 'c-major-scale',
    labelEn: 'C Major Scale Drill',
    labelVi: 'Luyện chạy gam Đô Trưởng',
    abc: `X:2
T:C Major Two-Octave Scale
C:Finger Drill
M:4/4
L:1/8
Q:1/4=104
K:C
V:1 clef=treble
C D E F G A B c | d e f g a b c'2 | c' b a g f e d c | B A G F E D C2 |]
V:2 clef=bass
C, D, E, F, G, A, B, C | D E F G A B c2 | c B A G F E D C | B, A, G, F, E, D, C,2 |]`,
  },
  {
    id: 'minuet-g',
    labelEn: 'Minuet in G (Excerpt)',
    labelVi: 'Minuet in G (Trích đoạn)',
    abc: `X:3
T:Minuet in G Major
C:Christian Petzold / J.S. Bach
M:3/4
L:1/8
Q:1/4=112
K:G
V:1 clef=treble
d2 G A B c | d2 G2 G2 | e2 c d e f | g2 G2 G2 |
c2 d c B A | B2 c B A G | F2 G A B G | A6 |]
V:2 clef=bass
[G,4B,4] A,2 | B,4 G,2 | C6 | B,4 G,2 |
A,6 | G,6 | D,4 B,,2 | D,2 D, C, B,, A,, |]`,
  },
];

export function parseAbcNotation(abcText: string, fallbackTitle = 'ABC Piece'): Song {
  const lines = abcText.replace(/\r\n/g, '\n').split('\n');

  let title = fallbackTitle;
  let composer = 'ABC Notation';
  let beats = 4;
  let beatType = 4;
  let unitNum = 1;
  let unitDen = 8;
  let explicitUnit = false;
  let bpm = 112;
  let keySig: Record<string, number> = parseKeySignature('C');

  interface VoiceState {
    hand: Hand;
    timeSec: number;
    measureNumber: number;
    barAcc: Record<string, number>;
    pendingTies: Map<number, NoteEvent>;
  }

  const voices = new Map<string, VoiceState>();
  let currentVoiceId = '1';
  let multiVoiceDetected = false;

  const getVoice = (voiceId: string, clefHint?: string): VoiceState => {
    let v = voices.get(voiceId);
    if (!v) {
      const lowerHint = (clefHint ?? '').toLowerCase();
      const lowerId = voiceId.toLowerCase();
      const isBass =
        lowerHint.includes('bass') ||
        lowerId === '2' ||
        lowerId === 'lh' ||
        lowerId === 'left' ||
        lowerId === 'bass';
      v = {
        hand: isBass ? 'left' : 'right',
        timeSec: 0,
        measureNumber: 1,
        barAcc: {},
        pendingTies: new Map(),
      };
      voices.set(voiceId, v);
    } else if (clefHint) {
      if (clefHint.toLowerCase().includes('bass')) v.hand = 'left';
      else if (clefHint.toLowerCase().includes('treble')) v.hand = 'right';
    }
    return v;
  };

  const notes: NoteEvent[] = [];
  let noteCounter = 0;

  for (const rawLine of lines) {
    // Strip inline comments
    const commentIdx = rawLine.indexOf('%');
    const line = (commentIdx >= 0 ? rawLine.slice(0, commentIdx) : rawLine).trim();
    if (!line) continue;

    // Header fields
    const headerMatch = /^([A-Za-z]):\s*(.*)$/.exec(line);
    if (headerMatch) {
      const field = headerMatch[1].toUpperCase();
      const val = headerMatch[2].trim();
      if (field === 'T' && val) {
        if (title === fallbackTitle) title = val;
      } else if (field === 'C' && val) {
        composer = val;
      } else if (field === 'M') {
        [beats, beatType] = parseFraction(val, 4, 4);
        if (!explicitUnit) {
          // Standard ABC rule: M < 0.75 => L:1/16, else L:1/8
          unitNum = 1;
          unitDen = beats / beatType < 0.75 ? 16 : 8;
        }
      } else if (field === 'L') {
        [unitNum, unitDen] = parseFraction(val, 1, 8);
        explicitUnit = true;
      } else if (field === 'Q') {
        bpm = parseTempoBpm(val);
      } else if (field === 'K') {
        keySig = parseKeySignature(val);
      } else if (field === 'V') {
        const idMatch = /^([^\s]+)/.exec(val);
        const vid = idMatch ? idMatch[1] : '1';
        if (vid !== '1') multiVoiceDetected = true;
        currentVoiceId = vid;
        getVoice(vid, val);
      }
      continue;
    }

    const voice = getVoice(currentVoiceId);
    const secPerQuarter = 60 / bpm;
    const unitSec = ((unitNum / unitDen) / 0.25) * secPerQuarter;

    let i = 0;
    while (i < line.length) {
      const ch = line[i];

      // Skip whitespace, quotes (chord symbols like "Cmaj7"), decorations (!trill!), slurs (), tuplets
      if (ch === ' ' || ch === '\t') {
        i++;
        continue;
      }
      if (ch === '"') {
        const endQ = line.indexOf('"', i + 1);
        i = endQ >= 0 ? endQ + 1 : line.length;
        continue;
      }
      if (ch === '!' || ch === '+') {
        const endD = line.indexOf(ch, i + 1);
        i = endD >= 0 ? endD + 1 : i + 1;
        continue;
      }
      if (ch === '(' || ch === ')' || ch === '~' || ch === '.' || ch === '>' || ch === '<') {
        i++;
        continue;
      }

      // Inline field [V:2], [K:D], [M:3/4], [L:1/8], [Q:1/4=100]
      if (ch === '[' && i + 2 < line.length && /[A-Za-z]/.test(line[i + 1]) && line[i + 2] === ':') {
        const closeBracket = line.indexOf(']', i + 3);
        if (closeBracket > i) {
          const field = line[i + 1].toUpperCase();
          const val = line.slice(i + 3, closeBracket).trim();
          if (field === 'K') keySig = parseKeySignature(val);
          else if (field === 'L') {
            [unitNum, unitDen] = parseFraction(val, 1, 8);
            explicitUnit = true;
          } else if (field === 'Q') {
            bpm = parseTempoBpm(val);
          } else if (field === 'M') {
            [beats, beatType] = parseFraction(val, 4, 4);
          } else if (field === 'V') {
            const idMatch = /^([^\s]+)/.exec(val);
            if (idMatch) {
              if (idMatch[1] !== '1') multiVoiceDetected = true;
              currentVoiceId = idMatch[1];
              getVoice(currentVoiceId, val);
            }
          }
          i = closeBracket + 1;
          continue;
        }
      }

      // Barlines reset measure accidentals & increment measure number
      if (ch === '|' || (ch === ':' && line[i + 1] === '|')) {
        while (i < line.length && (line[i] === '|' || line[i] === ':' || line[i] === ']')) {
          i++;
        }
        voice.barAcc = {};
        if (voice.timeSec > 0.001) {
          voice.measureNumber++;
        }
        continue;
      }

      // Rest (z, Z, x)
      if (ch === 'z' || ch === 'Z' || ch === 'x') {
        i++;
        const { mult, nextIdx } = parseDurationMultiplier(line, i);
        i = nextIdx;
        const dur = ch === 'Z' ? mult * beats * (4 / beatType) * secPerQuarter : mult * unitSec;
        voice.timeSec += dur;
        voice.pendingTies.clear();
        continue;
      }

      // Chord [CEG]2
      if (ch === '[') {
        i++;
        const chordMidis: Array<{ midi: number; innerMult: number }> = [];
        while (i < line.length && line[i] !== ']') {
          if (line[i] === ' ' || line[i] === '\t') {
            i++;
            continue;
          }
          const parsed = parseSinglePitch(line, i, keySig, voice.barAcc);
          if (!parsed) {
            i++;
            continue;
          }
          i = parsed.nextIdx;
          const innerDur = parseDurationMultiplier(line, i);
          i = innerDur.nextIdx;
          chordMidis.push({ midi: parsed.midi, innerMult: innerDur.mult });
        }
        if (line[i] === ']') i++;
        const outerDur = parseDurationMultiplier(line, i);
        i = outerDur.nextIdx;
        const isTied = line[i] === '-';
        if (isTied) i++;

        let maxDurSec = unitSec * outerDur.mult;
        const nextPending = new Map<number, NoteEvent>();

        for (const item of chordMidis) {
          const durSec = Math.max(0.05, unitSec * item.innerMult * outerDur.mult);
          maxDurSec = Math.max(maxDurSec, durSec);
          const tiedPrev = voice.pendingTies.get(item.midi);
          if (tiedPrev) {
            tiedPrev.durationSec += durSec;
            if (isTied) nextPending.set(item.midi, tiedPrev);
          } else {
            const ev: NoteEvent = {
              id: `abc-n-${noteCounter++}`,
              midi: item.midi,
              startTimeSec: voice.timeSec,
              durationSec: durSec,
              velocity: voice.hand === 'right' ? 0.78 : 0.68,
              hand: voice.hand,
              measureNumber: voice.measureNumber,
            };
            notes.push(ev);
            if (isTied) nextPending.set(item.midi, ev);
          }
        }
        voice.pendingTies = nextPending;
        voice.timeSec += maxDurSec;
        continue;
      }

      // Single note
      const parsed = parseSinglePitch(line, i, keySig, voice.barAcc);
      if (parsed) {
        i = parsed.nextIdx;
        const dur = parseDurationMultiplier(line, i);
        i = dur.nextIdx;
        const isTied = line[i] === '-';
        if (isTied) i++;

        const durSec = Math.max(0.05, unitSec * dur.mult);
        const tiedPrev = voice.pendingTies.get(parsed.midi);
        const nextPending = new Map<number, NoteEvent>();

        if (tiedPrev) {
          tiedPrev.durationSec += durSec;
          if (isTied) nextPending.set(parsed.midi, tiedPrev);
        } else {
          const ev: NoteEvent = {
            id: `abc-n-${noteCounter++}`,
            midi: parsed.midi,
            startTimeSec: voice.timeSec,
            durationSec: durSec,
            velocity: voice.hand === 'right' ? 0.8 : 0.7,
            hand: voice.hand,
            measureNumber: voice.measureNumber,
          };
          notes.push(ev);
          if (isTied) nextPending.set(parsed.midi, ev);
        }
        voice.pendingTies = nextPending;
        voice.timeSec += durSec;
        continue;
      }

      // Unrecognized token — advance safely
      i++;
    }
  }

  if (notes.length === 0) {
    throw new Error('Không tìm thấy nốt nhạc hợp lệ trong chuỗi ABC Notation.');
  }

  // If single voice, split naturally around C4; then run shared hand-separation guard
  if (!multiVoiceDetected) {
    for (const n of notes) {
      n.hand = n.midi < 60 ? 'left' : 'right';
    }
  }
  normalizeHandSeparation(notes);

  const secPerMeasure = (beats * (4 / beatType) * 60) / bpm;
  let durationSec = 0;
  let minMidi = 127;
  let maxMidi = 0;
  for (const n of notes) {
    durationSec = Math.max(durationSec, n.startTimeSec + n.durationSec);
    if (n.midi < minMidi) minMidi = n.midi;
    if (n.midi > maxMidi) maxMidi = n.midi;
    n.measureNumber = Math.max(1, Math.floor(n.startTimeSec / Math.max(0.25, secPerMeasure)) + 1);
  }

  const measureCount = Math.max(1, Math.ceil(durationSec / Math.max(0.25, secPerMeasure)));
  const measures: MeasureEvent[] = [];
  for (let m = 0; m < measureCount; m++) {
    measures.push({
      number: m + 1,
      startTimeSec: m * secPerMeasure,
      endTimeSec: (m + 1) * secPerMeasure,
      beats,
      beatType,
    });
  }

  return {
    id: `abc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    title,
    composer,
    sourceFormat: 'abc',
    createdAt: Date.now(),
    defaultBpm: bpm,
    durationSec,
    tempoEvents: [{ timeSec: 0, bpm }],
    measures,
    notes,
    minMidi,
    maxMidi,
  };
}
