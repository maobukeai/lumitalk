import type { ComicPageRef } from '../../components/reader/comicManifest';
import type { BookSourceBookItem, BookSourceCatalog } from '../../domain/types';
import { decodeXmlEntities } from './opdsParser';

const BOOK_ORIGIN = 'https://comic.bh3.com';
const IMAGE_ORIGIN = 'https://act-webstatic.mihoyo.com';
const IMAGE_ROOT = '/new_static_v2/comic';
const BOOK_ID = /^\d{1,8}$/;
const CHAPTER_ID = /^\d{1,8}$/;
const IMAGE_FILE = /^[\w-]{1,80}\.(?:jpe?g|png|webp|gif)$/i;
const MAIN_CATEGORY = { id: 'bh3-main', label: '主线', dimension: 'cognition' } as const;
const EXTRA_CATEGORY = { id: 'bh3-extra', label: '番外', dimension: 'cognition' } as const;

export const BH3_COMIC_CATALOG_URL = `${BOOK_ORIGIN}/book`;

export interface Bh3ComicChapter {
  id: string;
  title: string;
  pagesCount?: number;
}

function hasExactOrigin(url: URL, origin: string): boolean {
  return url.origin === origin && !url.username && !url.password && !url.search && !url.hash;
}

export function isBh3CatalogUrl(url: URL): boolean {
  return hasExactOrigin(url, BOOK_ORIGIN) && /^\/book\/?$/.test(url.pathname);
}

export function readBh3BookId(url: URL): string | null {
  if (!hasExactOrigin(url, BOOK_ORIGIN)) return null;
  return /^\/book\/(\d{1,8})\/?$/.exec(url.pathname)?.[1] ?? null;
}

export function resolveBh3PreviewBookId(catalogUrl: string, downloadUrl?: string): string | null {
  if (!downloadUrl) return null;
  try {
    return isBh3CatalogUrl(new URL(catalogUrl)) ? readBh3BookId(new URL(downloadUrl)) : null;
  } catch {
    return null;
  }
}

export function buildBh3ChaptersUrl(bookId: string): string {
  if (!BOOK_ID.test(bookId)) throw new Error('崩坏3 漫画作品地址无效。');
  return `${BH3_COMIC_CATALOG_URL}/${bookId}/get_chapter`;
}

export function buildBh3ChapterUrl(bookId: string, chapterId: string): string {
  if (!BOOK_ID.test(bookId) || !CHAPTER_ID.test(chapterId)) throw new Error('崩坏3 漫画章节地址无效。');
  return `${BH3_COMIC_CATALOG_URL}/${bookId}/${chapterId}`;
}

function cleanText(value: string, maxLength: number): string {
  return decodeXmlEntities(value.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim().slice(0, maxLength);
}

function readAttribute(tag: string, name: string): string | undefined {
  const match = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>\u0060]+))`, 'i').exec(tag);
  return match?.[1] ?? match?.[2] ?? match?.[3];
}

function readImageUrl(raw: string | undefined): URL | null {
  if (!raw) return null;
  try {
    const url = new URL(decodeXmlEntities(raw));
    return hasExactOrigin(url, IMAGE_ORIGIN) ? url : null;
  } catch {
    return null;
  }
}

export function parseBh3ComicCatalog(html: string): BookSourceCatalog {
  const extrasStart = html.search(/class\s*=\s*["']extracomic["']/i);
  const books: BookSourceBookItem[] = [];
  const seenIds = new Set<string>();
  const cards = html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi);
  for (const card of cards) {
    const [, attributes = '', markup = ''] = card;
    const href = readAttribute(attributes, 'href');
    // The official index puts internal /book routes in static onclick-style links.
    const bookId = href && /^javascript:enterBookApp\([\s\S]*?,\s*'\/book\/(\d{1,8})'\s*\)$/i.exec(href)?.[1];
    if (!bookId || seenIds.has(bookId)) continue;
    const title = cleanText(/<div\b[^>]*\bclass\s*=\s*["']container-title["'][^>]*>([^<]*)/i.exec(markup)?.[1] ?? '', 200);
    if (!title) continue;
    const description = cleanText(/<div\b[^>]*\bclass\s*=\s*["']container-description["'][^>]*>([\s\S]*?)<\/div\s*>/i.exec(markup)?.[1] ?? '', 2000);
    const cover = readImageUrl(readAttribute(/<img\b[^>]*>/i.exec(markup)?.[0] ?? '', 'src'));
    const category = extrasStart >= 0 && card.index > extrasStart ? EXTRA_CATEGORY : MAIN_CATEGORY;
    seenIds.add(bookId);
    books.push({
      id: `bh3-${bookId}`,
      code: `bh3-${bookId}`,
      title,
      author: '米哈游',
      categoryId: category.id,
      dimension: category.dimension,
      format: 'comic',
      path: `bh3/${bookId}.comic.json`,
      sizeBytes: 0,
      downloadUrl: `${BH3_COMIC_CATALOG_URL}/${bookId}`,
      comicLanguageTag: 'zh-cn',
      comicReadingHint: 'comic_ltr',
      ...(description ? { description } : {}),
      ...(cover?.pathname === `${IMAGE_ROOT}/book_cover/${bookId}.jpg` ? { coverUrl: cover.href } : {}),
    });
  }

  if (!books.length) throw new Error('崩坏3 官方目录中没有可阅读的漫画。');

  return {
    schemaVersion: 1,
    protocol: 'bh3_html',
    sourceName: '崩坏3 官方漫画',
    updatedAt: new Date().toISOString(),
    basePath: './',
    categories: [MAIN_CATEGORY, EXTRA_CATEGORY].filter((category) => books.some((book) => book.categoryId === category.id)),
    books,
    totalResults: books.length,
  };
}

export function parseBh3ComicChapters(text: string, bookId: string): Bh3ComicChapter[] {
  let entries: unknown;
  try {
    entries = JSON.parse(text);
  } catch {
    throw new Error('崩坏3 官方章节目录格式异常。');
  }
  if (!Array.isArray(entries)) throw new Error('崩坏3 官方章节目录格式异常。');

  const chapters = new Map<string, Bh3ComicChapter>();
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;
    const { bookid, chapterid, title: chapterTitle, page } = entry as Record<string, unknown>;
    if ((bookid !== bookId && bookid !== Number(bookId)) || typeof chapterTitle !== 'string') continue;
    if (typeof chapterid !== 'string' && typeof chapterid !== 'number') continue;
    const id = String(chapterid);
    const title = cleanText(chapterTitle, 200);
    if (!CHAPTER_ID.test(id) || !title || chapters.has(id)) continue;
    const pagesCount = typeof page === 'number' || typeof page === 'string' ? Number(page) : 0;
    chapters.set(id, {
      id,
      title,
      ...(Number.isSafeInteger(pagesCount) && pagesCount > 0 ? { pagesCount } : {}),
    });
  }
  return [...chapters.values()].sort((left, right) => Number(left.id) - Number(right.id));
}

export function parseBh3ComicTitle(html: string): string {
  const title = /<title\b[^>]*>([^<]*)<\/title\s*>/i.exec(html)?.[1] ?? '';
  return cleanText(title.replace(/\s*—《崩坏3》IP站\s*$/, ''), 200);
}

export function parseBh3ComicPages(html: string, bookId: string, chapterId: string): ComicPageRef[] {
  const prefix = `${IMAGE_ROOT}/book/${bookId}/${chapterId}/`;
  const pages: ComicPageRef[] = [];
  const seen = new Set<string>();
  for (const [tag] of html.matchAll(/<img\b[^>]*>/gi)) {
    if (!readAttribute(tag, 'class')?.split(/\s+/).includes('comic_img')) continue;
    const url = readImageUrl(readAttribute(tag, 'data-original'));
    if (!url || !url.pathname.startsWith(prefix) || !IMAGE_FILE.test(url.pathname.slice(prefix.length)) || seen.has(url.href)) continue;
    seen.add(url.href);
    pages.push({ index: pages.length, src: url.href });
  }
  if (!pages.length) throw new Error('这话暂无可加载的崩坏3 官方漫画图页。');
  return pages;
}
