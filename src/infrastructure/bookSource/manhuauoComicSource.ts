/**
 * 喵趣漫画（www.manhuauo.com）免费下拉式条漫与短篇适配器
 *
 * 特点：
 * - 实测共 425 页（424 × 36 + 7 ≈ 15,271 部），含大量全彩下拉式条漫与「短篇」分类（6 页）；
 * - 每日更新（实测最新更新日期 `2026-12-23`），支持分页浏览与远程关键词搜索（`/search.html?keyword={searchTerms}`）；
 * - 封面与正文均托管于主站同源 HTTPS（`/uploads/covers/...`、`/xinhmg/neirong/...`），实测无 Referer 直连 `200 image/jpeg`；
 * - 章节阅读页内嵌 `var player_aaaa = { ..., "encrypt": 0, "url": "img1|||img2|||..." }`，解析极其干净稳定。
 */

import type { ComicPageRef } from '../../components/reader/comicManifest';
import type { BookSourceBookItem, BookSourceCatalog } from '../../domain/types';
import { decodeXmlEntities } from './opdsParser';

export const MANHUAUO_ORIGIN = 'https://www.manhuauo.com';
export const MANHUAUO_CATALOG_URL = `${MANHUAUO_ORIGIN}/type/cate?page=1`;
export const MANHUAUO_SEARCH_URL_TEMPLATE = `${MANHUAUO_ORIGIN}/search.html?wd={searchTerms}`;

const CATEGORY = { id: 'manhuauo-webstrip-cn', label: '条漫与短篇', dimension: 'sunshine' } as const;
const WORK_PATH = /^\/comic\/(\d{1,12})\.html$/i;
const CHAPTER_PATH = /^\/read\/(\d{1,12}-\d{1,4}-\d{1,6})\.html$/i;
const MAX_CHAPTERS = 2000;
const MAX_PAGES = 600;

export interface ManhuauoChapterRef {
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

/** Normalize and allowlist `www.manhuauo.com` cover / content image URLs to HTTPS. */
export function normalizeManhuauoImageUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('data:')) return undefined;
  try {
    const parsed = new URL(trimmed, MANHUAUO_ORIGIN);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return undefined;
    if (parsed.username || parsed.password) return undefined;
    if (!/^(?:www\.)?manhuauo\.com$/i.test(parsed.hostname) && !/(?:^|\.)(?:manhuauo|xinhmg)\.[a-z]+$/i.test(parsed.hostname)) {
      return undefined;
    }
    parsed.protocol = 'https:';
    return parsed.href;
  } catch {
    return undefined;
  }
}

export function isManhuauoCatalogUrl(url: URL): boolean {
  if (url.origin !== MANHUAUO_ORIGIN || url.username || url.password || url.hash) return false;
  if (/^\/type\/cate(?:\/[^/]+\.html)?\/?$/i.test(url.pathname)) {
    const page = url.searchParams.get('page');
    return page === null || /^[1-9]\d{0,3}$/.test(page);
  }
  if (url.pathname === '/search.html') {
    const wd = url.searchParams.get('wd');
    const page = url.searchParams.get('page');
    if (!wd?.trim() || wd.length > 200) return false;
    return page === null || /^[1-9]\d{0,3}$/.test(page);
  }
  return false;
}

export function isManhuauoPublicPageUrl(url: URL): boolean {
  if (isManhuauoCatalogUrl(url)) return true;
  if (url.origin !== MANHUAUO_ORIGIN || url.username || url.password || url.hash || url.search) return false;
  if (WORK_PATH.test(url.pathname) || CHAPTER_PATH.test(url.pathname)) return true;
  return /^\/(?:uploads|xinhmg)\//i.test(url.pathname);
}

export function buildManhuauoWorkUrl(workId: string): string {
  if (!/^\d{1,12}$/.test(workId)) throw new Error('喵趣漫画作品编号无效。');
  return `${MANHUAUO_ORIGIN}/comic/${workId}.html`;
}

export function buildManhuauoChapterUrl(chapterId: string): string {
  if (!/^\d{1,12}-\d{1,4}-\d{1,6}$/.test(chapterId)) throw new Error('喵趣漫画章节编号无效。');
  return `${MANHUAUO_ORIGIN}/read/${chapterId}.html`;
}

export function resolveManhuauoWorkId(
  catalogUrl: string,
  book: Pick<BookSourceBookItem, 'downloadUrl' | 'code'>
): string | null {
  try {
    const catalog = new URL(catalogUrl);
    if (!isManhuauoCatalogUrl(catalog)) return null;
    if (book.downloadUrl) {
      const target = new URL(book.downloadUrl);
      if (target.origin === MANHUAUO_ORIGIN && !target.search) {
        const id = WORK_PATH.exec(target.pathname)?.[1];
        if (id) return id;
      }
    }
    return /^\d{1,12}$/.test(book.code ?? '') ? book.code : null;
  } catch {
    return null;
  }
}

export function parseManhuauoCatalog(html: string, requestedUrl: URL): BookSourceCatalog {
  if (!isManhuauoCatalogUrl(requestedUrl)) throw new Error('喵趣漫画公开目录地址无效。');
  const isSearch = requestedUrl.pathname === '/search.html';
  const books = new Map<string, BookSourceBookItem>();
  const itemClass = isSearch ? 'mg-search-item' : 'mg-vod-item';
  const itemRegex = new RegExp(`<(?:li|div)\\b[^>]*class="[^"]*\\b${itemClass}\\b[^"]*"[^>]*>`, 'gi');
  const starts = [...html.matchAll(itemRegex)].map((m) => m.index ?? -1).filter((i) => i >= 0);

  starts.forEach((start, idx) => {
    const end = starts[idx + 1] ?? Math.min(html.length, start + 2200);
    const segment = html.slice(start, end);
    const linkMatch = /<a\b([^>]*href=["']\/comic\/(\d{1,12})\.html["'][^>]*)>/i.exec(segment);
    const id = linkMatch?.[2];
    if (!id || books.has(id)) return;
    const rawTitle = readAttr(linkMatch[1] ?? '', 'title')
      ?? cleanText(/class="[^"]*mg-(?:vod|search)-name[^"]*"[^>]*>[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/i.exec(segment)?.[1] ?? '', 180);
    const title = cleanText(rawTitle, 180);
    if (!title) return;
    const rawCover = readAttr(linkMatch[1] ?? '', 'data-original')
      ?? readAttr(linkMatch[1] ?? '', 'data-src')
      ?? readAttr(/<img\b([^>]*)>/i.exec(segment)?.[1] ?? '', 'data-original')
      ?? readAttr(/<img\b([^>]*)>/i.exec(segment)?.[1] ?? '', 'src');
    const coverUrl = normalizeManhuauoImageUrl(rawCover);

    books.set(id, {
      id: `manhuauo-${id}`,
      code: id.slice(0, 60),
      title,
      author: '',
      categoryId: CATEGORY.id,
      dimension: CATEGORY.dimension,
      format: 'comic',
      path: `manhuauo/${id}.comic.json`,
      sizeBytes: 0,
      ...(coverUrl ? { coverUrl } : {}),
      downloadUrl: buildManhuauoWorkUrl(id),
      comicReadingHint: 'webtoon',
      comicLanguageTag: 'zh',
    });
  });

  if (!books.size && !isSearch) {
    throw new Error('喵趣漫画未返回可读的条漫目录。');
  }

  let nextPageUrl: string | undefined;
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

  return {
    schemaVersion: 1,
    protocol: 'manhuauo_html',
    sourceName: '喵趣漫画 下拉条漫与短篇',
    updatedAt: new Date().toISOString(),
    basePath: './',
    categories: [CATEGORY],
    books: [...books.values()],
    searchUrlTemplate: MANHUAUO_SEARCH_URL_TEMPLATE,
    ...(nextPageUrl ? { nextPageUrl } : {}),
  };
}

export function parseManhuauoChapters(html: string, workId: string): ManhuauoChapterRef[] {
  if (!/^\d{1,12}$/.test(workId)) throw new Error('喵趣漫画作品编号无效。');
  const chapters: ManhuauoChapterRef[] = [];
  const seen = new Set<string>();
  const prefix = `${workId}-`;

  for (const [, attrs = '', labelHtml = ''] of html.matchAll(/<a\b((?:"[^"]*"|'[^']*'|[^'">])*)>([\s\S]*?)<\/a>/gi)) {
    const href = readAttr(attrs, 'href') ?? '';
    const id = CHAPTER_PATH.exec(href)?.[1];
    if (!id || !id.startsWith(prefix) || seen.has(id)) continue;
    const text = cleanText(labelHtml, 140);
    // Skip banner/cover wrapper links and CTA buttons
    if (!text || /^(?:开始|继续|立即)阅读$/.test(text)) continue;
    const chapterNumber = /^(?:第\s*)?(\d+(?:\.\d+)?)(?=[话話回章卷\s.\-、：:]|$)/.exec(text)?.[1];
    seen.add(id);
    chapters.push({
      id,
      title: text,
      ...(chapterNumber ? { chapterNumber } : {}),
    });
    if (chapters.length >= MAX_CHAPTERS) break;
  }

  if (!chapters.length) {
    throw new Error('喵趣漫画未返回可读章节目录。');
  }
  return chapters;
}

export function parseManhuauoChapterPages(html: string): ComicPageRef[] {
  const match = /var\s+player_aaaa\s*=\s*(\{[\s\S]*?\})\s*(?:<\/script>|;)/i.exec(html);
  if (!match?.[1]) {
    throw new Error('喵趣漫画阅读页未包含章节页图索引（player_aaaa）。');
  }
  let payload: { encrypt?: number; url?: unknown };
  try {
    payload = JSON.parse(match[1]);
  } catch {
    throw new Error('喵趣漫画章节页图索引解析失败。');
  }
  const rawUrl = typeof payload.url === 'string' ? payload.url : '';
  if (!rawUrl) {
    throw new Error('喵趣漫画这一话没有返回可读取的页图列表。');
  }
  const parts = rawUrl.split('|||').map((s) => s.trim()).filter(Boolean).slice(0, MAX_PAGES);
  const seen = new Set<string>();
  const pages: ComicPageRef[] = [];
  for (const part of parts) {
    if (/\/static\/system\/nopic\.png(?:\?|$)/i.test(part)) continue;
    const src = normalizeManhuauoImageUrl(part);
    if (!src || seen.has(src)) continue;
    seen.add(src);
    pages.push({ index: pages.length, src });
  }
  if (!pages.length) {
    throw new Error('喵趣漫画这一话暂无有效图源（原站返回缺图占位图 nopic.png）。');
  }
  return pages;
}
