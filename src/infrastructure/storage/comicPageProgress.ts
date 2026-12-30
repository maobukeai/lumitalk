import {
  MAX_COMIC_PAGE_PROGRESS_BOOKS, MAX_COMIC_PAGE_PROGRESS_CHAPTERS_PER_BOOK,
  type BackupComicPageProgress,
} from '../../domain/types';
import { getNativePrefsStorage } from './nativePrefsStorage';

export const COMIC_PAGE_PROGRESS_STORAGE_KEY = 'lumitalk.comic.pageProgress.v1';

export interface ComicPageProgressRecord {
  pageIndex: number;
  totalPages: number;
  updatedAt: number;
}

interface StoredChapter extends ComicPageProgressRecord {
  seq: number;
}
interface StoredBook {
  updatedAt: number;
  seq: number;
  chapters: Record<string, StoredChapter>;
}
type Books = Record<string, StoredBook>;
type StoragePort = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function clampComicPageIndex(pageIndex: number, totalPages: number): number {
  if (!Number.isFinite(pageIndex)) return 0;
  const index = Math.max(0, Math.floor(pageIndex));
  return Number.isFinite(totalPages) && totalPages > 0 ? Math.max(0, Math.min(Math.floor(totalPages) - 1, index)) : index;
}

function progressStorage(): StoragePort | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
  } catch { /* 受限网页可能无法访问存储 */ }
  try {
    if (globalThis.localStorage) return globalThis.localStorage;
  } catch { /* 继续尝试原生偏好库 */ }
  return getNativePrefsStorage();
}

function emptyBooks(): Books {
  return Object.create(null);
}

function trim<T extends { updatedAt: number; seq: number }>(records: Record<string, T>, limit: number) {
  const keys = Object.keys(records);
  if (keys.length <= limit) return;
  keys.sort((a, b) => records[b]!.updatedAt - records[a]!.updatedAt || records[b]!.seq - records[a]!.seq);
  for (const key of keys.slice(limit)) delete records[key];
}

function sequence(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value < Number.MAX_SAFE_INTEGER / 2
    ? value : 0;
}

function decode(raw: string | null) {
  const books = emptyBooks();
  let seq = 0;
  let value: unknown;
  try { value = raw && JSON.parse(raw); } catch { /* 旧数据损坏时仍允许从新进度开始 */ }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { books, seq };
  for (const [id, book] of Object.entries(value) as [string, StoredBook][]) {
    if (!id || !book?.chapters || typeof book.chapters !== 'object' || Array.isArray(book.chapters)) continue;
    const chapters: StoredBook['chapters'] = Object.create(null);
    for (const [cardId, record] of Object.entries(book.chapters)) {
      if (!cardId || !record || !Number.isFinite(record.pageIndex) ||
          !Number.isFinite(record.totalPages) || !Number.isFinite(record.updatedAt)) continue;
      const totalPages = Math.max(0, Math.floor(record.totalPages));
      const order = sequence(record.seq);
      chapters[cardId] = {
        pageIndex: clampComicPageIndex(record.pageIndex, totalPages), totalPages,
        updatedAt: record.updatedAt, seq: order,
      };
      seq = Math.max(seq, order);
    }
    trim(chapters, MAX_COMIC_PAGE_PROGRESS_CHAPTERS_PER_BOOK);
    seq = Math.max(seq, sequence(book.seq));
    books[id] = {
      updatedAt: Number.isFinite(book.updatedAt) ? book.updatedAt : 0,
      seq: sequence(book.seq), chapters,
    };
  }
  trim(books, MAX_COMIC_PAGE_PROGRESS_BOOKS);
  return { books, seq };
}

function setChapter(books: Books, bookId: string, cardId: string, record: StoredChapter) {
  const book = books[bookId] ??= { updatedAt: 0, seq: 0, chapters: Object.create(null) };
  book.seq = record.seq;
  book.updatedAt = record.updatedAt;
  book.chapters[cardId] = record;
}

export function comicProgressStoreForRestore(positions: readonly BackupComicPageProgress[]): Books {
  const books = emptyBooks();
  const ordered = [...positions].sort((a, b) => a.updatedAt - b.updatedAt);
  ordered.forEach(({ bookId, cardId, pageIndex, totalPages, updatedAt }, i) => {
    setChapter(books, bookId, cardId, { pageIndex, totalPages, updatedAt, seq: i + 1 });
  });
  return books;
}

function createCache(storage: StoragePort | null) {
  return {
    storage,
    raw: undefined as string | null | undefined,
    books: emptyBooks(),
    seq: 0,
    committedSeq: 0,
    deleted: new Set<string>(),
    cleared: false,
    readable: true,
  };
}
type Cache = ReturnType<typeof createCache>;
let cache: Cache | undefined;

function hasPending(state: Cache) {
  return state.cleared || state.deleted.size > 0 || state.seq > state.committedSeq;
}

// 存储不可写时只在内存中记录变更。恢复时若另一窗口已写入新数据，合并尚未提交的章节。
function reload(state: Cache, raw: string | null) {
  state.raw = raw;
  if (state.cleared) return;
  const incoming = decode(raw);
  if (!hasPending(state)) {
    state.books = incoming.books;
    state.committedSeq = state.seq = incoming.seq;
    return;
  }
  for (const id of state.deleted) delete incoming.books[id];
  const pending: { bookId: string; cardId: string; record: StoredChapter }[] = [];
  for (const [bookId, book] of Object.entries(state.books)) {
    for (const [cardId, record] of Object.entries(book.chapters)) {
      if (record.seq > state.committedSeq) pending.push({ bookId, cardId, record });
    }
  }
  state.committedSeq = state.seq = incoming.seq;
  for (const { bookId, cardId, record } of pending.sort((a, b) => a.record.seq - b.record.seq)) {
    const remote = incoming.books[bookId]?.chapters[cardId];
    if (remote && remote.updatedAt > record.updatedAt) continue;
    setChapter(incoming.books, bookId, cardId, { ...record, seq: ++state.seq });
  }
  for (const book of Object.values(incoming.books)) trim(book.chapters, MAX_COMIC_PAGE_PROGRESS_CHAPTERS_PER_BOOK);
  trim(incoming.books, MAX_COMIC_PAGE_PROGRESS_BOOKS);
  state.books = incoming.books;
}

// 每次比对原值以感知跨窗口更新，只在内容变化时解析整本历史并扫描最大序号。
function current() {
  const storage = progressStorage();
  if (!cache || cache.storage !== storage) cache = createCache(storage);
  if (storage) {
    try {
      const raw = storage.getItem(COMIC_PAGE_PROGRESS_STORAGE_KEY);
      cache.readable = true;
      if (raw !== cache.raw) reload(cache, raw);
    } catch {
      // 不用空快照覆盖暂时读不到的书库。
      cache.readable = false;
    }
  }
  return cache;
}

// 本地键和 JSON 结构保持兼容。仅当前书的序号发生变化时才重新编码该书的章节。
const bookJSON = new WeakMap<StoredBook, { seq: number; json: string }>();

function encode(books: Books) {
  const ids = Object.keys(books);
  if (ids.length < 2) return ids.length ? JSON.stringify(books) : null;
  const entries = ids.map(id => {
    const book = books[id]!;
    let cached = bookJSON.get(book);
    if (!cached || cached.seq !== book.seq) {
      cached = { seq: book.seq, json: JSON.stringify(book) };
      bookJSON.set(book, cached);
    }
    return JSON.stringify(id) + ':' + cached.json;
  });
  return '{' + entries.join(',') + '}';
}

function commit(state: Cache): boolean {
  if (!hasPending(state)) return true;
  if (!state.readable) return false;
  if (state.storage) {
    try {
      const raw = encode(state.books);
      if (raw === null) state.storage.removeItem(COMIC_PAGE_PROGRESS_STORAGE_KEY);
      else state.storage.setItem(COMIC_PAGE_PROGRESS_STORAGE_KEY, raw);
      state.raw = raw;
    } catch {
      return false;
    }
  }
  state.committedSeq = state.seq;
  state.deleted.clear();
  state.cleared = false;
  return true;
}

export function adoptComicProgressStore(books: Books): void {
  cache = createCache(progressStorage());
  cache.books = books;
  cache.seq = cache.committedSeq = Math.max(0, ...Object.values(books).map(b => b.seq));
}

export function readComicProgressStore(): Readonly<Books> {
  return current().books;
}

export function removeComicPageProgress(bookIds: ReadonlySet<string>): boolean {
  const state = current();
  for (const id of bookIds) {
    if (state.readable && !state.books[id]) continue;
    delete state.books[id];
    state.deleted.add(id);
  }
  return commit(state);
}

const progressListeners = new Set<() => void>();

export function subscribeComicPageProgress(listener: () => void) {
  progressListeners.add(listener);
  return () => { progressListeners.delete(listener); };
}

export function loadComicPageProgress(bookId: string, chapterCardId: string): ComicPageProgressRecord | null {
  if (!bookId || !chapterCardId) return null;
  const record = current().books[bookId]?.chapters[chapterCardId];
  if (!record) return null;
  return { pageIndex: record.pageIndex, totalPages: record.totalPages, updatedAt: record.updatedAt };
}

/** 翻页只改当前章节。重开同一页仍会重试上次失败的写入。 */
export function saveComicPageProgress(bookId: string, cardId: string, pageIndex: number, totalPages: number) {
  if (!bookId || !cardId) return;
  const state = current();
  const total = Number.isFinite(totalPages) ? Math.max(0, Math.floor(totalPages)) : 0;
  const page = clampComicPageIndex(pageIndex, total);
  const book = state.books[bookId];
  const previous = book?.chapters[cardId];
  if (previous && previous.seq === state.seq && previous.pageIndex === page && previous.totalPages === total) {
    commit(state);
    return;
  }
  setChapter(state.books, bookId, cardId, {
    pageIndex: page, totalPages: total, updatedAt: Date.now(), seq: ++state.seq,
  });
  if (!previous) trim(state.books[bookId]!.chapters, MAX_COMIC_PAGE_PROGRESS_CHAPTERS_PER_BOOK);
  if (!book) trim(state.books, MAX_COMIC_PAGE_PROGRESS_BOOKS);
  commit(state);
  for (const listener of progressListeners) listener();
}

export function clearComicPageProgress(): void {
  cache = createCache(progressStorage());
  cache.cleared = true;
  commit(cache);
}
