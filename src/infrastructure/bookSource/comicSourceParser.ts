/**
 * 晴语（LumiTalk）公开漫画源解析与按需拉页引擎
 *
 * 完整适配精选漫画主源（与 `src/content/curatedBookSources.ts` 一一对应）：
 * 1. **MangaDex API v5**（简中/繁中/原创国漫/韩漫/日漫/英文总榜 + 封面 + 分页 + 远程搜漫 + `/at-home/server/{chapterId}` 实时取图）
 * 2. **Pepper&Carrot CC-BY 开源奇幻全彩漫画**（官方简体中文 `cn` 高清分镜 + 39 话合集一键导入）
 * 3. **RSS 2.0 / Atom 极客与网络条漫**（XKCD / SMBC / CommitStrip / TurnOff / Poorly Drawn Lines / Sarah's Scribbles / Loading Artist 等）
 *
 * 安全基线：
 * - 全部提取的图片 URL、封面 URL、分页与搜索 URL 均严格限定 `http:` / `https:` 且禁止凭证与路径穿越；
 * - 零第三方 XML/HTML 解析依赖，纯 TypeScript 实现，Web / React Native / Node 通用。
 */

import { hasSensitiveCredentialsInUrl } from '../../domain/serviceAddress';
import { getKnownComicSourceMetadata, normalizeComicLanguageTag } from '../../domain/comicSourceMetadata';
import type {
  BookSourceBookItem,
  BookSourceCatalog,
  BookSourceCategory,
  ComicReadingHint,
  Dimension,
} from '../../domain/types';
import type {
  ComicVolumeDownloadChapter,
  ComicVolumeDownloadPayload,
} from '../documents/cbzParser';
import type { ComicPageRef } from '../../components/reader/comicManifest';
import { decodeXmlEntities } from './opdsParser';
import { resolveMangaDexDevApiUrl } from './mangaDexWebTransport';

const COMIC_COVER_PALETTE = [
  '#2F5D50',
  '#355270',
  '#6E4C5E',
  '#7A5438',
  '#3A5F6B',
  '#4F5D3A',
] as const;

function clampText(raw: string, maxLen: number): string {
  const clean = raw.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1).trimEnd()}…`;
}

function resolveSafeComicHttpUrl(
  rawHref: string | null | undefined,
  baseUrl?: string
): string | null {
  const trimmed = rawHref?.trim() ?? '';
  if (!trimmed || trimmed.length > 1000) return null;
  if (/[\0\r\n\\]/.test(trimmed)) return null;
  try {
    const parsed = baseUrl ? new URL(trimmed, baseUrl) : new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    if (hasSensitiveCredentialsInUrl(parsed.toString())) return null;
    // 这些订阅仍提供旧图片链接，同一主机的图片已验证支持 HTTPS。
    if (parsed.protocol === 'http:' && !parsed.port && /^(?:www\.)?(?:qwantz\.com|turnoff\.us)$/i.test(parsed.hostname)) {
      parsed.protocol = 'https:';
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function pickPaletteColor(index: number): string {
  return COMIC_COVER_PALETTE[index % COMIC_COVER_PALETTE.length]!;
}

// ===========================================================================
// 1. MangaDex API v5（全球开源漫画库）
// ===========================================================================

export function isMangaDexApiUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.hostname.toLowerCase() === 'api.mangadex.org';
  } catch {
    return false;
  }
}

export const MANGADEX_CHINESE_LANGUAGES = ['zh', 'zh-hk'] as const;

export function isMangaDexChineseLanguage(language: unknown): boolean {
  return language === 'zh' || language === 'zh-hk';
}

/** Keep a source's configured Chinese locale exact, falling back to both only for legacy catalogs. */
export function getMangaDexChineseLanguages(rawUrl?: string | null): string[] {
  if (!rawUrl || !isMangaDexApiUrl(rawUrl)) return [...MANGADEX_CHINESE_LANGUAGES];
  const query = new URL(rawUrl).searchParams;
  for (const key of ['translatedLanguage[]', 'availableTranslatedLanguage[]', 'originalLanguage[]']) {
    const selected = [...new Set(query.getAll(key).filter(isMangaDexChineseLanguage))];
    if (selected.length) return selected;
  }
  return [...MANGADEX_CHINESE_LANGUAGES];
}

export function requiresMangaDexChinese(url?: string | null): boolean {
  if (!url || !isMangaDexApiUrl(url)) return false;
  const query = new URL(url).searchParams;
  const languages = query.getAll('translatedLanguage[]');
  if (!languages.length) languages.push(...query.getAll('availableTranslatedLanguage[]'));
  if (!languages.length) languages.push(...query.getAll('originalLanguage[]'));
  return languages.length > 0 && languages.every(isMangaDexChineseLanguage);
}

/**
 * 为 MangaDex `/manga` 列表请求自动补齐 `includes[]=cover_art` 与 `includes[]=author`，
 * 保证无需二次请求即可拿到全部高清书封与作者名。
 */
export function enhanceMangaDexCatalogUrl(rawUrl: string): string {
  if (!isMangaDexApiUrl(rawUrl)) return rawUrl;
  try {
    const parsed = new URL(rawUrl);
    if (!/^\/manga\/?$/i.test(parsed.pathname)) return rawUrl;
    const existingIncludes = parsed.searchParams.getAll('includes[]');
    if (!existingIncludes.includes('cover_art')) {
      parsed.searchParams.append('includes[]', 'cover_art');
    }
    if (!existingIncludes.includes('author')) {
      parsed.searchParams.append('includes[]', 'author');
    }
    if (!parsed.searchParams.has('limit')) {
      parsed.searchParams.set('limit', '100');
    }
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

export function buildMangaDexSearchUrlTemplate(catalogUrl: string): string | undefined {
  if (!isMangaDexApiUrl(catalogUrl)) return undefined;
  try {
    const parsed = new URL(enhanceMangaDexCatalogUrl(catalogUrl));
    if (!/^\/manga\/?$/i.test(parsed.pathname)) return undefined;
    parsed.searchParams.delete('offset');
    parsed.searchParams.set('title', 'LUMITALK_SEARCH_SLOT');
    return parsed.toString().replace('LUMITALK_SEARCH_SLOT', '{searchTerms}');
  } catch {
    return undefined;
  }
}

export function looksLikeMangaDexMangaCollection(rawJson: unknown): boolean {
  if (!rawJson || typeof rawJson !== 'object' || Array.isArray(rawJson)) {
    return false;
  }
  const obj = rawJson as Record<string, unknown>;
  if (obj.result !== 'ok' || obj.response !== 'collection' || !Array.isArray(obj.data)) {
    return false;
  }
  if (obj.data.length === 0) return true;
  const first = obj.data[0] as Record<string, unknown> | undefined;
  return first?.type === 'manga';
}

function pickLocalizedMangaDexTitle(
  attrs: Record<string, unknown>,
  preferLangs: readonly string[]
): string {
  const titleMap =
    attrs.title && typeof attrs.title === 'object'
      ? (attrs.title as Record<string, string>)
      : {};
  const altTitles = Array.isArray(attrs.altTitles)
    ? (attrs.altTitles as Record<string, string>[])
    : [];

  const searchOrder = [...preferLangs, 'zh', 'zh-hk', 'en', 'ja-ro', 'ja'];
  for (const lang of searchOrder) {
    if (typeof titleMap[lang] === 'string' && titleMap[lang]!.trim()) {
      return titleMap[lang]!.trim();
    }
    for (const alt of altTitles) {
      if (alt && typeof alt[lang] === 'string' && alt[lang]!.trim()) {
        return alt[lang]!.trim();
      }
    }
  }
  const firstPrimary = Object.values(titleMap).find(
    (v) => typeof v === 'string' && v.trim()
  );
  return firstPrimary?.trim() || '未命名漫画';
}

function pickLocalizedMangaDexDescription(
  attrs: Record<string, unknown>,
  preferLangs: readonly string[]
): string | undefined {
  const descMap =
    attrs.description && typeof attrs.description === 'object'
      ? (attrs.description as Record<string, string>)
      : {};
  for (const lang of [...preferLangs, 'zh', 'zh-hk', 'en', 'ja']) {
    const val = descMap[lang];
    if (typeof val === 'string' && val.trim()) {
      return clampText(
        val.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1'),
        1200
      );
    }
  }
  const anyVal = Object.values(descMap).find(
    (v) => typeof v === 'string' && v.trim()
  );
  return anyVal ? clampText(anyVal, 1200) : undefined;
}

function inferMangaDexReadingHint(
  originalLanguage: string | undefined,
  tags: readonly string[]
): ComicReadingHint {
  const lang = (originalLanguage ?? '').toLowerCase();
  const hasLongStripTag = tags.some((t) => /long\s*strip|web\s*comic/i.test(t));
  if (hasLongStripTag || lang === 'ko' || lang === 'zh' || lang === 'zh-hk') {
    return 'webtoon';
  }
  if (lang === 'ja') {
    return 'manga_rtl';
  }
  return 'comic_ltr';
}

export function parseMangaDexCatalog(
  rawJson: Record<string, unknown>,
  catalogUrl: string
): BookSourceCatalog {
  const parsedUrl = new URL(catalogUrl);
  const translatedLangs = parsedUrl.searchParams.getAll(
    'availableTranslatedLanguage[]'
  );
  const chineseOnly = requiresMangaDexChinese(catalogUrl);
  const preferredChineseLangs = getMangaDexChineseLanguages(catalogUrl);
  const preferLangs =
    translatedLangs.length > 0 ? translatedLangs : chineseOnly ? preferredChineseLangs : ['zh', 'zh-hk', 'en'];

  const data = Array.isArray(rawJson.data)
    ? (rawJson.data as Record<string, unknown>[])
    : [];
  const limit =
    typeof rawJson.limit === 'number' && rawJson.limit > 0 ? rawJson.limit : 24;
  const offset =
    typeof rawJson.offset === 'number' && rawJson.offset >= 0 ? rawJson.offset : 0;
  const total =
    typeof rawJson.total === 'number' && rawJson.total >= 0
      ? rawJson.total
      : undefined;

  const categoriesMap = new Map<string, BookSourceCategory>();
  const ensureCat = (id: string, label: string, dimension: Dimension) => {
    if (!categoriesMap.has(id)) {
      categoriesMap.set(id, { id, label, dimension });
    }
    return id;
  };

  const books: BookSourceBookItem[] = [];

  for (let i = 0; i < data.length; i += 1) {
    const item = data[i];
    if (!item || typeof item !== 'object') continue;
    const mangaId = typeof item.id === 'string' ? item.id.trim() : '';
    if (!mangaId) continue;
    const attrs =
      item.attributes && typeof item.attributes === 'object'
        ? (item.attributes as Record<string, unknown>)
        : {};
    if (chineseOnly && Array.isArray(attrs.availableTranslatedLanguages) &&
        !attrs.availableTranslatedLanguages.some((language) => preferredChineseLangs.includes(String(language)))) continue;
    const relationships = Array.isArray(item.relationships)
      ? (item.relationships as Record<string, unknown>[])
      : [];

    const title = clampText(pickLocalizedMangaDexTitle(attrs, preferLangs), 180);
    const description = pickLocalizedMangaDexDescription(attrs, preferLangs);
    const origLang =
      typeof attrs.originalLanguage === 'string' ? attrs.originalLanguage : '';
    const year =
      typeof attrs.year === 'number' && attrs.year > 1900 && attrs.year < 2100
        ? attrs.year
        : null;

    const authorRel = relationships.find(
      (r) => r?.type === 'author' || r?.type === 'artist'
    );
    const authorAttrs =
      authorRel?.attributes && typeof authorRel.attributes === 'object'
        ? (authorRel.attributes as Record<string, unknown>)
        : null;
    const author =
      typeof authorAttrs?.name === 'string' && authorAttrs.name.trim()
        ? clampText(authorAttrs.name, 120)
        : 'MangaDex 漫画';

    const coverRel = relationships.find((r) => r?.type === 'cover_art');
    const coverAttrs =
      coverRel?.attributes && typeof coverRel.attributes === 'object'
        ? (coverRel.attributes as Record<string, unknown>)
        : null;
    const coverFile =
      typeof coverAttrs?.fileName === 'string' ? coverAttrs.fileName.trim() : '';
    const coverUrl = coverFile
      ? resolveSafeComicHttpUrl(
          `https://uploads.mangadex.org/covers/${encodeURIComponent(mangaId)}/${encodeURIComponent(coverFile)}.512.jpg`
        )
      : null;

    const tagObjs = Array.isArray(attrs.tags)
      ? (attrs.tags as Record<string, unknown>[])
      : [];
    const tagNames: string[] = [];
    for (const t of tagObjs) {
      const tAttrs =
        t?.attributes && typeof t.attributes === 'object'
          ? (t.attributes as Record<string, unknown>)
          : null;
      const tName =
        tAttrs?.name && typeof tAttrs.name === 'object'
          ? ((tAttrs.name as Record<string, string>).en ?? '')
          : '';
      if (tName) tagNames.push(tName);
    }

    const comicReadingHint = inferMangaDexReadingHint(origLang, tagNames);

    let categoryId: string;
    if (origLang === 'ja') {
      categoryId = ensureCat('comic-manga-ja', '日本漫画（右→左）', 'charm');
    } else if (origLang === 'ko') {
      categoryId = ensureCat('comic-manhwa-ko', '韩国条漫（竖屏）', 'sunshine');
    } else if (origLang === 'zh' || origLang === 'zh-hk') {
      categoryId = ensureCat('comic-manhua-zh', '华语漫画', 'expression');
    } else {
      categoryId = ensureCat('comic-global', '精选漫画', 'cognition');
    }

    const feedUrl = new URL(`https://api.mangadex.org/manga/${encodeURIComponent(mangaId)}/feed`);
    for (const lang of preferLangs) {
      feedUrl.searchParams.append('translatedLanguage[]', lang);
    }
    for (const rating of parsedUrl.searchParams.getAll('contentRating[]')) {
      feedUrl.searchParams.append('contentRating[]', rating);
    }
    feedUrl.searchParams.set('order[chapter]', 'asc');
    feedUrl.searchParams.set('limit', '96');
    feedUrl.searchParams.set('lumitalk_hint', comicReadingHint);

    books.push({
      id: `md-${mangaId}`,
      code: `MD${String(offset + i + 1).padStart(3, '0')}`,
      title,
      author,
      year,
      categoryId,
      dimension: categoriesMap.get(categoryId)?.dimension ?? 'charm',
      format: 'comic',
      path: `mangadex/${mangaId}.comic.json`,
      sizeBytes: 0,
      ...(description ? { description } : {}),
      coverColor: pickPaletteColor(i),
      ...(coverUrl ? { coverUrl } : {}),
      downloadUrl: feedUrl.toString(),
      comicReadingHint,
    });
  }

  if (categoriesMap.size === 0) {
    ensureCat('comic-mangadex', 'MangaDex 漫画', 'charm');
  }

  let nextPageUrl: string | undefined;
  if (total !== undefined && offset + data.length < total && data.length > 0) {
    const nextUrl = new URL(parsedUrl.toString());
    nextUrl.searchParams.set('offset', String(offset + limit));
    nextPageUrl = nextUrl.toString();
  }

  const searchUrlTemplate = buildMangaDexSearchUrlTemplate(parsedUrl.toString());

  return {
    schemaVersion: 1,
    protocol: 'mangadex_v5',
    sourceName: 'MangaDex 漫画库',
    updatedAt: new Date().toISOString(),
    basePath: './',
    ...(nextPageUrl ? { nextPageUrl } : {}),
    searchUrlTemplate,
    ...(total !== undefined ? { totalResults: total } : {}),
    categories: Array.from(categoriesMap.values()),
    books,
  };
}

/**
 * 读取 MangaDex 站内章节并按话号去重，中文源只在简体与繁体之间回退。
 */
export async function downloadMangaDexVolumePayload(params: {
  feedUrl: string;
  bookTitle?: string;
  bookAuthor?: string;
  coverUrl?: string;
  chineseOnly?: boolean;
  fetchImpl: (input: string, init?: RequestInit) => Promise<Response>;
  signal?: AbortSignal;
}): Promise<ComicVolumeDownloadPayload> {
  const parsed = new URL(params.feedUrl);
  parsed.searchParams.set('includeExternalUrl', '0');
  const chineseOnly = params.chineseOnly || requiresMangaDexChinese(params.feedUrl);
  const preferredLanguages = parsed.searchParams.getAll('translatedLanguage[]');
  const chineseLanguages = [...new Set(preferredLanguages.filter(isMangaDexChineseLanguage))];
  const allowedChineseLanguages = chineseLanguages.length ? chineseLanguages : [...MANGADEX_CHINESE_LANGUAGES];
  if (chineseOnly) {
    parsed.searchParams.delete('translatedLanguage[]');
    for (const language of allowedChineseLanguages) {
      parsed.searchParams.append('translatedLanguage[]', language);
    }
  }
  const hintParam = parsed.searchParams.get('lumitalk_hint');
  const layoutHint: ComicReadingHint =
    hintParam === 'webtoon' || hintParam === 'manga_rtl' || hintParam === 'comic_ltr'
      ? hintParam
      : 'manga_rtl';
  parsed.searchParams.delete('lumitalk_hint');

  const mangaIdMatch = parsed.pathname.match(/\/manga\/([^/]+)\/feed/i);
  const mangaId = mangaIdMatch?.[1] ?? '';

  const fetchFeedChapters = async (urlStr: string): Promise<Record<string, unknown>[]> => {
    const url = new URL(urlStr);
    const requestedLimit = Number(url.searchParams.get('limit'));
    const pageSize = Number.isInteger(requestedLimit) && requestedLimit > 0
      ? Math.min(requestedLimit, 500)
      : 96;
    let offset = 0;
    const chapters: Record<string, unknown>[] = [];
    while (offset < 10000) {
      if (params.signal?.aborted) {
        const error = new Error('漫画章节请求已取消。');
        error.name = 'AbortError';
        throw error;
      }
      const limit = Math.min(pageSize, 10000 - offset);
      url.searchParams.set('limit', String(limit));
      url.searchParams.set('offset', String(offset));
      const res = await params.fetchImpl(url.toString(), {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: params.signal,
      });
      if (!res.ok) {
        throw new Error(`拉取 MangaDex 章节列表失败（HTTP ${res.status}）。`);
      }
      const json = (await res.json()) as { data?: unknown; total?: unknown };
      const page = Array.isArray(json.data) ? (json.data as Record<string, unknown>[]) : [];
      chapters.push(...page);
      offset += page.length;
      const total = typeof json.total === 'number' && Number.isFinite(json.total)
        ? json.total
        : undefined;
      if (page.length === 0 || (total !== undefined ? offset >= total : page.length < limit)) {
        return chapters;
      }
    }
    throw new Error('MangaDex 章节列表超过 10000 条的分页上限，无法完整导入。');
  };

  let rawChapters = await fetchFeedChapters(parsed.toString());

  // 过滤掉无站内页图（外链跳转）的章节
  const filterReadable = (list: Record<string, unknown>[]) =>
    list.filter((ch) => {
      const attrs = ch.attributes as Record<string, unknown> | undefined;
      const pages = typeof attrs?.pages === 'number' ? attrs.pages : 0;
      const externalUrl = attrs?.externalUrl;
      return pages > 0 && !externalUrl &&
        (!chineseOnly || allowedChineseLanguages.includes(String(attrs?.translatedLanguage ?? '')));
    });

  let readable = filterReadable(rawChapters);

  const fallbackLanguages = chineseOnly ? allowedChineseLanguages : [...MANGADEX_CHINESE_LANGUAGES, 'en'];
  if (readable.length === 0 && mangaId &&
      !fallbackLanguages.every((lang) => parsed.searchParams.getAll('translatedLanguage[]').includes(lang))) {
    const fallbackUrl = new URL(
      `https://api.mangadex.org/manga/${encodeURIComponent(mangaId)}/feed`
    );
    for (const language of fallbackLanguages) fallbackUrl.searchParams.append('translatedLanguage[]', language);
    fallbackUrl.searchParams.set('includeExternalUrl', '0');
    for (const rating of parsed.searchParams.getAll('contentRating[]')) {
      fallbackUrl.searchParams.append('contentRating[]', rating);
    }
    fallbackUrl.searchParams.set('order[chapter]', 'asc');
    fallbackUrl.searchParams.set('limit', '96');
    rawChapters = await fetchFeedChapters(fallbackUrl.toString());
    readable = filterReadable(rawChapters);
  }

  if (readable.length === 0) {
    throw new Error(chineseOnly
      ? '该漫画当前没有可在晴语阅读的中文章节，请换一部漫画。'
      : '该漫画当前暂无 MangaDex 站内可读章节（可能为版权方外链章节），请换一部漫画试试。');
  }

  // 同话号去重（不同汉化组可能重复上传同一话，保留页数最多且优先中文的版本）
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

  const chapters: ComicVolumeDownloadChapter[] = ordered.map((ch, idx) => {
    const attrs = (ch.attributes as Record<string, unknown>) ?? {};
    const chId = String(ch.id);
    const chNum =
      typeof attrs.chapter === 'string' && attrs.chapter.trim()
        ? attrs.chapter.trim()
        : String(idx + 1);
    const rawTitle =
      typeof attrs.title === 'string' && attrs.title.trim()
        ? attrs.title.trim()
        : '';
    const langTag =
      typeof attrs.translatedLanguage === 'string' && attrs.translatedLanguage
        ? attrs.translatedLanguage.toUpperCase()
        : '';
    const chapterTitle = rawTitle
      ? `第 ${chNum} 话 · ${rawTitle}`
      : `第 ${chNum} 话${langTag && langTag !== 'ZH' ? ` (${langTag})` : ''}`;
    return {
      chapterIndex: idx + 1,
      chapterTitle,
      layoutHint,
      remoteResolver: {
        provider: 'mangadex',
        chapterId: chId,
        mangaId: mangaId || undefined,
        chapterNumber: chNum,
        translatedLanguage:
          typeof attrs.translatedLanguage === 'string'
            ? attrs.translatedLanguage
            : undefined,
      },
      pages: [],
    };
  });

  return {
    kind: 'lumitalk_comic_volume_v1',
    title: params.bookTitle?.trim() || 'MangaDex 漫画',
    author: params.bookAuthor?.trim() || undefined,
    coverUrl: params.coverUrl,
    layoutHint,
    chapters,
  };
}

let mangaDexImageRetryAt = 0;

function mangaDexImageRateLimitError(now: number): Error {
  const remaining = Math.max(1, Math.ceil((mangaDexImageRetryAt - now) / 1000));
  return new Error(`MangaDex 图片线路请求过于频繁，请约 ${remaining} 秒后重试（HTTP 429）。`);
}

/**
 * 实时向 MangaDex `/at-home/server/{chapterId}` 请求本话图片页列表（遵循官方 15 分钟节点时效规范）。
 */
export async function resolveMangaDexChapterPages(params: {
  chapterId: string;
  dataSaver?: boolean;
  fetchImpl?: (input: string, init?: RequestInit) => Promise<Response>;
  signal?: AbortSignal;
}): Promise<ComicPageRef[]> {
  const cleanId = params.chapterId.trim();
  if (!cleanId) {
    throw new Error('MangaDex 章节 ID 无效。');
  }
  if (Date.now() < mangaDexImageRetryAt) throw mangaDexImageRateLimitError(Date.now());
  const url = `https://api.mangadex.org/at-home/server/${encodeURIComponent(cleanId)}`;
  const fetchFn = params.fetchImpl ?? globalThis.fetch.bind(globalThis);

  const options: RequestInit = {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal: params.signal,
  };
  const relay = params.fetchImpl ? undefined : resolveMangaDexDevApiUrl(url, options);
  const response = await fetchFn(relay ?? url, relay ? { ...options, credentials: 'omit' } : options);

  if (!response.ok) {
    if (response.status === 429) {
      const now = Date.now();
      const resetAt = Number(response.headers.get('x-ratelimit-retry-after')) * 1000;
      const retryAfter = response.headers.get('retry-after');
      const standardReset = retryAfter && /^\d+$/.test(retryAfter)
        ? now + Number(retryAfter) * 1000
        : retryAfter ? Date.parse(retryAfter) : 0;
      mangaDexImageRetryAt = Math.max(
        mangaDexImageRetryAt,
        Number.isFinite(resetAt) && resetAt > now ? resetAt :
          Number.isFinite(standardReset) && standardReset > now ? standardReset : now + 15_000,
      );
      throw mangaDexImageRateLimitError(now);
    }
    throw new Error(`获取 MangaDex 章节图片节点失败（HTTP ${response.status}）。`);
  }

  const json = (await response.json()) as {
    baseUrl?: string;
    chapter?: {
      hash?: string;
      data?: string[];
      dataSaver?: string[];
    };
  };

  const baseUrl = resolveSafeComicHttpUrl(json.baseUrl);
  const hash = json.chapter?.hash?.trim();
  const dataList = Array.isArray(json.chapter?.data) ? json.chapter!.data : [];
  const saverList = Array.isArray(json.chapter?.dataSaver)
    ? json.chapter!.dataSaver
    : [];

  if (!baseUrl || !hash) {
    throw new Error('MangaDex 章节节点返回异常，请稍后重试。');
  }

  const useSaver = params.dataSaver === true && saverList.length > 0;
  const primaryList = useSaver ? saverList : dataList.length > 0 ? dataList : saverList;
  const primarySegment = useSaver || dataList.length === 0 ? 'data-saver' : 'data';
  const fallbackList = useSaver ? dataList : saverList;
  const fallbackSegment = useSaver ? 'data' : 'data-saver';

  if (primaryList.length === 0) {
    throw new Error('该章节暂无可用图片页。');
  }

  const cleanBase = baseUrl.replace(/\/+$/, '');
  return primaryList.map((file, idx) => {
    const src = `${cleanBase}/${primarySegment}/${encodeURIComponent(hash)}/${encodeURIComponent(file)}`;
    const fbFile = fallbackList[idx];
    const fallbackSrc = fbFile
      ? `${cleanBase}/${fallbackSegment}/${encodeURIComponent(hash)}/${encodeURIComponent(fbFile)}`
      : undefined;
    return {
      index: idx,
      src,
      sourceQuality: primarySegment === 'data' ? 'original' : 'saver',
      ...(fallbackSrc && fallbackSrc !== src ? { fallbackSrc } : {}),
    };
  });
}

// ===========================================================================
// 2. Pepper&Carrot CC-BY 开源奇幻全彩漫画（官方简体中文 `cn`）
// ===========================================================================

interface PepperCarrotEpisodeRaw {
  name: string;
  total_pages: number;
  translated_languages?: string[];
}

export function looksLikePepperCarrotEpisodes(
  rawJson: unknown,
  catalogUrl: string
): boolean {
  if (!Array.isArray(rawJson) || rawJson.length === 0) return false;
  const first = rawJson[0] as Record<string, unknown> | undefined;
  if (!first || typeof first !== 'object') return false;
  return (
    typeof first.name === 'string' &&
    /^ep\d+/i.test(first.name) &&
    typeof first.total_pages === 'number' &&
    /peppercarrot\.com/i.test(catalogUrl)
  );
}

function formatPepperCarrotEpisodeTitle(epName: string, epNum: string): string {
  const slug = epName.replace(/^ep\d+_?/i, '').replace(/[-_]+/g, ' ').trim();
  return `第 ${Number.parseInt(epNum, 10) || epNum} 话 · ${slug || epName}`;
}

function buildPepperCarrotPageUrls(
  ep: PepperCarrotEpisodeRaw
): {
  coverUrl: string;
  pages: ComicPageRef[];
} {
  const lang = 'cn';
  const numMatch = ep.name.match(/^ep(\d+)/i);
  const epNum = numMatch?.[1] ?? '01';
  const coverUrl = `https://www.peppercarrot.com/0_sources/${ep.name}/low-res/${lang}_Pepper-and-Carrot_by-David-Revoy_E${epNum}.jpg`;

  const totalPages = Math.max(1, Math.min(ep.total_pages || 1, 60));
  const pages: ComicPageRef[] = [];
  for (let p = 1; p <= totalPages; p += 1) {
    const pPad = String(p).padStart(2, '0');
    pages.push({
      index: p - 1,
      sourceQuality: 'original',
      src: `https://www.peppercarrot.com/0_sources/${ep.name}/hi-res/${lang}_Pepper-and-Carrot_by-David-Revoy_E${epNum}P${pPad}.jpg`,
      fallbackSrc: `https://www.peppercarrot.com/0_sources/${ep.name}/low-res/${lang}_Pepper-and-Carrot_by-David-Revoy_E${epNum}P${pPad}.jpg`,
    });
  }
  return { coverUrl, pages };
}

export function getChinesePepperCarrotEpisodes(episodes: readonly PepperCarrotEpisodeRaw[]): PepperCarrotEpisodeRaw[] {
  return episodes.filter((episode) => episode && typeof episode.name === 'string' &&
    /^ep\d+/i.test(episode.name) && typeof episode.total_pages === 'number' && episode.total_pages > 0 &&
    Array.isArray(episode.translated_languages) && episode.translated_languages.includes('cn'));
}

export function parsePepperCarrotCatalog(
  episodes: readonly PepperCarrotEpisodeRaw[],
  catalogUrl: string
): BookSourceCatalog {
  const validEps = getChinesePepperCarrotEpisodes(episodes);

  const cleanBaseUrl = catalogUrl.split('?')[0] || 'https://www.peppercarrot.com/0_sources/episodes.json';
  const books: BookSourceBookItem[] = [];

  if (validEps.length > 0) {
    const firstBuilt = buildPepperCarrotPageUrls(validEps[0]!);
    books.push({
      id: 'peppercarrot-complete-series',
      code: 'PC00',
      title: `小辣椒与萝卜头 · 全集（${validEps.length} 话中文全彩）`,
      author: 'David Revoy（CC-BY 4.0）',
      categoryId: 'pc-series',
      dimension: 'sunshine',
      format: 'comic',
      path: 'peppercarrot/complete.comic.json',
      sizeBytes: 0,
      chapterCount: validEps.length,
      description:
        '享誉全球的 CC-BY 开源奇幻全彩漫画全集，一键导入全部章节，内置官方简体中文高清分镜，支持条漫竖滑与双页翻页自由切换。',
      coverColor: '#3B6E5C',
      coverUrl: firstBuilt.coverUrl,
      downloadUrl: `${cleanBaseUrl}?lumitalk_pc_mode=all`,
      comicReadingHint: 'comic_ltr',
      comicLanguageTag: 'zh-cn',
    });
  }

  for (let i = 0; i < validEps.length; i += 1) {
    const ep = validEps[i]!;
    const numMatch = ep.name.match(/^ep(\d+)/i);
    const epNum = numMatch?.[1] ?? String(i + 1).padStart(2, '0');
    const built = buildPepperCarrotPageUrls(ep);
    books.push({
      id: `pc-${ep.name}`,
      code: `E${epNum}`,
      title: formatPepperCarrotEpisodeTitle(ep.name, epNum),
      author: 'David Revoy',
      categoryId: 'pc-episodes',
      dimension: 'sunshine',
      format: 'comic',
      path: `peppercarrot/${ep.name}.comic.json`,
      sizeBytes: 0,
      chapterCount: 1,
      description: `Pepper&Carrot 第 ${Number.parseInt(epNum, 10) || epNum} 话（共 ${ep.total_pages} 页 · 官方简体中文全彩）。`,
      coverColor: pickPaletteColor(i),
      coverUrl: built.coverUrl,
      downloadUrl: `${cleanBaseUrl}?lumitalk_pc_ep=${encodeURIComponent(ep.name)}`,
      comicReadingHint: 'comic_ltr',
      comicLanguageTag: 'zh-cn',
    });
  }

  return {
    schemaVersion: 1,
    protocol: 'peppercarrot_json',
    sourceName: '小辣椒与萝卜头 (Pepper&Carrot)',
    updatedAt: new Date().toISOString(),
    basePath: './',
    totalResults: books.length,
    categories: [
      { id: 'pc-series', label: '全集典藏', dimension: 'sunshine' },
      { id: 'pc-episodes', label: '单话分镜', dimension: 'charm' },
    ],
    books,
  };
}

export function buildPepperCarrotVolumePayload(
  episodes: readonly PepperCarrotEpisodeRaw[],
  downloadUrl: string
): ComicVolumeDownloadPayload {
  const parsed = new URL(downloadUrl);
  const mode = parsed.searchParams.get('lumitalk_pc_mode');
  const singleEp = parsed.searchParams.get('lumitalk_pc_ep');
  const chineseEpisodes = getChinesePepperCarrotEpisodes(episodes);
  if (!chineseEpisodes.length) throw new Error('暂未找到 Pepper&Carrot 的简体中文章节。');

  if (mode === 'all' || !singleEp) {
    const chapters: ComicVolumeDownloadChapter[] = chineseEpisodes
      .map((ep, idx) => {
        const epNum = ep.name.match(/^ep(\d+)/i)?.[1] ?? String(idx + 1).padStart(2, '0');
        const built = buildPepperCarrotPageUrls(ep);
        return {
          chapterIndex: idx + 1,
          chapterTitle: formatPepperCarrotEpisodeTitle(ep.name, epNum),
          layoutHint: 'comic_ltr',
          pages: built.pages,
        };
      });
    const firstCover = buildPepperCarrotPageUrls(chineseEpisodes[0]!).coverUrl;
    return {
      kind: 'lumitalk_comic_volume_v1',
      title: `小辣椒与萝卜头（${chapters.length} 话）`,
      author: 'David Revoy（CC-BY 4.0）',
      coverUrl: firstCover,
      layoutHint: 'comic_ltr',
      chapters,
    };
  }

  const target = chineseEpisodes.find((episode) => episode.name === singleEp);
  if (!target) {
    throw new Error('未找到对应的 Pepper&Carrot 简体中文章节。');
  }
  const epNum = target.name.match(/^ep(\d+)/i)?.[1] ?? '01';
  const built = buildPepperCarrotPageUrls(target);
  const title = formatPepperCarrotEpisodeTitle(target.name, epNum);
  return {
    kind: 'lumitalk_comic_volume_v1',
    title,
    author: 'David Revoy',
    coverUrl: built.coverUrl,
    layoutHint: 'comic_ltr',
    chapters: [
      {
        chapterIndex: 1,
        chapterTitle: title,
        layoutHint: 'comic_ltr',
        pages: built.pages,
      },
    ],
  };
}

// ===========================================================================
// 3. RSS 2.0 / Atom 网络条漫（XKCD / SMBC / CommitStrip / TurnOff 等）
// ===========================================================================

interface ExtractedRssComicItem {
  id: string;
  title: string;
  author: string;
  description?: string;
  languageTag?: string;
  images: { src: string; alt?: string }[];
}

function extractTagContent(block: string, tagName: string): string {
  const re = new RegExp(
    `<(?:[a-z0-9_-]+:)?${tagName}\\b[^>]*>([\\s\\S]*?)<\\/(?:[a-z0-9_-]+:)?${tagName}>`,
    'i'
  );
  const m = block.match(re);
  if (!m?.[1]) return '';
  return m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').trim();
}

function getResizeOriginalUrl(src: string): string | undefined {
  const url = new URL(src);
  const resizeOnly = [...url.searchParams].every(([key, value]) =>
    (key === 'w' || key === 'h') && /^\d+$/.test(value),
  );
  if (!resizeOnly || url.hash) return undefined;
  url.search = '';
  return url.href;
}

function extractImagesFromHtmlFragment(
  rawHtml: string,
  baseUrl: string
): { src: string; alt?: string; originalSrc?: string }[] {
  const decoded = decodeXmlEntities(rawHtml);
  const imgs: { src: string; alt?: string; originalSrc?: string }[] = [];
  const seen = new Set<string>();
  const imgRe = /<img\b([^>]+)>/gi;
  let match: RegExpExecArray | null;
  while ((match = imgRe.exec(decoded)) !== null) {
    const attrs = match[1] ?? '';
    const srcMatch = attrs.match(/\bsrc\s*=\s*["']([^"']+)["']/i);
    const rawSrc = srcMatch?.[1]?.trim();
    if (!rawSrc) continue;
    const safeSrc = resolveSafeComicHttpUrl(rawSrc, baseUrl);
    if (!safeSrc || seen.has(safeSrc)) continue;
    // 排除常见追踪像素 / 1px 图标
    if (/(?:feedburner|doubleclick|pixel|statcounter|gravatar)/i.test(safeSrc)) {
      continue;
    }
    seen.add(safeSrc);
    const titleMatch = attrs.match(/\btitle\s*=\s*["']([^"']+)["']/i);
    const altMatch = attrs.match(/\balt\s*=\s*["']([^"']+)["']/i);
    const alt = decodeXmlEntities(titleMatch?.[1] ?? altMatch?.[1] ?? '').trim();
    const rawOriginal = attrs.match(/(?:^|\s)data-orig-file\s*=\s*["']([^"']+)["']/i)?.[1];
    const publishedOriginal = rawOriginal ? resolveSafeComicHttpUrl(rawOriginal, baseUrl) : undefined;
    const originalSrc = publishedOriginal && publishedOriginal === getResizeOriginalUrl(safeSrc)
      ? publishedOriginal
      : undefined;
    imgs.push({ src: safeSrc, ...(alt ? { alt } : {}), ...(originalSrc ? { originalSrc } : {}) });
  }
  return imgs;
}

export function looksLikeRssOrAtomXml(
  text: string,
  contentType: string | null
): boolean {
  const ct = (contentType ?? '').toLowerCase();
  const head = text.trimStart().slice(0, 600).toLowerCase();
  if (
    ct.includes('rss+xml') ||
    ct.includes('atom+xml') ||
    ct.includes('application/xml') ||
    ct.includes('text/xml')
  ) {
    return /<(?:rss|feed|rdf:rdf)\b/i.test(head);
  }
  return /^<\?xml\b|^<rss\b|^<feed\b/i.test(head) && /<(?:rss|feed)\b/i.test(head);
}

function getXmlLanguage(attributes: string): string | undefined {
  const raw = attributes.match(/(?:^|\s)xml:lang\s*=\s*(?:"([^"]+)"|'([^']+)')/i);
  return normalizeComicLanguageTag(raw?.[1] ?? raw?.[2]);
}

function getLanguageElement(xml: string): string | undefined {
  const withoutContent = xml.replace(/<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?-->/g, '');
  return normalizeComicLanguageTag(extractTagContent(withoutContent, 'language'));
}

export function extractRssOrAtomComicItems(
  xmlText: string,
  feedUrl: string
): {
  feedTitle: string;
  collectionLabel: string;
  items: ExtractedRssComicItem[];
} {
  const headerSlice = xmlText.split(/<(?:item|entry)\b/i)[0] ?? xmlText.slice(0, 2000);
  const rawFeedTitle = decodeXmlEntities(extractTagContent(headerSlice, 'title'));
  const feedTitle = clampText(
    rawFeedTitle.replace(/<[^>]+>/g, '') || new URL(feedUrl).hostname,
    100
  );
  const metadata = getKnownComicSourceMetadata(new URL(feedUrl));
  const headerAttributes = headerSlice.match(/<(?:feed|rss)\b([^>]*)>/i)?.[1] ?? '';
  const channelAttributes = headerSlice.match(/<channel\b([^>]*)>/i)?.[1] ?? '';
  const feedLanguageTag = getLanguageElement(headerSlice) ?? getXmlLanguage(channelAttributes) ??
    getXmlLanguage(headerAttributes) ?? metadata?.languageTag;

  const items: ExtractedRssComicItem[] = [];
  const blockRe = /<(item|entry)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
  let match: RegExpExecArray | null;
  let idx = 0;
  while ((match = blockRe.exec(xmlText)) !== null && items.length < 60) {
    const body = match[3] ?? '';
    const titleRaw = decodeXmlEntities(extractTagContent(body, 'title'))
      .replace(/<[^>]+>/g, '')
      .trim();
    const idRaw = decodeXmlEntities(
      extractTagContent(body, 'guid') ||
      extractTagContent(body, 'id') ||
      extractTagContent(body, 'link')
    ).trim();
    const authorRaw =
      decodeXmlEntities(
        extractTagContent(body, 'name') ||
          extractTagContent(body, 'creator') ||
          extractTagContent(body, 'author')
      )
        .replace(/<[^>]+>/g, '')
        .trim() || feedTitle;

    const htmlChunks = [
      extractTagContent(body, 'encoded'),
      extractTagContent(body, 'content'),
      extractTagContent(body, 'description'),
      extractTagContent(body, 'summary'),
    ].filter(Boolean);

    const images: { src: string; alt?: string }[] = [];
    const seenImg = new Set<string>();
    const publishedOriginals = new Set<string>();
    for (const chunk of htmlChunks) {
      for (const { src, alt, originalSrc } of extractImagesFromHtmlFragment(chunk, feedUrl)) {
        const duplicate = seenImg.has(src) || (originalSrc !== undefined && seenImg.has(originalSrc));
        seenImg.add(src);
        if (originalSrc) {
          seenImg.add(originalSrc);
          publishedOriginals.add(originalSrc);
        }
        if (!duplicate) images.push({ src, ...(alt ? { alt } : {}) });
      }
    }

    // 封面缩略图不算漫画正文页。
    const mediaRe =
      /<(?:enclosure|media:content)\b[^>]*\burl\s*=\s*["']([^"']+)["'][^>]*>/gi;
    let mm: RegExpExecArray | null;
    while ((mm = mediaRe.exec(body)) !== null) {
      const safe = resolveSafeComicHttpUrl(mm[1], feedUrl);
      if (!safe || seenImg.has(safe) || !/\.(?:jpg|jpeg|png|webp|gif)(?:\?|$)/i.test(safe)) continue;
      // WordPress can repeat the inline page as original media or a different resize of it.
      const originalSrc = publishedOriginals.size > 0 ? getResizeOriginalUrl(safe) : undefined;
      if (originalSrc && publishedOriginals.has(originalSrc)) continue;
      seenImg.add(safe);
      images.push({ src: safe });
    }

    if (images.length > 0) {
      const languageTag = getXmlLanguage(match[2] ?? '') ?? getLanguageElement(body) ?? feedLanguageTag;
      items.push({
        id: idRaw || images[0]!.src,
        title: clampText(titleRaw || `${feedTitle} #${idx + 1}`, 180),
        author: clampText(authorRaw, 120),
        description: images[0]?.alt ? clampText(images[0].alt, 600) : undefined,
        languageTag,
        images,
      });
    }
    idx += 1;
  }

  return { feedTitle, collectionLabel: metadata?.archived ? '作品合集' : '最新合集', items };
}

function comicRssLegacySuffix(id: string): string {
  return id.slice(-36).replace(/[^a-zA-Z0-9_-]/g, '_');
}

export function selectComicRssItem(
  items: readonly ExtractedRssComicItem[],
  selection: URL,
  legacyBookId?: string
): ExtractedRssComicItem | undefined {
  const itemId = selection.searchParams.get('lumitalk_rss_item');
  if (itemId) return items.find((item) => item.id === itemId);

  const legacySuffix = (legacyBookId ?? selection.searchParams.get('lumitalk_rss_book'))?.match(/^rss-\d+-(.+)$/)?.[1];
  if (legacySuffix) return items.find((item) => comicRssLegacySuffix(item.id) === legacySuffix);

  const index = selection.searchParams.get('lumitalk_rss_idx');
  return index !== null && /^\d+$/.test(index) ? items[Number(index)] : undefined;
}

export function parseComicRssOrAtomCatalog(
  xmlText: string,
  feedUrl: string
): BookSourceCatalog | null {
  const { feedTitle, collectionLabel, items } = extractRssOrAtomComicItems(xmlText, feedUrl);
  if (items.length === 0) return null;

  const baseFeedUrl = new URL(feedUrl);
  const books: BookSourceBookItem[] = [];

  // 合集持续使用原有标识，避免刷新后丢失阅读进度。
  const collectionUrl = new URL(baseFeedUrl.toString());
  collectionUrl.searchParams.set('lumitalk_rss_mode', 'all');
  const languages = new Set(items.map((item) => item.languageTag));
  const collectionLanguage = languages.size > 1 ? 'mul' : items[0]?.languageTag;
  books.push({
    id: `rss-collection-${encodeURIComponent(baseFeedUrl.hostname)}`,
    code: 'ALL',
    title: `${feedTitle} · ${collectionLabel}（${items.length} 篇）`,
    author: feedTitle,
    categoryId: 'rss-comic-collection',
    dimension: 'cognition',
    format: 'comic',
    path: `rss/${baseFeedUrl.hostname}-collection.comic.json`,
    sizeBytes: 0,
    chapterCount: items.length,
    description: `收录 ${feedTitle} 订阅中的 ${items.length} 篇漫画，每篇独立分话。`,
    coverColor: '#355270',
    coverUrl: items[0]?.images[0]?.src,
    downloadUrl: collectionUrl.toString(),
    comicReadingHint: 'webtoon',
    ...(collectionLanguage ? { comicLanguageTag: collectionLanguage } : {}),
  });

  for (let i = 0; i < items.length; i += 1) {
    const item = items[i]!;
    const itemUrl = new URL(baseFeedUrl.toString());
    itemUrl.searchParams.set('lumitalk_rss_idx', String(i));
    if (item.id.length <= 250) itemUrl.searchParams.set('lumitalk_rss_item', item.id);
    books.push({
      id: `rss-${i}-${comicRssLegacySuffix(item.id)}`,
      code: `#${String(i + 1).padStart(2, '0')}`,
      title: item.title,
      author: item.author,
      categoryId: 'rss-comic-items',
      dimension: 'cognition',
      format: 'comic',
      path: `rss/item-${i + 1}.comic.json`,
      sizeBytes: 0,
      chapterCount: 1,
      ...(item.description ? { description: item.description } : {}),
      coverColor: pickPaletteColor(i),
      coverUrl: item.images[0]?.src,
      downloadUrl: itemUrl.toString(),
      comicReadingHint: 'webtoon',
      ...(item.languageTag ? { comicLanguageTag: item.languageTag } : {}),
    });
  }

  return {
    schemaVersion: 1,
    protocol: 'comic_rss',
    sourceName: feedTitle,
    updatedAt: new Date().toISOString(),
    basePath: './',
    totalResults: books.length,
    categories: [
      { id: 'rss-comic-collection', label: collectionLabel, dimension: 'cognition' },
      { id: 'rss-comic-items', label: '单篇短漫', dimension: 'sunshine' },
    ],
    books,
  };
}

export function buildComicRssVolumePayload(
  xmlText: string,
  downloadUrl: string
): ComicVolumeDownloadPayload {
  const parsed = new URL(downloadUrl);
  const selection = new URL(downloadUrl);
  const mode = parsed.searchParams.get('lumitalk_rss_mode');
  const idxParam = parsed.searchParams.get('lumitalk_rss_idx');
  parsed.searchParams.delete('lumitalk_rss_mode');
  parsed.searchParams.delete('lumitalk_rss_idx');
  parsed.searchParams.delete('lumitalk_rss_item');
  parsed.searchParams.delete('lumitalk_rss_book');

  const { feedTitle, collectionLabel, items } = extractRssOrAtomComicItems(
    xmlText,
    parsed.toString()
  );
  if (items.length === 0) {
    throw new Error('该 RSS / Atom 订阅源中未提取到可显示的漫画图片。');
  }

  if (mode === 'all' || idxParam === null) {
    return {
      kind: 'lumitalk_comic_volume_v1',
      title: `${feedTitle} · ${collectionLabel}`,
      author: feedTitle,
      coverUrl: items[0]?.images[0]?.src,
      layoutHint: 'webtoon',
      chapters: items.map((it, i) => ({
        chapterIndex: i + 1,
        chapterTitle: it.title,
        layoutHint: 'webtoon',
        pages: it.images.map((img, pIdx) => ({
          index: pIdx,
          src: img.src,
          ...(img.alt ? { alt: img.alt } : {}),
        })),
      })),
    };
  }

  const target = selectComicRssItem(items, selection);
  if (!target) throw new Error('此篇漫画已移出订阅目录，请刷新后选择仍可阅读的篇目。');
  return {
    kind: 'lumitalk_comic_volume_v1',
    title: target.title,
    author: target.author,
    coverUrl: target.images[0]?.src,
    layoutHint: 'webtoon',
    chapters: [
      {
        chapterIndex: 1,
        chapterTitle: target.title,
        layoutHint: 'webtoon',
        pages: target.images.map((img, pIdx) => ({
          index: pIdx,
          src: img.src,
          ...(img.alt ? { alt: img.alt } : {}),
        })),
      },
    ],
  };
}
