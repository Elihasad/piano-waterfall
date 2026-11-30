import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  detectStavesWithWasm,
  extractNotesFromGrayscalePageWithWasm,
  initOmrWasmFromBytes,
} from '../parsers/omrWasmBridge';
import {
  detectStavesFromGrayscale,
  extractNotesFromGrayscalePage,
} from '../parsers/pdfOfflineOmr';

function buildSyntheticGrandStaffImage(width = 700, height = 400): Uint8Array {
  const gray = new Uint8Array(width * height).fill(255);
  // Treble staff lines at y = 60, 72, 84, 96, 108 (spacing = 12)
  for (let i = 0; i < 5; i++) {
    const y = 60 + i * 12;
    for (let x = 40; x < width - 40; x++) gray[y * width + x] = 35;
  }
  // Bass staff lines at y = 180, 192, 204, 216, 228 (spacing = 12)
  for (let i = 0; i < 5; i++) {
    const y = 180 + i * 12;
    for (let x = 40; x < width - 40; x++) gray[y * width + x] = 35;
  }

  const drawFilledNote = (cx: number, cy: number) => {
    for (let dy = -5; dy <= 5; dy++) {
      for (let dx = -7; dx <= 7; dx++) {
        if ((dx * dx) / 49 + (dy * dy) / 25 <= 1) {
          gray[(cy + dy) * width + (cx + dx)] = 15;
        }
      }
    }
  };

  // E4 (bottom treble line y=108), G4 (y=96), C5 (y=78), G2 (bottom bass line y=228)
  drawFilledNote(160, 108);
  drawFilledNote(260, 96);
  drawFilledNote(360, 78);
  drawFilledNote(160, 228);
  return gray;
}

describe('Rust/WASM OMR parity & acceleration', () => {
  it('matches TypeScript staff detection and notehead extraction with 100% MIDI parity', async () => {
    const wasmPath = path.resolve(__dirname, '../../../public/wasm/omr_wasm.wasm');
    expect(fs.existsSync(wasmPath)).toBe(true);

    const gray = buildSyntheticGrandStaffImage();

    // 1. Run pure TypeScript baseline BEFORE loading WASM
    const tsStaves = detectStavesFromGrayscale(gray, 700, 400);
    const tsPage = extractNotesFromGrayscalePage(gray, 700, 400, 1, 0, 100);

    // 2. Load compiled Rust/WASM module
    const loaded = await initOmrWasmFromBytes(fs.readFileSync(wasmPath));
    expect(loaded).toBe(true);

    // 3. Run Rust/WASM path and verify exact parity
    const wasmStaves = detectStavesWithWasm(gray, 700, 400);
    expect(wasmStaves).not.toBeNull();
    expect(wasmStaves).toEqual(tsStaves);

    const wasmPage = extractNotesFromGrayscalePageWithWasm(gray, 700, 400, 1, 0, 100);
    expect(wasmPage).not.toBeNull();
    expect(wasmPage!.notes.map((n) => ({ midi: n.midi, hand: n.hand }))).toEqual(
      tsPage.notes.map((n) => ({ midi: n.midi, hand: n.hand })),
    );
    expect(wasmPage!.measures).toHaveLength(tsPage.measures.length);
  });
});
