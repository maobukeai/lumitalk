/**
 * 瓜子漫画（guazimanhua.com）国漫目录适配器
 *
 * 特点：
 * - 使用国漫分类（`city=338&sort=update`，实测 62 页 × 36 ≈ 2,202 部纯国漫；全站约 2.7 万部）；
 * - 每日更新（`update.php` 当日更新 30+ 部），支持分页与站内关键词搜索；
 * - 完整免费章节目录，正文页图来自 `img.guazicdn.com`，无需 Referer 防盗链。
 */

import type { ComicPageRef } from '../../components/reader/comicManifest';
import type { BookSourceBookItem, BookSourceCatalog } from '../../domain/types';
import { decodeXmlEntities } from './opdsParser';

export const GUAZIMANHUA_ORIGIN = 'https://www.guazimanhua.com';
export const GUAZIMANHUA_IMAGE_ORIGIN = 'https://img.guazicdn.com';
export const GUAZIMANHUA_CATALOG_URL = `${GUAZIMANHUA_ORIGIN}/category.php?city=338&sort=update`;
export const GUAZIMANHUA_SEARCH_URL_TEMPLATE = `${GUAZIMANHUA_ORIGIN}/category.php?keyword={searchTerms}`;

const CATEGORY = { id: 'guazimanhua-guoman', label: '国漫直读', dimension: 'sunshine' } as const;
const MAX_CHAPTERS = 1500;
const MAX_PAGES = 500;

export interface GuazimanhuaChapterRef {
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

function safeImageUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  try {
    const url = new URL(raw.replace(/\\\//g, '/'), GUAZIMANHUA_IMAGE_ORIGIN);
    if (url.protocol !== 'https:' || url.origin !== GUAZIMANHUA_IMAGE_ORIGIN || url.username || url.password || url.hash) {
      return undefined;
    }
    return url.href;
  } catch {
    return undefined;
  }
}

export function isGuazimanhuaCatalogUrl(url: URL): boolean {
  if (url.origin !== GUAZIMANHUA_ORIGIN || url.pathname !== '/category.php' || url.username || url.password || url.hash) {
    return false;
  }
  const page = url.searchParams.get('page');
  if (page !== null && !/^[1-9]\d{0,3}$/.test(page)) return false;
  const keyword = url.searchParams.get('keyword');
  if (keyword !== null && (!keyword.trim() || keyword.length > 200)) return false;
  return true;
}

export function isGuazimanhuaPublicPageUrl(url: URL): boolean {
  if (isGuazimanhuaCatalogUrl(url)) return true;
  if (url.origin !== GUAZIMANHUA_ORIGIN || url.username || url.password || url.hash) return false;
  if (url.pathname !== '/comic.php' && url.pathname !== '/chapter.php') return false;
  const id = url.searchParams.get('id');
  return Boolean(id && /^\d{1,12}$/.test(id));
}

export function buildGuazimanhuaWorkUrl(comicId: string): string {
  if (!/^\d{1,12}$/.test(comicId)) throw new Error('瓜子漫画作品编号无效。');
  return `${GUAZIMANHUA_ORIGIN}/comic.php?id=${comicId}`;
}

export function buildGuazimanhuaChapterUrl(chapterId: string): string {
  if (!/^\d{1,12}$/.test(chapterId)) throw new Error('瓜子漫画章节编号无效。');
  return `${GUAZIMANHUA_ORIGIN}/chapter.php?id=${chapterId}`;
}

export function resolveGuazimanhuaWorkId(
  catalogUrl: string,
  book: Pick<BookSourceBookItem, 'downloadUrl' | 'code'>
): string | null {
  try {
    const catalog = new URL(catalogUrl);
    if (!isGuazimanhuaCatalogUrl(catalog)) return null;
    if (book.downloadUrl) {
      const target = new URL(book.downloadUrl);
      if (target.origin === GUAZIMANHUA_ORIGIN && target.pathname === '/comic.php') {
        const id = target.searchParams.get('id');
        if (id && /^\d{1,12}$/.test(id)) return id;
      }
    }
    return /^\d{1,12}$/.test(book.code ?? '') ? book.code : null;
  } catch {
    return null;
  }
}

export function parseGuazimanhuaCatalog(html: string, requestedUrl: URL): BookSourceCatalog {
  if (!isGuazimanhuaCatalogUrl(requestedUrl)) throw new Error('瓜子漫画公开目录地址无效。');
  const isSearch = requestedUrl.searchParams.has('keyword');
  const books = new Map<string, BookSourceBookItem>();

  for (const [, cardHtml = ''] of html.matchAll(/<article\b[^>]*class="[^"]*\bcard\b[^"]*"[^>]*>([\s\S]*?)<\/article>/gi)) {
    const hrefMatch = /href=["']\/comic\.php\?id=(\d{1,12})["']/i.exec(cardHtml);
    const id = hrefMatch?.[1];
    if (!id || books.has(id)) continue;
    const title = cleanText(/<h3\b[^>]*>([\s\S]*?)<\/h3>/i.exec(cardHtml)?.[1] ?? '', 180);
    if (!title) continue;
    const imgTag = /<img\b([^>]+)>/i.exec(cardHtml)?.[1] ?? '';
    const coverUrl = safeImageUrl(readAttr(imgTag, 'data-src') ?? readAttr(imgTag, 'src'));
    const meta = cleanText(/<div\b[^>]*class="[^"]*\bmeta\b[^"]*"[^>]*>([\s\S]*?)<\/div>/i.exec(cardHtml)?.[1] ?? '', 160);
    const author = meta.split(/[·/]/)[0]?.trim() ?? '';
    const genre = cleanText(/<span\b[^>]*class="[^"]*\bgenre\b[^"]*"[^>]*>([\s\S]*?)<\/span>/i.exec(cardHtml)?.[1] ?? '', 40);
    const description = [genre, meta].filter(Boolean).join(' · ').slice(0, 240);

    books.set(id, {
      id: `guazimanhua-${id}`,
      code: id.slice(0, 60),
      title,
      author,
      categoryId: CATEGORY.id,
      dimension: CATEGORY.dimension,
      format: 'comic',
      path: `guazimanhua/${id}.comic.json`,
      sizeBytes: 0,
      ...(coverUrl ? { coverUrl } : {}),
      ...(description ? { description } : {}),
      downloadUrl: buildGuazimanhuaWorkUrl(id),
      comicReadingHint: 'webtoon',
      comicLanguageTag: 'zh-CN',
    });
  }

  if (!books.size && !isSearch) {
    throw new Error('瓜子漫画未返回可读取的国漫目录。');
  }

  const page = Math.max(1, Number(requestedUrl.searchParams.get('page') ?? 1));
  const pageNumbers = [...html.matchAll(/category\.php\?[^"']*?(?:&amp;|&)page=(\d+)/gi)]
    .map((m) => Number(m[1]))
    .filter((n) => Number.isFinite(n) && n > 0);
  const maxPage = pageNumbers.length ? Math.max(...pageNumbers) : page;
  let nextPageUrl: string | undefined;
  if (page < maxPage) {
    const next = new URL(requestedUrl.href);
    next.searchParams.set('page', String(page + 1));
    nextPageUrl = next.href;
  }

  return {
    schemaVersion: 1,
    protocol: 'guazimanhua_html',
    sourceName: '瓜子漫画 · 国漫',
    updatedAt: new Date().toISOString(),
    basePath: './',
    categories: [CATEGORY],
    books: [...books.values()],
    searchUrlTemplate: GUAZIMANHUA_SEARCH_URL_TEMPLATE,
    ...(nextPageUrl ? { nextPageUrl } : {}),
  };
}

export function parseGuazimanhuaChapters(html: string): GuazimanhuaChapterRef[] {
  const listMatch = /<div\b[^>]*data-mobile-chapter-list[^>]*>([\s\S]*?)<\/div>/i.exec(html);
  const scope = listMatch?.[1] ?? html;
  const chapters: GuazimanhuaChapterRef[] = [];
  const seen = new Set<string>();

  for (const [, attrs = '', labelHtml = ''] of scope.matchAll(/<a\b((?:"[^"]*"|'[^']*'|[^'">])*)>([\s\S]*?)<\/a>/gi)) {
    const href = readAttr(attrs, 'href') ?? '';
    const id = /^\/chapter\.php\?id=(\d{1,12})$/.exec(href)?.[1];
    if (!id || seen.has(id)) continue;
    const originalLabel = cleanText(labelHtml, 140);
    if (!originalLabel || /^(?:开始阅读|从第一章开始阅读|继续阅读|最新章节)$/.test(originalLabel)) continue;
    const rawLabel = originalLabel.replace(/\s*阅读\s*$/, '').trim();
    if (!rawLabel) continue;
    const chapterNumber = /^(?:第\s*)?(\d+(?:\.\d+)?)(?=[话話回章\s.、：:]|$)/.exec(rawLabel)?.[1];
    seen.add(id);
    chapters.push({
      id,
      title: rawLabel,
      ...(chapterNumber ? { chapterNumber } : {}),
    });
  }

  if (!chapters.length) {
    throw new Error('瓜子漫画未返回可读章节目录。');
  }

  // 源站列表默认倒序（最新在前），转为正序便于连读；并限制最大条目数。
  chapters.reverse();
  return chapters.slice(0, MAX_CHAPTERS);
}

export function parseGuazimanhuaChapterPages(html: string): ComicPageRef[] {
  const unescaped = html.replace(/\\\//g, '/');
  const seen = new Set<string>();
  const pages: ComicPageRef[] = [];

  for (const match of unescaped.matchAll(/https:\/\/img\.guazicdn\.com\/[^"'\\<> \s]+?\/chapters\/[^"'\\<> \s]+?\.(?:webp|jpe?g|png)(?:\?[^"'\\<> \s]*)?/gi)) {
    if (pages.length >= MAX_PAGES) break;
    const src = safeImageUrl(match[0]);
    if (!src || seen.has(src)) continue;
    seen.add(src);
    pages.push({ index: pages.length, src });
  }

  if (!pages.length) {
    throw new Error('瓜子漫画这一话没有返回可读取的正文页图。');
  }
  return pages;
}
