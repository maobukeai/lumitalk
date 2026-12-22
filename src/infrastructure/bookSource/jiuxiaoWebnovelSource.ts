import type { BookSourceBookItem, BookSourceCatalog } from '../../domain/types';
import type { MainlandNovelChapterRef } from './mainlandNovelSources';
import { decodeXmlEntities } from './opdsParser';

const ORIGIN = 'https://jiuxiaozw.com';
const SOURCE_NAME = '九霄中文网';
const BOOK_ID = /^[0-9a-f]{24}$/;
const BOOK_PATH = /^\/(?:sim\/)?book\/([0-9a-f]{24})$/;
const CHAPTER_CATALOG_PATH = /^\/api\/books\/([0-9a-f]{24})\/catalog$/;
const CHAPTER_PATH = /^\/book\/[0-9a-f]{24}\/[0-9a-f]{24}$/;
const COVER_URL = /^https:\/\/img\.jiuxiaozw\.com\/covers\/[0-9a-f]{24}\/480\.webp$/;
const CATALOG_CATEGORY = { id: 'jiuxiao-books', label: '热门小说', dimension: 'sunshine' } as const;
const SEARCH_CATEGORY = { id: 'jiuxiao-search', label: '搜索结果', dimension: 'sunshine' } as const;
const PAGE_SIZE = 24;

export const JIUXIAO_CATALOG_URL = `${ORIGIN}/api/books?limit=${PAGE_SIZE}&page=1`;
export const JIUXIAO_SEARCH_URL_TEMPLATE = `${ORIGIN}/api/books?q={searchTerms}&limit=${PAGE_SIZE}&page=1`;

function isSourceUrl(url: URL): boolean {
  return url.origin === ORIGIN && !url.username && !url.password && !url.hash;
}

function matchesCatalogUrl(url: URL): boolean {
  if (!isSourceUrl(url) || url.pathname !== '/api/books') return false;
  const limit = url.searchParams.get('limit') ?? '';
  const page = url.searchParams.get('page') ?? '';
  if (!/^[1-9]\d?$/.test(limit) || !/^[1-9]\d{0,3}$/.test(page)) return false;
  for (const [key, value] of url.searchParams) {
    if (url.searchParams.getAll(key).length !== 1) return false;
    if (key === 'limit' || key === 'page') continue;
    if (key !== 'q' || !value.trim() || value.length > 120 || /[\u0000-\u001f\u007f]/.test(value)) return false;
  }
  return true;
}

function matchesBookUrl(url: URL): boolean {
  if (!isSourceUrl(url)) return false;
  return BOOK_PATH.test(url.pathname)
    ? !url.search || url.search === '?lumitalk_preview=1'
    : CHAPTER_CATALOG_PATH.test(url.pathname) && !url.search;
}

function matchesChapterUrl(url: URL): boolean {
  return isSourceUrl(url) && !url.search && CHAPTER_PATH.test(url.pathname);
}

function cleanText(value: unknown): string {
  if (typeof value !== 'string') return '';
  return decodeXmlEntities(value.replace(/<[^>]*>/g, '').replace(/&nbsp;/gi, ' '))
    .replace(/\s+/g, ' ').trim();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readJson(markup: string, errorMessage: string): unknown {
  try {
    return JSON.parse(markup);
  } catch {
    throw new Error(errorMessage);
  }
}

function parseCatalog(markup: string, url: URL): BookSourceCatalog {
  if (!matchesCatalogUrl(url)) throw new Error('九霄中文网的目录地址不正确。');
  const errorMessage = '九霄中文网暂未返回可识别的书目。';
  const rows = readJson(markup, errorMessage);
  if (!Array.isArray(rows)) throw new Error(errorMessage);

  const isSearch = url.searchParams.has('q');
  const category = isSearch ? SEARCH_CATEGORY : CATALOG_CATEGORY;
  const books = new Map<string, BookSourceBookItem>();
  for (const row of rows) {
    if (!isRecord(row) || typeof row.id !== 'string' || !BOOK_ID.test(row.id)) continue;
    const title = cleanText(row.title);
    if (!title || books.has(row.id)) continue;
    const id = `jiuxiao-${row.id}`;
    const latest = cleanText(row.latestChapter);
    const description = [latest && `最新：${latest}`, cleanText(row.description)].filter(Boolean).join(' · ');
    const downloadUrl = `${ORIGIN}/sim/book/${row.id}`;
    const coverUrl = typeof row.cover_image === 'string' && COVER_URL.test(row.cover_image)
      ? row.cover_image
      : undefined;
    books.set(row.id, {
      id,
      code: id,
      title: title.slice(0, 120),
      author: (cleanText(row.author) || '未知作者').slice(0, 80),
      categoryId: category.id,
      dimension: category.dimension,
      description: description.slice(0, 480),
      format: 'txt',
      path: `jiuxiao/${row.id}.txt`,
      sizeBytes: 0,
      downloadUrl,
      ...(coverUrl ? { coverUrl } : {}),
      preview: { format: 'txt', sizeBytes: 0, url: `${downloadUrl}?lumitalk_preview=1` },
    });
  }
  if (rows.length && !books.size) throw new Error(errorMessage);

  const limit = Number(url.searchParams.get('limit'));
  const page = Number(url.searchParams.get('page'));
  let nextPageUrl: string | undefined;
  if (rows.length >= limit && books.size && page < 9999) {
    const next = new URL(url);
    next.searchParams.set('page', String(page + 1));
    nextPageUrl = next.href;
  }
  return {
    schemaVersion: 1,
    sourceName: SOURCE_NAME,
    updatedAt: new Date().toISOString(),
    basePath: `${ORIGIN}/`,
    categories: [nextPageUrl ? { ...category, nextPageUrl } : category],
    books: [...books.values()],
    ...(nextPageUrl ? { nextPageUrl } : {}),
    ...(!isSearch ? { searchUrlTemplate: JIUXIAO_SEARCH_URL_TEMPLATE } : {}),
  };
}

function parseChapterCatalog(markup: string, bookId: string): MainlandNovelChapterRef[] {
  const errorMessage = '九霄中文网暂未返回可识别的章节目录。';
  const catalog = readJson(markup, errorMessage);
  if (!isRecord(catalog) || catalog.offset !== 0 || !Array.isArray(catalog.rows)) {
    throw new Error(errorMessage);
  }

  const chapters = new Map<string, MainlandNovelChapterRef>();
  for (const row of catalog.rows) {
    if (!isRecord(row) || typeof row.id !== 'string' || !BOOK_ID.test(row.id) || chapters.has(row.id)) continue;
    const title = cleanText(row.title);
    if (title) {
      chapters.set(row.id, {
        id: row.id,
        title: title.slice(0, 120),
        url: `${ORIGIN}/book/${bookId}/${row.id}`,
      });
    }
  }
  if (catalog.rows.length && !chapters.size) throw new Error(errorMessage);
  return [...chapters.values()];
}

function parseBook(markup: string, url: URL) {
  if (!matchesBookUrl(url)) throw new Error('九霄中文网的书籍地址不正确。');
  const chapterCatalogId = CHAPTER_CATALOG_PATH.exec(url.pathname)?.[1];
  if (chapterCatalogId) {
    return { title: SOURCE_NAME, author: '未知作者', chapters: parseChapterCatalog(markup, chapterCatalogId) };
  }

  const bookId = BOOK_PATH.exec(url.pathname)?.[1];
  const title = cleanText(markup.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1]);
  if (!bookId || !title) throw new Error('九霄中文网暂未返回可识别的书籍信息。');
  const author = cleanText(markup.match(
    /<a\b[^>]*\shref=["']\/(?:sim\/)?author\/[0-9a-f]{24}["'][^>]*>([\s\S]*?)<\/a>/i
  )?.[1]) || '未知作者';
  return {
    title,
    author,
    chapters: [],
    chapterCatalogUrl: `${ORIGIN}/api/books/${bookId}/catalog`,
  };
}

function parseChapterBody(markup: string): string {
  const paragraphs: string[] = [];
  for (const match of markup.matchAll(/<p\b([^>]*)>([\s\S]*?)<\/p>/gi)) {
    const className = match[1]?.match(/\sclass\s*=\s*(["'])(.*?)\1/i)?.[2] ?? '';
    if (!className.split(/\s+/).includes('reader-paragraph')) continue;
    const text = cleanText(match[2]?.replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, ''));
    if (text) paragraphs.push(text);
  }
  return paragraphs.join('\n\n');
}

export const jiuxiaoWebnovelSource = {
  label: SOURCE_NAME,
  catalogAccept: 'application/json',
  searchUrlTemplate: JIUXIAO_SEARCH_URL_TEMPLATE,
  matchesCatalogUrl,
  matchesBookUrl,
  matchesChapterUrl,
  parseCatalog,
  parseBook,
  parseChapterBody,
};
