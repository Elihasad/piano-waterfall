import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  FileText,
  Globe,
  Heart,
  Loader2,
  Music,
  Play,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { enrichSongMetadata } from '../core/accompaniment/difficultyClassifier';
import { t } from '../core/i18n';
import { parseAbcNotation, parseSongFile } from '../core/parsers';
import { ABC_STARTER_PRESETS } from '../core/parsers/abcParser';
import { loadFavoriteIds, toggleFavoriteId } from '../core/practiceStats';
import type { DifficultyTier, Language, PianoGrade, Song, SourceFormat } from '../core/types';
import {
  inferMusicGenre,
  loadFullPublicDomainCatalog,
  MUSESCORE_GENRES,
  PUBLIC_DOMAIN_CATALOG,
  type MusicGenre,
  type PublicDomainCatalogEntry,
} from '../data/publicDomainCatalog';

interface LibraryViewProps {
  language: Language;
  songs: Song[];
  currentSongId: string;
  initialTab?: 'my' | 'catalog' | 'favorites';
  favoriteIds?: string[];
  onToggleFavorite?: (id: string) => void;
  onSelectSong: (song: Song) => void;
  onArrangeSong: (song: Song) => void;
  onImportSong: (song: Song) => Promise<void>;
  onDeleteSong: (id: string) => Promise<void>;
}

type SortKey = 'newest' | 'title-asc' | 'grade-asc' | 'grade-desc' | 'bpm-asc' | 'dur-asc';

const PAGE_SIZE = 24;
const INITIAL_GENRES_SHOWN = 8;

const ALL_GRADES: PianoGrade[] = [
  'Grade 1',
  'Grade 2',
  'Grade 3',
  'Grade 4',
  'Grade 5',
  'Grade 6',
  'Grade 7',
  'Grade 8',
  'Diploma',
];

const DIFF_ORDER: DifficultyTier[] = ['beginner', 'intermediate', 'advanced'];

const DIFF_BADGE: Record<DifficultyTier, { labelVi: string; labelEn: string; cls: string }> = {
  beginner: { labelVi: 'Cơ bản', labelEn: 'Beginner', cls: 'bg-[#e1f4ea] text-[#2f9e6c]' },
  intermediate: { labelVi: 'Trung cấp', labelEn: 'Intermediate', cls: 'bg-[#eceefe] text-[#4f46e5]' },
  advanced: { labelVi: 'Nâng cao', labelEn: 'Advanced', cls: 'bg-[#faefdb] text-[#c0822a]' },
};

function toggleItem<T>(list: T[], item: T): T[] {
  return list.includes(item) ? list.filter((x) => x !== item) : [...list, item];
}

function formatDuration(sec?: number): string | null {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return null;
  const total = Math.max(1, Math.round(sec));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export const LibraryView: React.FC<LibraryViewProps> = ({
  language,
  songs,
  currentSongId,
  initialTab = 'my',
  favoriteIds,
  onToggleFavorite,
  onSelectSong,
  onArrangeSong,
  onImportSong,
  onDeleteSong,
}) => {
  const isVi = language === 'vi';
  const [activeTab, setActiveTab] = useState<'my' | 'catalog' | 'favorites'>(initialTab);
  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);
  const [localFavIds, setLocalFavIds] = useState<string[]>(() => loadFavoriteIds());
  const effectiveFavIds = favoriteIds ?? localFavIds;
  const favSet = useMemo(() => new Set(effectiveFavIds), [effectiveFavIds]);

  const handleHeartClick = (id: string) => {
    if (onToggleFavorite) {
      onToggleFavorite(id);
    } else {
      setLocalFavIds(toggleFavoriteId(id));
    }
  };
  const [query, setQuery] = useState('');
  const [selectedDifficulties, setSelectedDifficulties] = useState<DifficultyTier[]>([]);
  const [selectedGenres, setSelectedGenres] = useState<MusicGenre[]>([]);
  const [selectedFormats, setSelectedFormats] = useState<SourceFormat[]>([]);
  const [gradeFilter, setGradeFilter] = useState<'all' | PianoGrade>('all');
  const [keyFilter, setKeyFilter] = useState<string>('all');
  const [sortBy, setSortBy] = useState<SortKey>('newest');
  const [showAllGenres, setShowAllGenres] = useState(false);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [showAbcModal, setShowAbcModal] = useState(false);
  const [abcDraft, setAbcDraft] = useState<string>(ABC_STARTER_PRESETS[0].abc);
  const [abcError, setAbcError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [catalogEntries, setCatalogEntries] = useState<PublicDomainCatalogEntry[]>(() => [
    ...PUBLIC_DOMAIN_CATALOG,
  ]);

  useEffect(() => {
    let active = true;
    void loadFullPublicDomainCatalog().then((full) => {
      if (active && full.length > 0) setCatalogEntries(full);
    });
    return () => {
      active = false;
    };
  }, []);

  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [importStatus, setImportStatus] = useState<{
    fileIndex: number;
    totalFiles: number;
    fileName: string;
    currentPage?: number;
    totalPages?: number;
  } | null>(null);
  const [busy, setBusy] = useState(false);

  // Enrich user library songs with auto grade + inferred MuseScore genre
  const enrichedSongs = useMemo(
    () =>
      songs.map((s) => {
        const enriched = enrichSongMetadata(s);
        return {
          ...enriched,
          genre: inferMusicGenre(enriched.title, enriched.composer),
        };
      }),
    [songs],
  );

  const savedIds = useMemo(() => new Set(songs.map((s) => s.id)), [songs]);

  const validFavCount = useMemo(() => {
    const known = new Set<string>();
    for (const s of songs) {
      if (favSet.has(s.id)) known.add(s.id);
    }
    for (const c of catalogEntries) {
      if (favSet.has(c.id)) known.add(c.id);
    }
    return known.size;
  }, [songs, catalogEntries, favSet]);

  // Facet counts for the active tab (MuseScore-style live counts!)
  const facetCounts = useMemo(() => {
    const diff: Record<DifficultyTier, number> = { beginner: 0, intermediate: 0, advanced: 0 };
    const genre: Record<string, number> = {};
    const format: Record<SourceFormat, number> = {
      musicxml: 0,
      mscz: 0,
      midi: 0,
      pdf: 0,
      abc: 0,
    };
    const keys = new Set<string>();

    if (activeTab === 'my') {
      for (const s of enrichedSongs) {
        const d = s.difficulty ?? 'beginner';
        diff[d] = (diff[d] ?? 0) + 1;
        genre[s.genre] = (genre[s.genre] ?? 0) + 1;
        format[s.sourceFormat] = (format[s.sourceFormat] ?? 0) + 1;
        if (s.detectedKey?.label) keys.add(s.detectedKey.label);
      }
    } else if (activeTab === 'catalog') {
      for (const c of catalogEntries) {
        diff[c.difficulty] = (diff[c.difficulty] ?? 0) + 1;
        genre[c.genre] = (genre[c.genre] ?? 0) + 1;
        const fmt: SourceFormat = c.format === 'mid' ? 'midi' : 'musicxml';
        format[fmt] = (format[fmt] ?? 0) + 1;
        keys.add(c.keyLabel);
      }
    } else {
      for (const s of enrichedSongs) {
        if (!favSet.has(s.id)) continue;
        const d = s.difficulty ?? 'beginner';
        diff[d] = (diff[d] ?? 0) + 1;
        genre[s.genre] = (genre[s.genre] ?? 0) + 1;
        format[s.sourceFormat] = (format[s.sourceFormat] ?? 0) + 1;
        if (s.detectedKey?.label) keys.add(s.detectedKey.label);
      }
      for (const c of catalogEntries) {
        if (!favSet.has(c.id) || savedIds.has(c.id)) continue;
        diff[c.difficulty] = (diff[c.difficulty] ?? 0) + 1;
        genre[c.genre] = (genre[c.genre] ?? 0) + 1;
        const fmt: SourceFormat = c.format === 'mid' ? 'midi' : 'musicxml';
        format[fmt] = (format[fmt] ?? 0) + 1;
        keys.add(c.keyLabel);
      }
    }

    return {
      diff,
      genre,
      format,
      keys: Array.from(keys).sort(),
    };
  }, [activeTab, enrichedSongs, catalogEntries, favSet, savedIds]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;

    setError(null);
    setSuccessMsg(null);
    setBusy(true);

    const importedSongs: Song[] = [];
    const failedMessages: string[] = [];

    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        setImportStatus({
          fileIndex: i + 1,
          totalFiles: files.length,
          fileName: file.name,
        });
        try {
          let song: Song;
          if (file.name.toLowerCase().endsWith('.pdf')) {
            const { parsePdfOffline } = await import('../core/parsers/pdfOfflineOmr');
            song = await parsePdfOffline(file, (p) =>
              setImportStatus({
                fileIndex: i + 1,
                totalFiles: files.length,
                fileName: file.name,
                currentPage: p.currentPage,
                totalPages: p.totalPages,
              }),
            );
          } else {
            song = await parseSongFile(file);
          }
          const enriched = enrichSongMetadata(song);
          await onImportSong(enriched);
          importedSongs.push(enriched);
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Failed to import.';
          if (msg.includes('dynamically imported module')) {
            failedMessages.push(
              `${file.name}: A new version was deployed. Please refresh (F5) and try again.`,
            );
          } else {
            failedMessages.push(`${file.name}: ${msg}`);
          }
        }
      }

      if (importedSongs.length === 1 && files.length === 1) {
        onSelectSong(importedSongs[0]);
      } else if (importedSongs.length > 0) {
        setActiveTab('my');
        setPage(1);
        setSuccessMsg(
          isVi
            ? `Đã nhập thành công ${importedSongs.length}/${files.length} bản nhạc và tự động phân cấp độ!`
            : `Imported ${importedSongs.length} of ${files.length} scores with automatic grading!`,
        );
      }
      if (failedMessages.length > 0) {
        setError(failedMessages.slice(0, 5).join(' · '));
      }
    } finally {
      setImportStatus(null);
      setBusy(false);
    }
  };

  const handleOpenCatalogEntry = async (entry: PublicDomainCatalogEntry) => {
    const existing = songs.find((s) => s.id === entry.id);
    if (existing) {
      onSelectSong(existing);
      return;
    }

    setError(null);
    setSuccessMsg(null);
    setDownloadingId(entry.id);
    try {
      const res = await fetch(entry.rawUrl);
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const blob = await res.blob();
      const file = new File([blob], entry.fileName, {
        type: entry.format === 'mid' ? 'audio/midi' : 'application/vnd.recordare.musicxml',
      });
      const parsed = await parseSongFile(file);
      const song: Song = enrichSongMetadata({
        ...parsed,
        id: entry.id,
        title: entry.title,
        composer: entry.composer,
        difficulty: entry.difficulty,
        grade: entry.grade,
        gradeNum: entry.gradeNum,
      });
      await onImportSong(song);
      onSelectSong(song);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Open failed';
      setError(
        isVi
          ? `Không mở được "${entry.title}" (${msg}).`
          : `Could not open "${entry.title}" (${msg}).`,
      );
    } finally {
      setDownloadingId(null);
    }
  };

  const resetFilters = () => {
    setQuery('');
    setSelectedDifficulties([]);
    setSelectedGenres([]);
    setSelectedFormats([]);
    setGradeFilter('all');
    setKeyFilter('all');
    setSortBy(activeTab === 'my' ? 'newest' : 'grade-asc');
    setPage(1);
  };

  const activeFilterCount =
    selectedDifficulties.length +
    selectedGenres.length +
    selectedFormats.length +
    (gradeFilter !== 'all' ? 1 : 0) +
    (keyFilter !== 'all' ? 1 : 0);

  const hasActiveFilters = query.trim() !== '' || activeFilterCount > 0;

  // Filtered & sorted My Library
  const filteredMySongs = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = enrichedSongs.filter((s) => {
      const d = s.difficulty ?? 'beginner';
      if (selectedDifficulties.length > 0 && !selectedDifficulties.includes(d)) return false;
      if (selectedGenres.length > 0 && !selectedGenres.includes(s.genre)) return false;
      if (selectedFormats.length > 0 && !selectedFormats.includes(s.sourceFormat)) return false;
      if (gradeFilter !== 'all' && s.grade !== gradeFilter) return false;
      if (keyFilter !== 'all' && s.detectedKey?.label !== keyFilter) return false;
      if (!q) return true;
      return (
        s.title.toLowerCase().includes(q) ||
        s.composer.toLowerCase().includes(q) ||
        s.genre.toLowerCase().includes(q) ||
        (s.grade?.toLowerCase().includes(q) ?? false)
      );
    });

    const sorted = [...list];
    if (sortBy === 'title-asc') sorted.sort((a, b) => a.title.localeCompare(b.title));
    else if (sortBy === 'grade-asc') sorted.sort((a, b) => (a.gradeNum ?? 1) - (b.gradeNum ?? 1));
    else if (sortBy === 'grade-desc') sorted.sort((a, b) => (b.gradeNum ?? 1) - (a.gradeNum ?? 1));
    else if (sortBy === 'bpm-asc') sorted.sort((a, b) => a.defaultBpm - b.defaultBpm);
    else if (sortBy === 'dur-asc') sorted.sort((a, b) => a.durationSec - b.durationSec);
    else sorted.sort((a, b) => b.createdAt - a.createdAt);
    return sorted;
  }, [
    enrichedSongs,
    query,
    selectedDifficulties,
    selectedGenres,
    selectedFormats,
    gradeFilter,
    keyFilter,
    sortBy,
  ]);

  // Filtered & sorted Public Domain Catalog (3,190 scores built-in offline!)
  const filteredCatalog = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = catalogEntries.filter((c) => {
      if (selectedDifficulties.length > 0 && !selectedDifficulties.includes(c.difficulty)) return false;
      if (selectedGenres.length > 0 && !selectedGenres.includes(c.genre)) return false;
      if (selectedFormats.length > 0) {
        const fmt: SourceFormat = c.format === 'mid' ? 'midi' : 'musicxml';
        if (!selectedFormats.includes(fmt)) return false;
      }
      if (gradeFilter !== 'all' && c.grade !== gradeFilter) return false;
      if (keyFilter !== 'all' && c.keyLabel !== keyFilter) return false;
      if (!q) return true;
      return (
        c.title.toLowerCase().includes(q) ||
        c.composer.toLowerCase().includes(q) ||
        c.genre.toLowerCase().includes(q) ||
        c.era.toLowerCase().includes(q)
      );
    });

    const sorted = [...list];
    if (sortBy === 'title-asc') sorted.sort((a, b) => a.title.localeCompare(b.title));
    else if (sortBy === 'grade-desc') sorted.sort((a, b) => b.gradeNum - a.gradeNum);
    else if (sortBy === 'dur-asc')
      sorted.sort((a, b) => (a.durationSec ?? 9999) - (b.durationSec ?? 9999));
    else if (sortBy === 'grade-asc') sorted.sort((a, b) => a.gradeNum - b.gradeNum);
    return sorted;
  }, [
    catalogEntries,
    query,
    selectedDifficulties,
    selectedGenres,
    selectedFormats,
    gradeFilter,
    keyFilter,
    sortBy,
  ]);

  const filteredFavorites = useMemo(() => {
    type FavRow =
      | {
          kind: 'my';
          id: string;
          title: string;
          gradeNum: number;
          durationSec: number;
          song: (typeof enrichedSongs)[number];
        }
      | {
          kind: 'catalog';
          id: string;
          title: string;
          gradeNum: number;
          durationSec: number;
          entry: PublicDomainCatalogEntry;
        };

    const rows: FavRow[] = [];
    for (const s of filteredMySongs) {
      if (favSet.has(s.id)) {
        rows.push({
          kind: 'my',
          id: s.id,
          title: s.title,
          gradeNum: s.gradeNum ?? 1,
          durationSec: s.durationSec,
          song: s,
        });
      }
    }
    for (const c of filteredCatalog) {
      if (favSet.has(c.id) && !savedIds.has(c.id)) {
        rows.push({
          kind: 'catalog',
          id: c.id,
          title: c.title,
          gradeNum: c.gradeNum,
          durationSec: c.durationSec ?? 9999,
          entry: c,
        });
      }
    }

    if (sortBy === 'title-asc') rows.sort((a, b) => a.title.localeCompare(b.title));
    else if (sortBy === 'grade-asc') rows.sort((a, b) => a.gradeNum - b.gradeNum);
    else if (sortBy === 'grade-desc') rows.sort((a, b) => b.gradeNum - a.gradeNum);
    else if (sortBy === 'dur-asc') rows.sort((a, b) => a.durationSec - b.durationSec);
    else {
      const orderMap = new Map(effectiveFavIds.map((id, idx) => [id, idx]));
      rows.sort((a, b) => (orderMap.get(a.id) ?? 9999) - (orderMap.get(b.id) ?? 9999));
    }
    return rows;
  }, [filteredMySongs, filteredCatalog, favSet, savedIds, sortBy, effectiveFavIds]);

  const totalItems =
    activeTab === 'my'
      ? filteredMySongs.length
      : activeTab === 'catalog'
        ? filteredCatalog.length
        : filteredFavorites.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageStart = (safePage - 1) * PAGE_SIZE;
  const pagedMySongs = filteredMySongs.slice(pageStart, pageStart + PAGE_SIZE);
  const pagedCatalog = filteredCatalog.slice(pageStart, pageStart + PAGE_SIZE);
  const pagedFavorites = filteredFavorites.slice(pageStart, pageStart + PAGE_SIZE);

  const visibleGenres = showAllGenres
    ? MUSESCORE_GENRES
    : MUSESCORE_GENRES.slice(0, INITIAL_GENRES_SHOWN);

  const availableFormats: Array<{ id: SourceFormat; label: string }> =
    activeTab === 'catalog'
      ? [
          { id: 'musicxml', label: 'MusicXML (.mxl)' },
          { id: 'midi', label: 'MIDI (.mid)' },
        ]
      : [
          { id: 'mscz', label: 'MuseScore (.mscz)' },
          { id: 'musicxml', label: 'MusicXML (.mxl)' },
          { id: 'midi', label: 'MIDI (.mid)' },
          { id: 'abc', label: 'ABC Notation (.abc)' },
          { id: 'pdf', label: 'PDF' },
        ];

  const renderFilterSidebar = () => (
    <aside className="paper-card rounded-2xl p-4 space-y-5 h-fit">
      <div className="flex items-center justify-between pb-2.5 border-b border-[#e7e3d9]">
        <div className="flex items-center gap-1.5 text-sm font-bold text-[#14151c]">
          <SlidersHorizontal className="w-4 h-4 text-[#4f46e5]" />
          <span>{isVi ? 'Bộ lọc' : 'Filters'}</span>
        </div>
        {hasActiveFilters && (
          <button
            type="button"
            onClick={resetFilters}
            className="text-[11px] font-semibold text-[#4f46e5] hover:underline inline-flex items-center gap-1"
          >
            <RotateCcw className="w-3 h-3" />
            {isVi ? 'Xóa lọc' : 'Clear'}
          </button>
        )}
      </div>

      {/* 1. Difficulty level (MuseScore style) */}
      <div className="space-y-2">
        <div className="text-xs font-bold text-[#14151c]">
          {isVi ? 'Cấp độ (Difficulty level)' : 'Difficulty level'}
        </div>
        <div className="space-y-1.5">
          {DIFF_ORDER.map((tier) => {
            const checked = selectedDifficulties.includes(tier);
            const count = facetCounts.diff[tier] ?? 0;
            return (
              <label
                key={tier}
                className="flex items-center justify-between gap-2 text-xs cursor-pointer group py-0.5"
              >
                <span className="flex items-center gap-2 text-[#2d3142] group-hover:text-[#14151c]">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => {
                      setSelectedDifficulties((prev) => toggleItem(prev, tier));
                      setPage(1);
                    }}
                    className="w-3.5 h-3.5 rounded accent-[#4f46e5] cursor-pointer"
                  />
                  <span className={checked ? 'font-semibold text-[#14151c]' : ''}>
                    {isVi ? DIFF_BADGE[tier].labelVi : DIFF_BADGE[tier].labelEn}
                  </span>
                </span>
                <span className="text-[11px] font-mono text-[#888d9c]">
                  {count.toLocaleString()}
                </span>
              </label>
            );
          })}
        </div>
      </div>

      {/* 2. Genre (Full 20 MuseScore genres + Show all toggle) */}
      <div className="space-y-2 pt-3 border-t border-[#e7e3d9]">
        <div className="text-xs font-bold text-[#14151c]">
          {isVi ? 'Thể loại (Genre)' : 'Genre'}
        </div>
        <div className="space-y-1.5">
          {visibleGenres.map((g) => {
            const checked = selectedGenres.includes(g);
            const count = facetCounts.genre[g] ?? 0;
            return (
              <label
                key={g}
                className="flex items-center justify-between gap-2 text-xs cursor-pointer group py-0.5"
              >
                <span className="flex items-center gap-2 text-[#2d3142] group-hover:text-[#14151c] min-w-0">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => {
                      setSelectedGenres((prev) => toggleItem(prev, g));
                      setPage(1);
                    }}
                    className="w-3.5 h-3.5 rounded accent-[#4f46e5] cursor-pointer shrink-0"
                  />
                  <span className={`truncate ${checked ? 'font-semibold text-[#14151c]' : ''}`}>
                    {g}
                  </span>
                </span>
                <span className="text-[11px] font-mono text-[#888d9c] shrink-0">
                  {count.toLocaleString()}
                </span>
              </label>
            );
          })}
        </div>
        <button
          type="button"
          onClick={() => setShowAllGenres((v) => !v)}
          className="text-xs font-semibold text-[#4f46e5] hover:underline inline-flex items-center gap-1 pt-0.5"
        >
          {showAllGenres ? (
            <>
              {isVi ? 'Thu gọn' : 'Show less'}
              <ChevronUp className="w-3.5 h-3.5" />
            </>
          ) : (
            <>
              {isVi ? `Xem tất cả (${MUSESCORE_GENRES.length})` : `Show all (${MUSESCORE_GENRES.length})`}
              <ChevronDown className="w-3.5 h-3.5" />
            </>
          )}
        </button>
      </div>

      {/* 3. Format */}
      <div className="space-y-2 pt-3 border-t border-[#e7e3d9]">
        <div className="text-xs font-bold text-[#14151c]">
          {isVi ? 'Định dạng (Format)' : 'Format'}
        </div>
        <div className="space-y-1.5">
          {availableFormats.map((fmt) => {
            const checked = selectedFormats.includes(fmt.id);
            const count = facetCounts.format[fmt.id] ?? 0;
            return (
              <label
                key={fmt.id}
                className="flex items-center justify-between gap-2 text-xs cursor-pointer group py-0.5"
              >
                <span className="flex items-center gap-2 text-[#2d3142] group-hover:text-[#14151c]">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => {
                      setSelectedFormats((prev) => toggleItem(prev, fmt.id));
                      setPage(1);
                    }}
                    className="w-3.5 h-3.5 rounded accent-[#4f46e5] cursor-pointer"
                  />
                  <span className={checked ? 'font-semibold text-[#14151c]' : ''}>
                    {fmt.label}
                  </span>
                </span>
                <span className="text-[11px] font-mono text-[#888d9c]">
                  {count.toLocaleString()}
                </span>
              </label>
            );
          })}
        </div>
      </div>

      {/* 4. Grade (ABRSM / RCM) */}
      <div className="space-y-1.5 pt-3 border-t border-[#e7e3d9]">
        <label className="block text-xs font-bold text-[#14151c]" htmlFor="library-grade-select">
          {isVi ? 'Trình độ (Grade 1–8)' : 'Piano Grade'}
        </label>
        <select
          id="library-grade-select"
          aria-label="Filter by Grade"
          value={gradeFilter}
          onChange={(e) => {
            setGradeFilter(e.target.value as 'all' | PianoGrade);
            setPage(1);
          }}
          className="w-full rounded-xl bg-[#f8f6f1] border border-[#e7e3d9] px-3 py-1.5 text-xs font-semibold text-[#14151c]"
        >
          <option value="all">{isVi ? 'Tất cả Grade (1–8)' : 'All Grades (1–8)'}</option>
          {ALL_GRADES.map((g) => (
            <option key={g} value={g}>
              {g}
            </option>
          ))}
        </select>
      </div>

      {/* 5. Key / Tông */}
      <div className="space-y-1.5 pt-3 border-t border-[#e7e3d9]">
        <label className="block text-xs font-bold text-[#14151c]" htmlFor="library-key-select">
          {isVi ? 'Giọng / Gam (Key)' : 'Key Signature'}
        </label>
        <select
          id="library-key-select"
          aria-label="Filter by Key"
          value={keyFilter}
          onChange={(e) => {
            setKeyFilter(e.target.value);
            setPage(1);
          }}
          className="w-full rounded-xl bg-[#f8f6f1] border border-[#e7e3d9] px-3 py-1.5 text-xs font-semibold text-[#14151c]"
        >
          <option value="all">{isVi ? 'Tất cả Gam / Tông' : 'All Keys'}</option>
          {facetCounts.keys.map((k) => (
            <option key={k} value={k}>
              {k}
            </option>
          ))}
        </select>
      </div>
    </aside>
  );

  return (
    <div className="flex-1 overflow-y-auto bg-[#f8f6f1] px-2.5 sm:px-4 lg:px-6 py-3 sm:py-4 pb-20 lg:pb-8">
      <div className="max-w-6xl mx-auto space-y-3 sm:space-y-4">
        {/* MuseKey Dark Staff-Lined Hero */}
        <div className="staff-hero rounded-2xl lg:rounded-[1.75rem] p-3.5 sm:p-5 lg:p-7 text-white shadow-lg">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2.5 sm:gap-4">
            <div className="space-y-1">
              <div className="text-[11px] font-medium text-teal-200/90">
                {isVi
                  ? '100% Sẵn có Offline · Tự động phân cấp Grade 1–8 & 20 thể loại'
                  : '100% Built-in Offline · Auto Grade 1–8 & 20 Genres'}
              </div>
              <h1 className="display-serif text-xl sm:text-2xl lg:text-4xl font-semibold tracking-tight">
                {isVi ? 'Thư viện & Kho Nhạc Offline' : 'Library & Built-in Scores'}
              </h1>
              <p className="text-xs sm:text-sm text-slate-300 max-w-xl leading-relaxed">
                {isVi
                  ? 'Nhập hàng loạt MuseScore (.mscz), MIDI, MusicXML hoặc PDF — hoặc tập ngay hơn 10.500 bản nhạc tích hợp sẵn 100% offline.'
                  : 'Batch-import MuseScore (.mscz), MIDI, MusicXML, or PDF files, or practice 10,500+ built-in offline scores across 20 genres.'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0 self-start sm:self-end">
              <button
                type="button"
                onClick={() => {
                  setAbcError(null);
                  setShowAbcModal(true);
                }}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 sm:px-3.5 lg:py-2.5 rounded-full bg-white/15 hover:bg-white/25 border border-white/25 text-white font-semibold text-xs sm:text-sm shadow-sm transition"
              >
                <FileText className="w-3.5 h-3.5 text-amber-300" />
                <span>{isVi ? 'Dán ABC' : 'Paste ABC'}</span>
              </button>

              <label className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 sm:px-4 lg:px-5 lg:py-2.5 rounded-full bg-[#f0ece3] hover:bg-[#e5e0d5] text-[#14151c] font-semibold text-xs sm:text-sm cursor-pointer shadow-md transition">
                <Upload className="w-3.5 h-3.5 text-[#4f46e5]" />
                <span>{isVi ? 'Nhập nhiều bản nhạc' : 'Import scores'}</span>
                <input
                  type="file"
                  multiple
                  aria-label={t(language, 'uploadLabel')}
                  accept=".mscz,.mscx,.musicxml,.xml,.mxl,.mid,.midi,.abc,.pdf,*/*"
                  disabled={busy}
                  onChange={handleFileChange}
                  className="hidden"
                />
              </label>
            </div>
          </div>

          {/* Segmented Tab Bar inside Hero */}
          <div className="flex flex-wrap items-center justify-between gap-2 mt-3 sm:mt-4">
            <div className="flex flex-wrap items-center gap-1 bg-black/30 p-0.5 sm:p-1 rounded-2xl sm:rounded-full border border-white/15">
              <button
                type="button"
                onClick={() => {
                  setActiveTab('my');
                  setPage(1);
                }}
                className={`px-2.5 sm:px-3.5 py-1 sm:py-1.5 rounded-full text-[11px] sm:text-xs font-bold inline-flex items-center gap-1 transition ${
                  activeTab === 'my'
                    ? 'bg-white text-[#14151c] shadow-sm'
                    : 'text-white/85 hover:text-white'
                }`}
              >
                <Music className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                {isVi ? `Của tôi (${songs.length})` : `My Library (${songs.length})`}
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab('catalog');
                  setPage(1);
                }}
                className={`px-2.5 sm:px-3.5 py-1 sm:py-1.5 rounded-full text-[11px] sm:text-xs font-bold inline-flex items-center gap-1 transition ${
                  activeTab === 'catalog'
                    ? 'bg-white text-[#14151c] shadow-sm'
                    : 'text-white/85 hover:text-white'
                }`}
              >
                <Globe className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                {isVi
                  ? `Kho Offline (${catalogEntries.length.toLocaleString()})`
                  : `Public Domain (${catalogEntries.length.toLocaleString()})`}
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab('favorites');
                  setPage(1);
                }}
                className={`px-2.5 sm:px-3.5 py-1 sm:py-1.5 rounded-full text-[11px] sm:text-xs font-bold inline-flex items-center gap-1 transition ${
                  activeTab === 'favorites'
                    ? 'bg-white text-[#14151c] shadow-sm'
                    : 'text-white/85 hover:text-white'
                }`}
              >
                <Heart
                  className={`w-3 h-3 sm:w-3.5 sm:h-3.5 ${
                    validFavCount > 0 || activeTab === 'favorites'
                      ? 'fill-rose-500 text-rose-500'
                      : ''
                  }`}
                />
                {isVi ? `Yêu thích (${validFavCount})` : `Favorites (${validFavCount})`}
              </button>
            </div>
          </div>
        </div>

        {/* Progress / Success / Error banners */}
        {importStatus && (
          <div className="paper-card rounded-2xl p-3.5 space-y-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#4f46e5]">
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              <span className="truncate">
                {isVi ? 'Đang nhập' : 'Importing'} {importStatus.fileIndex}/{importStatus.totalFiles}:{' '}
                {importStatus.fileName}
                {importStatus.totalPages
                  ? ` (${t(language, 'pdfPageProgress')} ${importStatus.currentPage}/${importStatus.totalPages})`
                  : ''}
              </span>
            </div>
            <div className="w-full h-1.5 rounded-full bg-[#d6d0c4] overflow-hidden">
              <div
                className="h-full bg-[#4f46e5] transition-all"
                style={{
                  width: `${Math.min(100, Math.round((importStatus.fileIndex / Math.max(1, importStatus.totalFiles)) * 100))}%`,
                }}
              />
            </div>
          </div>
        )}

        {successMsg && (
          <div className="rounded-2xl bg-[#e1f4ea] border border-[#2f9e6c]/40 p-3 text-xs font-semibold text-[#1e6f4a]">
            ✓ {successMsg}
          </div>
        )}

        {error && (
          <div className="rounded-2xl bg-[#fbe6e7] border border-[#d4545a]/40 p-3 text-xs text-[#9b232a] flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {/* MuseScore-Style 2-Column Layout: Left Filter Sidebar + Right Search & Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-[256px_minmax(0,1fr)] gap-5 items-start">
          {/* Desktop Left Filter Sidebar */}
          <div className="hidden lg:block sticky top-4">{renderFilterSidebar()}</div>

          {/* Right Main Content */}
          <div className="space-y-4 min-w-0">
            {/* Search + Mobile Filter Toggle + Sort Bar */}
            <div className="paper-card rounded-2xl p-3 space-y-2.5">
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-[#888d9c] absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => {
                      setQuery(e.target.value);
                      setPage(1);
                    }}
                    placeholder={
                      isVi
                        ? 'Tìm nhanh tên bài, nhạc sĩ, thể loại (vd: Chopin, Bach, Jazz)...'
                        : 'Search title, composer, or genre (e.g. Chopin, Bach, Jazz)...'
                    }
                    className="w-full pl-9 pr-4 py-2 rounded-full bg-[#f8f6f1] border border-[#e7e3d9] text-xs text-[#14151c] placeholder:text-[#888d9c] focus:outline-none focus:border-[#4f46e5]"
                  />
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setMobileFiltersOpen((v) => !v)}
                    className="lg:hidden inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#f8f6f1] border border-[#e7e3d9] text-xs font-semibold text-[#14151c]"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5 text-[#4f46e5]" />
                    <span>{isVi ? 'Bộ lọc' : 'Filters'}</span>
                    {activeFilterCount > 0 && (
                      <span className="px-1.5 py-0.2 rounded-full bg-[#4f46e5] text-white text-[10px]">
                        {activeFilterCount}
                      </span>
                    )}
                  </button>

                  <select
                    aria-label="Sort songs"
                    value={sortBy}
                    onChange={(e) => {
                      setSortBy(e.target.value as SortKey);
                      setPage(1);
                    }}
                    className="rounded-full bg-[#f8f6f1] border border-[#e7e3d9] px-3 py-2 text-xs font-semibold text-[#14151c]"
                  >
                    {activeTab === 'my' && (
                      <option value="newest">{isVi ? 'Sắp xếp: Mới nhất' : 'Sort: Newest'}</option>
                    )}
                    {activeTab === 'catalog' && (
                      <option value="newest">{isVi ? 'Sắp xếp: Đề xuất' : 'Sort: Featured'}</option>
                    )}
                    <option value="grade-asc">{isVi ? 'Cấp độ: Dễ → Khó' : 'Grade: Easy → Hard'}</option>
                    <option value="grade-desc">{isVi ? 'Cấp độ: Khó → Dễ' : 'Grade: Hard → Easy'}</option>
                    <option value="title-asc">{isVi ? 'Tên: A → Z' : 'Title: A → Z'}</option>
                    <option value="dur-asc">{isVi ? 'Thời lượng: Ngắn → Dài' : 'Duration: Short → Long'}</option>
                    {activeTab === 'my' && (
                      <option value="bpm-asc">{isVi ? 'Tốc độ: BPM ↑' : 'Tempo: BPM ↑'}</option>
                    )}
                  </select>
                </div>
              </div>

              {/* Active Filter Chips + Count */}
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="font-mono text-[#888d9c] mr-1">
                  {totalItems.toLocaleString()} {isVi ? 'bản nhạc' : 'scores'}
                </span>

                {selectedDifficulties.map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => {
                      setSelectedDifficulties((prev) => prev.filter((x) => x !== d));
                      setPage(1);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#eceefe] text-[#4f46e5] font-semibold"
                  >
                    {isVi ? DIFF_BADGE[d].labelVi : DIFF_BADGE[d].labelEn}
                    <X className="w-3 h-3" />
                  </button>
                ))}

                {selectedGenres.map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => {
                      setSelectedGenres((prev) => prev.filter((x) => x !== g));
                      setPage(1);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#eceefe] text-[#4f46e5] font-semibold"
                  >
                    {g}
                    <X className="w-3 h-3" />
                  </button>
                ))}

                {selectedFormats.map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => {
                      setSelectedFormats((prev) => prev.filter((x) => x !== f));
                      setPage(1);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#eceefe] text-[#4f46e5] font-semibold uppercase"
                  >
                    {f}
                    <X className="w-3 h-3" />
                  </button>
                ))}

                {gradeFilter !== 'all' && (
                  <button
                    type="button"
                    onClick={() => {
                      setGradeFilter('all');
                      setPage(1);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#eceefe] text-[#4f46e5] font-semibold"
                  >
                    {gradeFilter}
                    <X className="w-3 h-3" />
                  </button>
                )}

                {keyFilter !== 'all' && (
                  <button
                    type="button"
                    onClick={() => {
                      setKeyFilter('all');
                      setPage(1);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#eceefe] text-[#4f46e5] font-semibold"
                  >
                    {keyFilter}
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>

            {/* Mobile Filter Bottom Sheet Modal */}
            {mobileFiltersOpen && (
              <div className="lg:hidden fixed inset-0 z-50 flex flex-col justify-end bg-black/50 backdrop-blur-[1px]">
                <div className="bg-[#f8f6f1] rounded-t-3xl max-h-[85dvh] flex flex-col overflow-hidden shadow-2xl border-t border-[#e7e3d9]">
                  <div className="flex items-center justify-between px-4 py-3 bg-white border-b border-[#e7e3d9]">
                    <span className="font-bold text-sm text-[#14151c]">
                      {isVi ? 'Bộ lọc thư viện' : 'Filter Scores'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setMobileFiltersOpen(false)}
                      className="w-8 h-8 flex items-center justify-center rounded-full bg-[#f3f0e8] text-[#14151c]"
                      aria-label="Close filters"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="flex-1 overflow-y-auto p-3">{renderFilterSidebar()}</div>
                  <div className="p-3 bg-white border-t border-[#e7e3d9] safe-bottom">
                    <button
                      type="button"
                      onClick={() => setMobileFiltersOpen(false)}
                      className="w-full py-3 rounded-full bg-[#14151c] text-white text-sm font-bold shadow-md"
                    >
                      {isVi
                        ? `Xem ${totalItems.toLocaleString()} bản nhạc`
                        : `Show ${totalItems.toLocaleString()} scores`}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* MY LIBRARY GRID */}
            {activeTab === 'my' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 lg:gap-3.5">
                {pagedMySongs.map((s) => {
                  const active = s.id === currentSongId;
                  const diff = s.difficulty ?? 'beginner';
                  const badge = DIFF_BADGE[diff];
                  return (
                    <div
                      key={s.id}
                      className={`paper-card rounded-xl lg:rounded-2xl p-3 lg:p-4 flex flex-col justify-between gap-2 lg:gap-3 transition ${
                        active ? 'ring-2 ring-[#4f46e5]' : 'hover:border-[#b9b2a4]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${badge.cls}`}>
                              {isVi ? badge.labelVi : badge.labelEn} · {s.grade ?? 'Grade 1'}
                            </span>
                            <span className="px-2 py-0.5 rounded-full bg-[#f3f0e8] text-[#4a4f5e] text-[10px] font-semibold">
                              {s.genre}
                            </span>
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#f3f0e8] text-[#4a4f5e] text-[10px] font-bold uppercase">
                              <FileText className="w-2.5 h-2.5" />
                              {s.sourceFormat}
                            </span>
                            {s.detectedKey && (
                              <span className="px-2 py-0.5 rounded-full bg-[#f3f0e8] text-[#4a4f5e] text-[10px] font-semibold">
                                {s.detectedKey.label}
                              </span>
                            )}
                          </div>
                          <h3 className="font-bold text-base text-[#14151c] truncate mt-1.5">
                            {s.title}
                          </h3>
                          <div className="text-xs text-[#4a4f5e] mt-0.5 flex flex-wrap items-center gap-2">
                            {formatDuration(s.durationSec) && (
                              <>
                                <span className="inline-flex items-center gap-1 font-mono font-semibold text-[#14151c]">
                                  <Clock className="w-3 h-3 text-[#4f46e5]" />
                                  {formatDuration(s.durationSec)}
                                </span>
                                <span>·</span>
                              </>
                            )}
                            <span>
                              {s.measures.length} {isVi ? 'ô nhịp' : 'bars'}
                            </span>
                            <span>·</span>
                            <span className="font-mono">{Math.round(s.defaultBpm)} BPM</span>
                            <span>·</span>
                            <span>
                              {s.notes.length} {isVi ? 'nốt' : 'notes'}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleHeartClick(s.id)}
                            aria-label={
                              favSet.has(s.id)
                                ? `Remove ${s.title} from favorites`
                                : `Add ${s.title} to favorites`
                            }
                            className={`p-1.5 rounded-lg transition ${
                              favSet.has(s.id)
                                ? 'text-rose-600 bg-rose-50 hover:bg-rose-100'
                                : 'text-[#888d9c] hover:text-rose-500 hover:bg-rose-50'
                            }`}
                          >
                            <Heart className={`w-4 h-4 ${favSet.has(s.id) ? 'fill-current' : ''}`} />
                          </button>

                          {songs.length > 1 && (
                            <button
                              type="button"
                              onClick={() => void onDeleteSong(s.id)}
                              aria-label={`Delete ${s.title}`}
                              className="p-1.5 rounded-lg text-[#888d9c] hover:text-[#d4545a] hover:bg-[#fbe6e7]"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#e7e3d9]">
                        <button
                          type="button"
                          onClick={() => onArrangeSong(s)}
                          className="px-3 py-1.5 rounded-full bg-[#eceefe] hover:bg-[#dfe2fd] text-[#4f46e5] text-xs font-semibold inline-flex items-center gap-1.5 transition"
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                          {isVi ? 'Đệm Hát' : 'Arrange'}
                        </button>

                        <button
                          type="button"
                          onClick={() => onSelectSong(s)}
                          className="px-4 py-1.5 rounded-full bg-[#14151c] hover:bg-[#2a2d3d] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition"
                        >
                          <Play className="w-3.5 h-3.5 fill-current" />
                          {isVi ? 'Tập ngay' : 'Practice'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* PUBLIC DOMAIN CATALOG GRID */}
            {activeTab === 'catalog' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 lg:gap-3.5">
                {pagedCatalog.map((entry) => {
                  const badge = DIFF_BADGE[entry.difficulty];
                  const isDownloading = downloadingId === entry.id;
                  const alreadySaved = savedIds.has(entry.id);
                  return (
                    <div
                      key={entry.id}
                      className="paper-card rounded-xl lg:rounded-2xl p-3 lg:p-4 flex flex-col justify-between gap-2 lg:gap-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${badge.cls}`}>
                              {isVi ? badge.labelVi : badge.labelEn} · {entry.grade}
                            </span>
                            <span className="px-2 py-0.5 rounded-full bg-[#f3f0e8] text-[#4a4f5e] text-[10px] font-semibold">
                              {entry.genre}
                            </span>
                            <span className="px-2 py-0.5 rounded-full bg-[#f3f0e8] text-[#4a4f5e] text-[10px] font-semibold">
                              {entry.keyLabel}
                            </span>
                          </div>
                          <h3 className="font-bold text-base text-[#14151c] leading-snug pt-0.5">
                            {entry.title}
                          </h3>
                          <div className="text-xs text-[#4a4f5e] flex flex-wrap items-center gap-1.5">
                            <span className="truncate">{entry.composer}</span>
                            <span>·</span>
                            <span className="font-mono uppercase text-[10px]">
                              {entry.format === 'mid' ? 'MIDI' : 'MusicXML'}
                            </span>
                            {formatDuration(entry.durationSec) && (
                              <>
                                <span>·</span>
                                <span className="inline-flex items-center gap-1 font-mono font-semibold text-[#14151c]">
                                  <Clock className="w-3 h-3 text-[#4f46e5]" />
                                  {formatDuration(entry.durationSec)}
                                </span>
                              </>
                            )}
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleHeartClick(entry.id)}
                          aria-label={
                            favSet.has(entry.id)
                              ? `Remove ${entry.title} from favorites`
                              : `Add ${entry.title} to favorites`
                          }
                          className={`p-1.5 rounded-lg shrink-0 transition ${
                            favSet.has(entry.id)
                              ? 'text-rose-600 bg-rose-50 hover:bg-rose-100'
                              : 'text-[#888d9c] hover:text-rose-500 hover:bg-rose-50'
                          }`}
                        >
                          <Heart className={`w-4 h-4 ${favSet.has(entry.id) ? 'fill-current' : ''}`} />
                        </button>
                      </div>

                      <div className="flex items-center justify-between pt-2 border-t border-[#e7e3d9]">
                        <span className="text-[11px] text-[#2f9e6c] font-semibold">
                          {alreadySaved || entry.bundled
                            ? isVi
                              ? '✓ Sẵn có Offline'
                              : '✓ Built-in Offline'
                            : isVi
                              ? 'Miễn phí · Public Domain'
                              : 'Free · Public Domain'}
                        </span>
                        <button
                          type="button"
                          disabled={Boolean(downloadingId)}
                          onClick={() => void handleOpenCatalogEntry(entry)}
                          className="px-4 py-1.5 rounded-full bg-[#14151c] hover:bg-[#2a2d3d] disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition"
                        >
                          {isDownloading ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Play className="w-3.5 h-3.5 fill-current" />
                          )}
                          {isDownloading
                            ? isVi
                              ? 'Đang mở...'
                              : 'Opening...'
                            : isVi
                              ? 'Tập ngay'
                              : 'Practice'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* FAVORITES UNIFIED GRID */}
            {activeTab === 'favorites' && pagedFavorites.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {pagedFavorites.map((item) => {
                  if (item.kind === 'my') {
                    const s = item.song;
                    const active = s.id === currentSongId;
                    const diff = s.difficulty ?? 'beginner';
                    const badge = DIFF_BADGE[diff];
                    return (
                      <div
                        key={s.id}
                        className={`paper-card rounded-2xl p-4 flex flex-col justify-between gap-3 transition ${
                          active ? 'ring-2 ring-[#4f46e5]' : 'hover:border-[#b9b2a4]'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${badge.cls}`}>
                                {isVi ? badge.labelVi : badge.labelEn} · {s.grade ?? 'Grade 1'}
                              </span>
                              <span className="px-2 py-0.5 rounded-full bg-[#f3f0e8] text-[#4a4f5e] text-[10px] font-semibold">
                                {s.genre}
                              </span>
                              {s.detectedKey && (
                                <span className="px-2 py-0.5 rounded-full bg-[#f3f0e8] text-[#4a4f5e] text-[10px] font-semibold">
                                  {s.detectedKey.label}
                                </span>
                              )}
                            </div>
                            <h3 className="font-bold text-base text-[#14151c] truncate mt-1.5">
                              {s.title}
                            </h3>
                            <div className="text-xs text-[#4a4f5e] mt-0.5 flex flex-wrap items-center gap-2">
                              {formatDuration(s.durationSec) && (
                                <>
                                  <span className="inline-flex items-center gap-1 font-mono font-semibold text-[#14151c]">
                                    <Clock className="w-3 h-3 text-[#4f46e5]" />
                                    {formatDuration(s.durationSec)}
                                  </span>
                                  <span>·</span>
                                </>
                              )}
                              <span>
                                {s.measures.length} {isVi ? 'ô nhịp' : 'bars'}
                              </span>
                              <span>·</span>
                              <span className="font-mono">{Math.round(s.defaultBpm)} BPM</span>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => handleHeartClick(s.id)}
                            aria-label={`Remove ${s.title} from favorites`}
                            className="p-1.5 rounded-lg text-rose-600 bg-rose-50 hover:bg-rose-100 shrink-0 transition"
                          >
                            <Heart className="w-4 h-4 fill-current" />
                          </button>
                        </div>

                        <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#e7e3d9]">
                          <button
                            type="button"
                            onClick={() => onArrangeSong(s)}
                            className="px-3 py-1.5 rounded-full bg-[#eceefe] hover:bg-[#dfe2fd] text-[#4f46e5] text-xs font-semibold inline-flex items-center gap-1.5 transition"
                          >
                            <Sparkles className="w-3.5 h-3.5" />
                            {isVi ? 'Đệm Hát' : 'Arrange'}
                          </button>

                          <button
                            type="button"
                            onClick={() => onSelectSong(s)}
                            className="px-4 py-1.5 rounded-full bg-[#14151c] hover:bg-[#2a2d3d] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition"
                          >
                            <Play className="w-3.5 h-3.5 fill-current" />
                            {isVi ? 'Tập ngay' : 'Practice'}
                          </button>
                        </div>
                      </div>
                    );
                  }

                  const entry = item.entry;
                  const badge = DIFF_BADGE[entry.difficulty];
                  const isDownloading = downloadingId === entry.id;
                  return (
                    <div
                      key={entry.id}
                      className="paper-card rounded-2xl p-4 flex flex-col justify-between gap-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${badge.cls}`}>
                              {isVi ? badge.labelVi : badge.labelEn} · {entry.grade}
                            </span>
                            <span className="px-2 py-0.5 rounded-full bg-[#f3f0e8] text-[#4a4f5e] text-[10px] font-semibold">
                              {entry.genre}
                            </span>
                            <span className="px-2 py-0.5 rounded-full bg-[#f3f0e8] text-[#4a4f5e] text-[10px] font-semibold">
                              {entry.keyLabel}
                            </span>
                          </div>
                          <h3 className="font-bold text-base text-[#14151c] leading-snug pt-0.5">
                            {entry.title}
                          </h3>
                          <div className="text-xs text-[#4a4f5e] flex flex-wrap items-center gap-1.5">
                            <span className="truncate">{entry.composer}</span>
                            <span>·</span>
                            <span className="font-mono uppercase text-[10px]">
                              {entry.format === 'mid' ? 'MIDI' : 'MusicXML'}
                            </span>
                            {formatDuration(entry.durationSec) && (
                              <>
                                <span>·</span>
                                <span className="inline-flex items-center gap-1 font-mono font-semibold text-[#14151c]">
                                  <Clock className="w-3 h-3 text-[#4f46e5]" />
                                  {formatDuration(entry.durationSec)}
                                </span>
                              </>
                            )}
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleHeartClick(entry.id)}
                          aria-label={`Remove ${entry.title} from favorites`}
                          className="p-1.5 rounded-lg text-rose-600 bg-rose-50 hover:bg-rose-100 shrink-0 transition"
                        >
                          <Heart className="w-4 h-4 fill-current" />
                        </button>
                      </div>

                      <div className="flex items-center justify-between pt-2 border-t border-[#e7e3d9]">
                        <span className="text-[11px] text-[#2f9e6c] font-semibold">
                          {isVi ? '✓ Sẵn có Offline' : '✓ Built-in Offline'}
                        </span>
                        <button
                          type="button"
                          disabled={Boolean(downloadingId)}
                          onClick={() => void handleOpenCatalogEntry(entry)}
                          className="px-4 py-1.5 rounded-full bg-[#14151c] hover:bg-[#2a2d3d] disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition"
                        >
                          {isDownloading ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Play className="w-3.5 h-3.5 fill-current" />
                          )}
                          {isDownloading
                            ? isVi
                              ? 'Đang mở...'
                              : 'Opening...'
                            : isVi
                              ? 'Tập ngay'
                              : 'Practice'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Empty State */}
            {totalItems === 0 && (
              <div className="paper-card rounded-2xl p-8 text-center space-y-2">
                {activeTab === 'favorites' && !hasActiveFilters ? (
                  <>
                    <Heart className="w-8 h-8 text-rose-400 mx-auto" />
                    <div className="font-semibold text-sm text-[#14151c]">
                      {isVi ? 'Chưa có bản nhạc yêu thích nào' : 'No favorite scores yet'}
                    </div>
                    <p className="text-xs text-[#4a4f5e] max-w-md mx-auto">
                      {isVi
                        ? 'Nhấn biểu tượng trái tim ♥ ở góc phải bất kỳ bản nhạc nào trong Thư viện của tôi hoặc Kho 10.521 bài Offline để lưu vào đây.'
                        : 'Tap the ♥ heart icon on any score in My Library or the 10,521-song Public Domain catalog to save it here.'}
                    </p>
                  </>
                ) : (
                  <>
                    <Music className="w-8 h-8 text-[#888d9c] mx-auto" />
                    <div className="font-semibold text-sm text-[#14151c]">
                      {isVi
                        ? 'Không tìm thấy bản nhạc phù hợp với bộ lọc'
                        : 'No scores match your filters'}
                    </div>
                    {hasActiveFilters && (
                      <button
                        type="button"
                        onClick={resetFilters}
                        className="px-3.5 py-1.5 rounded-full bg-[#eceefe] text-[#4f46e5] text-xs font-semibold"
                      >
                        {isVi ? 'Xóa toàn bộ bộ lọc' : 'Clear all filters'}
                      </button>
                    )}
                  </>
                )}
              </div>
            )}

            {/* Pagination Controls */}
            {totalPages > 1 && (
              <div className="flex items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="px-3.5 py-1.5 rounded-full paper-card text-xs font-semibold text-[#14151c] disabled:opacity-40 inline-flex items-center gap-1"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  {isVi ? 'Trang trước' : 'Previous'}
                </button>
                <span className="text-xs font-mono font-semibold text-[#4a4f5e]">
                  {isVi ? 'Trang' : 'Page'} {safePage} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="px-3.5 py-1.5 rounded-full paper-card text-xs font-semibold text-[#14151c] disabled:opacity-40 inline-flex items-center gap-1"
                >
                  {isVi ? 'Trang sau' : 'Next'}
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ABC Notation Quick-Paste Modal */}
      {showAbcModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-3">
          <div className="w-full max-w-lg max-h-[88dvh] flex flex-col rounded-2xl bg-[#f8f6f1] text-[#14151c] border border-[#e7e3d9] shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 bg-white border-b border-[#e7e3d9]">
              <div>
                <h2 className="display-serif text-base font-bold text-[#14151c]">
                  {isVi ? 'Nhập nhanh ký âm ABC Notation' : 'Quick-Paste ABC Notation'}
                </h2>
                <p className="text-[11px] text-[#888d9c]">
                  {isVi
                    ? 'Hỗ trợ 2 tay (V:1 / V:2), hợp âm [CEG], khóa giọng & tự tính ngón 1–5'
                    : 'Supports 2 hands (V:1 / V:2), chords [CEG], key signatures & auto 1–5 fingering'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAbcModal(false)}
                aria-label={t(language, 'close')}
                className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-[#f3f0e8] text-[#4a4f5e]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3.5 space-y-2.5 overflow-y-auto flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-semibold text-[#4a4f5e]">
                  {isVi ? 'Mẫu nhanh:' : 'Presets:'}
                </span>
                {ABC_STARTER_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => {
                      setAbcDraft(preset.abc);
                      setAbcError(null);
                    }}
                    className="px-2.5 py-1 rounded-full bg-white hover:bg-[#eceefe] border border-[#e7e3d9] text-[11px] font-semibold text-[#4f46e5] transition"
                  >
                    {isVi ? preset.labelVi : preset.labelEn}
                  </button>
                ))}
              </div>

              <textarea
                value={abcDraft}
                onChange={(e) => {
                  setAbcDraft(e.target.value);
                  if (abcError) setAbcError(null);
                }}
                rows={10}
                spellCheck={false}
                aria-label="ABC Notation Input"
                placeholder={'X:1\nT:My Melody\nM:4/4\nL:1/4\nQ:1/4=120\nK:C\nC D E F | G A B c |]'}
                className="w-full rounded-xl bg-white border border-[#e7e3d9] p-3 font-mono text-xs text-[#14151c] focus:outline-none focus:ring-2 focus:ring-[#4f46e5]/40 resize-y"
              />

              {abcError && (
                <div className="flex items-center gap-1.5 text-xs font-semibold text-rose-600 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{abcError}</span>
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 px-4 py-3 bg-white border-t border-[#e7e3d9]">
              <button
                type="button"
                onClick={() => setShowAbcModal(false)}
                className="px-3.5 py-1.5 rounded-full bg-[#f3f0e8] text-xs font-semibold text-[#4a4f5e]"
              >
                {t(language, 'cancel')}
              </button>
              <button
                type="button"
                onClick={async () => {
                  try {
                    const parsed = parseAbcNotation(abcDraft);
                    const enriched = enrichSongMetadata(parsed);
                    await onImportSong(enriched);
                    setShowAbcModal(false);
                    setSuccessMsg(
                      isVi
                        ? `Đã thêm "${enriched.title}" (${enriched.notes.length} nốt) từ ABC Notation.`
                        : `Imported "${enriched.title}" (${enriched.notes.length} notes) from ABC Notation.`,
                    );
                    onSelectSong(enriched);
                  } catch (err) {
                    setAbcError(err instanceof Error ? err.message : String(err));
                  }
                }}
                className="px-4 py-1.5 rounded-full bg-[#4f46e5] hover:bg-[#4338ca] text-xs font-bold text-white inline-flex items-center gap-1.5 shadow-sm transition"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>{isVi ? 'Tạo & Tập ngay' : 'Parse & Play'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
