/**
 * 晴语（LumiTalk）漫画详情页轻量在线章节预览 & 按需即时拉页客户端
 *
 * 支持：
 * - `mangadex_v5`：调用 `/manga/{id}/feed`（支持 offset/limit 分页），单话阅读时按需调用 `/at-home/server/{chapterId}`
 * - `peppercarrot_json`：拉取 `episodes.json` 分页预览，单话阅读时即时构建官方高清/省流分镜页链
 * - `comic_rss`：复用 RSS/Atom 提取器解析条漫篇章并即时返回单篇图片页链
 * - `bh3_html`：读取崩坏3 官方完整章节目录和每话原图
 * - `manhuazhijia_html`：读取分页国漫目录、作品章节和所选章节的原图
 * - `manhuaku_html`：读取分页中文目录、完整章节清单和所选章节的原图
 *
 * 安全与性能：
 * - 严格仅允许公网 HTTPS URL（禁止账号密码、敏感查询参数、路径穿越及本机/内网地址）；
 * - 8 秒请求超时保护，包括 MangaDex 章节目录连续翻页；
 * - 模块级 LRU 内存缓存（章节预览最多 30 条；单话页链最多 40 条，10 分钟 TTL 遵循 MangaDex 15 分钟节点时效）。
 */

import {
  clearMangaDexChapterPagesCache,
  resolveMangaDexChapterPagesCached as resolveSharedMangaDexPages,
  type ComicPageRef,
} from '../../components/reader/comicManifest';
import { buildLocalProxyUrl, isLocalProxyEndpointUrl } from '../../platform/desktopRuntime';
import { hasSensitiveCredentialsInUrl } from '../../domain/serviceAddress';
import { supportsComicDataSaverQuality } from '../../domain/comicSourceMetadata';
import { resolveMangaDexDevApiUrl } from './mangaDexWebTransport';
import { resolveMainlandComicDevUrl } from './mainlandComicWebTransport';
import {
  buildBh3ChaptersUrl,
  buildBh3ChapterUrl,
  parseBh3ComicChapters,
  parseBh3ComicPages,
  resolveBh3PreviewBookId,
} from './bh3ComicSource';
import {
  buildManhuakuChapterUrl,
  parseManhuakuChapters,
  parseManhuakuEntryChapter,
  parseManhuakuPages,
  resolveManhuakuWork,
} from './manhuakuComicSource';
import {
  buildManwaChapterUrl,
  parseManwaChapterPage,
  parseManwaChapters,
  resolveManwaPreviewWork,
} from './manwaComicSource';
import {
  buildKxManhuaChapterUrl,
  parseKxManhuaChapterPages,
  parseKxManhuaChapters,
  resolveKxManhuaWork,
} from './kxmanhuaComicSource';
import {
  buildZaimanhuaChapterUrl,
  buildZaimanhuaDetailUrl,
  parseZaimanhuaChapterPages,
  parseZaimanhuaChapters,
  resolveZaimanhuaWorkId,
} from './zaimanhuaComicSource';
import {
  buildGuazimanhuaChapterUrl,
  buildGuazimanhuaWorkUrl,
  parseGuazimanhuaChapterPages,
  parseGuazimanhuaChapters,
  resolveGuazimanhuaWorkId,
} from './guazimanhuaComicSource';
import {
  buildBzmangaChapterUrl,
  buildBzmangaWorkUrl,
  parseBzmangaChapterPages,
  parseBzmangaChapters,
  resolveBzmangaWorkSlug,
} from './bzmangaComicSource';
import {
  buildKanmanDetailUrl,
  parseKanmanChapterPages,
  parseKanmanChapters,
  resolveKanmanWorkId,
} from './kanmanComicSource';
import {
  buildRehanmanChapterUrl,
  buildRehanmanWorkUrl,
  parseRehanmanChapterPages,
  parseRehanmanChapters,
  resolveRehanmanWorkId,
} from './rehanmanComicSource';
import {
  buildJjmhwChapterUrl,
  buildJjmhwWorkUrl,
  parseJjmhwChapterPages,
  parseJjmhwChapters,
  resolveJjmhwWorkId,
} from './jjmhwComicSource';
import {
  buildHentaiclapReaderUrl,
  buildHentaiclapWorkUrl,
  parseHentaiclapGalleryChapters,
  parseHentaiclapReaderPages,
  resolveHentaiclapWorkId,
} from './hentaiclapComicSource';
import {
  buildWoimhChapterUrl,
  buildWoimhWorkUrl,
  parseWoimhChapterPages,
  parseWoimhChapters,
  resolveWoimhWorkId,
} from './woimhComicSource';
import {
  buildGodaChapterApiUrl,
  buildGodaMangaApiUrl,
  buildGodaWorkUrl,
  extractGodaMidFromDetail,
  parseGodaChapterPagesJson,
  parseGodaChaptersJson,
  resolveGodaWorkSlug,
} from './godaComicSource';
import {
  buildManhuauoChapterUrl,
  buildManhuauoWorkUrl,
  parseManhuauoChapterPages,
  parseManhuauoChapters,
  resolveManhuauoWorkId,
} from './manhuauoComicSource';
import {
  buildWmh1234ChapterUrl,
  buildWmh1234WorkUrl,
  isWmh1234PublicPageUrl,
  parseWmh1234ChapterPages,
  parseWmh1234Chapters,
  parseWmh1234ReaderRedirectUrl,
  resolveWmh1234WorkId,
} from './wmh1234ComicSource';
import {
  buildWmanhuaChaptersApiUrl,
  buildWmanhuaChapterUrl,
  buildWmanhuaWorkUrl,
  parseWmanhuaChapterPages,
  parseWmanhuaChaptersHtml,
  parseWmanhuaChaptersJson,
  resolveWmanhuaWorkId,
} from './wmanhuaComicSource';
import {
  buildManhuazhijiaChapterUrl,
  parseManhuazhijiaPages,
  parseManhuazhijiaWorkPage,
  resolveManhuazhijiaPreviewWork,
} from './manhuazhijiaComicSource';
import {
  buildWordPressComicPostApiUrl,
  getWordPressComicPostId,
  isWordPressComicCatalogUrl,
  parseWordPressComicPages,
} from './wordpressComicSource';
import type {
  BookSourceBookItem,
  BookSourceCatalog,
  BookSourceConfig,
  BookSourceProtocol,
} from '../../domain/types';
import {
  buildPepperCarrotVolumePayload,
  extractRssOrAtomComicItems,
  getChinesePepperCarrotEpisodes,
  getMangaDexChineseLanguages,
  MANGADEX_CHINESE_LANGUAGES,
  requiresMangaDexChinese,
  resolveMangaDexChapterPages,
  selectComicRssItem,
} from './comicSourceParser';

export const COMIC_PREVIEW_TIMEOUT_MS = 8_000;
export const COMIC_PREVIEW_CACHE_MAX = 30;
const COMIC_PREVIEW_MAX_RESPONSE_BYTES = 5 * 1024 * 1024;
const COMIC_PREVIEW_MAX_CHAPTERS = 60;
const COMIC_PREVIEW_LIMIT_CAP = 100;
const MANGADEX_PREVIEW_PAGE_BUDGET = 4;
const ONLINE_PAGES_CACHE_MAX = 40;
const ONLINE_PAGES_CACHE_TTL_MS = 10 * 60 * 1000;
const RAW_FEED_CACHE_MAX = 15;
const RAW_FEED_CACHE_TTL_MS = 10 * 60 * 1000;
const MANGADEX_RATINGS = new Set(['safe', 'suggestive', 'erotica', 'pornographic']);

export interface ComicPreviewChapter {
  index: number;
  id: string;
  title: string;
  chapterNumber?: string;
  volume?: string;
  language?: string;
  pagesCount?: number;
  scanlationCredit?: string;
}

export interface ComicChapterPreviewResult {
  chapters: ComicPreviewChapter[];
  totalCount: number;
  isOnlineStream: boolean;
  hasMoreChapters?: boolean;
  nextOffset?: number;
  note?: string;
}

export interface FetchComicChapterPreviewParams {
  book: BookSourceBookItem;
  source: Pick<BookSourceConfig, 'id' | 'catalogUrl' | 'mediaKind'>;
  catalog?: Pick<BookSourceCatalog, 'protocol' | 'sourceName'> | null;
  offset?: number;
  limit?: number;
  signal?: AbortSignal;
  fetchImpl?: (input: string, init?: RequestInit) => Promise<Response>;
  forceRefresh?: boolean;
}

export interface ResolveOnlineComicChapterPagesParams {
  protocol?: BookSourceProtocol;
  book: BookSourceBookItem;
  source: Pick<BookSourceConfig, 'id' | 'catalogUrl'>;
  chapter: ComicPreviewChapter;
  dataSaver?: boolean;
  signal?: AbortSignal;
  fetchImpl?: (input: string, init?: RequestInit) => Promise<Response>;
  forceRefresh?: boolean;
}

const previewLruCache = new Map<string, ComicChapterPreviewResult>();
const onlinePagesCache = new Map<string, { pages: ComicPageRef[]; expiresAt: number }>();
const rawFeedCache = new Map<string, { text: string; expiresAt: number }>();

function clonePreviewResult(
  result: ComicChapterPreviewResult
): ComicChapterPreviewResult {
  return {
    ...result,
    chapters: result.chapters.map((ch) => ({ ...ch })),
  };
}

function clonePageRefs(pages: readonly ComicPageRef[]): ComicPageRef[] {
  return pages.map((page) => ({ ...page }));
}

function getCachedPreview(key: string): ComicChapterPreviewResult | null {
  const hit = previewLruCache.get(key);
  if (!hit) return null;
  previewLruCache.delete(key);
  previewLruCache.set(key, hit);
  return clonePreviewResult(hit);
}

function setCachedPreview(key: string, value: ComicChapterPreviewResult): void {
  if (previewLruCache.has(key)) {
    previewLruCache.delete(key);
  }
  previewLruCache.set(key, clonePreviewResult(value));
  while (previewLruCache.size > COMIC_PREVIEW_CACHE_MAX) {
    const oldestKey = previewLruCache.keys().next().value;
    if (oldestKey === undefined) break;
    previewLruCache.delete(oldestKey);
  }
}

function getCachedPages(key: string): ComicPageRef[] | null {
  const hit = onlinePagesCache.get(key);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    onlinePagesCache.delete(key);
    return null;
  }
  onlinePagesCache.delete(key);
  onlinePagesCache.set(key, hit);
  return clonePageRefs(hit.pages);
}

function setCachedPages(key: string, pages: readonly ComicPageRef[]): void {
  if (onlinePagesCache.has(key)) {
    onlinePagesCache.delete(key);
  }
  onlinePagesCache.set(key, {
    pages: clonePageRefs(pages),
    expiresAt: Date.now() + ONLINE_PAGES_CACHE_TTL_MS,
  });
  while (onlinePagesCache.size > ONLINE_PAGES_CACHE_MAX) {
    const oldestKey = onlinePagesCache.keys().next().value;
    if (oldestKey === undefined) break;
    onlinePagesCache.delete(oldestKey);
  }
}

function getCachedRawFeed(url: string): string | null {
  const hit = rawFeedCache.get(url);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    rawFeedCache.delete(url);
    return null;
  }
  rawFeedCache.delete(url);
  rawFeedCache.set(url, hit);
  return hit.text;
}

function setCachedRawFeed(url: string, text: string): void {
  if (rawFeedCache.has(url)) {
    rawFeedCache.delete(url);
  }
  rawFeedCache.set(url, {
    text,
    expiresAt: Date.now() + RAW_FEED_CACHE_TTL_MS,
  });
  while (rawFeedCache.size > RAW_FEED_CACHE_MAX) {
    const oldestKey = rawFeedCache.keys().next().value;
    if (oldestKey === undefined) break;
    rawFeedCache.delete(oldestKey);
  }
}

/** 复用已通过目录解析的匿名 RSS 或 Pepper&Carrot 源。 */
export function rememberPublicComicFeed(url: string, text: string): void {
  const validated = validatePublicHttpsPreviewUrl(url);
  if (validated && text.length <= COMIC_PREVIEW_MAX_RESPONSE_BYTES) {
    setCachedRawFeed(validated.toString(), text);
  }
}

export function clearComicPreviewCache(): void {
  previewLruCache.clear();
  onlinePagesCache.clear();
  rawFeedCache.clear();
  clearMangaDexChapterPagesCache();
}

function isDisallowedHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }
  if (
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^0\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
  ) {
    return true;
  }
  if (/^(?:fc|fd|fe[89ab])/i.test(host)) {
    return true;
  }
  return false;
}

export function validatePublicHttpsPreviewUrl(rawUrl: string): URL | null {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 1000) return null;
  if (/[\0\r\n\\]/.test(trimmed)) return null;
  if (/%2e%2e/i.test(trimmed)) return null;
  if (/(?:^|\/)\.\.(?:\/|$)/.test(trimmed)) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password) return null;
  if (isDisallowedHost(parsed.hostname)) return null;
  if (hasSensitiveCredentialsInUrl(parsed.toString())) return null;
  if (/(?:^|\/)\.\.(?:\/|$)/.test(parsed.pathname)) return null;
  return parsed;
}

function resolvePreviewRelayUrl(targetUrl: string): string | null {
  return buildLocalProxyUrl(targetUrl);
}

function createAbortError(message = '章节预览请求已取消。'): Error {
  const error = new Error(message);
  error.name = 'AbortError';
  return error;
}

function normalizePagination(offset?: number, limit?: number): { offset: number; limit: number } {
  const safeOffset =
    typeof offset === 'number' && Number.isFinite(offset) && offset >= 0
      ? Math.floor(offset)
      : 0;
  const safeLimit =
    typeof limit === 'number' && Number.isFinite(limit) && limit >= 1
      ? Math.min(Math.floor(limit), COMIC_PREVIEW_LIMIT_CAP)
      : COMIC_PREVIEW_MAX_CHAPTERS;
  return { offset: safeOffset, limit: safeLimit };
}

async function fetchTextWithTimeout(params: {
  url: string;
  accept: string;
  method?: 'GET' | 'POST';
  publicOnly?: boolean;
  redirect?: RequestRedirect;
  validateFinalUrl?: (finalUrl: URL) => boolean;
  signal?: AbortSignal;
  timeoutMs?: number;
  fetchImpl?: (input: string, init?: RequestInit) => Promise<Response>;
}): Promise<string> {
  const validated = validatePublicHttpsPreviewUrl(params.url);
  if (!validated) {
    throw new Error('预览地址不符合安全规范（仅允许无凭证的公网 HTTPS 地址）。');
  }
  const requestUrl = validated.toString();
  const fetchFn = params.fetchImpl ?? globalThis.fetch.bind(globalThis);
  return withComicRequestTimeout(async (signal) => {
    const options: RequestInit = {
      method: params.method ?? 'GET',
      headers: { Accept: params.accept },
      signal,
      ...(params.publicOnly ? { credentials: 'omit', redirect: params.redirect ?? 'error' } : {}),
    };
    const relay = params.fetchImpl ? undefined : validated.origin === 'https://api.mangadex.org'
      ? resolveMangaDexDevApiUrl(requestUrl, options)
      : resolveMainlandComicDevUrl(requestUrl, options) ?? (params.publicOnly ? null : resolvePreviewRelayUrl(requestUrl));
    const response = await fetchFn(relay ?? requestUrl, relay ? { ...options, credentials: 'omit' } : options);
    if (!relay && params.validateFinalUrl && response.url && !isLocalProxyEndpointUrl(response.url)) {
      let finalParsed: URL | null = null;
      try {
        finalParsed = new URL(response.url);
      } catch {
        finalParsed = null;
      }
      if (!finalParsed || !params.validateFinalUrl(finalParsed)) {
        throw new Error('在线章节跳转到了不受信任的地址。');
      }
    }
    if (!response.ok) {
      throw new Error(`在线章节预览请求失败（HTTP ${response.status}）。`);
    }
    const contentLength = Number.parseInt(
      response.headers?.get?.('content-length') ?? '',
      10
    );
    if (
      Number.isFinite(contentLength) &&
      contentLength > COMIC_PREVIEW_MAX_RESPONSE_BYTES
    ) {
      throw new Error('在线章节目录体积超出安全上限，请直接进入阅读。');
    }
    const text = await response.text();
    if (text.length > COMIC_PREVIEW_MAX_RESPONSE_BYTES) {
      throw new Error('在线章节目录体积超出安全上限，请直接进入阅读。');
    }
    return text;
  }, {
    signal: params.signal,
    timeoutMs: params.timeoutMs,
    timeoutMessage: '获取在线章节预览超时，请稍后重试。',
  });
}

async function withComicRequestTimeout<T>(
  request: (signal: AbortSignal) => Promise<T>,
  { signal, timeoutMs = COMIC_PREVIEW_TIMEOUT_MS, timeoutMessage }: {
    signal?: AbortSignal;
    timeoutMs?: number;
    timeoutMessage: string;
  },
): Promise<T> {
  if (signal?.aborted) throw createAbortError();
  if (timeoutMs <= 0) throw new Error(timeoutMessage);
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  const interrupted = new Promise<never>((_, reject) => {
    const interrupt = (error: Error) => {
      reject(error);
      controller.abort();
    };
    timer = setTimeout(() => interrupt(new Error(timeoutMessage)), timeoutMs);
    onAbort = () => interrupt(createAbortError());
    signal?.addEventListener('abort', onAbort, { once: true });
  });
  try {
    return await Promise.race([interrupted, request(controller.signal)]);
  } finally {
    clearTimeout(timer);
    if (onAbort) signal?.removeEventListener('abort', onAbort);
  }
}

export function detectComicPreviewProtocol(
  book: BookSourceBookItem,
  source: Pick<BookSourceConfig, 'catalogUrl'>,
  catalog?: Pick<BookSourceCatalog, 'protocol'> | null
): BookSourceProtocol | null {
  if (resolveBh3PreviewBookId(source.catalogUrl, book.downloadUrl)) return 'bh3_html';
  if (resolveManhuakuWork(source.catalogUrl, book)) return 'manhuaku_html';
  if (resolveManhuazhijiaPreviewWork(source.catalogUrl, book.downloadUrl)) return 'manhuazhijia_html';
  if (resolveZaimanhuaWorkId(source.catalogUrl, book)) return 'zaimanhua_api';
  if (resolveGuazimanhuaWorkId(source.catalogUrl, book)) return 'guazimanhua_html';
  if (resolveBzmangaWorkSlug(source.catalogUrl, book)) return 'bzmanga_html';
  if (resolveKanmanWorkId(source.catalogUrl, book)) return 'kanman_api';
  if (resolveRehanmanWorkId(source.catalogUrl, book)) return 'rehanman_html';
  if (resolveJjmhwWorkId(source.catalogUrl, book)) return 'jjmhw_html';
  if (resolveHentaiclapWorkId(source.catalogUrl, book)) return 'hentaiclap_html';
  if (resolveWoimhWorkId(source.catalogUrl, book)) return 'woimh_html';
  if (resolveGodaWorkSlug(source.catalogUrl, book)) return 'goda_html';
  if (resolveManhuauoWorkId(source.catalogUrl, book)) return 'manhuauo_html';
  if (resolveWmh1234WorkId(source.catalogUrl, book)) return 'wmh1234_html';
  if (resolveWmanhuaWorkId(source.catalogUrl, book)) return 'wmanhua_html';
  if (
    catalog?.protocol === 'mangadex_v5' ||
    catalog?.protocol === 'peppercarrot_json' ||
    catalog?.protocol === 'comic_rss' ||
    catalog?.protocol === 'manwa_html' ||
    catalog?.protocol === 'kxmanhua_html' ||
    catalog?.protocol === 'zaimanhua_api' ||
    catalog?.protocol === 'guazimanhua_html' ||
    catalog?.protocol === 'bzmanga_html' ||
    catalog?.protocol === 'kanman_api' ||
    catalog?.protocol === 'rehanman_html' ||
    catalog?.protocol === 'jjmhw_html' ||
    catalog?.protocol === 'hentaiclap_html' ||
    catalog?.protocol === 'woimh_html' ||
    catalog?.protocol === 'goda_html' ||
    catalog?.protocol === 'manhuauo_html' ||
    catalog?.protocol === 'wmh1234_html' ||
    catalog?.protocol === 'wmanhua_html' ||
    catalog?.protocol === 'wordpress_comic'
  ) {
    return catalog.protocol;
  }
  const downloadLower = (book.downloadUrl ?? '').toLowerCase();
  const catalogLower = (source.catalogUrl ?? '').toLowerCase();
  if (
    downloadLower.includes('api.mangadex.org') ||
    catalogLower.includes('api.mangadex.org') ||
    book.id.startsWith('md-')
  ) {
    return 'mangadex_v5';
  }
  if (
    (downloadLower.includes('peppercarrot.com') &&
      (downloadLower.includes('episodes.json') ||
        downloadLower.includes('lumitalk_pc_'))) ||
    (catalogLower.includes('peppercarrot.com') &&
      catalogLower.includes('episodes.json'))
  ) {
    return 'peppercarrot_json';
  }
  if (
    downloadLower.includes('lumitalk_rss_') ||
    (!catalog?.protocol && (/\.(?:xml|rss|atom)(?:\?|$)/i.test(catalogLower) ||
      /\/(?:rss|feed)\/?(?:\?|$)/i.test(catalogLower)))
  ) {
    return 'comic_rss';
  }
  return null;
}

function synthesizeChapters(
  count: number,
  options: { isOnlineStream: boolean; note?: string; idPrefix: string; offset?: number; limit?: number }
): ComicChapterPreviewResult {
  const total = Math.max(0, Math.floor(count));
  const { offset, limit } = normalizePagination(options.offset, options.limit);
  const end = Math.min(total, offset + limit);
  const chapters: ComicPreviewChapter[] = [];
  for (let i = offset; i < end; i += 1) {
    chapters.push({
      index: i,
      id: `${options.idPrefix}-ch-${i + 1}`,
      title: `第 ${i + 1} 话`,
      chapterNumber: String(i + 1),
    });
  }
  const hasMoreChapters = end < total;
  return {
    chapters,
    totalCount: total,
    isOnlineStream: options.isOnlineStream,
    hasMoreChapters,
    ...(hasMoreChapters ? { nextOffset: end } : {}),
    ...(options.note ? { note: options.note } : {}),
  };
}

function readMangaDexScanlationCredit(relationships: unknown): string {
  if (!Array.isArray(relationships)) return '';
  const names = new Set<string>();
  for (const relationship of relationships) {
    if (relationship?.type !== 'scanlation_group') continue;
    const name: unknown = relationship.attributes?.name;
    if (typeof name !== 'string') continue;
    const cleanName = name.trim().replace(/\s+/g, ' ');
    if (cleanName) names.add(cleanName);
  }
  return [...names].join('、');
}

function parseMangaDexPreviewChapters(
  rawList: Record<string, unknown>[],
  limit: number,
  indexBase: number,
  preferredLanguages: readonly string[]
): ComicPreviewChapter[] {
  const readable = rawList.filter((ch) => {
    const attrs = ch.attributes as Record<string, unknown> | undefined;
    const pages = typeof attrs?.pages === 'number' ? attrs.pages : 0;
    return typeof ch.id === 'string' && ch.id.trim().length > 0 && pages > 0 && !attrs?.externalUrl;
  });

  const score = (attrs: Record<string, unknown>) => {
    const languageRank = preferredLanguages.indexOf(String(attrs.translatedLanguage ?? ''));
    const priority = languageRank < 0 ? 0 : preferredLanguages.length - languageRank;
    return priority + (typeof attrs.pages === 'number' ? Math.min(attrs.pages, 99) / 100 : 0);
  };

  const deduped = new Map<string, Record<string, unknown>>();
  for (const ch of readable) {
    const attrs = (ch.attributes as Record<string, unknown>) ?? {};
    const chNum =
      typeof attrs.chapter === 'string' && attrs.chapter.trim()
        ? attrs.chapter.trim()
        : String(ch.id);
    const prev = deduped.get(chNum);
    if (!prev) {
      deduped.set(chNum, ch);
      continue;
    }
    const prevAttrs = (prev.attributes as Record<string, unknown>) ?? {};
    if (score(attrs) > score(prevAttrs)) {
      deduped.set(chNum, ch);
    }
  }

  const ordered = Array.from(deduped.values()).sort((a, b) => {
    const aNum = Number.parseFloat(
      String((a.attributes as Record<string, unknown>)?.chapter ?? '')
    );
    const bNum = Number.parseFloat(
      String((b.attributes as Record<string, unknown>)?.chapter ?? '')
    );
    if (Number.isFinite(aNum) && Number.isFinite(bNum)) return aNum - bNum;
    return 0;
  });

  return ordered.slice(0, limit).map((ch, idx) => {
    const attrs = (ch.attributes as Record<string, unknown>) ?? {};
    const chapterNumber =
      typeof attrs.chapter === 'string' && attrs.chapter.trim()
        ? attrs.chapter.trim()
        : undefined;
    const volume =
      typeof attrs.volume === 'string' && attrs.volume.trim()
        ? attrs.volume.trim()
        : undefined;
    const language =
      typeof attrs.translatedLanguage === 'string' && attrs.translatedLanguage.trim()
        ? attrs.translatedLanguage.trim()
        : undefined;
    const pagesCount =
      typeof attrs.pages === 'number' && attrs.pages > 0
        ? attrs.pages
        : undefined;
    const scanlationCredit = readMangaDexScanlationCredit(ch.relationships);
    const rawTitle =
      typeof attrs.title === 'string' && attrs.title.trim()
        ? attrs.title.trim()
        : '';
    const displayNum = chapterNumber ?? String(indexBase + idx + 1);
    const title = rawTitle
      ? `第 ${displayNum} 话 · ${rawTitle}`
      : `第 ${displayNum} 话`;

    return {
      index: indexBase + idx,
      id: String(ch.id),
      title,
      ...(chapterNumber ? { chapterNumber } : {}),
      ...(volume ? { volume } : {}),
      ...(language ? { language } : {}),
      ...(pagesCount !== undefined ? { pagesCount } : {}),
      ...(scanlationCredit ? { scanlationCredit } : {}),
    };
  });
}

async function fetchMangaDexPreview(
  params: FetchComicChapterPreviewParams
): Promise<ComicChapterPreviewResult> {
  const { book, signal, fetchImpl } = params;
  const { offset, limit } = normalizePagination(params.offset, params.limit);

  let parsedDownload: URL | null = null;
  if (book.downloadUrl?.trim()) {
    parsedDownload = validatePublicHttpsPreviewUrl(book.downloadUrl);
    if (!parsedDownload) {
      throw new Error('预览地址不符合安全规范（仅允许无凭证的公网 HTTPS 地址）。');
    }
  }
  const pathMatch = parsedDownload?.pathname.match(/\/manga\/([^/]+)\/feed/i);
  const rawMangaId =
    pathMatch?.[1] ?? (book.id.startsWith('md-') ? book.id.slice(3) : '');
  const mangaId = decodeURIComponent(rawMangaId).trim();

  if (!mangaId || !/^[a-zA-Z0-9-]+$/.test(mangaId)) {
    throw new Error('MangaDex 漫画标识无效，无法拉取章节预览。');
  }

  const readRatings = (url: URL | null) => {
    if (url?.origin !== 'https://api.mangadex.org') return [];
    const values = url.searchParams.getAll('contentRating[]');
    return Array.from(new Set(values.filter((rating) => MANGADEX_RATINGS.has(rating))));
  };
  const feedRatings = readRatings(parsedDownload);
  const selectedRatings = feedRatings.length
    ? feedRatings
    : readRatings(validatePublicHttpsPreviewUrl(params.source.catalogUrl));
  const ratings = selectedRatings.length ? selectedRatings : ['safe', 'suggestive'];

  const buildFeedUrl = (langs: readonly string[], cursor: number, pageSize: number) => {
    const url = new URL(
      `https://api.mangadex.org/manga/${encodeURIComponent(mangaId)}/feed`
    );
    url.searchParams.set('limit', String(pageSize));
    if (cursor > 0) {
      url.searchParams.set('offset', String(cursor));
    }
    url.searchParams.set('order[chapter]', 'asc');
    url.searchParams.set('includeExternalUrl', '0');
    url.searchParams.append('includes[]', 'scanlation_group');
    for (const rating of ratings) url.searchParams.append('contentRating[]', rating);
    for (const lang of langs) {
      url.searchParams.append('translatedLanguage[]', lang);
    }
    return url.toString();
  };

  const chineseOnly = requiresMangaDexChinese(params.source.catalogUrl) || requiresMangaDexChinese(parsedDownload?.toString());
  const requestedLangs = parsedDownload
    ? parsedDownload.searchParams
        .getAll('translatedLanguage[]')
        .map((l) => l.trim())
        .filter((l) => /^[a-zA-Z0-9-]+$/.test(l))
    : [];
  const preferredLangs: readonly string[] = chineseOnly
    ? getMangaDexChineseLanguages(params.source.catalogUrl)
    : requestedLangs;
  const deadline = Date.now() + COMIC_PREVIEW_TIMEOUT_MS;
  const loadWindow = async (languages: readonly string[]) => {
    let chapters: ComicPreviewChapter[] = [];
    let nextOffset = offset;
    let totalCount = 0;
    let hasMoreChapters = false;
    for (let page = 0; page < MANGADEX_PREVIEW_PAGE_BUDGET; page += 1) {
      const text = await fetchTextWithTimeout({
        url: buildFeedUrl(languages, nextOffset, limit),
        accept: 'application/json',
        timeoutMs: deadline - Date.now(),
        signal,
        fetchImpl,
      });
      const parsed = JSON.parse(text) as { data?: unknown; total?: unknown };
      const rows = Array.isArray(parsed.data)
        ? parsed.data.filter((row): row is Record<string, unknown> => row !== null && typeof row === 'object')
        : [];
      const rawRowCount = Array.isArray(parsed.data) ? parsed.data.length : 0;
      nextOffset += rawRowCount;
      const upstreamTotal = typeof parsed.total === 'number' && Number.isFinite(parsed.total) && parsed.total >= 0
        ? parsed.total
        : undefined;
      totalCount = Math.max(nextOffset, upstreamTotal ?? 0);
      hasMoreChapters = rawRowCount > 0 &&
        (upstreamTotal !== undefined ? nextOffset < upstreamTotal : rawRowCount >= limit);
      const eligible = chineseOnly ? rows.filter((row) => {
        const attrs = row.attributes as Record<string, unknown> | undefined;
        return preferredLangs.includes(String(attrs?.translatedLanguage ?? ''));
      }) : rows;
      chapters = parseMangaDexPreviewChapters(eligible, limit, offset, languages);
      if (!hasMoreChapters && offset === 0) totalCount = chapters.length;
      if (chapters.length > 0 || !hasMoreChapters) break;
    }
    return { chapters, totalCount, hasMoreChapters, nextOffset };
  };

  let window = await loadWindow(preferredLangs);
  const fallbackLangs = [...MANGADEX_CHINESE_LANGUAGES, 'en'];
  if (!chineseOnly && !window.chapters.length && !window.hasMoreChapters && offset === 0 &&
    preferredLangs.length > 0 && !fallbackLangs.every((lang) => preferredLangs.includes(lang))) {
    window = await loadWindow(fallbackLangs);
  }
  const { chapters, totalCount, hasMoreChapters, nextOffset } = window;
  const note =
    hasMoreChapters ? '可继续加载更多站内章节。' : chapters.length === 0
      ? (chineseOnly ? '暂无站内可读的中文章节。' : '暂无站内可读章节。')
      : '在线按需加载图片。';

  return {
    chapters,
    totalCount,
    isOnlineStream: true,
    hasMoreChapters,
    ...(hasMoreChapters ? { nextOffset } : {}),
    note,
  };
}

interface PepperCarrotEpisodeRaw {
  name: string;
  total_pages: number;
  translated_languages?: string[];
}

function resolvePepperCarrotEpisodesUrl(
  book: BookSourceBookItem,
  source: Pick<BookSourceConfig, 'catalogUrl'>
): string {
  if (book.downloadUrl?.trim()) {
    const parsedDownload = validatePublicHttpsPreviewUrl(book.downloadUrl);
    if (!parsedDownload) {
      throw new Error('预览地址不符合安全规范（仅允许无凭证的公网 HTTPS 地址）。');
    }
    const clean = new URL(parsedDownload.toString());
    clean.search = '';
    return clean.toString();
  }
  const fallback = source.catalogUrl.split('?')[0] ?? '';
  if (!validatePublicHttpsPreviewUrl(fallback)) {
    throw new Error('预览地址不符合安全规范（仅允许无凭证的公网 HTTPS 地址）。');
  }
  return fallback;
}

async function fetchPepperCarrotEpisodesList(params: {
  episodesUrl: string;
  signal?: AbortSignal;
  fetchImpl?: (input: string, init?: RequestInit) => Promise<Response>;
  forceRefresh?: boolean;
}): Promise<PepperCarrotEpisodeRaw[]> {
  let text = params.forceRefresh ? null : getCachedRawFeed(params.episodesUrl);
  if (text === null) {
    text = await fetchTextWithTimeout({
      url: params.episodesUrl,
      accept: 'application/json',
      signal: params.signal,
      fetchImpl: params.fetchImpl,
    });
    setCachedRawFeed(params.episodesUrl, text);
  }
  const parsed = JSON.parse(text) as unknown;
  if (!Array.isArray(parsed)) {
    throw new Error('episodes.json 格式异常。');
  }
  const episodes = (parsed as Array<Record<string, unknown>>)
    .filter(
      (ep) =>
        ep &&
        typeof ep.name === 'string' &&
        /^ep\d+/i.test(ep.name) &&
        typeof ep.total_pages === 'number' &&
        ep.total_pages > 0
    )
    .map((ep) => ({
      name: String(ep.name),
      total_pages: Number(ep.total_pages),
      translated_languages: Array.isArray(ep.translated_languages)
        ? ep.translated_languages.filter((l): l is string => typeof l === 'string')
        : undefined,
    }));
  return getChinesePepperCarrotEpisodes(episodes);
}

async function fetchPepperCarrotPreview(
  params: FetchComicChapterPreviewParams
): Promise<ComicChapterPreviewResult> {
  const { book, source, signal, fetchImpl } = params;
  const { offset, limit } = normalizePagination(params.offset, params.limit);

  let parsedDownload: URL | null = null;
  if (book.downloadUrl?.trim()) {
    parsedDownload = validatePublicHttpsPreviewUrl(book.downloadUrl);
    if (!parsedDownload) {
      throw new Error('预览地址不符合安全规范（仅允许无凭证的公网 HTTPS 地址）。');
    }
  }
  const singleEp = parsedDownload?.searchParams.get('lumitalk_pc_ep');
  const episodesUrl = resolvePepperCarrotEpisodesUrl(book, source);

  const episodes = await fetchPepperCarrotEpisodesList({
    episodesUrl,
    signal,
    fetchImpl,
    forceRefresh: params.forceRefresh,
  });
  const valid = singleEp ? episodes.filter((episode) => episode.name === singleEp) : episodes;
  const chapters: ComicPreviewChapter[] = valid.slice(offset, offset + limit).map((ep, idx) => {
    const epNum = ep.name.match(/^ep(\d+)/i)?.[1] ?? String(offset + idx + 1).padStart(2, '0');
    const numLabel = String(Number.parseInt(epNum, 10) || offset + idx + 1);
    const slug = ep.name.replace(/^ep\d+_?/i, '').replace(/[-_]+/g, ' ').trim();
    return {
      index: offset + idx,
      id: ep.name,
      title: `第 ${numLabel} 话 · ${slug || ep.name}`,
      chapterNumber: numLabel,
      language: 'cn',
      pagesCount: ep.total_pages,
    };
  });

  const nextOffsetCandidate = offset + chapters.length;
  const hasMoreChapters = nextOffsetCandidate < valid.length;
  return {
    chapters,
    totalCount: valid.length,
    isOnlineStream: true,
    hasMoreChapters,
    ...(hasMoreChapters ? { nextOffset: nextOffsetCandidate } : {}),
    note: valid.length ? '官方 CC-BY 全彩图源，在线按需加载图片。' : '暂无可读的简体中文章节。',
  };
}

function resolveComicRssFeedUrl(
  book: BookSourceBookItem,
  source: Pick<BookSourceConfig, 'catalogUrl'>
): string {
  if (book.downloadUrl?.trim()) {
    const parsedDownload = validatePublicHttpsPreviewUrl(book.downloadUrl);
    if (!parsedDownload) {
      throw new Error('预览地址不符合安全规范（仅允许无凭证的公网 HTTPS 地址）。');
    }
    const clean = new URL(parsedDownload.toString());
    clean.searchParams.delete('lumitalk_rss_mode');
    clean.searchParams.delete('lumitalk_rss_idx');
    clean.searchParams.delete('lumitalk_rss_item');
    clean.searchParams.delete('lumitalk_rss_book');
    return clean.toString();
  }
  return source.catalogUrl;
}

async function fetchComicRssXmlCached(params: {
  feedUrl: string;
  signal?: AbortSignal;
  fetchImpl?: (input: string, init?: RequestInit) => Promise<Response>;
  forceRefresh?: boolean;
}): Promise<string> {
  const cached = params.forceRefresh ? null : getCachedRawFeed(params.feedUrl);
  if (cached !== null) return cached;
  const xmlText = await fetchTextWithTimeout({
    url: params.feedUrl,
    accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml',
    signal: params.signal,
    fetchImpl: params.fetchImpl,
  });
  setCachedRawFeed(params.feedUrl, xmlText);
  return xmlText;
}

async function fetchComicRssPreview(
  params: FetchComicChapterPreviewParams
): Promise<ComicChapterPreviewResult> {
  const { book, source, signal, fetchImpl } = params;
  const { offset, limit } = normalizePagination(params.offset, params.limit);

  let parsedDownload: URL | null = null;
  if (book.downloadUrl?.trim()) {
    parsedDownload = validatePublicHttpsPreviewUrl(book.downloadUrl);
    if (!parsedDownload) {
      throw new Error('预览地址不符合安全规范（仅允许无凭证的公网 HTTPS 地址）。');
    }
  }
  const feedUrl = resolveComicRssFeedUrl(book, source);
  const xmlText = await fetchComicRssXmlCached({ feedUrl, signal, fetchImpl, forceRefresh: params.forceRefresh });

  const { items } = extractRssOrAtomComicItems(xmlText, feedUrl);
  const isSingle = parsedDownload?.searchParams.has('lumitalk_rss_idx') ||
    parsedDownload?.searchParams.has('lumitalk_rss_item');
  const selected = isSingle && parsedDownload ? selectComicRssItem(items, parsedDownload, book.id) : undefined;
  if (isSingle && !selected) throw new Error('此篇漫画已移出订阅目录，请刷新后选择仍可阅读的篇目。');
  const available = selected ? [selected] : items;
  const sliced = available.slice(offset, offset + limit);
  const chapters: ComicPreviewChapter[] = sliced.map((item, idx) => ({
    index: offset + idx,
    id: item.id,
    title: item.title,
    chapterNumber: String(offset + idx + 1),
    pagesCount: item.images.length,
  }));

  const nextOffsetCandidate = offset + chapters.length;
  const hasMoreChapters = nextOffsetCandidate < available.length;
  return {
    chapters,
    totalCount: available.length,
    isOnlineStream: true,
    hasMoreChapters,
    ...(hasMoreChapters ? { nextOffset: nextOffsetCandidate } : {}),
    note: 'RSS 条漫在线直读，点击篇章即可展开。',
  };
}

async function fetchBh3ChaptersForPreview(
  url: string,
  bookId: string,
  options: Pick<FetchComicChapterPreviewParams, 'signal' | 'fetchImpl' | 'forceRefresh'>,
) {
  const cached = options.forceRefresh ? null : getCachedRawFeed(url);
  const text = cached ?? await fetchTextWithTimeout({
    url, accept: 'application/json', publicOnly: true, signal: options.signal, fetchImpl: options.fetchImpl,
  });
  const chapters = parseBh3ComicChapters(text, bookId);
  if (cached === null && chapters.length) setCachedRawFeed(url, text);
  return chapters;
}

async function fetchManhuazhijiaWork(
  url: string,
  options: Pick<FetchComicChapterPreviewParams, 'signal' | 'fetchImpl' | 'forceRefresh'>,
) {
  const cached = options.forceRefresh ? null : getCachedRawFeed(url);
  const html = cached ?? await fetchTextWithTimeout({
    url, accept: 'text/html', publicOnly: true, signal: options.signal, fetchImpl: options.fetchImpl,
  });
  const detail = parseManhuazhijiaWorkPage(html, url);
  if (cached === null) setCachedRawFeed(url, html);
  return detail;
}

/**
 * 拉取漫画详情页的轻量在线章节预览清单（支持 offset/limit 分页、8 秒超时与 30 条 LRU 内存缓存）。
 */
export async function fetchComicChapterPreviewList(
  params: FetchComicChapterPreviewParams
): Promise<ComicChapterPreviewResult> {
  const { book, source, catalog } = params;
  const { offset, limit } = normalizePagination(params.offset, params.limit);
  const cacheKey = `${source.id}|${source.catalogUrl}|${book.id}|${book.downloadUrl ?? book.path}|o=${offset}|l=${limit}`;
  const cached = params.forceRefresh ? null : getCachedPreview(cacheKey);
  if (cached) {
    return cached;
  }

  const protocol = detectComicPreviewProtocol(book, source, catalog);
  let result: ComicChapterPreviewResult;

  if (protocol === 'mangadex_v5') {
    result = await fetchMangaDexPreview({ ...params, offset, limit });
  } else if (protocol === 'wordpress_comic') {
    let catalogUrl: URL;
    try { catalogUrl = new URL(source.catalogUrl); } catch { throw new Error('177 漫画目录地址无效。'); }
    if (!isWordPressComicCatalogUrl(catalogUrl)) throw new Error('177 漫画目录地址无效。');
    const postId = getWordPressComicPostId(book.downloadUrl ?? '');
    if (!postId) throw new Error('177 漫画作品地址无效。');
    const apiUrl = buildWordPressComicPostApiUrl(postId);
    const cachedPost = params.forceRefresh ? null : getCachedRawFeed(apiUrl);
    const rawPostText = cachedPost ?? await fetchTextWithTimeout({
      url: apiUrl,
      accept: 'application/json',
      publicOnly: true,
      signal: params.signal,
      fetchImpl: params.fetchImpl,
    });
    if (cachedPost === null) setCachedRawFeed(apiUrl, rawPostText);
    let rawPost: unknown;
    try { rawPost = JSON.parse(rawPostText); } catch { throw new Error('177 漫画作品详情返回格式异常。'); }
    const pages = parseWordPressComicPages(rawPost, apiUrl);
    if (!pages.length) throw new Error('177 漫画图集没有返回可读页图。');
    const chapters: ComicPreviewChapter[] = offset === 0
      ? [{ index: 0, id: postId, title: `完整图集（${pages.length} 页）`, chapterNumber: '1', pagesCount: pages.length, language: 'zh-CN' }]
      : [];
    result = {
      chapters,
      totalCount: 1,
      isOnlineStream: true,
      hasMoreChapters: false,
    };
  } else if (protocol === 'manwa_html') {
    const work = resolveManwaPreviewWork(source.catalogUrl, book);
    if (!work) throw new Error('漫蛙作品地址无效。');
    const cachedDetail = params.forceRefresh ? null : getCachedRawFeed(work.url);
    const detail = cachedDetail ?? await fetchTextWithTimeout({
      url: work.url,
      accept: 'text/html',
      signal: params.signal,
      fetchImpl: params.fetchImpl,
    });
    if (cachedDetail === null) setCachedRawFeed(work.url, detail);
    const entries = parseManwaChapters(detail);
    const chapters: ComicPreviewChapter[] = entries.slice(offset, offset + limit).map((entry, index) => ({
      ...entry,
      index: offset + index,
      language: 'zh',
    }));
    const nextOffset = offset + chapters.length;
    const hasMoreChapters = nextOffset < entries.length;
    result = {
      chapters,
      totalCount: entries.length,
      isOnlineStream: true,
      hasMoreChapters,
      ...(hasMoreChapters ? { nextOffset } : {}),
    };
  } else if (protocol === 'zaimanhua_api') {
    const comicId = resolveZaimanhuaWorkId(source.catalogUrl, book);
    if (!comicId) throw new Error('再漫画作品地址无效。');
    const detailUrl = buildZaimanhuaDetailUrl(comicId);
    const cachedDetail = params.forceRefresh ? null : getCachedRawFeed(detailUrl);
    const detail = cachedDetail ?? await fetchTextWithTimeout({
      url: detailUrl,
      accept: 'application/json',
      publicOnly: true,
      signal: params.signal,
      fetchImpl: params.fetchImpl,
    });
    if (cachedDetail === null) setCachedRawFeed(detailUrl, detail);
    const entries = parseZaimanhuaChapters(detail);
    const chapters: ComicPreviewChapter[] = entries.slice(offset, offset + limit).map((entry, index) => ({
      ...entry,
      index: offset + index,
      language: 'zh-CN',
    }));
    const nextOffset = offset + chapters.length;
    const hasMoreChapters = nextOffset < entries.length;
    result = {
      chapters,
      totalCount: entries.length,
      isOnlineStream: true,
      hasMoreChapters,
      ...(hasMoreChapters ? { nextOffset } : {}),
    };
  } else if (protocol === 'guazimanhua_html') {
    const comicId = resolveGuazimanhuaWorkId(source.catalogUrl, book);
    if (!comicId) throw new Error('瓜子漫画作品地址无效。');
    const detailUrl = buildGuazimanhuaWorkUrl(comicId);
    const cachedDetail = params.forceRefresh ? null : getCachedRawFeed(detailUrl);
    const detail = cachedDetail ?? await fetchTextWithTimeout({
      url: detailUrl,
      accept: 'text/html',
      publicOnly: true,
      signal: params.signal,
      fetchImpl: params.fetchImpl,
    });
    if (cachedDetail === null) setCachedRawFeed(detailUrl, detail);
    const entries = parseGuazimanhuaChapters(detail);
    const chapters: ComicPreviewChapter[] = entries.slice(offset, offset + limit).map((entry, index) => ({
      ...entry,
      index: offset + index,
      language: 'zh-CN',
    }));
    const nextOffset = offset + chapters.length;
    const hasMoreChapters = nextOffset < entries.length;
    result = {
      chapters,
      totalCount: entries.length,
      isOnlineStream: true,
      hasMoreChapters,
      ...(hasMoreChapters ? { nextOffset } : {}),
    };
  } else if (protocol === 'bzmanga_html') {
    const slug = resolveBzmangaWorkSlug(source.catalogUrl, book);
    if (!slug) throw new Error('包子漫画作品地址无效。');
    const detailUrl = buildBzmangaWorkUrl(slug);
    const cachedDetail = params.forceRefresh ? null : getCachedRawFeed(detailUrl);
    const detail = cachedDetail ?? await fetchTextWithTimeout({
      url: detailUrl,
      accept: 'text/html',
      publicOnly: true,
      signal: params.signal,
      fetchImpl: params.fetchImpl,
    });
    if (cachedDetail === null) setCachedRawFeed(detailUrl, detail);
    const entries = parseBzmangaChapters(detail, slug);
    const chapters: ComicPreviewChapter[] = entries.slice(offset, offset + limit).map((entry, index) => ({
      ...entry,
      index: offset + index,
      language: 'zh-CN',
    }));
    const nextOffset = offset + chapters.length;
    const hasMoreChapters = nextOffset < entries.length;
    result = {
      chapters,
      totalCount: entries.length,
      isOnlineStream: true,
      hasMoreChapters,
      ...(hasMoreChapters ? { nextOffset } : {}),
    };
  } else if (protocol === 'kanman_api') {
    const comicId = resolveKanmanWorkId(source.catalogUrl, book);
    if (!comicId) throw new Error('看漫作品地址无效。');
    const detailUrl = buildKanmanDetailUrl(comicId);
    const cachedDetail = params.forceRefresh ? null : getCachedRawFeed(detailUrl);
    const detail = cachedDetail ?? await fetchTextWithTimeout({
      url: detailUrl,
      accept: 'application/json',
      publicOnly: true,
      signal: params.signal,
      fetchImpl: params.fetchImpl,
    });
    if (cachedDetail === null) setCachedRawFeed(detailUrl, detail);
    const entries = parseKanmanChapters(detail);
    const chapters: ComicPreviewChapter[] = entries.slice(offset, offset + limit).map((entry, index) => ({
      ...entry,
      index: offset + index,
      language: 'zh-CN',
    }));
    const nextOffset = offset + chapters.length;
    const hasMoreChapters = nextOffset < entries.length;
    result = {
      chapters,
      totalCount: entries.length,
      isOnlineStream: true,
      hasMoreChapters,
      ...(hasMoreChapters ? { nextOffset } : {}),
    };
  } else if (protocol === 'rehanman_html') {
    const workId = resolveRehanmanWorkId(source.catalogUrl, book);
    if (!workId) throw new Error('Rehanman 作品地址无效。');
    const detailUrl = buildRehanmanWorkUrl(workId);
    const cachedDetail = params.forceRefresh ? null : getCachedRawFeed(detailUrl);
    const detail = cachedDetail ?? await fetchTextWithTimeout({
      url: detailUrl,
      accept: 'text/html',
      publicOnly: true,
      signal: params.signal,
      fetchImpl: params.fetchImpl,
    });
    if (cachedDetail === null) setCachedRawFeed(detailUrl, detail);
    const entries = parseRehanmanChapters(detail, workId);
    const chapters: ComicPreviewChapter[] = entries.slice(offset, offset + limit).map((entry, index) => ({
      ...entry,
      index: offset + index,
      language: 'zh-CN',
    }));
    const nextOffset = offset + chapters.length;
    const hasMoreChapters = nextOffset < entries.length;
    result = {
      chapters,
      totalCount: entries.length,
      isOnlineStream: true,
      hasMoreChapters,
      ...(hasMoreChapters ? { nextOffset } : {}),
    };
  } else if (protocol === 'jjmhw_html') {
    const workId = resolveJjmhwWorkId(source.catalogUrl, book);
    if (!workId) throw new Error('漫小肆作品地址无效。');
    const detailUrl = buildJjmhwWorkUrl(workId);
    const cachedDetail = params.forceRefresh ? null : getCachedRawFeed(detailUrl);
    const detail = cachedDetail ?? await fetchTextWithTimeout({
      url: detailUrl,
      accept: 'text/html',
      publicOnly: true,
      signal: params.signal,
      fetchImpl: params.fetchImpl,
    });
    if (cachedDetail === null) setCachedRawFeed(detailUrl, detail);
    const entries = parseJjmhwChapters(detail);
    const chapters: ComicPreviewChapter[] = entries.slice(offset, offset + limit).map((entry, index) => ({
      ...entry,
      index: offset + index,
      language: 'zh',
    }));
    const nextOffset = offset + chapters.length;
    const hasMoreChapters = nextOffset < entries.length;
    result = {
      chapters,
      totalCount: entries.length,
      isOnlineStream: true,
      hasMoreChapters,
      ...(hasMoreChapters ? { nextOffset } : {}),
    };
  } else if (protocol === 'hentaiclap_html') {
    const workId = resolveHentaiclapWorkId(source.catalogUrl, book);
    if (!workId) throw new Error('HentaiClap 作品地址无效。');
    const detailUrl = buildHentaiclapWorkUrl(workId);
    const cachedDetail = params.forceRefresh ? null : getCachedRawFeed(detailUrl);
    const detail = cachedDetail ?? await fetchTextWithTimeout({
      url: detailUrl,
      accept: 'text/html',
      publicOnly: true,
      signal: params.signal,
      fetchImpl: params.fetchImpl,
    });
    if (cachedDetail === null) setCachedRawFeed(detailUrl, detail);
    const entries = parseHentaiclapGalleryChapters(detail, workId);
    const chapters: ComicPreviewChapter[] = entries.slice(offset, offset + limit).map((entry, index) => ({
      ...entry,
      index: offset + index,
      language: 'zh',
    }));
    result = {
      chapters,
      totalCount: entries.length,
      isOnlineStream: true,
      hasMoreChapters: false,
    };
  } else if (protocol === 'woimh_html') {
    const workId = resolveWoimhWorkId(source.catalogUrl, book);
    if (!workId) throw new Error('我爱漫画作品地址无效。');
    const detailUrl = buildWoimhWorkUrl(workId);
    const cachedDetail = params.forceRefresh ? null : getCachedRawFeed(detailUrl);
    const detail = cachedDetail ?? await fetchTextWithTimeout({
      url: detailUrl,
      accept: 'text/html',
      publicOnly: true,
      signal: params.signal,
      fetchImpl: params.fetchImpl,
    });
    if (cachedDetail === null) setCachedRawFeed(detailUrl, detail);
    const entries = parseWoimhChapters(detail);
    const chapters: ComicPreviewChapter[] = entries.slice(offset, offset + limit).map((entry, index) => ({
      ...entry,
      index: offset + index,
      language: 'zh',
    }));
    const nextOffset = offset + chapters.length;
    const hasMoreChapters = nextOffset < entries.length;
    result = {
      chapters,
      totalCount: entries.length,
      isOnlineStream: true,
      hasMoreChapters,
      ...(hasMoreChapters ? { nextOffset } : {}),
    };
  } else if (protocol === 'goda_html') {
    const slug = resolveGodaWorkSlug(source.catalogUrl, book);
    if (!slug) throw new Error('GoDa 漫画作品地址无效。');
    const detailUrl = buildGodaWorkUrl(slug);
    const cachedDetail = params.forceRefresh ? null : getCachedRawFeed(detailUrl);
    const detail = cachedDetail ?? await fetchTextWithTimeout({
      url: detailUrl,
      accept: 'text/html',
      publicOnly: true,
      signal: params.signal,
      fetchImpl: params.fetchImpl,
    });
    if (cachedDetail === null) setCachedRawFeed(detailUrl, detail);
    const mid = extractGodaMidFromDetail(detail);
    if (!mid) throw new Error('该作品在 GoDa 漫画暂无可用章节目录或已下架。');
    const apiUrl = buildGodaMangaApiUrl(mid);
    const cachedApi = params.forceRefresh ? null : getCachedRawFeed(apiUrl);
    const apiJson = cachedApi ?? await fetchTextWithTimeout({
      url: apiUrl,
      accept: 'application/json',
      publicOnly: true,
      signal: params.signal,
      fetchImpl: params.fetchImpl,
    });
    if (cachedApi === null) setCachedRawFeed(apiUrl, apiJson);
    const entries = parseGodaChaptersJson(apiJson);
    const chapters: ComicPreviewChapter[] = entries.slice(offset, offset + limit).map((entry, index) => ({
      ...entry,
      index: offset + index,
      language: 'zh',
    }));
    const nextOffset = offset + chapters.length;
    const hasMoreChapters = nextOffset < entries.length;
    result = {
      chapters,
      totalCount: entries.length,
      isOnlineStream: true,
      hasMoreChapters,
      ...(hasMoreChapters ? { nextOffset } : {}),
    };
  } else if (protocol === 'manhuauo_html') {
    const workId = resolveManhuauoWorkId(source.catalogUrl, book);
    if (!workId) throw new Error('喵趣漫画作品地址无效。');
    const detailUrl = buildManhuauoWorkUrl(workId);
    const cachedDetail = params.forceRefresh ? null : getCachedRawFeed(detailUrl);
    const detail = cachedDetail ?? await fetchTextWithTimeout({
      url: detailUrl,
      accept: 'text/html',
      publicOnly: true,
      signal: params.signal,
      fetchImpl: params.fetchImpl,
    });
    if (cachedDetail === null) setCachedRawFeed(detailUrl, detail);
    const entries = parseManhuauoChapters(detail, workId);
    const chapters: ComicPreviewChapter[] = entries.slice(offset, offset + limit).map((entry, index) => ({
      ...entry,
      index: offset + index,
      language: 'zh',
    }));
    const nextOffset = offset + chapters.length;
    const hasMoreChapters = nextOffset < entries.length;
    result = {
      chapters,
      totalCount: entries.length,
      isOnlineStream: true,
      hasMoreChapters,
      ...(hasMoreChapters ? { nextOffset } : {}),
    };
  } else if (protocol === 'wmh1234_html') {
    const workId = resolveWmh1234WorkId(source.catalogUrl, book);
    if (!workId) throw new Error('漫画1234 作品地址无效。');
    const detailUrl = buildWmh1234WorkUrl(workId);
    const cachedDetail = params.forceRefresh ? null : getCachedRawFeed(detailUrl);
    const detail = cachedDetail ?? await fetchTextWithTimeout({
      url: detailUrl,
      accept: 'text/html',
      publicOnly: true,
      signal: params.signal,
      fetchImpl: params.fetchImpl,
    });
    if (cachedDetail === null) setCachedRawFeed(detailUrl, detail);
    const entries = parseWmh1234Chapters(detail, workId);
    const chapters: ComicPreviewChapter[] = entries.slice(offset, offset + limit).map((entry, index) => ({
      ...entry,
      index: offset + index,
      language: 'zh',
    }));
    const nextOffset = offset + chapters.length;
    const hasMoreChapters = nextOffset < entries.length;
    result = {
      chapters,
      totalCount: entries.length,
      isOnlineStream: true,
      hasMoreChapters,
      ...(hasMoreChapters ? { nextOffset } : {}),
    };
  } else if (protocol === 'wmanhua_html') {
    const workId = resolveWmanhuaWorkId(source.catalogUrl, book);
    if (!workId) throw new Error('W漫画 作品地址无效。');
    const apiUrl = buildWmanhuaChaptersApiUrl(workId);
    const cacheKey = `wmanhua-chapters:${workId}`;
    const cachedRaw = params.forceRefresh ? null : getCachedRawFeed(cacheKey);
    let entries;
    if (cachedRaw !== null) {
      entries = cachedRaw.trim().startsWith('{')
        ? parseWmanhuaChaptersJson(cachedRaw, workId)
        : parseWmanhuaChaptersHtml(cachedRaw, workId);
    } else {
      try {
        const json = await fetchTextWithTimeout({
          url: apiUrl,
          accept: 'application/json',
          method: 'POST',
          publicOnly: true,
          signal: params.signal,
          fetchImpl: params.fetchImpl,
        });
        entries = parseWmanhuaChaptersJson(json, workId);
        setCachedRawFeed(cacheKey, json);
      } catch {
        const detailHtml = await fetchTextWithTimeout({
          url: buildWmanhuaWorkUrl(workId),
          accept: 'text/html',
          publicOnly: true,
          signal: params.signal,
          fetchImpl: params.fetchImpl,
        });
        entries = parseWmanhuaChaptersHtml(detailHtml, workId);
        setCachedRawFeed(cacheKey, detailHtml);
      }
    }
    const chapters: ComicPreviewChapter[] = entries.slice(offset, offset + limit).map((entry, index) => ({
      ...entry,
      index: offset + index,
      language: 'zh',
    }));
    const nextOffset = offset + chapters.length;
    const hasMoreChapters = nextOffset < entries.length;
    result = {
      chapters,
      totalCount: entries.length,
      isOnlineStream: true,
      hasMoreChapters,
      ...(hasMoreChapters ? { nextOffset } : {}),
    };
  } else if (protocol === 'kxmanhua_html') {
    const work = resolveKxManhuaWork(source.catalogUrl, book);
    if (!work) throw new Error('开心看漫画作品地址无效。');
    const cachedDetail = params.forceRefresh ? null : getCachedRawFeed(work.url);
    const detail = cachedDetail ?? await fetchTextWithTimeout({
      url: work.url,
      accept: 'text/html',
      publicOnly: true,
      signal: params.signal,
      fetchImpl: params.fetchImpl,
    });
    if (cachedDetail === null) setCachedRawFeed(work.url, detail);
    const entries = parseKxManhuaChapters(detail, work.id);
    const chapters: ComicPreviewChapter[] = entries.slice(offset, offset + limit).map((entry, index) => ({
      ...entry,
      index: offset + index,
      language: 'zh-CN',
    }));
    const nextOffset = offset + chapters.length;
    const hasMoreChapters = nextOffset < entries.length;
    result = {
      chapters,
      totalCount: entries.length,
      isOnlineStream: true,
      hasMoreChapters,
      ...(hasMoreChapters ? { nextOffset } : {}),
    };
  } else if (protocol === 'peppercarrot_json') {
    result = await fetchPepperCarrotPreview({ ...params, offset, limit });
  } else if (protocol === 'comic_rss') {
    result = await fetchComicRssPreview({ ...params, offset, limit });
  } else if (protocol === 'manhuaku_html') {
    const work = resolveManhuakuWork(source.catalogUrl, book);
    if (!work) throw new Error('漫画库作品地址无效。');
    const cachedDetail = params.forceRefresh ? null : getCachedRawFeed(work.url);
    const options = { accept: 'text/html', publicOnly: true, signal: params.signal, fetchImpl: params.fetchImpl } as const;
    const detail = cachedDetail ?? await fetchTextWithTimeout({ ...options, url: work.url });
    const chapterUrl = parseManhuakuEntryChapter(detail, work);
    const cachedReader = params.forceRefresh ? null : getCachedRawFeed(chapterUrl);
    const reader = cachedReader ?? await fetchTextWithTimeout({ ...options, url: chapterUrl });
    const entries = parseManhuakuChapters(reader, work);
    if (cachedDetail === null) setCachedRawFeed(work.url, detail);
    if (cachedReader === null) setCachedRawFeed(chapterUrl, reader);
    const chapters: ComicPreviewChapter[] = entries.slice(offset, offset + limit).map((entry, index) => ({
      ...entry,
      index: offset + index,
      language: 'zh',
    }));
    const nextOffset = offset + chapters.length;
    const hasMoreChapters = nextOffset < entries.length;
    result = {
      chapters,
      totalCount: entries.length,
      isOnlineStream: true,
      hasMoreChapters,
      ...(hasMoreChapters ? { nextOffset } : {}),
    };
  } else if (protocol === 'bh3_html' || protocol === 'manhuazhijia_html') {
    const bh3BookId = protocol === 'bh3_html' ? resolveBh3PreviewBookId(source.catalogUrl, book.downloadUrl) : null;
    const url = bh3BookId ? buildBh3ChaptersUrl(bh3BookId) :
      resolveManhuazhijiaPreviewWork(source.catalogUrl, book.downloadUrl);
    if (!url) throw new Error('漫画作品地址无效。');
    const entries = bh3BookId
      ? await fetchBh3ChaptersForPreview(url, bh3BookId, params)
      : (await fetchManhuazhijiaWork(url, params)).chapters;
    const language = bh3BookId ? 'zh-cn' : book.comicLanguageTag;
    const chapters: ComicPreviewChapter[] = entries.slice(offset, offset + limit).map((entry, index) => ({
      ...entry,
      index: offset + index,
      ...(language ? { language } : {}),
    }));
    const nextOffset = offset + chapters.length;
    const hasMoreChapters = nextOffset < entries.length;
    result = {
      chapters,
      totalCount: entries.length,
      isOnlineStream: true,
      hasMoreChapters,
      ...(hasMoreChapters ? { nextOffset } : {}),
    };
  } else if (book.chapterCount && book.chapterCount > 0) {
    result = synthesizeChapters(book.chapterCount, {
      isOnlineStream: book.format !== 'cbz',
      idPrefix: book.id,
      offset,
      limit,
      note:
        book.format === 'cbz'
          ? 'CBZ 本地归档漫画，导入后离线畅读。'
          : '进入阅读后自动解析完整章节列表。',
    });
  } else {
    result = {
      chapters: [],
      totalCount: 0,
      isOnlineStream: book.format !== 'cbz',
      hasMoreChapters: false,
      note: '点击「开始阅读」后自动解析章节列表。',
    };
  }

  if (result.chapters.length > 0) {
    setCachedPreview(cacheKey, result);
  }

  return clonePreviewResult(result);
}

/**
 * 带 10 分钟内存缓存的 MangaDex 单话按需图片解析（遵循官方 15 分钟 at-home 节点有效期）。
 */
export async function resolveMangaDexChapterPagesCached(params: {
  chapterId: string;
  dataSaver?: boolean;
  signal?: AbortSignal;
  fetchImpl?: (input: string, init?: RequestInit) => Promise<Response>;
  forceRefresh?: boolean;
}): Promise<ComicPageRef[]> {
  const pages = await resolveSharedMangaDexPages({
    chapterId: params.chapterId,
    dataSaver: params.dataSaver ?? false,
    signal: params.signal,
    forceRefresh: params.forceRefresh,
    resolver: ({ chapterId, dataSaver }) => withComicRequestTimeout(
      (signal) => resolveMangaDexChapterPages({ chapterId, dataSaver, signal, fetchImpl: params.fetchImpl }),
      { timeoutMessage: '获取 MangaDex 图片线路超时，请重试。' },
    ),
  });
  return clonePageRefs(pages);
}

/**
 * 在线漫画单话即时按需拉页，无需下载整本漫画。
 */
export async function resolveOnlineComicChapterPages(
  params: ResolveOnlineComicChapterPagesParams
): Promise<ComicPageRef[]> {
  const protocol =
    params.protocol ?? detectComicPreviewProtocol(params.book, params.source, null);
  if (!protocol) {
    throw new Error('该漫画源暂不支持在线即时流式阅读。');
  }

  if (protocol === 'mangadex_v5') {
    const allowedLanguages = getMangaDexChineseLanguages(params.source.catalogUrl);
    if ((requiresMangaDexChinese(params.source.catalogUrl) || requiresMangaDexChinese(params.book.downloadUrl)) &&
        params.chapter.language && !allowedLanguages.includes(params.chapter.language)) {
      throw new Error('此漫画源仅提供中文章节，请重新选择章节。');
    }
    return resolveMangaDexChapterPagesCached({
      chapterId: params.chapter.id,
      dataSaver: params.dataSaver,
      signal: params.signal,
      fetchImpl: params.fetchImpl,
      forceRefresh: params.forceRefresh,
    });
  }

  const effectiveDataSaver = supportsComicDataSaverQuality(protocol) ? Boolean(params.dataSaver) : false;
  const cacheKey = `${protocol}|${params.source.id}|${params.source.catalogUrl}|${params.book.id}|${params.book.downloadUrl ?? params.book.path}|${params.chapter.id}|ds=${effectiveDataSaver ? 1 : 0}`;
  const cached = params.forceRefresh ? null : getCachedPages(cacheKey);
  if (cached) return cached;

  if (protocol === 'wordpress_comic') {
    let catalogUrl: URL;
    try { catalogUrl = new URL(params.source.catalogUrl); } catch { throw new Error('177 漫画目录地址无效。'); }
    if (!isWordPressComicCatalogUrl(catalogUrl)) throw new Error('177 漫画目录地址无效。');
    const postId = getWordPressComicPostId(params.book.downloadUrl ?? '');
    if (!postId || params.chapter.id !== postId) throw new Error('177 漫画图集编号不匹配。');
    const apiUrl = buildWordPressComicPostApiUrl(postId);
    const cachedPost = params.forceRefresh ? null : getCachedRawFeed(apiUrl);
    const rawPostText = cachedPost ?? await fetchTextWithTimeout({
      url: apiUrl,
      accept: 'application/json',
      publicOnly: true,
      signal: params.signal,
      fetchImpl: params.fetchImpl,
    });
    if (cachedPost === null) setCachedRawFeed(apiUrl, rawPostText);
    let rawPost: unknown;
    try { rawPost = JSON.parse(rawPostText); } catch { throw new Error('177 漫画作品详情返回格式异常。'); }
    const pages = parseWordPressComicPages(rawPost, apiUrl);
    if (!pages.length) throw new Error('177 漫画图集没有返回可读页图。');
    setCachedPages(cacheKey, pages);
    return clonePageRefs(pages);
  }

  if (protocol === 'manwa_html') {
    const work = resolveManwaPreviewWork(params.source.catalogUrl, params.book);
    if (!work) throw new Error('漫蛙作品地址无效。');
    const chapterId = params.chapter.id;
    if (!/^\d{1,12}$/.test(chapterId)) throw new Error('漫蛙章节地址无效。');
    let detailUrl = getCachedRawFeed(work.url);
    if (detailUrl === null || params.forceRefresh) {
      detailUrl = await fetchTextWithTimeout({
        url: work.url,
        accept: 'text/html',
        signal: params.signal,
        fetchImpl: params.fetchImpl,
      });
      setCachedRawFeed(work.url, detailUrl);
    }
    const chapters = parseManwaChapters(detailUrl);
    if (!chapters.some((chapter) => chapter.id === chapterId)) {
      throw new Error('漫蛙未在当前作品目录中找到该章节。');
    }
    const firstUrl = buildManwaChapterUrl(chapterId);
    let firstHtml = getCachedRawFeed(firstUrl);
    if (firstHtml === null || params.forceRefresh) {
      firstHtml = await fetchTextWithTimeout({
        url: firstUrl,
        accept: 'text/html',
        signal: params.signal,
        fetchImpl: params.fetchImpl,
      });
      setCachedRawFeed(firstUrl, firstHtml);
    }
    const first = parseManwaChapterPage(firstHtml, firstUrl);
    if (!first.pages.length) throw new Error('漫蛙章节没有返回可读取页图。');
    const allPages = [...first.pages];
    if (first.totalPages > 1) {
      const rest = await Promise.all(Array.from({ length: first.totalPages - 1 }, async (_, index) => {
        const pageNo = index + 2;
        const url = buildManwaChapterUrl(chapterId, pageNo);
        let html = getCachedRawFeed(url);
        if (html === null || params.forceRefresh) {
          html = await fetchTextWithTimeout({
            url,
            accept: 'text/html',
            signal: params.signal,
            fetchImpl: params.fetchImpl,
          });
          setCachedRawFeed(url, html);
        }
        const parsed = parseManwaChapterPage(html, url, allPages.length);
        if (!parsed.pages.length) throw new Error(`漫蛙章节第 ${pageNo} 页没有返回可读取页图。`);
        return parsed.pages;
      }));
      for (const pages of rest) allPages.push(...pages.map((page, index) => ({ ...page, index: allPages.length + index })));
    }
    setCachedPages(cacheKey, allPages);
    return clonePageRefs(allPages);
  }

  if (protocol === 'zaimanhua_api') {
    const comicId = resolveZaimanhuaWorkId(params.source.catalogUrl, params.book);
    if (!comicId) throw new Error('再漫画作品地址无效。');
    const url = buildZaimanhuaChapterUrl(comicId, params.chapter.id);
    const cachedText = params.forceRefresh ? null : getCachedRawFeed(url);
    const rawText = cachedText ?? await fetchTextWithTimeout({
      url,
      accept: 'application/json',
      publicOnly: true,
      signal: params.signal,
      fetchImpl: params.fetchImpl,
    });
    if (cachedText === null) setCachedRawFeed(url, rawText);
    const pages = parseZaimanhuaChapterPages(rawText);
    setCachedPages(cacheKey, pages);
    return clonePageRefs(pages);
  }

  if (protocol === 'guazimanhua_html') {
    const comicId = resolveGuazimanhuaWorkId(params.source.catalogUrl, params.book);
    if (!comicId) throw new Error('瓜子漫画作品地址无效。');
    const url = buildGuazimanhuaChapterUrl(params.chapter.id);
    const cachedHtml = params.forceRefresh ? null : getCachedRawFeed(url);
    const html = cachedHtml ?? await fetchTextWithTimeout({
      url,
      accept: 'text/html',
      publicOnly: true,
      signal: params.signal,
      fetchImpl: params.fetchImpl,
    });
    if (cachedHtml === null) setCachedRawFeed(url, html);
    const pages = parseGuazimanhuaChapterPages(html);
    setCachedPages(cacheKey, pages);
    return clonePageRefs(pages);
  }

  if (protocol === 'bzmanga_html') {
    const slug = resolveBzmangaWorkSlug(params.source.catalogUrl, params.book);
    if (!slug) throw new Error('包子漫画作品地址无效。');
    const url = buildBzmangaChapterUrl(slug, params.chapter.id);
    const cachedHtml = params.forceRefresh ? null : getCachedRawFeed(url);
    const html = cachedHtml ?? await fetchTextWithTimeout({
      url,
      accept: 'text/html',
      publicOnly: true,
      signal: params.signal,
      fetchImpl: params.fetchImpl,
    });
    if (cachedHtml === null) setCachedRawFeed(url, html);
    const pages = parseBzmangaChapterPages(html, slug);
    setCachedPages(cacheKey, pages);
    return clonePageRefs(pages);
  }

  if (protocol === 'kanman_api') {
    const comicId = resolveKanmanWorkId(params.source.catalogUrl, params.book);
    if (!comicId) throw new Error('看漫作品地址无效。');
    const detailUrl = buildKanmanDetailUrl(comicId);
    const cachedDetail = params.forceRefresh ? null : getCachedRawFeed(detailUrl);
    const detail = cachedDetail ?? await fetchTextWithTimeout({
      url: detailUrl,
      accept: 'application/json',
      publicOnly: true,
      signal: params.signal,
      fetchImpl: params.fetchImpl,
    });
    if (cachedDetail === null) setCachedRawFeed(detailUrl, detail);
    const pages = parseKanmanChapterPages(detail, params.chapter.id);
    setCachedPages(cacheKey, pages);
    return clonePageRefs(pages);
  }

  if (protocol === 'rehanman_html') {
    const workId = resolveRehanmanWorkId(params.source.catalogUrl, params.book);
    if (!workId) throw new Error('Rehanman 作品地址无效。');
    const url = buildRehanmanChapterUrl(workId, params.chapter.id);
    const cachedHtml = params.forceRefresh ? null : getCachedRawFeed(url);
    const html = cachedHtml ?? await fetchTextWithTimeout({
      url,
      accept: 'text/html',
      publicOnly: true,
      signal: params.signal,
      fetchImpl: params.fetchImpl,
    });
    if (cachedHtml === null) setCachedRawFeed(url, html);
    const pages = parseRehanmanChapterPages(html, workId);
    setCachedPages(cacheKey, pages);
    return clonePageRefs(pages);
  }

  if (protocol === 'jjmhw_html') {
    const workId = resolveJjmhwWorkId(params.source.catalogUrl, params.book);
    if (!workId) throw new Error('漫小肆作品地址无效。');
    const url = buildJjmhwChapterUrl(params.chapter.id);
    const cachedHtml = params.forceRefresh ? null : getCachedRawFeed(url);
    const html = cachedHtml ?? await fetchTextWithTimeout({
      url,
      accept: 'text/html',
      publicOnly: true,
      signal: params.signal,
      fetchImpl: params.fetchImpl,
    });
    if (cachedHtml === null) setCachedRawFeed(url, html);
    const pages = parseJjmhwChapterPages(html);
    setCachedPages(cacheKey, pages);
    return clonePageRefs(pages);
  }

  if (protocol === 'hentaiclap_html') {
    const workId = resolveHentaiclapWorkId(params.source.catalogUrl, params.book);
    if (!workId) throw new Error('HentaiClap 作品地址无效。');
    const url = buildHentaiclapReaderUrl(workId);
    const cachedHtml = params.forceRefresh ? null : getCachedRawFeed(url);
    const html = cachedHtml ?? await fetchTextWithTimeout({
      url,
      accept: 'text/html',
      publicOnly: true,
      signal: params.signal,
      fetchImpl: params.fetchImpl,
    });
    if (cachedHtml === null) setCachedRawFeed(url, html);
    const pages = parseHentaiclapReaderPages(html);
    setCachedPages(cacheKey, pages);
    return clonePageRefs(pages);
  }

  if (protocol === 'woimh_html') {
    const workId = resolveWoimhWorkId(params.source.catalogUrl, params.book);
    if (!workId) throw new Error('我爱漫画作品地址无效。');
    const url = buildWoimhChapterUrl(params.chapter.id);
    const cachedHtml = params.forceRefresh ? null : getCachedRawFeed(url);
    const html = cachedHtml ?? await fetchTextWithTimeout({
      url,
      accept: 'text/html',
      publicOnly: true,
      signal: params.signal,
      fetchImpl: params.fetchImpl,
    });
    if (cachedHtml === null) setCachedRawFeed(url, html);
    const pages = parseWoimhChapterPages(html, workId);
    setCachedPages(cacheKey, pages);
    return clonePageRefs(pages);
  }

  if (protocol === 'goda_html') {
    const slug = resolveGodaWorkSlug(params.source.catalogUrl, params.book);
    if (!slug) throw new Error('GoDa 漫画作品地址无效。');
    const detailUrl = buildGodaWorkUrl(slug);
    const cachedDetail = params.forceRefresh ? null : getCachedRawFeed(detailUrl);
    const detail = cachedDetail ?? await fetchTextWithTimeout({
      url: detailUrl,
      accept: 'text/html',
      publicOnly: true,
      signal: params.signal,
      fetchImpl: params.fetchImpl,
    });
    if (cachedDetail === null) setCachedRawFeed(detailUrl, detail);
    const mid = extractGodaMidFromDetail(detail);
    if (!mid) throw new Error('该作品在 GoDa 漫画暂无可用章节目录或已下架。');
    const url = buildGodaChapterApiUrl(mid, params.chapter.id);
    const cachedJson = params.forceRefresh ? null : getCachedRawFeed(url);
    const json = cachedJson ?? await fetchTextWithTimeout({
      url,
      accept: 'application/json',
      publicOnly: true,
      signal: params.signal,
      fetchImpl: params.fetchImpl,
    });
    if (cachedJson === null) setCachedRawFeed(url, json);
    const pages = parseGodaChapterPagesJson(json);
    setCachedPages(cacheKey, pages);
    return clonePageRefs(pages);
  }

  if (protocol === 'manhuauo_html') {
    const workId = resolveManhuauoWorkId(params.source.catalogUrl, params.book);
    if (!workId) throw new Error('喵趣漫画作品地址无效。');
    const url = buildManhuauoChapterUrl(params.chapter.id);
    const cachedHtml = params.forceRefresh ? null : getCachedRawFeed(url);
    const html = cachedHtml ?? await fetchTextWithTimeout({
      url,
      accept: 'text/html',
      publicOnly: true,
      signal: params.signal,
      fetchImpl: params.fetchImpl,
    });
    if (cachedHtml === null) setCachedRawFeed(url, html);
    const pages = parseManhuauoChapterPages(html);
    setCachedPages(cacheKey, pages);
    return clonePageRefs(pages);
  }

  if (protocol === 'wmh1234_html') {
    const workId = resolveWmh1234WorkId(params.source.catalogUrl, params.book);
    if (!workId) throw new Error('漫画1234 作品地址无效。');
    const url = buildWmh1234ChapterUrl(workId, params.chapter.id);
    const cachedHtml = params.forceRefresh ? null : getCachedRawFeed(url);
    const interstitial = cachedHtml ?? await fetchTextWithTimeout({
      url,
      accept: 'text/html',
      publicOnly: true,
      redirect: 'follow',
      validateFinalUrl: isWmh1234PublicPageUrl,
      signal: params.signal,
      fetchImpl: params.fetchImpl,
    });
    if (cachedHtml === null) setCachedRawFeed(url, interstitial);
    const readerUrl = parseWmh1234ReaderRedirectUrl(interstitial);
    const readerHtml = readerUrl
      ? await fetchTextWithTimeout({
          url: readerUrl,
          accept: 'text/html',
          publicOnly: true,
          redirect: 'follow',
          validateFinalUrl: isWmh1234PublicPageUrl,
          signal: params.signal,
          fetchImpl: params.fetchImpl,
        })
      : interstitial;
    const pages = parseWmh1234ChapterPages(readerHtml);
    setCachedPages(cacheKey, pages);
    return clonePageRefs(pages);
  }

  if (protocol === 'wmanhua_html') {
    const workId = resolveWmanhuaWorkId(params.source.catalogUrl, params.book);
    if (!workId) throw new Error('W漫画 作品地址无效。');
    const url = buildWmanhuaChapterUrl(workId, params.chapter.id);
    const cachedHtml = params.forceRefresh ? null : getCachedRawFeed(url);
    const html = cachedHtml ?? await fetchTextWithTimeout({
      url,
      accept: 'text/html',
      publicOnly: true,
      signal: params.signal,
      fetchImpl: params.fetchImpl,
    });
    if (cachedHtml === null) setCachedRawFeed(url, html);
    const pages = parseWmanhuaChapterPages(html);
    setCachedPages(cacheKey, pages);
    return clonePageRefs(pages);
  }

  if (protocol === 'kxmanhua_html') {
    const work = resolveKxManhuaWork(params.source.catalogUrl, params.book);
    if (!work) throw new Error('开心看漫画作品地址无效。');
    const chapterId = params.chapter.id;
    if (!/^\d{1,12}$/.test(chapterId)) throw new Error('开心看漫画章节地址无效。');
    const cachedDetail = params.forceRefresh ? null : getCachedRawFeed(work.url);
    const detail = cachedDetail ?? await fetchTextWithTimeout({
      url: work.url,
      accept: 'text/html',
      publicOnly: true,
      signal: params.signal,
      fetchImpl: params.fetchImpl,
    });
    if (cachedDetail === null) setCachedRawFeed(work.url, detail);
    if (!parseKxManhuaChapters(detail, work.id).some((chapter) => chapter.id === chapterId)) {
      throw new Error('开心看漫画未在当前作品目录中找到该章节。');
    }
    const url = buildKxManhuaChapterUrl(work.id, chapterId);
    const cachedHtml = params.forceRefresh ? null : getCachedRawFeed(url);
    const html = cachedHtml ?? await fetchTextWithTimeout({
      url,
      accept: 'text/html',
      publicOnly: true,
      signal: params.signal,
      fetchImpl: params.fetchImpl,
    });
    if (cachedHtml === null) setCachedRawFeed(url, html);
    const pages = parseKxManhuaChapterPages(html, url, work.id);
    if (!pages.length) throw new Error('开心看漫画这一话没有返回可读取页图。');
    setCachedPages(cacheKey, pages);
    return clonePageRefs(pages);
  }

  if (protocol === 'manhuaku_html') {
    const work = resolveManhuakuWork(params.source.catalogUrl, params.book);
    if (!work) throw new Error('漫画库作品地址无效。');
    const url = buildManhuakuChapterUrl(work, params.chapter.id);
    const cachedHtml = params.forceRefresh ? null : getCachedRawFeed(url);
    const html = cachedHtml ?? await fetchTextWithTimeout({
      url, accept: 'text/html', publicOnly: true, signal: params.signal, fetchImpl: params.fetchImpl,
    });
    const pages = parseManhuakuPages(html, work);
    setCachedPages(cacheKey, pages);
    return clonePageRefs(pages);
  }

  if (protocol === 'bh3_html') {
    const bookId = resolveBh3PreviewBookId(params.source.catalogUrl, params.book.downloadUrl);
    if (!bookId) throw new Error('崩坏3 漫画作品地址无效。');
    const url = buildBh3ChapterUrl(bookId, params.chapter.id);
    const html = await fetchTextWithTimeout({
      url, accept: 'text/html', publicOnly: true, signal: params.signal, fetchImpl: params.fetchImpl,
    });
    const pages = parseBh3ComicPages(html, bookId, params.chapter.id);
    setCachedPages(cacheKey, pages);
    return clonePageRefs(pages);
  }

  if (protocol === 'manhuazhijia_html') {
    const workUrl = resolveManhuazhijiaPreviewWork(params.source.catalogUrl, params.book.downloadUrl);
    if (!workUrl) throw new Error('漫画之家作品地址无效。');
    const { work, chapters } = await fetchManhuazhijiaWork(workUrl, params);
    if (!chapters.some((chapter) => chapter.id === params.chapter.id)) {
      throw new Error('漫画之家未在当前作品中找到该章节。');
    }
    const url = buildManhuazhijiaChapterUrl(params.chapter.id);
    const html = await fetchTextWithTimeout({
      url, accept: 'text/html', publicOnly: true, signal: params.signal, fetchImpl: params.fetchImpl,
    });
    const pages = parseManhuazhijiaPages(html, work);
    setCachedPages(cacheKey, pages);
    return clonePageRefs(pages);
  }

  if (protocol === 'peppercarrot_json') {
    const episodesUrl = resolvePepperCarrotEpisodesUrl(params.book, params.source);
    const episodes = await fetchPepperCarrotEpisodesList({
      episodesUrl,
      signal: params.signal,
      fetchImpl: params.fetchImpl,
      forceRefresh: params.forceRefresh,
    });
    const target =
      episodes.find((ep) => ep.name === params.chapter.id) ??
      episodes.find((ep) => {
        const epNum = ep.name.match(/^ep(\d+)/i)?.[1];
        return epNum && params.chapter.chapterNumber
          ? Number.parseInt(epNum, 10) === Number.parseInt(params.chapter.chapterNumber, 10)
          : false;
      });
    if (!target) {
      throw new Error('未找到对应的 Pepper&Carrot 漫画章节。');
    }
    const payload = buildPepperCarrotVolumePayload(
      [target],
      `${episodesUrl}?lumitalk_pc_ep=${encodeURIComponent(target.name)}`
    );
    const rawPages = payload.chapters[0]?.pages ?? [];
    if (rawPages.length === 0) {
      throw new Error('该章节暂无可显示的漫画图片页。');
    }
    const pages: ComicPageRef[] = params.dataSaver
      ? rawPages.map((p) => ({
          ...p,
          src: p.fallbackSrc ?? p.src,
          sourceQuality: p.fallbackSrc ? 'saver' as const : p.sourceQuality,
          fallbackSrc: p.src,
        }))
      : rawPages;
    setCachedPages(cacheKey, pages);
    return clonePageRefs(pages);
  }

  if (protocol === 'comic_rss') {
    const feedUrl = resolveComicRssFeedUrl(params.book, params.source);
    const xmlText = await fetchComicRssXmlCached({
      feedUrl,
      signal: params.signal,
      fetchImpl: params.fetchImpl,
      forceRefresh: params.forceRefresh,
    });
    const { items } = extractRssOrAtomComicItems(xmlText, feedUrl);
    if (items.length === 0) {
      throw new Error('该 RSS 漫画源暂未提取到可显示的漫画图片。');
    }
    const selection = params.book.downloadUrl ? validatePublicHttpsPreviewUrl(params.book.downloadUrl) : null;
    const isSingle = selection?.searchParams.has('lumitalk_rss_idx') || selection?.searchParams.has('lumitalk_rss_item');
    const targetItem = isSingle && selection
      ? selectComicRssItem(items, selection, params.book.id)
      : items.find((item) => item.id === params.chapter.id);
    if (!targetItem || targetItem.images.length === 0) {
      throw new Error('该章节暂无可显示的条漫图片。');
    }
    const pages: ComicPageRef[] = targetItem.images.map((img, idx) => ({
      index: idx,
      src: img.src,
      ...(img.alt ? { alt: img.alt } : {}),
    }));
    setCachedPages(cacheKey, pages);
    return clonePageRefs(pages);
  }

  throw new Error('该漫画源暂不支持在线即时流式阅读。');
}
