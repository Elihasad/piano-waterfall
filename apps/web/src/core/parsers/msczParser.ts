import JSZip from 'jszip';
import { clampMidi } from '../noteNames';
import type { Hand, MeasureEvent, NoteEvent, Song, SourceFormat, TempoEvent } from '../types';
import { normalizeHandSeparation } from './handSeparation';

const DURATION_TYPE_QUARTERS: Record<string, number> = {
  long: 16,
  breve: 8,
  whole: 4,
  half: 2,
  quarter: 1,
  eighth: 0.5,
  '16th': 0.25,
  '32nd': 0.125,
  '64th': 0.0625,
  '128th': 0.03125,
  '256th': 0.015625,
};

const DYNAMIC_VELOCITIES: Record<string, number> = {
  pppp: 0.2,
  ppp: 0.28,
  pp: 0.38,
  p: 0.5,
  mp: 0.64,
  mf: 0.76,
  f: 0.86,
  ff: 0.94,
  fff: 0.98,
  sfz: 0.92,
  fp: 0.85,
};

function generateId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function directChild(parent: Element, tag: string): Element | null {
  for (let i = 0; i < parent.children.length; i++) {
    const ch = parent.children[i];
    if (ch.tagName === tag) return ch;
  }
  return null;
}

function directChildText(parent: Element, tag: string): string {
  return directChild(parent, tag)?.textContent?.trim() ?? '';
}

function parseFractionToQuarters(fracText: string): number | null {
  const m = fracText.trim().match(/^(-?\d+)\s*\/\s*(\d+)$/);
  if (!m) return null;
  const num = Number.parseInt(m[1], 10);
  const den = Number.parseInt(m[2], 10);
  if (!Number.isFinite(num) || !Number.isFinite(den) || den <= 0) return null;
  // In MuseScore, fractions are whole-note fractions (e.g. 1/4 = 1 quarter note, 4/4 = 4 quarters)
  return (num / den) * 4;
}

function computeElementQuarters(
  el: Element,
  measureQuarters: number,
  tupletRatio = 1,
): number {
  const durType = directChildText(el, 'durationType');
  const durFrac = directChildText(el, 'duration');
  if (durType === 'measure') {
    const parsed = durFrac ? parseFractionToQuarters(durFrac) : null;
    return (parsed !== null && parsed > 0 ? parsed : measureQuarters) * tupletRatio;
  }

  let base = DURATION_TYPE_QUARTERS[durType];
  if (base === undefined && durFrac) {
    const parsed = parseFractionToQuarters(durFrac);
    if (parsed !== null && parsed > 0) base = parsed;
  }
  if (base === undefined) base = 1;

  const dots = Number.parseInt(directChildText(el, 'dots') || '0', 10);
  let factor = 1;
  let add = 0.5;
  for (let d = 0; d < Math.min(4, Math.max(0, dots)); d++) {
    factor += add;
    add *= 0.5;
  }
  return base * factor * tupletRatio;
}

function extractMetaTitleAndComposer(scoreEl: Element, fallbackTitle: string): {
  title: string;
  composer: string;
} {
  let title = '';
  let composer = '';

  const metaTags = Array.from(scoreEl.getElementsByTagName('metaTag'));
  for (const tag of metaTags) {
    const name = tag.getAttribute('name');
    const val = tag.textContent?.trim() ?? '';
    if (!val) continue;
    if (name === 'workTitle' && val.toLowerCase() !== 'title') title = val;
    else if (name === 'movementTitle' && !title) title = val;
    else if (name === 'composer' && val.toLowerCase() !== 'composer') composer = val;
  }

  // Fallback to VBox header text frames if metaTags are blank
  const vboxes = Array.from(scoreEl.getElementsByTagName('VBox'));
  for (const vb of vboxes) {
    const texts = Array.from(vb.getElementsByTagName('Text'));
    for (const tx of texts) {
      const style = directChildText(tx, 'style').toLowerCase();
      const val = directChildText(tx, 'text');
      if (!val) continue;
      if (!title && style.includes('title') && val.toLowerCase() !== 'title') {
        title = val;
      } else if (!composer && style.includes('composer') && val.toLowerCase() !== 'composer') {
        composer = val;
      }
    }
  }

  const cleanFallback = fallbackTitle.replace(/\.(mscz|mscx)$/i, '').trim() || 'Untitled';
  return {
    title: title || cleanFallback,
    composer,
  };
}

/**
 * Parses native MuseScore 3.x / 4.x `.mscx` XML into a Piano Waterfall `Song`.
 */
export function parseMscx(
  xmlText: string,
  fallbackTitle: string,
  sourceFormat: SourceFormat = 'mscz',
): Song {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length > 0) {
    throw new Error('Invalid MuseScore file: không thể đọc cấu trúc XML (.mscx).');
  }

  const root = doc.documentElement;
  const scoreEl =
    root?.tagName === 'Score' ? root : (doc.getElementsByTagName('Score')[0] ?? null);
  if (!scoreEl) {
    throw new Error('Invalid MuseScore file: thiếu thẻ <Score>.');
  }

  const { title, composer } = extractMetaTitleAndComposer(scoreEl, fallbackTitle);

  // Identify percussion staves & grand-staff part mapping from <Part> definitions
  const percussionStaffIds = new Set<string>();
  const staffPartIndex = new Map<string, { partIdx: number; staffIdxInPart: number; stavesInPart: number }>();

  const partEls = Array.from(scoreEl.children).filter((el) => el.tagName === 'Part');
  partEls.forEach((partEl, partIdx) => {
    const partStaves = Array.from(partEl.children).filter((el) => el.tagName === 'Staff');
    const useDrumset = partEl.getElementsByTagName('useDrumset')[0]?.textContent?.trim() === '1';
    partStaves.forEach((stEl, idxInPart) => {
      const id = stEl.getAttribute('id') ?? String(idxInPart + 1);
      const staffType = stEl.getElementsByTagName('StaffType')[0];
      const isPerc =
        useDrumset || staffType?.getAttribute('group')?.toLowerCase() === 'percussion';
      if (isPerc) {
        percussionStaffIds.add(id);
      }
      staffPartIndex.set(id, {
        partIdx,
        staffIdxInPart: idxInPart,
        stavesInPart: partStaves.length,
      });
    });
  });

  // Score-level <Staff id="..."> containers hold the actual <Measure> lists
  const scoreStaves = Array.from(scoreEl.children).filter(
    (el) => el.tagName === 'Staff' && el.getElementsByTagName('Measure').length > 0,
  );
  if (scoreStaves.length === 0) {
    throw new Error('Không tìm thấy khuông nhạc (<Staff>) nào trong file MuseScore.');
  }

  const pitchedStaves = scoreStaves.filter(
    (st) => !percussionStaffIds.has(st.getAttribute('id') ?? ''),
  );
  const activeStaves = pitchedStaves.length > 0 ? pitchedStaves : scoreStaves;

  // Pass 1: Collect TimeSignatures and Tempo changes by measure index across all staves
  let maxMeasureCount = 0;
  for (const st of activeStaves) {
    const mCount = Array.from(st.children).filter((c) => c.tagName === 'Measure').length;
    if (mCount > maxMeasureCount) maxMeasureCount = mCount;
  }

  const timeSigByMeasure = new Map<number, { beats: number; beatType: number }>();
  const bpmByMeasure = new Map<number, number>();

  for (const st of activeStaves) {
    const mEls = Array.from(st.children).filter((c) => c.tagName === 'Measure');
    mEls.forEach((mEl, mIdx) => {
      const ts = mEl.getElementsByTagName('TimeSig')[0];
      if (ts && !timeSigByMeasure.has(mIdx)) {
        const sigN = Number.parseInt(directChildText(ts, 'sigN') || '4', 10);
        const sigD = Number.parseInt(directChildText(ts, 'sigD') || '4', 10);
        if (sigN > 0 && sigD > 0) {
          timeSigByMeasure.set(mIdx, { beats: sigN, beatType: sigD });
        }
      }
      const tempoEl = mEl.getElementsByTagName('Tempo')[0];
      if (tempoEl && !bpmByMeasure.has(mIdx)) {
        // MuseScore <Tempo><tempo> stores quarter-notes per second (e.g. 2.0 = 120 BPM)
        const qps = Number.parseFloat(directChildText(tempoEl, 'tempo'));
        if (Number.isFinite(qps) && qps > 0.1) {
          bpmByMeasure.set(mIdx, Math.max(25, Math.min(300, Math.round(qps * 60))));
        }
      }
    });
  }

  // Build authoritative Measure timeline
  const measures: MeasureEvent[] = [];
  const tempoEvents: TempoEvent[] = [];
  let currentBeats = 4;
  let currentBeatType = 4;
  let currentBpm = bpmByMeasure.get(0) ?? 120;
  const defaultBpm = currentBpm;
  tempoEvents.push({ timeSec: 0, bpm: defaultBpm });

  let cursorSec = 0;
  const measureBpmList: number[] = [];

  for (let mIdx = 0; mIdx < maxMeasureCount; mIdx++) {
    const ts = timeSigByMeasure.get(mIdx);
    if (ts) {
      currentBeats = ts.beats;
      currentBeatType = ts.beatType;
    }
    const newBpm = bpmByMeasure.get(mIdx);
    if (newBpm !== undefined && newBpm !== currentBpm) {
      currentBpm = newBpm;
      if (mIdx > 0) {
        tempoEvents.push({ timeSec: cursorSec, bpm: currentBpm });
      }
    }
    measureBpmList.push(currentBpm);
    const measureQuarters = currentBeats * (4 / currentBeatType);
    const durSec = measureQuarters * (60 / currentBpm);
    measures.push({
      number: mIdx + 1,
      startTimeSec: cursorSec,
      endTimeSec: cursorSec + durSec,
      beats: currentBeats,
      beatType: currentBeatType,
    });
    cursorSec += durSec;
  }

  // Pass 2: Extract notes, ties, dynamics, tuplets, and pedal spans per staff
  const rawNotes: NoteEvent[] = [];
  const pedalIntervals: Array<{ startSec: number; endSec: number }> = [];
  let noteCounter = 0;

  activeStaves.forEach((staffEl, staffOrderIdx) => {
    const staffId = staffEl.getAttribute('id') ?? String(staffOrderIdx + 1);
    const partMeta = staffPartIndex.get(staffId);

    // Determine initial hand for this staff
    let defaultStaffHand: Hand = 'right';
    if (partMeta && partMeta.stavesInPart >= 2) {
      defaultStaffHand = partMeta.staffIdxInPart === 0 ? 'right' : 'left';
    } else if (activeStaves.length >= 2) {
      defaultStaffHand = staffOrderIdx === 0 ? 'right' : 'left';
    }

    let currentClefHand: Hand | null = null;
    let currentVelocity = 0.76;
    let activePedalStart: number | null = null;

    // Active tied notes waiting to be extended: midi -> NoteEvent
    const openTies = new Map<number, NoteEvent>();

    const mEls = Array.from(staffEl.children).filter((c) => c.tagName === 'Measure');
    mEls.forEach((mEl, mIdx) => {
      const measure = measures[mIdx];
      if (!measure) return;
      const bpm = measureBpmList[mIdx] ?? defaultBpm;
      const secPerQuarter = 60 / bpm;
      const measureQuarters = measure.beats * (4 / measure.beatType);

      //MuseScore 3/4 stores <voice> blocks inside <Measure>; MuseScore 2 sometimes puts elements directly in <Measure>
      const voiceEls = Array.from(mEl.children).filter((c) => c.tagName === 'voice');
      const containers = voiceEls.length > 0 ? voiceEls : [mEl];

      containers.forEach((voiceEl, voiceIdx) => {
        let voiceQuartersOffset = 0;
        const tupletRatios = new Map<string, number>();
        let activeTupletRatio = 1;

        for (let i = 0; i < voiceEl.children.length; i++) {
          const el = voiceEl.children[i];
          const tag = el.tagName;

          if (tag === 'Clef') {
            const clefType = (
              directChildText(el, 'concertClefType') ||
              directChildText(el, 'transposingClefType')
            ).toUpperCase();
            if (clefType.startsWith('F')) currentClefHand = 'left';
            else if (clefType.startsWith('G')) currentClefHand = 'right';
          } else if (tag === 'Dynamic') {
            const velRaw = Number.parseFloat(directChildText(el, 'velocity'));
            const sub = directChildText(el, 'subtype').toLowerCase();
            if (Number.isFinite(velRaw) && velRaw > 0) {
              currentVelocity = Math.max(0.15, Math.min(1, velRaw / 127));
            } else if (DYNAMIC_VELOCITIES[sub] !== undefined) {
              currentVelocity = DYNAMIC_VELOCITIES[sub];
            }
          } else if (tag === 'Tuplet') {
            const normal = Number.parseFloat(directChildText(el, 'normalNotes') || '2');
            const actual = Number.parseFloat(directChildText(el, 'actualNotes') || '3');
            if (normal > 0 && actual > 0) {
              const ratio = normal / actual;
              const id = el.getAttribute('id') ?? 'default';
              tupletRatios.set(id, ratio);
              activeTupletRatio = ratio;
            }
          } else if (tag === 'endTuplet') {
            activeTupletRatio = 1;
          } else if (tag === 'Spanner') {
            const sType = el.getAttribute('type') ?? '';
            if (sType === 'Pedal') {
              const tSec = measure.startTimeSec + voiceQuartersOffset * secPerQuarter;
              if (directChild(el, 'prev')) {
                if (activePedalStart !== null && tSec > activePedalStart) {
                  pedalIntervals.push({ startSec: activePedalStart, endSec: tSec });
                }
                activePedalStart = null;
              }
              if (directChild(el, 'next')) {
                activePedalStart = tSec;
              }
            }
          } else if (tag === 'location') {
            const frac = directChildText(el, 'fractions');
            const deltaQ = frac ? parseFractionToQuarters(frac) : null;
            if (deltaQ !== null) {
              voiceQuartersOffset = Math.max(0, voiceQuartersOffset + deltaQ);
            }
          } else if (tag === 'Rest') {
            const q = computeElementQuarters(el, measureQuarters, activeTupletRatio);
            voiceQuartersOffset += q;
          } else if (tag === 'Chord') {
            const isGrace =
              el.getElementsByTagName('grace16').length > 0 ||
              el.getElementsByTagName('grace8').length > 0 ||
              el.getElementsByTagName('acciaccatura').length > 0 ||
              el.getElementsByTagName('appoggiatura').length > 0;

            const q = isGrace
              ? 0
              : computeElementQuarters(el, measureQuarters, activeTupletRatio);
            const startSec = measure.startTimeSec + voiceQuartersOffset * secPerQuarter;
            const durSec = Math.max(0.05, (isGrace ? 0.12 : q) * secPerQuarter);

            const noteEls = Array.from(el.children).filter((c) => c.tagName === 'Note');
            for (const noteEl of noteEls) {
              const pitchVal = Number.parseInt(directChildText(noteEl, 'pitch'), 10);
              if (!Number.isFinite(pitchVal)) continue;
              const midi = clampMidi(pitchVal);

              // Check tie spanners inside <Note>
              let hasTiePrev = false;
              let hasTieNext = false;
              const spanners = Array.from(noteEl.children).filter((c) => c.tagName === 'Spanner');
              for (const sp of spanners) {
                if (sp.getAttribute('type') === 'Tie') {
                  if (directChild(sp, 'prev')) hasTiePrev = true;
                  if (directChild(sp, 'next')) hasTieNext = true;
                }
              }
              if (noteEl.getElementsByTagName('Tie').length > 0) {
                hasTieNext = true;
              }

              if (hasTiePrev && openTies.has(midi)) {
                const prevNote = openTies.get(midi)!;
                prevNote.durationSec += durSec;
                if (!hasTieNext) {
                  openTies.delete(midi);
                }
                continue;
              }

              const hand: Hand =
                activeStaves.length >= 2
                  ? defaultStaffHand
                  : currentClefHand ?? (voiceIdx > 0 ? 'left' : midi < 60 ? 'left' : 'right');

              const ev: NoteEvent = {
                id: `n-${++noteCounter}`,
                midi,
                startTimeSec: startSec,
                durationSec: durSec,
                velocity: currentVelocity,
                hand,
                measureNumber: measure.number,
              };
              rawNotes.push(ev);

              if (hasTieNext) {
                openTies.set(midi, ev);
              }
            }

            voiceQuartersOffset += q;
          }
        }
      });
    });
  });

  if (rawNotes.length === 0) {
    throw new Error('File MuseScore không chứa nốt nhạc nào để luyện tập.');
  }

  // Apply sustain pedal extensions if present
  if (pedalIntervals.length > 0) {
    for (const n of rawNotes) {
      const noteEnd = n.startTimeSec + n.durationSec;
      for (const ped of pedalIntervals) {
        if (n.startTimeSec >= ped.startSec - 0.02 && n.startTimeSec < ped.endSec) {
          if (ped.endSec > noteEnd) {
            n.sustainSec = Math.min(n.durationSec + 6, ped.endSec - n.startTimeSec);
          }
          break;
        }
      }
    }
  }

  normalizeHandSeparation(rawNotes);
  const notes = rawNotes;
  notes.sort((a, b) => a.startTimeSec - b.startTimeSec || a.midi - b.midi);

  let minMidi = 108;
  let maxMidi = 21;
  let maxEndSec = cursorSec;
  for (const n of notes) {
    if (n.midi < minMidi) minMidi = n.midi;
    if (n.midi > maxMidi) maxMidi = n.midi;
    const end = n.startTimeSec + n.durationSec;
    if (end > maxEndSec) maxEndSec = end;
  }

  return {
    id: generateId('mscz'),
    title,
    composer,
    sourceFormat,
    createdAt: Date.now(),
    defaultBpm,
    durationSec: Math.max(1, maxEndSec),
    tempoEvents,
    measures,
    notes,
    minMidi,
    maxMidi,
  };
}

/**
 * Unpacks a compressed MuseScore `.mscz` archive (ZIP containing `.mscx`) and parses it.
 */
export async function parseMsczBuffer(
  buffer: ArrayBuffer,
  fallbackTitle: string,
): Promise<Song> {
  const zip = await JSZip.loadAsync(buffer);
  let mscxPath = '';

  // Check META-INF/container.xml first if present
  const containerFile = zip.file('META-INF/container.xml');
  if (containerFile) {
    const containerXml = await containerFile.async('string');
    const match = containerXml.match(/full-path="([^"]+\.mscx)"/i);
    if (match?.[1] && zip.file(match[1])) {
      mscxPath = match[1];
    }
  }

  if (!mscxPath) {
    const found = Object.keys(zip.files).find(
      (k) => !zip.files[k].dir && k.toLowerCase().endsWith('.mscx'),
    );
    if (found) mscxPath = found;
  }

  if (!mscxPath) {
    throw new Error('Invalid .mscz archive: không tìm thấy tệp .mscx bên trong.');
  }

  const xmlText = await zip.file(mscxPath)!.async('string');
  return parseMscx(xmlText, fallbackTitle, 'mscz');
}
