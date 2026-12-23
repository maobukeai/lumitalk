import type { BookSourceBookItem, BookSourceCatalog } from '../../domain/types';
import { decodeXmlEntities } from './opdsParser';

const ORIGIN = 'https://kxgxs.com';
export const KAIXINGUO_CATALOG_URL = `${ORIGIN}/index.php/library/updates`;
export const KAIXINGUO_BOOKS_CATALOG_URL = `${ORIGIN}/index.php/library/books`;
export const KAIXINGUO_SEARCH_URL_TEMPLATE = `${ORIGIN}/index.php/library/books?q={searchTerms}`;

const CATALOG_PATH = /^\/index\.php\/library\/updates(?:\/([1-9]\d{0,3}))?$/;
const BOOKS_PATH = /^\/index\.php\/library\/books(?:\/0\/([1-9]\d{0,3}))?$/;
const INFO_PATH = /^\/index\.php\/book\/info\/(\d{1,12})$/;
const BOOK_PATH = /^\/index\.php\/book\/catalog\/(\d{1,12})$/;
const CHAPTER_PATH = /^\/index\.php\/book\/read\/(\d{1,12})\/(\d{1,12})$/;
const CATEGORY_ID = 'kaixinguo-latest';

function cleanText(markup = ''): string {
  return decodeXmlEntities(markup.replace(/<[^>]+>/g, ''))
    .replace(/\s+/g, ' ')
    .trim();
}

function isSiteUrl(url: URL): boolean {
  return url.origin === ORIGIN && !url.username && !url.password && !url.hash;
}

function resolveLink(raw: string | undefined, base: URL): URL | null {
  if (!raw) return null;
  const link = decodeXmlEntities(raw).trim();
  if (/[\\\u0000-\u001f]|(?:^|\/)(?:\.|%2e){1,2}(?=[/?#]|$)/i.test(link)) return null;
  try {
    const url = new URL(link, base);
    return isSiteUrl(url) ? url : null;
  } catch {
    return null;
  }
}

function readAttribute(attributes: string, name: 'href' | 'src' | 'rel'): string | undefined {
  return attributes.match(new RegExp(`\\s${name}\\s*=\\s*["']([^"']+)["']`, 'i'))?.[1];
}

function matchesCatalogUrl(url: URL): boolean {
  if (!isSiteUrl(url)) return false;
  if (!url.search && CATALOG_PATH.test(url.pathname)) return true;
  if (BOOKS_PATH.test(url.pathname)) {
    for (const [key, value] of url.searchParams) {
      if (url.searchParams.getAll(key).length !== 1) return false;
      if ((key === 'key' || key === 'q') && value.trim().length > 0 && value.length <= 80) continue;
      if (key === 'sort' && /^(?:new|popular|words)$/.test(value)) continue;
      if (key === 'progress' && /^(?:all|ongoing|completed)$/.test(value)) continue;
      if (key === 'theme' && value.length <= 40) continue;
      if (key === 'page' && /^[1-9]\d{0,3}$/.test(value)) continue;
      return false;
    }
    return true;
  }
  return false;
}

function matchesBookUrl(url: URL): boolean {
  return isSiteUrl(url) && BOOK_PATH.test(url.pathname) &&
    (!url.search || url.search === '?lumitalk_preview=1');
}

function matchesChapterUrl(url: URL): boolean {
  return isSiteUrl(url) && !url.search && CHAPTER_PATH.test(url.pathname);
}

function parseCatalog(html: string, url: URL): BookSourceCatalog {
  if (!matchesCatalogUrl(url)) throw new Error('开心果小说更新目录地址格式不正确。');
  const isBooksPage = BOOKS_PATH.test(url.pathname);
  const isSearch = isBooksPage && Boolean((url.searchParams.get('q') ?? url.searchParams.get('key'))?.trim());
  const activeCatId = isSearch ? 'kaixinguo-search' : isBooksPage ? 'kaixinguo-books' : CATEGORY_ID;
  const activeCatLabel = isSearch ? '全站搜索' : isBooksPage ? '全站书库' : '最近更新';
  const books = new Map<string, BookSourceBookItem>();
  let latestPublishedAt = '';

  for (const [, card] of html.matchAll(/<article\b[^>]*\bclass=["'][^"']*\b(?:update-book-card|book-card)\b[^"']*["'][^>]*>([\s\S]*?)<\/article>/gi)) {
    const heading = card?.match(/<h3\b[^>]*>\s*<a\b([^>]*)>([\s\S]*?)<\/a>\s*<\/h3>/i);
    if (!heading) continue;
    const infoLink = resolveLink(readAttribute(heading[1] ?? '', 'href'), url);
    const bookId = infoLink && !infoLink.search ? infoLink.pathname.match(INFO_PATH)?.[1] : undefined;
    const title = cleanText(heading[2]);
    if (!bookId || !title || books.has(bookId)) continue;

    const author = cleanText(card?.match(/<p\b[^>]*\bclass=["'][^"']*\bauthor\b[^"']*["'][^>]*>([\s\S]*?)<\/p>/i)?.[1]) || '未知作者';
    const genre = cleanText(card?.match(/<span\b[^>]*\bclass=["'][^"']*\bcategory\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/i)?.[1]);
    const chapter = cleanText(card?.match(/<div\b[^>]*\bclass=["'][^"']*\blatest-chapter-block\b[^"']*["'][^>]*>[\s\S]*?<a\b[^>]*>([\s\S]*?)<\/a>/i)?.[1]);
    const updated = card?.match(/<time\b[^>]*\bdatetime=["'](\d{4}-\d{2}-\d{2}T\d{2}:\d{2})["']/i)?.[1];
    if (updated && updated > latestPublishedAt) latestPublishedAt = updated;

    const cover = resolveLink(readAttribute(card?.match(/<img\b([^>]*)>/i)?.[1] ?? '', 'src'), url);
    const bookUrl = `${ORIGIN}/index.php/book/catalog/${bookId}`;
    books.set(bookId, {
      id: `kaixinguo-${bookId}`,
      code: `kaixinguo-${bookId}`,
      title: title.slice(0, 200),
      author: author.slice(0, 160),
      categoryId: activeCatId,
      dimension: 'charm',
      description: [genre, chapter ? `最新：${chapter}` : '', updated ? `更新：${updated.replace('T', ' ')}` : '']
        .filter(Boolean).join(' · ').slice(0, 480),
      format: 'txt',
      path: `kaixinguo/${bookId}.txt`,
      sizeBytes: 0,
      downloadUrl: bookUrl,
      preview: { format: 'txt', url: `${bookUrl}?lumitalk_preview=1`, sizeBytes: 0 },
      ...(cover?.pathname.startsWith('/uploads/novel-covers/') && !cover.search ? { coverUrl: cover.href } : {}),
    });
  }

  if (!books.size && !isSearch) throw new Error('开心果小说目录暂未解析出可用书目。');

  const page = Number(
    (isBooksPage ? url.pathname.match(BOOKS_PATH)?.[1] : url.pathname.match(CATALOG_PATH)?.[1]) ??
    url.searchParams.get('page') ??
    1
  );
  let nextPageUrl: string | undefined;
  for (const [, attributes] of html.matchAll(/<a\b([^>]*)>/gi)) {
    if (readAttribute(attributes ?? '', 'rel') !== 'next') continue;
    const next = resolveLink(readAttribute(attributes ?? '', 'href'), url);
    if (!next || !matchesCatalogUrl(next)) continue;
    const nextPage = Number(
      (BOOKS_PATH.test(next.pathname) ? next.pathname.match(BOOKS_PATH)?.[1] : next.pathname.match(CATALOG_PATH)?.[1]) ??
      next.searchParams.get('page') ??
      0
    );
    if (nextPage === page + 1) {
      nextPageUrl = next.href;
      break;
    }
  }

  return {
    schemaVersion: 1,
    sourceName: '开心果小说',
    updatedAt: latestPublishedAt ? `${latestPublishedAt}:00+08:00` : new Date().toISOString(),
    basePath: `${ORIGIN}/`,
    categories: [{ id: activeCatId, label: activeCatLabel, dimension: 'charm', ...(nextPageUrl ? { nextPageUrl } : {}) }],
    books: [...books.values()],
    ...(nextPageUrl ? { nextPageUrl } : {}),
    searchUrlTemplate: KAIXINGUO_SEARCH_URL_TEMPLATE,
  };
}

function parseBook(html: string, url: URL) {
  if (!matchesBookUrl(url)) throw new Error('开心果小说章节目录地址格式不正确。');
  const bookId = url.pathname.match(BOOK_PATH)?.[1];
  const title = cleanText(html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1]) || '开心果小说';
  const chapters = new Map<string, { id: string; title: string; url: string }>();

  for (const [, list] of html.matchAll(/<ol\b[^>]*\bclass=["'][^"']*\bchapter-list\b[^"']*["'][^>]*>([\s\S]*?)<\/ol>/gi)) {
    for (const [, attributes, label] of (list ?? '').matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
      const link = resolveLink(readAttribute(attributes ?? '', 'href'), url);
      if (!link || !matchesChapterUrl(link)) continue;
      const match = link.pathname.match(CHAPTER_PATH);
      const chapterId = match?.[2];
      if (match?.[1] !== bookId || !chapterId || chapters.has(chapterId)) continue;
      const chapterTitle = cleanText(label?.match(/<b\b[^>]*>([\s\S]*?)<\/b>/i)?.[1] ?? label);
      if (chapterTitle) chapters.set(chapterId, { id: chapterId, title: chapterTitle, url: link.href });
    }
  }

  return { title, author: '未知作者', chapters: [...chapters.values()] };
}

function parseChapterBody(html: string): string {
  const body = html.match(
    /<div\b[^>]*\bclass=["'][^"']*\bchapter-content\b[^"']*["'][^>]*>([\s\S]*?)<\/div>\s*<footer\b[^>]*\bclass=["'][^"']*\bchapter-nav\b[^"']*["']/i
  )?.[1];
  if (!body) return '';

  return body.replace(/<(script|style|figure)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .split(/<br\s*\/?>|<\/p>/gi)
    .map(cleanText)
    .filter(Boolean)
    .join('\n\n');
}

function resolveFetchUrl(url: URL): string {
  if (!BOOKS_PATH.test(url.pathname) || !url.searchParams.has('q')) {
    return url.toString();
  }
  const upstream = new URL(url.toString());
  const q = upstream.searchParams.get('q') ?? '';
  upstream.searchParams.delete('q');
  upstream.searchParams.set('key', q);
  return upstream.toString();
}

export const kaixinguoWebnovelSource = {
  label: '开心果小说',
  supportsChapterContinuation: true,
  searchUrlTemplate: KAIXINGUO_SEARCH_URL_TEMPLATE,
  resolveFetchUrl,
  matchesCatalogUrl,
  matchesBookUrl,
  matchesChapterUrl,
  parseCatalog,
  parseBook,
  parseChapterBody,
};
