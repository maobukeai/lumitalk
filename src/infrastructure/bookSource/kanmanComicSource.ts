/**
 * 看漫（321mh / yyhao）国漫官方聚合 JSON API 适配器
 *
 * 特点：
 * - 收录约 1,689 部热门国漫（57 页 × 30 部），按最新更新排序（当日持续更新）；
 * - 公开匿名 JSON 接口（`acao: *`），支持分页与远程关键词搜索；
 * - 详情接口一次性返回完整章节目录与图片规则（`chapter_domain` + `rule` + `start_num..end_num`），
 *   秒开任意章节并按 `-kmh.middle.webp` 直出高清条漫图（含 `price>0` 标注章实测均可直读）。
 */

import type { ComicPageRef } from '../../components/reader/comicManifest';
import type { BookSourceBookItem, BookSourceCatalog } from '../../domain/types';

export const KANMAN_LIST_ORIGIN = 'https://getconfig-globalapi.yyhao.com';
export const KANMAN_DETAIL_ORIGIN = 'https://comic.321mh.com';
export const KANMAN_COVER_ORIGIN = 'https://image.yqmh.com';
export const KANMAN_CATALOG_URL =
  `${KANMAN_LIST_ORIGIN}/app_api/v5/getsortlist/?product_id=1&productname=kmh&platformname=android&orderby=date&page=1`;
export const KANMAN_SEARCH_URL_TEMPLATE =
  `${KANMAN_LIST_ORIGIN}/app_api/v5/getsortlist/?product_id=1&productname=kmh&platformname=android&orderby=click&search_key={searchTerms}&page=1`;

const CATEGORY = { id: 'kanman-guoman', label: '国漫精品', dimension: 'sunshine' } as const;
const LIST_PATH = '/app_api/v5/getsortlist/';
const DETAIL_PATH = '/app_api/v5/getcomicinfo_body/';
const ALLOWED_IMAGE_DOMAIN = /^(?:yqmh|samanlehua|jumanhua|mhxk)\.com$/i;
const MAX_CHAPTERS = 1500;
const MAX_PAGES = 500;

export interface KanmanChapterRef {
  id: string;
  title: string;
  chapterNumber?: string;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function parseTypes(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) return '';
  return raw
    .split('|')
    .map((part) => part.split(',')[1]?.trim() || part.trim())
    .filter(Boolean)
    .slice(0, 3)
    .join(' / ');
}

export function isKanmanCatalogUrl(url: URL): boolean {
  if (url.origin !== KANMAN_LIST_ORIGIN || url.pathname !== LIST_PATH || url.username || url.password || url.hash) {
    return false;
  }
  const page = url.searchParams.get('page');
  if (page !== null && !/^[1-9]\d{0,3}$/.test(page)) return false;
  const searchKey = url.searchParams.get('search_key');
  if (searchKey !== null && searchKey.length > 200) return false;
  return url.searchParams.get('productname') === 'kmh';
}

export function isKanmanPublicUrl(url: URL): boolean {
  if (isKanmanCatalogUrl(url)) return true;
  if (url.origin === KANMAN_DETAIL_ORIGIN && url.pathname === DETAIL_PATH && !url.username && !url.password && !url.hash) {
    const comicId = url.searchParams.get('comic_id');
    return Boolean(comicId && /^\d{1,12}$/.test(comicId));
  }
  return false;
}

export function buildKanmanDetailUrl(comicId: string): string {
  if (!/^\d{1,12}$/.test(comicId)) throw new Error('看漫作品编号无效。');
  return `${KANMAN_DETAIL_ORIGIN}${DETAIL_PATH}?comic_id=${comicId}&product_id=1&productname=kmh&platformname=android`;
}

export function resolveKanmanWorkId(
  catalogUrl: string,
  book: Pick<BookSourceBookItem, 'downloadUrl' | 'code'>
): string | null {
  try {
    const catalog = new URL(catalogUrl);
    if (!isKanmanCatalogUrl(catalog)) return null;
    if (book.downloadUrl) {
      const target = new URL(book.downloadUrl);
      if (target.origin === KANMAN_DETAIL_ORIGIN && target.pathname === DETAIL_PATH) {
        const id = target.searchParams.get('comic_id');
        if (id && /^\d{1,12}$/.test(id)) return id;
      }
    }
    return /^\d{1,12}$/.test(book.code ?? '') ? book.code : null;
  } catch {
    return null;
  }
}

export function parseKanmanCatalog(rawText: string, requestedUrl: URL): BookSourceCatalog {
  if (!isKanmanCatalogUrl(requestedUrl)) throw new Error('看漫公开目录地址无效。');
  let json: unknown;
  try {
    json = JSON.parse(rawText);
  } catch {
    throw new Error('看漫目录接口返回的 JSON 无法解析。');
  }
  const root = asRecord(json);
  const rawList = Array.isArray(root?.data) ? root.data : [];
  const pageInfo = asRecord(root?.page);
  const isSearch = Boolean(requestedUrl.searchParams.get('search_key')?.trim());
  const books = new Map<string, BookSourceBookItem>();

  for (const entry of rawList) {
    const item = asRecord(entry);
    if (!item) continue;
    const rawId = item.comic_id;
    const id = typeof rawId === 'number' || typeof rawId === 'string' ? String(rawId).trim() : '';
    if (!/^\d{1,12}$/.test(id) || books.has(id)) continue;
    const title = String(item.comic_name ?? '').replace(/\s+/g, ' ').trim().slice(0, 180);
    if (!title) continue;
    const author = String(item.comic_author ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
    const types = parseTypes(item.comic_type);
    const lastChapter = String(item.last_chapter_name ?? '').trim();
    const description = [types, lastChapter ? `最新：${lastChapter}` : ''].filter(Boolean).join(' · ').slice(0, 240);
    const coverUrl = `${KANMAN_COVER_ORIGIN}/mh/${id}.jpg-300x400.webp`;

    books.set(id, {
      id: `kanman-${id}`,
      code: id.slice(0, 60),
      title,
      author,
      categoryId: CATEGORY.id,
      dimension: CATEGORY.dimension,
      format: 'comic',
      path: `kanman/${id}.comic.json`,
      sizeBytes: 0,
      coverUrl,
      ...(description ? { description } : {}),
      downloadUrl: buildKanmanDetailUrl(id),
      comicReadingHint: 'webtoon',
      comicLanguageTag: 'zh-CN',
    });
  }

  if (!books.size && !isSearch) {
    throw new Error('看漫未返回可读取的国漫目录。');
  }

  const currentPage = Math.max(1, Number(pageInfo?.current_page ?? requestedUrl.searchParams.get('page') ?? 1));
  const totalPage = Math.max(currentPage, Number(pageInfo?.total_page ?? currentPage));
  let nextPageUrl: string | undefined;
  if (currentPage < totalPage && currentPage < 500) {
    const next = new URL(requestedUrl.href);
    next.searchParams.set('page', String(currentPage + 1));
    nextPageUrl = next.href;
  }

  return {
    schemaVersion: 1,
    protocol: 'kanman_api',
    sourceName: '看漫 · 国漫',
    updatedAt: new Date().toISOString(),
    basePath: './',
    categories: [CATEGORY],
    books: [...books.values()],
    searchUrlTemplate: KANMAN_SEARCH_URL_TEMPLATE,
    ...(nextPageUrl ? { nextPageUrl } : {}),
  };
}

export function parseKanmanChapters(rawText: string): KanmanChapterRef[] {
  let json: unknown;
  try {
    json = JSON.parse(rawText);
  } catch {
    throw new Error('看漫作品详情返回格式异常。');
  }
  const root = asRecord(json);
  const rawChapters = Array.isArray(root?.comic_chapter) ? root.comic_chapter : [];
  const collected: Array<KanmanChapterRef & { order: number }> = [];
  const seen = new Set<string>();

  for (const chRaw of rawChapters) {
    const ch = asRecord(chRaw);
    if (!ch) continue;
    const id = String(ch.chapter_id ?? '').trim();
    if (!id || id.length > 80 || seen.has(id)) continue;
    const domain = String(ch.chapter_domain ?? '').trim();
    const rule = String(ch.rule ?? '').trim();
    const startNum = Number(ch.start_num ?? 1);
    const endNum = Number(ch.end_num ?? 0);
    if (!domain || !ALLOWED_IMAGE_DOMAIN.test(domain) || !rule.includes('$$') || !Number.isFinite(endNum) || endNum < startNum) {
      continue;
    }
    const rawName = String(ch.chapter_name ?? '').replace(/\s+/g, ' ').trim();
    const title = (rawName || `章节 ${id}`).slice(0, 140);
    const chapterNumber = /^(?:第\s*)?(\d+(?:\.\d+)?)(?=[话話回章\s.、：:]|$)/.exec(rawName)?.[1];
    const order = Number(ch.chapter_order_num ?? 0);
    seen.add(id);
    collected.push({
      id,
      title,
      ...(chapterNumber ? { chapterNumber } : {}),
      order: Number.isFinite(order) ? order : 0,
    });
  }

  if (!collected.length) {
    throw new Error('看漫未返回可读的章节列表。');
  }

  collected.sort((a, b) => a.order - b.order);
  return collected.slice(0, MAX_CHAPTERS).map(({ id, title, chapterNumber }) => ({
    id,
    title,
    ...(chapterNumber ? { chapterNumber } : {}),
  }));
}

export function parseKanmanChapterPages(rawText: string, chapterId: string): ComicPageRef[] {
  let json: unknown;
  try {
    json = JSON.parse(rawText);
  } catch {
    throw new Error('看漫作品详情返回格式异常。');
  }
  const root = asRecord(json);
  const rawChapters = Array.isArray(root?.comic_chapter) ? root.comic_chapter : [];
  const target = rawChapters
    .map(asRecord)
    .find((ch) => ch && String(ch.chapter_id ?? '').trim() === chapterId);
  if (!target) {
    throw new Error('看漫未在当前作品中找到该章节。');
  }

  const domain = String(target.chapter_domain ?? '').trim();
  const rule = String(target.rule ?? '').trim();
  if (!domain || !ALLOWED_IMAGE_DOMAIN.test(domain) || !rule.startsWith('/') || !rule.includes('$$')) {
    throw new Error('看漫该章节的图片路径格式暂不支持。');
  }
  const startNum = Math.max(1, Math.floor(Number(target.start_num ?? 1)));
  const endNum = Math.floor(Number(target.end_num ?? 0));
  if (!Number.isFinite(endNum) || endNum < startNum) {
    throw new Error('看漫该章节没有可读取的图片页。');
  }

  const pages: ComicPageRef[] = [];
  for (let pageNo = startNum; pageNo <= endNum && pages.length < MAX_PAGES; pageNo++) {
    const relPath = rule.replace('$$', String(pageNo));
    const src = `https://mhpic.${domain}${relPath}-kmh.middle.webp`;
    const fallbackSrc = `https://mhpic.${domain}${relPath}`;
    pages.push({
      index: pages.length,
      src,
      fallbackSrc,
    });
  }
  if (!pages.length) {
    throw new Error('看漫该章节没有返回可读取的图片页。');
  }
  return pages;
}
