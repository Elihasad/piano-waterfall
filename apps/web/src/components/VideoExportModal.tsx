import React, { useState } from 'react';
import {
  CheckCircle2,
  Clapperboard,
  Download,
  Film,
  Monitor,
  Smartphone,
  Video,
  X,
} from 'lucide-react';
import type { Language } from '../core/types';
import {
  VIDEO_EXPORT_PRESETS,
  type RecordedVideoResult,
  type VideoAspectPreset,
} from '../core/videoExporter';

export interface VideoExportConfig {
  preset: VideoAspectPreset;
  showIntroTitle: boolean;
  showProgressBar: boolean;
  includeGrandStaff: boolean;
  restartFromBeginning: boolean;
}

interface VideoExportModalProps {
  language: Language;
  songTitle: string;
  stageMode: '2d' | '3d';
  hasGrandStaffVisible: boolean;
  recordedResult: RecordedVideoResult | null;
  errorMessage: string | null;
  onStartRecording: (config: VideoExportConfig) => void;
  onDiscardResult: () => void;
  onClose: () => void;
}

export const VideoExportModal: React.FC<VideoExportModalProps> = ({
  language,
  songTitle,
  stageMode,
  hasGrandStaffVisible,
  recordedResult,
  errorMessage,
  onStartRecording,
  onDiscardResult,
  onClose,
}) => {
  const isVi = language === 'vi';
  const [preset, setPreset] = useState<VideoAspectPreset>('youtube-720p');
  const [showIntroTitle, setShowIntroTitle] = useState(true);
  const [showProgressBar, setShowProgressBar] = useState(true);
  const [includeGrandStaff, setIncludeGrandStaff] = useState(hasGrandStaffVisible);
  const [restartFromBeginning, setRestartFromBeginning] = useState(true);

  const handleDownload = () => {
    if (!recordedResult) return;
    const a = document.createElement('a');
    a.href = recordedResult.url;
    a.download = recordedResult.fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-[2px] p-3">
      <div className="w-full max-w-md max-h-[90dvh] flex flex-col rounded-2xl bg-[#181924] text-slate-100 border border-white/15 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 bg-[#12131c] border-b border-white/10">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-rose-500/20 text-rose-400 flex items-center justify-center shrink-0">
              <Clapperboard className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="font-bold text-sm text-white truncate">
                {isVi ? 'Studio Xuất Video Piano' : 'Piano Video Studio'}
              </h2>
              <div className="text-[10px] text-slate-400 truncate">
                {stageMode === '3d' ? '3D Concert Stage' : '2D Waterfall'} · {songTitle}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isVi ? 'Đóng' : 'Close'}
            className="w-8 h-8 rounded-lg hover:bg-white/10 flex items-center justify-center text-slate-400 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body: Either Preview/Download Recorded Result OR Setup New Recording */}
        {recordedResult ? (
          <div className="p-4 space-y-3.5 overflow-y-auto">
            <div className="flex items-center gap-2 text-xs font-bold text-emerald-300 bg-emerald-500/15 border border-emerald-400/30 rounded-xl px-3 py-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>
                {isVi
                  ? `Xuất xong (${recordedResult.width}×${recordedResult.height} · ${recordedResult.durationSec.toFixed(1)}s · ${(recordedResult.blob.size / (1024 * 1024)).toFixed(1)} MB)`
                  : `Ready (${recordedResult.width}×${recordedResult.height} · ${recordedResult.durationSec.toFixed(1)}s · ${(recordedResult.blob.size / (1024 * 1024)).toFixed(1)} MB)`}
              </span>
            </div>

            <video
              src={recordedResult.url}
              controls
              playsInline
              className="w-full max-h-[42dvh] rounded-xl bg-black border border-white/10 object-contain"
            />

            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={onDiscardResult}
                className="flex-1 py-2.5 rounded-full bg-white/10 hover:bg-white/15 text-xs font-semibold text-slate-200 transition"
              >
                {isVi ? 'Quay bản khác' : 'Record Another'}
              </button>
              <button
                type="button"
                onClick={handleDownload}
                className="flex-1 py-2.5 rounded-full bg-gradient-to-r from-indigo-600 to-violet-600 hover:opacity-95 text-xs font-bold text-white inline-flex items-center justify-center gap-1.5 shadow-lg transition"
              >
                <Download className="w-3.5 h-3.5" />
                <span>
                  {isVi
                    ? `Tải .${recordedResult.extension}`
                    : `Download .${recordedResult.extension}`}
                </span>
              </button>
            </div>
          </div>
        ) : (
          <div className="p-4 space-y-3.5 overflow-y-auto text-xs">
            <p className="text-[11px] text-slate-400 leading-relaxed">
              {isVi
                ? 'Ghi hình trực tiếp 60fps + âm thanh Steinway stereo gốc ngay trên trình duyệt (100% offline, kèm hiệu ứng chữ mở đầu Motion-Kit & thanh nhịp).'
                : 'Captures 60fps stage visuals + pristine stereo piano audio 100% locally in your browser with Motion-Kit title intro & beat progress bar.'}
            </p>

            {/* Format / Aspect Ratio Selector */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-bold text-slate-300">
                {isVi ? 'Khung hình & Độ phân giải' : 'Aspect Ratio & Resolution'}
              </div>
              <div className="space-y-1.5">
                {VIDEO_EXPORT_PRESETS.map((p) => {
                  const active = preset === p.id;
                  const isVert = p.height > p.width;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setPreset(p.id)}
                      className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl border text-left transition ${
                        active
                          ? 'bg-indigo-600/25 border-indigo-400 text-white'
                          : 'bg-[#12131c] border-white/10 text-slate-300 hover:border-white/25'
                      }`}
                    >
                      <span className="flex items-center gap-2 font-semibold">
                        {isVert ? (
                          <Smartphone className="w-4 h-4 text-amber-300 shrink-0" />
                        ) : (
                          <Monitor className="w-4 h-4 text-cyan-300 shrink-0" />
                        )}
                        <span>{isVi ? p.labelVi : p.labelEn}</span>
                      </span>
                      <span className="text-[10px] font-mono text-slate-400">
                        {p.width}×{p.height}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Motion Graphics & Behavior Toggles */}
            <div className="rounded-xl bg-[#12131c] border border-white/10 p-3 space-y-2.5">
              <label className="flex items-center justify-between cursor-pointer">
                <span className="text-slate-200 font-medium">
                  {isVi ? 'Chữ giới thiệu mở đầu (Motion-Kit)' : 'Editorial Intro Title Card'}
                </span>
                <input
                  type="checkbox"
                  checked={showIntroTitle}
                  onChange={(e) => setShowIntroTitle(e.target.checked)}
                  className="w-4 h-4 accent-indigo-500"
                />
              </label>

              <label className="flex items-center justify-between cursor-pointer">
                <span className="text-slate-200 font-medium">
                  {isVi ? 'Thanh tiến độ theo nhịp + Hợp âm' : 'Beat-Synced Progress & Chords'}
                </span>
                <input
                  type="checkbox"
                  checked={showProgressBar}
                  onChange={(e) => setShowProgressBar(e.target.checked)}
                  className="w-4 h-4 accent-indigo-500"
                />
              </label>

              {hasGrandStaffVisible && (
                <label className="flex items-center justify-between cursor-pointer">
                  <span className="text-slate-200 font-medium">
                    {isVi ? 'Gộp khuông nhạc 5 dòng (Grand Staff)' : 'Composite Live Grand Staff'}
                  </span>
                  <input
                    type="checkbox"
                    checked={includeGrandStaff}
                    onChange={(e) => setIncludeGrandStaff(e.target.checked)}
                    className="w-4 h-4 accent-indigo-500"
                  />
                </label>
              )}

              <label className="flex items-center justify-between cursor-pointer">
                <span className="text-slate-200 font-medium">
                  {isVi ? 'Tự phát lại từ đầu bài (0:00)' : 'Auto-start song from 0:00'}
                </span>
                <input
                  type="checkbox"
                  checked={restartFromBeginning}
                  onChange={(e) => setRestartFromBeginning(e.target.checked)}
                  className="w-4 h-4 accent-rose-500"
                />
              </label>
            </div>

            {errorMessage && (
              <div className="rounded-xl bg-rose-500/15 border border-rose-400/40 px-3 py-2 text-[11px] text-rose-200">
                {errorMessage}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 rounded-full bg-white/10 text-xs font-semibold text-slate-300"
              >
                {isVi ? 'Hủy' : 'Cancel'}
              </button>
              <button
                type="button"
                onClick={() =>
                  onStartRecording({
                    preset,
                    showIntroTitle,
                    showProgressBar,
                    includeGrandStaff,
                    restartFromBeginning,
                  })
                }
                className="px-4 py-2 rounded-full bg-rose-600 hover:bg-rose-500 text-xs font-bold text-white inline-flex items-center gap-1.5 shadow-lg transition"
              >
                <Video className="w-3.5 h-3.5" />
                <span>{isVi ? 'Bắt đầu quay Video' : 'Start Recording'}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export const RecordingBadgeIcon = Film;
