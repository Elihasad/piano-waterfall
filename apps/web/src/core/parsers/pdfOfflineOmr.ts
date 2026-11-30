import { clampMidi } from '../noteNames';
import type { Hand, MeasureEvent, NoteEvent, Song } from '../types';
import {
  detectStavesWithWasm,
  extractNotesFromGrayscalePageWithWasm,
  loadOmrWasm,
} from './omrWasmBridge';
import { extractVectorGeometryFromOps, type VectorGeometry } from './pdfVectorExtractor';

export interface DetectedStaff {
  linesY: [number, number, number, number, number];
  spacing: number;
  topY: number;
  bottomY: number;
  clef: 'treble' | 'bass';
  hand: Hand;
}

export interface SmuflTextItem {
  str: string;
  x: number;
  y: number;
  fontSize: number;
}

const MAJOR_SCALE_OFFSETS = [0, 2, 4, 5, 7, 9, 11]; // C D E F G A B
const FLAT_ORDER_DEGREES = [6, 2, 5, 1, 4, 0, 3]; // B E A D G C F
const SHARP_ORDER_DEGREES = [3, 0, 4, 1, 5, 2, 6]; // F C G D A E B

// SMuFL Unicode code points (Bravura / Leland / Petaluma — MuseScore, Dorico, Sibelius)
const SMUFL_CLEF_ANCHOR: Record<string, { clef: 'treble' | 'bass'; anchorDiatonic: number }> = {
  '\uE050': { clef: 'treble', anchorDiatonic: 32 }, // gClef (G4)
  '\uE052': { clef: 'treble', anchorDiatonic: 25 }, // gClef8vb (G3, -1 oct)
  '\uE053': { clef: 'treble', anchorDiatonic: 39 }, // gClef8va (G5, +1 oct)
  '\uE054': { clef: 'treble', anchorDiatonic: 46 }, // gClef15ma (G6, +2 oct)
  '\uE062': { clef: 'bass', anchorDiatonic: 24 },   // fClef (F3)
  '\uE064': { clef: 'bass', anchorDiatonic: 17 },   // fClef8vb (F2, -1 oct)
  '\uE065': { clef: 'bass', anchorDiatonic: 31 },   // fClef8va (F4, +1 oct)
};
const SMUFL_G_CLEF = '\uE050';
const SMUFL_F_CLEF = '\uE062';
const SMUFL_NOTES_BLACK = new Set(['\uE0A4', '\uF4BE', '\uF468']);
const SMUFL_NOTES_HALF = new Set(['\uE0A3', '\uF4BD', '\uF467']);
const SMUFL_NOTES_WHOLE = new Set(['\uE0A2', '\uF4BC', '\uF466']);
const SMUFL_FLAT = '\uE260';
const SMUFL_NATURAL = '\uE261';
const SMUFL_SHARP = '\uE262';
const SMUFL_AUG_DOT = '\uE1E7';
const SMUFL_PEDAL = '\uE650';
const SMUFL_OTTAVA_8VA = '\uE510';
const SMUFL_OTTAVA_15MA = '\uE514';
const SMUFL_DYNAMICS: Record<string, number> = {
  '\uE52A': 0.32, // ppp
  '\uE52B': 0.42, // pp
  '\uE520': 0.54, // p
  '\uE52C': 0.64, // mp
  '\uE52D': 0.76, // mf
  '\uE522': 0.88, // f
  '\uE52F': 0.96, // ff
  '\uE530': 1.0,  // fff
};
const SMUFL_RESTS = new Set(['\uE4E3', '\uE4E4', '\uE4E5', '\uE4E6', '\uE4E7']);
const SMUFL_FLAGS_8TH = new Set(['\uE240', '\uE241']);
const SMUFL_FLAGS_16TH = new Set(['\uE242', '\uE243']);
const SMUFL_FLAGS_32ND = new Set(['\uE244', '\uE245']);
const SMUFL_TIME_COMMON = '\uE08A';
const SMUFL_TIME_CUT = '\uE08B';
const SMUFL_TIME_DIGITS: Record<string, number> = {
  '\uE082': 2,
  '\uE083': 3,
  '\uE084': 4,
  '\uE085': 5,
  '\uE086': 6,
  '\uE087': 7,
  '\uE088': 8,
  '\uE089': 9,
};

function diatonicWithAccidentalToMidi(diatonic: number, accidentalOffset: number): number {
  const octave = Math.floor(diatonic / 7);
  const degree = ((diatonic % 7) + 7) % 7;
  return clampMidi((octave + 1) * 12 + MAJOR_SCALE_OFFSETS[degree] + accidentalOffset);
}

/**
 * High-precision offline extractor for SMuFL vector PDFs (MuseScore, Dorico, Sibelius, etc.).
 * Reads exact glyph coordinates (clefs, key signatures, accidentals, noteheads, tempo)
 * directly from pdf.js text items with zero image noise.
 */
export function extractNotesFromSmuflItems(
  items: SmuflTextItem[],
  startMeasureNumber: number,
  startTimeSec: number,
  defaultBpm = 110,
  geometry?: VectorGeometry,
  initialTimeSig: { beats: number; beatType: number } = { beats: 4, beatType: 4 },
): {
  notes: NoteEvent[];
  measures: MeasureEvent[];
  nextMeasureNumber: number;
  endTimeSec: number;
  detectedBpm?: number;
  detectedTimeSig?: { beats: number; beatType: number };
} {
  let detectedBpm: number | undefined;
  let detectedBpmRaw: number | undefined;
  let detectedBpmHadDot = false;
  for (const item of items) {
    const m = item.str.match(/=\s*(\d{2,3})\b/);
    if (m) {
      const val = Number.parseInt(m[1], 10);
      if (val >= 30 && val <= 260) {
        // Dotted-quarter tempo (e.g. 12/8 or 6/8 "♩. = 64" -> 96 quarter-note BPM),
        // checking both same text item and adjacent SMuFL dot glyphs (E1E7 or ECA7 metronome dot)
        const hasInlineDot =
          item.str.includes(SMUFL_AUG_DOT) || item.str.includes('\uECA7') || item.str.includes('.');
        const hasNearbyDot = items.some(
          (other) =>
            other !== item &&
            (other.str.includes(SMUFL_AUG_DOT) || other.str.includes('\uECA7')) &&
            other.x <= item.x + item.fontSize &&
            item.x - other.x < item.fontSize * 3.5 &&
            Math.abs(other.y - item.y) < item.fontSize * 1.4,
        );
        detectedBpmRaw = val;
        detectedBpmHadDot = hasInlineDot || hasNearbyDot;
        detectedBpm = detectedBpmHadDot ? Math.round(val * 1.5) : val;
        break;
      }
    }
  }
  if (detectedBpm === undefined) {
    const ITALIAN_TEMPOS: ReadonlyArray<[RegExp, number]> = [
      [/\bprestissimo\b/i, 192],
      [/\bpresto\b/i, 176],
      [/\bvivace\b/i, 152],
      [/\ballegro\b/i, 132],
      [/\ballegretto\b/i, 112],
      [/\bmoderato\b/i, 100],
      [/\bandantino\b/i, 84],
      [/\bandante\b/i, 74],
      [/\badagietto\b/i, 64],
      [/\badagio\b/i, 54],
      [/\blento\b/i, 52],
      [/\blargo\b/i, 48],
      [/\bgrave\b/i, 44],
    ];
    const topDownItems = [...items]
      .filter((it) => it.str && it.str.length >= 4)
      .sort((a, b) => b.y - a.y || a.x - b.x);
    for (const item of topDownItems) {
      for (const [rx, tempoVal] of ITALIAN_TEMPOS) {
        if (rx.test(item.str)) {
          detectedBpm = tempoVal;
          break;
        }
      }
      if (detectedBpm !== undefined) break;
    }
  }
  // If compound meter (6/8, 9/8, 12/8) is present on page 1 and tempo is <= 80 without explicit dot,
  // MuseScore commonly writes dotted-quarter = 64 (= 96 quarter-note BPM)
  const hasCompoundEighthSig =
    items.some((it) => it.str.includes('\uE088')) &&
    items.some((it) => it.str.includes('\uE086') || it.str.includes('\uE089') || it.str.includes('\uE081\uE082'));
  if (detectedBpmRaw !== undefined && !detectedBpmHadDot && hasCompoundEighthSig && detectedBpmRaw <= 80) {
    detectedBpm = Math.round(detectedBpmRaw * 1.5);
  }
  const bpm = detectedBpm ?? defaultBpm;
  const secPerBeat = 60 / bpm;

  // Flatten multi-glyph runs into individual glyph items
  const glyphs: Array<{ ch: string; x: number; y: number; fontSize: number }> = [];
  for (const item of items) {
    if (!item.str) continue;
    const chars = Array.from(item.str);
    chars.forEach((ch, idx) => {
      glyphs.push({
        ch,
        x: item.x + idx * (item.fontSize * 0.35),
        y: item.y,
        fontSize: item.fontSize || 20,
      });
    });
  }

  interface SmuflStaff {
    clef: 'treble' | 'bass';
    hand: Hand;
    x: number;
    anchorY: number; // G4 line for treble, F3 line for bass
    fontSize: number;
    stepPx: number; // 1 diatonic half-step = fontSize / 8
    clefEvents: Array<{ x: number; anchorDiatonic: number }>; // supports mid-line clef & 8va/8vb clef changes!
    keyAccidentals: Map<number, number>; // degree (0..6) -> -1 | +1
  }

  const clefs = glyphs
    .filter((g) => g.ch in SMUFL_CLEF_ANCHOR)
    .sort((a, b) => b.y - a.y); // Top of page (higher PDF Y) to bottom

  if (clefs.length === 0) {
    return {
      notes: [],
      measures: [],
      nextMeasureNumber: startMeasureNumber,
      endTimeSec: startTimeSec,
      detectedBpm,
    };
  }

  // Group clefs by staff row while preserving ALL mid-line clef changes sorted by X!
  const staffRows: Array<{
    primary: (typeof clefs)[number];
    allClefs: Array<(typeof clefs)[number]>;
  }> = [];
  for (const c of clefs) {
    const sameRow = staffRows.find((r) => Math.abs(r.primary.y - c.y) < Math.max(r.primary.fontSize, c.fontSize) * 0.7);
    if (!sameRow) {
      staffRows.push({ primary: c, allClefs: [c] });
    } else {
      sameRow.allClefs.push(c);
      if (c.x < sameRow.primary.x) {
        sameRow.primary = c;
      }
    }
  }

  const accidentals = glyphs.filter(
    (g) => g.ch === SMUFL_FLAT || g.ch === SMUFL_SHARP || g.ch === SMUFL_NATURAL,
  );
  const augDots = glyphs.filter((g) => g.ch === SMUFL_AUG_DOT);
  const restGlyphs = glyphs.filter((g) => SMUFL_RESTS.has(g.ch));
  const flagGlyphs = glyphs.filter(
    (g) => SMUFL_FLAGS_8TH.has(g.ch) || SMUFL_FLAGS_16TH.has(g.ch) || SMUFL_FLAGS_32ND.has(g.ch),
  );
  const pedalGlyphs = glyphs.filter((g) => g.ch === SMUFL_PEDAL);
  const ottavaGlyphs = glyphs.filter((g) => g.ch === SMUFL_OTTAVA_8VA || g.ch === SMUFL_OTTAVA_15MA);
  const dynamicGlyphs = glyphs.filter((g) => g.ch in SMUFL_DYNAMICS);
  const timeDigitGlyphs = glyphs.filter(
    (g) => g.ch in SMUFL_TIME_DIGITS || g.ch === SMUFL_TIME_COMMON || g.ch === SMUFL_TIME_CUT,
  );
  const noteGlyphs = glyphs.filter(
    (g) => SMUFL_NOTES_BLACK.has(g.ch) || SMUFL_NOTES_HALF.has(g.ch) || SMUFL_NOTES_WHOLE.has(g.ch),
  );

  if (noteGlyphs.length === 0) {
    return {
      notes: [],
      measures: [],
      nextMeasureNumber: startMeasureNumber,
      endTimeSec: startTimeSec,
      detectedBpm,
    };
  }

  const staves: SmuflStaff[] = staffRows.map((row) => {
    const c = row.primary;
    const clefMeta = SMUFL_CLEF_ANCHOR[c.ch] ?? { clef: 'treble', anchorDiatonic: 32 };
    const clef: 'treble' | 'bass' = clefMeta.clef;
    const fontSize = c.fontSize > 4 ? c.fontSize : 20;
    const stepPx = fontSize / 8;

    const clefEvents = [...row.allClefs]
      .sort((a, b) => a.x - b.x)
      .map((cg) => ({
        x: cg.x,
        anchorDiatonic: SMUFL_CLEF_ANCHOR[cg.ch]?.anchorDiatonic ?? clefMeta.anchorDiatonic,
      }));

    // Detect key signature accidentals immediately to the right of the clef (supports up to 7 flats/sharps!)
    const firstNoteOnStaff = noteGlyphs
      .filter((n) => n.x > c.x + fontSize * 0.5 && Math.abs(n.y - c.y) < fontSize * 1.8)
      .reduce((minX, n) => Math.min(minX, n.x), Infinity);
    const keyMaxX = Math.min(c.x + fontSize * 4.8, firstNoteOnStaff - fontSize * 0.3);

    const keyFlats = accidentals.filter(
      (a) =>
        a.ch === SMUFL_FLAT &&
        a.x > c.x &&
        a.x < keyMaxX &&
        Math.abs(a.y - c.y) < fontSize * 1.15,
    );
    const keySharps = accidentals.filter(
      (a) =>
        a.ch === SMUFL_SHARP &&
        a.x > c.x &&
        a.x < keyMaxX &&
        Math.abs(a.y - c.y) < fontSize * 1.15,
    );

    const keyAccidentals = new Map<number, number>();
    if (keyFlats.length >= keySharps.length && keyFlats.length > 0) {
      const count = Math.min(7, keyFlats.length);
      for (let i = 0; i < count; i++) keyAccidentals.set(FLAT_ORDER_DEGREES[i], -1);
    } else if (keySharps.length > 0) {
      const count = Math.min(7, keySharps.length);
      for (let i = 0; i < count; i++) keyAccidentals.set(SHARP_ORDER_DEGREES[i], 1);
    }

    return {
      clef,
      hand: clef === 'bass' ? 'left' : 'right',
      x: c.x,
      anchorY: c.y,
      fontSize,
      stepPx,
      clefEvents,
      keyAccidentals,
    };
  });

  // Group staves into grand-staff systems (handles Treble+Bass AND temporary Treble+Treble / Bass+Bass!)
  const systems: SmuflStaff[][] = [];
  for (let i = 0; i < staves.length; i++) {
    const cur = staves[i];
    const next = staves[i + 1];
    if (next && cur.anchorY - next.anchorY > cur.fontSize * 1.2 && cur.anchorY - next.anchorY < cur.fontSize * 5.8) {
      cur.hand = 'right';
      next.hand = 'left';
      systems.push([cur, next]);
      i++;
    } else {
      systems.push([cur]);
    }
  }

  // Detect time signature (carry forward from previous page if not printed on this page!)
  let timeBeats = initialTimeSig.beats;
  let timeBeatType = initialTimeSig.beatType;
  let detectedTimeSig: { beats: number; beatType: number } | undefined;
  if (staves.length > 0 && timeDigitGlyphs.length >= 1) {
    const firstStaff = staves[0];
    const nearClefTime = timeDigitGlyphs
      .filter(
        (d) =>
          d.x > firstStaff.x &&
          d.x - firstStaff.x < firstStaff.fontSize * 5.2 &&
          Math.abs(d.y - firstStaff.anchorY) < firstStaff.fontSize * 1.1,
      )
      .sort((a, b) => b.y - a.y);
    if (nearClefTime.some((d) => d.ch === SMUFL_TIME_COMMON)) {
      timeBeats = 4;
      timeBeatType = 4;
      detectedTimeSig = { beats: 4, beatType: 4 };
    } else if (nearClefTime.some((d) => d.ch === SMUFL_TIME_CUT)) {
      timeBeats = 2;
      timeBeatType = 2;
      detectedTimeSig = { beats: 2, beatType: 2 };
    } else if (nearClefTime.length >= 2) {
      const num = SMUFL_TIME_DIGITS[nearClefTime[0].ch];
      const den = SMUFL_TIME_DIGITS[nearClefTime[1].ch];
      if (num && den) {
        timeBeats = num;
        timeBeatType = den;
        detectedTimeSig = { beats: num, beatType: den };
      }
    }
  }
  const beatsPerMeasure = timeBeats * (4 / timeBeatType);

  // Assign each notehead and rest to its closest staff vertically
  interface SmuflParsedNote {
    x: number;
    y: number;
    diatonic: number;
    inlineAccidental: number | null; // -1 | 0 | +1 if explicitly marked left of notehead
    keyAccidental: number;
    midi: number;
    hand: Hand;
    kind: 'whole' | 'half' | 'black';
    hasDot: boolean;
    exactBeats: number; // exact rhythmic duration from head + beams/flags + dot
  }
  const systemNotesMap = new Map<number, SmuflParsedNote[]>();
  const systemRestsMap = new Map<number, Array<{ x: number; hand: Hand; beats: number }>>();

  for (const rg of restGlyphs) {
    let bestSysIdx = -1;
    let bestStaff: SmuflStaff | null = null;
    let bestDist = Infinity;
    systems.forEach((sys, sIdx) => {
      for (const st of sys) {
        const dist = Math.abs(rg.y - st.anchorY);
        if (dist < bestDist && dist < st.fontSize * 2.0) {
          bestDist = dist;
          bestSysIdx = sIdx;
          bestStaff = st;
        }
      }
    });
    if (bestSysIdx < 0 || !bestStaff) continue;
    const st: SmuflStaff = bestStaff;
    if (rg.x < st.x + st.fontSize * 0.5) continue;
    const restHasDot = augDots.some(
      (d) => d.x > rg.x && d.x - rg.x < st.fontSize * 0.9 && Math.abs(d.y - rg.y) < st.stepPx * 2.0,
    );
    const baseRest =
      rg.ch === '\uE4E3' ? beatsPerMeasure : rg.ch === '\uE4E4' ? 2 : rg.ch === '\uE4E5' ? 1 : rg.ch === '\uE4E6' ? 0.5 : 0.25;
    const arr = systemRestsMap.get(bestSysIdx) ?? [];
    arr.push({ x: rg.x, hand: st.hand, beats: restHasDot ? baseRest * 1.5 : baseRest });
    systemRestsMap.set(bestSysIdx, arr);
  }

  for (const ng of noteGlyphs) {
    let bestSysIdx = -1;
    let bestStaff: SmuflStaff | null = null;
    let bestDist = Infinity;

    systems.forEach((sys, sIdx) => {
      for (const st of sys) {
        const dist = Math.abs(ng.y - st.anchorY);
        if (dist < bestDist && dist < st.fontSize * 3.0) {
          bestDist = dist;
          bestSysIdx = sIdx;
          bestStaff = st;
        }
      }
    });

    if (bestSysIdx < 0 || !bestStaff) continue;
    const st: SmuflStaff = bestStaff;

    if (ng.x < st.x + st.fontSize * 0.5) continue;

    const stepsFromAnchor = Math.round((ng.y - st.anchorY) / st.stepPx);
    // Use the active clef at this notehead's X position (supports mid-line clef & 8va/8vb clef changes!)
    let anchorDiatonic = st.clefEvents[0]?.anchorDiatonic ?? (st.clef === 'treble' ? 32 : 24);
    for (const ce of st.clefEvents) {
      if (ce.x < ng.x) {
        anchorDiatonic = ce.anchorDiatonic;
      } else {
        break;
      }
    }
    const diatonic = anchorDiatonic + stepsFromAnchor;
    const degree = ((diatonic % 7) + 7) % 7;

    const keyAccidental = st.keyAccidentals.get(degree) ?? 0;
    let inlineAccidental: number | null = null;
    const inlineAcc = accidentals.find(
      (a) =>
        a.x < ng.x &&
        ng.x - a.x < st.fontSize * 0.85 &&
        Math.abs(a.y - ng.y) < st.stepPx * 1.4 &&
        a.x > st.x + st.fontSize * 1.2,
    );
    if (inlineAcc) {
      inlineAccidental =
        inlineAcc.ch === SMUFL_FLAT ? -1 : inlineAcc.ch === SMUFL_SHARP ? 1 : 0;
    }
    const accOffset = inlineAccidental !== null ? inlineAccidental : keyAccidental;

    const hasDot = augDots.some(
      (d) =>
        d.x > ng.x &&
        d.x - ng.x < st.fontSize * 0.95 &&
        Math.abs(d.y - ng.y) < st.stepPx * 1.6,
    );

    const midi = diatonicWithAccidentalToMidi(diatonic, accOffset);
    const kind: SmuflParsedNote['kind'] = SMUFL_NOTES_WHOLE.has(ng.ch)
      ? 'whole'
      : SMUFL_NOTES_HALF.has(ng.ch)
        ? 'half'
        : 'black';

    // Determine exact rhythmic duration from notehead + SMuFL flag + PDF vector beam count + dot
    let baseBeats = 1.0;
    if (kind === 'whole') {
      baseBeats = 4.0;
    } else if (kind === 'half') {
      baseBeats = 2.0;
    } else {
      // Check SMuFL flag attached to this note's stem
      const nearFlag = flagGlyphs.find(
        (f) => Math.abs(f.x - ng.x) < st.fontSize * 0.55 && Math.abs(f.y - ng.y) < st.fontSize * 1.8,
      );
      if (nearFlag) {
        baseBeats = SMUFL_FLAGS_32ND.has(nearFlag.ch)
          ? 0.125
          : SMUFL_FLAGS_16TH.has(nearFlag.ch)
            ? 0.25
            : 0.5;
      } else if (geometry && geometry.beams.length > 0) {
        // Count stacked vector beams intersecting this note's stem X within this staff's vertical reach
        const matchingBeams = geometry.beams.filter(
          (b) =>
            ng.x >= b.x1 - st.fontSize * 0.45 &&
            ng.x <= b.x2 + st.fontSize * 0.45 &&
            Math.abs(b.y - ng.y) <= st.fontSize * 2.6,
        );
        // Deduplicate beam Y levels within 0.1 * fontSize (scale-invariant!)
        const distinctLevels: number[] = [];
        for (const b of matchingBeams) {
          if (!distinctLevels.some((ly) => Math.abs(ly - b.y) < st.fontSize * 0.1)) {
            distinctLevels.push(b.y);
          }
        }
        const beamCount = Math.min(3, distinctLevels.length);
        baseBeats = beamCount === 0 ? 1.0 : beamCount === 1 ? 0.5 : beamCount === 2 ? 0.25 : 0.125;
      }
    }
    const exactBeats = hasDot ? baseBeats * 1.5 : baseBeats;

    const arr = systemNotesMap.get(bestSysIdx) ?? [];
    arr.push({
      x: ng.x,
      y: ng.y,
      diatonic,
      inlineAccidental,
      keyAccidental,
      midi,
      hand: st.hand,
      kind,
      hasDot,
      exactBeats,
    });
    systemNotesMap.set(bestSysIdx, arr);
  }

  interface EmittedNote extends NoteEvent {
    pdfX: number;
    pdfY: number;
    sysIdx: number;
  }
  const emittedNotes: EmittedNote[] = [];
  const measures: MeasureEvent[] = [];
  let curTime = startTimeSec;
  let curMeasure = startMeasureNumber;
  let idCounter = 0;

  let currentDynamicVel = 0.76; // carries across systems until next dynamic glyph (p, mf, f, ff...)

  systems.forEach((sys, sIdx) => {
    const sysNotes = systemNotesMap.get(sIdx);
    if (!sysNotes || sysNotes.length === 0) return;
    const sysRests = systemRestsMap.get(sIdx) ?? [];

    sysNotes.sort((a, b) => a.x - b.x);
    const fontSize = sys[0].fontSize;
    // Tight chord clustering so consecutive repeated 16th notes are NOT swallowed as one chord
    const clusterTol = Math.max(2.5, fontSize * 0.16);

    // Determine system vertical bounds to match pedal marks, ottavas (8va/15ma), and dynamics
    const sysTopY = Math.max(...sys.map((st) => st.anchorY));
    const sysBotY = Math.min(...sys.map((st) => st.anchorY)) - fontSize * 0.8;
    const firstContentX = Math.min(
      sysNotes[0].x,
      ...sysRests.map((r) => r.x),
    );
    const lastContentX = Math.max(
      sysNotes[sysNotes.length - 1].x,
      ...sysRests.map((r) => r.x),
    );

    const sysPedals = pedalGlyphs
      .filter((p) => p.y < sysBotY + fontSize * 0.5 && p.y > sysBotY - fontSize * 2.5)
      .sort((a, b) => a.x - b.x);

    const sysOttavas = ottavaGlyphs
      .filter((o) => o.y >= sysTopY + fontSize * 0.4 && o.y <= sysTopY + fontSize * 3.5)
      .sort((a, b) => a.x - b.x);

    const sysDynamics = dynamicGlyphs
      .filter((d) => d.y >= sysBotY - fontSize * 1.2 && d.y <= sysTopY + fontSize * 1.2)
      .sort((a, b) => a.x - b.x);

    const getDynamicAtX = (x: number, hand: Hand, beatOffset: number): number => {
      let vel = currentDynamicVel;
      for (const d of sysDynamics) {
        if (d.x <= x + fontSize * 0.6) {
          vel = SMUFL_DYNAMICS[d.ch] ?? vel;
        } else {
          break;
        }
      }
      const handScale = hand === 'left' ? 0.84 : 1.0;
      const downbeatBoost = beatOffset < 0.05 ? 0.06 : 0;
      return Math.max(0.25, Math.min(1.0, vel * handScale + downbeatBoost));
    };

    const getOttavaShiftAtX = (x: number, hand: Hand, measureEndX: number): number => {
      if (hand !== 'right' || sysOttavas.length === 0) return 0;
      for (let i = sysOttavas.length - 1; i >= 0; i--) {
        const o = sysOttavas[i];
        if (o.x <= x + fontSize * 0.4 && x <= measureEndX) {
          return o.ch === SMUFL_OTTAVA_15MA ? 24 : 12;
        }
      }
      return 0;
    };

    // Find REAL vertical barlines belonging to this system (strictly rejecting note stems!)
    const rawBarXs: number[] = [];
    if (geometry && geometry.barlines.length > 0) {
      if (sys.length >= 2) {
        // Grand-staff barlines MUST span continuously between Treble and Bass staves
        const trebleY = sys[0].anchorY;
        const bassY = sys[1].anchorY;
        const staffSpan = Math.max(fontSize, trebleY - bassY);
        for (const bl of geometry.barlines) {
          const spansBothStaves =
            bl.yMax >= trebleY &&
            bl.yMin <= bassY + fontSize * 0.55 &&
            bl.yMax - bl.yMin >= staffSpan * 0.85;
          if (spansBothStaves && bl.x > firstContentX + fontSize * 1.2) {
            rawBarXs.push(bl.x);
          }
        }
      } else {
        // Single-staff barlines match the exact 5-line staff bounds and don't sit on a notehead
        const st = sys[0];
        const staffTop = st.clef === 'treble' ? st.anchorY + fontSize * 0.75 : st.anchorY + fontSize * 0.25;
        const staffBot = staffTop - fontSize;
        for (const bl of geometry.barlines) {
          const matchesStaffHeight =
            Math.abs(bl.yMax - staffTop) <= fontSize * 0.2 &&
            Math.abs(bl.yMin - staffBot) <= fontSize * 0.2;
          const touchesNote = sysNotes.some((n) => Math.abs(n.x - bl.x) < fontSize * 0.35);
          if (matchesStaffHeight && !touchesNote && bl.x > firstContentX + fontSize * 1.2) {
            rawBarXs.push(bl.x);
          }
        }
      }
    }
    rawBarXs.sort((a, b) => a - b);
    // Deduplicate double barlines and enforce minimum realistic measure width (>= 2.4 * fontSize)
    const barXs: number[] = [];
    for (const bx of rawBarXs) {
      if (barXs.length === 0 || bx - barXs[barXs.length - 1] >= Math.max(24, fontSize * 2.4)) {
        barXs.push(bx);
      }
    }

    if (barXs.length >= 1) {
      // VECTOR MEASURE-BY-MEASURE RECONSTRUCTION (exact barline lock!)
      const measureBounds: Array<{ xStart: number; xEnd: number }> = [];
      let prevX = firstContentX - fontSize * 0.4;
      for (const bx of barXs) {
        if (bx > prevX + fontSize * 0.8) {
          measureBounds.push({ xStart: prevX, xEnd: bx });
          prevX = bx;
        }
      }
      if (lastContentX > prevX + fontSize * 0.4) {
        measureBounds.push({ xStart: prevX, xEnd: lastContentX + fontSize * 0.8 });
      }

      measureBounds.forEach((mb) => {
        const mStartSec = curTime;
        const mDurSec = beatsPerMeasure * secPerBeat;
        const mEndSec = mStartSec + mDurSec;
        const hasPedalInMeasure = sysPedals.some((p) => p.x >= mb.xStart - fontSize && p.x <= mb.xEnd);

        measures.push({
          number: curMeasure,
          startTimeSec: mStartSec,
          endTimeSec: mEndSec,
          beats: timeBeats,
          beatType: timeBeatType,
        });

        for (const hand of ['right', 'left'] as const) {
          const mNotes = sysNotes.filter(
            (n) => n.hand === hand && n.x >= mb.xStart && n.x < mb.xEnd,
          );
          const mRests = sysRests.filter(
            (r) => r.hand === hand && r.x >= mb.xStart && r.x < mb.xEnd,
          );
          if (mNotes.length === 0) continue;

          // Build ordered events (note chords + rests) in this measure for this hand
          type MeasureEventItem =
            | { type: 'chord'; x: number; notes: SmuflParsedNote[]; beats: number }
            | { type: 'rest'; x: number; beats: number };

          const events: MeasureEventItem[] = [];
          for (const n of mNotes) {
            const last = events[events.length - 1];
            if (last && last.type === 'chord' && Math.abs(n.x - last.x) <= clusterTol) {
              last.notes.push(n);
              last.beats = Math.min(last.beats, n.exactBeats);
            } else {
              events.push({ type: 'chord', x: n.x, notes: [n], beats: n.exactBeats });
            }
          }
          for (const r of mRests) {
            events.push({ type: 'rest', x: r.x, beats: r.beats });
          }
          events.sort((a, b) => a.x - b.x);

          const totalEventBeats = events.reduce((acc, ev) => acc + ev.beats, 0);
          // Only use strict cumulative beats when the measure sums accurately to beatsPerMeasure;
          // otherwise detect uniform runs (e.g. steady triplets/8ths/16ths) or quantize to 12/beat
          // (exact LCM of 16ths and triplets — eliminates limping/stuttering triplets!)
          const exactFit = Math.abs(totalEventBeats - beatsPerMeasure) <= 0.26;
          const firstEvX = events[0].x;
          const mSpan = Math.max(1, mb.xEnd - firstEvX);

          let isUniformGrid = false;
          if (!exactFit && events.length >= 4) {
            const dxs: number[] = [];
            for (let i = 1; i < events.length; i++) {
              dxs.push(events[i].x - events[i - 1].x);
            }
            const sortedDxs = [...dxs].sort((a, b) => a - b);
            const medDx = sortedDxs[Math.floor(sortedDxs.length / 2)] || 1;
            const allEven = dxs.every((d) => d >= medDx * 0.62 && d <= medDx * 1.45);
            const fillsMeasure = events[events.length - 1].x - firstEvX >= mSpan * 0.65;
            isUniformGrid = allEven && fillsMeasure;
          }

          const gridSub = events.length >= 5 ? 12 : 4;
          let cumBeat = 0;
          const measureAccMap = new Map<number, number>(); // diatonic pitch -> measure-scoped accidental
          events.forEach((ev, evIdx) => {
            let beatOffset: number;
            if (exactFit) {
              beatOffset = cumBeat;
              cumBeat += ev.beats;
            } else if (isUniformGrid) {
              beatOffset = (evIdx / events.length) * beatsPerMeasure;
            } else {
              const normX = Math.max(0, Math.min(0.96, (ev.x - firstEvX) / mSpan));
              beatOffset = Math.round(normX * beatsPerMeasure * gridSub) / gridSub;
            }

            if (ev.type === 'chord') {
              const nextEv = events[evIdx + 1];
              const nextBeat = nextEv
                ? exactFit
                  ? beatOffset + ev.beats
                  : isUniformGrid
                    ? ((evIdx + 1) / events.length) * beatsPerMeasure
                    : Math.round(Math.max(0, Math.min(0.96, (nextEv.x - firstEvX) / mSpan)) * beatsPerMeasure * gridSub) / gridSub
                : beatsPerMeasure;
              const gapToNext = Math.max(1 / gridSub, nextBeat - beatOffset);

              const seenMidis = new Set<number>();
              for (const item of ev.notes) {
                // Apply measure-scoped accidental persistence
                if (item.inlineAccidental !== null) {
                  measureAccMap.set(item.diatonic, item.inlineAccidental);
                }
                const effectiveAcc = measureAccMap.has(item.diatonic)
                  ? measureAccMap.get(item.diatonic)!
                  : item.keyAccidental;
                const ottavaShift = getOttavaShiftAtX(item.x, hand, mb.xEnd);
                const resolvedMidi = clampMidi(
                  diatonicWithAccidentalToMidi(item.diatonic, effectiveAcc) + ottavaShift,
                );

                if (seenMidis.has(resolvedMidi)) continue;
                seenMidis.add(resolvedMidi);
                let durBeats = exactFit
                  ? item.exactBeats
                  : item.kind === 'whole' || item.kind === 'half'
                    ? Math.min(beatsPerMeasure - beatOffset, item.exactBeats)
                    : Math.min(item.exactBeats, gapToNext);
                if (hasPedalInMeasure && hand === 'left' && durBeats < 1.5) {
                  durBeats = Math.min(beatsPerMeasure - beatOffset, Math.max(durBeats, 1.5));
                }
                emittedNotes.push({
                  id: `smufl-${curMeasure}-${idCounter++}`,
                  midi: resolvedMidi,
                  startTimeSec: mStartSec + beatOffset * secPerBeat,
                  durationSec: Math.max(0.15, durBeats * secPerBeat),
                  velocity: getDynamicAtX(item.x, hand, beatOffset),
                  hand,
                  measureNumber: curMeasure,
                  pdfX: item.x,
                  pdfY: item.y,
                  sysIdx: sIdx,
                });
              }
            }
          });
        }

        curTime = mEndSec;
        curMeasure += 1;
      });
    } else {
      // FALLBACK (no vector barlines): proportional X-to-beat timing
      const clusters: Array<{ x: number; items: SmuflParsedNote[] }> = [];
      for (const n of sysNotes) {
        const last = clusters[clusters.length - 1];
        if (last && Math.abs(n.x - last.x) <= clusterTol) {
          last.items.push(n);
        } else {
          clusters.push({ x: n.x, items: [n] });
        }
      }

      const positiveGaps: number[] = [];
      for (let i = 1; i < clusters.length; i++) {
        const dx = clusters[i].x - clusters[i - 1].x;
        if (dx > clusterTol) positiveGaps.push(dx);
      }
      positiveGaps.sort((a, b) => a - b);
      const refDx =
        positiveGaps.length > 0
          ? positiveGaps[Math.floor(positiveGaps.length * 0.3)]
          : fontSize * 0.9;
      const pxPerBeat = Math.max(fontSize * 0.85, Math.min(fontSize * 3.2, refDx * 2));
      const quantizeBeat = (x: number) =>
        Math.max(0, Math.round(((x - firstContentX) / pxPerBeat) * 12) / 12);

      const clusterBeats = clusters.map((c) => quantizeBeat(c.x));
      let maxEndBeat = beatsPerMeasure;
      const fallbackAccMaps = new Map<string, Map<number, number>>(); // `${measureOffset}-${hand}` -> diatonic -> acc

      clusters.forEach((cluster, cIdx) => {
        const beatStart = clusterBeats[cIdx];
        const noteStart = curTime + beatStart * secPerBeat;
        const measureOffset = Math.floor(beatStart / beatsPerMeasure);
        const beatInMeasure = beatStart - measureOffset * beatsPerMeasure;
        const seenMidis = new Set<number>();

        for (const item of cluster.items) {
          const accKey = `${measureOffset}-${item.hand}`;
          let accMap = fallbackAccMaps.get(accKey);
          if (!accMap) {
            accMap = new Map<number, number>();
            fallbackAccMaps.set(accKey, accMap);
          }
          if (item.inlineAccidental !== null) {
            accMap.set(item.diatonic, item.inlineAccidental);
          }
          const effectiveAcc = accMap.has(item.diatonic)
            ? accMap.get(item.diatonic)!
            : item.keyAccidental;
          const ottavaShift = getOttavaShiftAtX(item.x, item.hand, lastContentX + fontSize);
          const resolvedMidi = clampMidi(
            diatonicWithAccidentalToMidi(item.diatonic, effectiveAcc) + ottavaShift,
          );

          if (seenMidis.has(resolvedMidi)) continue;
          seenMidis.add(resolvedMidi);
          maxEndBeat = Math.max(maxEndBeat, beatStart + item.exactBeats);
          emittedNotes.push({
            id: `smufl-${curMeasure}-${idCounter++}`,
            midi: resolvedMidi,
            startTimeSec: noteStart,
            durationSec: item.exactBeats * secPerBeat,
            velocity: getDynamicAtX(item.x, item.hand, beatInMeasure),
            hand: item.hand,
            measureNumber: curMeasure + measureOffset,
            pdfX: item.x,
            pdfY: item.y,
            sysIdx: sIdx,
          });
        }
      });

      for (const r of sysRests) {
        maxEndBeat = Math.max(maxEndBeat, quantizeBeat(r.x) + r.beats);
      }

      const systemMeasures = Math.max(1, Math.ceil(maxEndBeat / beatsPerMeasure));
      for (let m = 0; m < systemMeasures; m++) {
        measures.push({
          number: curMeasure + m,
          startTimeSec: curTime + m * beatsPerMeasure * secPerBeat,
          endTimeSec: curTime + (m + 1) * beatsPerMeasure * secPerBeat,
          beats: timeBeats,
          beatType: timeBeatType,
        });
      }

      curTime += systemMeasures * beatsPerMeasure * secPerBeat;
      curMeasure += systemMeasures;
    }

    if (sysDynamics.length > 0) {
      const lastDyn = sysDynamics[sysDynamics.length - 1];
      currentDynamicVel = SMUFL_DYNAMICS[lastDyn.ch] ?? currentDynamicVel;
    }
  });

  // Merge tied notes using short PDF vector tie arcs (scale-invariant with pageFontSize!)
  const pageFontSize = staves[0]?.fontSize || 24;
  const removedIndices = new Set<number>();
  if (geometry && geometry.ties.length > 0 && emittedNotes.length > 1) {
    for (const tie of geometry.ties) {
      const tieSpan = tie.x2 - tie.x1;
      if (tieSpan > pageFontSize * 4.5) continue; // Long arcs are phrase slurs, not ties
      let startIdx = -1;
      let endIdx = -1;
      for (let i = 0; i < emittedNotes.length; i++) {
        if (removedIndices.has(i)) continue;
        const n = emittedNotes[i];
        if (Math.abs(n.pdfY - tie.y) > pageFontSize * 0.75) continue;
        if (startIdx < 0 && Math.abs(n.pdfX - tie.x1) <= pageFontSize * 0.75) {
          startIdx = i;
        } else if (
          startIdx >= 0 &&
          n.midi === emittedNotes[startIdx].midi &&
          n.hand === emittedNotes[startIdx].hand &&
          n.sysIdx === emittedNotes[startIdx].sysIdx &&
          Math.abs(n.pdfX - tie.x2) <= pageFontSize * 0.75
        ) {
          endIdx = i;
          break;
        }
      }
      if (startIdx >= 0 && endIdx >= 0) {
        const a = emittedNotes[startIdx];
        const b = emittedNotes[endIdx];
        // Only merge if Note B starts close to when Note A ends
        if (b.startTimeSec - (a.startTimeSec + a.durationSec) <= secPerBeat * 1.1) {
          const mergedEnd = Math.max(a.startTimeSec + a.durationSec, b.startTimeSec + b.durationSec);
          a.durationSec = mergedEnd - a.startTimeSec;
          removedIndices.add(endIdx);
        }
      }
    }
  }

  const notes: NoteEvent[] = emittedNotes
    .filter((_, idx) => !removedIndices.has(idx))
    .map(({ pdfX: _x, pdfY: _y, sysIdx: _s, ...note }) => note)
    .sort((a, b) => a.startTimeSec - b.startTimeSec || a.midi - b.midi);

  return {
    notes,
    measures,
    nextMeasureNumber: curMeasure,
    endTimeSec: curTime,
    detectedBpm,
    detectedTimeSig,
  };
}

export function diatonicStepToMidi(clef: 'treble' | 'bass', stepsFromBottomLine: number): number {
  const baseDiatonic = clef === 'treble' ? 30 : 18; // E4 = 30, G2 = 18
  const diatonic = baseDiatonic + stepsFromBottomLine;
  const octave = Math.floor(diatonic / 7);
  const degree = ((diatonic % 7) + 7) % 7;
  const midi = (octave + 1) * 12 + MAJOR_SCALE_OFFSETS[degree];
  return clampMidi(midi);
}

function estimateBackgroundBrightness(gray: Uint8Array): number {
  // Sample every 16th pixel to estimate 85th percentile background brightness (fast)
  const hist = new Uint32Array(256);
  let total = 0;
  for (let i = 0; i < gray.length; i += 16) {
    hist[gray[i]]++;
    total++;
  }
  const target = Math.floor(total * 0.85);
  let acc = 0;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= target) return Math.max(180, v);
  }
  return 245;
}

export function detectStavesFromGrayscale(
  gray: Uint8Array,
  width: number,
  height: number,
): DetectedStaff[] {
  const wasmResult = detectStavesWithWasm(gray, width, height);
  if (wasmResult !== null) {
    return wasmResult;
  }
  const bg = estimateBackgroundBrightness(gray);
  // Adaptive threshold catches even thin anti-aliased gray staff lines (~205-220 on white 255)
  const staffThreshold = Math.max(140, bg - 32);

  const rowDarkCounts = new Int32Array(height);
  for (let y = 0; y < height; y++) {
    let count = 0;
    const rowOff = y * width;
    for (let x = 0; x < width; x++) {
      if (gray[rowOff + x] < staffThreshold) count++;
    }
    rowDarkCounts[y] = count;
  }

  // Staff lines typically span at least 22% of page width (handles indented first systems)
  const minLinePixels = Math.floor(width * 0.22);
  const candidateRows: number[] = [];
  let y = 0;
  while (y < height) {
    if (rowDarkCounts[y] >= minLinePixels) {
      let bestY = y;
      let bestCount = rowDarkCounts[y];
      let endY = y;
      while (endY + 1 < height && rowDarkCounts[endY + 1] >= minLinePixels) {
        endY++;
        if (rowDarkCounts[endY] > bestCount) {
          bestCount = rowDarkCounts[endY];
          bestY = endY;
        }
      }
      // Reject thick solid horizontal bands (e.g., headers/borders > 6px thick)
      if (endY - y <= 6) {
        candidateRows.push(bestY);
      }
      y = endY + 1;
    } else {
      y++;
    }
  }

  // Group into 5-line staves with consistent spacing
  const rawStaves: Array<{ linesY: [number, number, number, number, number]; spacing: number }> = [];
  let idx = 0;
  while (idx + 4 < candidateRows.length) {
    const g = candidateRows.slice(idx, idx + 5);
    const diffs = [g[1] - g[0], g[2] - g[1], g[3] - g[2], g[4] - g[3]];
    const avg = (diffs[0] + diffs[1] + diffs[2] + diffs[3]) / 4;
    const validSpacing =
      avg >= 4 &&
      avg <= 42 &&
      diffs.every((d) => Math.abs(d - avg) <= Math.max(2.5, avg * 0.28));

    if (validSpacing) {
      rawStaves.push({
        linesY: [g[0], g[1], g[2], g[3], g[4]],
        spacing: avg,
      });
      idx += 5;
    } else {
      idx += 1;
    }
  }

  // Pair staves into grand-staff systems (treble = right, bass = left)
  const staves: DetectedStaff[] = [];
  let sIdx = 0;
  while (sIdx < rawStaves.length) {
    const current = rawStaves[sIdx];
    const next = rawStaves[sIdx + 1];
    const currentHeight = current.linesY[4] - current.linesY[0];
    const isGrandStaffPair =
      next !== undefined && next.linesY[0] - current.linesY[4] < currentHeight * 3.0;

    if (isGrandStaffPair && next) {
      staves.push({
        linesY: current.linesY,
        spacing: current.spacing,
        topY: current.linesY[0],
        bottomY: current.linesY[4],
        clef: 'treble',
        hand: 'right',
      });
      staves.push({
        linesY: next.linesY,
        spacing: next.spacing,
        topY: next.linesY[0],
        bottomY: next.linesY[4],
        clef: 'bass',
        hand: 'left',
      });
      sIdx += 2;
    } else {
      staves.push({
        linesY: current.linesY,
        spacing: current.spacing,
        topY: current.linesY[0],
        bottomY: current.linesY[4],
        clef: 'treble',
        hand: 'right',
      });
      sIdx += 1;
    }
  }

  return staves;
}

export function extractNotesFromGrayscalePage(
  gray: Uint8Array,
  width: number,
  height: number,
  startMeasureNumber: number,
  startTimeSec: number,
  bpm = 100,
): { notes: NoteEvent[]; measures: MeasureEvent[]; nextMeasureNumber: number; endTimeSec: number } {
  const wasmResult = extractNotesFromGrayscalePageWithWasm(
    gray,
    width,
    height,
    startMeasureNumber,
    startTimeSec,
    bpm,
  );
  if (wasmResult !== null) {
    return wasmResult;
  }
  const staves = detectStavesFromGrayscale(gray, width, height);
  if (staves.length === 0) {
    return { notes: [], measures: [], nextMeasureNumber: startMeasureNumber, endTimeSec: startTimeSec };
  }

  const bg = estimateBackgroundBrightness(gray);
  const noteThreshold = Math.max(120, bg - 65);

  const systems: DetectedStaff[][] = [];
  for (let i = 0; i < staves.length; i++) {
    const s = staves[i];
    if (s.clef === 'treble' && staves[i + 1]?.clef === 'bass') {
      systems.push([s, staves[i + 1]]);
      i++;
    } else {
      systems.push([s]);
    }
  }

  const secPerBeat = 60 / bpm;
  const notes: NoteEvent[] = [];
  const measures: MeasureEvent[] = [];
  let curTime = startTimeSec;
  let curMeasure = startMeasureNumber;
  let idCounter = 0;

  for (const system of systems) {
    const systemNotes: Array<{ x: number; midi: number; hand: Hand; durationBeats: number }> = [];

    for (const staff of system) {
      const sp = staff.spacing;
      const headW = Math.max(5, Math.round(sp * 1.15));
      const headH = Math.max(4, Math.round(sp * 0.9));
      const scanTop = Math.max(0, Math.floor(staff.topY - sp * 3.5));
      const scanBot = Math.min(height - headH, Math.ceil(staff.bottomY + sp * 3.5));
      // Skip left clef/time-signature region (~10% of width)
      const scanLeft = Math.floor(width * 0.1);
      const scanRight = Math.floor(width * 0.97);

      const stepX = Math.max(2, Math.floor(headW / 3));
      const stepY = Math.max(1, Math.floor(headH / 3));
      const candidates: Array<{ x: number; y: number; score: number; hollow: boolean }> = [];

      for (let y = scanTop; y <= scanBot - headH; y += stepY) {
        for (let x = scanLeft; x <= scanRight - headW; x += stepX) {
          let totalDark = 0;
          let totalChecked = 0;
          let borderDark = 0;
          let borderChecked = 0;
          let centerDark = 0;
          let centerChecked = 0;
          let colHits = 0;

          for (let dx = 0; dx < headW; dx++) {
            let colHasDark = false;
            for (let dy = 0; dy < headH; dy++) {
              const py = y + dy;
              const onStaffLine = staff.linesY.some((ly) => Math.abs(py - ly) <= 1);
              if (onStaffLine) continue;

              const isDark = gray[py * width + x + dx] < noteThreshold;
              totalChecked++;
              if (isDark) {
                totalDark++;
                colHasDark = true;
              }

              const isBorder =
                dx === 0 || dx === headW - 1 || dy === 0 || dy === headH - 1 ||
                dx === 1 || dx === headW - 2;
              if (isBorder) {
                borderChecked++;
                if (isDark) borderDark++;
              } else {
                centerChecked++;
                if (isDark) centerDark++;
              }
            }
            if (colHasDark) colHits++;
          }

          if (totalChecked === 0) continue;
          // Reject thin vertical barlines/stems (must span at least 65% of notehead width horizontally)
          if (colHits < headW * 0.65) continue;

          const density = totalDark / totalChecked;
          const borderDensity = borderChecked > 0 ? borderDark / borderChecked : 0;
          const centerDensity = centerChecked > 0 ? centerDark / centerChecked : 0;

          // Filled notehead (quarter / eighth / sixteenth)
          if (density >= 0.42) {
            candidates.push({
              x: x + headW / 2,
              y: y + headH / 2,
              score: density,
              hollow: false,
            });
          } else if (borderDensity >= 0.42 && centerDensity <= 0.3 && density >= 0.24) {
            // Hollow notehead (half / whole note)
            candidates.push({
              x: x + headW / 2,
              y: y + headH / 2,
              score: borderDensity * 0.9,
              hollow: true,
            });
          }
        }
      }

      // Non-maximum suppression
      candidates.sort((a, b) => b.score - a.score);
      const picked: Array<{ x: number; y: number }> = [];
      for (const c of candidates) {
        const tooClose = picked.some(
          (p) => Math.abs(p.x - c.x) < headW * 0.85 && Math.abs(p.y - c.y) < headH * 0.85,
        );
        if (!tooClose) {
          picked.push({ x: c.x, y: c.y });
          const halfStepPx = sp / 2;
          const stepsUp = Math.round((staff.bottomY - c.y) / halfStepPx);
          const midi = diatonicStepToMidi(staff.clef, stepsUp);
          systemNotes.push({
            x: c.x,
            midi,
            hand: staff.hand,
            durationBeats: c.hollow ? 2.0 : 0.75,
          });
        }
      }
    }

    if (systemNotes.length === 0) continue;

    // Sort by X and cluster simultaneous chord notes
    systemNotes.sort((a, b) => a.x - b.x);
    const clusterTol = Math.max(8, system[0].spacing * 1.15);
    const clusters: Array<Array<{ x: number; midi: number; hand: Hand; durationBeats: number }>> = [];

    for (const n of systemNotes) {
      const last = clusters[clusters.length - 1];
      if (last && Math.abs(n.x - last[0].x) <= clusterTol) {
        last.push(n);
      } else {
        clusters.push([n]);
      }
    }

    const beatsPerStep = 0.5;
    const systemDurationSec = Math.max(4 * secPerBeat, clusters.length * beatsPerStep * secPerBeat);
    const systemMeasures = Math.max(1, Math.round(systemDurationSec / (4 * secPerBeat)));

    for (let m = 0; m < systemMeasures; m++) {
      measures.push({
        number: curMeasure + m,
        startTimeSec: curTime + m * 4 * secPerBeat,
        endTimeSec: curTime + (m + 1) * 4 * secPerBeat,
        beats: 4,
        beatType: 4,
      });
    }

    clusters.forEach((cluster, cIdx) => {
      const noteStart = curTime + cIdx * beatsPerStep * secPerBeat;
      const measureOffset = Math.floor((cIdx * beatsPerStep) / 4);
      const seenMidis = new Set<number>();
      for (const item of cluster) {
        if (seenMidis.has(item.midi)) continue;
        seenMidis.add(item.midi);
        notes.push({
          id: `pdf-n-${curMeasure}-${idCounter++}`,
          midi: item.midi,
          startTimeSec: noteStart,
          durationSec: item.durationBeats * secPerBeat,
          velocity: item.hand === 'left' ? 0.68 : 0.82,
          hand: item.hand,
          measureNumber: curMeasure + measureOffset,
        });
      }
    });

    curTime += systemMeasures * 4 * secPerBeat;
    curMeasure += systemMeasures;
  }

  return { notes, measures, nextMeasureNumber: curMeasure, endTimeSec: curTime };
}

export async function parsePdfOffline(
  file: File,
  onProgress?: (progress: { currentPage: number; totalPages: number }) => void,
): Promise<Song> {
  // Load legacy pdf.js + in-process worker + optional Rust/WASM raster OMR core in parallel
  const [pdfjsLib, workerMod] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.mjs'),
    loadOmrWasm(),
  ]);
  (globalThis as unknown as { pdfjsWorker?: unknown }).pdfjsWorker = workerMod;

  const arrayBuffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(arrayBuffer),
    useSystemFonts: true,
    isEvalSupported: false,
  });
  const pdf = await loadingTask.promise;

  const totalPages = pdf.numPages;
  const allNotes: NoteEvent[] = [];
  const allMeasures: MeasureEvent[] = [];
  let nextMeasure = 1;
  let currentTime = 0;
  let bpm = 110;
  let timeSig = { beats: 4, beatType: 4 };

  for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
    onProgress?.({ currentPage: pageNum, totalPages });
    const page = await pdf.getPage(pageNum);

    // 1. Try high-precision SMuFL + Vector OperatorList extraction first (MuseScore, Dorico, Sibelius PDFs)
    let pageExtracted = false;
    try {
      const [textContent, opList] = await Promise.all([
        page.getTextContent(),
        page.getOperatorList(),
      ]);
      const smuflItems: SmuflTextItem[] = [];
      let detectedClefFontSize = 24;
      for (const raw of textContent.items) {
        if (!('str' in raw) || !raw.str) continue;
        const tr = raw.transform as number[];
        const fontSize = Math.hypot(tr[0], tr[1]) || Math.abs(tr[3]) || 20;
        if (
          detectedClefFontSize === 24 &&
          (raw.str.includes(SMUFL_G_CLEF) || raw.str.includes(SMUFL_F_CLEF))
        ) {
          detectedClefFontSize = fontSize;
        }
        smuflItems.push({
          str: raw.str,
          x: tr[4],
          y: tr[5],
          fontSize,
        });
      }
      const geometry = extractVectorGeometryFromOps(
        opList.fnArray,
        opList.argsArray,
        pdfjsLib.OPS as unknown as Record<string, number>,
        detectedClefFontSize,
      );
      const smuflRes = extractNotesFromSmuflItems(
        smuflItems,
        nextMeasure,
        currentTime,
        bpm,
        geometry,
        timeSig,
      );
      if (smuflRes.detectedBpm && pageNum === 1) {
        bpm = smuflRes.detectedBpm;
      }
      if (smuflRes.detectedTimeSig) {
        timeSig = smuflRes.detectedTimeSig;
      }
      if (smuflRes.notes.length > 0) {
        allNotes.push(...smuflRes.notes);
        allMeasures.push(...smuflRes.measures);
        nextMeasure = smuflRes.nextMeasureNumber;
        currentTime = smuflRes.endTimeSec;
        pageExtracted = true;
      }
    } catch {
      // Fall through to raster OMR
    }

    if (pageExtracted) continue;

    // 2. Fallback: Canvas grayscale raster OMR for scanned / non-SMuFL PDFs (capped to 1400px wide to avoid OOM)
    const baseVp = page.getViewport({ scale: 1 });
    const safeScale = Math.min(2.2, 1400 / Math.max(1, baseVp.width));
    const viewport = page.getViewport({ scale: safeScale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) continue;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise;

    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const rgba = imageData.data;
    const gray = new Uint8Array(canvas.width * canvas.height);
    for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
      gray[i] = (rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8;
    }

    const res = extractNotesFromGrayscalePage(
      gray,
      canvas.width,
      canvas.height,
      nextMeasure,
      currentTime,
      bpm,
    );
    allNotes.push(...res.notes);
    allMeasures.push(...res.measures);
    nextMeasure = res.nextMeasureNumber;
    currentTime = res.endTimeSec;
  }

  if (allNotes.length === 0) {
    throw new Error(
      'No sheet music staves or notes detected in this PDF. Please try a clearer digital piano sheet PDF, MusicXML (.musicxml/.mxl), or MIDI (.mid) file.',
    );
  }

  allNotes.sort((a, b) => a.startTimeSec - b.startTimeSec || a.midi - b.midi);
  const minMidi = allNotes.reduce((acc, n) => Math.min(acc, n.midi), 108);
  const maxMidi = allNotes.reduce((acc, n) => Math.max(acc, n.midi), 21);

  return {
    id: `pdf-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    title: file.name.replace(/\.pdf$/i, '') || 'PDF Score',
    composer: 'Offline PDF',
    sourceFormat: 'pdf',
    createdAt: Date.now(),
    defaultBpm: bpm,
    durationSec: Math.max(currentTime, 2),
    tempoEvents: [{ timeSec: 0, bpm }],
    measures: allMeasures,
    notes: allNotes,
    minMidi,
    maxMidi,
  };
}
