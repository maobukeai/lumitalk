/**
 * W漫画（www.wmanhua.com）国漫直读适配器
 *
 * 特点：
 * - 国漫分区 `/sort?page=1&order=desc&category=3`（实测 48 页共约 1,145 部纯国漫），
 *   每日持续更新（抽检前 5 部均为 `2026-12-23`~`2026-12-24` 最新章节）；
 * - 支持分页浏览与远程关键词搜索（`/search?query={searchTerms}&page=1`）；
 * - `POST /comic/{workId}` 返回完整 JSON 章节目录（实测《斗罗大陆 5》返回全部 322 话）；
 *   若章节接口受限则回退解析详情页内嵌的最新 12 话列表；
 * - 封面与正文均托管于独立图床 `image4.wmanhua.com`（实测无 Referer 直连 `200 image/webp`，
 *   抽检 5/5 可读，宽 `800~1020px` WebP，最高 `1020×1821`）。
 */

import type { ComicPageRef } from '../../components/reader/comicManifest';
import type { BookSourceBookItem, BookSourceCatalog } from '../../domain/types';
import { decodeXmlEntities } from './opdsParser';

export const WMANHUA_ORIGIN = 'https://www.wmanhua.com';
export const WMANHUA_IMAGE_ORIGIN = 'https://image4.wmanhua.com';
export const WMANHUA_CATALOG_URL = `${WMANHUA_ORIGIN}/sort?page=1&order=desc&category=3`;
export const WMANHUA_SEARCH_URL_TEMPLATE = `${WMANHUA_ORIGIN}/search?query={searchTerms}&page=1`;

const CATEGORY = { id: 'wmanhua-guoman', label: '国漫直读', dimension: 'sunshine' } as const;
const WORK_PATH = /^\/comic\/(\d{1,12})\.html$/i;
const CHAPTERS_API_PATH = /^\/comic\/(\d{1,12})$/;
const CHAPTER_PATH = /^\/chapter\/(\d{1,12})-(\d{1,12})\.html$/i;
const MAX_CHAPTERS = 2000;
const MAX_PAGES = 600;

export interface WmanhuaChapterRef {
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

/** Allowlist `image4.wmanhua.com/mh/...` cover and chapter images. */
export function isWmanhuaImageUrl(url: URL): boolean {
  if (url.protocol !== 'https:' || url.username || url.password || url.hash || url.search) return false;
  return url.hostname.toLowerCase() === 'image4.wmanhua.com' && /^\/mh\//i.test(url.pathname);
}

function normalizeWmanhuaImageUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('data:')) return undefined;
  try {
    const parsed = new URL(decodeXmlEntities(trimmed), WMANHUA_IMAGE_ORIGIN);
    parsed.protocol = 'https:';
    return isWmanhuaImageUrl(parsed) ? parsed.href : undefined;
  } catch {
    return undefined;
  }
}

export function isWmanhuaCatalogUrl(url: URL): boolean {
  if (url.origin !== WMANHUA_ORIGIN || url.username || url.password || url.hash) return false;
  if (url.pathname === '/sort') {
    const category = url.searchParams.get('category');
    const page = url.searchParams.get('page');
    if (category !== '3') return false;
    return page === null || /^[1-9]\d{0,3}$/.test(page);
  }
  if (url.pathname === '/search') {
    const query = url.searchParams.get('query');
    const page = url.searchParams.get('page');
    if (!query?.trim() || query.length > 200) return false;
    return page === null || /^[1-9]\d{0,3}$/.test(page);
  }
  return false;
}

export function isWmanhuaPublicPageUrl(url: URL): boolean {
  if (isWmanhuaCatalogUrl(url) || isWmanhuaImageUrl(url)) return true;
  if (url.origin !== WMANHUA_ORIGIN || url.username || url.password || url.hash || url.search) return false;
  return WORK_PATH.test(url.pathname) || CHAPTERS_API_PATH.test(url.pathname) || CHAPTER_PATH.test(url.pathname);
}

export function buildWmanhuaWorkUrl(workId: string): string {
  if (!/^\d{1,12}$/.test(workId)) throw new Error('W漫画 作品编号无效。');
  return `${WMANHUA_ORIGIN}/comic/${workId}.html`;
}

export function buildWmanhuaChaptersApiUrl(workId: string): string {
  if (!/^\d{1,12}$/.test(workId)) throw new Error('W漫画 作品编号无效。');
  return `${WMANHUA_ORIGIN}/comic/${workId}`;
}

export function buildWmanhuaChapterUrl(workId: string, chapterId: string): string {
  if (!/^\d{1,12}$/.test(workId) || !/^\d{1,12}$/.test(chapterId)) {
    throw new Error('W漫画 章节编号无效。');
  }
  return `${WMANHUA_ORIGIN}/chapter/${workId}-${chapterId}.html`;
}

export function resolveWmanhuaWorkId(
  catalogUrl: string,
  book: Pick<BookSourceBookItem, 'downloadUrl' | 'code'>
): string | null {
  try {
    const catalog = new URL(catalogUrl);
    if (!isWmanhuaCatalogUrl(catalog)) return null;
    if (book.downloadUrl) {
      const target = new URL(book.downloadUrl);
      if (target.origin === WMANHUA_ORIGIN && !target.search) {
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
  const next = new URL(requestedUrl.href);
  next.searchParams.set('page', String(page));
  if (requestedUrl.pathname === '/sort' && !next.searchParams.get('order')) {
    next.searchParams.set('order', 'desc');
  }
  return next.href;
}

export function parseWmanhuaCatalog(html: string, requestedUrl: URL): BookSourceCatalog {
  if (!isWmanhuaCatalogUrl(requestedUrl)) throw new Error('W漫画 公开目录地址无效。');
  const isSearch = requestedUrl.pathname === '/search';
  const books = new Map<string, BookSourceBookItem>();

  const cardRegex = /<a\b[^>]*class="[^"]*\bbook\b[^"]*"[^>]*href="\/comic\/(\d{1,12})\.html"[^>]*>([\s\S]*?)<\/a>/gi;
  for (const match of html.matchAll(cardRegex)) {
    const workId = match[1];
    const body = match[2] ?? '';
    if (!workId || books.has(workId)) continue;
    const title = cleanText(/<h3[^>]*>([\s\S]*?)<\/h3>/i.exec(body)?.[1] ?? '', 180);
    if (!title) continue;
    const styleBg = /background-image\s*:\s*url\(\s*['"]?([^'")]+)['"]?\s*\)/i.exec(body)?.[1];
    const coverUrl = normalizeWmanhuaImageUrl(styleBg);
    books.set(workId, {
      id: `wmanhua-${workId}`,
      code: workId,
      title,
      author: '',
      categoryId: CATEGORY.id,
      dimension: CATEGORY.dimension,
      format: 'comic',
      path: `wmanhua/${workId}.comic.json`,
      sizeBytes: 0,
      ...(coverUrl ? { coverUrl } : {}),
      downloadUrl: buildWmanhuaWorkUrl(workId),
      comicReadingHint: 'webtoon',
      comicLanguageTag: 'zh',
    });
  }

  if (!books.size && !isSearch) {
    throw new Error('W漫画 国漫目录页面结构已变更，暂未解析到作品。');
  }

  const currentPage = Math.max(1, Number(requestedUrl.searchParams.get('page') ?? '1'));
  const maxPageMatch =
    /\/\s*(\d{1,4})\s*页/.exec(html) ??
    /max="(\d{1,4})"/.exec(html);
  const maxPage = maxPageMatch ? Number(maxPageMatch[1]) : currentPage;
  const hasNext = currentPage < maxPage;

  return {
    schemaVersion: 1,
    protocol: 'wmanhua_html',
    sourceName: isSearch
      ? `W漫画 · 搜索「${requestedUrl.searchParams.get('query') ?? ''}」`
      : 'W漫画 国漫',
    updatedAt: new Date().toISOString(),
    basePath: './',
    categories: [CATEGORY],
    books: [...books.values()],
    ...(hasNext ? { nextPageUrl: buildPageUrl(requestedUrl, currentPage + 1) } : {}),
    searchUrlTemplate: WMANHUA_SEARCH_URL_TEMPLATE,
  };
}

/** Parse full chapter list returned by `POST /comic/{workId}`. */
export function parseWmanhuaChaptersJson(jsonText: string, workId: string): WmanhuaChapterRef[] {
  if (!/^\d{1,12}$/.test(workId)) throw new Error('W漫画 作品编号无效。');
  let parsed: { code?: number; data?: { chapters?: unknown[] } };
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('W漫画 章节目录接口返回了无效 JSON。');
  }
  const list = Array.isArray(parsed?.data?.chapters) ? parsed.data.chapters : [];
  if (parsed?.code !== 0 || !list.length) {
    throw new Error('W漫画 章节目录接口未返回章节。');
  }
  const seen = new Set<string>();
  const chapters: WmanhuaChapterRef[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const id = String(rec.id ?? '').trim();
    const title = cleanText(String(rec.chapterName ?? ''), 140);
    if (!/^\d{1,12}$/.test(id) || !title || seen.has(id)) continue;
    seen.add(id);
    const numMatch = /(?:第\s*)?(\d{1,5}(?:\.\d{1,2})?)\s*[话話回章.\s]/.exec(title);
    chapters.push({
      id,
      title,
      ...(numMatch?.[1] ? { chapterNumber: numMatch[1] } : {}),
    });
    if (chapters.length >= MAX_CHAPTERS) break;
  }
  if (!chapters.length) throw new Error('W漫画 未解析到有效章节。');
  return chapters;
}

/** Fallback parser for the embedded 12 latest chapters on `/comic/{workId}.html`. */
export function parseWmanhuaChaptersHtml(html: string, workId: string): WmanhuaChapterRef[] {
  if (!/^\d{1,12}$/.test(workId)) throw new Error('W漫画 作品编号无效。');
  const seen = new Set<string>();
  const chapters: WmanhuaChapterRef[] = [];
  const regex = new RegExp(
    `<a\\b[^>]*href="\\/chapter\\/${workId}-(\\d{1,12})\\.html"[^>]*>([\\s\\S]{0,160}?)<\\/a>`,
    'gi'
  );
  for (const match of html.matchAll(regex)) {
    const id = match[1];
    const title = cleanText(match[2] ?? '', 140);
    if (!id || !title || seen.has(id)) continue;
    seen.add(id);
    const numMatch = /(?:第\s*)?(\d{1,5}(?:\.\d{1,2})?)\s*[话話回章.\s]/.exec(title);
    chapters.push({
      id,
      title,
      ...(numMatch?.[1] ? { chapterNumber: numMatch[1] } : {}),
    });
    if (chapters.length >= MAX_CHAPTERS) break;
  }
  if (!chapters.length) throw new Error('W漫画 详情页未解析到章节目录。');
  return chapters;
}

/** Parse `totalPages` and `imgBaseUrl` from `/chapter/{workId}-{chapterId}.html`. */
export function parseWmanhuaChapterPages(html: string): ComicPageRef[] {
  const totalMatch = /var\s+totalPages\s*=\s*parseInt\(\s*['"](\d{1,4})['"]\s*\)/i.exec(html);
  const baseMatch =
    /var\s+imgBaseUrl\s*=\s*['"](https:\/\/image4\.wmanhua\.com\/mh\/[^'"]+)['"]\s*\+\s*\(\s*['"]([^'"]+)['"]/i.exec(
      html
    );
  const totalPages = totalMatch ? Math.min(MAX_PAGES, Number(totalMatch[1])) : 0;
  if (!totalPages || !baseMatch?.[1] || !baseMatch?.[2]) {
    throw new Error('W漫画 阅读页未解析到有效页图索引。');
  }
  const baseUrl = normalizeWmanhuaImageUrl(`${baseMatch[1]}${baseMatch[2]}/`);
  if (!baseUrl) {
    throw new Error('W漫画 图床地址不符合安全规范。');
  }
  const pages: ComicPageRef[] = [];
  for (let i = 1; i <= totalPages; i += 1) {
    pages.push({ index: i - 1, src: `${baseUrl}${i}.webp` });
  }
  return pages;
}
