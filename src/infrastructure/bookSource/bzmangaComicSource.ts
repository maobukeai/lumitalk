/**
 * 包子漫画（cn.bzmanga.com）国漫目录适配器
 *
 * 特点：
 * - 国漫分类（`region=cn`，实测 750+ 页 × 36 ≈ 2.7 万部），每日持续更新；
 * - SSR HTML 结构清晰，支持分页与远程关键词搜索（`/search?q={searchTerms}`）；
 * - 直接构造 `/comic/chapter/{slug}/{section}_{slot}.html` 避免重定向；
 * - 严格校验正文图片路径包含 `/scomic/{slug}/`，拦截上游偶发的串图/占位页，并透传宽高属性。
 */

import type { ComicPageRef } from '../../components/reader/comicManifest';
import type { BookSourceBookItem, BookSourceCatalog } from '../../domain/types';
import { decodeXmlEntities } from './opdsParser';

export const BZMANGA_ORIGIN = 'https://cn.bzmanga.com';
export const BZMANGA_CATALOG_URL =
  `${BZMANGA_ORIGIN}/classify?type=all&region=cn&state=all&filter=%2a&page=1`;
export const BZMANGA_SEARCH_URL_TEMPLATE = `${BZMANGA_ORIGIN}/search?q={searchTerms}`;

const CATEGORY = { id: 'bzmanga-guoman', label: '国漫直读', dimension: 'sunshine' } as const;
const COVER_HOST = 'static-tw.baozimh.com';
const PAGE_HOSTS = new Set(['s1.bzcdn.net', 's2.bzcdn.net', 's1.baozimh.com', 's2.baozimh.com']);
const WORK_PATH = /^\/comic\/([a-z0-9_-]{1,120})$/i;
const CHAPTER_PATH = /^\/comic\/chapter\/([a-z0-9_-]{1,120})\/(\d{1,3})_(\d{1,6})\.html$/i;
const MAX_CHAPTERS = 2000;
const MAX_PAGES = 500;

export interface BzmangaChapterRef {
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

function safeCoverUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.hostname !== COVER_HOST || url.username || url.password) return undefined;
    if (/default_cover/i.test(url.pathname)) return undefined;
    return url.href;
  } catch {
    return undefined;
  }
}

function safePageUrl(raw: string | undefined, slug: string): string | undefined {
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || !PAGE_HOSTS.has(url.hostname) || url.username || url.password || url.hash) {
      return undefined;
    }
    if (!url.pathname.toLowerCase().includes(`/scomic/${slug.toLowerCase()}/`)) return undefined;
    return url.href;
  } catch {
    return undefined;
  }
}

export function isBzmangaCatalogUrl(url: URL): boolean {
  if (url.origin !== BZMANGA_ORIGIN || url.username || url.password || url.hash) return false;
  if (url.pathname === '/classify') {
    const page = url.searchParams.get('page');
    return url.searchParams.get('region') === 'cn' && (!page || /^[1-9]\d{0,3}$/.test(page));
  }
  if (url.pathname === '/search') {
    const q = url.searchParams.get('q');
    return Boolean(q?.trim()) && q!.length <= 200;
  }
  return false;
}

export function isBzmangaPublicPageUrl(url: URL): boolean {
  if (isBzmangaCatalogUrl(url)) return true;
  if (url.origin !== BZMANGA_ORIGIN || url.username || url.password || url.hash || url.search) return false;
  return WORK_PATH.test(url.pathname) || CHAPTER_PATH.test(url.pathname);
}

export function buildBzmangaWorkUrl(slug: string): string {
  if (!/^[a-z0-9_-]{1,120}$/i.test(slug)) throw new Error('包子漫画作品编号无效。');
  return `${BZMANGA_ORIGIN}/comic/${slug}`;
}

export function buildBzmangaChapterUrl(slug: string, chapterId: string): string {
  if (!/^[a-z0-9_-]{1,120}$/i.test(slug) || !/^\d{1,3}_\d{1,6}$/.test(chapterId)) {
    throw new Error('包子漫画章节编号无效。');
  }
  return `${BZMANGA_ORIGIN}/comic/chapter/${slug}/${chapterId}.html`;
}

export function resolveBzmangaWorkSlug(
  catalogUrl: string,
  book: Pick<BookSourceBookItem, 'downloadUrl'>
): string | null {
  try {
    const catalog = new URL(catalogUrl);
    if (!isBzmangaCatalogUrl(catalog) || !book.downloadUrl) return null;
    const target = new URL(book.downloadUrl);
    if (target.origin !== BZMANGA_ORIGIN || target.search) return null;
    return WORK_PATH.exec(target.pathname)?.[1] ?? null;
  } catch {
    return null;
  }
}

export function parseBzmangaCatalog(html: string, requestedUrl: URL): BookSourceCatalog {
  if (!isBzmangaCatalogUrl(requestedUrl)) throw new Error('包子漫画公开目录地址无效。');
  const isSearch = requestedUrl.pathname === '/search';
  const body = html.includes('<body') ? html.slice(html.indexOf('<body')) : html;
  const books = new Map<string, BookSourceBookItem>();

  const cardStarts = [...body.matchAll(/<div\b[^>]*class="[^"]*\bcomics-card\b[^"]*"[^>]*>/gi)]
    .map((m) => m.index ?? -1)
    .filter((i) => i >= 0);

  cardStarts.forEach((start, idx) => {
    const end = cardStarts[idx + 1] ?? Math.min(body.length, start + 3500);
    const segment = body.slice(start, end);
    const linkMatch = /<a\b((?:"[^"]*"|'[^']*'|[^'">])*)>/i.exec(segment);
    if (!linkMatch) return;
    const href = readAttr(linkMatch[1] ?? '', 'href') ?? '';
    const slug = WORK_PATH.exec(href)?.[1];
    if (!slug || books.has(slug)) return;
    const title = (readAttr(linkMatch[1] ?? '', 'title') || readAttr(linkMatch[1] ?? '', 'aria-label') || '').trim();
    if (!title || title.includes('{{')) return;
    const ampImg = /<amp-img\b([^>]*src="https:\/\/static-tw\.baozimh\.com\/cover\/(?!default_cover)[^"]+"[^>]*)>/i.exec(segment)?.[1]
      ?? /<img\b([^>]*src="https:\/\/static-tw\.baozimh\.com\/cover\/(?!default_cover)[^"]+"[^>]*)>/i.exec(segment)?.[1];
    const coverUrl = ampImg ? safeCoverUrl(readAttr(ampImg, 'src')) : undefined;
    const rawAuthor = cleanText(/<small\b[^>]*class="[^"]*\btags\b[^"]*"[^>]*>([\s\S]*?)<\/small>/i.exec(segment)?.[1] ?? '', 120);
    const author = rawAuthor.includes('{{') ? '' : rawAuthor;

    books.set(slug, {
      id: `bzmanga-${slug.slice(0, 48)}`,
      code: slug.slice(0, 60),
      title: title.slice(0, 180),
      author,
      categoryId: CATEGORY.id,
      dimension: CATEGORY.dimension,
      format: 'comic',
      path: `bzmanga/${slug.slice(0, 60)}.comic.json`,
      sizeBytes: 0,
      ...(coverUrl ? { coverUrl } : {}),
      downloadUrl: buildBzmangaWorkUrl(slug),
      comicReadingHint: 'webtoon',
      comicLanguageTag: 'zh-CN',
    });
  });

  if (!books.size && !isSearch) {
    throw new Error('包子漫画未返回可读取的国漫目录。');
  }

  let nextPageUrl: string | undefined;
  if (!isSearch && books.size >= 24) {
    const page = Math.max(1, Number(requestedUrl.searchParams.get('page') ?? 1));
    if (page < 2000) {
      const next = new URL(requestedUrl.href);
      next.searchParams.set('page', String(page + 1));
      nextPageUrl = next.href;
    }
  }

  return {
    schemaVersion: 1,
    protocol: 'bzmanga_html',
    sourceName: '包子漫画 · 国漫',
    updatedAt: new Date().toISOString(),
    basePath: './',
    categories: [CATEGORY],
    books: [...books.values()],
    searchUrlTemplate: BZMANGA_SEARCH_URL_TEMPLATE,
    ...(nextPageUrl ? { nextPageUrl } : {}),
  };
}

export function parseBzmangaChapters(html: string, slug: string): BzmangaChapterRef[] {
  const seen = new Set<string>();
  const collected: Array<BzmangaChapterRef & { section: number; slot: number }> = [];
  const lowerSlug = slug.toLowerCase();

  for (const [, attrs = '', labelHtml = ''] of html.matchAll(/<a\b((?:"[^"]*"|'[^']*'|[^'">])*)>([\s\S]*?)<\/a>/gi)) {
    const href = readAttr(attrs, 'href') ?? '';
    if (!href.includes('/user/page_direct?')) continue;
    let url: URL;
    try {
      url = new URL(href, BZMANGA_ORIGIN);
    } catch {
      continue;
    }
    const comicId = (url.searchParams.get('comic_id') ?? '').toLowerCase();
    const sectionStr = url.searchParams.get('section_slot') ?? '';
    const slotStr = url.searchParams.get('chapter_slot') ?? '';
    if (comicId !== lowerSlug || !/^\d{1,3}$/.test(sectionStr) || !/^\d{1,6}$/.test(slotStr)) continue;
    const id = `${sectionStr}_${slotStr}`;
    if (seen.has(id)) continue;
    const title = cleanText(labelHtml, 140);
    if (!title) continue;
    const chapterNumber = /^(?:第\s*)?(\d+(?:\.\d+)?)(?=[话話回章\s.、：:]|$)/.exec(title)?.[1];
    seen.add(id);
    collected.push({
      id,
      title,
      ...(chapterNumber ? { chapterNumber } : {}),
      section: Number(sectionStr),
      slot: Number(slotStr),
    });
  }

  if (!collected.length) {
    throw new Error('包子漫画未返回可读章节目录。');
  }

  collected.sort((a, b) => a.section - b.section || a.slot - b.slot);
  return collected.slice(0, MAX_CHAPTERS).map(({ id, title, chapterNumber }) => ({
    id,
    title,
    ...(chapterNumber ? { chapterNumber } : {}),
  }));
}

export function parseBzmangaChapterPages(html: string, slug: string): ComicPageRef[] {
  const seen = new Set<string>();
  const pages: ComicPageRef[] = [];

  for (const [, attrs = ''] of html.matchAll(/<img\b((?:"[^"]*"|'[^']*'|[^'">])*)>/gi)) {
    if (pages.length >= MAX_PAGES) break;
    const rawSrc = readAttr(attrs, 'data-src') ?? readAttr(attrs, 'src');
    const src = safePageUrl(rawSrc, slug);
    if (!src || seen.has(src)) continue;
    seen.add(src);
    const width = Number(readAttr(attrs, 'width'));
    const height = Number(readAttr(attrs, 'height'));
    pages.push({
      index: pages.length,
      src,
      ...(Number.isFinite(width) && width > 0 ? { width } : {}),
      ...(Number.isFinite(height) && height > 0 ? { height } : {}),
    });
  }

  if (!pages.length) {
    throw new Error('包子漫画这一话暂未返回匹配的页图（可能为上游占位或失效章节）。');
  }
  return pages;
}
