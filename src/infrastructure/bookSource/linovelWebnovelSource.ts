import type { BookSourceBookItem, BookSourceCatalog } from '../../domain/types';
import { decodeXmlEntities } from './opdsParser';

const ORIGIN = 'https://www.linovel.net';
const COVER_ORIGIN = 'https://rin.linovel.net';
export const LINOVEL_CATALOG_URL = `${ORIGIN}/cat/-1.html`;
const SEARCH_TEMPLATE = `${ORIGIN}/search/?kw={searchTerms}`;
const CAT_PATH = /^\/cat\/(-1|[1-9]\d{0,3})\.html$/;
const SEARCH_PATH = /^\/search\/?$/;
const BOOK_PATH = /^\/book\/([1-9]\d{0,10})\.html$/;
const CHAPTER_PATH = /^\/book\/([1-9]\d{0,10})\/([1-9]\d{0,10})\.html$/;
const CATEGORY = { id: 'linovel-all', label: '轻小说', dimension: 'expression' } as const;
const SEARCH_CATEGORY = { id: 'linovel-search', label: '搜索结果', dimension: 'expression' } as const;

function cleanText(html = ''): string {
  return decodeXmlEntities(html.replace(/<[^>]+>/g, '').replace(/&nbsp;/gi, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function isSiteUrl(url: URL): boolean {
  return url.origin === ORIGIN && !url.username && !url.password && !url.hash;
}

function resolveLink(raw: string | undefined, base: URL): URL | undefined {
  if (!raw) return undefined;
  const trimmed = decodeXmlEntities(raw).trim();
  if (/[\\\u0000-\u001f]|(?:^|\/)(?:\.|%2e){1,2}(?=[/?#]|$)/i.test(trimmed)) return undefined;
  try {
    return new URL(trimmed, base);
  } catch {
    return undefined;
  }
}

function sanitizeCover(raw: string | undefined, base: URL): string | undefined {
  const cover = resolveLink(raw, base);
  if (!cover || cover.origin !== COVER_ORIGIN || cover.username || cover.password || cover.hash) {
    return undefined;
  }
  return cover.href;
}

function matchesCatalogUrl(url: URL): boolean {
  if (!isSiteUrl(url)) return false;
  if (CAT_PATH.test(url.pathname)) {
    for (const [key, value] of url.searchParams) {
      if (url.searchParams.getAll(key).length !== 1) return false;
      if (key === 'page' && /^[1-9]\d{0,3}$/.test(value)) continue;
      if (key === 'sort' && /^[a-z_]{1,20}$/i.test(value)) continue;
      return false;
    }
    return true;
  }
  if (SEARCH_PATH.test(url.pathname)) {
    const entries = [...url.searchParams];
    if (entries.length < 1 || entries.length > 2) return false;
    const kw = url.searchParams.get('kw') ?? '';
    if (!kw.trim() || kw.length > 100 || /[\u0000-\u001f\u007f]/.test(kw)) return false;
    for (const [key, value] of url.searchParams) {
      if (url.searchParams.getAll(key).length !== 1) return false;
      if (key === 'kw') continue;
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
  if (!matchesCatalogUrl(url)) throw new Error('轻之文库目录地址格式不正确。');
  const isSearch = SEARCH_PATH.test(url.pathname);
  const category = isSearch ? SEARCH_CATEGORY : CATEGORY;
  const books = new Map<string, BookSourceBookItem>();

  for (const match of html.matchAll(/<div\b[^>]*\bclass=["'][^"']*\brank-book\b[^"']*["'][^>]*>([\s\S]*?)(?=<div\b[^>]*\bclass=["'][^"']*\brank-book\b|$)/gi)) {
    const card = match[1] ?? '';
    const linkMatch = card.match(/<a\b[^>]*\bhref=["']([^"']*\/book\/\d+\.html)["'][^>]*\bclass=["'][^"']*\bbook-name\b[^"']*["'][^>]*>([\s\S]*?)<\/a>/i)
      ?? card.match(/<a\b[^>]*\bclass=["'][^"']*\bbook-name\b[^"']*["'][^>]*\bhref=["']([^"']*\/book\/\d+\.html)["'][^>]*>([\s\S]*?)<\/a>/i);
    const bookUrl = resolveLink(linkMatch?.[1], url);
    const bookId = bookUrl?.pathname.match(BOOK_PATH)?.[1];
    const title = cleanText(linkMatch?.[2]);
    if (!bookUrl || !isSiteUrl(bookUrl) || !bookId || !title || books.has(bookId)) continue;
    const coverUrl = sanitizeCover(card.match(/<img\b[^>]*\bsrc=["']([^"']+)["']/i)?.[1], url);
    const intro = cleanText(card.match(/<div\b[^>]*\bclass=["']book-intro["'][^>]*>([\s\S]*?)<\/div>/i)?.[1]);
    const tags = [...card.matchAll(/<a\b[^>]*\bclass=["']book-tag["'][^>]*>([\s\S]*?)<\/a>/gi)]
      .map((t) => cleanText(t[1]))
      .filter(Boolean)
      .slice(0, 3)
      .join(' · ');
    const id = `linovel-${bookId}`;
    books.set(bookId, {
      id,
      code: id,
      title: title.slice(0, 120),
      author: '轻之文库',
      categoryId: category.id,
      dimension: category.dimension,
      description: [tags, intro].filter(Boolean).join(' · ').slice(0, 480),
      format: 'txt',
      path: `linovel/${bookId}.txt`,
      sizeBytes: 0,
      downloadUrl: bookUrl.href,
      preview: { format: 'txt', sizeBytes: 0, url: `${bookUrl.href}?lumitalk_preview=1` },
      ...(coverUrl ? { coverUrl } : {}),
    });
  }

  // 搜索页卡片兜底解析（兼容无 .rank-book 类名的搜索结果列表）
  if (!books.size) {
    for (const match of html.matchAll(/<a\b[^>]*\bhref=["'](\/book\/([1-9]\d{0,10})\.html)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
      const bookUrl = resolveLink(match[1], url);
      const bookId = match[2];
      const title = cleanText(match[3]);
      if (!bookUrl || !isSiteUrl(bookUrl) || !bookId || !title || title.length < 2 || books.has(bookId)) continue;
      if (/^(?:开始阅读|查看详情|立即阅读|目录)$/.test(title)) continue;
      const nearby = html.slice(Math.max(0, (match.index ?? 0) - 420), (match.index ?? 0) + 420);
      const coverUrl = sanitizeCover(
        nearby.match(/<img\b[^>]*\bsrc=["'](https:\/\/rin\.linovel\.net\/cover\/[^"']+)["']/i)?.[1],
        url
      );
      const id = `linovel-${bookId}`;
      books.set(bookId, {
        id,
        code: id,
        title: title.slice(0, 120),
        author: '轻之文库',
        categoryId: category.id,
        dimension: category.dimension,
        description: '',
        format: 'txt',
        path: `linovel/${bookId}.txt`,
        sizeBytes: 0,
        downloadUrl: bookUrl.href,
        preview: { format: 'txt', sizeBytes: 0, url: `${bookUrl.href}?lumitalk_preview=1` },
        ...(coverUrl ? { coverUrl } : {}),
      });
    }
  }

  if (!books.size && !isSearch) {
    throw new Error('轻之文库目录暂未返回可用书目。');
  }

  const currentPage = Number(url.searchParams.get('page') ?? 1);
  let nextPageUrl: string | undefined;
  const candidate = new URL(url.href);
  candidate.searchParams.set('page', String(currentPage + 1));
  if (matchesCatalogUrl(candidate)) {
    for (const [, href] of html.matchAll(/<a\b[^>]*\bhref=["']([^"']+)["']/gi)) {
      const next = resolveLink(href, url);
      if (next && isSiteUrl(next) && next.pathname === url.pathname &&
        Number(next.searchParams.get('page')) === currentPage + 1) {
        nextPageUrl = candidate.href;
        break;
      }
    }
  }

  return {
    schemaVersion: 1,
    sourceName: '轻之文库',
    updatedAt: new Date().toISOString(),
    basePath: `${ORIGIN}/`,
    categories: [category],
    books: [...books.values()],
    searchUrlTemplate: SEARCH_TEMPLATE,
    ...(nextPageUrl ? { nextPageUrl } : {}),
  };
}

function parseBook(html: string, url: URL) {
  const bookId = url.pathname.match(BOOK_PATH)?.[1];
  if (!bookId || !matchesBookUrl(url)) throw new Error('轻之文库作品地址格式不正确。');
  const title = cleanText(html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1]) || '轻之文库';
  const author =
    cleanText(html.match(/<div\b[^>]*\bclass=["']novelist["'][\s\S]{0,400}<a\b[^>]*>([\s\S]*?)<\/a>/i)?.[1]) ||
    cleanText(html.match(/<img\b[^>]*\bavatar\.linovel\.net\/[^>]*\balt=["']([^"']+)["']/i)?.[1]) ||
    '轻之文库作者';

  const chapters = new Map<string, { id: string; title: string; url: string }>();
  for (const [, href, rawTitle] of html.matchAll(/<a\b[^>]*\bhref=["']([^"']*\/book\/\d+\/\d+\.html)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const chUrl = resolveLink(href, url);
    if (!chUrl || !matchesChapterUrl(chUrl)) continue;
    const match = chUrl.pathname.match(CHAPTER_PATH);
    if (match?.[1] !== bookId || !match[2] || chapters.has(match[2])) continue;
    const chapterTitle = cleanText(rawTitle);
    if (!chapterTitle || /^(?:开始阅读|立即阅读|继续阅读)$/.test(chapterTitle)) continue;
    chapters.set(match[2], { id: match[2], title: chapterTitle.slice(0, 120), url: chUrl.href });
  }

  // 轻之文库详情页章节 ID 按发布时间递增；若页面将最新章排在最前则自动反转为正序
  const ordered = [...chapters.values()].sort((a, b) => Number(a.id) - Number(b.id));
  return { title, author, chapters: ordered };
}

function parseChapterBody(html: string): string {
  const open = /<div\b[^>]*\bclass=["'][^"']*\barticle-text\b[^"']*["'][^>]*>/i.exec(html);
  if (!open) return '';
  const start = open.index + open[0].length;
  const tagRe = /<\/?div\b[^>]*>/gi;
  tagRe.lastIndex = start;
  let depth = 1;
  let end = html.length;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(html)) !== null) {
    if (m[0].startsWith('</')) {
      depth -= 1;
      if (depth === 0) { end = m.index; break; }
    } else if (!m[0].endsWith('/>')) {
      depth += 1;
    }
  }
  const content = html.slice(start, end)
    .replace(/<(?:script|style|noscript)\b[^>]*>[\s\S]*?<\/(?:script|style|noscript)>/gi, '');
  const paragraphs = [...content.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)]
    .map((p) => cleanText(p[1]))
    .filter(Boolean);
  if (paragraphs.length > 0) return paragraphs.join('\n\n');
  return content
    .split(/<br\s*\/?>|<\/?(?:p|div)\b[^>]*>/gi)
    .map((seg) => cleanText(seg))
    .filter(Boolean)
    .join('\n\n');
}

export const linovelWebnovelSource = {
  label: '轻之文库',
  searchUrlTemplate: SEARCH_TEMPLATE,
  supportsChapterContinuation: true,
  matchesCatalogUrl,
  matchesBookUrl,
  matchesChapterUrl,
  parseCatalog,
  parseBook,
  parseChapterBody,
};
