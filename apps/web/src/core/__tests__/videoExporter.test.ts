import { describe, expect, it } from 'vitest';
import {
  easeEmphasizedDecel,
  easeQuickLeave,
  getPresetSpec,
  pickSupportedVideoMimeType,
  sanitizeVideoFilename,
  VIDEO_EXPORT_PRESETS,
} from '../videoExporter';

describe('Piano Video Studio Exporter', () => {
  it('provides 16:9 HD, 16:9 Full HD, and 9:16 Vertical Shorts 60fps presets', () => {
    expect(VIDEO_EXPORT_PRESETS.length).toBe(3);

    const hd = getPresetSpec('youtube-720p');
    expect(hd.width).toBe(1280);
    expect(hd.height).toBe(720);
    expect(hd.fps).toBe(60);

    const fhd = getPresetSpec('youtube-1080p');
    expect(fhd.width).toBe(1920);
    expect(fhd.height).toBe(1080);

    const shorts = getPresetSpec('shorts-9-16');
    expect(shorts.width).toBe(720);
    expect(shorts.height).toBe(1280);
    expect(shorts.height).toBeGreaterThan(shorts.width);
  });

  it('evaluates Motion-Kit easing curves monotonically within [0, 1]', () => {
    expect(easeEmphasizedDecel(0)).toBe(0);
    expect(easeEmphasizedDecel(1)).toBe(1);
    expect(easeEmphasizedDecel(0.5)).toBeGreaterThan(0.8); // fast decelerate arrival

    expect(easeQuickLeave(0)).toBe(0);
    expect(easeQuickLeave(1)).toBe(1);
    expect(easeQuickLeave(0.5)).toBeLessThan(0.2); // accelerating exit
  });

  it('sanitizes Vietnamese/Unicode song titles into safe video filenames and picks a valid MIME fallback', () => {
    expect(sanitizeVideoFilename('Nhật Ký Của Mẹ (Ballad)', 'mp4')).toBe('Nhat-Ky-Cua-Me-Ballad.mp4');
    expect(sanitizeVideoFilename('   !!!   ', 'webm')).toBe('piano-waterfall-performance.webm');

    const picked = pickSupportedVideoMimeType();
    expect(['mp4', 'webm']).toContain(picked.extension);
  });
});
