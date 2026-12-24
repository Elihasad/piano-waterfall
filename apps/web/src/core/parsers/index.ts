import type { Song } from '../types';
import { parseMusicXml, parseMxlBuffer } from './musicXmlParser';
import { parseMidiBuffer } from './midiParser';
import { parseMscx, parseMsczBuffer } from './msczParser';
import { parseAbcNotation } from './abcParser';

export {
  parseMusicXml,
  parseMxlBuffer,
  parseMidiBuffer,
  parseMscx,
  parseMsczBuffer,
  parseAbcNotation,
};

export async function parseSongFile(file: File): Promise<Song> {
  const name = file.name || 'Untitled';
  const lower = name.toLowerCase();

  if (lower.endsWith('.mscz')) {
    const buffer = await file.arrayBuffer();
    return parseMsczBuffer(buffer, name);
  }
  if (lower.endsWith('.mscx')) {
    const text = await file.text();
    return parseMscx(text, name, 'mscz');
  }
  if (lower.endsWith('.xml') || lower.endsWith('.musicxml')) {
    const text = await file.text();
    return parseMusicXml(text, name, 'musicxml');
  }
  if (lower.endsWith('.mxl')) {
    const buffer = await file.arrayBuffer();
    return parseMxlBuffer(buffer, name);
  }
  if (lower.endsWith('.mid') || lower.endsWith('.midi')) {
    const buffer = await file.arrayBuffer();
    return parseMidiBuffer(buffer, name);
  }
  if (lower.endsWith('.abc')) {
    const text = await file.text();
    return parseAbcNotation(text, name.replace(/\.abc$/i, ''));
  }

  throw new Error(
    `Không hỗ trợ định dạng file "${name}". Vui lòng chọn .mscz, .mscx, .musicxml, .xml, .mxl, .mid, .abc hoặc .pdf.`,
  );
}
