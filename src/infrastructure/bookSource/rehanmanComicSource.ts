/**
 * Rehanman 禁漫 18+（rehanman.com）成人韩漫源适配器
 *
 * 特点：
 * - 简体中文为主的成人韩漫站（实测共 2,682 部，90 页 × 30 部），每日活跃更新（首页 1~2 天前）；
 * - SSR HTML 结构清晰，无需登录、无 Cloudflare 验证；
 * - 详情页返回完整免费章节（`/webtoon/{id}/{season}/ch-{num}`），正文直出原图；
 * - 封面与正文页图来自 `img.rehanman.com`，无需 Referer 防盗链。
 */

import type { ComicPageRef } from '../../components/reader/comicManifest';
import type { BookSourceBookItem, BookSourceCatalog } from '../../domain/types';
import { decodeXmlEntities } from './opdsParser';

export const REHANMAN_ORIGIN = 'https://rehanman.com';
export const REHANMAN_IMAGE_ORIGIN = 'https://img.rehanman.com';
export const REHANMAN_CATALOG_URL = `${REHANMAN_ORIGIN}/webtoon/manga-new?page=1`;

const CATEGORY = { id: 'rehanman-adult-cn', label: '成人 18+', dimension: 'charm' } as const;
const WORK_PATH = /^\/webtoon\/(\d{1,12})\/?$/;
const CHAPTER_PATH = /^\/webtoon\/(\d{1,12})\/(\d{1,4})\/(ch-\d{1,6}(?:\.\d+)?)\/?$/i;
const MAX_CHAPTERS = 1500;
const MAX_PAGES = 600;

export interface RehanmanChapterRef {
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
  let candidate = raw.trim();
  // Decode Next.js /_next/image?url=... wrapper directly to origin CDN URL
  if (candidate.startsWith('/_next/image?')) {
    try {
      const wrapped = new URL(candidate, REHANMAN_ORIGIN);
      const inner = wrapped.searchParams.get('url');
      if (inner) candidate = inner;
    } catch {
      return undefined;
    }
  }
  try {
    const url = new URL(candidate);
    if (url.protocol !== 'https:' || url.origin !== REHANMAN_IMAGE_ORIGIN || url.username || url.password || url.hash) {
      return undefined;
    }
    return url.href;
  } catch {
    return undefined;
  }
}

export function isRehanmanCatalogUrl(url: URL): boolean {
  if (url.origin !== REHANMAN_ORIGIN || url.username || url.password || url.hash) return false;
  if (url.pathname !== '/webtoon/manga-new' && url.pathname !== '/webtoon/manga-genres/all' && url.pathname !== '/webtoon/manga-weekly/all') {
    return false;
  }
  const page = url.searchParams.get('page');
  return page === null || /^[1-9]\d{0,3}$/.test(page);
}

export function isRehanmanPublicPageUrl(url: URL): boolean {
  if (isRehanmanCatalogUrl(url)) return true;
  if (url.origin !== REHANMAN_ORIGIN || url.username || url.password || url.hash || url.search) return false;
  return WORK_PATH.test(url.pathname) || CHAPTER_PATH.test(url.pathname);
}

export function buildRehanmanWorkUrl(workId: string): string {
  if (!/^\d{1,12}$/.test(workId)) throw new Error('Rehanman 作品编号无效。');
  return `${REHANMAN_ORIGIN}/webtoon/${workId}`;
}

export function buildRehanmanChapterUrl(workId: string, chapterId: string): string {
  if (!/^\d{1,12}$/.test(workId)) throw new Error('Rehanman 作品编号无效。');
  if (!/^\d{1,4}\/ch-\d{1,6}(?:\.\d+)?$/i.test(chapterId)) {
    throw new Error('Rehanman 章节编号无效。');
  }
  return `${REHANMAN_ORIGIN}/webtoon/${workId}/${chapterId}`;
}

export function resolveRehanmanWorkId(
  catalogUrl: string,
  book: Pick<BookSourceBookItem, 'downloadUrl' | 'code'>
): string | null {
  try {
    const catalog = new URL(catalogUrl);
    if (!isRehanmanCatalogUrl(catalog)) return null;
    if (book.downloadUrl) {
      const target = new URL(book.downloadUrl);
      if (target.origin === REHANMAN_ORIGIN && !target.search) {
        const id = WORK_PATH.exec(target.pathname)?.[1];
        if (id) return id;
      }
    }
    return /^\d{1,12}$/.test(book.code ?? '') ? book.code : null;
  } catch {
    return null;
  }
}

export function parseRehanmanCatalog(html: string, requestedUrl: URL): BookSourceCatalog {
  if (!isRehanmanCatalogUrl(requestedUrl)) throw new Error('Rehanman 公开目录地址无效。');
  const books = new Map<string, BookSourceBookItem>();
  const cardStarts = [...html.matchAll(/<div\b[^>]*class="[^"]*\bsky-card\b[^"]*"[^>]*>/gi)]
    .map((m) => m.index ?? -1)
    .filter((i) => i >= 0);

  cardStarts.forEach((start, idx) => {
    const end = cardStarts[idx + 1] ?? Math.min(html.length, start + 5000);
    const segment = html.slice(start, end);
    const hrefMatch = /href=["']\/webtoon\/(\d{1,12})["']/i.exec(segment);
    const id = hrefMatch?.[1];
    if (!id || books.has(id)) return;
    const titleAnchor = /<a\b[^>]*class="[^"]*\bsky-card__title\b[^"]*"[^>]*>([\s\S]*?)<\/a>/i.exec(segment);
    const coverAnchor = /<a\b([^>]*class="[^"]*\bsky-card__cover\b[^"]*"[^>]*)>/i.exec(segment);
    const title = cleanText(titleAnchor?.[1] ?? (coverAnchor ? readAttr(coverAnchor[1] ?? '', 'title') ?? '' : ''), 180);
    if (!title) return;
    const imgTag = /<img\b([^>]+)>/i.exec(segment)?.[1] ?? '';
    const rawSrc = readAttr(imgTag, 'src');
    const coverUrl = safeImageUrl(rawSrc);
    const caption = cleanText(/<span\b[^>]*class="[^"]*\bsky-card__caption\b[^"]*"[^>]*>([\s\S]*?)<\/span>\s*<\/a>/i.exec(segment)?.[1] ?? '', 80);
    const latest = cleanText(/<a\b[^>]*class="[^"]*\bsky-card__text\b[^"]*"[^>]*>([\s\S]*?)<\/a>/i.exec(segment)?.[1] ?? '', 80);
    const description = [caption, latest ? `最新：${latest}` : ''].filter(Boolean).join(' · ').slice(0, 240);

    books.set(id, {
      id: `rehanman-${id}`,
      code: id.slice(0, 60),
      title,
      author: '',
      categoryId: CATEGORY.id,
      dimension: CATEGORY.dimension,
      format: 'comic',
      path: `rehanman/${id}.comic.json`,
      sizeBytes: 0,
      ...(coverUrl ? { coverUrl } : {}),
      ...(description ? { description } : {}),
      downloadUrl: buildRehanmanWorkUrl(id),
      comicReadingHint: 'webtoon',
      comicLanguageTag: 'zh-CN',
    });
  });

  if (!books.size) {
    throw new Error('Rehanman 未返回可读的成人漫画目录。');
  }

  const page = Math.max(1, Number(requestedUrl.searchParams.get('page') ?? 1));
  const pageNumbers = [...html.matchAll(/[?&amp;]page=(\d+)/gi)]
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
    protocol: 'rehanman_html',
    sourceName: 'Rehanman 禁漫 18+',
    updatedAt: new Date().toISOString(),
    basePath: './',
    categories: [CATEGORY],
    books: [...books.values()],
    ...(nextPageUrl ? { nextPageUrl } : {}),
  };
}

export function parseRehanmanChapters(html: string, workId: string): RehanmanChapterRef[] {
  const seen = new Set<string>();
  const collected: Array<RehanmanChapterRef & { season: number; num: number }> = [];

  for (const [, attrs = '', labelHtml = ''] of html.matchAll(/<a\b((?:"[^"]*"|'[^']*'|[^'">])*)>([\s\S]*?)<\/a>/gi)) {
    const href = readAttr(attrs, 'href') ?? '';
    const match = CHAPTER_PATH.exec(href);
    if (!match || match[1] !== workId) continue;
    const seasonStr = match[2] ?? '00';
    const chSlug = match[3] ?? '';
    const id = `${seasonStr}/${chSlug}`;
    const rawLabel = cleanText(labelHtml, 140);
    if (!rawLabel || /^开始阅读(?:\s|$)/.test(rawLabel)) continue;
    if (seen.has(id)) continue;
    seen.add(id);
    const numMatch = /ch-(\d+(?:\.\d+)?)/i.exec(chSlug);
    const chapterNumber = numMatch?.[1];
    collected.push({
      id,
      title: rawLabel,
      ...(chapterNumber ? { chapterNumber } : {}),
      season: Number(seasonStr),
      num: chapterNumber ? Number(chapterNumber) : 0,
    });
  }

  if (!collected.length) {
    throw new Error('Rehanman 未返回可读章节目录。');
  }

  collected.sort((a, b) => a.season - b.season || a.num - b.num);
  return collected.slice(0, MAX_CHAPTERS).map(({ id, title, chapterNumber }) => ({
    id,
    title,
    ...(chapterNumber ? { chapterNumber } : {}),
  }));
}

export function parseRehanmanChapterPages(html: string, workId: string): ComicPageRef[] {
  const seen = new Set<string>();
  const pages: ComicPageRef[] = [];

  for (const [, attrs = ''] of html.matchAll(/<img\b((?:"[^"]*"|'[^']*'|[^'">])*)>/gi)) {
    if (pages.length >= MAX_PAGES) break;
    const rawSrc = readAttr(attrs, 'data-src') ?? readAttr(attrs, 'src');
    const src = safeImageUrl(rawSrc);
    if (!src || seen.has(src)) continue;
    if (/\/thumbnail\.(?:jpe?g|png|webp)(?:\?|$)/i.test(src)) continue;
    if (!src.includes(`/${workId}/`)) continue;
    seen.add(src);
    pages.push({ index: pages.length, src });
  }

  if (!pages.length) {
    throw new Error('Rehanman 这一话没有返回可读取的正文页图。');
  }
  return pages;
}
