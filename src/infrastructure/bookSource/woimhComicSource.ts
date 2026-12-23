/**
 * 我爱漫画（www.woimh.com）全站连载与完结漫画适配器
 *
 * 特点：
 * - 实测共约 304 页 × 35 ≈ 10,640 部（涵盖日漫、韩漫、国漫热门连载与完结）；
 * - 每日更新（实测最新更新日期 `2026-12-23`），支持分页浏览与远程搜索（`/search?keyword={searchTerms}`）；
 * - 源站列表封面域名 `pic.woimh.com` 存在 Cloudflare 403 拦截，而正文图床 `tu.petatt.cn`
 *   同时托管封面与章节页图且无防盗链（实测封面 5/5、正文 3/3 均无 Referer 返回 `200 image/jpeg`）；
 * - 正文页过滤掉不属于当前作品编号（`/{numericId}/`）的广告图片，避免混入无关图。
 */

import type { ComicPageRef } from '../../components/reader/comicManifest';
import type { BookSourceBookItem, BookSourceCatalog } from '../../domain/types';
import { decodeXmlEntities } from './opdsParser';

export const WOIMH_ORIGIN = 'https://www.woimh.com';
export const WOIMH_IMAGE_ORIGIN = 'https://tu.petatt.cn';
export const WOIMH_CATALOG_URL = `${WOIMH_ORIGIN}/booklist?page=1`;
export const WOIMH_SEARCH_URL_TEMPLATE = `${WOIMH_ORIGIN}/search?keyword={searchTerms}`;

const CATEGORY = { id: 'woimh-serial-cn', label: '连载与完结', dimension: 'sunshine' } as const;
const WORK_PATH = /^\/book\/mh(\d{1,12})\/?$/;
const CHAPTER_PATH = /^\/chapter\/(\d{1,12}-\d{1,12})\/?$/;
const MAX_CHAPTERS = 2000;
const MAX_PAGES = 600;

export interface WoimhChapterRef {
  id: string;
  title: string;
  chapterNumber?: string;
}

function readAttr(tag: string, name: string): string | undefined {
  const match = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(tag);
  const value = match?.[1] ?? match?.[2];
  return value === undefined ? undefined : decodeXmlEntities(value).trim();
}

function cleanText(raw: string, limit = 200): string {
  return decodeXmlEntities(decodeXmlEntities(raw.replace(/<[^>]*>/g, ' ')))
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, limit);
}

/** Build the direct no-Referer cover URL on `tu.petatt.cn` (avoids Cloudflare 403 on `pic.woimh.com`). */
export function buildWoimhCoverUrl(numericId: string): string | undefined {
  if (!/^\d{1,12}$/.test(numericId)) return undefined;
  return `${WOIMH_IMAGE_ORIGIN}/book/${numericId}/cover.jpg/0`;
}

/** Normalize and allowlist `tu.petatt.cn` image URLs to HTTPS. */
export function normalizeWoimhImageUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('data:')) return undefined;
  try {
    const parsed = new URL(trimmed, WOIMH_IMAGE_ORIGIN);
    if (!/^tu\.petatt\.cn$/i.test(parsed.hostname)) return undefined;
    if (!parsed.pathname.startsWith('/book/')) return undefined;
    parsed.protocol = 'https:';
    return parsed.href;
  } catch {
    return undefined;
  }
}

export function isWoimhCatalogUrl(url: URL): boolean {
  if (url.origin !== WOIMH_ORIGIN || url.username || url.password || url.hash) return false;
  if (url.pathname === '/booklist') {
    const page = url.searchParams.get('page');
    return page === null || /^[1-9]\d{0,3}$/.test(page);
  }
  if (url.pathname === '/search') {
    const keyword = url.searchParams.get('keyword');
    return Boolean(keyword?.trim()) && keyword!.length <= 200;
  }
  return false;
}

export function isWoimhPublicPageUrl(url: URL): boolean {
  if (isWoimhCatalogUrl(url)) return true;
  if (url.origin !== WOIMH_ORIGIN || url.username || url.password || url.hash || url.search) return false;
  return WORK_PATH.test(url.pathname) || CHAPTER_PATH.test(url.pathname);
}

export function isWoimhImageUrl(url: URL): boolean {
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return false;
  if (url.username || url.password || url.hash) return false;
  if (!/^tu\.petatt\.cn$/i.test(url.hostname)) return false;
  return /^\/book\/\d{1,12}\/(?:cover\.jpg|\d{1,12}\/\d{1,12}\.(?:jpe?g|png|webp))\/0$/i.test(url.pathname);
}

export function buildWoimhWorkUrl(numericId: string): string {
  if (!/^\d{1,12}$/.test(numericId)) throw new Error('我爱漫画作品编号无效。');
  return `${WOIMH_ORIGIN}/book/mh${numericId}`;
}

export function buildWoimhChapterUrl(chapterId: string): string {
  if (!/^\d{1,12}-\d{1,12}$/.test(chapterId)) throw new Error('我爱漫画章节编号无效。');
  return `${WOIMH_ORIGIN}/chapter/${chapterId}`;
}

export function resolveWoimhWorkId(
  catalogUrl: string,
  book: Pick<BookSourceBookItem, 'downloadUrl' | 'code'>
): string | null {
  try {
    const catalog = new URL(catalogUrl);
    if (!isWoimhCatalogUrl(catalog)) return null;
    if (book.downloadUrl) {
      const target = new URL(book.downloadUrl);
      if (target.origin === WOIMH_ORIGIN && !target.search) {
        const id = WORK_PATH.exec(target.pathname)?.[1];
        if (id) return id;
      }
    }
    const cleanCode = (book.code ?? '').replace(/^mh/i, '');
    return /^\d{1,12}$/.test(cleanCode) ? cleanCode : null;
  } catch {
    return null;
  }
}

export function parseWoimhCatalog(html: string, requestedUrl: URL): BookSourceCatalog {
  if (!isWoimhCatalogUrl(requestedUrl)) throw new Error('我爱漫画公开目录地址无效。');
  const isSearch = requestedUrl.pathname === '/search';
  const books = new Map<string, BookSourceBookItem>();
  const itemStarts = [...html.matchAll(/<div\b[^>]*class="[^"]*\bmh-item\b[^"]*"[^>]*>/gi)]
    .map((m) => m.index ?? -1)
    .filter((i) => i >= 0);

  itemStarts.forEach((start, idx) => {
    const end = itemStarts[idx + 1] ?? Math.min(html.length, start + 2500);
    const segment = html.slice(start, end);
    const linkMatch = /<a\b([^>]*href=["']\/book\/mh(\d{1,12})["'][^>]*)>/i.exec(segment);
    const numericId = linkMatch?.[2];
    if (!numericId || books.has(numericId)) return;

    const h2Title = cleanText(/<h2\b[^>]*class="[^"]*\btitle\b[^"]*"[^>]*>([\s\S]*?)<\/h2>/i.exec(segment)?.[1] ?? '', 180);
    const attrTitle = readAttr(linkMatch[1] ?? '', 'title') ?? '';
    const title = (h2Title || attrTitle).trim().slice(0, 180);
    if (!title) return;

    const coverUrl = buildWoimhCoverUrl(numericId);

    books.set(numericId, {
      id: `woimh-${numericId}`,
      code: numericId.slice(0, 60),
      title,
      author: '',
      categoryId: CATEGORY.id,
      dimension: CATEGORY.dimension,
      format: 'comic',
      path: `woimh/${numericId}.comic.json`,
      sizeBytes: 0,
      ...(coverUrl ? { coverUrl } : {}),
      downloadUrl: buildWoimhWorkUrl(numericId),
      comicReadingHint: 'manga_rtl',
      comicLanguageTag: 'zh',
    });
  });

  if (!books.size && !isSearch) {
    throw new Error('我爱漫画未返回可读的漫画目录。');
  }

  let nextPageUrl: string | undefined;
  if (!isSearch) {
    const page = Math.max(1, Number(requestedUrl.searchParams.get('page') ?? 1));
    const pageNumbers = [...html.matchAll(/[?&](?:amp;)?page=(\d+)/gi)]
      .map((m) => Number(m[1]))
      .filter((n) => Number.isFinite(n) && n > 0);
    const maxPage = pageNumbers.length ? Math.max(...pageNumbers) : page;
    if (page < maxPage) {
      const next = new URL(requestedUrl.href);
      next.searchParams.set('page', String(page + 1));
      nextPageUrl = next.href;
    }
  }

  return {
    schemaVersion: 1,
    protocol: 'woimh_html',
    sourceName: '我爱漫画 连载与完结',
    updatedAt: new Date().toISOString(),
    basePath: './',
    categories: [CATEGORY],
    books: [...books.values()],
    searchUrlTemplate: WOIMH_SEARCH_URL_TEMPLATE,
    ...(nextPageUrl ? { nextPageUrl } : {}),
  };
}

export function parseWoimhChapters(html: string): WoimhChapterRef[] {
  const listMatch = /id="detail-list-select"[^>]*>([\s\S]*?)<\/ul>/i.exec(html);
  const scope = listMatch?.[1] ?? html;
  const chapters: WoimhChapterRef[] = [];
  const seen = new Set<string>();

  for (const [, attrs = '', labelHtml = ''] of scope.matchAll(/<a\b((?:"[^"]*"|'[^']*'|[^'">])*)>([\s\S]*?)<\/a>/gi)) {
    const href = readAttr(attrs, 'href') ?? '';
    const id = CHAPTER_PATH.exec(href)?.[1];
    if (!id || seen.has(id)) continue;
    const title = cleanText(readAttr(attrs, 'title') || labelHtml, 140);
    if (!title) continue;
    const chapterNumber = /^(?:第\s*)?(\d+(?:\.\d+)?)(?=[话話回章卷\s.\-、：:]|$)/.exec(title)?.[1];
    seen.add(id);
    chapters.push({
      id,
      title,
      ...(chapterNumber ? { chapterNumber } : {}),
    });
  }

  if (!chapters.length) {
    throw new Error('我爱漫画未返回可读章节目录。');
  }
  return chapters.slice(0, MAX_CHAPTERS);
}

export function parseWoimhChapterPages(html: string, numericWorkId: string): ComicPageRef[] {
  if (!/^\d{1,12}$/.test(numericWorkId)) {
    throw new Error('我爱漫画作品编号无效。');
  }
  const seen = new Set<string>();
  const allPages: ComicPageRef[] = [];
  const workMarker = `/book/${numericWorkId}/`;

  for (const [, attrs = ''] of html.matchAll(/<img\b((?:"[^"]*"|'[^']*'|[^'">])*)>/gi)) {
    if (allPages.length >= MAX_PAGES) break;
    const rawSrc = readAttr(attrs, 'data-original') ?? readAttr(attrs, 'data-src') ?? readAttr(attrs, 'src');
    const src = normalizeWoimhImageUrl(rawSrc);
    if (!src || seen.has(src)) continue;
    if (/\/cover\.jpg(?:\/0)?(?:\?|$)/i.test(src)) continue;
    if (!src.includes(workMarker)) continue;
    seen.add(src);
    allPages.push({ index: allPages.length, src });
  }

  if (!allPages.length) {
    throw new Error('我爱漫画这一话没有返回可读取的正文页图。');
  }
  return allPages;
}
