import { clampMidi } from '../core/noteNames';
import { resolveEffectiveHand } from '../core/parsers/handSeparation';
import type { Camera3DPreset, HandControlState, HandSplitMode, Song } from '../core/types';
import { planFingering } from './fingering';
import type { View } from './motion';
import type { Note, PlayedNote } from './score/types';

const planCache = new WeakMap<Song, Map<string, PlayedNote[]>>();

/**
 * Safely normalizes any stored Camera3DPreset (including legacy v1.3.41 keys)
 * to a valid OpenPiano `View`.
 */
export function normalizeOpenPianoView(preset?: string): View {
  switch (preset) {
    case 'auto':
    case 'treble':
    case 'bass':
    case 'touch':
    case 'level':
    case 'intimate':
    case 'pov':
      return preset;
    case 'angle':
      return 'treble';
    case 'keylevel':
      return 'touch';
    case 'overhead':
      return 'intimate';
    case 'firstperson':
      return 'pov';
    default:
      return 'auto';
  }
}

/**
 * Converts a Piano Waterfall `Song` into OpenPiano biomechanical `PlayedNote[]`
 * using OpenPiano's full two-hand dynamic-programming fingering planner (`planFingering`),
 * memoized per `(song, handSplitMode, transpose, visibleHands)`.
 */
export function buildOpenPianoPerformance(
  song: Song,
  handSplitMode: HandSplitMode,
  transpose: number,
  hands: HandControlState,
): PlayedNote[] {
  const cacheKey = `${handSplitMode}:${transpose}:${hands.left.visual ? 1 : 0}:${hands.right.visual ? 1 : 0}`;
  let byKey = planCache.get(song);
  if (!byKey) {
    byKey = new Map();
    planCache.set(song, byKey);
  }
  const cached = byKey.get(cacheKey);
  if (cached) return cached;

  const rawNotes: Note[] = [];
  let idCounter = 1;

  for (const n of song.notes) {
    const effectiveHand = resolveEffectiveHand(n, handSplitMode);
    if (effectiveHand === 'left' && !hands.left.visual) continue;
    if (effectiveHand === 'right' && !hands.right.visual) continue;

    const pitch = clampMidi(n.midi + transpose);
    if (pitch < 21 || pitch > 108) continue;

    rawNotes.push({
      id: idCounter++,
      pitch,
      time: Math.max(0, n.startTimeSec),
      duration: Math.max(0.05, n.durationSec),
      velocity: Math.max(0.1, Math.min(1, n.velocity)),
      track: effectiveHand === 'right' ? 0 : 1,
      channel: 0,
    });
  }

  rawNotes.sort((a, b) => a.time - b.time || a.pitch - b.pitch);
  const planned = rawNotes.length > 0 ? planFingering(rawNotes) : [];

  byKey.set(cacheKey, planned);
  return planned;
}

export const OPENPIANO_CAMERA_OPTIONS: ReadonlyArray<{
  id: Camera3DPreset;
  labelEn: string;
  labelVi: string;
}> = [
  { id: 'auto', labelEn: 'Auto Director', labelVi: 'Auto Đạo diễn' },
  { id: 'treble', labelEn: 'Treble', labelVi: 'Góc Đàn Phải' },
  { id: 'bass', labelEn: 'Bass', labelVi: 'Góc Đàn Trái' },
  { id: 'touch', labelEn: 'Key Level', labelVi: 'Ngang phím' },
  { id: 'level', labelEn: 'Action', labelVi: 'Cận máy búa' },
  { id: 'intimate', labelEn: 'Overhead', labelVi: 'Từ trên xuống' },
  { id: 'pov', labelEn: 'First Person', labelVi: 'Góc người chơi' },
];
