/**
 * 晴语（LumiTalk）漫画章节清单与双模阅读排版算法（零平台依赖，Web / RN / Vitest 通用）
 *
 * 设计：
 * - 每话/每卷漫画以 `<!--LUMITALK_COMIC_V1-->` 开头存放在 `KnowledgeItem.rawSourceText` 中，
 *   无需迁移 SQLite 表结构，即可无缝复用水库书架、阅读进度、书签、笔记、多选彻底删除等全套能力。
 * - 支持三类图片来源：
 *   1. 直链高清图（Pepper&Carrot / RSS 条漫 / 静态图床）
 *   2. 本机 IndexedDB / 资产库二进制图（.cbz / .zip / 图片型 EPUB，由 `assetBookId` + `assetKey` 索引）
 *   3. 动态按需解析（MangaDex `/at-home/server/{chapterId}`，遵守官方 15 分钟节点时效规范）
 */

import type { ComicReadingHint, KnowledgeItem } from '../../domain/types';
import type { EnhancedBookShelfItem } from '../../domain/libraryEngine';

export const COMIC_MANIFEST_PREFIX = '<!--LUMITALK_COMIC_V1-->';

export type ComicReadingMode = 'webtoon' | 'single' | 'spread';
export type ComicReadingDirection = 'rtl' | 'ltr';
export type ComicFitMode = 'contain' | 'width' | 'original';
export type ComicCanvasTheme = 'dark' | 'gray' | 'paper';

export interface ComicPageRef {
  /** 0-based 页序 */
  index: number;
  /** 远程图片 URL（http/https）或内嵌 data:image URI */
  src?: string;
  /** 可选低清/备用图片 URL（主图加载失败时自动降级） */
  fallbackSrc?: string;
  /** 只由明确提供双档的来源标记。备用链接若存在，对应另一档。 */
  sourceQuality?: 'original' | 'saver';
  /** 当次成功展示的页图，可为未标明画质的镜像。仅用于阅读器，不序列化。 */
  displayedQuality?: 'original' | 'saver' | 'fallback';
  /** 本地二进制资产键（.cbz / 图片 EPUB，存入 comicAssetStore） */
  assetKey?: string;
  /** 在线漫画离线副本，仅在本机恢复，不写入书籍正文清单。 */
  offlineFile?: { id: string; file: import('../../infrastructure/offline/model').SavedFile };
  mimeType?: string;
  width?: number;
  height?: number;
  /** 可选图注或无障碍替代文本（如 XKCD hovertext / 漫画分镜标题） */
  alt?: string;
  /** 章节页图在显示前需要执行的公开源格式转换。 */
  contentTransform?: 'manwa_aes128_cbc';
}

export interface ComicRemoteChapterResolver {
  provider: 'mangadex';
  chapterId: string;
  mangaId?: string;
  chapterNumber?: string;
  translatedLanguage?: string;
}

export interface ComicChapterManifest {
  v: 1;
  layoutHint?: ComicReadingHint;
  chapterTitle?: string;
  /** 关联到 comicAssetStore 的本地资产命名空间 ID（.cbz / 图片 EPUB 导入时写入） */
  assetBookId?: string;
  /** 按需拉取动态页链的远程解析器（如 MangaDex at-home） */
  remoteResolver?: ComicRemoteChapterResolver;
  pages: ComicPageRef[];
}

export interface ComicReaderPrefs {
  mode: ComicReadingMode;
  direction: ComicReadingDirection;
  fit: ComicFitMode;
  coverAlone: boolean;
  canvasTheme: ComicCanvasTheme;
  /** 条漫模式下桌面端最大阅读宽度（px，0 表示撑满容器） */
  webtoonMaxWidth: number;
  /** MangaDex 画质偏好：高清原图 vs 省流压缩图 */
  dataSaver: boolean;
  /** 条漫模式滑到底部自动跳转下一话（默认开启） */
  autoNextChapter?: boolean;
}

export const DEFAULT_COMIC_READER_PREFS: ComicReaderPrefs = {
  mode: 'webtoon',
  direction: 'rtl',
  fit: 'contain',
  coverAlone: true,
  canvasTheme: 'paper',
  webtoonMaxWidth: 820,
  dataSaver: false,
  autoNextChapter: true,
};

export interface ComicSpreadItem {
  /** 0-based 对开序号 */
  spreadIndex: number;
  /** 逻辑阅读顺序中的页码列表（1 页或 2 页） */
  pageIndices: number[];
  /** 屏幕上从左到右渲染的页码列表（RTL 时高页码在左、低页码在右） */
  displayOrderIndices: number[];
  /** 是否为单页跨页宽图（width/height >= 1.15） */
  isWideSpread: boolean;
}

const WIDE_SPREAD_ASPECT_THRESHOLD = 1.15;

export function isWideSpreadPage(
  page: Pick<ComicPageRef, 'width' | 'height'> | undefined
): boolean {
  if (!page || !page.width || !page.height || page.height <= 0) return false;
  return page.width / page.height >= WIDE_SPREAD_ASPECT_THRESHOLD;
}

/**
 * 序列化漫画章节清单为 `KnowledgeItem.rawSourceText` 可持久化文本。
 */
export function serializeComicChapterManifest(
  manifest: ComicChapterManifest
): string {
  const cleanPages: ComicPageRef[] = manifest.pages.map((p, idx) => ({
    index: typeof p.index === 'number' ? p.index : idx,
    ...(p.src ? { src: p.src } : {}),
    ...(p.fallbackSrc ? { fallbackSrc: p.fallbackSrc } : {}),
    ...(p.sourceQuality ? { sourceQuality: p.sourceQuality } : {}),
    ...(p.assetKey ? { assetKey: p.assetKey } : {}),
    ...(p.mimeType ? { mimeType: p.mimeType } : {}),
    ...(typeof p.width === 'number' && p.width > 0 ? { width: Math.round(p.width) } : {}),
    ...(typeof p.height === 'number' && p.height > 0 ? { height: Math.round(p.height) } : {}),
    ...(p.alt ? { alt: p.alt.slice(0, 600) } : {}),
    ...(p.contentTransform === 'manwa_aes128_cbc' ? { contentTransform: p.contentTransform } : {}),
  }));
  const payload: ComicChapterManifest = {
    v: 1,
    ...(manifest.layoutHint ? { layoutHint: manifest.layoutHint } : {}),
    ...(manifest.chapterTitle ? { chapterTitle: manifest.chapterTitle } : {}),
    ...(manifest.assetBookId ? { assetBookId: manifest.assetBookId } : {}),
    ...(manifest.remoteResolver ? { remoteResolver: manifest.remoteResolver } : {}),
    pages: cleanPages,
  };
  return `${COMIC_MANIFEST_PREFIX}\n${JSON.stringify(payload)}`;
}

/**
 * 判断一段文本是否为晴语漫画章节清单。
 */
export function isComicManifestText(rawText: string | null | undefined): boolean {
  if (!rawText) return false;
  return rawText.trimStart().startsWith(COMIC_MANIFEST_PREFIX);
}

/**
 * 反序列化漫画章节清单，格式不合法时优雅返回 null。
 */
export function parseComicChapterManifest(
  rawText: string | null | undefined
): ComicChapterManifest | null {
  if (!rawText) return null;
  const trimmed = rawText.trimStart();
  if (!trimmed.startsWith(COMIC_MANIFEST_PREFIX)) return null;
  const jsonPart = trimmed.slice(COMIC_MANIFEST_PREFIX.length).trim();
  if (!jsonPart) return null;
  try {
    const parsed = JSON.parse(jsonPart) as Partial<ComicChapterManifest>;
    if (!parsed || parsed.v !== 1 || !Array.isArray(parsed.pages)) {
      return null;
    }
    const pages: ComicPageRef[] = [];
    for (let i = 0; i < parsed.pages.length; i += 1) {
      const p = parsed.pages[i];
      if (!p || typeof p !== 'object') continue;
      pages.push({
        index: typeof p.index === 'number' ? p.index : i,
        ...(typeof p.src === 'string' && p.src.trim() ? { src: p.src.trim() } : {}),
        ...(typeof p.fallbackSrc === 'string' && p.fallbackSrc.trim()
          ? { fallbackSrc: p.fallbackSrc.trim() }
          : {}),
        ...(p.sourceQuality === 'original' || p.sourceQuality === 'saver' ? { sourceQuality: p.sourceQuality } : {}),
        ...(typeof p.assetKey === 'string' && p.assetKey.trim()
          ? { assetKey: p.assetKey.trim() }
          : {}),
        ...(typeof p.mimeType === 'string' && p.mimeType.trim()
          ? { mimeType: p.mimeType.trim() }
          : {}),
        ...(typeof p.width === 'number' && p.width > 0 ? { width: p.width } : {}),
        ...(typeof p.height === 'number' && p.height > 0 ? { height: p.height } : {}),
        ...(typeof p.alt === 'string' && p.alt.trim() ? { alt: p.alt.trim() } : {}),
        ...(p.contentTransform === 'manwa_aes128_cbc' ? { contentTransform: p.contentTransform } : {}),
      });
    }
    return {
      v: 1,
      ...(parsed.layoutHint ? { layoutHint: parsed.layoutHint } : {}),
      ...(typeof parsed.chapterTitle === 'string'
        ? { chapterTitle: parsed.chapterTitle }
        : {}),
      ...(typeof parsed.assetBookId === 'string' && parsed.assetBookId.trim()
        ? { assetBookId: parsed.assetBookId.trim() }
        : {}),
      ...(parsed.remoteResolver &&
      parsed.remoteResolver.provider === 'mangadex' &&
      typeof parsed.remoteResolver.chapterId === 'string'
        ? { remoteResolver: parsed.remoteResolver }
        : {}),
      pages,
    };
  } catch {
    return null;
  }
}

export function isComicKnowledgeItem(
  item: Pick<KnowledgeItem, 'rawSourceText'> | null | undefined
): boolean {
  return Boolean(item && isComicManifestText(item.rawSourceText));
}

export function isComicBook(
  book: Pick<EnhancedBookShelfItem, 'chapters'> | null | undefined
): boolean {
  if (!book) return false;
  for (const ch of book.chapters) {
    for (const card of ch.cards) {
      if (isComicManifestText(card.rawSourceText)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * 根据漫画章节清单与当前屏幕形态推荐默认阅读模式与方向：
 * - `webtoon`（国漫/韩漫长条漫）：默认无间隙竖向条漫；
 * - `manga_rtl`（日漫）：桌面宽屏默认双页对开 + 右→左，移动端默认单页 + 右→左；
 * - `comic_ltr`（欧美/四格）：桌面宽屏默认单页或双页 + 左→右。
 */
export function resolveRecommendedComicPrefs(
  hint: ComicReadingHint | undefined,
  isWideScreen: boolean
): Pick<ComicReaderPrefs, 'mode' | 'direction'> {
  if (hint === 'manga_rtl') {
    return {
      mode: isWideScreen ? 'spread' : 'single',
      direction: 'rtl',
    };
  }
  if (hint === 'comic_ltr') {
    return {
      mode: isWideScreen ? 'single' : 'webtoon',
      direction: 'ltr',
    };
  }
  return {
    mode: 'webtoon',
    direction: 'rtl',
  };
}

/**
 * 纯函数对开编排引擎：
 * - 单页模式：每页独立一屏；
 * - 双页对开模式：
 *   - 支持 `coverAlone`（封面第 1 页单独居中展示，让后续 2-3、4-5 页准确对齐日漫跨页）；
 *   - 自动识别横向跨页宽图（`width / height >= 1.15`），宽图强制独屏完整显示，绝不与相邻页强行拼半屏；
 *   - 根据 `direction` 输出屏幕上从左到右的真实渲染顺序（RTL 时 `[次页, 首页]`，LTR 时 `[首页, 次页]`）。
 */
export function buildComicSpreads(
  pages: readonly Pick<ComicPageRef, 'width' | 'height'>[],
  options: {
    mode: ComicReadingMode;
    direction: ComicReadingDirection;
    coverAlone: boolean;
  }
): ComicSpreadItem[] {
  const count = pages.length;
  if (count === 0) return [];

  if (options.mode !== 'spread') {
    return pages.map((page, i) => ({
      spreadIndex: i,
      pageIndices: [i],
      displayOrderIndices: [i],
      isWideSpread: isWideSpreadPage(page),
    }));
  }

  const spreads: ComicSpreadItem[] = [];
  let i = 0;

  if (options.coverAlone && count > 0) {
    spreads.push({
      spreadIndex: spreads.length,
      pageIndices: [0],
      displayOrderIndices: [0],
      isWideSpread: isWideSpreadPage(pages[0]),
    });
    i = 1;
  }

  while (i < count) {
    const first = pages[i];
    if (isWideSpreadPage(first)) {
      spreads.push({
        spreadIndex: spreads.length,
        pageIndices: [i],
        displayOrderIndices: [i],
        isWideSpread: true,
      });
      i += 1;
      continue;
    }

    const nextIdx = i + 1;
    if (nextIdx < count && !isWideSpreadPage(pages[nextIdx])) {
      const pair = [i, nextIdx];
      spreads.push({
        spreadIndex: spreads.length,
        pageIndices: pair,
        displayOrderIndices:
          options.direction === 'rtl' ? [nextIdx, i] : [i, nextIdx],
        isWideSpread: false,
      });
      i += 2;
    } else {
      spreads.push({
        spreadIndex: spreads.length,
        pageIndices: [i],
        displayOrderIndices: [i],
        isWideSpread: false,
      });
      i += 1;
    }
  }

  return spreads;
}

/**
 * 根据页码反查所在对开索引。
 */
export function findSpreadIndexForPage(
  spreads: readonly ComicSpreadItem[],
  pageIndex: number
): number {
  if (spreads.length === 0) return 0;
  const clamped = Math.max(0, pageIndex);
  const found = spreads.findIndex((s) => s.pageIndices.includes(clamped));
  return found >= 0 ? found : spreads.length - 1;
}

export const COMIC_PAGE_PROGRESS_STORAGE_KEY = 'lumitalk.comic.pageProgress.v1';
export const MAX_COMIC_PAGE_PROGRESS_BOOKS = 80;
const MAX_COMIC_PAGE_PROGRESS_CHAPTERS_PER_BOOK = 300;

export const MANGADEX_CHAPTER_CACHE_TTL_MS = 12 * 60 * 1000;
export const MANGADEX_CHAPTER_CACHE_MAX_ENTRIES = 24;

export interface ComicPageProgressRecord {
  pageIndex: number;
  totalPages: number;
  updatedAt: number;
}

interface StoredComicChapterProgress extends ComicPageProgressRecord {
  seq: number;
}

interface StoredComicBookProgress {
  updatedAt: number;
  seq: number;
  chapters: Record<string, StoredComicChapterProgress>;
}

type ComicProgressStoreMap = Record<string, StoredComicBookProgress>;

const memoryProgressFallback = new Map<string, StoredComicBookProgress>();
let memoryProgressSeq = 0;

/**
 * 将页码钳制到合法 0-based 范围内。
 */
export function clampComicPageIndex(pageIndex: number, totalPages: number): number {
  if (!Number.isFinite(pageIndex)) return 0;
  const idx = Math.floor(pageIndex);
  if (!Number.isFinite(totalPages) || totalPages <= 0) {
    return Math.max(0, idx);
  }
  return Math.max(0, Math.min(Math.floor(totalPages) - 1, idx));
}

import { getNativePrefsStorage } from '../../infrastructure/storage/nativePrefsStorage';

function getSafeLocalStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // 忽略受限环境访问 localStorage 抛出的安全异常
  }
  try {
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    // 忽略受限环境访问 localStorage 抛出的安全异常
  }
  return getNativePrefsStorage();
}

function isValidStoredChapterProgress(value: unknown): value is StoredComicChapterProgress {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<StoredComicChapterProgress>;
  return (
    typeof candidate.pageIndex === 'number' &&
    Number.isFinite(candidate.pageIndex) &&
    typeof candidate.totalPages === 'number' &&
    Number.isFinite(candidate.totalPages) &&
    typeof candidate.updatedAt === 'number' &&
    Number.isFinite(candidate.updatedAt)
  );
}

function cloneStoreFromMemory(): ComicProgressStoreMap {
  const out: ComicProgressStoreMap = {};
  for (const [bookId, entry] of memoryProgressFallback.entries()) {
    out[bookId] = {
      updatedAt: entry.updatedAt,
      seq: entry.seq,
      chapters: { ...entry.chapters },
    };
  }
  return out;
}

function readComicProgressStore(): ComicProgressStoreMap {
  const storage = getSafeLocalStorage();
  if (!storage) {
    return cloneStoreFromMemory();
  }
  try {
    const raw = storage.getItem(COMIC_PAGE_PROGRESS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    const clean: ComicProgressStoreMap = {};
    for (const [bookId, rawBook] of Object.entries(parsed as Record<string, unknown>)) {
      if (!bookId || !rawBook || typeof rawBook !== 'object' || Array.isArray(rawBook)) {
        continue;
      }
      const bookObj = rawBook as Partial<StoredComicBookProgress>;
      if (!bookObj.chapters || typeof bookObj.chapters !== 'object' || Array.isArray(bookObj.chapters)) {
        continue;
      }
      const chapters: Record<string, StoredComicChapterProgress> = {};
      for (const [chId, rawCh] of Object.entries(bookObj.chapters)) {
        if (!chId || !isValidStoredChapterProgress(rawCh)) continue;
        chapters[chId] = {
          pageIndex: rawCh.pageIndex,
          totalPages: Math.max(0, Math.floor(rawCh.totalPages)),
          updatedAt: rawCh.updatedAt,
          seq: typeof rawCh.seq === 'number' && Number.isFinite(rawCh.seq) ? rawCh.seq : 0,
        };
      }
      clean[bookId] = {
        updatedAt:
          typeof bookObj.updatedAt === 'number' && Number.isFinite(bookObj.updatedAt)
            ? bookObj.updatedAt
            : 0,
        seq: typeof bookObj.seq === 'number' && Number.isFinite(bookObj.seq) ? bookObj.seq : 0,
        chapters,
      };
    }
    return clean;
  } catch {
    return cloneStoreFromMemory();
  }
}

function pruneComicProgressStore(store: ComicProgressStoreMap): ComicProgressStoreMap {
  const sortedBooks = Object.entries(store).sort(
    ([, a], [, b]) => b.updatedAt - a.updatedAt || b.seq - a.seq
  );
  const kept = sortedBooks.slice(0, MAX_COMIC_PAGE_PROGRESS_BOOKS);
  const pruned: ComicProgressStoreMap = {};
  for (const [bookId, entry] of kept) {
    const chapterEntries = Object.entries(entry.chapters);
    if (chapterEntries.length <= MAX_COMIC_PAGE_PROGRESS_CHAPTERS_PER_BOOK) {
      pruned[bookId] = entry;
      continue;
    }
    const keptChapters = chapterEntries
      .sort(([, a], [, b]) => b.updatedAt - a.updatedAt || b.seq - a.seq)
      .slice(0, MAX_COMIC_PAGE_PROGRESS_CHAPTERS_PER_BOOK);
    pruned[bookId] = {
      ...entry,
      chapters: Object.fromEntries(keptChapters),
    };
  }
  return pruned;
}

function writeComicProgressStore(store: ComicProgressStoreMap): void {
  const pruned = pruneComicProgressStore(store);
  const storage = getSafeLocalStorage();
  if (storage) {
    try {
      storage.setItem(COMIC_PAGE_PROGRESS_STORAGE_KEY, JSON.stringify(pruned));
      return;
    } catch {
      // 存储配额满或隐私模式禁止写入时平滑回落到内存 Map
    }
  }
  memoryProgressFallback.clear();
  for (const [bookId, entry] of Object.entries(pruned)) {
    memoryProgressFallback.set(bookId, entry);
  }
}

/**
 * 读取指定漫画章节上次保存的页码进度（自动钳制到合法范围）。
 */
export function loadComicPageProgress(
  bookId: string,
  chapterCardId: string
): ComicPageProgressRecord | null {
  if (!bookId || !chapterCardId) return null;
  const store = readComicProgressStore();
  const record = store[bookId]?.chapters?.[chapterCardId];
  if (!record) return null;
  const totalPages = Math.max(0, Math.floor(record.totalPages));
  return {
    pageIndex: clampComicPageIndex(record.pageIndex, totalPages),
    totalPages,
    updatedAt: record.updatedAt,
  };
}

/**
 * 持久化指定漫画章节的当前页码进度（按最近阅读保留最多 80 本书，支持 RN / Node / SSR 内存回落）。
 */
export function saveComicPageProgress(
  bookId: string,
  chapterCardId: string,
  pageIndex: number,
  totalPages: number
): void {
  if (!bookId || !chapterCardId) return;
  const store = readComicProgressStore();
  let maxSeq = memoryProgressSeq;
  for (const entry of Object.values(store)) {
    if (entry.seq > maxSeq) maxSeq = entry.seq;
    for (const ch of Object.values(entry.chapters)) {
      if (ch.seq > maxSeq) maxSeq = ch.seq;
    }
  }
  const nextSeq = maxSeq + 1;
  memoryProgressSeq = nextSeq;

  const safeTotal = Number.isFinite(totalPages) ? Math.max(0, Math.floor(totalPages)) : 0;
  const clampedPage = clampComicPageIndex(pageIndex, safeTotal);
  const now = Date.now();
  const existingBook = store[bookId];
  const nextChapters: Record<string, StoredComicChapterProgress> = existingBook
    ? { ...existingBook.chapters }
    : {};
  nextChapters[chapterCardId] = {
    pageIndex: clampedPage,
    totalPages: safeTotal,
    updatedAt: now,
    seq: nextSeq,
  };
  store[bookId] = {
    updatedAt: now,
    seq: nextSeq,
    chapters: nextChapters,
  };
  writeComicProgressStore(store);
}

/**
 * 清空漫画页码进度存储（本地缓存与内存回落）。
 */
export function clearComicPageProgress(): void {
  memoryProgressFallback.clear();
  memoryProgressSeq = 0;
  const storage = getSafeLocalStorage();
  if (!storage) return;
  try {
    storage.removeItem(COMIC_PAGE_PROGRESS_STORAGE_KEY);
  } catch {
    // 忽略清理异常
  }
}

/**
 * 判断当前阅读位置是否已到达下一话预加载阈值（>= 70% 或最后 3 页）。
 */
export function shouldPreloadNextChapter(
  currentPageIndex: number,
  totalPages: number
): boolean {
  if (!Number.isFinite(totalPages) || totalPages <= 0) return false;
  const safeTotal = Math.floor(totalPages);
  const clamped = clampComicPageIndex(currentPageIndex, safeTotal);
  const reached = clamped + 1;
  return reached / safeTotal >= 0.7 || safeTotal - reached <= 2;
}

interface MangaDexChapterCacheEntry {
  pages: ComicPageRef[];
  fetchedAt: number;
}

const mangaDexChapterPageCache = new Map<string, MangaDexChapterCacheEntry>();
const mangaDexChapterInFlight = new Map<string, Promise<ComicPageRef[]>>();

function makeMangaDexCacheKey(chapterId: string, dataSaver: boolean): string {
  return `${chapterId.trim()}::${dataSaver ? 'saver' : 'data'}`;
}

/**
 * 从模块级 LRU 缓存读取未过期的 MangaDex 章节图片列表。
 */
export function getCachedMangaDexChapterPages(
  chapterId: string,
  dataSaver: boolean,
  now = Date.now()
): ComicPageRef[] | null {
  const cleanId = chapterId.trim();
  if (!cleanId) return null;
  const key = makeMangaDexCacheKey(cleanId, dataSaver);
  const entry = mangaDexChapterPageCache.get(key);
  if (!entry) return null;
  if (now - entry.fetchedAt >= MANGADEX_CHAPTER_CACHE_TTL_MS) {
    mangaDexChapterPageCache.delete(key);
    return null;
  }
  // 命中时移到末尾维护 LRU 顺序
  mangaDexChapterPageCache.delete(key);
  mangaDexChapterPageCache.set(key, entry);
  return entry.pages;
}

/**
 * 写入 MangaDex 章节图片列表到模块级 LRU 缓存（跳过空列表避免污染缓存）。
 */
export function setCachedMangaDexChapterPages(
  chapterId: string,
  dataSaver: boolean,
  pages: readonly ComicPageRef[],
  now = Date.now()
): void {
  const cleanId = chapterId.trim();
  if (!cleanId || pages.length === 0) return;
  const key = makeMangaDexCacheKey(cleanId, dataSaver);
  mangaDexChapterPageCache.delete(key);
  mangaDexChapterPageCache.set(key, {
    pages: [...pages],
    fetchedAt: now,
  });
  while (mangaDexChapterPageCache.size > MANGADEX_CHAPTER_CACHE_MAX_ENTRIES) {
    const oldestKey = mangaDexChapterPageCache.keys().next().value;
    if (oldestKey === undefined) break;
    mangaDexChapterPageCache.delete(oldestKey);
  }
}

export function clearMangaDexChapterPagesCache(): void {
  mangaDexChapterPageCache.clear();
  mangaDexChapterInFlight.clear();
}

function createAbortError(): Error {
  const err = new Error('The operation was aborted.');
  err.name = 'AbortError';
  return err;
}

function raceWithAbortSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(createAbortError());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(createAbortError());
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      }
    );
  });
}

/**
 * 带模块级 LRU 缓存与并发去重的 MangaDex 章节图片解析器（供阅读加载与下一话静默预加载复用）。
 */
export function resolveMangaDexChapterPagesCached(params: {
  chapterId: string;
  dataSaver: boolean;
  resolver: (args: { chapterId: string; dataSaver: boolean }) => Promise<ComicPageRef[]>;
  signal?: AbortSignal;
  forceRefresh?: boolean;
  now?: number;
}): Promise<ComicPageRef[]> {
  const cleanId = params.chapterId.trim();
  if (!cleanId) {
    return Promise.reject(new Error('MangaDex 章节 ID 无效。'));
  }
  if (params.signal?.aborted) {
    return Promise.reject(createAbortError());
  }
  const key = makeMangaDexCacheKey(cleanId, params.dataSaver);
  if (params.forceRefresh) {
    mangaDexChapterPageCache.delete(key);
  } else {
    const cached = getCachedMangaDexChapterPages(cleanId, params.dataSaver, params.now);
    if (cached) {
      return Promise.resolve(cached);
    }
    const existing = mangaDexChapterInFlight.get(key);
    if (existing) {
      return raceWithAbortSignal(existing, params.signal);
    }
  }

  const requestPromise = params
    .resolver({ chapterId: cleanId, dataSaver: params.dataSaver })
    .then((pages) => {
      if (Array.isArray(pages) && pages.length > 0 && mangaDexChapterInFlight.get(key) === requestPromise) {
        setCachedMangaDexChapterPages(cleanId, params.dataSaver, pages, params.now ?? Date.now());
      }
      return pages;
    })
    .finally(() => {
      if (mangaDexChapterInFlight.get(key) === requestPromise) {
        mangaDexChapterInFlight.delete(key);
      }
    });

  mangaDexChapterInFlight.set(key, requestPromise);
  return raceWithAbortSignal(requestPromise, params.signal);
}

import { getLocalProxyOrigin } from '../../platform/desktopRuntime';

/**
 * 为易受防盗链 Referer 限制的第三方漫画 / 封面图床返回原生端 `<Image>` / `fetch` 请求头。
 * 保持与 `scripts/metro-dev-proxy.js` 开发代理里的 `CDN_REFERER_OVERRIDES` 一致，防止打包到 Android/iOS 后裂图。
 */
export function getComicImageHeaders(rawUrl: string | undefined): Record<string, string> | undefined {
  if (!rawUrl) return undefined;
  const trimmed = rawUrl.trim();
  if (!/^https:\/\//i.test(trimmed)) return undefined;
  try {
    const host = new URL(trimmed).hostname.toLowerCase();
    if (host === 'img.guazicdn.com' || host.endsWith('.guazicdn.com')) {
      return { Referer: 'https://www.guazimanhua.com/' };
    }
    if (host === 'pic.hfdqcn.cn' || host.endsWith('.hfdqcn.cn')) {
      return { Referer: 'https://huangguoai.com/' };
    }
    if (host === 'mhpic.yqmh.com' || host === 'image.yqmh.com' || host.endsWith('.yqmh.com')) {
      return { Referer: 'https://www.kanman.com/' };
    }
    if (host === '6wm.top' || host.endsWith('.6wm.top')) {
      return { Referer: 'https://baozimh.org/' };
    }
  } catch {
    return undefined;
  }
  return undefined;
}

/**
 * Web 本地预览环境下，对易受 Referer / CORS 限制的第三方漫画图床自动走 `/__dev_opds_proxy` 代理。
 */
export function resolveComicImageUrlForWeb(
  rawUrl: string | undefined,
  options?: { forceProxy?: boolean }
): string {
  if (!rawUrl) return '';
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  if (
    trimmed.startsWith('data:') ||
    trimmed.startsWith('blob:') ||
    trimmed.startsWith('/') ||
    /^https?:\/\/qingyu-(?:media|proxy)\.localhost\//i.test(trimmed)
  ) {
    return trimmed;
  }
  const proxyOrigin = getLocalProxyOrigin();
  if (!proxyOrigin || !/^https:\/\//i.test(trimmed)) {
    return trimmed;
  }
  try {
    const target = new URL(trimmed);
    const needsProxy =
      options?.forceProxy === true ||
      /(?:^|\.)(?:mangadex\.(?:org|network)|wol\.moe|unglue\.it|17k\.com|deqixs\.com|deqitxt\.com|sjks88\.com|fanqianxs\.com|ranwena\.com|linovel\.net|qingrenyouxi\.com|yuwangshe\.one|haitangwx\.com|litmemo\.com|yuanqinovel\.com|kxgxs\.com|zaobook\.com|dsltools\.net|bqquge\.org|shuhaige\.net|jiuxiaozw\.com|miaodong\.cc|177picyy\.com|imh99\.top|rehanman\.com|jjmhw\.cc|hentaiclap\.com|woimh\.com|tu\.petatt\.cn|baozimh\.org|v2\.apikk\.top|6wm\.top|manhuauo\.com|wmh1234\.wszwhg\.net|image4\.wmanhua\.com|manhuaku\.com\.cn|guazicdn\.com|yqmh\.com|kgbook\.com|txt80\.cc|txt80\.com|luoxia123\.com|gushiwen\.cn|libgen\.gl|libgen\.bz|archive\.org|shencou\.net|wowenku\.com|trxs\.cc|qbtr\.cc|esjzone\.cc|p\.sda1\.dev|blxsw\.cc|dmxs\.org|cool18\.com|quanben\.io|img\.c0m\.io|wanwx\.com|bixiange\.top|dawenxue\.net|dephui\.com|alicesw\.homes|diyibanzhu\.me|roushuwu\.com|xbookcn\.net|sanjiusw\.com|rucedu\.net|bxetv\.com|ssdzgj\.com|bqg6\.com|txt808\.cc|txt8080\.com|8080txt\.com|txt8080\.cc|xuges\.com|bookstack\.cn)$/i.test(target.hostname);
    if (needsProxy && (typeof window === 'undefined' || target.origin !== window.location?.origin)) {
      return `${proxyOrigin}/__dev_opds_proxy?url=${encodeURIComponent(trimmed)}`;
    }
  } catch {
    // 忽略 URL 解析错误
  }
  return trimmed;
}
