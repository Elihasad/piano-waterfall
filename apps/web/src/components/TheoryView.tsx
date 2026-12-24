import React, { useState } from 'react';
import { BookOpen, GraduationCap } from 'lucide-react';
import type { NotePlayer } from '../audio/pianoSynth';
import type { DetectedKey, Language, Song } from '../core/types';
import { LessonsTab } from './LessonsTab';
import { TheoryGuideTab } from './TheoryGuideTab';

interface TheoryViewProps {
  language: Language;
  player: NotePlayer;
  detectedKey?: DetectedKey;
  onStartLessonSong: (song: Song) => void;
}

export const TheoryView: React.FC<TheoryViewProps> = ({
  language,
  player,
  detectedKey,
  onStartLessonSong,
}) => {
  const isVi = language === 'vi';
  const [activeTab, setActiveTab] = useState<'lessons' | 'theory'>('lessons');

  return (
    <div className="flex-1 overflow-y-auto bg-[#f8f6f1] px-2.5 sm:px-4 lg:px-6 py-2.5 sm:py-4 pb-20 lg:pb-8">
      <div className="max-w-5xl mx-auto space-y-3">
        {/* Compact Mobile-First Theory & Academy Header */}
        <div className="theory-hero rounded-2xl lg:rounded-[1.5rem] p-3 sm:p-4 lg:p-5 text-white shadow-lg flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="space-y-0.5 min-w-0">
            <div className="hidden sm:flex text-[11px] font-medium text-teal-100/90 items-center gap-1.5">
              <BookOpen className="w-3.5 h-3.5" />
              {isVi
                ? 'Học viện Piano · Lộ trình thực hành & Nhạc lý'
                : 'Piano Academy · Lessons & Music Theory'}
            </div>
            <h1 className="display-serif text-lg sm:text-2xl lg:text-3xl font-semibold truncate">
              {isVi ? 'Bài Học & Nhạc Lý' : 'Lessons & Theory'}
            </h1>
            <p className="hidden sm:block text-xs text-teal-50/90 max-w-xl">
              {isVi
                ? '15 bài tập từ Cơ bản đến Jazz, kèm từ điển nhạc lý tương tác phát tiếng đàn thật.'
                : '15 progressive playable exercises from Beginner to Jazz, with an interactive theory reference.'}
            </p>
          </div>

          {/* 2-Tab Pill Switcher */}
          <div className="grid grid-cols-2 sm:inline-flex items-center gap-1 bg-black/25 p-0.5 sm:p-1 rounded-full border border-white/15 shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab('lessons')}
              className={`px-3 py-1.5 rounded-full text-[11px] sm:text-xs font-bold inline-flex items-center justify-center gap-1.5 transition ${
                activeTab === 'lessons'
                  ? 'bg-white text-[#14151c] shadow-sm'
                  : 'text-white/85 hover:text-white'
              }`}
            >
              <GraduationCap className="w-3.5 h-3.5 shrink-0" />
              <span>{isVi ? 'Bài Học' : 'Lessons'}</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('theory')}
              className={`px-3 py-1.5 rounded-full text-[11px] sm:text-xs font-bold inline-flex items-center justify-center gap-1.5 transition ${
                activeTab === 'theory'
                  ? 'bg-white text-[#14151c] shadow-sm'
                  : 'text-white/85 hover:text-white'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5 shrink-0" />
              <span>{isVi ? 'Nhạc Lý' : 'Theory'}</span>
            </button>
          </div>
        </div>

        {activeTab === 'lessons' ? (
          <LessonsTab language={language} onStartLessonSong={onStartLessonSong} />
        ) : (
          <div className="rounded-[1.5rem] bg-[#161722] border border-[#2a2c3d] p-4 sm:p-5 shadow-md">
            <TheoryGuideTab
              language={language}
              player={player}
              initialTonicPc={detectedKey?.tonicPc ?? 0}
              initialMode={detectedKey?.mode ?? 'major'}
            />
          </div>
        )}
      </div>
    </div>
  );
};
