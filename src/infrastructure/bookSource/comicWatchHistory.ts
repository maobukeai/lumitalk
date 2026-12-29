import { BOOK_SOURCE_PROTOCOLS, type BookSourceProtocol, type ComicReadingHint } from '../../domain/types';
import { getNativePrefsStorage } from '../storage/nativePrefsStorage';

export type ComicWatchRecord = {
  key: string;
  sourceId: string;
  bookId: string;
  title: string;
  author: string;
  coverUrl: string | null;
  chapterId: string;
  chapterTitle: string;
  chapterIndex: number;
  pageIndex: number;
  totalPages: number;
  followed: boolean;
  updatedAt: number;
  protocol?: BookSourceProtocol;
  comicReadingHint?: ComicReadingHint;
  downloadUrl?: string;
};

export type SaveComicWatchInput = Omit<ComicWatchRecord, 'key' | 'updatedAt' | 'followed'> & {
  followed?: boolean;
};

export interface ToggleComicFollowInput {
  sourceId: string;
  bookId: string;
  title: string;
  author: string;
  coverUrl?: string | null;
  protocol?: BookSourceProtocol;
  comicReadingHint?: ComicReadingHint;
  downloadUrl?: string;
}

const STORAGE_KEY = 'lumitalk.comic.watchHistory.v1';
const MAX_UNFOLLOWED_WATCH_RECORDS = 80;

const VALID_PROTOCOLS = new Set<BookSourceProtocol>(BOOK_SOURCE_PROTOCOLS);

const VALID_HINTS = new Set<ComicReadingHint>(['webtoon', 'manga_rtl', 'comic_ltr']);

const memoryStore = new Map<string, ComicWatchRecord>();

function makeWatchKey(sourceId: string, bookId: string): string {
  return `${sourceId.trim()}::${bookId.trim()}`;
}

function getWatchStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null {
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

function sanitizeNonNegInt(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : fallback;
}

function sanitizeProtocol(value: unknown): BookSourceProtocol | undefined {
  if (value === 'github_epub') return 'github_epub_tree';
  return typeof value === 'string' && VALID_PROTOCOLS.has(value as BookSourceProtocol)
    ? (value as BookSourceProtocol)
    : undefined;
}

function sanitizeHint(value: unknown): ComicReadingHint | undefined {
  return typeof value === 'string' && VALID_HINTS.has(value as ComicReadingHint)
    ? (value as ComicReadingHint)
    : undefined;
}

function parseStoredRecord(raw: unknown): ComicWatchRecord | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const sourceId = typeof obj.sourceId === 'string' ? obj.sourceId.trim() : '';
  const bookId = typeof obj.bookId === 'string' ? obj.bookId.trim() : '';
  const title = typeof obj.title === 'string' ? obj.title.trim() : '';
  if (!sourceId || !bookId || !title) return null;

  const key = makeWatchKey(sourceId, bookId);
  const protocol = sanitizeProtocol(obj.protocol);
  const comicReadingHint = sanitizeHint(obj.comicReadingHint);
  const downloadUrl =
    typeof obj.downloadUrl === 'string' && obj.downloadUrl.trim()
      ? obj.downloadUrl.trim()
      : undefined;

  return {
    key,
    sourceId,
    bookId,
    title,
    author: typeof obj.author === 'string' ? obj.author.trim() : '',
    coverUrl:
      typeof obj.coverUrl === 'string' && obj.coverUrl.trim()
        ? obj.coverUrl.trim()
        : null,
    chapterId: typeof obj.chapterId === 'string' ? obj.chapterId.trim() : '',
    chapterTitle: typeof obj.chapterTitle === 'string' ? obj.chapterTitle.trim() : '',
    chapterIndex: sanitizeNonNegInt(obj.chapterIndex, 0),
    pageIndex: sanitizeNonNegInt(obj.pageIndex, 0),
    totalPages: sanitizeNonNegInt(obj.totalPages, 0),
    followed: obj.followed === true,
    updatedAt:
      typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt) && obj.updatedAt >= 0
        ? obj.updatedAt
        : 0,
    ...(protocol ? { protocol } : {}),
    ...(comicReadingHint ? { comicReadingHint } : {}),
    ...(downloadUrl ? { downloadUrl } : {}),
  };
}

function sortAndTrim(records: ComicWatchRecord[]): ComicWatchRecord[] {
  const deduped = new Map<string, ComicWatchRecord>();
  for (const record of records) {
    const existing = deduped.get(record.key);
    if (!existing || record.updatedAt >= existing.updatedAt) {
      deduped.set(record.key, record);
    }
  }
  // 继续兼容 v1 的合并记录，只有未追漫的阅读历史参与淘汰。
  let historyCount = 0;
  return Array.from(deduped.values())
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .filter((record) => {
      if (record.followed) return true;
      if (!record.chapterId && !record.chapterTitle && !record.chapterIndex &&
          !record.pageIndex && !record.totalPages) return false;
      historyCount += 1;
      return historyCount <= MAX_UNFOLLOWED_WATCH_RECORDS;
    });
}

function readRecords(): ComicWatchRecord[] {
  const storage = getWatchStorage();
  if (storage) {
    try {
      const raw = storage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          const valid = sortAndTrim(
            parsed
              .map((entry) => parseStoredRecord(entry))
              .filter((entry): entry is ComicWatchRecord => entry !== null)
          );
          memoryStore.clear();
          for (const rec of valid) memoryStore.set(rec.key, rec);
          return valid;
        }
      } else {
        memoryStore.clear();
        return [];
      }
    } catch {
      // Fall through to in-memory store if storage read or JSON parse fails.
    }
  }
  return sortAndTrim(Array.from(memoryStore.values()));
}

function persistRecords(records: ComicWatchRecord[]): void {
  const trimmed = sortAndTrim(records);
  memoryStore.clear();
  for (const rec of trimmed) {
    memoryStore.set(rec.key, rec);
  }
  const storage = getWatchStorage();
  if (storage) {
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(trimmed));
    } catch {
      // Ignore storage quota or private-mode write errors; memoryStore remains consistent.
    }
  }
}

export function loadComicWatchHistory(): ComicWatchRecord[] {
  return readRecords().map((record) => ({ ...record }));
}

export function getComicWatchRecord(sourceId: string, bookId: string): ComicWatchRecord | null {
  const key = makeWatchKey(sourceId, bookId);
  const found = readRecords().find((record) => record.key === key);
  return found ? { ...found } : null;
}

export function saveComicWatchRecord(input: SaveComicWatchInput): ComicWatchRecord {
  const sourceId = input.sourceId.trim();
  const bookId = input.bookId.trim();
  const key = makeWatchKey(sourceId, bookId);
  const existing = readRecords();
  const prior = existing.find((item) => item.key === key);
  const maxExistingTs = existing.reduce((max, item) => Math.max(max, item.updatedAt), 0);
  const now = Date.now();
  const updatedAt = now > maxExistingTs ? now : maxExistingTs + 1;

  const protocol = input.protocol ?? prior?.protocol;
  const comicReadingHint = input.comicReadingHint ?? prior?.comicReadingHint;
  const downloadUrl =
    input.downloadUrl?.trim() || prior?.downloadUrl || undefined;
  const coverUrl =
    input.coverUrl && input.coverUrl.trim()
      ? input.coverUrl.trim()
      : prior?.coverUrl ?? null;

  const record: ComicWatchRecord = {
    key,
    sourceId,
    bookId,
    title: input.title.trim(),
    author: input.author.trim(),
    coverUrl,
    chapterId: input.chapterId.trim(),
    chapterTitle: input.chapterTitle.trim(),
    chapterIndex: sanitizeNonNegInt(input.chapterIndex, 0),
    pageIndex: sanitizeNonNegInt(input.pageIndex, 0),
    totalPages: sanitizeNonNegInt(input.totalPages, 0),
    followed: input.followed !== undefined ? Boolean(input.followed) : prior?.followed === true,
    updatedAt,
    ...(protocol ? { protocol } : {}),
    ...(comicReadingHint ? { comicReadingHint } : {}),
    ...(downloadUrl ? { downloadUrl } : {}),
  };

  const next = [record, ...existing.filter((item) => item.key !== key)];
  persistRecords(next);
  return { ...record };
}

export function toggleComicFollow(input: ToggleComicFollowInput): ComicWatchRecord {
  const sourceId = input.sourceId.trim();
  const bookId = input.bookId.trim();
  const key = makeWatchKey(sourceId, bookId);
  const existing = readRecords();
  const prior = existing.find((item) => item.key === key);
  const maxExistingTs = existing.reduce((max, item) => Math.max(max, item.updatedAt), 0);
  const now = Date.now();
  const updatedAt = now > maxExistingTs ? now : maxExistingTs + 1;

  const nextFollowed = !(prior?.followed === true);
  const protocol = input.protocol ?? prior?.protocol;
  const comicReadingHint = input.comicReadingHint ?? prior?.comicReadingHint;
  const downloadUrl = input.downloadUrl?.trim() || prior?.downloadUrl || undefined;
  const coverUrl =
    input.coverUrl && input.coverUrl.trim()
      ? input.coverUrl.trim()
      : prior?.coverUrl ?? null;

  const record: ComicWatchRecord = {
    key,
    sourceId,
    bookId,
    title: input.title.trim() || prior?.title || '',
    author: input.author.trim() || prior?.author || '',
    coverUrl,
    chapterId: prior?.chapterId ?? '',
    chapterTitle: prior?.chapterTitle ?? '',
    chapterIndex: prior?.chapterIndex ?? 0,
    pageIndex: prior?.pageIndex ?? 0,
    totalPages: prior?.totalPages ?? 0,
    followed: nextFollowed,
    updatedAt,
    ...(protocol ? { protocol } : {}),
    ...(comicReadingHint ? { comicReadingHint } : {}),
    ...(downloadUrl ? { downloadUrl } : {}),
  };

  const next = [record, ...existing.filter((item) => item.key !== key)];
  persistRecords(next);
  return { ...record };
}

export function isComicFollowed(sourceId: string, bookId: string): boolean {
  const rec = getComicWatchRecord(sourceId, bookId);
  return rec?.followed === true;
}

function clearProgress(key?: string): void {
  const retained: ComicWatchRecord[] = [];
  for (const record of readRecords()) {
    if (key !== undefined && record.key !== key) {
      retained.push(record);
    } else if (record.followed) {
      retained.push({
        ...record, chapterId: '', chapterTitle: '', chapterIndex: 0, pageIndex: 0, totalPages: 0,
      });
    }
  }
  persistRecords(retained);
}

export function removeComicWatchRecord(sourceId: string, bookId: string): void {
  clearProgress(makeWatchKey(sourceId, bookId));
}

export function clearComicWatchHistory(): void {
  clearProgress();
}

/** 仅用于清除学习数据，同时移除阅读历史和追漫。 */
export function clearAllComicWatchData(): void {
  memoryStore.clear();
  const storage = getWatchStorage();
  storage?.removeItem(STORAGE_KEY);
  if (storage && storage.getItem(STORAGE_KEY) !== null) throw new Error('漫画历史未能清除。');
}
