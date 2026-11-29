export interface DailyPracticeMap {
  /** YYYY-MM-DD -> practiced seconds */
  [dateIso: string]: number;
}

export interface PracticeStats {
  dailySeconds: DailyPracticeMap;
  totalSeconds: number;
  totalNotesPlayed: number;
}

const STATS_KEY = 'pw-practice-stats';
const FAVORITES_KEY = 'pw-favorite-songs';

export function formatLocalDateIso(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function loadPracticeStats(): PracticeStats {
  try {
    const raw = localStorage.getItem(STATS_KEY);
    if (!raw) return { dailySeconds: {}, totalSeconds: 0, totalNotesPlayed: 0 };
    const parsed = JSON.parse(raw) as Partial<PracticeStats>;
    return {
      dailySeconds: parsed.dailySeconds && typeof parsed.dailySeconds === 'object' ? parsed.dailySeconds : {},
      totalSeconds: Number(parsed.totalSeconds) || 0,
      totalNotesPlayed: Number(parsed.totalNotesPlayed) || 0,
    };
  } catch {
    return { dailySeconds: {}, totalSeconds: 0, totalNotesPlayed: 0 };
  }
}

export function recordPracticeDelta(addSeconds: number, addNotes = 0, now = new Date()): PracticeStats {
  const cur = loadPracticeStats();
  const safeSec = Math.max(0, addSeconds);
  const safeNotes = Math.max(0, Math.round(addNotes));
  if (safeSec === 0 && safeNotes === 0) return cur;

  const today = formatLocalDateIso(now);
  const nextDaily = { ...cur.dailySeconds };
  if (safeSec > 0) {
    nextDaily[today] = Math.round(((nextDaily[today] ?? 0) + safeSec) * 10) / 10;
  }

  // Keep only the most recent 90 days to keep localStorage tiny
  const keys = Object.keys(nextDaily).sort();
  if (keys.length > 90) {
    for (const oldKey of keys.slice(0, keys.length - 90)) {
      delete nextDaily[oldKey];
    }
  }

  const next: PracticeStats = {
    dailySeconds: nextDaily,
    totalSeconds: Math.round((cur.totalSeconds + safeSec) * 10) / 10,
    totalNotesPlayed: cur.totalNotesPlayed + safeNotes,
  };

  try {
    localStorage.setItem(STATS_KEY, JSON.stringify(next));
  } catch {
    // ignore quota errors
  }
  return next;
}

/**
 * Computes consecutive daily streak up to `now` (counts today if practiced >= 10s,
 * or keeps yesterday's active streak alive until the day ends).
 */
export function computeStreakDays(stats: PracticeStats, now = new Date()): number {
  let streak = 0;
  const cursor = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const todayKey = formatLocalDateIso(cursor);

  if ((stats.dailySeconds[todayKey] ?? 0) < 10) {
    // Check starting from yesterday so user doesn't lose streak before practicing today
    cursor.setDate(cursor.getDate() - 1);
  }

  for (let i = 0; i < 365; i++) {
    const k = formatLocalDateIso(cursor);
    if ((stats.dailySeconds[k] ?? 0) >= 10) {
      streak++;
      cursor.setDate(cursor.getDate() - 1);
    } else {
      break;
    }
  }
  return streak;
}

export function getLast7DaysActivity(
  stats: PracticeStats,
  now = new Date(),
): Array<{ dateIso: string; dayShortEn: string; dayShortVi: string; minutes: number; isToday: boolean }> {
  const enDays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const viDays = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
  const out: Array<{
    dateIso: string;
    dayShortEn: string;
    dayShortVi: string;
    minutes: number;
    isToday: boolean;
  }> = [];

  for (let offset = 6; offset >= 0; offset--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset);
    const iso = formatLocalDateIso(d);
    const sec = stats.dailySeconds[iso] ?? 0;
    const dow = d.getDay();
    out.push({
      dateIso: iso,
      dayShortEn: enDays[dow],
      dayShortVi: viDays[dow],
      minutes: sec > 0 ? Math.max(1, Math.round(sec / 60)) : 0,
      isToday: offset === 0,
    });
  }
  return out;
}

export function loadFavoriteIds(): string[] {
  try {
    const raw = localStorage.getItem(FAVORITES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function toggleFavoriteId(songId: string): string[] {
  const cur = loadFavoriteIds();
  const next = cur.includes(songId) ? cur.filter((id) => id !== songId) : [songId, ...cur];
  try {
    localStorage.setItem(FAVORITES_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}
