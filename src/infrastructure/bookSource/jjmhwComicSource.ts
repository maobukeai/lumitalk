/**
 * 漫小肆韓漫 18+（www.jjmhw.cc）成人韩漫源适配器
 *
 * 特点：
 * - 实测共约 1,272 部（45 页 × 28 + 12 部），纯正成人汉化韩漫（繁体为主，诚实标注）；
 * - 每日更新（最新 `2026-12-23`），支持分页与远程关键词搜索（`/search?keyword={searchTerms}`）；
 * - 源站 HTML 内封面与页图常指向旧域名 `jjmhw13.one` 等，适配器统一归一化为现役主站
 *   `https://www.jjmhw.cc/static/upload/...`，实测无 Referer 直连 `200 JPEG`。
 */

import type { ComicPageRef } from '../../components/reader/comicManifest';
import type { BookSourceBookItem, BookSourceCatalog } from '../../domain/types';
import { decodeXmlEntities } from './opdsParser';

export const JJMHW_ORIGIN = 'https://www.jjmhw.cc';
export const JJMHW_CATALOG_URL = `${JJMHW_ORIGIN}/booklist?page=1`;
export const JJMHW_SEARCH_URL_TEMPLATE = `${JJMHW_ORIGIN}/search?keyword={searchTerms}`;

const CATEGORY = { id: 'jjmhw-adult-cn', label: '成人 18+', dimension: 'charm' } as const;
const WORK_PATH = /^\/book\/(\d{1,12})\/?$/;
const CHAPTER_PATH = /^\/chapter\/(\d{1,12})\/?$/;
const MAX_CHAPTERS = 1500;
const MAX_PAGES = 600;

export interface JjmhwChapterRef {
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

/** Normalize rotated jjmhw*.one/.top/.cc image CDN URLs to the active main origin. */
export function normalizeJjmhwImageUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed, JJMHW_ORIGIN);
    if (!/^(?:www\.)?jjmhw\d*\.(?:cc|one|top|com|net|org)$/i.test(parsed.hostname)) {
      return undefined;
    }
    if (!parsed.pathname.startsWith('/static/upload/')) return undefined;
    return `${JJMHW_ORIGIN}${parsed.pathname}${parsed.search}`;
  } catch {
    return undefined;
  }
}

export function isJjmhwCatalogUrl(url: URL): boolean {
  if (url.origin !== JJMHW_ORIGIN || url.username || url.password || url.hash) return false;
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

export function isJjmhwPublicPageUrl(url: URL): boolean {
  if (isJjmhwCatalogUrl(url)) return true;
  if (url.origin !== JJMHW_ORIGIN || url.username || url.password || url.hash || url.search) return false;
  return WORK_PATH.test(url.pathname) || CHAPTER_PATH.test(url.pathname);
}

export function buildJjmhwWorkUrl(workId: string): string {
  if (!/^\d{1,12}$/.test(workId)) throw new Error('漫小肆作品编号无效。');
  return `${JJMHW_ORIGIN}/book/${workId}`;
}

export function buildJjmhwChapterUrl(chapterId: string): string {
  if (!/^\d{1,12}$/.test(chapterId)) throw new Error('漫小肆章节编号无效。');
  return `${JJMHW_ORIGIN}/chapter/${chapterId}`;
}

export function resolveJjmhwWorkId(
  catalogUrl: string,
  book: Pick<BookSourceBookItem, 'downloadUrl' | 'code'>
): string | null {
  try {
    const catalog = new URL(catalogUrl);
    if (!isJjmhwCatalogUrl(catalog)) return null;
    if (book.downloadUrl) {
      const target = new URL(book.downloadUrl);
      if (target.origin === JJMHW_ORIGIN && !target.search) {
        const id = WORK_PATH.exec(target.pathname)?.[1];
        if (id) return id;
      }
    }
    return /^\d{1,12}$/.test(book.code ?? '') ? book.code : null;
  } catch {
    return null;
  }
}

export function parseJjmhwCatalog(html: string, requestedUrl: URL): BookSourceCatalog {
  if (!isJjmhwCatalogUrl(requestedUrl)) throw new Error('漫小肆公开目录地址无效。');
  const isSearch = requestedUrl.pathname === '/search';
  const books = new Map<string, BookSourceBookItem>();
  const itemStarts = [...html.matchAll(/<div\b[^>]*class="[^"]*\bmh-item\b[^"]*"[^>]*>/gi)]
    .map((m) => m.index ?? -1)
    .filter((i) => i >= 0);

  itemStarts.forEach((start, idx) => {
    const end = itemStarts[idx + 1] ?? Math.min(html.length, start + 3500);
    const segment = html.slice(start, end);
    const linkMatch = /<a\b([^>]*href=["']\/book\/(\d{1,12})["'][^>]*)>/i.exec(segment);
    const id = linkMatch?.[2];
    if (!id || books.has(id)) return;
    const h2Title = cleanText(/<h2\b[^>]*class="[^"]*\btitle\b[^"]*"[^>]*>([\s\S]*?)<\/h2>/i.exec(segment)?.[1] ?? '', 180);
    const attrTitle = readAttr(linkMatch[1] ?? '', 'title') ?? '';
    const title = (h2Title || attrTitle).trim().slice(0, 180);
    if (!title) return;
    const bgMatch = /background-image\s*:\s*url\(\s*['"]?([^'")]+)['"]?\s*\)/i.exec(segment)?.[1];
    const coverUrl = normalizeJjmhwImageUrl(bgMatch);

    books.set(id, {
      id: `jjmhw-${id}`,
      code: id.slice(0, 60),
      title,
      author: '',
      categoryId: CATEGORY.id,
      dimension: CATEGORY.dimension,
      format: 'comic',
      path: `jjmhw/${id}.comic.json`,
      sizeBytes: 0,
      ...(coverUrl ? { coverUrl } : {}),
      downloadUrl: buildJjmhwWorkUrl(id),
      comicReadingHint: 'webtoon',
      comicLanguageTag: 'zh',
    });
  });

  if (!books.size && !isSearch) {
    throw new Error('漫小肆未返回可读的成人漫画目录。');
  }

  let nextPageUrl: string | undefined;
  if (!isSearch) {
    const page = Math.max(1, Number(requestedUrl.searchParams.get('page') ?? 1));
    const pageNumbers = [...html.matchAll(/[?&amp;]page=(\d+)/gi)]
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
    protocol: 'jjmhw_html',
    sourceName: '漫小肆韓漫 18+',
    updatedAt: new Date().toISOString(),
    basePath: './',
    categories: [CATEGORY],
    books: [...books.values()],
    searchUrlTemplate: JJMHW_SEARCH_URL_TEMPLATE,
    ...(nextPageUrl ? { nextPageUrl } : {}),
  };
}

export function parseJjmhwChapters(html: string): JjmhwChapterRef[] {
  const listMatch = /id="detail-list-select"[^>]*>([\s\S]*?)<\/ul>/i.exec(html);
  const scope = listMatch?.[1] ?? html;
  const chapters: JjmhwChapterRef[] = [];
  const seen = new Set<string>();

  for (const [, attrs = '', labelHtml = ''] of scope.matchAll(/<a\b((?:"[^"]*"|'[^']*'|[^'">])*)>([\s\S]*?)<\/a>/gi)) {
    const href = readAttr(attrs, 'href') ?? '';
    const id = CHAPTER_PATH.exec(href)?.[1];
    if (!id || seen.has(id)) continue;
    const title = cleanText(readAttr(attrs, 'title') || labelHtml, 140);
    if (!title) continue;
    const chapterNumber = /^(?:第\s*)?(\d+(?:\.\d+)?)(?=[话話回章\s.\-、：:]|$)/.exec(title)?.[1];
    seen.add(id);
    chapters.push({
      id,
      title,
      ...(chapterNumber ? { chapterNumber } : {}),
    });
  }

  if (!chapters.length) {
    throw new Error('漫小肆未返回可读章节目录。');
  }
  return chapters.slice(0, MAX_CHAPTERS);
}

export function parseJjmhwChapterPages(html: string): ComicPageRef[] {
  const seen = new Set<string>();
  const pages: ComicPageRef[] = [];

  for (const [, attrs = ''] of html.matchAll(/<img\b((?:"[^"]*"|'[^']*'|[^'">])*)>/gi)) {
    if (pages.length >= MAX_PAGES) break;
    const rawSrc = readAttr(attrs, 'data-original') ?? readAttr(attrs, 'data-src') ?? readAttr(attrs, 'src');
    const src = normalizeJjmhwImageUrl(rawSrc);
    if (!src || seen.has(src)) continue;
    if (/\/cover\.(?:jpe?g|png|webp)(?:\?|$)/i.test(src)) continue;
    seen.add(src);
    pages.push({ index: pages.length, src });
  }

  if (!pages.length) {
    throw new Error('漫小肆这一话没有返回可读取的正文页图。');
  }
  return pages;
}
