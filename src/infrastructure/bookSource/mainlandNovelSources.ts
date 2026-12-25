/**
 * 国内活跃连载网文公开目录与正文解析器（17K 小说网 / 得奇小说网）
 *
 * 设计基线：
 * - 纯正则/字符串解析，零新增依赖，兼容 Web / React Native / Node；
 * - 严格限定 HTTPS 官方域名，禁止凭据、路径穿越与异常查询串；
 * - 仅抓取公开免费章节，自动跳过 VIP 章节与作者公告/请假条；
 * - 导出标准化 UTF-8 TXT（章节标题对齐 splitDocumentTextIntoChapters）。
 */

import type { BookSourceBookItem, BookSourceCatalog } from '../../domain/types';
import { decodeXmlEntities } from './opdsParser';
import { getPublicWebnovelBookSource, getPublicWebnovelCatalogSource, isPublicWebnovelPage } from './publicWebnovelSources';

const NOVEL_17K_ORIGIN = 'https://www.17k.com';
const NOVEL_17K_SEARCH_ORIGIN = 'https://h5.17k.com';
const DEQIXS_ORIGIN = 'https://www.deqixs.com';

const NOVEL_17K_CATALOG_PATH = /^\/all\/book\/[23]_\d{1,3}_0_0_[013]_[0-5]_1_0_(\d{1,4})\.html$/;
const NOVEL_17K_SEARCH_PATH = /^\/ck\/book\/search$/;
const NOVEL_17K_LIST_PATH = /^\/list\/(\d{1,12})\.html$/;
const NOVEL_17K_CHAPTER_PATH = /^\/chapter\/(\d{1,12})\/(\d{1,12})\.html$/;

export const NOVEL_17K_SEARCH_URL_TEMPLATE = `${NOVEL_17K_SEARCH_ORIGIN}/ck/book/search?keyword={searchTerms}`;

const DEQIXS_CATALOG_PATH = /^\/fenlei\/([1-8])\/(\d{1,4})\.html$/;
const DEQIXS_BOOK_PATH = /^\/([a-z0-9_]{1,24})\/(\d{1,12})\/$/;
const DEQIXS_CHAPTER_PATH = /^\/([a-z0-9_]{1,24})\/(\d{1,12})\/(\d{1,12})\.html$/;

export const MAINLAND_NOVEL_PREVIEW_CHAPTER_LIMIT = 2;
export const MAINLAND_NOVEL_ON_DEMAND_INITIAL_CHAPTERS = 1;
export const MAINLAND_NOVEL_IMPORT_CHAPTER_LIMIT = 24;
const CHAPTER_FETCH_CONCURRENCY = 4;
const MAX_PUBLIC_WEBNOVEL_CHAPTER_PAGES = 16;

export const NOVEL_17K_UNIFIED_CATALOG_URL = `${NOVEL_17K_ORIGIN}/all/book/2_0_0_0_1_0_1_0_1.html`;
export const NOVEL_17K_EXTRA_GENRE_URLS: readonly string[] = [
  `${NOVEL_17K_ORIGIN}/all/book/2_21_0_0_0_2_1_0_1.html`,
  `${NOVEL_17K_ORIGIN}/all/book/2_3_0_0_0_2_1_0_1.html`,
  `${NOVEL_17K_ORIGIN}/all/book/2_24_0_0_0_2_1_0_1.html`,
  `${NOVEL_17K_ORIGIN}/all/book/2_22_0_0_0_2_1_0_1.html`,
  `${NOVEL_17K_ORIGIN}/all/book/2_14_0_0_0_2_1_0_1.html`,
  `${NOVEL_17K_ORIGIN}/all/book/2_29_0_0_0_2_1_0_1.html`,
  `${NOVEL_17K_ORIGIN}/all/book/3_0_0_0_0_2_1_0_1.html`,
  `${NOVEL_17K_ORIGIN}/all/book/2_30_0_0_0_2_1_0_1.html`,
];

export const DEQIXS_UNIFIED_CATALOG_URL = `${DEQIXS_ORIGIN}/fenlei/1/1.html`;
export const DEQIXS_EXTRA_GENRE_URLS: readonly string[] = [
  `${DEQIXS_ORIGIN}/fenlei/2/1.html`,
  `${DEQIXS_ORIGIN}/fenlei/3/1.html`,
  `${DEQIXS_ORIGIN}/fenlei/4/1.html`,
  `${DEQIXS_ORIGIN}/fenlei/6/1.html`,
  `${DEQIXS_ORIGIN}/fenlei/8/1.html`,
];

const NOVEL_17K_CATEGORY_LABELS: Readonly<Record<string, { id: string; label: string }>> = {
  '0': { id: '17k-all', label: '最新连载' },
  '3': { id: '17k-dushi', label: '都市小说' },
  '14': { id: '17k-kehuan', label: '科幻末世' },
  '21': { id: '17k-xuanhuan', label: '玄幻奇幻' },
  '22': { id: '17k-lishi', label: '历史军事' },
  '24': { id: '17k-xianxia', label: '仙侠武侠' },
  '29': { id: '17k-xuanyi', label: '悬疑推理' },
  '30': { id: '17k-lightnovel', label: '轻小说' },
};

const DEQIXS_CATEGORY_LABELS: Readonly<Record<string, { id: string; label: string }>> = {
  '1': { id: 'deqixs-xuanhuan', label: '玄幻奇幻' },
  '2': { id: 'deqixs-chongsheng', label: '重生穿越' },
  '3': { id: 'deqixs-dushi', label: '都市小说' },
  '4': { id: 'deqixs-junshi', label: '历史军事' },
  '5': { id: 'deqixs-wangyou', label: '网游竞技' },
  '6': { id: 'deqixs-kehuan', label: '科幻末世' },
  '7': { id: 'deqixs-lingyi', label: '灵异悬疑' },
  '8': { id: 'deqixs-yanqing', label: '女频言情' },
};

const NOTICE_VOLUME_PATTERN = /(?:作品相关|相关公告|请假|感言|通知|公告|致读者)/;
const NOTICE_CHAPTER_PATTERN = /^(?:写给读者的信|蜜蜂写给读者的信|更新通知|通知|公告|请假条|请假|上架感言|完本感言|作者感言|单章|致读者|说明|重要通知)/;
const NOVEL_17K_BOILERPLATE_PATTERN = /(?:本书首发来自\s*17\s*K|扫码下载|17\s*K\s*客户端|作者有话说|版权所有|侵权必究)/i;
const LEADING_VOLUME_PREFIX_PATTERN =
  /^第[零一二三四五六七八九十百千万0-9]+[卷部篇集](?:\s+[^\s]+){0,3}\s+(?=(?:第[零一二三四五六七八九十百千万0-9]+[章回节话]|楔子|序章|序言|序|引子|引言|尾声|终章|番外|后记))/;
const EXPLICIT_CHAPTER_HEADING_PATTERN =
  /^(?:第[零一二三四五六七八九十百千万0-9]+[章回篇部卷节话]|楔子|序章|序言|序|引子|引言|尾声|终章|番外|后记|Chapter\s+\d+\b)/i;

export interface MainlandNovelChapterRef {
  id: string;
  title: string;
  url: string;
  inlineBody?: string;
}

export type MainlandNovelFetchLike = (
  input: string,
  init?: RequestInit
) => Promise<Response>;

export interface DownloadMainlandNovelTxtParams {
  url: string;
  fetchImpl: MainlandNovelFetchLike;
  signal?: AbortSignal;
  onProgress?: (progress: {
    loadedBytes: number;
    totalBytes: number | null;
    ratio: number | null;
    unit?: 'bytes' | 'chapters';
  }) => void;
}

export interface DownloadMainlandNovelChapterBatchParams extends DownloadMainlandNovelTxtParams {
  startChapterIndex?: number;
  chapterCount?: number;
  /** 若已缓存完整目录，可直接按目标章节 URL 直抓，跳过重复拉取书页与目录分页 */
  knownDirectory?: {
    bookTitle: string;
    bookAuthor: string;
    totalChapters: number;
    chapters: readonly MainlandNovelChapterRef[];
  };
}

export interface MainlandNovelFetchedChapter {
  chapterIndex: number;
  title: string;
  body: string;
}

export interface MainlandNovelChapterBatchResult {
  bookTitle: string;
  bookAuthor: string;
  sourceLabel: string;
  cleanUrl: string;
  startChapterIndex: number;
  fetchedChapterCount: number;
  totalChapters: number;
  hasMoreChapters: boolean;
  chapters: MainlandNovelFetchedChapter[];
}

export interface MainlandNovelContinuationHint {
  sourceUrl: string;
  loadedChapters: number;
  totalChapters?: number;
}

function decodeHtmlText(raw: string): string {
  if (!raw) return '';
  const stripped = raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ');
  return decodeXmlEntities(stripped)
    .replace(/\u00a0/g, ' ')
    .replace(/&#13;/g, ' ')
    .replace(/\r\n?/g, '\n');
}

function cleanInlineText(raw: string): string {
  return decodeHtmlText(raw).replace(/\s+/g, ' ').trim();
}

function parseStrictUrl(rawUrl: string | URL, expectedOrigin: string): URL | null {
  const value = String(rawUrl).trim();
  if (!value || /[\\\r\n\t]|(?:^|\/)(?:\.|%2e){1,2}(?=[/?#]|$)/i.test(value)) {
    return null;
  }
  try {
    const parsed = new URL(value);
    if (parsed.origin !== expectedOrigin || parsed.username || parsed.password || parsed.hash) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function normalizeCoverUrl(rawSrc: string | undefined, origin: string): string | undefined {
  if (!rawSrc) return undefined;
  const trimmed = decodeXmlEntities(rawSrc.trim());
  if (!trimmed || /nocover|noimg|default/i.test(trimmed)) return undefined;
  try {
    const normalized = trimmed.startsWith('//')
      ? `https:${trimmed}`
      : trimmed.startsWith('/')
        ? `${origin}${trimmed}`
        : trimmed.replace(/^http:\/\//i, 'https://');
    const parsed = new URL(normalized);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return undefined;
    return parsed.href;
  } catch {
    return undefined;
  }
}

function normalizeChapterHeading(rawTitle: string, index: number): string {
  const cleaned = cleanInlineText(rawTitle).replace(LEADING_VOLUME_PREFIX_PATTERN, '').trim();
  if (!cleaned) {
    return `第${index + 1}章`;
  }
  if (EXPLICIT_CHAPTER_HEADING_PATTERN.test(cleaned)) {
    return cleaned.slice(0, 100);
  }
  return `第${index + 1}章 ${cleaned}`.slice(0, 100);
}

function mapChineseGenreToDimension(genre: string): BookSourceBookItem['dimension'] {
  if (/言情|女频|现言|古言|总裁|婚恋|甜宠|治愈/.test(genre)) return 'care';
  if (/悬疑|推理|灵异|科幻|末世|历史|军事/.test(genre)) return 'cognition';
  if (/轻小说|二次元|同人|校园|都市|青春/.test(genre)) return 'expression';
  if (/仙侠|武侠|玄幻|奇幻|重生|穿越/.test(genre)) return 'sunshine';
  return 'charm';
}

function parseIsoDateHint(raw: string | undefined): string {
  if (raw) {
    const match = raw.match(/(\d{4}-\d{2}-\d{2})(?:\s+(\d{2}:\d{2}))?/);
    if (match?.[1]) {
      return match[2] ? `${match[1]}T${match[2]}:00+08:00` : `${match[1]}T00:00:00+08:00`;
    }
  }
  return new Date().toISOString();
}

// ---------------------------------------------------------------------------
// 1. 严格 URL 判定
// ---------------------------------------------------------------------------

export function is17kCatalogUrl(rawUrl: string | URL): boolean {
  const url = parseStrictUrl(rawUrl, NOVEL_17K_ORIGIN);
  return Boolean(url && !url.search && NOVEL_17K_CATALOG_PATH.test(url.pathname));
}

export function is17kBookListUrl(rawUrl: string | URL): boolean {
  const url = parseStrictUrl(rawUrl, NOVEL_17K_ORIGIN);
  if (!url || !NOVEL_17K_LIST_PATH.test(url.pathname)) return false;
  if (!url.search) return true;
  const keys = Array.from(url.searchParams.keys());
  return keys.length === 1 && keys[0] === 'lumitalk_preview' && url.searchParams.get('lumitalk_preview') === '1';
}

export function is17kPublicPageUrl(rawUrl: string | URL): boolean {
  const url = parseStrictUrl(rawUrl, NOVEL_17K_ORIGIN);
  if (!url || url.search) return false;
  return (
    NOVEL_17K_CATALOG_PATH.test(url.pathname) ||
    NOVEL_17K_LIST_PATH.test(url.pathname) ||
    NOVEL_17K_CHAPTER_PATH.test(url.pathname)
  );
}

export function isDeqixsCatalogUrl(rawUrl: string | URL): boolean {
  const url = parseStrictUrl(rawUrl, DEQIXS_ORIGIN);
  return Boolean(url && !url.search && DEQIXS_CATALOG_PATH.test(url.pathname));
}

export function isDeqixsBookUrl(rawUrl: string | URL): boolean {
  const url = parseStrictUrl(rawUrl, DEQIXS_ORIGIN);
  if (!url || !DEQIXS_BOOK_PATH.test(url.pathname)) return false;
  if (!url.search) return true;
  const keys = Array.from(url.searchParams.keys());
  return keys.length === 1 && keys[0] === 'lumitalk_preview' && url.searchParams.get('lumitalk_preview') === '1';
}

export function isDeqixsPublicPageUrl(rawUrl: string | URL): boolean {
  const url = parseStrictUrl(rawUrl, DEQIXS_ORIGIN);
  if (!url || url.search) return false;
  return (
    DEQIXS_CATALOG_PATH.test(url.pathname) ||
    DEQIXS_BOOK_PATH.test(url.pathname) ||
    DEQIXS_CHAPTER_PATH.test(url.pathname)
  );
}

export function is17kSearchUrl(rawUrl: string | URL): boolean {
  const url = parseStrictUrl(rawUrl, NOVEL_17K_SEARCH_ORIGIN);
  if (!url || !NOVEL_17K_SEARCH_PATH.test(url.pathname)) return false;
  const keyword = url.searchParams.get('keyword')?.trim() ?? '';
  if (!keyword) return false;
  for (const key of url.searchParams.keys()) {
    if (key !== 'keyword' && key !== 'page') return false;
  }
  const page = url.searchParams.get('page');
  if (page !== null && !/^[1-9]\d{0,3}$/.test(page)) return false;
  return true;
}

export function isMainlandNovelPublicUrl(url: URL): boolean {
  return is17kPublicPageUrl(url) || is17kSearchUrl(url) || isDeqixsPublicPageUrl(url) || isPublicWebnovelPage(url);
}

export function isMainlandNovelBookUrl(rawUrl: string | URL): boolean {
  if (is17kBookListUrl(rawUrl) || isDeqixsBookUrl(rawUrl)) return true;
  try {
    return Boolean(getPublicWebnovelBookSource(new URL(rawUrl)));
  } catch {
    return false;
  }
}

export function isChapterLimitedNovelCatalogUrl(rawUrl: string): boolean {
  if (is17kCatalogUrl(rawUrl) || isDeqixsCatalogUrl(rawUrl)) return true;
  try {
    const source = getPublicWebnovelCatalogSource(new URL(rawUrl));
    return Boolean(source && !source.completeBookInPage && !source.supportsChapterContinuation);
  } catch {
    return false;
  }
}

export function isCompleteInlineNovelBookUrl(rawUrl: string): boolean {
  try {
    return getPublicWebnovelBookSource(new URL(rawUrl))?.completeBookInPage === true;
  } catch {
    return false;
  }
}

export function supportsMainlandNovelContinuation(rawUrl: string): boolean {
  try {
    return getPublicWebnovelBookSource(new URL(rawUrl))?.supportsChapterContinuation === true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// 2. 17K 小说网解析器（目录 / 章节列表 / 正文）
// ---------------------------------------------------------------------------

function resolve17kSourceTitle(catalogUrl: URL): { sourceName: string; categoryId: string; categoryLabel: string } {
  const match = catalogUrl.pathname.match(/^\/all\/book\/([23])_(\d{1,3})_0_0_([013])_([0-5])_1_0_(\d{1,4})\.html$/);
  const channel = match?.[1] ?? '2';
  const genreCode = match?.[2] ?? '0';
  const status = match?.[3] ?? '0';
  if (channel === '3') {
    return { sourceName: '17K · 女频言情', categoryId: '17k-yanqing', categoryLabel: '女频言情' };
  }
  if (status === '3') {
    return { sourceName: '17K · 完本免费榜', categoryId: '17k-finished', categoryLabel: '完本小说' };
  }
  const genre = NOVEL_17K_CATEGORY_LABELS[genreCode] ?? { id: '17k-all', label: '热门连载' };
  return { sourceName: `17K · ${genre.label}`, categoryId: genre.id, categoryLabel: genre.label };
}

export function parse17kCatalog(html: string, catalogUrl: string | URL): BookSourceCatalog {
  const parsedUrl = parseStrictUrl(catalogUrl, NOVEL_17K_ORIGIN);
  if (!parsedUrl || !NOVEL_17K_CATALOG_PATH.test(parsedUrl.pathname)) {
    throw new Error('17K 书源目录地址格式不正确。');
  }
  const pageMatch = parsedUrl.pathname.match(NOVEL_17K_CATALOG_PATH);
  const currentPage = Number(pageMatch?.[1] ?? '1');
  const { sourceName, categoryId, categoryLabel } = resolve17kSourceTitle(parsedUrl);

  const books: BookSourceBookItem[] = [];
  const seenIds = new Set<string>();
  const rowRegex = /<tr\s+class="bg[01]"[\s\S]*?<\/tr>/gi;
  let latestUpdatedAt = '';

  for (const rowMatch of html.matchAll(rowRegex)) {
    const row = rowMatch[0];
    const titleAnchor = row.match(/<a[^>]*class="jt"[^>]*href="(?:https?:)?\/\/www\.17k\.com\/book\/(\d{1,12})\.html"[^>]*>([\s\S]*?)<\/a>/i);
    if (!titleAnchor?.[1] || !titleAnchor[2]) continue;
    const bookId = titleAnchor[1];
    if (seenIds.has(bookId)) continue;
    seenIds.add(bookId);

    const title = cleanInlineText(titleAnchor[2]);
    if (!title) continue;

    const genre = cleanInlineText(row.match(/<td\s+class="td2"[^>]*>([\s\S]*?)<\/td>/i)?.[1] ?? '').replace(/^\[|\]$/g, '') || categoryLabel;
    const author = cleanInlineText(row.match(/<td\s+class="td6"[^>]*>([\s\S]*?)<\/td>/i)?.[1] ?? '') || '未知作者';
    const latestChapter = cleanInlineText(row.match(/<td\s+class="td4"[^>]*>([\s\S]*?)<\/td>/i)?.[1] ?? '');
    const updatedRaw = cleanInlineText(row.match(/<td\s+class="td7"[^>]*>([\s\S]*?)<\/td>/i)?.[1] ?? '');
    const statusRaw = cleanInlineText(row.match(/<td\s+class="td8"[^>]*>([\s\S]*?)<\/td>/i)?.[1] ?? '');
    const coverUrl = normalizeCoverUrl(row.match(/<img[^>]*src="([^"]*cdn\.static\.17k\.com\/[^"]+)"/i)?.[1], NOVEL_17K_ORIGIN);
    const summaryRaw = row.match(/简介：<a[^>]*>([\s\S]*?)<\/a>/i)?.[1] ?? '';
    const summaryClean = cleanInlineText(summaryRaw);

    const metaBits = [statusRaw, genre, latestChapter ? `最新：${latestChapter}` : '', updatedRaw ? `更新：${updatedRaw}` : ''].filter(Boolean);
    const description = [metaBits.join(' · '), summaryClean].filter(Boolean).join('\n').slice(0, 480) || `${title} - ${author}`;
    const listUrl = `${NOVEL_17K_ORIGIN}/list/${bookId}.html`;
    const previewUrl = `${listUrl}?lumitalk_preview=1`;

    if (updatedRaw && (!latestUpdatedAt || updatedRaw > latestUpdatedAt)) {
      latestUpdatedAt = updatedRaw;
    }

    books.push({
      id: `17k-${bookId}`,
      code: `17k-${bookId}`,
      title: title.slice(0, 120),
      author: author.slice(0, 80),
      categoryId,
      dimension: mapChineseGenreToDimension(genre),
      description,
      format: 'txt',
      path: `17k/${bookId}.txt`,
      sizeBytes: 0,
      downloadUrl: listUrl,
      ...(coverUrl ? { coverUrl } : {}),
      preview: {
        format: 'txt',
        url: previewUrl,
        sizeBytes: 0,
      },
    });
  }

  if (books.length === 0) {
    throw new Error('17K 小说网目录暂未解析出书籍，请稍后重试。');
  }

  const totalPages = Number(html.match(/共\s*(\d{1,5})\s*页/)?.[1] ?? '0');
  const nextPageUrl =
    totalPages > currentPage
      ? `${NOVEL_17K_ORIGIN}${parsedUrl.pathname.replace(/_\d+\.html$/, `_${currentPage + 1}.html`)}`
      : undefined;

  return {
    schemaVersion: 1,
    protocol: 'novel_17k_html',
    sourceName,
    updatedAt: parseIsoDateHint(latestUpdatedAt),
    basePath: `${NOVEL_17K_ORIGIN}/`,
    categories: [{ id: categoryId, label: categoryLabel, dimension: mapChineseGenreToDimension(categoryLabel) }],
    books,
    ...(nextPageUrl ? { nextPageUrl } : {}),
    ...(totalPages > 0 ? { totalResults: totalPages * 30 } : {}),
    searchUrlTemplate: NOVEL_17K_SEARCH_URL_TEMPLATE,
  };
}

interface Raw17kSearchItem {
  id?: number | string;
  bookName?: string;
  authorPenName?: string;
  coverImg?: string;
  introduction?: string;
  lastUpdateChapterName?: string;
  wordCount?: number;
  chapterCount?: number;
  updateDate?: number;
  bookChannel?: { name?: string };
  bookCategory?: { name?: string };
  bookStatus?: { name?: string };
}

export function parse17kSearchJson(jsonText: string, searchUrl: string | URL): BookSourceCatalog {
  const parsedUrl = parseStrictUrl(searchUrl, NOVEL_17K_SEARCH_ORIGIN);
  if (!parsedUrl || !is17kSearchUrl(parsedUrl)) {
    throw new Error('17K 搜索地址格式不正确。');
  }
  const keyword = parsedUrl.searchParams.get('keyword')?.trim() ?? '';
  let payload: unknown;
  try {
    payload = JSON.parse(jsonText);
  } catch {
    throw new Error('17K 搜索接口返回了无效的 JSON 数据。');
  }
  const record = (typeof payload === 'object' && payload !== null ? payload : {}) as {
    status?: { code?: number; msg?: string };
    data?: {
      othersData?: { curPage?: number; totalPage?: number; totalNum?: number; hasMore?: number };
      lists?: Raw17kSearchItem[];
    };
  };
  if (record.status?.code !== 0) {
    throw new Error(record.status?.msg ? `17K 搜索失败：${record.status.msg}` : '17K 搜索接口暂时不可用。');
  }

  const lists = Array.isArray(record.data?.lists) ? record.data.lists : [];
  const books: BookSourceBookItem[] = [];
  const seenIds = new Set<string>();
  let latestUpdatedAt = '';

  for (const item of lists) {
    const rawId = item?.id !== undefined ? String(item.id).trim() : '';
    const title = cleanInlineText(item?.bookName ?? '');
    if (!/^\d{1,12}$/.test(rawId) || !title || seenIds.has(rawId)) continue;
    seenIds.add(rawId);

    const author = cleanInlineText(item?.authorPenName ?? '') || '未知作者';
    const genre = cleanInlineText(item?.bookCategory?.name || item?.bookChannel?.name || '网文') || '网文';
    const statusRaw = cleanInlineText(item?.bookStatus?.name ?? '');
    const latestCh = cleanInlineText(item?.lastUpdateChapterName ?? '');
    const summaryClean = cleanInlineText(item?.introduction ?? '');
    const wordHint =
      typeof item?.wordCount === 'number' && Number.isFinite(item.wordCount) && item.wordCount > 0
        ? item.wordCount >= 10_000
          ? `${(item.wordCount / 10_000).toFixed(1)} 万字`
          : `${item.wordCount} 字`
        : '';
    const coverUrl = normalizeCoverUrl(item?.coverImg, NOVEL_17K_ORIGIN);
    const updatedIso =
      typeof item?.updateDate === 'number' && Number.isFinite(item.updateDate) && item.updateDate > 0
        ? new Date(item.updateDate).toISOString()
        : '';
    if (updatedIso && (!latestUpdatedAt || updatedIso > latestUpdatedAt)) {
      latestUpdatedAt = updatedIso;
    }

    const metaBits = [
      statusRaw,
      genre,
      wordHint,
      latestCh ? `最新：${latestCh}` : '',
    ].filter(Boolean);
    const description = [metaBits.join(' · '), summaryClean].filter(Boolean).join('\n').slice(0, 480) || `${title} - ${author}`;
    const listUrl = `${NOVEL_17K_ORIGIN}/list/${rawId}.html`;

    books.push({
      id: `17k-${rawId}`,
      code: `17k-${rawId}`,
      title: title.slice(0, 120),
      author: author.slice(0, 80),
      categoryId: '17k-search',
      dimension: mapChineseGenreToDimension(genre),
      description,
      format: 'txt',
      path: `17k/${rawId}.txt`,
      sizeBytes: 0,
      downloadUrl: listUrl,
      ...(coverUrl ? { coverUrl } : {}),
      preview: {
        format: 'txt',
        url: `${listUrl}?lumitalk_preview=1`,
        sizeBytes: 0,
      },
    });
  }

  const others = record.data?.othersData;
  const curPage = typeof others?.curPage === 'number' && others.curPage >= 1 ? others.curPage : 1;
  const totalPage = typeof others?.totalPage === 'number' && others.totalPage >= 1 ? others.totalPage : curPage;
  const totalNum = typeof others?.totalNum === 'number' && others.totalNum >= 0 ? others.totalNum : undefined;
  const nextPageUrl =
    others?.hasMore === 1 && curPage < totalPage
      ? `${NOVEL_17K_SEARCH_ORIGIN}/ck/book/search?keyword=${encodeURIComponent(keyword)}&page=${curPage + 1}`
      : undefined;

  return {
    schemaVersion: 1,
    protocol: 'novel_17k_html',
    sourceName: `17K 小说网 · 搜索「${keyword}」`,
    updatedAt: latestUpdatedAt || new Date().toISOString(),
    basePath: `${NOVEL_17K_ORIGIN}/`,
    categories: [{ id: '17k-search', label: '全站搜索', dimension: 'cognition' }],
    books,
    ...(nextPageUrl ? { nextPageUrl } : {}),
    ...(totalNum !== undefined ? { totalResults: totalNum } : {}),
    searchUrlTemplate: NOVEL_17K_SEARCH_URL_TEMPLATE,
  };
}

export function parse17kChapterList(
  html: string,
  bookId: string
): { title: string; author: string; chapters: MainlandNovelChapterRef[] } {
  const title =
    cleanInlineText(html.match(/<h1[^>]*class="Title"[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? '') ||
    cleanInlineText(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? '') ||
    `17K小说 ${bookId}`;
  const author =
    cleanInlineText(html.match(/作者[：:]\s*<a[^>]*>([\s\S]*?)<\/a>/i)?.[1] ?? '') ||
    '未知作者';

  const volumeBlocks = Array.from(html.matchAll(/<dl\s+class="Volume"[\s\S]*?<\/dl>/gi)).map((m) => m[0]);
  const blocksToScan = volumeBlocks.length > 0 ? volumeBlocks : [html];

  const collected: MainlandNovelChapterRef[] = [];
  const fallbackNotices: MainlandNovelChapterRef[] = [];
  const seen = new Set<string>();
  const escapedId = bookId.replace(/\D/g, '');
  const anchorRegex = new RegExp(
    `<a([^>]*href="(?:https?:)?(?:\\/\\/www\\.17k\\.com)?\\/chapter\\/${escapedId}\\/(\\d{1,12})\\.html"[^>]*)>([\\s\\S]*?)<\\/a>`,
    'gi'
  );

  for (const block of blocksToScan) {
    const volTitle = cleanInlineText(block.match(/<span\s+class="tit"[^>]*>([\s\S]*?)<\/span>/i)?.[1] ?? '');
    const isNoticeVolume = volumeBlocks.length > 1 && NOTICE_VOLUME_PATTERN.test(volTitle);

    for (const match of block.matchAll(anchorRegex)) {
      const attrs = match[1] ?? '';
      const chId = match[2];
      const inner = match[3] ?? '';
      if (!chId || seen.has(chId)) continue;
      if (/\bvip\b/i.test(attrs) || /class="[^"]*\bvip\b[^"]*"/i.test(inner)) continue;

      seen.add(chId);
      const rawTitle = cleanInlineText(inner);
      if (!rawTitle) continue;
      const ref: MainlandNovelChapterRef = {
        id: chId,
        title: rawTitle,
        url: `${NOVEL_17K_ORIGIN}/chapter/${escapedId}/${chId}.html`,
      };
      if (isNoticeVolume || NOTICE_CHAPTER_PATTERN.test(rawTitle)) {
        fallbackNotices.push(ref);
      } else {
        collected.push(ref);
      }
    }
  }

  return {
    title,
    author,
    chapters: collected.length > 0 ? collected : fallbackNotices,
  };
}

export function parse17kChapterBody(html: string): string {
  const containerMatch = html.match(/<div\s+class="p"[^>]*>([\s\S]*?)<\/div>/i);
  const scope = containerMatch?.[1] ?? '';
  if (!scope) return '';

  const paragraphs: string[] = [];
  for (const match of scope.matchAll(/<p(\b[^>]*)>([\s\S]*?)<\/p>/gi)) {
    const attrs = match[1] ?? '';
    if (/\bcopy\b/i.test(attrs)) continue;
    const text = decodeHtmlText(match[2] ?? '').replace(/[ \t]+/g, ' ').trim();
    if (!text) continue;
    if (NOVEL_17K_BOILERPLATE_PATTERN.test(text)) continue;
    paragraphs.push(text);
  }
  return paragraphs.join('\n\n').trim();
}

// ---------------------------------------------------------------------------
// 3. 得奇小说网解析器（目录 / 章节列表 / 正文）
// ---------------------------------------------------------------------------

export function parseDeqixsCatalog(html: string, catalogUrl: string | URL): BookSourceCatalog {
  const parsedUrl = parseStrictUrl(catalogUrl, DEQIXS_ORIGIN);
  const match = parsedUrl?.pathname.match(DEQIXS_CATALOG_PATH);
  if (!parsedUrl || !match?.[1] || !match[2]) {
    throw new Error('得奇小说网目录地址格式不正确。');
  }
  const catCode = match[1];
  const currentPage = Number(match[2]);
  const meta = DEQIXS_CATEGORY_LABELS[catCode] ?? { id: `deqixs-${catCode}`, label: '热门小说' };

  const books: BookSourceBookItem[] = [];
  const seenKeys = new Set<string>();

  // 精选推荐卡片（含封面与简介）
  const itemRegex = /<div\s+class="item"[\s\S]*?<\/dl>/gi;
  for (const itemMatch of html.matchAll(itemRegex)) {
    const block = itemMatch[0];
    const hrefMatch = block.match(/href="(\/([a-z0-9_]{1,24})\/(\d{1,12})\/)"/i);
    if (!hrefMatch?.[1] || !hrefMatch[2] || !hrefMatch[3]) continue;
    const key = `${hrefMatch[2]}/${hrefMatch[3]}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);

    const author = cleanInlineText(block.match(/<dt>[\s\S]*?<span>([\s\S]*?)<\/span>/i)?.[1] ?? '') || '未知作者';
    const title = cleanInlineText(block.match(/<dt>[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/i)?.[1] ?? '');
    if (!title) continue;
    const coverUrl = normalizeCoverUrl(block.match(/<img[^>]*src="([^"]+)"/i)?.[1], DEQIXS_ORIGIN);
    const summary = cleanInlineText(block.match(/<dd[^>]*>([\s\S]*?)<\/dd>/i)?.[1] ?? '');
    const bookUrl = `${DEQIXS_ORIGIN}${hrefMatch[1]}`;

    books.push({
      id: `deqixs-${hrefMatch[2]}-${hrefMatch[3]}`,
      code: `dq-${hrefMatch[3]}`,
      title: title.slice(0, 120),
      author: author.slice(0, 80),
      categoryId: meta.id,
      dimension: mapChineseGenreToDimension(meta.label),
      description: summary ? summary.slice(0, 480) : `${meta.label} · ${author}`,
      format: 'txt',
      path: `deqixs/${hrefMatch[2]}-${hrefMatch[3]}.txt`,
      sizeBytes: 0,
      downloadUrl: bookUrl,
      ...(coverUrl ? { coverUrl } : {}),
      preview: {
        format: 'txt',
        url: `${bookUrl}?lumitalk_preview=1`,
        sizeBytes: 0,
      },
    });
  }

  // 最近更新列表行
  const rowRegex = /<li>\s*<span\s+class="s1"[^>]*>([\s\S]*?)<\/span>\s*<span\s+class="s2"[^>]*>[\s\S]*?<a[^>]*href="(\/([a-z0-9_]{1,24})\/(\d{1,12})\/)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?<\/span>([\s\S]*?)<\/li>/gi;
  for (const rowMatch of html.matchAll(rowRegex)) {
    const genre = cleanInlineText(rowMatch[1] ?? '').replace(/^\[|\]$/g, '') || meta.label;
    const relPath = rowMatch[2];
    const dir = rowMatch[3];
    const bookId = rowMatch[4];
    const title = cleanInlineText(rowMatch[5] ?? '');
    const rest = rowMatch[6] ?? '';
    if (!relPath || !dir || !bookId || !title) continue;
    const key = `${dir}/${bookId}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);

    const author = cleanInlineText(rest.match(/<span\s+class="s5"[^>]*>([\s\S]*?)<\/span>/i)?.[1] ?? '') || '未知作者';
    const latestCh = cleanInlineText(rest.match(/<span\s+class="s3"[^>]*>([\s\S]*?)<\/span>/i)?.[1] ?? '');
    const bookUrl = `${DEQIXS_ORIGIN}${relPath}`;
    const coverUrl = normalizeCoverUrl(`/img/${bookId}.jpg`, DEQIXS_ORIGIN);

    books.push({
      id: `deqixs-${dir}-${bookId}`,
      code: `dq-${bookId}`,
      title: title.slice(0, 120),
      author: author.slice(0, 80),
      categoryId: meta.id,
      dimension: mapChineseGenreToDimension(genre),
      description: [genre, latestCh ? `最新：${latestCh}` : '', '得奇小说网持续更新'].filter(Boolean).join(' · '),
      format: 'txt',
      path: `deqixs/${dir}-${bookId}.txt`,
      sizeBytes: 0,
      downloadUrl: bookUrl,
      ...(coverUrl ? { coverUrl } : {}),
      preview: {
        format: 'txt',
        url: `${bookUrl}?lumitalk_preview=1`,
        sizeBytes: 0,
      },
    });
  }

  if (books.length === 0) {
    throw new Error('得奇小说网目录暂未解析出书籍，请稍后重试。');
  }

  const nextPath = `/fenlei/${catCode}/${currentPage + 1}.html`;
  const hasNext = html.includes(nextPath);

  return {
    schemaVersion: 1,
    protocol: 'deqixs_html',
    sourceName: `得奇 · ${meta.label}`,
    updatedAt: new Date().toISOString(),
    basePath: `${DEQIXS_ORIGIN}/`,
    categories: [{ id: meta.id, label: meta.label, dimension: mapChineseGenreToDimension(meta.label) }],
    books,
    ...(hasNext ? { nextPageUrl: `${DEQIXS_ORIGIN}${nextPath}` } : {}),
  };
}

export function parseDeqixsChapterList(
  html: string,
  dir: string,
  bookId: string
): { title: string; author: string; chapters: MainlandNovelChapterRef[] } {
  const title =
    cleanInlineText(html.match(/<meta\s+property="og:title"\s+content="([^"]+)"/i)?.[1] ?? '') ||
    cleanInlineText(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? '') ||
    `得奇小说 ${bookId}`;
  const author =
    cleanInlineText(html.match(/<meta\s+property="og:novel:author"\s+content="([^"]+)"/i)?.[1] ?? '') ||
    '未知作者';

  const escapedDir = dir.replace(/[^a-z0-9_]/gi, '');
  const escapedId = bookId.replace(/\D/g, '');
  const chapterLinkRegex = new RegExp(
    `<a[^>]*href="(\\/${escapedDir}\\/${escapedId}\\/(\\d{1,12})\\.html)"[^>]*>([\\s\\S]*?)<\\/a>`,
    'gi'
  );

  // 页面含「最新章节」（倒序 4 条）与「完整目录」（正序），选取匹配章数最多的 <ul>
  let bestChapters: MainlandNovelChapterRef[] = [];
  for (const ulMatch of html.matchAll(/<ul[^>]*>([\s\S]*?)<\/ul>/gi)) {
    const ulBody = ulMatch[1] ?? '';
    const seen = new Set<string>();
    const list: MainlandNovelChapterRef[] = [];
    for (const chMatch of ulBody.matchAll(chapterLinkRegex)) {
      const href = chMatch[1];
      const chId = chMatch[2];
      const rawTitle = cleanInlineText(chMatch[3] ?? '');
      if (!href || !chId || !rawTitle || seen.has(chId)) continue;
      seen.add(chId);
      list.push({
        id: chId,
        title: rawTitle,
        url: `${DEQIXS_ORIGIN}${href}`,
      });
    }
    if (list.length > bestChapters.length) {
      bestChapters = list;
    }
  }

  return { title, author, chapters: bestChapters };
}

export function parseDeqixsChapterBody(html: string): string {
  // 真实页面正文严格夹在首尾两个 <div class="read_btn">...</div> 之间，尾部带推荐链接与快捷键 script
  let bodySlice = '';
  const contentMarker = html.match(/id="content"[^>]*>/i);
  if (contentMarker?.index !== undefined) {
    const afterStart = html.slice(contentMarker.index + contentMarker[0].length);
    const endIdx = afterStart.search(/<(?:div|footer)[^>]*(?:class="read_btn"|class="row\s+row-section"|(?:class|id)="footer")/i);
    bodySlice = endIdx >= 0 ? afterStart.slice(0, endIdx) : afterStart;
  } else {
    const firstBtn = html.match(/<div\s+class="read_btn"[^>]*>[\s\S]*?<\/div>/i);
    if (firstBtn?.index !== undefined) {
      const afterFirstBtn = html.slice(firstBtn.index + firstBtn[0].length);
      const endIdx = afterFirstBtn.search(/<div\s+class="read_btn"|<div\s+class="row\s+row-section"|<(?:div|footer)[^>]*(?:class|id)="footer"/i);
      bodySlice = endIdx >= 0 ? afterFirstBtn.slice(0, endIdx) : afterFirstBtn;
    } else {
      const footerIdx = html.search(/<(?:div|footer)[^>]*(?:class|id)="footer"/i);
      bodySlice = footerIdx >= 0 ? html.slice(0, footerIdx) : html;
    }
  }

  const paragraphs: string[] = [];
  for (const match of bodySlice.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)) {
    const innerHtml = match[1] ?? '';
    // 跳过文末「相关推荐」纯链接段落
    if ((innerHtml.match(/<a\b/gi)?.length ?? 0) >= 2) continue;
    const text = decodeHtmlText(innerHtml).replace(/[ \t]+/g, ' ').trim();
    if (!text) continue;
    if (/本章未完|点击下一页|请记住本书首发域名|手机版阅读网址|最新网址|已完结热门小说推荐|请勿开启浏览器阅读模式/.test(text)) continue;
    paragraphs.push(text);
  }
  return paragraphs.join('\n\n').trim();
}

// ---------------------------------------------------------------------------
// 4. 在线 TXT 下载与章节拼接（试读 2 章 / 入库 24 章）
// ---------------------------------------------------------------------------

const TRANSIENT_HTTP_STATUSES = new Set([429, 500, 502, 503, 504, 520, 521, 522, 523, 524]);
// 公开小说站（尤其妙书阁、落吧）偶发 TLS 断开、502/503 与限流；按 300ms / 800ms / 1500ms 退避重试。
const HTML_FETCH_RETRY_DELAYS_MS = [300, 800, 1500];
const FAILED_CHAPTER_RETRY_DELAY_MS = 600;

function waitRetryDelay(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'));
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function decodeNovelHtmlBytes(bytes: Uint8Array, contentType?: string | null): string {
  const utf8 = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  const metaSample = utf8.slice(0, 1200);
  const declaresGb =
    /charset\s*=\s*["']?(?:gbk|gb2312|gb18030)/i.test(contentType ?? '') ||
    /<meta\b[^>]*\bcharset\s*=\s*["']?(?:gbk|gb2312|gb18030)/i.test(metaSample) ||
    /<meta\b[^>]*content=["'][^"']*charset\s*=\s*(?:gbk|gb2312|gb18030)/i.test(metaSample);
  if (declaresGb) {
    try {
      return new TextDecoder('gb18030', { fatal: false }).decode(bytes);
    } catch {
      // 运行环境不支持 gb18030 时保留 UTF-8 解码结果
    }
  }
  return utf8;
}

class FetchHtmlError extends Error {
  readonly status: number;
  readonly transient: boolean;
  constructor(message: string, status: number, transient: boolean) {
    super(message);
    this.name = 'FetchHtmlError';
    this.status = status;
    this.transient = transient;
  }
}

function isTransientFetchError(err: unknown): boolean {
  if (err instanceof FetchHtmlError) return err.transient;
  return err instanceof Error && err.name !== 'AbortError';
}

async function fetchHtmlPage(
  url: string,
  fetchImpl: MainlandNovelFetchLike,
  signal?: AbortSignal,
  rejectRedirects = false,
  retryDelaysMs: readonly number[] = HTML_FETCH_RETRY_DELAYS_MS
): Promise<string> {
  let lastStatus = 0;
  for (let attempt = 0; attempt <= retryDelaysMs.length; attempt += 1) {
    let response: Response;
    try {
      response = await fetchImpl(url, {
        method: 'GET',
        headers: { Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5' },
        credentials: 'omit',
        ...(rejectRedirects ? { redirect: 'error' } : {}),
        signal,
      });
    } catch (error) {
      // 连接被重置 / TLS 握手中断等网络异常同样属于瞬时故障，未被外部取消时退避重试。
      if (signal?.aborted) throw error;
      if (attempt < retryDelaysMs.length) {
        await waitRetryDelay(retryDelaysMs[attempt]!, signal);
        continue;
      }
      throw error;
    }
    if (response.ok) {
      if (typeof response.arrayBuffer === 'function') {
        const buf = await response.arrayBuffer();
        const ct = typeof response.headers?.get === 'function' ? response.headers.get('content-type') : null;
        return decodeNovelHtmlBytes(new Uint8Array(buf), ct);
      }
      return await response.text();
    }
    lastStatus = response.status;
    if (attempt < retryDelaysMs.length && TRANSIENT_HTTP_STATUSES.has(response.status) && !signal?.aborted) {
      await waitRetryDelay(retryDelaysMs[attempt]!, signal);
      continue;
    }
    break;
  }
  const transient = TRANSIENT_HTTP_STATUSES.has(lastStatus);
  throw new FetchHtmlError(
    transient
      ? `原站暂时不稳定（HTTP ${lastStatus}），请稍后重试或切换其他书源。`
      : `拉取小说页面失败（HTTP ${lastStatus}）。`,
    lastStatus,
    transient
  );
}

async function runPool<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const runners = Array.from(
    { length: Math.min(Math.max(1, concurrency), items.length) },
    async () => {
      while (true) {
        const idx = cursor;
        cursor += 1;
        if (idx >= items.length) break;
        results[idx] = await worker(items[idx]!, idx);
      }
    }
  );
  await Promise.all(runners);
  return results;
}

// ---------------------------------------------------------------------------
// 3.5 完整章节目录预取（只抓目录页，不抓正文）
// ---------------------------------------------------------------------------

export interface MainlandNovelFullDirectoryChapter {
  /** 1-based 全书章节序号 */
  index: number;
  id: string;
  title: string;
  url: string;
}

export interface MainlandNovelFullDirectory {
  sourceUrl: string;
  sourceLabel: string;
  bookTitle: string;
  bookAuthor: string;
  totalChapters: number;
  chapters: MainlandNovelFullDirectoryChapter[];
}

export interface FetchMainlandNovelFullDirectoryParams {
  url: string;
  fetchImpl: MainlandNovelFetchLike;
  signal?: AbortSignal;
  onProgress?: (progress: { loadedChapters: number; totalChapters: number | null }) => void;
}

export const MAINLAND_NOVEL_DIRECTORY_MAX_CHAPTERS = 20_000;
export const MAINLAND_NOVEL_DIRECTORY_MAX_PAGES = 120;
const DIRECTORY_PAGE_CONCURRENCY = 3;

/**
 * 只翻目录页预取整本书的章节标题与链接，不请求任何正文页。
 * 支持书海阁 / 落吧 / 妙书阁 / 缘起 / 找书 / 星槎客等具备目录分页能力的公开网文源；
 * 返回的 chapters 序号严格连续（1..totalChapters），供目录展示与按需懒加载定位。
 */
export async function fetchMainlandNovelFullDirectory(
  params: FetchMainlandNovelFullDirectoryParams
): Promise<MainlandNovelFullDirectory> {
  const parsed = new URL(params.url);
  parsed.searchParams.delete('lumitalk_preview');
  const publicSource = getPublicWebnovelBookSource(parsed);
  if (!publicSource) throw new Error('该来源暂不支持预取完整目录。');
  if (parsed.search && !publicSource.preservesBookQuery) throw new Error('小说作品地址包含多余的查询参数。');
  const bookUrl = publicSource.preservesBookQuery ? new URL(parsed.href) : new URL(`${parsed.origin}${parsed.pathname}`);
  const cleanUrl = bookUrl.href;

  const retryDelaysMs = publicSource.htmlFetchRetryDelaysMs ?? HTML_FETCH_RETRY_DELAYS_MS;
  const bookHtml = await fetchHtmlPage(cleanUrl, params.fetchImpl, params.signal, true, retryDelaysMs);
  const first = publicSource.fetchBookDirectory
    ? await publicSource.fetchBookDirectory(bookUrl, bookHtml, params.fetchImpl, params.signal)
    : publicSource.parseBook(bookHtml, bookUrl);
  let totalChapters = first.totalChapters;
  let firstChapters: MainlandNovelChapterRef[] = [...first.chapters];
  const firstOffset = first.chapterOffset ?? 0;

  let directoryState = first;
  // 目录在独立「卷目录」地址里的来源（如 LitMemo / 九霄 / 海棠文学）：先取一次该目录页。
  if (first.chapterCatalogUrl && firstChapters.length === 0) {
    const chapterCatalog = new URL(first.chapterCatalogUrl);
    if (chapterCatalog.origin !== parsed.origin || chapterCatalog.search ||
      chapterCatalog.href === cleanUrl ||
      !(publicSource.matchesBookUrl(chapterCatalog) || publicSource.matchesChapterCatalogPageUrl?.(chapterCatalog, bookUrl))) {
      throw new Error('小说来源返回了无效的章节目录地址。');
    }
    const chapterListHtml = await fetchHtmlPage(chapterCatalog.href, params.fetchImpl, params.signal, true, retryDelaysMs);
    const directory = publicSource.parseBook(chapterListHtml, chapterCatalog);
    firstChapters = [...directory.chapters];
    totalChapters = directory.totalChapters ?? totalChapters;
    directoryState = {
      ...first,
      ...directory,
      title: first.title || directory.title,
      author: first.author || directory.author,
    };
  }

  let chapters: MainlandNovelChapterRef[] = firstChapters;
  let lastPage: ReturnType<typeof publicSource.parseBook> | undefined;

  if (publicSource.resolveChapterCatalogPageUrl) {
    const fetchCatalogPage = async (pageUrl: URL) => {
      if (pageUrl.origin !== bookUrl.origin || !publicSource.matchesChapterCatalogPageUrl?.(pageUrl, bookUrl)) {
        throw new Error('小说来源返回了无效的章节目录分页。');
      }
      const pageHtml = await fetchHtmlPage(pageUrl.href, params.fetchImpl, params.signal, true, retryDelaysMs);
      return publicSource.parseBook(pageHtml, pageUrl);
    };

    if (totalChapters === undefined && directoryState.lastChapterCatalogUrl) {
      lastPage = await fetchCatalogPage(new URL(directoryState.lastChapterCatalogUrl));
      if (lastPage.totalChapters === undefined || !lastPage.chapters.length) {
        throw new Error('小说来源未返回完整的末页章节目录。');
      }
      totalChapters = lastPage.totalChapters;
    }
    if (totalChapters === undefined) throw new Error('小说来源未返回可识别的章节总数。');
    const declaredTotalChapters = totalChapters;
    if (declaredTotalChapters > MAINLAND_NOVEL_DIRECTORY_MAX_CHAPTERS) {
      throw new Error(`目录超过 ${MAINLAND_NOVEL_DIRECTORY_MAX_CHAPTERS} 章，暂不支持预取完整目录。`);
    }

    const pageSize = firstChapters.length;
    const pageStarts: number[] = [];
    if (pageSize > 0) {
      for (let start = firstOffset + pageSize; start < declaredTotalChapters; start += pageSize) {
        pageStarts.push(start);
      }
    }
    if (pageStarts.length > MAINLAND_NOVEL_DIRECTORY_MAX_PAGES) {
      throw new Error('目录页数过多，暂不支持预取完整目录。');
    }
    params.onProgress?.({
      loadedChapters: Math.min(declaredTotalChapters, firstOffset + firstChapters.length),
      totalChapters: declaredTotalChapters,
    });

    const pageResults = await runPool(pageStarts, DIRECTORY_PAGE_CONCURRENCY, async (start) => {
      const pageUrl = publicSource.resolveChapterCatalogPageUrl?.(bookUrl, start, directoryState);
      if (!pageUrl) throw new Error('小说来源返回了无效的章节目录分页。');
      const page = lastPage && pageUrl.href === directoryState.lastChapterCatalogUrl
        ? lastPage
        : await fetchCatalogPage(pageUrl);
      if (page.totalChapters !== undefined && page.totalChapters !== declaredTotalChapters) {
        throw new Error('小说目录页的章节总数不一致，请稍后重试。');
      }
      params.onProgress?.({
        loadedChapters: Math.min(declaredTotalChapters, start + page.chapters.length),
        totalChapters: declaredTotalChapters,
      });
      return { start, page };
    });

    const orderedPages = [
      { offset: firstOffset, chapters: firstChapters },
      ...pageResults.map(({ start, page }) => ({ offset: page.chapterOffset ?? start, chapters: page.chapters })),
    ].sort((a, b) => a.offset - b.offset);

    const assembled: MainlandNovelChapterRef[] = [];
    let expectedOffset = firstOffset;
    for (const page of orderedPages) {
      if (page.offset !== expectedOffset) throw new Error('小说目录分页存在缺失或重叠。');
      assembled.push(...page.chapters);
      expectedOffset += page.chapters.length;
    }
    if (assembled.length !== declaredTotalChapters - firstOffset) {
      throw new Error('小说目录未能完整返回全部章节。');
    }
    chapters = assembled;
  } else if (totalChapters !== undefined && firstOffset + chapters.length < totalChapters) {
    throw new Error('该来源暂不支持逐页预取完整目录。');
  }

  const resolvedTotal = totalChapters ?? firstOffset + chapters.length;
  if (chapters.length !== resolvedTotal - firstOffset) {
    throw new Error('小说目录未能完整返回全部章节。');
  }
  const directoryChapters: MainlandNovelFullDirectoryChapter[] = chapters.map((chapter, position) => ({
    index: firstOffset + position + 1,
    id: chapter.id,
    title: chapter.title,
    url: chapter.url,
  }));
  params.onProgress?.({ loadedChapters: resolvedTotal, totalChapters: resolvedTotal });
  return {
    sourceUrl: cleanUrl,
    sourceLabel: publicSource.label,
    bookTitle: first.title,
    bookAuthor: first.author,
    totalChapters: resolvedTotal,
    chapters: directoryChapters,
  };
}

const MAINLAND_NOVEL_TRAILER_BLOCK_RE =
  /\n*---\s*\n本次已抓取前\s*(\d+)\s*章(?:（全书共\s*(\d+)\s*章）)?，[^\n]*?(https:\/\/[^\s]+)\s*$/;

export function parseMainlandNovelContinuationHint(
  text: string
): MainlandNovelContinuationHint | null {
  if (!text) return null;
  const match = text.match(MAINLAND_NOVEL_TRAILER_BLOCK_RE);
  if (!match?.[1] || !match[3]) return null;
  const loadedChapters = Number.parseInt(match[1], 10);
  const totalChapters = match[2] ? Number.parseInt(match[2], 10) : undefined;
  const sourceUrl = match[3].trim();
  if (!Number.isFinite(loadedChapters) || loadedChapters <= 0) return null;
  if (!isMainlandNovelBookUrl(sourceUrl)) return null;
  return {
    sourceUrl,
    loadedChapters,
    ...(totalChapters && Number.isFinite(totalChapters) && totalChapters > loadedChapters
      ? { totalChapters }
      : {}),
  };
}

export function stripMainlandNovelTrailer(text: string): string {
  return text.replace(MAINLAND_NOVEL_TRAILER_BLOCK_RE, '').trimEnd();
}

export function buildMainlandNovelContinuationTrailer(params: {
  loadedChapters: number;
  totalChapters: number;
  cleanUrl: string;
  isPreview?: boolean;
}): string {
  if (params.totalChapters <= params.loadedChapters) return '\n';
  if (params.isPreview) {
    return `\n\n---\n本次已抓取前 ${params.loadedChapters} 章，后续章节可前往原站继续阅读：${params.cleanUrl}\n`;
  }
  return `\n\n---\n本次已抓取前 ${params.loadedChapters} 章（全书共 ${params.totalChapters} 章），可在阅读器底部或目录点击「加载后续章节」继续阅读：${params.cleanUrl}\n`;
}

export async function downloadMainlandNovelChapterBatch(
  params: DownloadMainlandNovelChapterBatchParams
): Promise<MainlandNovelChapterBatchResult> {
  const parsed = new URL(params.url);
  const isPreview = parsed.searchParams.get('lumitalk_preview') === '1';
  const startChapterIndex = Math.max(0, Math.floor(params.startChapterIndex ?? 0));
  const chapterCount = Math.max(
    1,
    Math.floor(
      params.chapterCount ??
        (isPreview ? MAINLAND_NOVEL_PREVIEW_CHAPTER_LIMIT : MAINLAND_NOVEL_IMPORT_CHAPTER_LIMIT)
    )
  );
  const novel17kMatch =
    is17kBookListUrl(parsed) ? parsed.pathname.match(NOVEL_17K_LIST_PATH) : null;
  const deqixsMatch =
    isDeqixsBookUrl(parsed) ? parsed.pathname.match(DEQIXS_BOOK_PATH) : null;
  const publicSource = getPublicWebnovelBookSource(parsed);
  if (!novel17kMatch && !deqixsMatch && !publicSource) {
    throw new Error('不支持的国内小说地址。');
  }

  // 仅去除本地试读标记再请求源站，保留源站自身必要 query（如 forum threadview 的 tid）
  const cleanUrlObj = new URL(parsed.href);
  cleanUrlObj.searchParams.delete('lumitalk_preview');
  const cleanUrl = cleanUrlObj.href;

  let bookInfo: {
    title: string;
    author: string;
    chapters: MainlandNovelChapterRef[];
    totalChapters?: number;
  };
  let chapterOffset = 0;
  let sourceLabel: string;
  let parseBody: (html: string) => string;

  const knownDir = params.knownDirectory;
  const knownSlice =
    publicSource && knownDir && !publicSource.completeBookInPage &&
    startChapterIndex < knownDir.chapters.length
      ? knownDir.chapters.slice(startChapterIndex, startChapterIndex + chapterCount)
      : [];
  const canUseKnownDirectory =
    Boolean(publicSource) &&
    knownSlice.length > 0 &&
    knownSlice.every((ch) => {
      try {
        const chUrl = new URL(ch.url);
        return chUrl.origin === parsed.origin && publicSource!.matchesChapterUrl(chUrl);
      } catch {
        return false;
      }
    });

  if (canUseKnownDirectory && publicSource && knownDir) {
    bookInfo = {
      title: knownDir.bookTitle || publicSource.label,
      author: knownDir.bookAuthor || '未知作者',
      chapters: [...knownSlice],
      totalChapters: Math.max(knownDir.totalChapters, knownDir.chapters.length),
    };
    chapterOffset = startChapterIndex;
    sourceLabel = publicSource.label;
    parseBody = publicSource.parseChapterBody;
  } else {
    const retryDelaysMs = publicSource?.htmlFetchRetryDelaysMs ?? HTML_FETCH_RETRY_DELAYS_MS;
    const listHtml = await fetchHtmlPage(cleanUrl, params.fetchImpl, params.signal, Boolean(publicSource), retryDelaysMs);

    if (novel17kMatch?.[1]) {
      bookInfo = parse17kChapterList(listHtml, novel17kMatch[1]);
      sourceLabel = '17K小说网';
      parseBody = parse17kChapterBody;
    } else if (deqixsMatch?.[1] && deqixsMatch[2]) {
      bookInfo = parseDeqixsChapterList(listHtml, deqixsMatch[1], deqixsMatch[2]);
      sourceLabel = '得奇小说网';
      parseBody = parseDeqixsChapterBody;
    } else if (publicSource) {
      const bookUrl = new URL(cleanUrl);
      let book = publicSource.fetchBookDirectory
        ? await publicSource.fetchBookDirectory(bookUrl, listHtml, params.fetchImpl, params.signal)
        : publicSource.parseBook(listHtml, bookUrl);
      bookInfo = book;
      if (book.chapterCatalogUrl) {
        const chapterCatalog = new URL(book.chapterCatalogUrl);
        if (chapterCatalog.origin !== parsed.origin || chapterCatalog.search ||
          chapterCatalog.href === cleanUrl ||
          !(publicSource.matchesBookUrl(chapterCatalog) || publicSource.matchesChapterCatalogPageUrl?.(chapterCatalog, bookUrl))) {
          throw new Error('小说来源返回了无效的章节目录地址。');
        }
        const chapterListHtml = await fetchHtmlPage(chapterCatalog.href, params.fetchImpl, params.signal, true, retryDelaysMs);
        const directory = publicSource.parseBook(chapterListHtml, chapterCatalog);
        book = {
          ...book,
          ...directory,
          title: book.title || directory.title,
          author: book.author || directory.author,
        };
        bookInfo = book;
      }
      if (publicSource.resolveChapterCatalogPageUrl &&
          (bookInfo.totalChapters !== undefined || book.lastChapterCatalogUrl)) {
        const bookUrl = new URL(cleanUrl);
        let lastPage: ReturnType<typeof publicSource.parseBook> | undefined;
        const fetchCatalogPage = async (pageUrl: URL) => {
          if (pageUrl.origin !== bookUrl.origin || !publicSource.matchesChapterCatalogPageUrl?.(pageUrl, bookUrl)) {
            throw new Error('小说来源返回了无效的章节目录分页。');
          }
          const pageHtml = await fetchHtmlPage(pageUrl.href, params.fetchImpl, params.signal, true, retryDelaysMs);
          return publicSource.parseBook(pageHtml, pageUrl);
        };
        if (bookInfo.totalChapters === undefined && book.lastChapterCatalogUrl) {
          lastPage = await fetchCatalogPage(new URL(book.lastChapterCatalogUrl));
          if (lastPage.totalChapters === undefined || !lastPage.chapters.length) {
            throw new Error('小说来源未返回完整的末页章节目录。');
          }
          bookInfo.totalChapters = lastPage.totalChapters;
        }
        if (bookInfo.totalChapters === undefined) throw new Error('小说来源未返回可识别的章节总数。');
        const end = Math.min(startChapterIndex + chapterCount, bookInfo.totalChapters);
        const readCatalogPage = async (index: number) => {
          const pageUrl = publicSource.resolveChapterCatalogPageUrl?.(bookUrl, index, book);
          if (!pageUrl) throw new Error('小说来源返回了无效的章节目录分页。');
          const page = lastPage && pageUrl.href === book.lastChapterCatalogUrl ? lastPage : await fetchCatalogPage(pageUrl);
          if (page.chapterOffset === undefined || page.chapterOffset > index ||
              page.chapterOffset + page.chapters.length <= index ||
              (page.totalChapters !== undefined && page.totalChapters !== bookInfo.totalChapters)) {
            throw new Error('小说的章节目录已变动，请重新加载。');
          }
          return { offset: page.chapterOffset, chapters: page.chapters };
        };
        if (startChapterIndex < end && startChapterIndex >= bookInfo.chapters.length) {
          const firstPage = await readCatalogPage(startChapterIndex);
          chapterOffset = firstPage.offset;
          bookInfo = { ...bookInfo, chapters: firstPage.chapters };
        }
        while (end > chapterOffset + bookInfo.chapters.length && startChapterIndex < end) {
          const nextIndex = chapterOffset + bookInfo.chapters.length;
          const nextPage = await readCatalogPage(nextIndex);
          if (nextPage.offset !== nextIndex) throw new Error('小说目录分页存在重叠。');
          bookInfo.chapters.push(...nextPage.chapters);
        }
      }
      sourceLabel = publicSource.label;
      parseBody = publicSource.parseChapterBody;
    } else {
      throw new Error('不支持的国内小说地址。');
    }
  }

  if (bookInfo.chapters.length === 0) {
    throw new Error(`未在「${bookInfo.title}」目录中找到可读取的免费章节。`);
  }

  if (publicSource?.completeBookInPage && bookInfo.chapters.some((chapter) => !chapter.inlineBody)) {
    throw new Error('小说页面未提供完整章节正文。');
  }
  const totalChapters = bookInfo.totalChapters ?? bookInfo.chapters.length;
  const chapterStart = startChapterIndex - chapterOffset;
  const targets = !isPreview && startChapterIndex === 0 && publicSource?.completeBookInPage
    ? bookInfo.chapters
    : bookInfo.chapters.slice(chapterStart, chapterStart + chapterCount);
  if (targets.length === 0) {
    return {
      bookTitle: bookInfo.title,
      bookAuthor: bookInfo.author,
      sourceLabel,
      cleanUrl,
      startChapterIndex,
      fetchedChapterCount: 0,
      totalChapters,
      hasMoreChapters: false,
      chapters: [],
    };
  }

  let completed = 0;
  let firstFetchError: unknown = null;
  params.onProgress?.({
    loadedBytes: 0,
    totalBytes: targets.length,
    ratio: 0,
    unit: 'chapters',
  });

  const chapterConcurrency = publicSource?.chapterFetchConcurrency ?? CHAPTER_FETCH_CONCURRENCY;
  const fetchRetryDelays = publicSource?.htmlFetchRetryDelaysMs ?? HTML_FETCH_RETRY_DELAYS_MS;
  const chapterRetryDelayMs = publicSource?.chapterRetryDelayMs ?? FAILED_CHAPTER_RETRY_DELAY_MS;
  const pageRequestDelayMs = publicSource?.pageRequestDelayMs ?? 0;
  const partialChapterCache = new Map<number, { bodies: string[]; nextPage: URL; visited: Set<string> }>();
  const transientFailedIndexes = new Set<number>();

  const fetchChapter = async (chapter: MainlandNovelChapterRef, idx: number, reportProgress = true) => {
    const globalIdx = startChapterIndex + idx;
    const cached = partialChapterCache.get(idx);
    const bodies = cached ? [...cached.bodies] : chapter.inlineBody ? [chapter.inlineBody] : [];
    const visited = cached ? new Set(cached.visited) : new Set<string>();
    let page = cached ? cached.nextPage : chapter.inlineBody ? undefined : new URL(chapter.url);
    while (page) {
      if (visited.has(page.href) || visited.size >= MAX_PUBLIC_WEBNOVEL_CHAPTER_PAGES ||
        (publicSource && (page.origin !== parsed.origin || !publicSource.matchesChapterUrl(page)))) {
        throw new Error('小说章节分页地址无效或页数过多。');
      }
      if (pageRequestDelayMs > 0 && visited.size > 0) {
        await waitRetryDelay(pageRequestDelayMs, params.signal);
      }
      let html: string;
      try {
        html = await fetchHtmlPage(page.href, params.fetchImpl, params.signal, Boolean(publicSource), fetchRetryDelays);
      } catch (err) {
        if (params.signal?.aborted) throw err;
        if (publicSource?.supportsChapterContinuation) {
          if (!firstFetchError) firstFetchError = err;
          if (isTransientFetchError(err)) {
            transientFailedIndexes.add(idx);
            if (bodies.length > 0) {
              partialChapterCache.set(idx, { bodies, nextPage: page, visited });
            }
          }
          return null;
        }
        // 同一章前几页已提取到正文时，尾页偶发失败直接保留已得内容
        if (bodies.length > 0) break;
        // 多章抓取时容忍个别章节偶发拉取失败，全部失败再抛出原始错误
        if (targets.length > 2) {
          if (!firstFetchError) firstFetchError = err;
          break;
        }
        throw err;
      }
      visited.add(page.href);
      let body = parseBody(html);
      if (!body && publicSource?.resolveChapterBodyUrl) {
        const bodyUrl = publicSource.resolveChapterBodyUrl(html, page);
        if (bodyUrl) {
          if (bodyUrl.origin !== parsed.origin || !publicSource.matchesChapterBodyUrl?.(bodyUrl)) {
            throw new Error('小说来源返回了无效的章节正文地址。');
          }
          try {
            body = parseBody(await fetchHtmlPage(bodyUrl.href, params.fetchImpl, params.signal, true, fetchRetryDelays));
          } catch (error) {
            if (params.signal?.aborted || !publicSource.supportsChapterContinuation) throw error;
            firstFetchError ??= error;
            if (isTransientFetchError(error)) transientFailedIndexes.add(idx);
            return null;
          }
        }
      }
      const nextPage = publicSource?.parseNextChapterPageUrl?.(html, page);
      if (body) {
        bodies.push(body);
      } else if (bodies.length > 0 && !nextPage) {
        // 章节尾页仅含广告/翻页提示或空白时，保留前页正文并结束分页
        break;
      }
      if (!nextPage) break;
      page = nextPage;
    }
    partialChapterCache.delete(idx);
    transientFailedIndexes.delete(idx);
    if (reportProgress) {
      completed += 1;
      params.onProgress?.({
        loadedBytes: completed,
        totalBytes: targets.length,
        ratio: Math.min(0.99, completed / targets.length),
        unit: 'chapters',
      });
    }
    if (!bodies.length) return null;
    const heading = normalizeChapterHeading(chapter.title, globalIdx);
    return {
      chapterIndex: globalIdx + 1,
      title: heading,
      body: bodies.join('\n\n'),
    };
  };
  const fetched = await runPool(targets, chapterConcurrency, fetchChapter);

  // 章节仍需按顺序连续入库：仅对瞬时故障（502/503/超时等）低并发续抓重试，且复用已成功的前置分页避免重复请求。
  if (publicSource?.supportsChapterContinuation && transientFailedIndexes.size > 0) {
    const missingIndexes = [...transientFailedIndexes].sort((a, b) => a - b);
    await waitRetryDelay(chapterRetryDelayMs, params.signal);
    for (const idx of missingIndexes) {
      if (params.signal?.aborted) break;
      const retried = await fetchChapter(targets[idx]!, idx, false);
      if (retried) fetched[idx] = retried;
    }
  }

  const firstMissing = publicSource?.supportsChapterContinuation ? fetched.findIndex((item) => !item) : -1;
  const usableCount = firstMissing < 0 ? targets.length : firstMissing;
  const chapters = fetched.slice(0, usableCount).filter((item): item is MainlandNovelFetchedChapter => Boolean(item));
  if (chapters.length === 0) {
    // 若使用缓存目录直抓失败（如源站换了章节链接），自动回退到重抓书页目录
    if (canUseKnownDirectory) {
      return downloadMainlandNovelChapterBatch({
        ...params,
        knownDirectory: undefined,
      });
    }
    if (firstFetchError) throw firstFetchError;
    throw new Error(
      startChapterIndex > 0
        ? `「${bookInfo.title}」第 ${startChapterIndex + 1}–${startChapterIndex + targets.length} 章暂无可提取正文。`
        : `「${bookInfo.title}」前 ${targets.length} 章暂无可提取正文。`
    );
  }

  return {
    bookTitle: bookInfo.title,
    bookAuthor: bookInfo.author,
    sourceLabel,
    cleanUrl,
    startChapterIndex,
    fetchedChapterCount: usableCount,
    totalChapters,
    hasMoreChapters: startChapterIndex + usableCount < totalChapters,
    chapters,
  };
}

export async function downloadMainlandNovelTxtBytes(
  params: DownloadMainlandNovelTxtParams
): Promise<Uint8Array> {
  const parsed = new URL(params.url);
  const isPreview = parsed.searchParams.get('lumitalk_preview') === '1';
  const publicSource = getPublicWebnovelBookSource(parsed);
  const supportsOnDemand = Boolean(publicSource?.supportsChapterContinuation && !publicSource.completeBookInPage);
  const batch = await downloadMainlandNovelChapterBatch({
    ...params,
    startChapterIndex: 0,
    chapterCount: isPreview
      ? MAINLAND_NOVEL_PREVIEW_CHAPTER_LIMIT
      : supportsOnDemand
        ? MAINLAND_NOVEL_ON_DEMAND_INITIAL_CHAPTERS
        : MAINLAND_NOVEL_IMPORT_CHAPTER_LIMIT,
  });

  const headerLines = [
    `《${batch.bookTitle}》`,
    `作者：${batch.bookAuthor}`,
    `来源：${batch.sourceLabel}（公开免费章节）`,
  ];
  const nonEmptySections = batch.chapters.map((ch) => `${ch.title}\n\n${ch.body}`);
  const trailer = buildMainlandNovelContinuationTrailer({
    loadedChapters: batch.fetchedChapterCount,
    totalChapters: batch.totalChapters,
    cleanUrl: batch.cleanUrl,
    isPreview,
  });

  const txt = `${headerLines.join('\n')}\n\n${nonEmptySections.join('\n\n')}${trailer}`;
  const encoded = new TextEncoder().encode(txt);
  params.onProgress?.({
    loadedBytes: encoded.byteLength,
    totalBytes: encoded.byteLength,
    ratio: 1,
    unit: 'bytes',
  });
  return encoded;
}

/**
 * 合并同一小说网站的多频道目录为一个书源：
 * - 优先保留具体题材（extraCatalogs）的归类，避免各题材标签被主榜去重掏空；
 * - 仅主榜独有的最新书籍保留在首个分类（如「最新连载」/「玄幻奇幻」）；
 * - 自动过滤掉合并后无书的空分类。
 */
export function mergeNovelGenreCatalogs(
  baseCatalog: BookSourceCatalog,
  extraCatalogs: readonly BookSourceCatalog[],
  unifiedSourceName: string
): BookSourceCatalog {
  const seenBookIds = new Set<string>();
  const extraBooks: BookSourceBookItem[] = [];
  let latestUpdatedAt = baseCatalog.updatedAt;

  for (const extra of extraCatalogs) {
    if (extra.updatedAt && (!latestUpdatedAt || extra.updatedAt > latestUpdatedAt)) {
      latestUpdatedAt = extra.updatedAt;
    }
    for (const book of extra.books) {
      if (!seenBookIds.has(book.id)) {
        seenBookIds.add(book.id);
        extraBooks.push(book);
      }
    }
  }

  const uniqueBaseBooks: BookSourceBookItem[] = [];
  for (const book of baseCatalog.books) {
    if (!seenBookIds.has(book.id)) {
      seenBookIds.add(book.id);
      uniqueBaseBooks.push(book);
    }
  }

  const finalBooks = [...uniqueBaseBooks, ...extraBooks];
  const populatedCategoryIds = new Set(finalBooks.map((book) => book.categoryId));

  const seenCategoryIds = new Set<string>();
  const categories: BookSourceCatalog['categories'] = [];
  for (const catalog of [baseCatalog, ...extraCatalogs]) {
    for (const cat of catalog.categories) {
      if (seenCategoryIds.has(cat.id) || !populatedCategoryIds.has(cat.id)) continue;
      seenCategoryIds.add(cat.id);
      const nextUrl = cat.nextPageUrl ?? catalog.nextPageUrl;
      categories.push({
        ...cat,
        ...(nextUrl ? { nextPageUrl: nextUrl } : {}),
      });
    }
  }

  return {
    schemaVersion: 1,
    ...(baseCatalog.protocol ? { protocol: baseCatalog.protocol } : {}),
    sourceName: unifiedSourceName,
    updatedAt: latestUpdatedAt,
    basePath: baseCatalog.basePath,
    categories,
    books: finalBooks,
    ...(baseCatalog.nextPageUrl ? { nextPageUrl: baseCatalog.nextPageUrl } : {}),
    ...(baseCatalog.totalResults !== undefined ? { totalResults: baseCatalog.totalResults } : {}),
    ...(baseCatalog.searchUrlTemplate ? { searchUrlTemplate: baseCatalog.searchUrlTemplate } : {}),
  };
}
