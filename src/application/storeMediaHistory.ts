import type { Dimension } from '../domain/types';
import type { EnhancedBookShelfItem } from '../domain/libraryEngine';
import type { ComicWatchRecord } from '../infrastructure/bookSource/comicWatchHistory';
import type { VideoWatchRecord } from '../infrastructure/video/videoWatchHistory';
import { getNativePrefsStorage } from '../infrastructure/storage/nativePrefsStorage';
import type { PersistedBookReadingProgress } from '../state/useAppStore';

export type StoreHistoryKind = 'book' | 'comic' | 'video' | 'drama';
export type StoreHistoryFilter = 'all' | StoreHistoryKind;
export type StoreHistoryDayGroup = 'today' | 'yesterday' | 'earlier';

export interface StoreMediaHistoryBookTarget {
  bookId: string;
  chapterIndex: number;
  chapterTitle: string;
  cardId: string | null;
}

export interface StoreMediaHistoryItem {
  id: string;
  kind: StoreHistoryKind;
  title: string;
  progressText: string;
  shortProgressText: string;
  progressPercent: number;
  updatedAtMs: number;
  sourceName: string;
  coverUri: string | null;
  bookCoverMeta?: {
    dimension?: Dimension;
    coverColor?: string;
    coverAccent?: string;
  };
  bookTarget?: StoreMediaHistoryBookTarget;
  comicRecord?: ComicWatchRecord;
  videoRecord?: VideoWatchRecord;
}

export interface StoreHistoryDaySection {
  key: StoreHistoryDayGroup;
  label: string;
  items: StoreMediaHistoryItem[];
}

export interface BuildUnifiedStoreHistoryParams {
  bookShelf: readonly EnhancedBookShelfItem[];
  readingProgressByBook: Readonly<Record<string, PersistedBookReadingProgress>>;
  bookHiddenMap?: Readonly<Record<string, number>>;
  comicWatchHistory: readonly ComicWatchRecord[];
  comicSources: ReadonlyArray<{ id: string; name: string }>;
  videoWatchHistory: readonly VideoWatchRecord[];
  videoSources: ReadonlyArray<{ id: string; name: string; adult?: boolean }>;
  activeVideoSourceId: string | null;
  dramaSources?: ReadonlyArray<{ id: string; name: string; adult?: boolean }>;
  activeDramaSourceId?: string | null;
}

const BOOK_HISTORY_HIDDEN_STORAGE_KEY = 'lumitalk.book.readHistoryHidden.v1';
// 空字符串不是有效图书 ID，作为同一份 v1 映射中的全局清空时间，兼容旧版逐本记录。
const CLEARED_THROUGH = '';

let bookHiddenMemoryStore: Record<string, number> = {};

function getHiddenStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null {
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis) {
      const storage = globalThis.localStorage;
      if (storage && typeof storage.getItem === 'function' && typeof storage.setItem === 'function') {
        return storage;
      }
    }
  } catch {
    // Access to browser storage can throw in private or restricted contexts.
  }
  return getNativePrefsStorage();
}

function sanitizeHiddenMap(raw: unknown): Record<string, number> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const key = k.trim();
    if (!key && k !== CLEARED_THROUGH) continue;
    if (typeof v === 'number' && Number.isFinite(v) && v > 0) {
      out[key] = v;
    }
  }
  return out;
}

function persistHiddenMap(map: Record<string, number>): Record<string, number> {
  const clean = sanitizeHiddenMap(map);
  bookHiddenMemoryStore = { ...clean };
  const storage = getHiddenStorage();
  if (storage) {
    try {
      storage.setItem(BOOK_HISTORY_HIDDEN_STORAGE_KEY, JSON.stringify(clean));
    } catch {
      // Ignore storage write failures; memory cache remains consistent.
    }
  }
  return { ...clean };
}

/**
 * 读取被用户从「历史」中隐藏的图书时间戳映射。
 * 只隐藏历史视图条目，绝不破坏用户已读章节、书签或学习统计；
 * 用户再次阅读该书生成更新的 updatedAt 后会自动重新出现在历史顶部。
 */
export function loadBookHistoryHiddenMap(): Record<string, number> {
  const storage = getHiddenStorage();
  if (storage) {
    try {
      const raw = storage.getItem(BOOK_HISTORY_HIDDEN_STORAGE_KEY);
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        const clean = sanitizeHiddenMap(parsed);
        bookHiddenMemoryStore = { ...clean };
        return { ...clean };
      }
      bookHiddenMemoryStore = {};
      return {};
    } catch {
      // Fall through to in-memory copy.
    }
  }
  return { ...bookHiddenMemoryStore };
}

export function hideBookFromHistory(bookId: string, updatedAtMs: number): Record<string, number> {
  const cleanId = bookId.trim();
  if (!cleanId) return loadBookHistoryHiddenMap();
  const current = loadBookHistoryHiddenMap();
  const safeTs = Number.isFinite(updatedAtMs) && updatedAtMs > 0 ? updatedAtMs : Date.now();
  current[cleanId] = Math.max(current[cleanId] ?? 0, safeTs);
  return persistHiddenMap(current);
}

export function hideBooksFromHistory(
  entries: ReadonlyArray<{ bookId: string; updatedAtMs: number }>
): Record<string, number> {
  if (entries.length === 0) return loadBookHistoryHiddenMap();
  const current = loadBookHistoryHiddenMap();
  for (const item of entries) {
    const cleanId = item.bookId.trim();
    if (!cleanId) continue;
    const safeTs =
      Number.isFinite(item.updatedAtMs) && item.updatedAtMs > 0 ? item.updatedAtMs : Date.now();
    current[cleanId] = Math.max(current[cleanId] ?? 0, safeTs);
  }
  return persistHiddenMap(current);
}

/** 清空当前图书历史只需一个截止时间。时钟回拨或导入造成的未来时间戳按书单独隐藏。 */
export function clearBookHistory(
  entries: ReadonlyArray<{ bookId: string; updatedAtMs: number }>,
  now = Date.now(),
): Record<string, number> {
  const current = loadBookHistoryHiddenMap();
  const cutoff = Math.max(current[CLEARED_THROUGH] ?? 0, now);
  const next: Record<string, number> = { [CLEARED_THROUGH]: cutoff };
  for (const [id, time] of Object.entries(current)) {
    if (time > cutoff) next[id] = time;
  }
  for (const { bookId, updatedAtMs } of entries) {
    const id = bookId.trim();
    if (id && updatedAtMs > cutoff) next[id] = Math.max(next[id] ?? 0, updatedAtMs);
  }
  return persistHiddenMap(next);
}

export function resetBookHistoryHiddenMap(): void {
  bookHiddenMemoryStore = {};
  const storage = getHiddenStorage();
  if (storage) {
    try {
      storage.removeItem(BOOK_HISTORY_HIDDEN_STORAGE_KEY);
    } catch {
      // Ignore storage removal errors.
    }
  }
}

export function formatVideoClock(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function getLocalDayStartMs(ts: number): number {
  const d = new Date(ts);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

export function classifyHistoryDayGroup(
  updatedAtMs: number,
  nowMs = Date.now()
): StoreHistoryDayGroup {
  if (!Number.isFinite(updatedAtMs) || updatedAtMs <= 0) return 'earlier';
  const todayStart = getLocalDayStartMs(nowMs);
  const itemDayStart = getLocalDayStartMs(updatedAtMs);
  if (itemDayStart >= todayStart) return 'today';
  const yesterdayStart = getLocalDayStartMs(todayStart - 12 * 60 * 60 * 1000);
  if (itemDayStart >= yesterdayStart) return 'yesterday';
  return 'earlier';
}

export function formatRelativeHistoryTime(
  updatedAtMs: number,
  nowMs = Date.now()
): string {
  if (!Number.isFinite(updatedAtMs) || updatedAtMs <= 0) return '更早';
  const diffMs = nowMs - updatedAtMs;
  if (diffMs < 60_000) return '刚刚';
  if (diffMs < 3_600_000) return `${Math.max(1, Math.floor(diffMs / 60_000))} 分钟前`;
  const dayGroup = classifyHistoryDayGroup(updatedAtMs, nowMs);
  if (dayGroup === 'today') {
    return `${Math.max(1, Math.floor(diffMs / 3_600_000))} 小时前`;
  }
  if (dayGroup === 'yesterday') return '昨天';
  const d = new Date(updatedAtMs);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

const DAY_GROUP_LABELS: Record<StoreHistoryDayGroup, string> = {
  today: '今天',
  yesterday: '昨天',
  earlier: '更早',
};

export function groupStoreHistoryByDay(
  items: readonly StoreMediaHistoryItem[],
  nowMs = Date.now()
): StoreHistoryDaySection[] {
  const buckets: Record<StoreHistoryDayGroup, StoreMediaHistoryItem[]> = {
    today: [],
    yesterday: [],
    earlier: [],
  };
  for (const item of items) {
    buckets[classifyHistoryDayGroup(item.updatedAtMs, nowMs)].push(item);
  }
  const order: readonly StoreHistoryDayGroup[] = ['today', 'yesterday', 'earlier'];
  const sections: StoreHistoryDaySection[] = [];
  for (const key of order) {
    if (buckets[key].length > 0) {
      sections.push({
        key,
        label: DAY_GROUP_LABELS[key],
        items: buckets[key],
      });
    }
  }
  return sections;
}

export function buildUnifiedStoreHistory(
  params: BuildUnifiedStoreHistoryParams
): StoreMediaHistoryItem[] {
  const {
    bookShelf,
    readingProgressByBook,
    bookHiddenMap,
    comicWatchHistory,
    comicSources,
    videoWatchHistory,
    videoSources,
    activeVideoSourceId,
    dramaSources = [],
    activeDramaSourceId = null,
  } = params;

  const result: StoreMediaHistoryItem[] = [];

  // 1) 图书阅读历史
  const bookById = new Map(bookShelf.map((b) => [b.id, b]));
  for (const entry of Object.values(readingProgressByBook)) {
    const book = bookById.get(entry.bookId);
    if (!book) continue;
    const hasRealPosition =
      Boolean(entry.cardId) ||
      entry.chapterIndex > 0 ||
      Boolean(entry.chapterTitle?.trim()) ||
      entry.completedCardIds.length > 0;
    if (!hasRealPosition) continue;
    const parsedTs = Date.parse(entry.updatedAt || '');
    const updatedAtMs = Number.isFinite(parsedTs) ? parsedTs : 0;
    if (updatedAtMs <= 0) continue;
    if (Math.max(bookHiddenMap?.[CLEARED_THROUGH] ?? 0, bookHiddenMap?.[book.id] ?? 0) >= updatedAtMs) continue;

    const rawChapterTitle = entry.chapterTitle?.trim() ?? '';
    const chapterLabel =
      rawChapterTitle && rawChapterTitle !== book.title.trim()
        ? rawChapterTitle
        : `第 ${Math.max(1, entry.chapterIndex)} 章`;
    // 章号从 1 开始且可能不连续。所在章节不能代表已读比例。
    const progressPercent = Number.isFinite(book.readProgressPercent)
      ? Math.max(0, Math.min(100, Math.round(book.readProgressPercent)))
      : 0;
    const progressText =
      progressPercent > 0 ? `${chapterLabel} · ${progressPercent}%` : chapterLabel;

    result.push({
      id: `book::${book.id}`,
      kind: 'book',
      title: book.title,
      progressText,
      shortProgressText: progressText,
      progressPercent,
      updatedAtMs,
      sourceName: book.author?.trim() || '我的书架',
      coverUri: book.coverUri ?? null,
      bookCoverMeta: {
        dimension: book.dimension,
        coverColor: book.coverColor,
        coverAccent: book.coverAccent,
      },
      bookTarget: {
        bookId: book.id,
        chapterIndex: Math.max(0, entry.chapterIndex),
        chapterTitle: chapterLabel,
        cardId: entry.cardId?.trim() || null,
      },
    });
  }

  // 2) 漫画追漫/阅读历史（过滤仅收藏无阅读进度的条目）
  const comicSourceNameById = new Map(comicSources.map((s) => [s.id, s.name]));
  for (const rec of comicWatchHistory) {
    if (!rec.chapterId && rec.pageIndex === 0 && rec.totalPages === 0) continue;
    const chapterLabel = rec.chapterTitle?.trim() || `第 ${Math.max(0, rec.chapterIndex) + 1} 话`;
    const pageLabel =
      rec.totalPages > 0
        ? `第 ${Math.max(0, rec.pageIndex) + 1}/${rec.totalPages} 页`
        : `第 ${Math.max(0, rec.pageIndex) + 1} 页`;
    const progressPercent =
      rec.totalPages > 0
        ? Math.max(0, Math.min(100, Math.round(((Math.max(0, rec.pageIndex) + 1) / rec.totalPages) * 100)))
        : 0;
    const shortProgressText =
      rec.totalPages > 0
        ? `${chapterLabel} · ${Math.max(0, rec.pageIndex) + 1}/${rec.totalPages}`
        : `${chapterLabel} · ${pageLabel}`;

    result.push({
      id: `comic::${rec.key}`,
      kind: 'comic',
      title: rec.title,
      progressText: `${chapterLabel} · ${pageLabel}`,
      shortProgressText,
      progressPercent,
      updatedAtMs: rec.updatedAt,
      sourceName: comicSourceNameById.get(rec.sourceId) || '漫画源',
      coverUri: rec.coverUrl,
      comicRecord: rec,
    });
  }

  // 3) 影视与短剧观看历史（按来源归属严格区分，并执行分级隐私隔离）
  const videoSourceById = new Map(videoSources.map((s) => [s.id, s]));
  const dramaSourceById = new Map(dramaSources.map((s) => [s.id, s]));
  for (const rec of videoWatchHistory) {
    const dramaSrc = dramaSourceById.get(rec.sourceId);
    const isDramaRecord = Boolean(dramaSrc);
    const src = dramaSrc ?? videoSourceById.get(rec.sourceId);
    const currentChannelActiveSourceId = isDramaRecord ? activeDramaSourceId : activeVideoSourceId;
    if ((rec.rating === 'adult' || src?.adult) && rec.sourceId !== currentChannelActiveSourceId) {
      continue;
    }
    const episodeLabel = rec.episodeTitle?.trim() || `第 ${Math.max(0, rec.episodeIndex) + 1} 集`;
    const position = Math.max(0, Math.floor(rec.positionSec));
    const duration = Math.max(0, Math.floor(rec.durationSec));
    const progressPercent =
      duration > 0 ? Math.max(0, Math.min(100, Math.round((position / duration) * 100))) : 0;
    const progressText =
      position > 5
        ? duration > 0
          ? `${episodeLabel} · ${formatVideoClock(position)} / ${formatVideoClock(duration)}`
          : `${episodeLabel} · ${formatVideoClock(position)}`
        : episodeLabel;
    const shortProgressText =
      progressPercent > 0 ? `${episodeLabel} · ${progressPercent}%` : progressText;

    result.push({
      id: `${isDramaRecord ? 'drama' : 'video'}::${rec.key}`,
      kind: isDramaRecord ? 'drama' : 'video',
      title: rec.title,
      progressText,
      shortProgressText,
      progressPercent,
      updatedAtMs: rec.updatedAt,
      sourceName: src?.name || (isDramaRecord ? '短剧源' : '影视片源'),
      coverUri: rec.posterUrl,
      videoRecord: rec,
    });
  }

  return result.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
}
