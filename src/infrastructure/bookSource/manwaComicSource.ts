import type { ComicPageRef } from '../../components/reader/comicManifest';
import type { BookSourceBookItem, BookSourceCatalog } from '../../domain/types';
import { decodeXmlEntities } from './opdsParser';

const MANWA_ORIGIN = 'https://manwa.me';
const CATEGORY = { id: 'manwa-adult-cn', label: '成人 18+', dimension: 'cognition' } as const;
const BOOK_PATH = /^\/book\/(\d{1,12})\/?$/;
const CHAPTER_PATH = /^\/chapter\/(\d{1,12})\/?$/;
const PAGE_LIMIT = 100;

export const MANWA_ADULT_CATALOG_URL = `${MANWA_ORIGIN}/booklist?page=1&gender=1&sort=-1`;
export const MANWA_SEARCH_URL_TEMPLATE = `${MANWA_ORIGIN}/search?keyword={searchTerms}&page=1`;
export const MANWA_IMAGE_TRANSFORM = 'manwa_aes128_cbc' as const;

export interface ManwaChapterRef {
  id: string;
  title: string;
  chapterNumber?: string;
}

export interface ManwaChapterPage {
  pages: ComicPageRef[];
  totalPages: number;
}

function readAttribute(attributes: string, name: string): string | undefined {
  const match = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(attributes);
  const value = match?.[1] ?? match?.[2];
  return value === undefined ? undefined : decodeXmlEntities(value).trim();
}

function cleanLabel(html: string): string {
  return decodeXmlEntities(decodeXmlEntities(html.replace(/<[^>]*>/g, ' ')))
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 240);
}

function safeManwaUrl(raw: string, base = MANWA_ORIGIN): URL | null {
  if (!raw || raw.length > 2000 || /[\0\r\n\\]/.test(raw)) return null;
  try {
    const url = new URL(raw, base);
    if (url.protocol !== 'https:' || url.username || url.password || url.hash) return null;
    return url;
  } catch {
    return null;
  }
}

function safeImageUrl(raw: string | undefined, base: string): string | undefined {
  if (!raw) return undefined;
  const url = safeManwaUrl(raw, base);
  if (!url || url.hostname === 'localhost' || url.hostname.endsWith('.local')) return undefined;
  return url.href;
}

function sameAllowedQuery(url: URL, keys: readonly string[]): boolean {
  return [...url.searchParams.keys()].every((key) => keys.includes(key)) &&
    keys.every((key) => url.searchParams.getAll(key).length <= 1);
}

export function isManwaAdultCatalogUrl(url: URL): boolean {
  if (url.origin !== MANWA_ORIGIN || url.username || url.password || url.hash) return false;
  const pageValues = url.searchParams.getAll('page');
  const pageOk = pageValues.length <= 1 && (!pageValues.length || /^[1-9]\d{0,3}$/.test(pageValues[0] ?? ''));
  if (!pageOk) return false;

  if (url.pathname === '/booklist') {
    const gender = url.searchParams.getAll('gender');
    const sort = url.searchParams.getAll('sort');
    return gender.length === 1 && gender[0] === '1' &&
      sort.length <= 1 && (!sort.length || ['-1', '0', '1', '2'].includes(sort[0] ?? '')) &&
      sameAllowedQuery(url, ['page', 'gender', 'sort']);
  }
  if (url.pathname === '/search') {
    const keywords = url.searchParams.getAll('keyword');
    const sort = url.searchParams.getAll('sort');
    return keywords.length === 1 && Boolean(keywords[0]?.trim()) && keywords[0]!.length <= 200 &&
      sort.length <= 1 && (!sort.length || ['0', '1'].includes(sort[0] ?? '')) &&
      sameAllowedQuery(url, ['keyword', 'page', 'sort']);
  }
  return false;
}

export function isManwaAdultListingUrl(url: URL): boolean {
  return isManwaAdultCatalogUrl(url) && url.pathname === '/booklist';
}

export function isManwaPublicPageUrl(url: URL): boolean {
  if (url.origin !== MANWA_ORIGIN || url.username || url.password || url.hash) return false;
  if (isManwaAdultCatalogUrl(url)) return true;
  if (BOOK_PATH.test(url.pathname)) return url.search === '';
  if (!CHAPTER_PATH.test(url.pathname)) return false;
  const page = url.searchParams.getAll('page');
  return sameAllowedQuery(url, ['page']) && page.length <= 1 &&
    (!page.length || /^[1-9]\d{0,2}$/.test(page[0] ?? ''));
}

export function parseManwaAdultCatalog(html: string, requestedUrl: URL): BookSourceCatalog {
  if (!isManwaAdultCatalogUrl(requestedUrl)) throw new Error('漫蛙成人漫画目录地址无效。');
  const page = Number(requestedUrl.searchParams.get('page') ?? 1);
  const books = new Map<string, BookSourceBookItem>();
  let nextPageUrl: string | undefined;

  for (const [, attributes = '', content = ''] of html.matchAll(/<a\b((?:"[^"]*"|'[^']*'|[^'">])*)>([\s\S]*?)<\/a>/gi)) {
    const rawHref = readAttribute(attributes, 'href');
    if (!rawHref) continue;
    const target = safeManwaUrl(rawHref);
    if (!target) continue;

    if (target.origin === MANWA_ORIGIN && target.pathname === requestedUrl.pathname &&
        Number(target.searchParams.get('page')) === page + 1 && cleanLabel(content).includes('下一页')) {
      nextPageUrl = target.href;
    }

    if (target.origin !== MANWA_ORIGIN || target.search || target.hash) continue;
    const id = BOOK_PATH.exec(target.pathname)?.[1];
    if (!id || books.has(id)) continue;

    const imageAttrs = /<img\b((?:"[^"]*"|'[^']*'|[^'">])*)>/i.exec(content)?.[1] ?? '';
    const title = (readAttribute(attributes, 'title') || readAttribute(imageAttrs, 'alt') || cleanLabel(content)).slice(0, 200);
    if (!title) continue;
    const coverUrl = safeImageUrl(
      readAttribute(imageAttrs, 'data-home-src') ||
        readAttribute(imageAttrs, 'data-original') ||
        readAttribute(imageAttrs, 'data-src') ||
        readAttribute(imageAttrs, 'src'),
      target.href
    );
    books.set(id, {
      id: `manwa-${id}`,
      code: id,
      title,
      author: '',
      categoryId: CATEGORY.id,
      dimension: CATEGORY.dimension,
      format: 'comic',
      path: `manwa/${id}.comic.json`,
      sizeBytes: 0,
      ...(coverUrl ? { coverUrl } : {}),
      downloadUrl: target.href,
      comicReadingHint: 'webtoon',
      comicLanguageTag: 'zh-CN',
    });
  }

  const isSearch = requestedUrl.pathname === '/search';
  if (!books.size && !isSearch) throw new Error('漫蛙没有返回成人中文漫画目录，请稍后重试。');
  const pageUrl = new URL(requestedUrl.href);
  pageUrl.searchParams.set('page', String(page + 1));
  if (!nextPageUrl && /下一页/.test(html)) nextPageUrl = pageUrl.href;
  return {
    schemaVersion: 1,
    protocol: 'manwa_html',
    sourceName: '漫蛙 18+（简体中文）',
    updatedAt: new Date().toISOString(),
    basePath: './',
    categories: [CATEGORY],
    books: [...books.values()],
    searchUrlTemplate: MANWA_SEARCH_URL_TEMPLATE,
    ...(nextPageUrl ? { nextPageUrl } : {}),
  };
}

export function resolveManwaPreviewWork(
  catalogUrl: string,
  book: Pick<BookSourceBookItem, 'downloadUrl'>
): { id: string; url: string } | null {
  let catalog: URL;
  let target: URL | null;
  try {
    catalog = new URL(catalogUrl);
    target = book.downloadUrl ? safeManwaUrl(book.downloadUrl) : null;
  } catch {
    return null;
  }
  const id = target && !target.search ? BOOK_PATH.exec(target.pathname)?.[1] : undefined;
  return catalog && isManwaAdultListingUrl(catalog) && target?.origin === MANWA_ORIGIN && id
    ? { id, url: target.href }
    : null;
}

export function parseManwaChapters(html: string): ManwaChapterRef[] {
  const chapters = new Map<string, ManwaChapterRef>();
  for (const [, attributes = '', label = ''] of html.matchAll(/<a\b((?:"[^"]*"|'[^']*'|[^'">])*)>([\s\S]*?)<\/a>/gi)) {
    const rawHref = readAttribute(attributes, 'href');
    if (!rawHref) continue;
    const url = safeManwaUrl(rawHref);
    const id = url && url.origin === MANWA_ORIGIN && !url.search ? CHAPTER_PATH.exec(url.pathname)?.[1] : undefined;
    const title = cleanLabel(label) || readAttribute(attributes, 'title') || '';
    if (!id || !title || chapters.has(id)) continue;
    const number = title.match(/(?:第\s*)?(\d+(?:\.\d+)?)(?=[话話回章\s.、：:]|$)/)?.[1];
    chapters.set(id, { id, title, ...(number ? { chapterNumber: number } : {}) });
  }
  return [...chapters.values()];
}

export function buildManwaChapterUrl(chapterId: string, page = 1): string {
  if (!/^\d{1,12}$/.test(chapterId)) throw new Error('漫蛙章节地址无效。');
  if (!Number.isInteger(page) || page < 1 || page > PAGE_LIMIT) throw new Error('漫蛙章节分页地址无效。');
  const url = new URL(`${MANWA_ORIGIN}/chapter/${chapterId}`);
  if (page > 1) url.searchParams.set('page', String(page));
  return url.href;
}

export function parseManwaChapterPage(html: string, requestedUrl: string, indexOffset = 0): ManwaChapterPage {
  const url = safeManwaUrl(requestedUrl);
  if (!url || url.origin !== MANWA_ORIGIN || !CHAPTER_PATH.test(url.pathname)) {
    throw new Error('漫蛙章节页面地址无效。');
  }
  const candidates: string[] = [];
  for (const [, attributes = ''] of html.matchAll(/<img\b((?:"[^"]*"|'[^']*'|[^'">])*)>/gi)) {
    const readerImage = (readAttribute(attributes, 'class') ?? '').split(/\s+/).includes('content-img') ||
      Boolean(readAttribute(attributes, 'data-r-src'));
    if (!readerImage) continue;
    const raw = readAttribute(attributes, 'data-r-src') ||
      readAttribute(attributes, 'data-original') ||
      readAttribute(attributes, 'data-src') ||
      readAttribute(attributes, 'src');
    if (!raw || /imagecover/i.test(raw)) continue;
    const image = safeImageUrl(raw, url.href);
    if (image) candidates.push(image);
  }
  const images = [...new Set(candidates)];
  const pageInfo = /class\s*=\s*["'][^"']*\bpage-info\b[^"']*["'][^>]*>([\s\S]*?)<\//i.exec(html)?.[1] ?? '';
  const totalMatch = cleanLabel(pageInfo).match(/\d+\s*\/\s*(\d+)/);
  const totalPages = Math.max(1, Math.min(PAGE_LIMIT, Number(totalMatch?.[1] ?? 1)));
  return {
    pages: images.map((src, index) => ({
      index: indexOffset + index,
      src,
      contentTransform: MANWA_IMAGE_TRANSFORM,
    })),
    totalPages,
  };
}

