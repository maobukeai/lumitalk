/**
 * 再漫画（zaimanhua.com）公开 v4 JSON API 漫画源适配器
 *
 * 特点：
 * - 专注内地国漫（`zone=2308`，实测 20,137 部），按最新更新时间排序，每日持续更新；
 * - 纯匿名 JSON 接口（支持跨域直连），支持分页与远程关键词搜索；
 * - 详情接口返回完整章节列表并自动过滤付费/不可读章节；
 * - 封面与正文页图来自 `images.zaimanhua.com`，无需 Referer 防盗链。
 */

import type { ComicPageRef } from '../../components/reader/comicManifest';
import type { BookSourceBookItem, BookSourceCatalog } from '../../domain/types';

export const ZAIMANHUA_API_ORIGIN = 'https://v4api.zaimanhua.com';
export const ZAIMANHUA_IMAGE_ORIGIN = 'https://images.zaimanhua.com';
export const ZAIMANHUA_CATALOG_URL =
  `${ZAIMANHUA_API_ORIGIN}/app/v1/comic/filter/list?status=0&theme=0&zone=2308&cate=0&sortType=1&page=1&size=20`;
export const ZAIMANHUA_SEARCH_URL_TEMPLATE =
  `${ZAIMANHUA_API_ORIGIN}/app/v1/search/index?keyword={searchTerms}&page=1&sort=0&size=20`;

const CATEGORY = { id: 'zaimanhua-guoman', label: '内地国漫', dimension: 'sunshine' } as const;
const FILTER_PATH = '/app/v1/comic/filter/list';
const SEARCH_PATH = '/app/v1/search/index';
const DETAIL_PATH = /^\/app\/v1\/comic\/detail\/(\d{1,12})$/;
const CHAPTER_PATH = /^\/app\/v1\/comic\/chapter\/(\d{1,12})\/(\d{1,12})$/;
const MAX_CHAPTERS = 1500;
const MAX_PAGES = 500;

export interface ZaimanhuaChapterRef {
  id: string;
  title: string;
  chapterNumber?: string;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function safeHttpsUrl(raw: unknown, allowedOrigin?: string): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2000) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.hash) return undefined;
    if (allowedOrigin && parsed.origin !== allowedOrigin) return undefined;
    return parsed.href;
  } catch {
    return undefined;
  }
}

export function isZaimanhuaCatalogUrl(url: URL): boolean {
  if (url.origin !== ZAIMANHUA_API_ORIGIN || url.username || url.password || url.hash) return false;
  if (url.pathname === FILTER_PATH) {
    const page = url.searchParams.get('page');
    return (!page || /^[1-9]\d{0,4}$/.test(page));
  }
  if (url.pathname === SEARCH_PATH) {
    const keyword = url.searchParams.get('keyword');
    const page = url.searchParams.get('page');
    return Boolean(keyword?.trim()) && keyword!.length <= 200 && (!page || /^[1-9]\d{0,4}$/.test(page));
  }
  return false;
}

export function isZaimanhuaPublicUrl(url: URL): boolean {
  if (isZaimanhuaCatalogUrl(url)) return true;
  if (url.origin !== ZAIMANHUA_API_ORIGIN || url.username || url.password || url.hash || url.search) return false;
  return DETAIL_PATH.test(url.pathname) || CHAPTER_PATH.test(url.pathname);
}

export function buildZaimanhuaDetailUrl(comicId: string): string {
  if (!/^\d{1,12}$/.test(comicId)) throw new Error('再漫画作品编号无效。');
  return `${ZAIMANHUA_API_ORIGIN}/app/v1/comic/detail/${comicId}`;
}

export function buildZaimanhuaChapterUrl(comicId: string, chapterId: string): string {
  if (!/^\d{1,12}$/.test(comicId) || !/^\d{1,12}$/.test(chapterId)) {
    throw new Error('再漫画章节编号无效。');
  }
  return `${ZAIMANHUA_API_ORIGIN}/app/v1/comic/chapter/${comicId}/${chapterId}`;
}

export function resolveZaimanhuaWorkId(
  catalogUrl: string,
  book: Pick<BookSourceBookItem, 'downloadUrl' | 'code'>
): string | null {
  try {
    const catalog = new URL(catalogUrl);
    if (!isZaimanhuaCatalogUrl(catalog)) return null;
    if (book.downloadUrl) {
      const target = new URL(book.downloadUrl);
      const id = target.origin === ZAIMANHUA_API_ORIGIN && !target.search
        ? DETAIL_PATH.exec(target.pathname)?.[1]
        : undefined;
      if (id) return id;
    }
    return /^\d{1,12}$/.test(book.code ?? '') ? book.code : null;
  } catch {
    return null;
  }
}

export function parseZaimanhuaCatalog(rawText: string, requestedUrl: URL): BookSourceCatalog {
  if (!isZaimanhuaCatalogUrl(requestedUrl)) throw new Error('再漫画公开目录地址无效。');
  let json: unknown;
  try {
    json = JSON.parse(rawText);
  } catch {
    throw new Error('再漫画目录接口返回的 JSON 无法解析。');
  }
  const root = asRecord(json);
  const data = asRecord(root?.data);
  if (!root || root.errno !== 0 || !data) {
    throw new Error('再漫画目录接口返回异常状态。');
  }

  const isSearch = requestedUrl.pathname === SEARCH_PATH;
  const rawList = Array.isArray(isSearch ? data.list : data.comicList)
    ? ((isSearch ? data.list : data.comicList) as unknown[])
    : [];
  const books = new Map<string, BookSourceBookItem>();

  for (const entry of rawList) {
    const item = asRecord(entry);
    if (!item) continue;
    const rawId = item.id ?? item.comic_id;
    const id = typeof rawId === 'number' || typeof rawId === 'string' ? String(rawId).trim() : '';
    if (!/^\d{1,12}$/.test(id) || books.has(id)) continue;
    if (item.isFee === true) continue;
    const title = String(item.name ?? item.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 180);
    if (!title) continue;
    const author = String(item.authors ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
    const coverUrl = safeHttpsUrl(item.cover, ZAIMANHUA_IMAGE_ORIGIN);
    const status = String(item.status ?? '').trim();
    const lastChapter = String(item.last_update_chapter_name ?? item.last_name ?? '').trim();
    const types = String(item.types ?? '').trim();
    const summaryParts = [status, types, lastChapter ? `最新：${lastChapter}` : ''].filter(Boolean);

    books.set(id, {
      id: `zaimanhua-${id}`,
      code: id.slice(0, 60),
      title,
      author,
      categoryId: CATEGORY.id,
      dimension: CATEGORY.dimension,
      format: 'comic',
      path: `zaimanhua/${id}.comic.json`,
      sizeBytes: 0,
      ...(coverUrl ? { coverUrl } : {}),
      ...(summaryParts.length ? { description: summaryParts.join(' · ').slice(0, 240) } : {}),
      downloadUrl: buildZaimanhuaDetailUrl(id),
      comicReadingHint: 'webtoon',
      comicLanguageTag: 'zh-CN',
    });
  }

  if (!books.size && !isSearch) {
    throw new Error('再漫画未返回可读取的内地国漫目录。');
  }

  const page = Math.max(1, Number(requestedUrl.searchParams.get('page') ?? 1));
  const size = Math.max(1, Number(requestedUrl.searchParams.get('size') ?? 20));
  const totalNum = typeof data.totalNum === 'number'
    ? data.totalNum
    : typeof data.total === 'number'
      ? data.total
      : undefined;
  const hasMore = totalNum !== undefined ? page * size < totalNum : rawList.length >= size;
  let nextPageUrl: string | undefined;
  if (hasMore && page < 5000) {
    const next = new URL(requestedUrl.href);
    next.searchParams.set('page', String(page + 1));
    nextPageUrl = next.href;
  }

  return {
    schemaVersion: 1,
    protocol: 'zaimanhua_api',
    sourceName: '再漫画 · 内地国漫',
    updatedAt: new Date().toISOString(),
    basePath: './',
    categories: [CATEGORY],
    books: [...books.values()],
    searchUrlTemplate: ZAIMANHUA_SEARCH_URL_TEMPLATE,
    ...(nextPageUrl ? { nextPageUrl } : {}),
  };
}

export function parseZaimanhuaChapters(rawText: string): ZaimanhuaChapterRef[] {
  let json: unknown;
  try {
    json = JSON.parse(rawText);
  } catch {
    throw new Error('再漫画作品详情返回格式异常。');
  }
  const root = asRecord(json);
  const inner = asRecord(asRecord(root?.data)?.data) ?? asRecord(root?.data);
  if (!root || root.errno !== 0 || !inner) {
    const upstreamMsg = typeof root?.errmsg === 'string' && root.errmsg.trim()
      ? root.errmsg.trim()
      : '再漫画作品详情接口返回异常状态。';
    throw new Error(upstreamMsg.includes('不存在') || upstreamMsg.includes('删除')
      ? `该作品在再漫画已下架或删除（${upstreamMsg}）。`
      : upstreamMsg);
  }
  const groups = Array.isArray(inner.chapters) ? inner.chapters : [];
  const collected: Array<ZaimanhuaChapterRef & { order: number; groupRank: number }> = [];
  const seen = new Set<string>();

  groups.forEach((groupRaw, groupIndex) => {
    const group = asRecord(groupRaw);
    const groupTitle = String(group?.title ?? '').trim();
    const list = Array.isArray(group?.data) ? group.data : [];
    const prefix = groups.length > 1 && groupTitle && groupTitle !== '连载' ? `${groupTitle} · ` : '';

    for (const chRaw of list) {
      const ch = asRecord(chRaw);
      if (!ch) continue;
      if (ch.is_fee === true || ch.canRead === false) continue;
      const rawId = ch.chapter_id ?? ch.id;
      const id = typeof rawId === 'number' || typeof rawId === 'string' ? String(rawId).trim() : '';
      if (!/^\d{1,12}$/.test(id) || seen.has(id)) continue;
      const rawName = String(ch.chapter_name ?? ch.chapter_title ?? '').replace(/\s+/g, ' ').trim();
      const title = `${prefix}${rawName || `章节 ${id}`}`.slice(0, 140);
      const chapterNumber = /^(?:第\s*)?(\d+(?:\.\d+)?)(?=[话話回章卷\s.、：:]|$)/.exec(rawName)?.[1];
      const order = typeof ch.chapter_order === 'number' && Number.isFinite(ch.chapter_order)
        ? ch.chapter_order
        : 0;
      seen.add(id);
      collected.push({
        id,
        title,
        ...(chapterNumber ? { chapterNumber } : {}),
        order,
        groupRank: groupIndex,
      });
    }
  });

  if (!collected.length) {
    throw new Error('该作品暂无可免费读取的章节。');
  }

  collected.sort((a, b) => a.groupRank - b.groupRank || a.order - b.order);
  return collected.slice(0, MAX_CHAPTERS).map(({ id, title, chapterNumber }) => ({
    id,
    title,
    ...(chapterNumber ? { chapterNumber } : {}),
  }));
}

export function parseZaimanhuaChapterPages(rawText: string): ComicPageRef[] {
  let json: unknown;
  try {
    json = JSON.parse(rawText);
  } catch {
    throw new Error('再漫画章节内容返回格式异常。');
  }
  const root = asRecord(json);
  const inner = asRecord(asRecord(root?.data)?.data) ?? asRecord(root?.data);
  if (!root || root.errno !== 0 || !inner) {
    throw new Error('再漫画章节接口返回异常状态。');
  }
  const rawPages = Array.isArray(inner.page_url_hd) && inner.page_url_hd.length > 0
    ? inner.page_url_hd
    : Array.isArray(inner.page_url)
      ? inner.page_url
      : [];
  const pages: ComicPageRef[] = [];
  for (const entry of rawPages) {
    if (pages.length >= MAX_PAGES) break;
    const src = safeHttpsUrl(entry, ZAIMANHUA_IMAGE_ORIGIN);
    if (!src) continue;
    pages.push({ index: pages.length, src });
  }
  if (!pages.length) {
    throw new Error('再漫画这一话没有返回可读取的图片页。');
  }
  return pages;
}
