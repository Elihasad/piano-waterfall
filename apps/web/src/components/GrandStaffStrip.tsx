import React, { useEffect, useRef, useState } from 'react';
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
  currentTimeSec: number;
  transpose: number;
  hands: HandControlState;
  handSplitMode: HandSplitMode;
  noteColorMode: NoteColorMode;
  leftHandColor: string;
  rightHandColor: string;
  waitingMidis: number[];
  detectedKey?: DetectedKey;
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
 * MuseScore-inspired Continuous Horizontal View:
 * Live scrolling Treble + Bass Grand Staff synchronized to the waterfall playhead.
 */
export const GrandStaffStrip: React.FC<GrandStaffStripProps> = ({
  song,
  currentTimeSec,
  transpose,
  hands,
  handSplitMode,
  noteColorMode,
  leftHandColor,
  rightHandColor,
  waitingMidis,
  detectedKey,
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
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    const w = size.width;
    const h = size.height;
    if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const bg = darkTheme ? '#151722' : '#fbf9f4';
    const staffLineColor = darkTheme ? 'rgba(203, 213, 225, 0.28)' : 'rgba(30, 41, 59, 0.34)';
    const barLineColor = darkTheme ? 'rgba(148, 163, 184, 0.36)' : 'rgba(30, 41, 59, 0.28)';
    const inkColor = darkTheme ? '#e2e8f0' : '#1e293b';
    const mutedInk = darkTheme ? '#94a3b8' : '#64748b';

    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Staff vertical metrics
    const compact = h < 102;
    const lineGap = compact ? 6 : 6.8;
    const halfStep = lineGap / 2;
    const yTrebleTop = compact ? 13 : 16;
    const yTrebleBottom = yTrebleTop + lineGap * 4; // E4 (diatonic 30)
    const yBassTop = yTrebleBottom + (compact ? 16 : 19); // A3 (diatonic 26)
    const yBassBottom = yBassTop + lineGap * 4; // G2 (diatonic 18)

    const gutterW = 94;
    const playheadX = 118;
    const pxPerSec = 132;
    const pastWindowSec = (playheadX - gutterW) / pxPerSec + 0.2;
    const futureWindowSec = Math.max(2, (w - playheadX) / pxPerSec + 0.3);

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
    for (const m of song.measures) {
      const dt = m.startTimeSec - currentTimeSec;
      if (dt < -pastWindowSec || dt > futureWindowSec) continue;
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

    // Draw scrolling notes (Treble & Bass)
    const useFlats = prefersFlats(detectedKey);
    const waitingSet = new Set(waitingMidis);
    const secPerQuarter = 60 / Math.max(30, song.defaultBpm);

    for (const note of song.notes) {
      if (note.startTimeSec > currentTimeSec + futureWindowSec) break;
      const noteEnd = note.startTimeSec + note.durationSec;
      if (noteEnd < currentTimeSec - pastWindowSec) continue;

      const effectiveHand = resolveEffectiveHand(note, handSplitMode);
      const visible = effectiveHand === 'left' ? hands.left.visual : hands.right.visual;
      if (!visible) continue;

      const pitchedMidi = clampMidi(note.midi + transpose);
      const x = playheadX + (note.startTimeSec - currentTimeSec) * pxPerSec;
      const durW = Math.max(6, note.durationSec * pxPerSec);
      if (x + durW < gutterW - 6 || x > w + 12) continue;

      const { diatonic, acc } = midiToStaffDiatonic(pitchedMidi, useFlats);
      const isRight = effectiveHand === 'right';
      const y = isRight
        ? yTrebleBottom - (diatonic - 30) * halfStep
        : yBassTop - (diatonic - 26) * halfStep;

      const isHit = note.startTimeSec <= currentTimeSec && noteEnd > currentTimeSec;
      const isWaiting =
        waitingSet.has(pitchedMidi) && Math.abs(note.startTimeSec - currentTimeSec) < 0.08;
      const handOrPitchColor = resolveNoteBarColor(
        pitchedMidi,
        effectiveHand,
        noteColorMode,
        leftHandColor,
        rightHandColor,
      );
      const headColor = isWaiting
        ? '#f59e0b'
        : isHit
          ? handOrPitchColor
          : noteColorMode === 'pitch'
            ? handOrPitchColor
            : inkColor;

      // Subtle sustain duration tail behind notehead
      ctx.fillStyle = isWaiting
        ? 'rgba(251, 191, 36, 0.28)'
        : isHit
          ? `${handOrPitchColor}44`
          : darkTheme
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

      // Notehead (hollow for half/whole >= 1.8 quarters, solid oval otherwise)
      const quarters = note.durationSec / secPerQuarter;
      const isHollow = quarters >= 1.85;
      ctx.save();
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
      ctx.restore();
    }

    // Playhead cursor line
    ctx.strokeStyle = '#6366f1';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(playheadX, yTrebleTop - 6);
    ctx.lineTo(playheadX, yBassBottom + 6);
    ctx.stroke();

    // Left Fixed Clef & Time/Key Signature Gutter
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, gutterW - 4, h);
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
    const beats = song.measures[0]?.beats || 4;
    const beatType = song.measures[0]?.beatType || 4;
    ctx.font = `800 ${compact ? 11 : 12}px Georgia, serif`;
    ctx.textAlign = 'center';
    ctx.fillText(String(beats), 54, yTrebleTop + lineGap);
    ctx.fillText(String(beatType), 54, yTrebleTop + lineGap * 3);
    ctx.fillText(String(beats), 54, yBassTop + lineGap);
    ctx.fillText(String(beatType), 54, yBassTop + lineGap * 3);

    // Key badge
    if (detectedKey?.label) {
      ctx.font = '700 9px system-ui, -apple-system, sans-serif';
      ctx.fillStyle = '#6366f1';
      ctx.textAlign = 'left';
      ctx.fillText(detectedKey.label.replace(' Major', '').replace(' Minor', 'm'), 66, (yTrebleBottom + yBassTop) / 2);
    }

    // Bottom separator border
    ctx.fillStyle = darkTheme ? '#242736' : '#e2ddd2';
    ctx.fillRect(0, h - 1, w, 1);
  }, [
    song,
    size,
    currentTimeSec,
    transpose,
    hands,
    handSplitMode,
    noteColorMode,
    leftHandColor,
    rightHandColor,
    waitingMidis,
    detectedKey,
    darkTheme,
  ]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!onSeek) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    dragRef.current = { active: true, startX: e.clientX, startTime: currentTimeSec };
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
      className="w-full h-[96px] sm:h-[112px] shrink-0 select-none overflow-hidden cursor-ew-resize"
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
