import type { BookSourceBookItem, BookSourceCatalog } from '../../domain/types';
import { decodeXmlEntities } from './opdsParser';

const ZAOBOOK_ORIGIN = 'https://zaobook.com';
export const ZAOBOOK_CATALOG_URL = `${ZAOBOOK_ORIGIN}/`;
const ZAOBOOK_SEARCH_URL_TEMPLATE = `${ZAOBOOK_ORIGIN}/search?q={searchTerms}`;

const BOOK_PATH = /^\/([a-z]{1,12}\/t[1-9]\d{0,11})\/?$/;
const BOOK_CATALOG_PAGE_PATH = /^\/([a-z]{1,12}\/t[1-9]\d{0,11})\/catalog-([1-9]\d{0,3})$/;
const CHAPTER_PATH = /^\/([a-z]{1,12}\/t[1-9]\d{0,11})\/(?:info)?([1-9]\d{0,9})\/?$/;
const BOOK_CATALOG_PAGE_SIZE = 100;
const SOURCE_NAME = '找书';
const CATEGORY = { id: 'zaobook-updated', label: '最近更新', dimension: 'sunshine' } as const;
const SEARCH_CATEGORY = { id: 'zaobook-search', label: '搜索结果', dimension: 'sunshine' } as const;
const ZAOBOOK_SECTIONS: Readonly<Record<string, string>> = {
  '/latest': '最新更新',
  '/xuanhuan': '玄幻魔法',
  '/dushi': '都市言情',
  '/wuxia': '武侠修真',
  '/lishi': '历史军事',
  '/youxi': '游戏竞技',
  '/kehuan': '科幻灵异',
  '/qita': '其他小说',
  '/wanben': '完本小说',
  '/rank': '排行榜单',
};

function isSourceUrl(url: URL): boolean {
  return url.origin === ZAOBOOK_ORIGIN && !url.username && !url.password && !url.hash;
}

function matchesCatalogUrl(url: URL): boolean {
  if (!isSourceUrl(url)) return false;
  if (url.pathname === '/' && !url.search) return true;
  if (isSearchUrl(url)) return true;
  const sectionPath = url.pathname.replace(/\/+$/, '');
  if (sectionPath in ZAOBOOK_SECTIONS) {
    for (const [key, value] of url.searchParams) {
      if (url.searchParams.getAll(key).length !== 1) return false;
      if (key === 'page' && /^[1-9]\d{0,3}$/.test(value)) continue;
      return false;
    }
    return true;
  }
  return false;
}

function isSearchUrl(url: URL): boolean {
  if (url.pathname !== '/search') return false;
  const entries = [...url.searchParams];
  const [key, query] = entries[0] ?? [];
  return entries.length === 1 && key === 'q' && Boolean(
    query && query === query.trim() && query.length >= 2 && query.length <= 20 &&
    !/[\u0000-\u001f\u007f]/.test(query)
  );
}

function matchesBookUrl(url: URL): boolean {
  return isSourceUrl(url) && BOOK_PATH.test(url.pathname) &&
    (!url.search || url.search === '?lumitalk_preview=1');
}

function matchesChapterUrl(url: URL): boolean {
  return isSourceUrl(url) && CHAPTER_PATH.test(url.pathname) && !url.search;
}

function matchesChapterCatalogPageUrl(url: URL, bookUrl?: URL): boolean {
  if (!isSourceUrl(url) || url.search) return false;
  const match = BOOK_CATALOG_PAGE_PATH.exec(url.pathname);
  return Boolean(match && match[2] !== '1' && (!bookUrl ||
    (matchesBookUrl(bookUrl) && BOOK_PATH.exec(bookUrl.pathname)?.[1] === match[1])));
}

function resolveChapterCatalogPageUrl(bookUrl: URL, chapterIndex: number): URL | undefined {
  const path = BOOK_PATH.exec(bookUrl.pathname)?.[1];
  const page = Math.floor(chapterIndex / BOOK_CATALOG_PAGE_SIZE) + 1;
  if (!path || !matchesBookUrl(bookUrl) || page < 2 || page > 9999) return;
  return new URL(`/${path}/catalog-${page}`, ZAOBOOK_ORIGIN);
}

function attribute(attributes: string | undefined, name: string): string {
  return new RegExp(`(?:^|\\s)${name}\\s*=\\s*(["'])([\\s\\S]*?)\\1`, 'i').exec(attributes ?? '')?.[2] ?? '';
}

function textFromHtml(html: string): string {
  return decodeXmlEntities(html.replace(/<[^>]*>/g, '').replace(/&nbsp;/gi, ' '))
    .replace(/\u00a0/g, ' ');
}

function inlineText(html = ''): string {
  return textFromHtml(html).replace(/\s+/g, ' ').trim();
}

function hasClass(attributes: string | undefined, name: string): boolean {
  return attribute(attributes, 'class').split(/\s+/).includes(name);
}

function contentWithClass(html: string, tag: 'div' | 'p' | 'section' | 'span' | 'ul', name: string): string {
  const tags = new RegExp(`<(/?)${tag}\\b([^>]*)>`, 'gi');
  let start = -1;
  let depth = 0;
  for (const match of html.matchAll(tags)) {
    if (start < 0) {
      if (!match[1] && hasClass(match[2], name)) {
        start = match.index + match[0].length;
        depth = 1;
      }
    } else {
      depth += match[1] ? -1 : 1;
      if (depth === 0) return html.slice(start, match.index);
    }
  }
  return '';
}

function readLink(attributes: string | undefined, base: URL): URL | undefined {
  const href = decodeXmlEntities(attribute(attributes, 'href')).trim();
  if (!href || /[\\\r\n\t]|(?:^|\/)(?:\.|%2e){1,2}(?=[/?#]|$)/i.test(href)) return;
  try {
    return new URL(href, base);
  } catch {
    return undefined;
  }
}

function readMetadata(html: string, key: string): string {
  for (const match of html.matchAll(/<meta\b([^>]*)>/gi)) {
    if (attribute(match[1], 'property') === key) return inlineText(attribute(match[1], 'content'));
  }
  return '';
}

function buildBook(
  bookUrl: URL,
  title: string,
  author: string,
  description: string,
  category: { id: string; label: string; dimension: 'sunshine' },
): BookSourceBookItem {
  const bookPath = bookUrl.pathname.replace(/^\/|\/$/g, '');
  const bookKey = bookPath.replace('/', '-');
  const id = `zaobook-${bookKey}`;
  return {
    id,
    code: id,
    title: title.slice(0, 120),
    author: (author || '未知作者').slice(0, 80),
    categoryId: category.id,
    dimension: category.dimension,
    description: description.slice(0, 480),
    format: 'txt',
    path: `zaobook/${bookKey}.txt`,
    sizeBytes: 0,
    downloadUrl: bookUrl.href,
    coverUrl: `${ZAOBOOK_ORIGIN}/${bookPath}/cover.webp`,
    preview: { format: 'txt', sizeBytes: 0, url: `${bookUrl.href}?lumitalk_preview=1` },
  };
}

function parseSearchResults(html: string, url: URL): BookSourceCatalog {
  const searchPage = contentWithClass(html, 'section', 'search-page');
  const list = contentWithClass(searchPage, 'ul', 'search-results');
  const tip = inlineText(contentWithClass(searchPage, 'p', 'search-tip'));
  if (!list && !/^没有找到与.+相关的小说。?$/.test(tip)) {
    throw new Error('找书暂未返回可识别的搜索结果，请稍后再试。');
  }

  const books = new Map<string, BookSourceBookItem>();
  for (const [, row = ''] of list.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)) {
    const heading = row.match(/<h2\b[^>]*>\s*<a\b([^>]*)>([\s\S]*?)<\/a>\s*<\/h2>/i);
    const bookUrl = readLink(heading?.[1], url);
    const title = inlineText(heading?.[2]);
    if (!bookUrl || !matchesBookUrl(bookUrl) || bookUrl.search || !title) continue;

    const meta = inlineText(contentWithClass(row, 'p', 'meta'));
    const author = meta.match(/^作者[：:]\s*(.*?)(?=\s+分类[：:]|$)/)?.[1] ?? '';
    const genre = meta.match(/(?:^|\s)分类[：:]\s*(.+)$/)?.[1] ?? '';
    const book = buildBook(bookUrl, title, author, genre, SEARCH_CATEGORY);
    if (!books.has(book.id)) books.set(book.id, book);
  }
  if (list && !books.size) throw new Error('找书暂未返回可识别的作品链接，请稍后再试。');

  return {
    schemaVersion: 1,
    sourceName: SOURCE_NAME,
    updatedAt: new Date().toISOString(),
    basePath: ZAOBOOK_CATALOG_URL,
    categories: [SEARCH_CATEGORY],
    books: [...books.values()],
  };
}

function parseCatalog(html: string, url: URL): BookSourceCatalog {
  if (!matchesCatalogUrl(url)) throw new Error('找书的目录地址格式不正确。');
  if (isSearchUrl(url)) return parseSearchResults(html, url);

  const books: BookSourceBookItem[] = [];
  const seen = new Set<string>();
  const list = contentWithClass(html, 'ul', 'update-list');
  for (const [, row = ''] of list.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)) {
    const links = [...row.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)];
    const bookLink = links.find((link) => hasClass(link[1], 'book-name'));
    if (!bookLink) continue;
    const bookUrl = readLink(bookLink[1], url);
    if (!bookUrl || !matchesBookUrl(bookUrl) || bookUrl.search) continue;

    const title = inlineText(bookLink[2]);
    if (!title) continue;

    const author = inlineText(contentWithClass(row, 'span', 'author-name'));
    const genre = inlineText(contentWithClass(row, 'span', 'cat-label'));
    const chapterLink = links.find((link) => hasClass(link[1], 'chapter-name'));
    const latestChapter = chapterLink ? inlineText(chapterLink[2]) : '';
    const updated = inlineText(contentWithClass(row, 'span', 'update-date'));
    const description = [genre, latestChapter && `最新：${latestChapter}`, updated && `更新：${updated}`]
      .filter(Boolean).join(' · ');
    const book = buildBook(bookUrl, title, author, description, CATEGORY);
    if (seen.has(book.id)) continue;
    seen.add(book.id);
    books.push(book);
  }
  if (books.length === 0) throw new Error('找书的最近更新目录暂时未返回书籍。');

  const sectionPath = url.pathname.replace(/\/+$/, '');
  const page = Number(url.searchParams.get('page') ?? 1);
  let nextPageUrl: string | undefined;
  if (url.pathname === '/' && /href=["']\/latest["']/i.test(html)) {
    nextPageUrl = `${ZAOBOOK_ORIGIN}/latest`;
  } else if (sectionPath === '/latest') {
    nextPageUrl = `${ZAOBOOK_ORIGIN}/xuanhuan?page=1`;
  } else if (sectionPath in ZAOBOOK_SECTIONS && books.length >= 20 && page < 25) {
    nextPageUrl = `${ZAOBOOK_ORIGIN}${sectionPath}?page=${page + 1}`;
  }

  return {
    schemaVersion: 1,
    sourceName: SOURCE_NAME,
    updatedAt: new Date().toISOString(),
    basePath: ZAOBOOK_CATALOG_URL,
    searchUrlTemplate: ZAOBOOK_SEARCH_URL_TEMPLATE,
    categories: [nextPageUrl ? { ...CATEGORY, nextPageUrl } : CATEGORY],
    books,
    ...(nextPageUrl ? { nextPageUrl } : {}),
  };
}

function parseBook(html: string, url: URL) {
  const catalogPage = BOOK_CATALOG_PAGE_PATH.exec(url.pathname);
  const bookPath = url.pathname.match(BOOK_PATH)?.[1] ?? catalogPage?.[1];
  if ((!matchesBookUrl(url) && !matchesChapterCatalogPageUrl(url)) || !bookPath) {
    throw new Error('找书的作品地址格式不正确。');
  }
  const chapterOffset = (Number(catalogPage?.[2] ?? 1) - 1) * BOOK_CATALOG_PAGE_SIZE;

  const title = readMetadata(html, 'og:novel:book_name') ||
    inlineText(html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? '') || SOURCE_NAME;
  const author = readMetadata(html, 'og:novel:author') || '未知作者';
  const chapters: { id: string; title: string; url: string }[] = [];
  const seen = new Set<string>();
  const list = contentWithClass(html, 'ul', 'catalog-page-list');
  for (const [, attributes, rawTitle] of list.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const chapterUrl = readLink(attributes, url);
    if (!chapterUrl || !matchesChapterUrl(chapterUrl)) continue;
    const chapter = chapterUrl.pathname.match(CHAPTER_PATH);
    const id = chapter?.[2];
    const chapterTitle = inlineText(rawTitle);
    if (!id || chapter[1] !== bookPath || !chapterTitle || seen.has(id)) continue;
    seen.add(id);
    chapters.push({ id, title: chapterTitle.slice(0, 120), url: chapterUrl.href });
  }
  const latestUrl = readLink(` href="${readMetadata(html, 'og:novel:latest_chapter_url')}"`, url);
  const latestChapter = latestUrl && matchesChapterUrl(latestUrl) ? CHAPTER_PATH.exec(latestUrl.pathname) : null;
  const declaredTotal = latestChapter?.[1] === bookPath ? Number(latestChapter[2]) : undefined;
  if (declaredTotal === undefined && (chapters.length >= BOOK_CATALOG_PAGE_SIZE ||
    /<a\b[^>]*\brel=["']next["'][^>]*>/i.test(html))) {
    throw new Error('找书未返回完整的目录信息，请刷新后重试。');
  }
  if (catalogPage || declaredTotal !== undefined) {
    if (!chapters.length || chapters.some((chapter, index) => Number(chapter.id) !== chapterOffset + index + 1) ||
      (declaredTotal !== undefined && chapters.length !== Math.min(BOOK_CATALOG_PAGE_SIZE, declaredTotal - chapterOffset))) {
      throw new Error('找书的目录页与章节编号不一致，请刷新后重试。');
    }
  }
  return { title, author, chapters, chapterOffset, totalChapters: declaredTotal ?? chapterOffset + chapters.length };
}

function parseChapterBody(html: string): string {
  const content = contentWithClass(html, 'div', 'chapter-content');
  const withoutTitle = content
    .replace(/<h1\b[^>]*>[\s\S]*?<\/h1>/gi, '')
    .replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>|<\/(?:p|div)>/gi, '\n');
  return textFromHtml(withoutTitle).split(/\r?\n/).map((line) => line.trim()).filter(Boolean).join('\n\n');
}

export const zaobookWebnovelSource = {
  label: SOURCE_NAME,
  supportsChapterContinuation: true,
  searchUrlTemplate: ZAOBOOK_SEARCH_URL_TEMPLATE,
  matchesCatalogUrl,
  matchesBookUrl,
  matchesChapterUrl,
  matchesChapterCatalogPageUrl,
  resolveChapterCatalogPageUrl,
  parseCatalog,
  parseBook,
  parseChapterBody,
};
