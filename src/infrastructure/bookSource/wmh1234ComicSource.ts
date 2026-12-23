/**
 * 漫画1234（www.wmh1234.com）国漫目录适配器
 *
 * 特点：
 * - 国漫专区 `/lists/cn`（实测 137 页 × 30 ≈ 4,106 部，2026-12 活跃更新），支持分页（`/lists/cn/{page}`）
 *   与远程搜索（`/index.php/search?key={searchTerms}`）；
 * - 章节跳转页 `/comic/{workId}/{chapterId}.html` 会通过 JS `location.replace(...)` 跳转到
 *   `https://reader.hqread.cc/r/{token}` 阅读器页面；
 * - 封面与正文均托管于独立图床 `wmh1234.wszwhg.net`（带临时签名 `?st=&e=`，实测无 Referer 直连 `200 image/webp`），
 *   抽检 6/6 可读，主力画质为 `970×1759`~`1200×2143` WebP 高清竖漫（无宽 >= 1440px 真 2K）。
 */

import type { ComicPageRef } from '../../components/reader/comicManifest';
import type { BookSourceBookItem, BookSourceCatalog } from '../../domain/types';
import { decodeXmlEntities } from './opdsParser';

export const WMH1234_ORIGIN = 'https://www.wmh1234.com';
export const WMH1234_READER_ORIGIN = 'https://reader.hqread.cc';
export const WMH1234_IMAGE_ORIGIN = 'https://wmh1234.wszwhg.net';
export const WMH1234_CATALOG_URL = `${WMH1234_ORIGIN}/lists/cn`;
export const WMH1234_SEARCH_URL_TEMPLATE = `${WMH1234_ORIGIN}/index.php/search?key={searchTerms}`;

const CATEGORY = { id: 'wmh1234-guoman', label: '国漫直读', dimension: 'sunshine' } as const;
const LIST_PATH = /^\/lists\/cn(?:\/([1-9]\d{0,3}))?\/?$/i;
const WORK_PATH = /^\/comic\/(\d{1,12})\.html$/i;
const CHAPTER_PATH = /^\/comic\/(\d{1,12})\/(\d{1,12})\.html$/i;
const GO_PATH = /^\/go\/[A-Za-z0-9_-]{8,240}$/;
const READER_PATH = /^\/r\/[A-Za-z0-9_-]{8,240}$/;
const MAX_CHAPTERS = 2000;
const MAX_PAGES = 600;

export interface Wmh1234ChapterRef {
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

/** Allowlist `wmh1234.wszwhg.net` cover/content image URLs (preserving signed `?st=&e=` params). */
export function isWmh1234ImageUrl(url: URL): boolean {
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) return false;
  if (url.hostname.toLowerCase() !== 'wmh1234.wszwhg.net') return false;
  return /^\/(?:fmtu|kantu|images)\//i.test(url.pathname);
}

function normalizeWmh1234ImageUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('data:') || /bg_loadimg|placeholder/i.test(trimmed)) return undefined;
  try {
    const parsed = new URL(decodeXmlEntities(trimmed), WMH1234_IMAGE_ORIGIN);
    parsed.protocol = 'https:';
    return isWmh1234ImageUrl(parsed) ? parsed.href : undefined;
  } catch {
    return undefined;
  }
}

export function isWmh1234CatalogUrl(url: URL): boolean {
  if (url.origin !== WMH1234_ORIGIN || url.username || url.password || url.hash) return false;
  if (LIST_PATH.test(url.pathname)) {
    return !url.search;
  }
  if (url.pathname === '/index.php/search') {
    const key = url.searchParams.get('key');
    const page = url.searchParams.get('page');
    if (!key?.trim() || key.length > 200) return false;
    return page === null || /^[1-9]\d{0,3}$/.test(page);
  }
  return false;
}

export function isWmh1234PublicPageUrl(url: URL): boolean {
  if (isWmh1234CatalogUrl(url) || isWmh1234ImageUrl(url)) return true;
  if (url.username || url.password || url.hash || url.search) return false;
  if (url.origin === WMH1234_ORIGIN) {
    return WORK_PATH.test(url.pathname) || CHAPTER_PATH.test(url.pathname) || GO_PATH.test(url.pathname);
  }
  if (url.origin === WMH1234_READER_ORIGIN) {
    return READER_PATH.test(url.pathname);
  }
  return false;
}

export function buildWmh1234WorkUrl(workId: string): string {
  if (!/^\d{1,12}$/.test(workId)) throw new Error('漫画1234 作品编号无效。');
  return `${WMH1234_ORIGIN}/comic/${workId}.html`;
}

export function buildWmh1234ChapterUrl(workId: string, chapterId: string): string {
  if (!/^\d{1,12}$/.test(workId) || !/^\d{1,12}$/.test(chapterId)) {
    throw new Error('漫画1234 章节编号无效。');
  }
  return `${WMH1234_ORIGIN}/comic/${workId}/${chapterId}.html`;
}

export function resolveWmh1234WorkId(
  catalogUrl: string,
  book: Pick<BookSourceBookItem, 'downloadUrl' | 'code'>
): string | null {
  try {
    const catalog = new URL(catalogUrl);
    if (!isWmh1234CatalogUrl(catalog)) return null;
    if (book.downloadUrl) {
      const target = new URL(book.downloadUrl);
      if (target.origin === WMH1234_ORIGIN && !target.search) {
        const id = WORK_PATH.exec(target.pathname)?.[1];
        if (id) return id;
      }
    }
    return /^\d{1,12}$/.test(book.code ?? '') ? book.code : null;
  } catch {
    return null;
  }
}

function buildPageUrl(requestedUrl: URL, page: number): string {
  if (requestedUrl.pathname === '/index.php/search') {
    const next = new URL(requestedUrl.href);
    next.searchParams.set('page', String(page));
    return next.href;
  }
  return page <= 1 ? WMH1234_CATALOG_URL : `${WMH1234_ORIGIN}/lists/cn/${page}`;
}

export function parseWmh1234Catalog(html: string, requestedUrl: URL): BookSourceCatalog {
  if (!isWmh1234CatalogUrl(requestedUrl)) throw new Error('漫画1234 公开目录地址无效。');
  const isSearch = requestedUrl.pathname === '/index.php/search';
  const books = new Map<string, BookSourceBookItem>();

  if (isSearch) {
    const cardRegex = /<a\b([^>]*class="[^"]*\bcomic-card\b[^"]*"[^>]*)>([\s\S]*?)<\/a>/gi;
    for (const match of html.matchAll(cardRegex)) {
      const attrs = match[1] ?? '';
      const body = match[2] ?? '';
      const href = readAttr(attrs, 'href') ?? '';
      const workId = WORK_PATH.exec(href)?.[1];
      if (!workId || books.has(workId)) continue;
      const title = cleanText(
        /<h3\b[^>]*class="[^"]*\bcomic-title\b[^"]*"[^>]*>([\s\S]*?)<\/h3>/i.exec(body)?.[1] ??
          readAttr(attrs, 'title') ??
          '',
        180
      );
      if (!title) continue;
      const imgTag = /<img\b[^>]*>/i.exec(body)?.[0] ?? '';
      const coverUrl = normalizeWmh1234ImageUrl(readAttr(imgTag, 'data-original') ?? readAttr(imgTag, 'src'));
      const author = cleanText(
        /<p\b[^>]*class="[^"]*\bcomic-update\b[^"]*"[^>]*>([\s\S]*?)<\/p>/i.exec(body)?.[1] ?? '',
        120
      );
      books.set(workId, {
        id: `wmh1234-${workId}`,
        code: workId,
        title,
        author,
        categoryId: CATEGORY.id,
        dimension: CATEGORY.dimension,
        format: 'comic',
        path: `wmh1234/${workId}.comic.json`,
        sizeBytes: 0,
        ...(coverUrl ? { coverUrl } : {}),
        downloadUrl: buildWmh1234WorkUrl(workId),
        comicReadingHint: 'webtoon',
        comicLanguageTag: 'zh',
      });
    }
  } else {
    const itemStarts = [...html.matchAll(/<div\b[^>]*class="[^"]*\bcommon-comic-item\b[^"]*"[^>]*>/gi)]
      .map((m) => m.index ?? -1)
      .filter((i) => i >= 0);

    itemStarts.forEach((start, idx) => {
      const end = itemStarts[idx + 1] ?? Math.min(html.length, start + 2200);
      const seg = html.slice(start, end);
      const linkAttrs = /<a\b([^>]*href="\/comic\/\d+\.html"[^>]*)>/i.exec(seg)?.[1] ?? '';
      const href = readAttr(linkAttrs, 'href') ?? '';
      const workId = WORK_PATH.exec(href)?.[1];
      if (!workId || books.has(workId)) return;
      const title = cleanText(
        /<h2\b[^>]*class="[^"]*\bcomic__title\b[^"]*"[^>]*>([\s\S]*?)<\/h2>/i.exec(seg)?.[1] ??
          (readAttr(linkAttrs, 'title') ?? '').replace(/在线阅读$/, ''),
        180
      );
      if (!title) return;
      const imgTag = /<img\b[^>]*>/i.exec(seg)?.[0] ?? '';
      const coverUrl = normalizeWmh1234ImageUrl(readAttr(imgTag, 'data-original') ?? readAttr(imgTag, 'src'));
      books.set(workId, {
        id: `wmh1234-${workId}`,
        code: workId,
        title,
        author: '',
        categoryId: CATEGORY.id,
        dimension: CATEGORY.dimension,
        format: 'comic',
        path: `wmh1234/${workId}.comic.json`,
        sizeBytes: 0,
        ...(coverUrl ? { coverUrl } : {}),
        downloadUrl: buildWmh1234WorkUrl(workId),
        comicReadingHint: 'webtoon',
        comicLanguageTag: 'zh',
      });
    });
  }

  if (!books.size && !isSearch) {
    throw new Error('漫画1234 目录页面结构已变更，暂未解析到作品。');
  }

  const currentPage = isSearch
    ? Number(requestedUrl.searchParams.get('page') ?? '1')
    : Number(LIST_PATH.exec(requestedUrl.pathname)?.[1] ?? '1');

  const maxPageFromLinks = Math.max(
    currentPage,
    ...[...html.matchAll(/href="\/lists\/cn\/([1-9]\d{0,3})"/gi)].map((m) => Number(m[1]))
  );
  const hasNext = !isSearch && currentPage < maxPageFromLinks;

  return {
    schemaVersion: 1,
    protocol: 'wmh1234_html',
    sourceName: isSearch
      ? `漫画1234 · 搜索「${requestedUrl.searchParams.get('key') ?? ''}」`
      : '漫画1234 国漫',
    updatedAt: new Date().toISOString(),
    basePath: './',
    categories: [CATEGORY],
    books: [...books.values()],
    ...(hasNext ? { nextPageUrl: buildPageUrl(requestedUrl, currentPage + 1) } : {}),
    searchUrlTemplate: WMH1234_SEARCH_URL_TEMPLATE,
  };
}

export function parseWmh1234Chapters(html: string, workId: string): Wmh1234ChapterRef[] {
  if (!/^\d{1,12}$/.test(workId)) throw new Error('漫画1234 作品编号无效。');
  const seen = new Set<string>();
  const chapters: Wmh1234ChapterRef[] = [];
  const regex = new RegExp(
    `<a\\b[^>]*href="\\/comic\\/${workId}\\/(\\d{1,12})\\.html"[^>]*>([\\s\\S]{0,200}?)<\\/a>`,
    'gi'
  );
  for (const match of html.matchAll(regex)) {
    const chapterId = match[1];
    if (!chapterId || seen.has(chapterId)) continue;
    const title = cleanText(match[2] ?? '', 120);
    // Skip the top "开始阅读" CTA link which duplicates chapter 1.
    if (!title || /^开始阅读$|^继续阅读$/.test(title)) continue;
    seen.add(chapterId);
    const numMatch = /(?:第\s*)?(\d{1,5}(?:\.\d{1,2})?)\s*[话話回章]/.exec(title);
    chapters.push({
      id: chapterId,
      title,
      ...(numMatch?.[1] ? { chapterNumber: numMatch[1] } : {}),
    });
    if (chapters.length >= MAX_CHAPTERS) break;
  }
  if (!chapters.length) {
    throw new Error('漫画1234 作品详情页未解析到章节目录。');
  }
  return chapters;
}

/** Extract the `https://reader.hqread.cc/r/{token}` redirect target from the chapter interstitial HTML. */
export function parseWmh1234ReaderRedirectUrl(html: string): string | null {
  const match =
    /location\.replace\(\s*["'](https:\/\/reader\.hqread\.cc\/r\/[A-Za-z0-9_-]{8,240})["']\s*\)/i.exec(html) ??
    /<meta\b[^>]*http-equiv=["']refresh["'][^>]*content=["'][^"']*url=(https:\/\/reader\.hqread\.cc\/r\/[A-Za-z0-9_-]{8,240})["']/i.exec(html) ??
    /href=["'](https:\/\/reader\.hqread\.cc\/r\/[A-Za-z0-9_-]{8,240})["']/i.exec(html);
  const raw = match?.[1];
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    return isWmh1234PublicPageUrl(parsed) && parsed.origin === WMH1234_READER_ORIGIN ? parsed.href : null;
  } catch {
    return null;
  }
}

/** Parse ordered chapter page images from `reader.hqread.cc` HTML (ignoring hidden cover images). */
export function parseWmh1234ChapterPages(html: string): ComicPageRef[] {
  const seen = new Set<string>();
  const pages: ComicPageRef[] = [];
  for (const match of html.matchAll(/<img\b[^>]*>/gi)) {
    const tag = match[0];
    if (/data-mint-comic-cover/i.test(tag)) continue;
    const rawUrl = readAttr(tag, 'data-src') ?? readAttr(tag, 'data-original');
    const url = normalizeWmh1234ImageUrl(rawUrl);
    if (!url || !/\/kantu\//i.test(url) || seen.has(url)) continue;
    seen.add(url);
    pages.push({ index: pages.length, src: url });
    if (pages.length >= MAX_PAGES) break;
  }
  if (!pages.length) {
    throw new Error('漫画1234 阅读页未解析到有效漫画图片。');
  }
  return pages;
}
