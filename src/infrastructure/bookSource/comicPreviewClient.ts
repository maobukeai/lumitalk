/**
 * 晴语（LumiTalk）漫画详情页轻量在线章节预览 & 按需即时拉页客户端
 *
 * 支持：
 * - `mangadex_v5`：调用 `/manga/{id}/feed`（支持 offset/limit 分页），单话阅读时按需调用 `/at-home/server/{chapterId}`
 * - `peppercarrot_json`：拉取 `episodes.json` 分页预览，单话阅读时即时构建官方高清/省流分镜页链
 * - `comic_rss`：复用 RSS/Atom 提取器解析条漫篇章并即时返回单篇图片页链
 *
 * 安全与性能：
 * - 严格仅允许公网 HTTPS URL（禁止账号密码、敏感查询参数、路径穿越及本机/内网地址）；
 * - 8 秒超时 AbortController 保护；
 * - 模块级 LRU 内存缓存（章节预览最多 30 条；单话页链最多 40 条，10 分钟 TTL 遵循 MangaDex 15 分钟节点时效）。
 */

import type { ComicPageRef } from '../../components/reader/comicManifest';
import { hasSensitiveCredentialsInUrl } from '../../domain/serviceAddress';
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
  isMangaDexChineseLanguage,
  MANGADEX_CHINESE_LANGUAGES,
  requiresMangaDexChinese,
  resolveMangaDexChapterPages,
} from './comicSourceParser';

export const COMIC_PREVIEW_TIMEOUT_MS = 8_000;
export const COMIC_PREVIEW_CACHE_MAX = 30;
const COMIC_PREVIEW_MAX_RESPONSE_BYTES = 5 * 1024 * 1024;
const COMIC_PREVIEW_MAX_CHAPTERS = 60;
const COMIC_PREVIEW_LIMIT_CAP = 100;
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
}

export interface ResolveOnlineComicChapterPagesParams {
  protocol?: BookSourceProtocol;
  book: BookSourceBookItem;
  source: Pick<BookSourceConfig, 'id' | 'catalogUrl'>;
  chapter: ComicPreviewChapter;
  dataSaver?: boolean;
  signal?: AbortSignal;
  fetchImpl?: (input: string, init?: RequestInit) => Promise<Response>;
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

export function clearComicPreviewCache(): void {
  previewLruCache.clear();
  onlinePagesCache.clear();
  rawFeedCache.clear();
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

function resolveRequestUrl(targetUrl: string, hasCustomFetch: boolean): string {
  if (
    !hasCustomFetch &&
    typeof window !== 'undefined' &&
    window.location &&
    /^(?:localhost|127\.0\.0\.1|\[::1\])$/i.test(window.location.hostname)
  ) {
    return `${window.location.origin}/__dev_opds_proxy?url=${encodeURIComponent(targetUrl)}`;
  }
  return targetUrl;
}

function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError';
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
  signal?: AbortSignal;
  fetchImpl?: (input: string, init?: RequestInit) => Promise<Response>;
}): Promise<string> {
  const validated = validatePublicHttpsPreviewUrl(params.url);
  if (!validated) {
    throw new Error('预览地址不符合安全规范（仅允许无凭证的公网 HTTPS 地址）。');
  }
  if (params.signal?.aborted) {
    throw createAbortError();
  }

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, COMIC_PREVIEW_TIMEOUT_MS);

  const onExternalAbort = () => controller.abort();
  params.signal?.addEventListener('abort', onExternalAbort, { once: true });

  const hasCustomFetch = typeof params.fetchImpl === 'function';
  const fetchFn = params.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const requestUrl = resolveRequestUrl(validated.toString(), hasCustomFetch);

  try {
    const response = await fetchFn(requestUrl, {
      method: 'GET',
      headers: { Accept: params.accept },
      signal: controller.signal,
    });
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
  } catch (err) {
    if (timedOut) {
      throw new Error('获取在线章节预览超时，请稍后重试。');
    }
    if (params.signal?.aborted) {
      throw createAbortError();
    }
    throw err;
  } finally {
    clearTimeout(timer);
    params.signal?.removeEventListener('abort', onExternalAbort);
  }
}

function detectPreviewProtocol(
  book: BookSourceBookItem,
  source: Pick<BookSourceConfig, 'catalogUrl'>,
  catalog?: Pick<BookSourceCatalog, 'protocol'> | null
): BookSourceProtocol | null {
  if (
    catalog?.protocol === 'mangadex_v5' ||
    catalog?.protocol === 'peppercarrot_json' ||
    catalog?.protocol === 'comic_rss'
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
    /\.(?:xml|rss|atom)(?:\?|$)/i.test(catalogLower) ||
    /\/(?:rss|feed)\/?(?:\?|$)/i.test(catalogLower)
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

function parseMangaDexPreviewChapters(
  rawList: Record<string, unknown>[],
  limit: number,
  indexBase = 0
): ComicPreviewChapter[] {
  const readable = rawList.filter((ch) => {
    const attrs = ch.attributes as Record<string, unknown> | undefined;
    const pages = typeof attrs?.pages === 'number' ? attrs.pages : 0;
    return pages > 0 && !attrs?.externalUrl;
  });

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
    const prevLang = String(prevAttrs.translatedLanguage ?? '');
    const curLang = String(attrs.translatedLanguage ?? '');
    const prevScore =
      (prevLang === 'zh' ? 30 : prevLang === 'zh-hk' ? 20 : 10) +
      (typeof prevAttrs.pages === 'number' ? Math.min(prevAttrs.pages, 99) / 100 : 0);
    const curScore =
      (curLang === 'zh' ? 30 : curLang === 'zh-hk' ? 20 : 10) +
      (typeof attrs.pages === 'number' ? Math.min(attrs.pages, 99) / 100 : 0);
    if (curScore > prevScore) {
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

  const buildFeedUrl = (langs: readonly string[]) => {
    const url = new URL(
      `https://api.mangadex.org/manga/${encodeURIComponent(mangaId)}/feed`
    );
    url.searchParams.set('limit', String(limit));
    if (offset > 0) {
      url.searchParams.set('offset', String(offset));
    }
    url.searchParams.set('order[chapter]', 'asc');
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
  const chineseLangs = requestedLangs.filter(isMangaDexChineseLanguage);
  const preferredLangs: readonly string[] = chineseOnly
    ? chineseLangs.length ? chineseLangs : MANGADEX_CHINESE_LANGUAGES
    : requestedLangs;
  const parseChapters = (data: Record<string, unknown>[]) => parseMangaDexPreviewChapters(
    chineseOnly ? data.filter((row) => {
      const attrs = row.attributes as Record<string, unknown> | undefined;
      return isMangaDexChineseLanguage(attrs?.translatedLanguage);
    }) : data,
    limit,
    offset
  );

  const text = await fetchTextWithTimeout({
    url: buildFeedUrl(preferredLangs),
    accept: 'application/json',
    signal,
    fetchImpl,
  });
  const json = JSON.parse(text) as { data?: unknown; total?: unknown };
  let rawData = Array.isArray(json.data)
    ? (json.data as Record<string, unknown>[])
    : [];
  let chapters = parseChapters(rawData);
  let total =
    typeof json.total === 'number' && Number.isFinite(json.total) && json.total >= 0
      ? json.total
      : offset + rawData.length;

  const fallbackLangs = chineseOnly ? MANGADEX_CHINESE_LANGUAGES : [...MANGADEX_CHINESE_LANGUAGES, 'en'];
  if (chapters.length === 0 && offset === 0 && preferredLangs.length > 0 &&
      !fallbackLangs.every((lang) => preferredLangs.includes(lang))) {
    const fbText = await fetchTextWithTimeout({
      url: buildFeedUrl(fallbackLangs),
      accept: 'application/json',
      signal,
      fetchImpl,
    });
    const fbJson = JSON.parse(fbText) as { data?: unknown; total?: unknown };
    rawData = Array.isArray(fbJson.data)
      ? (fbJson.data as Record<string, unknown>[])
      : [];
    chapters = parseChapters(rawData);
    total =
      typeof fbJson.total === 'number' &&
      Number.isFinite(fbJson.total) &&
      fbJson.total >= 0
        ? fbJson.total
        : offset + rawData.length;
  }

  const totalCount = Math.max(offset + chapters.length, total);
  const nextOffsetCandidate = offset + rawData.length;
  const hasMoreChapters = rawData.length > 0 && nextOffsetCandidate < total;
  const note =
    chapters.length === 0
      ? '暂无站内可读章节（可能为外链跳转章节）。'
      : hasMoreChapters
        ? `当前预览 ${chapters.length} 话，共 ${totalCount} 条章节记录，支持按需加载更多章节与图片。`
        : '在线按需加载图片，几乎不占本机空间。';

  return {
    chapters,
    totalCount,
    isOnlineStream: true,
    hasMoreChapters,
    ...(hasMoreChapters ? { nextOffset: nextOffsetCandidate } : {}),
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
}): Promise<PepperCarrotEpisodeRaw[]> {
  let text = getCachedRawFeed(params.episodesUrl);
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

  try {
    const episodes = await fetchPepperCarrotEpisodesList({
      episodesUrl,
      signal,
      fetchImpl,
    });
    const valid = singleEp ? episodes.filter((episode) => episode.name === singleEp) : episodes;
    const sliced = valid.slice(offset, offset + limit);
    const chapters: ComicPreviewChapter[] = sliced.map((ep, idx) => {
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
      note: '官方 CC-BY 全彩图源，在线按需加载图片。',
    };
  } catch (err) {
    if (isAbortError(err)) {
      throw err;
    }
    if (book.chapterCount && book.chapterCount > 0) {
      return synthesizeChapters(book.chapterCount, {
        isOnlineStream: true,
        idPrefix: book.id,
        offset,
        limit,
        note: '当前使用目录话数生成预览，点击后将在线拉取完整分镜。',
      });
    }
    throw err;
  }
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
    return clean.toString();
  }
  return source.catalogUrl;
}

async function fetchComicRssXmlCached(params: {
  feedUrl: string;
  signal?: AbortSignal;
  fetchImpl?: (input: string, init?: RequestInit) => Promise<Response>;
}): Promise<string> {
  const cached = getCachedRawFeed(params.feedUrl);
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
  const singleIdx = parsedDownload?.searchParams.get('lumitalk_rss_idx');
  if (singleIdx !== null && singleIdx !== undefined) {
    return {
      chapters: offset > 0
        ? []
        : [
            {
              index: 0,
              id: book.id,
              title: book.title,
              chapterNumber: '1',
            },
          ],
      totalCount: 1,
      isOnlineStream: true,
      hasMoreChapters: false,
      note: 'RSS 单篇短漫，点开即可浏览原图。',
    };
  }

  const feedUrl = resolveComicRssFeedUrl(book, source);
  const xmlText = await fetchComicRssXmlCached({ feedUrl, signal, fetchImpl });

  const { items } = extractRssOrAtomComicItems(xmlText, feedUrl);
  const sliced = items.slice(offset, offset + limit);
  const chapters: ComicPreviewChapter[] = sliced.map((item, idx) => ({
    index: offset + idx,
    id: item.id,
    title: item.title,
    chapterNumber: String(offset + idx + 1),
    pagesCount: item.images.length,
  }));

  const nextOffsetCandidate = offset + chapters.length;
  const hasMoreChapters = nextOffsetCandidate < items.length;
  return {
    chapters,
    totalCount: items.length,
    isOnlineStream: true,
    hasMoreChapters,
    ...(hasMoreChapters ? { nextOffset: nextOffsetCandidate } : {}),
    note: 'RSS 条漫在线直读，点击篇章即可展开。',
  };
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
  const cached = getCachedPreview(cacheKey);
  if (cached) {
    return cached;
  }

  const protocol = detectPreviewProtocol(book, source, catalog);
  let result: ComicChapterPreviewResult;

  if (protocol === 'mangadex_v5') {
    result = await fetchMangaDexPreview({ ...params, offset, limit });
  } else if (protocol === 'peppercarrot_json') {
    result = await fetchPepperCarrotPreview({ ...params, offset, limit });
  } else if (protocol === 'comic_rss') {
    result = await fetchComicRssPreview({ ...params, offset, limit });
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

  // 合成兜底（未成功联网拉取到真实 episodes.json 时）不写入缓存，便于下次重试
  const shouldCache =
    !(
      protocol === 'peppercarrot_json' &&
      result.note?.includes('目录话数生成预览')
    );
  if (shouldCache) {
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
}): Promise<ComicPageRef[]> {
  const cleanId = params.chapterId.trim();
  const cacheKey = `mangadex_v5|${cleanId}|ds=${params.dataSaver ? 1 : 0}`;
  const cached = getCachedPages(cacheKey);
  if (cached) return cached;

  const hasCustomFetch = typeof params.fetchImpl === 'function';
  const proxyAwareFetch: ((input: string, init?: RequestInit) => Promise<Response>) | undefined =
    hasCustomFetch
      ? params.fetchImpl
      : (input, init) => {
          const target = resolveRequestUrl(input, false);
          return globalThis.fetch(target, init);
        };

  const pages = await resolveMangaDexChapterPages({
    chapterId: cleanId,
    dataSaver: params.dataSaver,
    signal: params.signal,
    fetchImpl: proxyAwareFetch,
  });
  setCachedPages(cacheKey, pages);
  return clonePageRefs(pages);
}

/**
 * 在线漫画单话即时按需拉页（零整本下载），支持 MangaDex / Pepper&Carrot / RSS 条漫。
 */
export async function resolveOnlineComicChapterPages(
  params: ResolveOnlineComicChapterPagesParams
): Promise<ComicPageRef[]> {
  const protocol =
    params.protocol ?? detectPreviewProtocol(params.book, params.source, null);
  if (!protocol) {
    throw new Error('该漫画源暂不支持在线即时流式阅读。');
  }

  if (protocol === 'mangadex_v5') {
    if ((requiresMangaDexChinese(params.source.catalogUrl) || requiresMangaDexChinese(params.book.downloadUrl)) &&
        params.chapter.language && !isMangaDexChineseLanguage(params.chapter.language)) {
      throw new Error('此漫画源仅提供中文章节，请重新选择章节。');
    }
    return resolveMangaDexChapterPagesCached({
      chapterId: params.chapter.id,
      dataSaver: params.dataSaver,
      signal: params.signal,
      fetchImpl: params.fetchImpl,
    });
  }

  const cacheKey = `${protocol}|${params.source.id}|${params.book.id}|${params.chapter.id}|ds=${params.dataSaver ? 1 : 0}`;
  const cached = getCachedPages(cacheKey);
  if (cached) return cached;

  if (protocol === 'peppercarrot_json') {
    const episodesUrl = resolvePepperCarrotEpisodesUrl(params.book, params.source);
    const episodes = await fetchPepperCarrotEpisodesList({
      episodesUrl,
      signal: params.signal,
      fetchImpl: params.fetchImpl,
    });
    const target =
      episodes.find((ep) => ep.name === params.chapter.id) ??
      episodes.find((ep) => {
        const epNum = ep.name.match(/^ep(\d+)/i)?.[1];
        return epNum && params.chapter.chapterNumber
          ? Number.parseInt(epNum, 10) === Number.parseInt(params.chapter.chapterNumber, 10)
          : false;
      }) ??
      episodes[params.chapter.index];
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
    });
    const { items } = extractRssOrAtomComicItems(xmlText, feedUrl);
    if (items.length === 0) {
      throw new Error('该 RSS 漫画源暂未提取到可显示的漫画图片。');
    }
    let targetItem = items.find((item) => item.id === params.chapter.id);
    if (!targetItem && params.book.downloadUrl) {
      const parsedDownload = validatePublicHttpsPreviewUrl(params.book.downloadUrl);
      const singleIdxRaw = parsedDownload?.searchParams.get('lumitalk_rss_idx');
      if (singleIdxRaw !== null && singleIdxRaw !== undefined) {
        const idx = Number.parseInt(singleIdxRaw, 10);
        if (Number.isFinite(idx) && idx >= 0 && idx < items.length) {
          targetItem = items[idx];
        }
      }
    }
    if (!targetItem) {
      targetItem = items[params.chapter.index] ?? items[0];
    }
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
