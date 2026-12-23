import type { ComicPageRef } from '../../components/reader/comicManifest';
import type { BookSourceBookItem, BookSourceCatalog } from '../../domain/types';
import type { ComicVolumeDownloadPayload } from '../documents/cbzParser';
import { decodeXmlEntities } from './opdsParser';

const ORIGIN = 'https://www.177picyy.com';
const POSTS_PATH = '/wp-json/wp/v2/posts';
const ADULT_CHINESE_CATEGORY_ID = 30;
const PAGE_SIZE = 40;
const MAX_PAGES_PER_POST = 600;
const CATEGORY = { id: '177-cn-adult', label: '成人 18+', dimension: 'cognition' } as const;

export const WORDPRESS_COMIC_CATALOG_URL =
  `${ORIGIN}${POSTS_PATH}?categories=${ADULT_CHINESE_CATEGORY_ID}&per_page=${PAGE_SIZE}&_embed=1&orderby=date&order=desc&page=1`;
export const WORDPRESS_COMIC_SEARCH_URL_TEMPLATE =
  `${ORIGIN}${POSTS_PATH}?categories=${ADULT_CHINESE_CATEGORY_ID}&per_page=${PAGE_SIZE}&_embed=1&orderby=date&order=desc&page=1&search={searchTerms}`;

type WordPressPost = {
  id?: unknown;
  date?: unknown;
  link?: unknown;
  categories?: unknown;
  title?: { rendered?: unknown };
  excerpt?: { rendered?: unknown };
  content?: { rendered?: unknown };
  _embedded?: { 'wp:featuredmedia'?: Array<{ source_url?: unknown }> };
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readAttribute(attributes: string, name: string): string | undefined {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`(?:^|\\s)${escaped}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(attributes);
  const value = match?.[1] ?? match?.[2] ?? match?.[3];
  return value === undefined ? undefined : decodeXmlEntities(value).trim();
}

function cleanHtmlText(raw: string | undefined, limit = 500): string {
  if (!raw) return '';
  return decodeXmlEntities(decodeXmlEntities(raw.replace(/<[^>]*>/g, ' ')))
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, limit);
}

function parsePostId(raw: unknown): string | null {
  const value = typeof raw === 'number' ? String(raw) : typeof raw === 'string' ? raw : '';
  return /^\d{1,10}$/.test(value) ? value : null;
}

function safePublicUrl(raw: string, allowedHosts: readonly string[], base = ORIGIN): URL | null {
  if (!raw || raw.length > 3000 || /[\0\r\n\\]/.test(raw)) return null;
  try {
    const url = new URL(raw, base);
    if (url.protocol !== 'https:' || url.username || url.password || url.hash || !allowedHosts.includes(url.hostname.toLowerCase())) {
      return null;
    }
    if (/(?:^|\/)\.\.(?:\/|$)/.test(url.pathname) || /%2e%2e/i.test(url.pathname)) return null;
    return url;
  } catch {
    return null;
  }
}

export function isWordPressComicCatalogUrl(url: URL): boolean {
  if (url.origin !== ORIGIN || url.pathname !== POSTS_PATH || url.username || url.password || url.hash) return false;
  const entries = [...url.searchParams.entries()];
  const allowedKeys = new Set(['categories', 'per_page', '_embed', 'orderby', 'order', 'page', 'search']);
  if (entries.some(([key]) => !allowedKeys.has(key))) return false;
  const oneValue = (key: string, expected: string) => {
    const values = url.searchParams.getAll(key);
    return values.length === 1 && values[0] === expected;
  };
  if (!oneValue('categories', String(ADULT_CHINESE_CATEGORY_ID)) ||
      !oneValue('per_page', String(PAGE_SIZE)) || !oneValue('_embed', '1') ||
      !oneValue('orderby', 'date') || !oneValue('order', 'desc')) return false;
  const pages = url.searchParams.getAll('page');
  if (pages.length > 1 || (pages.length === 1 && !/^[1-9]\d{0,4}$/.test(pages[0] ?? ''))) return false;
  const searches = url.searchParams.getAll('search');
  return searches.length <= 1 && (!searches.length || Boolean(searches[0]?.trim()) && searches[0]!.length <= 200);
}

export function isWordPressComicPostApiUrl(url: URL): boolean {
  if (url.origin !== ORIGIN || url.username || url.password || url.hash) return false;
  if (!new RegExp(`^${POSTS_PATH}/\\d{1,10}$`).test(url.pathname)) return false;
  return [...url.searchParams.entries()].every(([key, value]) => key === '_embed' && value === '1') &&
    url.searchParams.getAll('_embed').length <= 1;
}

export function isWordPressComicImageUrl(url: URL): boolean {
  return url.origin === 'https://img.177picyy.com' && !url.username && !url.password && !url.hash &&
    !/(?:^|\/)\.\.(?:\/|$)/.test(url.pathname) && !/%2e%2e/i.test(url.pathname);
}

export function getWordPressComicPostId(rawUrl: string): string | null {
  try {
    const url = new URL(rawUrl);
    if (!isWordPressComicPostApiUrl(url)) return null;
    return /\/(\d{1,10})$/.exec(url.pathname)?.[1] ?? null;
  } catch {
    return null;
  }
}

export function buildWordPressComicPostApiUrl(postId: string): string {
  if (!/^\d{1,10}$/.test(postId)) throw new Error('177 漫画作品编号无效。');
  return `${ORIGIN}${POSTS_PATH}/${postId}?_embed=1`;
}

function asPost(value: unknown): WordPressPost | null {
  if (!isPlainObject(value)) return null;
  const id = parsePostId(value.id);
  const title = isPlainObject(value.title) ? value.title.rendered : null;
  const link = typeof value.link === 'string' ? safePublicUrl(value.link, ['www.177picyy.com']) : null;
  const categories = Array.isArray(value.categories) ? value.categories : [];
  if (!id || typeof title !== 'string' || !cleanHtmlText(title) || !link || !categories.includes(ADULT_CHINESE_CATEGORY_ID)) return null;
  return value as WordPressPost;
}

function postTitle(post: WordPressPost): string {
  return cleanHtmlText(typeof post.title?.rendered === 'string' ? post.title.rendered : '', 200);
}

function postDate(post: WordPressPost): string | undefined {
  if (typeof post.date !== 'string') return undefined;
  const date = new Date(post.date);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function bestSrcSetUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const candidates = raw.split(',').map((entry) => {
    const [url, descriptor = ''] = entry.trim().split(/\s+/, 2);
    const size = Number.parseFloat(descriptor);
    return { url, size: Number.isFinite(size) ? size : 0 };
  }).filter((entry) => entry.url);
  return candidates.sort((left, right) => right.size - left.size)[0]?.url;
}

function imageUrlFromAttributes(attributes: string, base: string): string | null {
  const candidates = [
    readAttribute(attributes, 'data-orig-file'),
    readAttribute(attributes, 'data-large-file'),
    readAttribute(attributes, 'data-full-src'),
    readAttribute(attributes, 'data-original'),
    readAttribute(attributes, 'data-lazy-src'),
    readAttribute(attributes, 'data-src'),
    bestSrcSetUrl(readAttribute(attributes, 'srcset')),
    readAttribute(attributes, 'src'),
  ];
  for (const raw of candidates) {
    const url = raw ? safePublicUrl(raw, ['img.177picyy.com'], base) : null;
    if (url) return url.href;
  }
  return null;
}

export function parseWordPressComicPages(rawPost: unknown, baseUrl = ORIGIN): ComicPageRef[] {
  const post = asPost(rawPost);
  const content = typeof post?.content?.rendered === 'string' ? post.content.rendered : '';
  if (!content) return [];
  const urls: string[] = [];
  for (const [, attributes = ''] of content.matchAll(/<img\b((?:"[^"]*"|'[^']*'|[^'">])*)>/gi)) {
    const image = imageUrlFromAttributes(attributes, baseUrl);
    if (image && !urls.includes(image)) urls.push(image);
    if (urls.length >= MAX_PAGES_PER_POST) break;
  }
  return urls.map((src, index) => ({ index, src, alt: `第 ${index + 1} 页` }));
}

export function buildWordPressComicVolumePayload(rawPost: unknown): ComicVolumeDownloadPayload {
  const post = asPost(rawPost);
  if (!post) throw new Error('177 漫画作品详情无效或不属于简中成人分类。');
  const pages = parseWordPressComicPages(post, typeof post.link === 'string' ? post.link : ORIGIN);
  if (!pages.length) throw new Error('177 漫画作品没有返回可读取页图。');
  const embeddedCover = post._embedded?.['wp:featuredmedia']?.[0]?.source_url;
  const coverUrl = typeof embeddedCover === 'string'
    ? safePublicUrl(embeddedCover, ['img.177picyy.com'])?.href
    : undefined;
  return {
    kind: 'lumitalk_comic_volume_v1',
    title: postTitle(post),
    ...(coverUrl ? { coverUrl } : pages[0]?.src ? { coverUrl: pages[0].src } : {}),
    layoutHint: 'manga_rtl',
    chapters: [{ chapterIndex: 0, chapterTitle: '完整图集', layoutHint: 'manga_rtl', pages }],
  };
}

export function parseWordPressComicCatalog(
  rawJson: unknown,
  requestedUrl: URL,
  headers?: { totalResults?: number; totalPages?: number }
): BookSourceCatalog {
  if (!isWordPressComicCatalogUrl(requestedUrl)) throw new Error('177 漫画公开目录地址无效。');
  if (!Array.isArray(rawJson)) throw new Error('177 漫画目录返回格式异常。');
  const posts = rawJson.map(asPost).filter((post): post is WordPressPost => Boolean(post));
  const isSearch = requestedUrl.searchParams.has('search');
  if (!posts.length && !isSearch) throw new Error('177 漫画当前没有返回可读取的简中成人目录。');
  const page = Number(requestedUrl.searchParams.get('page') ?? 1);
  const books: BookSourceBookItem[] = posts.flatMap((post) => {
    const id = parsePostId(post.id);
    const title = postTitle(post);
    if (!id || !title) return [];
    const previewPage = parseWordPressComicPages(post, typeof post.link === 'string' ? post.link : ORIGIN)[0];
    const embeddedCover = post._embedded?.['wp:featuredmedia']?.[0]?.source_url;
    const cover = typeof embeddedCover === 'string' ? safePublicUrl(embeddedCover, ['img.177picyy.com'])?.href : undefined;
    const date = postDate(post);
    const excerpt = cleanHtmlText(typeof post.excerpt?.rendered === 'string' ? post.excerpt.rendered : '', 800);
    return [{
      id: `177-${id}`,
      code: id,
      title,
      author: '',
      categoryId: CATEGORY.id,
      dimension: CATEGORY.dimension,
      format: 'comic',
      path: `177picyy/${id}.comic.json`,
      sizeBytes: 0,
      chapterCount: 1,
      ...(excerpt ? { description: excerpt } : {}),
      ...(cover || previewPage?.src ? { coverUrl: cover ?? previewPage?.src } : {}),
      downloadUrl: buildWordPressComicPostApiUrl(id),
      comicReadingHint: 'manga_rtl',
      comicLanguageTag: 'zh-CN',
      ...(date ? { year: Number(date.slice(0, 4)) } : {}),
    }];
  });
  const pageCount = headers?.totalPages ?? (rawJson.length >= PAGE_SIZE ? page + 1 : page);
  const totalResults = headers?.totalResults;
  const searchTemplate = WORDPRESS_COMIC_SEARCH_URL_TEMPLATE;
  const newestDate = posts.map(postDate).filter((date): date is string => Boolean(date)).sort().reverse()[0];
  const nextPageUrl = page < pageCount
    ? (() => { const next = new URL(requestedUrl.href); next.searchParams.set('page', String(page + 1)); return next.href; })()
    : undefined;
  return {
    schemaVersion: 1,
    protocol: 'wordpress_comic',
    sourceName: '177 漫画 18+（简体中文）',
    updatedAt: newestDate ?? new Date().toISOString(),
    basePath: './',
    categories: [CATEGORY],
    books,
    searchUrlTemplate: searchTemplate,
    ...(nextPageUrl ? { nextPageUrl } : {}),
    ...(typeof totalResults === 'number' && Number.isInteger(totalResults) && totalResults >= 0
      ? { totalResults }
      : {}),
  };
}
