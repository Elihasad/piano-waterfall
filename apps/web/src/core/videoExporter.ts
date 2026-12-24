/**
 * Client-Side Broadcast Piano Video Compositor & Exporter.
 * Implements pure-code video director & motion-designer principles from
 * `gpt-code-video-skills` + `video-motion-kit` (`trackIn` editorial typography,
 * emphasized deceleration entrances, 0.65x accelerating exits, beat-synced progress,
 * 16:9 YouTube & 9:16 TikTok/Shorts framing) with 100% offline Web Audio muxing.
 */

export type VideoAspectPreset = 'youtube-720p' | 'youtube-1080p' | 'shorts-9-16';

export interface VideoExportPresetSpec {
  id: VideoAspectPreset;
  labelEn: string;
  labelVi: string;
  width: number;
  height: number;
  fps: number;
  bitrateBps: number;
}

export const VIDEO_EXPORT_PRESETS: ReadonlyArray<VideoExportPresetSpec> = [
  {
    id: 'youtube-720p',
    labelEn: '16:9 YouTube HD (720p · 60fps)',
    labelVi: '16:9 YouTube HD (720p · 60fps)',
    width: 1280,
    height: 720,
    fps: 60,
    bitrateBps: 5_500_000,
  },
  {
    id: 'youtube-1080p',
    labelEn: '16:9 Full HD (1080p · 60fps)',
    labelVi: '16:9 Full HD (1080p · 60fps)',
    width: 1920,
    height: 1080,
    fps: 60,
    bitrateBps: 9_500_000,
  },
  {
    id: 'shorts-9-16',
    labelEn: '9:16 TikTok / Reels / Shorts',
    labelVi: '9:16 TikTok / Reels / Shorts',
    width: 720,
    height: 1280,
    fps: 60,
    bitrateBps: 5_500_000,
  },
];

export interface VideoExportOptions {
  preset: VideoAspectPreset;
  title: string;
  composer: string;
  keyLabel?: string;
  bpm: number;
  durationSec: number;
  showIntroTitle: boolean;
  showProgressBar: boolean;
  includeGrandStaff: boolean;
  getSourceCanvases: () => {
    stageCanvas: HTMLCanvasElement | null;
    staffCanvas?: HTMLCanvasElement | null;
  };
  getPlaybackState: () => {
    currentTimeSec: number;
    chordSymbol?: string;
  };
  audioStream?: MediaStream | null;
}

export interface RecordedVideoResult {
  blob: Blob;
  url: string;
  mimeType: string;
  extension: 'mp4' | 'webm';
  fileName: string;
  durationSec: number;
  width: number;
  height: number;
}

/** Emphasized Decelerate curve (Motion-Kit editorial entrance: fast arrival, crisp settle). */
export function easeEmphasizedDecel(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - x, 4.2);
}

/** Accelerating Exit curve (0.65x faster than entrance, crisp departure). */
export function easeQuickLeave(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x * x * x;
}

export function getPresetSpec(preset: VideoAspectPreset): VideoExportPresetSpec {
  return VIDEO_EXPORT_PRESETS.find((p) => p.id === preset) ?? VIDEO_EXPORT_PRESETS[0];
}

export function pickSupportedVideoMimeType(): { mimeType: string; extension: 'mp4' | 'webm' } {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return { mimeType: 'video/webm', extension: 'webm' };
  }
  const candidates: Array<{ mimeType: string; extension: 'mp4' | 'webm' }> = [
    { mimeType: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', extension: 'mp4' },
    { mimeType: 'video/mp4', extension: 'mp4' },
    { mimeType: 'video/webm;codecs=vp9,opus', extension: 'webm' },
    { mimeType: 'video/webm;codecs=vp8,opus', extension: 'webm' },
    { mimeType: 'video/webm', extension: 'webm' },
  ];
  for (const c of candidates) {
    if (MediaRecorder.isTypeSupported(c.mimeType)) {
      return c;
    }
  }
  return { mimeType: '', extension: 'webm' };
}

export function sanitizeVideoFilename(title: string, extension: 'mp4' | 'webm'): string {
  const slug = title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9\s-_]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .slice(0, 48);
  return `${slug || 'piano-waterfall-performance'}.${extension}`;
}

function drawCoverOrContain(
  ctx: CanvasRenderingContext2D,
  src: HTMLCanvasElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  mode: 'cover' | 'contain',
): void {
  const sw = src.width;
  const sh = src.height;
  if (sw <= 0 || sh <= 0 || dw <= 0 || dh <= 0) return;

  const srcRatio = sw / sh;
  const dstRatio = dw / dh;

  if (mode === 'contain') {
    let rw = dw;
    let rh = dh;
    if (srcRatio > dstRatio) {
      rh = dw / srcRatio;
    } else {
      rw = dh * srcRatio;
    }
    const ox = dx + (dw - rw) / 2;
    const oy = dy + (dh - rh) / 2;
    ctx.drawImage(src, 0, 0, sw, sh, ox, oy, rw, rh);
  } else {
    let sx = 0;
    let sy = 0;
    let cw = sw;
    let ch = sh;
    if (srcRatio > dstRatio) {
      cw = sh * dstRatio;
      sx = (sw - cw) / 2;
    } else {
      ch = sw / dstRatio;
      sy = (sh - ch) / 2;
    }
    ctx.drawImage(src, sx, sy, cw, ch, dx, dy, dw, dh);
  }
}

/**
 * Renders one composited broadcast frame (Stage + optional Grand Staff + Motion-Kit Editorial Title
 * + Beat-Synced Progress/Chord Overlay) onto an offscreen canvas.
 */
export function renderCompositeVideoFrame(
  ctx: CanvasRenderingContext2D,
  spec: VideoExportPresetSpec,
  options: VideoExportOptions,
  elapsedRecSec: number,
): void {
  const { width: w, height: h } = spec;
  const isVertical = h > w;

  // 1. Deep Obsidian Studio Backdrop
  ctx.fillStyle = '#0a090d';
  ctx.fillRect(0, 0, w, h);

  const { stageCanvas, staffCanvas } = options.getSourceCanvases();
  const { currentTimeSec, chordSymbol } = options.getPlaybackState();

  // 2. Layout Stage & Optional Live Grand Staff
  const hasStaff = Boolean(options.includeGrandStaff && staffCanvas && staffCanvas.width > 0);
  const topSafe = isVertical ? Math.round(h * 0.14) : 0;
  const bottomSafe = isVertical ? Math.round(h * 0.11) : options.showProgressBar ? 38 : 0;
  const staffH = hasStaff ? Math.round(isVertical ? h * 0.1 : h * 0.14) : 0;

  // Vertical Shorts Header (permanent subtle editorial branding above the piano)
  if (isVertical) {
    const headerGrad = ctx.createLinearGradient(0, 0, 0, topSafe);
    headerGrad.addColorStop(0, '#13111c');
    headerGrad.addColorStop(1, '#0a090d');
    ctx.fillStyle = headerGrad;
    ctx.fillRect(0, 0, w, topSafe);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#f5ecd9';
    ctx.font = `600 ${Math.round(w * 0.046)}px Georgia, "Times New Roman", serif`;
    ctx.fillText(options.title, w / 2, topSafe * 0.44, w - 56);

    ctx.fillStyle = '#c8b896';
    ctx.font = `600 ${Math.round(w * 0.022)}px system-ui, -apple-system, sans-serif`;
    const meta = [options.composer, options.keyLabel, `${Math.round(options.bpm)} BPM`]
      .filter(Boolean)
      .join('  ·  ');
    ctx.fillText(meta.toUpperCase(), w / 2, topSafe * 0.72, w - 64);

    // Warm golden hairline accent
    ctx.fillStyle = 'rgba(217, 178, 102, 0.45)';
    ctx.fillRect(w * 0.28, topSafe - 4, w * 0.44, 1.5);
  }

  if (hasStaff && staffCanvas) {
    drawCoverOrContain(ctx, staffCanvas, 0, topSafe, w, staffH, 'contain');
  }

  const stageY = topSafe + staffH;
  const stageH = Math.max(100, h - stageY - bottomSafe);
  if (stageCanvas && stageCanvas.width > 0 && stageCanvas.height > 0) {
    drawCoverOrContain(ctx, stageCanvas, 0, stageY, w, stageH, isVertical ? 'cover' : 'contain');
  }

  // 3. Subtle Studio Vignette
  const vig = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.34, w / 2, h / 2, Math.max(w, h) * 0.72);
  vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
  vig.addColorStop(1, 'rgba(6, 5, 10, 0.42)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, w, h);

  // 4. Motion-Kit Editorial Intro Title Card (0.0s .. 3.4s, landscape only since vertical has header)
  if (options.showIntroTitle && !isVertical && elapsedRecSec < 3.4) {
    const enterT = easeEmphasizedDecel(elapsedRecSec / 0.75);
    const exitT = elapsedRecSec > 2.65 ? easeQuickLeave((elapsedRecSec - 2.65) / 0.5) : 0;
    const alpha = Math.max(0, Math.min(1, enterT * (1 - exitT)));

    if (alpha > 0.01) {
      ctx.save();
      ctx.globalAlpha = alpha;

      const cardH = Math.round(h * 0.24);
      const cardY = Math.round(h * 0.1);
      const grad = ctx.createLinearGradient(0, cardY, 0, cardY + cardH);
      grad.addColorStop(0, 'rgba(10, 9, 14, 0.78)');
      grad.addColorStop(1, 'rgba(10, 9, 14, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, cardY, w, cardH);

      const padX = Math.round(w * 0.05);
      // Editorial Title with subtle slide-settle (no cheap blur!)
      const titleOffsetX = (1 - enterT) * 18 - exitT * 14;
      ctx.fillStyle = '#f8f2e4';
      ctx.font = `600 ${Math.round(h * 0.056)}px Georgia, "Times New Roman", serif`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(options.title, padX + titleOffsetX, cardY + 18, w - padX * 2);

      // Golden Hairline Rule Wipe
      const lineW = Math.round(w * 0.16 * enterT * (1 - exitT));
      ctx.fillStyle = '#d9b266';
      ctx.fillRect(padX, cardY + Math.round(h * 0.095), lineW, 2);

      // Supporting Metadata cuts on cleanly at uneven reaction offset (0.18s)
      if (elapsedRecSec >= 0.18) {
        const metaText = [options.composer, options.keyLabel, `${Math.round(options.bpm)} BPM`]
          .filter(Boolean)
          .join('  ·  ');
        ctx.fillStyle = '#d1c5ae';
        ctx.font = `600 ${Math.round(h * 0.022)}px system-ui, -apple-system, sans-serif`;
        ctx.fillText(metaText.toUpperCase(), padX, cardY + Math.round(h * 0.112), w - padX * 2);
      }
      ctx.restore();
    }
  }

  // 5. Live Beat-Synced Progress Bar + Active Chord Pill + Studio Watermark
  if (options.showProgressBar) {
    const barY = h - (isVertical ? Math.round(bottomSafe * 0.55) : 16);
    const padX = Math.round(w * 0.045);
    const barW = w - padX * 2;
    const progress =
      options.durationSec > 0 ? Math.max(0, Math.min(1, currentTimeSec / options.durationSec)) : 0;

    // Beat pulse (subtle rhythmic glow synced to BPM)
    const beatPhase = (currentTimeSec * (options.bpm / 60)) % 1;
    const beatGlow = Math.pow(1 - beatPhase, 3);

    // Track
    ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.fillRect(padX, barY, barW, 3);

    // Active Golden-Indigo Fill
    const fillGrad = ctx.createLinearGradient(padX, 0, padX + barW, 0);
    fillGrad.addColorStop(0, '#6366f1');
    fillGrad.addColorStop(1, '#e5c16c');
    ctx.fillStyle = fillGrad;
    ctx.fillRect(padX, barY, barW * progress, 3);

    // Glowing Playhead Dot
    ctx.beginPath();
    ctx.arc(padX + barW * progress, barY + 1.5, 4 + beatGlow * 2.2, 0, Math.PI * 2);
    ctx.fillStyle = '#fef08a';
    ctx.fill();

    // Active Chord Pill (left) + Subtle Brand Mark (right)
    const labelY = barY - 12;
    ctx.textBaseline = 'bottom';
    if (chordSymbol) {
      ctx.font = `700 ${Math.round(Math.max(13, h * 0.022))}px system-ui, -apple-system, sans-serif`;
      ctx.textAlign = 'left';
      ctx.fillStyle = '#f5ecd9';
      ctx.fillText(chordSymbol, padX, labelY);
    }

    ctx.font = `600 ${Math.round(Math.max(11, h * 0.017))}px system-ui, -apple-system, sans-serif`;
    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(226, 218, 200, 0.65)';
    ctx.fillText('Piano Waterfall Studio', w - padX, labelY);
  }
}

export class StudioVideoRecorder {
  private options: VideoExportOptions;
  private spec: VideoExportPresetSpec;
  private outCanvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private rafId = 0;
  private startPerfMs = 0;
  private running = false;
  private mimeInfo: { mimeType: string; extension: 'mp4' | 'webm' };

  constructor(options: VideoExportOptions) {
    this.options = options;
    this.spec = getPresetSpec(options.preset);
    this.mimeInfo = pickSupportedVideoMimeType();

    this.outCanvas = document.createElement('canvas');
    this.outCanvas.width = this.spec.width;
    this.outCanvas.height = this.spec.height;
    const ctx = this.outCanvas.getContext('2d');
    if (!ctx) {
      throw new Error('Could not initialize 2D compositor canvas for video export.');
    }
    this.ctx = ctx;
  }

  start(): void {
    if (this.running) return;
    if (typeof MediaRecorder === 'undefined' || typeof this.outCanvas.captureStream !== 'function') {
      throw new Error(
        'Trình duyệt hiện tại không hỗ trợ quay video MediaRecorder/captureStream. Hãy thử Chrome, Edge hoặc Safari mới nhất.',
      );
    }

    this.running = true;
    this.chunks = [];
    this.startPerfMs = performance.now();

    // Render initial frame before starting stream
    renderCompositeVideoFrame(this.ctx, this.spec, this.options, 0);

    const videoStream = this.outCanvas.captureStream(this.spec.fps);
    const tracks: MediaStreamTrack[] = [...videoStream.getVideoTracks()];
    if (this.options.audioStream) {
      for (const at of this.options.audioStream.getAudioTracks()) {
        tracks.push(at);
      }
    }
    const combinedStream = new MediaStream(tracks);

    const recorderOpts: MediaRecorderOptions = {
      videoBitsPerSecond: this.spec.bitrateBps,
    };
    if (this.mimeInfo.mimeType) {
      recorderOpts.mimeType = this.mimeInfo.mimeType;
    }

    const recorder = new MediaRecorder(combinedStream, recorderOpts);
    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        this.chunks.push(ev.data);
      }
    };
    recorder.start(250);
    this.recorder = recorder;

    const tick = () => {
      if (!this.running) return;
      const elapsedSec = (performance.now() - this.startPerfMs) / 1000;
      renderCompositeVideoFrame(this.ctx, this.spec, this.options, elapsedSec);
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  stop(): Promise<RecordedVideoResult> {
    return new Promise((resolve, reject) => {
      if (!this.running || !this.recorder) {
        reject(new Error('Recorder is not active.'));
        return;
      }
      this.running = false;
      cancelAnimationFrame(this.rafId);

      const durationSec = Math.max(0.1, (performance.now() - this.startPerfMs) / 1000);
      const rec = this.recorder;

      rec.onstop = () => {
        const finalMime = rec.mimeType || this.mimeInfo.mimeType || 'video/webm';
        const ext: 'mp4' | 'webm' = finalMime.includes('mp4') ? 'mp4' : this.mimeInfo.extension;
        const blob = new Blob(this.chunks, { type: finalMime });
        const url = URL.createObjectURL(blob);
        this.chunks = [];
        this.recorder = null;

        resolve({
          blob,
          url,
          mimeType: finalMime,
          extension: ext,
          fileName: sanitizeVideoFilename(this.options.title, ext),
          durationSec,
          width: this.spec.width,
          height: this.spec.height,
        });
      };

      try {
        rec.stop();
      } catch (err) {
        reject(err);
      }
    });
  }
}
