import type { DetectedStaff } from './pdfOfflineOmr';
import type { Hand, MeasureEvent, NoteEvent } from '../types';

interface OmrWasmExports {
  memory: WebAssembly.Memory;
  alloc_u8(len: number): number;
  dealloc_u8(ptr: number, len: number): void;
  result_ptr(): number;
  result_len(): number;
  detect_staves_wasm(grayPtr: number, width: number, height: number): number;
  extract_noteheads_wasm(grayPtr: number, width: number, height: number): number;
}

let cachedExports: OmrWasmExports | null = null;
let loadAttempted = false;
let loadPromise: Promise<OmrWasmExports | null> | null = null;

/**
 * Loads the zero-dependency Rust/WebAssembly OMR core (`./wasm/omr_wasm.wasm`).
 * Safe to call on Browser PWA, Capacitor Android WebView, and Node/Vitest —
 * returns `null` gracefully if WebAssembly or fetch is unavailable.
 */
export async function loadOmrWasm(): Promise<OmrWasmExports | null> {
  if (cachedExports) return cachedExports;
  if (loadAttempted && !loadPromise) return null;
  if (loadPromise) return loadPromise;

  loadAttempted = true;
  loadPromise = (async () => {
    try {
      if (typeof WebAssembly === 'undefined') return null;

      let bytes: ArrayBuffer | Uint8Array | null = null;
      if (typeof fetch === 'function' && typeof window !== 'undefined' && window.location?.protocol !== 'about:') {
        try {
          const res = await fetch('./wasm/omr_wasm.wasm');
          if (res.ok) {
            bytes = await res.arrayBuffer();
          }
        } catch {
          // Fall through to Node test loader if applicable
        }
      }

      if (!bytes) return null;
      const instantiated = await WebAssembly.instantiate(bytes, {});
      const instance =
        'instance' in instantiated
          ? (instantiated as unknown as WebAssembly.WebAssemblyInstantiatedSource).instance
          : (instantiated as unknown as WebAssembly.Instance);
      const exportsObj = instance.exports as unknown as OmrWasmExports;
      if (
        typeof exportsObj.alloc_u8 === 'function' &&
        typeof exportsObj.extract_noteheads_wasm === 'function'
      ) {
        cachedExports = exportsObj;
        return cachedExports;
      }
      return null;
    } catch {
      return null;
    } finally {
      loadPromise = null;
    }
  })();

  return loadPromise;
}

/**
 * Direct byte-buffer initializer (useful for Vitest / Node parity & speed benchmarks).
 */
export async function initOmrWasmFromBytes(bytes: ArrayBuffer | Uint8Array): Promise<boolean> {
  if (typeof WebAssembly === 'undefined') return false;
  const instantiated = await WebAssembly.instantiate(bytes, {});
  const instance =
    'instance' in instantiated
      ? (instantiated as unknown as WebAssembly.WebAssemblyInstantiatedSource).instance
      : (instantiated as unknown as WebAssembly.Instance);
  const exportsObj = instance.exports as unknown as OmrWasmExports;
  if (
    typeof exportsObj.alloc_u8 === 'function' &&
    typeof exportsObj.extract_noteheads_wasm === 'function'
  ) {
    cachedExports = exportsObj;
    loadAttempted = true;
    return true;
  }
  return false;
}

export function isOmrWasmReady(): boolean {
  return cachedExports !== null;
}

export function detectStavesWithWasm(
  gray: Uint8Array,
  width: number,
  height: number,
): DetectedStaff[] | null {
  const wasm = cachedExports;
  if (!wasm || width <= 0 || height <= 0 || gray.length < width * height) return null;

  const len = width * height;
  const ptr = wasm.alloc_u8(len);
  try {
    new Uint8Array(wasm.memory.buffer, ptr, len).set(gray.subarray(0, len));
    const count = wasm.detect_staves_wasm(ptr, width, height);
    if (count === 0) return [];
    const resPtr = wasm.result_ptr();
    const resLen = wasm.result_len();
    const floats = new Float32Array(wasm.memory.buffer, resPtr, resLen);
    const out: DetectedStaff[] = [];
    for (let i = 0; i < count; i++) {
      const off = i * 7;
      const y0 = Math.round(floats[off]);
      const y1 = Math.round(floats[off + 1]);
      const y2 = Math.round(floats[off + 2]);
      const y3 = Math.round(floats[off + 3]);
      const y4 = Math.round(floats[off + 4]);
      const spacing = floats[off + 5];
      const isBass = floats[off + 6] > 0.5;
      out.push({
        linesY: [y0, y1, y2, y3, y4],
        spacing,
        topY: y0,
        bottomY: y4,
        clef: isBass ? 'bass' : 'treble',
        hand: isBass ? 'left' : 'right',
      });
    }
    return out;
  } finally {
    wasm.dealloc_u8(ptr, len);
  }
}

export function extractNotesFromGrayscalePageWithWasm(
  gray: Uint8Array,
  width: number,
  height: number,
  startMeasureNumber: number,
  startTimeSec: number,
  bpm = 100,
): { notes: NoteEvent[]; measures: MeasureEvent[]; nextMeasureNumber: number; endTimeSec: number } | null {
  const wasm = cachedExports;
  if (!wasm || width <= 0 || height <= 0 || gray.length < width * height) return null;

  const len = width * height;
  const ptr = wasm.alloc_u8(len);
  let rawFloats: Float32Array;
  let count = 0;
  try {
    new Uint8Array(wasm.memory.buffer, ptr, len).set(gray.subarray(0, len));
    count = wasm.extract_noteheads_wasm(ptr, width, height);
    const resPtr = wasm.result_ptr();
    const resLen = wasm.result_len();
    rawFloats = new Float32Array(wasm.memory.buffer, resPtr, resLen).slice();
  } finally {
    wasm.dealloc_u8(ptr, len);
  }

  if (count === 0) {
    return {
      notes: [],
      measures: [],
      nextMeasureNumber: startMeasureNumber,
      endTimeSec: startTimeSec,
    };
  }

  // Group raw noteheads by system index
  const bySystem = new Map<
    number,
    { spacing: number; items: Array<{ x: number; midi: number; hand: Hand; durationBeats: number }> }
  >();
  for (let i = 0; i < count; i++) {
    const off = i * 6;
    const sysIdx = Math.round(rawFloats[off]);
    const x = rawFloats[off + 1];
    const midi = Math.round(rawFloats[off + 2]);
    const hand: Hand = rawFloats[off + 3] > 0.5 ? 'left' : 'right';
    const durationBeats = rawFloats[off + 4];
    const sysSpacing = rawFloats[off + 5];

    let bucket = bySystem.get(sysIdx);
    if (!bucket) {
      bucket = { spacing: sysSpacing, items: [] };
      bySystem.set(sysIdx, bucket);
    }
    bucket.items.push({ x, midi, hand, durationBeats });
  }

  const secPerBeat = 60 / bpm;
  const notes: NoteEvent[] = [];
  const measures: MeasureEvent[] = [];
  let curTime = startTimeSec;
  let curMeasure = startMeasureNumber;
  let idCounter = 0;

  const sortedSysIds = Array.from(bySystem.keys()).sort((a, b) => a - b);
  for (const sysId of sortedSysIds) {
    const bucket = bySystem.get(sysId)!;
    const systemNotes = bucket.items;
    if (systemNotes.length === 0) continue;

    systemNotes.sort((a, b) => a.x - b.x);
    const clusterTol = Math.max(8, bucket.spacing * 1.15);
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
