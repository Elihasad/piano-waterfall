import React, { useEffect, useRef, useState } from 'react';
import type { PlaybackClock } from '../audio/playbackClock';
import { computeSongFingerings } from '../core/fingering';
import { clampMidi } from '../core/noteNames';
import { resolveEffectiveHand } from '../core/parsers/handSeparation';
import { resolveNoteBarColor } from '../core/pitchColors';
import type {
  DetectedKey,
  HandControlState,
  HandSplitMode,
  NoteColorMode,
  Song,
} from '../core/types';

interface GrandStaffStripProps {
  song: Song;
  clock?: PlaybackClock;
  currentTimeSec?: number;
  transpose: number;
  hands: HandControlState;
  handSplitMode: HandSplitMode;
  noteColorMode: NoteColorMode;
  leftHandColor: string;
  rightHandColor: string;
  waitingMidis: number[];
  detectedKey?: DetectedKey;
  showFingerings?: boolean;
  darkTheme?: boolean;
  onSeek?: (timeSec: number) => void;
}

const SHARP_STEPS: ReadonlyArray<{ step: number; acc: string }> = [
  { step: 0, acc: '' },
  { step: 0, acc: '#' },
  { step: 1, acc: '' },
  { step: 1, acc: '#' },
  { step: 2, acc: '' },
  { step: 3, acc: '' },
  { step: 3, acc: '#' },
  { step: 4, acc: '' },
  { step: 4, acc: '#' },
  { step: 5, acc: '' },
  { step: 5, acc: '#' },
  { step: 6, acc: '' },
];

const FLAT_STEPS: ReadonlyArray<{ step: number; acc: string }> = [
  { step: 0, acc: '' },
  { step: 1, acc: 'b' },
  { step: 1, acc: '' },
  { step: 2, acc: 'b' },
  { step: 2, acc: '' },
  { step: 3, acc: '' },
  { step: 4, acc: 'b' },
  { step: 4, acc: '' },
  { step: 5, acc: 'b' },
  { step: 5, acc: '' },
  { step: 6, acc: 'b' },
  { step: 6, acc: '' },
];

function prefersFlats(key?: DetectedKey): boolean {
  if (!key) return false;
  if (key.mode === 'major') {
    return [5, 10, 3, 8, 1, 6].includes(key.tonicPc);
  }
  return [2, 7, 0, 5, 10, 3].includes(key.tonicPc);
}

function midiToStaffDiatonic(midi: number, useFlats: boolean): { diatonic: number; acc: string } {
  const pc = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  const info = useFlats ? FLAT_STEPS[pc] : SHARP_STEPS[pc];
  return {
    diatonic: octave * 7 + info.step,
    acc: info.acc,
  };
}

/**
 * Binary search for the first note whose `startTimeSec` could overlap `windowStartSec`
 * (looks back up to 10s for sustained whole/tied notes).
 */
function findFirstCandidateNoteIndex(notes: Song['notes'], windowStartSec: number): number {
  const searchTime = windowStartSec - 10;
  let lo = 0;
  let hi = notes.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (notes[mid].startTimeSec < searchTime) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

/**
 * MuseScore-inspired Continuous Horizontal View:
 * Silky 60-120fps scrolling Treble + Bass Grand Staff driven directly by `PlaybackClock`
 * inside a dedicated `requestAnimationFrame` loop (zero 100ms React state stutter!).
 */
export const GrandStaffStrip: React.FC<GrandStaffStripProps> = ({
  song,
  clock,
  currentTimeSec = 0,
  transpose,
  hands,
  handSplitMode,
  noteColorMode,
  leftHandColor,
  rightHandColor,
  waitingMidis,
  detectedKey,
  showFingerings = true,
  darkTheme = true,
  onSeek,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragRef = useRef<{ active: boolean; startX: number; startTime: number }>({
    active: false,
    startX: 0,
    startTime: 0,
  });
  const [size, setSize] = useState({ width: 800, height: 112 });

  const latestPropsRef = useRef({
    song,
    clock,
    currentTimeSec,
    transpose,
    hands,
    handSplitMode,
    noteColorMode,
    leftHandColor,
    rightHandColor,
    waitingMidis,
    detectedKey,
    showFingerings,
    darkTheme,
    size,
  });
  latestPropsRef.current = {
    song,
    clock,
    currentTimeSec,
    transpose,
    hands,
    handSplitMode,
    noteColorMode,
    leftHandColor,
    rightHandColor,
    waitingMidis,
    detectedKey,
    showFingerings,
    darkTheme,
    size,
  };

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setSize({ width: Math.floor(rect.width), height: Math.floor(rect.height) });
      }
    };
    update();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(update);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);

  useEffect(() => {
    let rafId = 0;

    const renderFrame = () => {
      const p = latestPropsRef.current;
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      if (canvas && ctx) {
        const dpr = Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 2);
        const w = p.size.width;
        const h = p.size.height;
        const targetW = Math.floor(w * dpr);
        const targetH = Math.floor(h * dpr);
        if (canvas.width !== targetW || canvas.height !== targetH) {
          canvas.width = targetW;
          canvas.height = targetH;
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        const visual = p.clock ? p.clock.getVisualState() : null;
        const nowSec = visual ? visual.currentTimeSec : p.currentTimeSec;
        const activeTranspose = visual ? visual.transpose : p.transpose;
        const activeHands = visual ? visual.hands : p.hands;
        const waitingSet: ReadonlySet<number> = visual
          ? visual.waitingMidis
          : new Set(p.waitingMidis);

        const bg = p.darkTheme ? '#151722' : '#fbf9f4';
        const staffLineColor = p.darkTheme ? 'rgba(203, 213, 225, 0.28)' : 'rgba(30, 41, 59, 0.34)';
        const barLineColor = p.darkTheme ? 'rgba(148, 163, 184, 0.36)' : 'rgba(30, 41, 59, 0.28)';
        const inkColor = p.darkTheme ? '#e2e8f0' : '#1e293b';
        const mutedInk = p.darkTheme ? '#94a3b8' : '#64748b';

        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, w, h);

        // Staff vertical metrics (compact on phone/tablet heights < 96px)
        const compact = h < 96;
        const lineGap = h < 82 ? 5.0 : compact ? 5.6 : 6.8;
        const halfStep = lineGap / 2;
        const yTrebleTop = h < 82 ? 10 : compact ? 12 : 16;
        const yTrebleBottom = yTrebleTop + lineGap * 4; // E4 (diatonic 30)
        const yBassTop = yTrebleBottom + (h < 82 ? 12 : compact ? 14 : 19); // A3 (diatonic 26)
        const yBassBottom = yBassTop + lineGap * 4; // G2 (diatonic 18)

        const gutterW = 94;
        const playheadX = 122;
        const pxPerSec = 132;
        const pastWindowSec = (playheadX - gutterW) / pxPerSec + 0.35;
        const futureWindowSec = Math.max(2, (w - playheadX) / pxPerSec + 0.35);

        // Draw 5 treble lines & 5 bass lines across scrollable area
        ctx.strokeStyle = staffLineColor;
        ctx.lineWidth = 1;
        for (let i = 0; i < 5; i++) {
          const yt = yTrebleTop + i * lineGap;
          const yb = yBassTop + i * lineGap;
          ctx.beginPath();
          ctx.moveTo(gutterW - 4, yt);
          ctx.lineTo(w, yt);
          ctx.moveTo(gutterW - 4, yb);
          ctx.lineTo(w, yb);
          ctx.stroke();
        }

        // Draw Measure barlines & measure numbers
        ctx.font = '600 10px system-ui, -apple-system, sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'bottom';
        for (const m of p.song.measures) {
          const dt = m.startTimeSec - nowSec;
          if (dt < -pastWindowSec) continue;
          if (dt > futureWindowSec) break;
          const x = playheadX + dt * pxPerSec;
          if (x < gutterW - 4 || x > w) continue;
          ctx.strokeStyle = barLineColor;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(x, yTrebleTop);
          ctx.lineTo(x, yBassBottom);
          ctx.stroke();

          ctx.fillStyle = mutedInk;
          ctx.fillText(String(m.number), x + 3, yTrebleTop - 2);
        }

        // Draw scrolling notes (O(log N + visible) binary search for locked 60-120fps)
        const useFlats = prefersFlats(p.detectedKey);
        const fingerMap = p.showFingerings
          ? computeSongFingerings(p.song, p.handSplitMode, activeTranspose)
          : null;
        const secPerQuarter = 60 / Math.max(30, p.song.defaultBpm);
        const minVisibleSec = nowSec - pastWindowSec;
        const maxVisibleSec = nowSec + futureWindowSec;
        const startIdx = findFirstCandidateNoteIndex(p.song.notes, minVisibleSec);

        for (let idx = startIdx; idx < p.song.notes.length; idx++) {
          const note = p.song.notes[idx];
          if (note.startTimeSec > maxVisibleSec) break;
          const noteEnd = note.startTimeSec + note.durationSec;
          if (noteEnd < minVisibleSec) continue;

          const effectiveHand = resolveEffectiveHand(note, p.handSplitMode);
          const visible = effectiveHand === 'left' ? activeHands.left.visual : activeHands.right.visual;
          if (!visible) continue;

          const pitchedMidi = clampMidi(note.midi + activeTranspose);
          const x = playheadX + (note.startTimeSec - nowSec) * pxPerSec;
          const durW = Math.max(6, note.durationSec * pxPerSec);
          if (x + durW < gutterW - 6 || x > w + 12) continue;

          const { diatonic, acc } = midiToStaffDiatonic(pitchedMidi, useFlats);
          const isRight = effectiveHand === 'right';
          const y = isRight
            ? yTrebleBottom - (diatonic - 30) * halfStep
            : yBassTop - (diatonic - 26) * halfStep;

          const isHit = note.startTimeSec <= nowSec && noteEnd > nowSec;
          const isWaiting =
            waitingSet.has(pitchedMidi) && Math.abs(note.startTimeSec - nowSec) < 0.08;
          const handOrPitchColor = resolveNoteBarColor(
            pitchedMidi,
            effectiveHand,
            p.noteColorMode,
            p.leftHandColor,
            p.rightHandColor,
          );
          const headColor = isWaiting
            ? '#f59e0b'
            : isHit
              ? handOrPitchColor
              : p.noteColorMode === 'pitch'
                ? handOrPitchColor
                : inkColor;

          // Subtle sustain duration tail behind notehead
          ctx.fillStyle = isWaiting
            ? 'rgba(251, 191, 36, 0.28)'
            : isHit
              ? `${handOrPitchColor}44`
              : p.darkTheme
                ? `${handOrPitchColor}24`
                : `${handOrPitchColor}28`;
          ctx.fillRect(x, y - 2.2, Math.max(4, durW - 2), 4.4);

          // Ledger lines
          ctx.strokeStyle = staffLineColor;
          ctx.lineWidth = 1.1;
          if (isRight) {
            if (diatonic <= 28) {
              for (let d = 28; d >= diatonic; d -= 2) {
                const ly = yTrebleBottom - (d - 30) * halfStep;
                ctx.beginPath();
                ctx.moveTo(x - 7, ly);
                ctx.lineTo(x + 7, ly);
                ctx.stroke();
              }
            } else if (diatonic >= 40) {
              for (let d = 40; d <= diatonic; d += 2) {
                const ly = yTrebleBottom - (d - 30) * halfStep;
                ctx.beginPath();
                ctx.moveTo(x - 7, ly);
                ctx.lineTo(x + 7, ly);
                ctx.stroke();
              }
            }
          } else {
            if (diatonic >= 28) {
              for (let d = 28; d <= diatonic; d += 2) {
                const ly = yBassTop - (d - 26) * halfStep;
                ctx.beginPath();
                ctx.moveTo(x - 7, ly);
                ctx.lineTo(x + 7, ly);
                ctx.stroke();
              }
            } else if (diatonic <= 16) {
              for (let d = 16; d >= diatonic; d -= 2) {
                const ly = yBassTop - (d - 26) * halfStep;
                ctx.beginPath();
                ctx.moveTo(x - 7, ly);
                ctx.lineTo(x + 7, ly);
                ctx.stroke();
              }
            }
          }

          // Notehead (hollow for half/whole >= 1.85 quarters, solid oval otherwise)
          const quarters = note.durationSec / secPerQuarter;
          const isHollow = quarters >= 1.85;
          ctx.beginPath();
          ctx.ellipse(x, y, 4.4, 3.1, -0.32, 0, Math.PI * 2);
          if (isHollow) {
            ctx.fillStyle = bg;
            ctx.fill();
            ctx.lineWidth = 1.7;
            ctx.strokeStyle = headColor;
            ctx.stroke();
          } else {
            ctx.fillStyle = headColor;
            ctx.fill();
          }

          // Stem (for notes shorter than whole note < 3.6 quarters)
          if (quarters < 3.6) {
            const middleDiatonic = isRight ? 34 : 22; // B4 on treble, D3 on bass
            const stemUp = diatonic < middleDiatonic;
            const stemX = stemUp ? x + 3.9 : x - 3.9;
            const stemLen = compact ? 16 : 18.5;
            ctx.strokeStyle = headColor;
            ctx.lineWidth = 1.25;
            ctx.beginPath();
            ctx.moveTo(stemX, y);
            ctx.lineTo(stemX, stemUp ? y - stemLen : y + stemLen);
            ctx.stroke();
          }

          // Accidental (# / b)
          if (acc) {
            ctx.fillStyle = headColor;
            ctx.font = '700 10px system-ui, -apple-system, sans-serif';
            ctx.textAlign = 'right';
            ctx.textBaseline = 'middle';
            ctx.fillText(acc === '#' ? '♯' : '♭', x - 6, y);
          }

          // Classical Sheet Music Finger Engraving (1-5 above treble, below bass)
          if (fingerMap) {
            const fNum = fingerMap.get(note.id);
            if (fNum !== undefined) {
              ctx.fillStyle = isWaiting
                ? '#f59e0b'
                : isHit
                  ? handOrPitchColor
                  : p.darkTheme
                    ? '#cbd5e1'
                    : '#475569';
              ctx.font = `700 ${compact ? 8.5 : 9.5}px Georgia, "Times New Roman", serif`;
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              const fy = isRight
                ? Math.max(6, Math.min(yTrebleTop - 5, y - 9))
                : Math.min(h - 6, Math.max(yBassBottom + 6, y + 10));
              ctx.fillText(String(fNum), x, fy);
            }
          }
        }

        // Playhead cursor line with subtle halo
        ctx.fillStyle = p.darkTheme ? 'rgba(99, 102, 241, 0.14)' : 'rgba(79, 70, 229, 0.10)';
        ctx.fillRect(playheadX - 4, yTrebleTop - 6, 8, yBassBottom - yTrebleTop + 12);
        ctx.strokeStyle = '#6366f1';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(playheadX, yTrebleTop - 6);
        ctx.lineTo(playheadX, yBassBottom + 6);
        ctx.stroke();

        // Left Fixed Clef & Time/Key Signature Gutter + silky fade edge
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, gutterW - 4, h);
        const fadeGrad = ctx.createLinearGradient(gutterW - 4, 0, gutterW + 14, 0);
        fadeGrad.addColorStop(0, bg);
        fadeGrad.addColorStop(1, p.darkTheme ? 'rgba(21, 23, 34, 0)' : 'rgba(251, 249, 244, 0)');
        ctx.fillStyle = fadeGrad;
        ctx.fillRect(gutterW - 4, 0, 18, h);

        ctx.strokeStyle = barLineColor;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(14, yTrebleTop);
        ctx.lineTo(14, yBassBottom);
        ctx.stroke();

        // Staff lines inside gutter
        ctx.strokeStyle = staffLineColor;
        ctx.lineWidth = 1;
        for (let i = 0; i < 5; i++) {
          const yt = yTrebleTop + i * lineGap;
          const yb = yBassTop + i * lineGap;
          ctx.beginPath();
          ctx.moveTo(14, yt);
          ctx.lineTo(gutterW - 4, yt);
          ctx.moveTo(14, yb);
          ctx.lineTo(gutterW - 4, yb);
          ctx.stroke();
        }

        // Clef symbols
        ctx.fillStyle = inkColor;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.font = `${compact ? 24 : 27}px Georgia, "Times New Roman", serif`;
        ctx.fillText('𝄞', 18, (yTrebleTop + yTrebleBottom) / 2 + 1);
        ctx.font = `${compact ? 20 : 23}px Georgia, "Times New Roman", serif`;
        ctx.fillText('𝄢', 19, (yBassTop + yBassBottom) / 2 - 1);

        // Time signature stacked digits
        const beats = p.song.measures[0]?.beats || 4;
        const beatType = p.song.measures[0]?.beatType || 4;
        ctx.font = `800 ${compact ? 11 : 12}px Georgia, serif`;
        ctx.textAlign = 'center';
        ctx.fillText(String(beats), 54, yTrebleTop + lineGap);
        ctx.fillText(String(beatType), 54, yTrebleTop + lineGap * 3);
        ctx.fillText(String(beats), 54, yBassTop + lineGap);
        ctx.fillText(String(beatType), 54, yBassTop + lineGap * 3);

        // Key badge
        if (p.detectedKey?.label) {
          ctx.font = '700 9px system-ui, -apple-system, sans-serif';
          ctx.fillStyle = '#6366f1';
          ctx.textAlign = 'left';
          ctx.fillText(
            p.detectedKey.label.replace(' Major', '').replace(' Minor', 'm'),
            66,
            (yTrebleBottom + yBassTop) / 2,
          );
        }

        // Bottom separator border
        ctx.fillStyle = p.darkTheme ? '#242736' : '#e2ddd2';
        ctx.fillRect(0, h - 1, w, 1);
      }

      rafId = requestAnimationFrame(renderFrame);
    };

    rafId = requestAnimationFrame(renderFrame);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!onSeek) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const nowSec = clock ? clock.getSnapshot().currentTimeSec : currentTimeSec;
    dragRef.current = { active: true, startX: e.clientX, startTime: nowSec };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragRef.current.active || !onSeek) return;
    const dx = e.clientX - dragRef.current.startX;
    const nextSec = Math.max(0, Math.min(song.durationSec, dragRef.current.startTime - dx / 132));
    onSeek(nextSec);
  };

  const handlePointerUp = () => {
    dragRef.current.active = false;
  };

  return (
    <div
      ref={containerRef}
      className="w-full h-[74px] sm:h-[86px] lg:h-[108px] shrink-0 select-none overflow-hidden cursor-ew-resize"
      title="Grand Staff Continuous View — drag horizontally to scrub"
    >
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        style={{ width: `${size.width}px`, height: `${size.height}px`, touchAction: 'none' }}
        className="block"
      />
    </div>
  );
};
