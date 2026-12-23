/**
 * GoDa 漫画（baozimh.org）日韩与全站连载完结适配器
 *
 * 特点：
 * - 涵盖 `/manga`（全部）、`/manga-genre/jp`（日漫）、`/manga-genre/kr`（韩漫），实测分页均达 100 页 × 18（约 1,800+ 部/分区）；
 * - 活跃更新（实测最新 `2026-12-22`），支持分页浏览与远程关键词搜索（`/s/{searchTerms}`）；
 * - 封面图床 `c-nc-1.6wm.top` 无防盗链直连 `200 image/webp`；
 * - 章节目录与页图均走公开 CORS JSON API（`https://v2.apikk.top`），内置纯 TS 解码器还原
 *   `data.info.images.images`，直出 `c-nd2-1.6wm.top` / `c-nd3-1.6wm.top` 高清 WebP 页图（附 `t-nd2`/`t-nd3` 备用线路）。
 */

import type { ComicPageRef } from '../../components/reader/comicManifest';
import type { BookSourceBookItem, BookSourceCatalog } from '../../domain/types';
import { decodeXmlEntities } from './opdsParser';

export const GODA_ORIGIN = 'https://baozimh.org';
export const GODA_API_ORIGIN = 'https://v2.apikk.top';
export const GODA_CATALOG_URL = `${GODA_ORIGIN}/manga-genre/jp`;
export const GODA_SEARCH_URL_TEMPLATE = `${GODA_ORIGIN}/s/{searchTerms}`;

const CATEGORY = { id: 'goda-serial-cn', label: '连载与完结', dimension: 'sunshine' } as const;
const WORK_PATH = /^\/manga\/([a-z0-9_-]{1,160})\/?$/i;
const MAX_CHAPTERS = 2000;
const MAX_PAGES = 600;

const B64_ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const SUB_ALPHA = '_-9876543210abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
const ENV_PREFIX = 'J7r';
const ENV_SEP1 = 'kD';
const ENV_SEP2 = 'W4s';
const ENV_SUFFIX = 'nQ';
const BLOCK_SIZE = 7;

export interface GodaChapterRef {
  id: string;
  title: string;
  chapterNumber?: string;
}

function cleanText(raw: string, limit = 200): string {
  return decodeXmlEntities(decodeXmlEntities(raw.replace(/<[^>]*>/g, ' ')))
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, limit);
}

function readAttr(tag: string, name: string): string | undefined {
  const match = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(tag);
  const value = match?.[1] ?? match?.[2];
  return value === undefined ? undefined : decodeXmlEntities(value).trim();
}

export function normalizeGodaImageUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('data:')) return undefined;
  try {
    const parsed = new URL(trimmed, GODA_ORIGIN);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return undefined;
    if (!/(?:^|\.)(?:6wm\.top|baozimh\.com|bzcdn\.net|g-mh\.online)$/i.test(parsed.hostname)) {
      return undefined;
    }
    return parsed.href;
  } catch {
    return undefined;
  }
}

export function isGodaCatalogUrl(url: URL): boolean {
  if (url.origin !== GODA_ORIGIN || url.username || url.password || url.hash || url.search) return false;
  if (/^\/manga(?:\/page\/[1-9]\d{0,3})?\/?$/i.test(url.pathname)) return true;
  if (/^\/manga-genre\/[a-z0-9_-]{1,32}(?:\/page\/[1-9]\d{0,3})?\/?$/i.test(url.pathname)) return true;
  if (/^\/s\/[^/]{1,240}\/?$/i.test(url.pathname)) return true;
  return false;
}

export function isGodaPublicPageUrl(url: URL): boolean {
  if (isGodaCatalogUrl(url)) return true;
  if (url.origin === GODA_ORIGIN && !url.username && !url.password && !url.hash && !url.search) {
    return WORK_PATH.test(url.pathname);
  }
  if (url.origin === GODA_API_ORIGIN && !url.username && !url.password && !url.hash) {
    if (url.pathname === '/api/manga/get') {
      const mid = url.searchParams.get('mid');
      return Boolean(mid && /^\d{1,12}$/.test(mid));
    }
    if (url.pathname === '/api/v2/chapter/getinfo') {
      const m = url.searchParams.get('m');
      const c = url.searchParams.get('c');
      return Boolean(m && /^\d{1,12}$/.test(m) && c && /^\d{1,12}$/.test(c));
    }
  }
  return false;
}

export function isGodaImageUrl(url: URL): boolean {
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) return false;
  return /(?:^|\.)(?:6wm\.top|g-mh\.online)$/i.test(url.hostname);
}

export function buildGodaWorkUrl(slug: string): string {
  if (!/^[a-z0-9_-]{1,160}$/i.test(slug)) throw new Error('GoDa 漫画作品标识无效。');
  return `${GODA_ORIGIN}/manga/${slug}`;
}

export function buildGodaMangaApiUrl(mid: string): string {
  if (!/^\d{1,12}$/.test(mid)) throw new Error('GoDa 漫画数字编号无效。');
  return `${GODA_API_ORIGIN}/api/manga/get?mid=${mid}&mode=all`;
}

export function buildGodaChapterApiUrl(mid: string, chapterId: string): string {
  if (!/^\d{1,12}$/.test(mid) || !/^\d{1,12}$/.test(chapterId)) {
    throw new Error('GoDa 漫画章节参数无效。');
  }
  return `${GODA_API_ORIGIN}/api/v2/chapter/getinfo?m=${mid}&c=${chapterId}`;
}

export function resolveGodaWorkSlug(
  catalogUrl: string,
  book: Pick<BookSourceBookItem, 'downloadUrl' | 'code'>
): string | null {
  try {
    const catalog = new URL(catalogUrl);
    if (!isGodaCatalogUrl(catalog)) return null;
    if (book.downloadUrl) {
      const target = new URL(book.downloadUrl);
      if (target.origin === GODA_ORIGIN && !target.search) {
        const slug = WORK_PATH.exec(target.pathname)?.[1];
        if (slug) return slug;
      }
    }
    return /^[a-z0-9_-]{1,160}$/i.test(book.code ?? '') ? book.code : null;
  } catch {
    return null;
  }
}

export function extractGodaMidFromDetail(html: string): string | null {
  const match = /(?:data-mid|data-ms)\s*=\s*["']?(\d{1,12})["']?/i.exec(html);
  return match?.[1] ?? null;
}

export function parseGodaCatalog(html: string, requestedUrl: URL): BookSourceCatalog {
  if (!isGodaCatalogUrl(requestedUrl)) throw new Error('GoDa 漫画公开目录地址无效。');
  const isSearch = /^\/s\//i.test(requestedUrl.pathname);
  const books = new Map<string, BookSourceBookItem>();

  for (const match of html.matchAll(/<a\b[^>]*href=["'](\/manga\/([a-z0-9_-]{1,160}))["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const slug = match[2];
    const inner = match[3] ?? '';
    if (!slug || books.has(slug) || slug.toLowerCase() === 'page') continue;
    const h3Title = cleanText(/<h3\b[^>]*>([\s\S]*?)<\/h3>/i.exec(inner)?.[1] ?? '', 180);
    if (!h3Title) continue;
    const imgMatch = /<img\b((?:"[^"]*"|'[^']*'|[^'">])*)>/i.exec(inner);
    const rawCover = imgMatch
      ? readAttr(imgMatch[1] ?? '', 'data-src') ?? readAttr(imgMatch[1] ?? '', 'src')
      : undefined;
    const coverUrl = normalizeGodaImageUrl(rawCover);

    books.set(slug, {
      id: `goda-${slug}`,
      code: slug.slice(0, 60),
      title: h3Title,
      author: '',
      categoryId: CATEGORY.id,
      dimension: CATEGORY.dimension,
      format: 'comic',
      path: `goda/${slug}.comic.json`,
      sizeBytes: 0,
      ...(coverUrl ? { coverUrl } : {}),
      downloadUrl: buildGodaWorkUrl(slug),
      comicReadingHint: requestedUrl.pathname.includes('/kr') ? 'webtoon' : 'manga_rtl',
      comicLanguageTag: 'zh',
    });
  }

  if (!books.size && !isSearch) {
    throw new Error('GoDa 漫画未返回可读的连载目录。');
  }

  let nextPageUrl: string | undefined;
  if (!isSearch) {
    const pageMatch = /\/page\/(\d+)\/?$/i.exec(requestedUrl.pathname);
    const page = Math.max(1, pageMatch ? Number(pageMatch[1]) : 1);
    const pageNumbers = [...html.matchAll(/\/page\/(\d+)/gi)]
      .map((m) => Number(m[1]))
      .filter((n) => Number.isFinite(n) && n > 0);
    const maxPage = pageNumbers.length ? Math.max(...pageNumbers) : page;
    if (page < maxPage) {
      const basePath = requestedUrl.pathname.replace(/\/page\/\d+\/?$/i, '').replace(/\/+$/, '');
      nextPageUrl = `${GODA_ORIGIN}${basePath}/page/${page + 1}`;
    }
  }

  return {
    schemaVersion: 1,
    protocol: 'goda_html',
    sourceName: 'GoDa 漫画 连载与完结',
    updatedAt: new Date().toISOString(),
    basePath: './',
    categories: [CATEGORY],
    books: [...books.values()],
    searchUrlTemplate: GODA_SEARCH_URL_TEMPLATE,
    ...(nextPageUrl ? { nextPageUrl } : {}),
  };
}

export function parseGodaChaptersJson(rawJson: string): GodaChapterRef[] {
  let payload: { code?: number; data?: { chapters?: Array<{ id?: unknown; attributes?: { title?: unknown; order?: unknown } }> } };
  try {
    payload = JSON.parse(rawJson);
  } catch {
    throw new Error('GoDa 漫画章节 JSON 解析失败。');
  }
  const list = payload?.data?.chapters;
  if (!Array.isArray(list) || !list.length) {
    throw new Error('该作品在 GoDa 漫画暂无可用章节或已下架。');
  }
  const chapters: GodaChapterRef[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    const id = String(item?.id ?? '').trim();
    if (!/^\d{1,12}$/.test(id) || seen.has(id)) continue;
    const rawTitle = String(item?.attributes?.title ?? '').trim();
    const order = item?.attributes?.order;
    const title = (rawTitle || (order !== undefined ? `第 ${order} 话` : `第 ${chapters.length + 1} 话`)).slice(0, 140);
    const chapterNumber = /^(?:第\s*)?(\d+(?:\.\d+)?)(?=[话話回章卷\s.\-、：:]|$)/.exec(title)?.[1]
      ?? (typeof order === 'number' && Number.isFinite(order) ? String(order) : undefined);
    seen.add(id);
    chapters.push({
      id,
      title,
      ...(chapterNumber ? { chapterNumber } : {}),
    });
    if (chapters.length >= MAX_CHAPTERS) break;
  }
  if (!chapters.length) {
    throw new Error('GoDa 漫画未返回有效章节列表。');
  }
  return chapters;
}

/** Pure TypeScript decoder for GoDa `data.info.images.images` payload (no eval / no remote JS). */
export function decodeGodaChapterImages(encoded: string): Array<{ order?: number; url: string }> {
  if (typeof encoded !== 'string' || !encoded.startsWith(ENV_PREFIX) || !encoded.endsWith(ENV_SUFFIX)) {
    throw new Error('GoDa 漫画页图封包格式无效。');
  }
  const body = encoded.slice(ENV_PREFIX.length, -ENV_SUFFIX.length);
  const total = body.length - ENV_SEP1.length - ENV_SEP2.length;
  if (total <= 0) throw new Error('GoDa 漫画页图封包长度无效。');
  const part3Len = Math.floor(total / 3);
  const part1Len = Math.floor((total - part3Len) / 2);
  const part2Len = total - part3Len - part1Len;

  const p1 = body.slice(0, part1Len);
  const sep1 = body.slice(part1Len, part1Len + ENV_SEP1.length);
  const p2 = body.slice(part1Len + ENV_SEP1.length, part1Len + ENV_SEP1.length + part2Len);
  const sep2 = body.slice(part1Len + ENV_SEP1.length + part2Len, part1Len + ENV_SEP1.length + part2Len + ENV_SEP2.length);
  const p3 = body.slice(part1Len + ENV_SEP1.length + part2Len + ENV_SEP2.length);

  if (sep1 !== ENV_SEP1 || sep2 !== ENV_SEP2 || p3.length !== part3Len) {
    throw new Error('GoDa 漫画页图校验标记不匹配。');
  }

  const joined = p3 + p1 + p2;
  let unblocked = '';
  for (let i = 0, idx = 0; i < joined.length; i += BLOCK_SIZE, idx += 1) {
    const chunk = joined.slice(i, i + BLOCK_SIZE);
    unblocked += idx % 2 === 1 ? chunk.split('').reverse().join('') : chunk;
  }

  let b64 = '';
  for (const ch of unblocked) {
    const pos = SUB_ALPHA.indexOf(ch);
    if (pos < 0) throw new Error('GoDa 漫画页图字符表解码失败。');
    b64 += B64_ALPHA[pos];
  }

  const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
  const binary = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const parsed = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  if (!Array.isArray(parsed)) {
    throw new Error('GoDa 漫画页图列表不是有效数组。');
  }
  return parsed.filter((x): x is { order?: number; url: string } => Boolean(x && typeof x === 'object' && typeof (x as { url?: unknown }).url === 'string'));
}

export function parseGodaChapterPagesJson(rawJson: string): ComicPageRef[] {
  let payload: {
    code?: number;
    data?: {
      info?: {
        images?: {
          line?: number;
          images?: unknown;
        };
      };
    };
  };
  try {
    payload = JSON.parse(rawJson);
  } catch {
    throw new Error('GoDa 漫画章节页图 JSON 解析失败。');
  }

  const line = Number(payload?.data?.info?.images?.line) === 2 ? 2 : 1;
  const primaryHost = line === 2 ? 'https://c-nd2-1.6wm.top' : 'https://c-nd3-1.6wm.top';
  const fallbackHost = line === 2 ? 'https://t-nd2-1.6wm.top' : 'https://t-nd3-1.6wm.top';
  const rawImages = payload?.data?.info?.images?.images;

  const decoded = typeof rawImages === 'string'
    ? decodeGodaChapterImages(rawImages)
    : Array.isArray(rawImages)
      ? rawImages.filter((x): x is { order?: number; url: string } => Boolean(x && typeof x === 'object' && typeof (x as { url?: unknown }).url === 'string'))
      : [];

  const seen = new Set<string>();
  const pages: ComicPageRef[] = [];
  for (const item of decoded) {
    if (pages.length >= MAX_PAGES) break;
    const rawPath = item.url.trim();
    if (!rawPath) continue;
    const primaryUrl = rawPath.startsWith('http')
      ? normalizeGodaImageUrl(rawPath)
      : normalizeGodaImageUrl(`${primaryHost}${rawPath.startsWith('/') ? '' : '/'}${rawPath}`);
    if (!primaryUrl || seen.has(primaryUrl)) continue;
    const fallbackUrl = rawPath.startsWith('http')
      ? undefined
      : normalizeGodaImageUrl(`${fallbackHost}${rawPath.startsWith('/') ? '' : '/'}${rawPath}`);
    seen.add(primaryUrl);
    pages.push({
      index: pages.length,
      src: primaryUrl,
      ...(fallbackUrl && fallbackUrl !== primaryUrl ? { fallbackSrc: fallbackUrl } : {}),
    });
  }

  if (!pages.length) {
    throw new Error('GoDa 漫画这一话没有返回可读取的正文页图。');
  }
  return pages;
}
