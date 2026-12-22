import type { BookSourceBookItem, BookSourceCatalog } from '../../domain/types';
import { decodeXmlEntities } from './opdsParser';

const ORIGIN = 'https://m.shuhaige.net';
const IMAGE_ORIGIN = 'https://img.shuhaige.net';
export const SHUHAI_CATALOG_URL = `${ORIGIN}/lastupdate/`;
const LABEL = '书海阁小说网';
const CATALOG_PATH = /^\/lastupdate\/(?:(\d{1,4})\.html)?$/;
const BOOK_PATH = /^\/([1-9]\d{0,11})\/$/;
const BOOK_CATALOG_PAGE_PATH = /^\/([1-9]\d{0,11})_([2-9]|[1-9]\d{1,3})\/$/;
const CHAPTER_PATH = /^\/([1-9]\d{0,11})\/([1-9]\d{0,11})(?:_([2-9]|[1-9]\d))?\.html$/;
const BOOK_CATALOG_PAGE_SIZE = 50;
const CATEGORY = { id: 'shuhai-updated', label: '最近更新', dimension: 'sunshine' } as const;

function isPublicUrl(url: URL): boolean {
  return url.origin === ORIGIN && !url.username && !url.password && !url.hash;
}

function matchesCatalogUrl(url: URL): boolean {
  return isPublicUrl(url) && !url.search && CATALOG_PATH.test(url.pathname);
}

function matchesBookUrl(url: URL): boolean {
  return isPublicUrl(url) && BOOK_PATH.test(url.pathname) &&
    (!url.search || url.search === '?lumitalk_preview=1');
}

function matchesChapterUrl(url: URL): boolean {
  return isPublicUrl(url) && !url.search && CHAPTER_PATH.test(url.pathname);
}

function matchesChapterCatalogPageUrl(url: URL, bookUrl?: URL): boolean {
  const match = BOOK_CATALOG_PAGE_PATH.exec(url.pathname);
  return Boolean(isPublicUrl(url) && !url.search && match &&
    (!bookUrl || (matchesBookUrl(bookUrl) && BOOK_PATH.exec(bookUrl.pathname)?.[1] === match[1])));
}

function resolveChapterCatalogPageUrl(bookUrl: URL, index: number): URL | undefined {
  const id = BOOK_PATH.exec(bookUrl.pathname)?.[1];
  const page = Math.floor(index / BOOK_CATALOG_PAGE_SIZE) + 1;
  if (id && matchesBookUrl(bookUrl) && page >= 2 && page <= 9999) return new URL(`/${id}_${page}/`, ORIGIN);
}

function textFromHtml(html = ''): string {
  return decodeXmlEntities(html.replace(/<[^>]+>/g, '').replace(/&nbsp;/gi, ' '))
    .replace(/\s+/g, ' ').trim();
}

function resolveLink(raw: string | undefined, base: URL): URL | undefined {
  if (!raw) return;
  const value = decodeXmlEntities(raw).trim();
  if (/[\\\u0000-\u001f]|(?:^|\/)(?:\.|%2e){1,2}(?=[/?#]|$)/i.test(value)) return;
  try {
    return new URL(value, base);
  } catch {
    return undefined;
  }
}

function readAuthor(html: string): string {
  return textFromHtml(html.match(/<a\b[^>]*\bhref=["']\/author\/[^"']+\/["'][^>]*>([\s\S]*?)<\/a>/i)?.[1]) || '未知作者';
}

function parseCatalog(html: string, url: URL): BookSourceCatalog {
  if (!matchesCatalogUrl(url)) throw new Error('书海阁最近更新目录地址格式不正确。');
  const books = new Map<string, BookSourceBookItem>();

  for (const [, row = ''] of html.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)) {
    const heading = row.match(/<p\b[^>]*\bclass=["']bookname["'][^>]*>\s*<a\b[^>]*\bhref=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i);
    const bookUrl = resolveLink(heading?.[1], url);
    if (!bookUrl || !matchesBookUrl(bookUrl) || bookUrl.search) continue;
    const bookId = bookUrl.pathname.match(BOOK_PATH)?.[1];
    const title = textFromHtml(heading?.[2]);
    if (!bookId || !title || books.has(bookId)) continue;

    const latest = textFromHtml(row.match(/<a\b[^>]*\bhref=["']\/\d+\/\d+\.html["'][^>]*>([\s\S]*?)<\/a>/i)?.[1]);
    const description = textFromHtml(row.match(/<p\b[^>]*\bclass=["']intro["'][^>]*>([\s\S]*?)<\/p>/i)?.[1]);
    const cover = resolveLink(row.match(/<img\b[^>]*?\s+src=["']([^"']+)["']/i)?.[1], url);
    const coverUrl = cover?.origin === IMAGE_ORIGIN && !cover.username && !cover.password && !cover.search &&
      !cover.hash && cover.pathname.startsWith(bookUrl.pathname) && /\.(?:jpe?g|png|webp)$/i.test(cover.pathname)
      ? cover.href : undefined;
    const id = `shuhai-${bookId}`;
    books.set(bookId, {
      id,
      code: id,
      title: title.slice(0, 120),
      author: readAuthor(row).slice(0, 80),
      categoryId: CATEGORY.id,
      dimension: CATEGORY.dimension,
      description: [latest && `最新：${latest}`, description].filter(Boolean).join(' · ').slice(0, 480),
      format: 'txt',
      path: `shuhai/${bookId}.txt`,
      sizeBytes: 0,
      downloadUrl: bookUrl.href,
      preview: { format: 'txt', sizeBytes: 0, url: `${bookUrl.href}?lumitalk_preview=1` },
      ...(coverUrl ? { coverUrl } : {}),
    });
  }
  if (!books.size) throw new Error('书海阁近期更新目录暂未返回书籍。');

  const page = Number(url.pathname.match(CATALOG_PATH)?.[1] ?? 1);
  const nextPath = `/lastupdate/${page + 1}.html`;
  const hasNext = [...html.matchAll(/<a\b[^>]*\bhref=["']([^"']+)["']/gi)].some((match) => {
    const next = resolveLink(match[1], url);
    return next && matchesCatalogUrl(next) && next.pathname === nextPath;
  });
  return {
    schemaVersion: 1,
    sourceName: LABEL,
    updatedAt: new Date().toISOString(),
    basePath: `${ORIGIN}/`,
    categories: [CATEGORY],
    books: [...books.values()],
    ...(hasNext ? { nextPageUrl: `${ORIGIN}${nextPath}` } : {}),
  };
}

function parseBook(html: string, url: URL) {
  const page = BOOK_CATALOG_PAGE_PATH.exec(url.pathname);
  const bookId = BOOK_PATH.exec(url.pathname)?.[1] ?? page?.[1];
  if (!bookId || (!matchesBookUrl(url) && !matchesChapterCatalogPageUrl(url))) {
    throw new Error('书海阁章节目录地址格式不正确。');
  }
  const title = textFromHtml(html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1]).replace(/\s+列表$/, '');
  const read = html.match(/<ul\b[^>]*\bclass=["'][^"']*\bread\b[^"']*["'][^>]*>([\s\S]*?)<\/ul>/i)?.[1] ?? '';
  const chapters = new Map<string, { id: string; title: string; url: string }>();
  for (const [, href, heading] of read.matchAll(/<a\b[^>]*\bhref=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const chapterUrl = resolveLink(href, url);
    if (!chapterUrl || !matchesChapterUrl(chapterUrl)) continue;
    const match = chapterUrl.pathname.match(CHAPTER_PATH);
    const id = match?.[2];
    const chapterTitle = textFromHtml(heading);
    if (match?.[1] !== bookId || !id || match[3] || chapters.has(id) || !chapterTitle) continue;
    chapters.set(id, { id, title: chapterTitle.slice(0, 120), url: chapterUrl.href });
  }
  const pageNumber = Number(page?.[2] ?? 1);
  const chapterOffset = (pageNumber - 1) * BOOK_CATALOG_PAGE_SIZE;
  let lastPageNumber = pageNumber;
  let lastChapterCatalogUrl: string | undefined;
  for (const [, target] of html.matchAll(/<option\b[^>]*\bvalue=["']([^"']+)["']/gi)) {
    const candidate = resolveLink(target, url);
    const entry = candidate && BOOK_CATALOG_PAGE_PATH.exec(candidate.pathname);
    if (!candidate || !entry || candidate.search || entry[1] !== bookId) continue;
    const candidatePage = Number(entry[2]);
    if (candidatePage > lastPageNumber) {
      lastPageNumber = candidatePage;
      lastChapterCatalogUrl = candidate.href;
    }
  }
  if (lastChapterCatalogUrl && chapters.size !== BOOK_CATALOG_PAGE_SIZE) {
    throw new Error('书海阁目录页缺少部分章节，请刷新后重试。');
  }
  return {
    title: title || LABEL, author: readAuthor(html), chapters: [...chapters.values()], chapterOffset,
    ...(lastChapterCatalogUrl ? { lastChapterCatalogUrl } : { totalChapters: chapterOffset + chapters.size }),
  };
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

function isShuhaiBoilerplate(line: string): boolean {
  return /^(?:本小?章.*下一页|喜欢.{0,200}请大家收藏|请大家收藏|书海阁小说网更新速度|小主，这个章节后面还有哦|请点击下一页继续阅读|这章没有结束)/.test(line);
}

function parseChapterBody(html: string): string {
  const rawContent = extractDivInnerHtml(html, /<div\b[^>]*\bclass=["'][^"']*\bcontent\b[^"']*["'][^>]*>/i);
  if (!rawContent) return '';
  const content = rawContent
    .replace(/<(?:script|style|noscript|ins)\b[^>]*>[\s\S]*?<\/(?:script|style|noscript|ins)>/gi, '')
    .replace(/<a\b[^>]*>[\s\S]*?<\/a>/gi, (anchor) => (/(?:下一页|下一章|上一页|目录|报错|书签|收藏)/.test(anchor) ? '' : anchor));
  const fromParagraphs = [...content.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)]
    .map((paragraph) => textFromHtml(paragraph[1]))
    .filter((paragraph) => paragraph && !isShuhaiBoilerplate(paragraph));
  if (fromParagraphs.length > 0) return fromParagraphs.join('\n\n');
  return content
    .split(/<br\s*\/?>|<\/?p\b[^>]*>|<\/div>/gi)
    .map((segment) => textFromHtml(segment))
    .filter((segment) => segment && !isShuhaiBoilerplate(segment))
    .join('\n\n');
}

function parseNextChapterPageUrl(html: string, url: URL): URL | undefined {
  if (!matchesChapterUrl(url)) return;
  const chapter = url.pathname.match(CHAPTER_PATH);
  if (!chapter) return;
  const page = Number(chapter[3] ?? 1);
  const nextPath = `/${chapter[1]}/${chapter[2]}_${page + 1}.html`;
  for (const [, href] of html.matchAll(/<a\b[^>]*\bhref=["']([^"']+)["']/gi)) {
    const next = resolveLink(href, url);
    if (next && matchesChapterUrl(next) && next.pathname === nextPath) return next;
  }
}

export const shuhaiWebnovelSource = {
  label: LABEL,
  supportsChapterContinuation: true,
  matchesCatalogUrl,
  matchesBookUrl,
  matchesChapterUrl,
  matchesChapterCatalogPageUrl,
  resolveChapterCatalogPageUrl,
  parseCatalog,
  parseBook,
  parseChapterBody,
  parseNextChapterPageUrl,
};
