import type { BookSourceBookItem, BookSourceCatalog } from '../../domain/types';
import { decodeXmlEntities } from './opdsParser';

const ORIGIN = 'https://www.bqquge.org';
export const BQQUGE_CATALOG_URL = `${ORIGIN}/`;
const SEARCH_TEMPLATE = `${ORIGIN}/so/{searchTerms}`;
const BOOK_PATH = /^\/([1-9]\d{0,11})$/;
const CHAPTER_PATH = /^\/([1-9]\d{0,11})\/([1-9]\d{0,11})(?:-([2-9]|[1-9]\d{1,2}))?$/;
const SERIALS_PATH = /^\/lianzai(?:\/([1-9]\d{0,3}))?$/;
const SEARCH_PATH = /^\/so\/([^/]{1,900})$/;
const CATEGORY_ID = 'bqquge-latest';

function cleanText(markup = ''): string {
  return decodeXmlEntities(markup.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
}

function isSiteUrl(url: URL): boolean {
  return url.origin === ORIGIN && !url.username && !url.password && !url.hash;
}

function resolveLink(raw: string | undefined, base: URL): URL | null {
  if (!raw) return null;
  const link = decodeXmlEntities(raw).trim();
  if (/[\\\u0000-\u001f]|(?:^|\/)(?:\.|%2e){1,2}(?=[/?#]|$)/i.test(link)) return null;
  try {
    const target = new URL(link, base);
    return isSiteUrl(target) ? target : null;
  } catch {
    return null;
  }
}

function getAttribute(attributes: string, name: 'href' | 'src'): string | undefined {
  return attributes.match(new RegExp(`\\s${name}\\s*=\\s*(["'])(.*?)\\1`, 'i'))?.[2];
}

function searchKeyword(path: string): string | null {
  const encoded = path.match(SEARCH_PATH)?.[1];
  if (!encoded) return null;
  try {
    const keyword = decodeURIComponent(encoded).trim();
    return keyword.length > 0 && keyword.length <= 100 && !/[\/\\\u0000-\u001f]/.test(keyword)
      ? keyword
      : null;
  } catch {
    return null;
  }
}

function matchesCatalogUrl(url: URL): boolean {
  return isSiteUrl(url) && !url.search &&
    (url.pathname === '/' || SERIALS_PATH.test(url.pathname) || Boolean(searchKeyword(url.pathname)));
}

function matchesBookUrl(url: URL): boolean {
  return isSiteUrl(url) && BOOK_PATH.test(url.pathname) &&
    (!url.search || url.search === '?lumitalk_preview=1');
}

function matchesChapterUrl(url: URL): boolean {
  return isSiteUrl(url) && !url.search && CHAPTER_PATH.test(url.pathname);
}

function parseCatalog(html: string, url: URL): BookSourceCatalog {
  if (!matchesCatalogUrl(url)) throw new Error('笔趣阁目录地址格式不正确。');
  const keyword = searchKeyword(url.pathname);
  const latestSection = url.pathname === '/' ? html.search(/<h2\b[^>]*>\s*<a\b[^>]*>\s*最新更新\s*<\/a>/i) : -1;
  const sourceMarkup = latestSection >= 0 ? html.slice(latestSection) : html;
  const books = new Map<string, BookSourceBookItem>();
  for (const [, card = ''] of sourceMarkup.matchAll(/<div\b[^>]*\bclass=["']item["'][^>]*>([\s\S]*?)(?=<div\b[^>]*\bclass=["']item["']|$)/gi)) {
    const heading = card.match(/<h3\b[^>]*>\s*(?:<b\b[^>]*>[\s\S]*?<\/b>\s*)?<a\b([^>]*)>([\s\S]*?)<\/a>/i);
    const bookUrl = resolveLink(getAttribute(heading?.[1] ?? '', 'href'), url);
    const id = bookUrl?.pathname.match(BOOK_PATH)?.[1];
    const title = cleanText(heading?.[2]);
    if (!bookUrl || !id || !title || bookUrl.search || books.has(id)) continue;

    const author = cleanText(
      card.match(/<a\b[^>]*\bhref=["']\/zuozhe\/[^"']+["'][^>]*>([\s\S]*?)<\/a>/i)?.[1] ??
      card.match(/<\/h3>\s*<p\b[^>]*>[\s\S]*?<\/p>\s*<p\b[^>]*>([\s\S]*?)<\/p>/i)?.[1]
    ).replace(/^作者\s*[:：]\s*/, '') || '未知作者';
    const genre = cleanText(card.match(/<span\b[^>]*>[^<]*<\/span>\s*<span\b[^>]*>([^<]+)<\/span>/i)?.[1]);
    const latest = card.match(/<li\b[^>]*>\s*<i\b[^>]*>([^<]+)<\/i>\s*<a\b[^>]*>([\s\S]*?)<\/a>/i);
    const cover = resolveLink(getAttribute(card.match(/<img\b([^>]*)>/i)?.[1] ?? '', 'src'), url);
    const recordId = `bqquge-${id}`;
    books.set(id, {
      id: recordId,
      code: recordId,
      title: title.slice(0, 120),
      author: author.slice(0, 80),
      categoryId: CATEGORY_ID,
      dimension: 'sunshine',
      description: [genre, cleanText(latest?.[2]), cleanText(latest?.[1])].filter(Boolean).join(' · ').slice(0, 480),
      format: 'txt',
      path: `bqquge/${id}.txt`,
      sizeBytes: 0,
      downloadUrl: bookUrl.href,
      preview: { format: 'txt', url: `${bookUrl.href}?lumitalk_preview=1`, sizeBytes: 0 },
      ...(cover?.pathname.startsWith('/files/cover/') && !cover.search ? { coverUrl: cover.href } : {}),
    });
  }

  if (!books.size && (!keyword || !/<h2\b[^>]*>\s*搜索\s*[:：]/i.test(html))) {
    throw new Error('笔趣阁暂未返回可识别的书目。');
  }
  const serials = url.pathname.match(SERIALS_PATH);
  const page = serials ? Number(serials[1] ?? 1) : null;
  let nextPageUrl: string | undefined;
  if (url.pathname === '/' && /href=["']\/lianzai["']/i.test(html)) {
    nextPageUrl = `${ORIGIN}/lianzai`;
  } else if (page !== null) {
    for (const [, attributes = ''] of html.matchAll(/<a\b([^>]*)>/gi)) {
      const next = resolveLink(getAttribute(attributes, 'href'), url);
      if (next && !next.search && Number(next.pathname.match(SERIALS_PATH)?.[1]) === page + 1) {
        nextPageUrl = next.href;
        break;
      }
    }
  }

  return {
    schemaVersion: 1,
    sourceName: '笔趣阁',
    updatedAt: new Date().toISOString(),
    basePath: BQQUGE_CATALOG_URL,
    categories: [{ id: CATEGORY_ID, label: keyword ? '搜索结果' : '最近更新', dimension: 'sunshine' }],
    books: [...books.values()],
    searchUrlTemplate: SEARCH_TEMPLATE,
    ...(nextPageUrl ? { nextPageUrl } : {}),
  };
}

function parseBook(html: string, url: URL) {
  const bookId = url.pathname.match(BOOK_PATH)?.[1];
  if (!matchesBookUrl(url) || !bookId) throw new Error('笔趣阁小说地址格式不正确。');
  const title = cleanText(html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1]) || '笔趣阁';
  const author = (cleanText(html.match(/<a\b[^>]*\bhref=["']\/zuozhe\/[^"']+["'][^>]*>([\s\S]*?)<\/a>/i)?.[1])
    .replace(/^作者\s*[:：]\s*/, '') || '未知作者');
  const toc = html.match(/<div\b[^>]*\bid=["']list["'][^>]*>([\s\S]*?)<\/div>/i)?.[1] ?? '';
  const chapters = new Map<string, { id: string; title: string; url: string }>();
  for (const [, attributes = '', markup] of toc.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const chapterUrl = resolveLink(getAttribute(attributes, 'href'), url);
    if (!chapterUrl || !matchesChapterUrl(chapterUrl)) continue;
    const match = chapterUrl.pathname.match(CHAPTER_PATH);
    const chapterId = match?.[2];
    const chapterTitle = cleanText(markup);
    if (match?.[1] !== bookId || match[3] || !chapterId || !chapterTitle || chapters.has(chapterId)) continue;
    chapters.set(chapterId, { id: chapterId, title: chapterTitle, url: chapterUrl.href });
  }
  const directory = [...chapters.values()];
  const newest = html.match(/<div\b[^>]*\bclass=["']newest["'][^>]*>\s*<h3\b[^>]*>\s*<a\b([^>]*)>/i);
  const latestUrl = resolveLink(getAttribute(newest?.[1] ?? '', 'href'), url);
  if (latestUrl && matchesChapterUrl(latestUrl) && latestUrl.href !== directory.at(-1)?.url) {
    throw new Error('笔趣阁的正文目录与原站最新章节不一致，请刷新后重试。');
  }
  return { title, author, chapters: directory };
}

function extractDivInnerHtml(html: string, openTagPattern: RegExp): string {
  const openMatch = openTagPattern.exec(html);
  if (!openMatch) return '';
  const start = openMatch.index + openMatch[0].length;
  const tagPattern = /<\/?div\b[^>]*>/gi;
  tagPattern.lastIndex = start;
  let depth = 1;
  let match: RegExpExecArray | null;
  while ((match = tagPattern.exec(html)) !== null) {
    if (match[0].startsWith('</')) {
      depth -= 1;
      if (depth === 0) return html.slice(start, match.index);
    } else if (!match[0].endsWith('/>')) {
      depth += 1;
    }
  }
  return html.slice(start);
}

function isBqqugeBoilerplate(line: string): boolean {
  return /^(?:本小?章未完|请点击下一页|点击下一页继续阅读|请记住本书首发域名|手机版阅读网址|最新网址|笔趣阁|推荐阅读)/.test(line);
}

function parseChapterBody(html: string): string {
  const rawBody = extractDivInnerHtml(html, /<div\b[^>]*\bclass=["'][^"']*\bcon\b[^"']*["'][^>]*>/i);
  if (!rawBody) return '';
  const body = rawBody.replace(/<(?:script|style|noscript|ins)\b[^>]*>[\s\S]*?<\/(?:script|style|noscript|ins)>/gi, '');
  const fromParagraphs = [...body.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)]
    .map(([, paragraph]) => cleanText(paragraph))
    .filter((paragraph) => paragraph && !isBqqugeBoilerplate(paragraph));
  if (fromParagraphs.length > 0) return fromParagraphs.join('\n\n');
  return body
    .split(/<br\s*\/?>|<\/(?:p|div)>/gi)
    .map((segment) => cleanText(segment))
    .filter((segment) => segment && !isBqqugeBoilerplate(segment))
    .join('\n\n');
}

function parseNextChapterPageUrl(html: string, url: URL): URL | undefined {
  const chapter = matchesChapterUrl(url) ? url.pathname.match(CHAPTER_PATH) : null;
  if (!chapter) return;
  const nextPath = `/${chapter[1]}/${chapter[2]}-${Number(chapter[3] ?? 1) + 1}`;
  const navigation = html.match(/<div\b[^>]*\bclass=["']prenext["'][^>]*>([\s\S]*?)<\/div>/i)?.[1] ?? '';
  for (const [, attributes = ''] of navigation.matchAll(/<a\b([^>]*)>/gi)) {
    const link = resolveLink(getAttribute(attributes, 'href'), url);
    if (link && matchesChapterUrl(link) && link.pathname === nextPath) return link;
  }
}

function hasReadableDirectory(html: string, url: URL): boolean {
  try {
    return parseBook(html, url).chapters.length > 0;
  } catch {
    return false;
  }
}

export const bqqugeWebnovelSource = {
  label: '笔趣阁',
  supportsChapterContinuation: true,
  searchUrlTemplate: SEARCH_TEMPLATE,
  matchesCatalogUrl,
  matchesBookUrl,
  matchesChapterUrl,
  getCatalogBookVerifier: (catalogUrl: URL) => searchKeyword(catalogUrl.pathname) ? hasReadableDirectory : undefined,
  parseCatalog,
  parseBook,
  parseChapterBody,
  parseNextChapterPageUrl,
};
