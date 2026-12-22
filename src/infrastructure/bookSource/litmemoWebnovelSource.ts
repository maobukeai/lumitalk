import type { BookSourceBookItem, BookSourceCatalog } from '../../domain/types';
import { decodeXmlEntities } from './opdsParser';

const ORIGIN = 'https://litmemo.com';
export const LITMEMO_CATALOG_URL = `${ORIGIN}/read?kind=novel`;
export const LITMEMO_SEARCH_URL_TEMPLATE = `${ORIGIN}/read/search?q={searchTerms}`;

const BOOK_PATH = /^\/read\/([a-z\d]{8})(?:\/([a-z\d]{8}))?$/;
const GENRE_PATH = /^\/read\/genre\/([a-z0-9-]{1,32})$/i;
const CHAPTER_PATH = /^\/read\/([a-z\d]{8})\/([a-z\d]{8})\/([1-9]\d{0,5})$/;
const CATEGORY_ID = 'litmemo-latest';
const GENRE_LABELS: Readonly<Record<string, string>> = {
  romance: '爱情',
  fantasy: '奇幻',
  xianxia: '玄幻仙侠',
  'sci-fi': '科幻',
  mystery: '推理悬疑',
  horror: '恐怖灵异',
  school: '青春校园',
  urban: '现代都市',
  historical: '历史古装',
  literary: '文学写实',
  other: '其他',
};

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
    const url = new URL(link, base);
    return isSiteUrl(url) ? url : null;
  } catch {
    return null;
  }
}

function readAttribute(attributes: string, name: 'href' | 'rel'): string | undefined {
  return attributes.match(new RegExp(`\\s${name}\\s*=\\s*["']([^"']+)["']`, 'i'))?.[1];
}

function matchesCatalogUrl(url: URL): boolean {
  if (!isSiteUrl(url)) return false;
  if (url.pathname === '/read') {
    for (const [key, value] of url.searchParams) {
      if (url.searchParams.getAll(key).length !== 1) return false;
      if (key === 'kind' && value === 'novel') continue;
      if (key === 'page' && /^[1-9]\d{0,3}$/.test(value)) continue;
      return false;
    }
    return true;
  }
  if (GENRE_PATH.test(url.pathname)) {
    for (const [key, value] of url.searchParams) {
      if (url.searchParams.getAll(key).length !== 1) return false;
      if (key === 'kind' && value === 'novel') continue;
      if (key === 'page' && /^[1-9]\d{0,3}$/.test(value)) continue;
      return false;
    }
    return true;
  }
  if (url.pathname === '/read/search') {
    const q = url.searchParams.get('q')?.trim() ?? '';
    if (!q || q.length > 100) return false;
    for (const [key, value] of url.searchParams) {
      if (url.searchParams.getAll(key).length !== 1) return false;
      if (key === 'q') continue;
      if (key === 'page' && /^[1-9]\d{0,3}$/.test(value)) continue;
      return false;
    }
    return true;
  }
  return false;
}

function matchesBookUrl(url: URL): boolean {
  return isSiteUrl(url) && BOOK_PATH.test(url.pathname) && (!url.search || url.search === '?lumitalk_preview=1');
}

function matchesChapterUrl(url: URL): boolean {
  return isSiteUrl(url) && !url.search && CHAPTER_PATH.test(url.pathname);
}

function isNovelKind(markup: string | undefined): boolean {
  return /^(?:小說|小说|novel)$/i.test(cleanText(markup));
}

function parseCatalog(html: string, url: URL): BookSourceCatalog {
  if (!matchesCatalogUrl(url)) throw new Error('LitMemo 更新目录地址格式不正确。');
  const isSearch = url.pathname === '/read/search';
  const genreSlug = url.pathname.match(GENRE_PATH)?.[1]?.toLowerCase();
  const activeCategoryId = isSearch
    ? 'litmemo-search'
    : genreSlug
      ? `litmemo-genre-${genreSlug}`
      : CATEGORY_ID;
  const activeCategoryLabel = isSearch
    ? '全站搜索'
    : genreSlug
      ? (GENRE_LABELS[genreSlug] ?? genreSlug)
      : '最近更新';
  const books = new Map<string, BookSourceBookItem>();
  let latestTimestamp = -Infinity;

  const rows = html.split(/<li\b[^>]*\bclass=["'][^"']*\bsr-row\b[^"']*["'][^>]*>/i).slice(1);
  for (const row of rows) {
    const kinds = row.match(/<ul\b[^>]*\bclass=["']sr-kinds["'][^>]*>([\s\S]*?)<\/ul>/i)?.[1] ?? '';
    const kindItems = [...kinds.matchAll(/<li\b[^>]*\bclass=["']sr-kind["'][^>]*>([\s\S]*?)<\/li>/gi)];
    if (kindItems.length > 0 && !kindItems.some((kind) => isNovelKind(kind[1]))) continue;
    if (!isSearch && kindItems.length === 0) continue;

    const heading = row.match(/<h3\b[^>]*\bclass=["']sr-row-title["'][^>]*>\s*<a\b([^>]*)>([\s\S]*?)<\/a>/i);
    if (!heading) continue;
    const workUrl = resolveLink(readAttribute(heading[1] ?? '', 'href'), url);
    const work = workUrl && matchesBookUrl(workUrl) && !workUrl.search ? workUrl.pathname.match(BOOK_PATH) : null;
    const worldId = work?.[1];
    const title = cleanText(heading[2]);
    if (!workUrl || !worldId || work?.[2] || !title || books.has(worldId)) continue;

    const author = cleanText(row.match(/<a\b[^>]*\bclass=["'][^"']*\bsr-author-link\b[^"']*["'][^>]*>([\s\S]*?)<\/a>/i)?.[1]) || '未知作者';
    const description = cleanText(row.match(/<p\b[^>]*\bclass=["']sr-row-desc["'][^>]*>([\s\S]*?)<\/p>/i)?.[1]);
    const updated = row.match(/<time\b[^>]*\bdatetime=["']([^"']+)["']/i)?.[1];
    const timestamp = updated ? Date.parse(updated) : NaN;
    if (Number.isFinite(timestamp)) latestTimestamp = Math.max(latestTimestamp, timestamp);

    books.set(worldId, {
      id: `litmemo-${worldId}`,
      code: `litmemo-${worldId}`,
      title: title.slice(0, 200),
      author: author.slice(0, 160),
      categoryId: activeCategoryId,
      dimension: 'charm',
      description: description.slice(0, 480),
      format: 'txt',
      path: `litmemo/${worldId}.txt`,
      sizeBytes: 0,
      downloadUrl: workUrl.href,
      coverUrl: `${ORIGIN}/og/read/${worldId}.jpg`,
      preview: { format: 'txt', url: `${workUrl.href}?lumitalk_preview=1`, sizeBytes: 0 },
    });
  }
  if (!books.size && !isSearch) throw new Error('LitMemo 目录暂未解析出可用书目。');

  const page = Number(url.searchParams.get('page') ?? 1);
  let nextPageUrl: string | undefined;
  for (const [, attributes] of html.matchAll(/<a\b([^>]*)>/gi)) {
    if (readAttribute(attributes ?? '', 'rel') !== 'next') continue;
    const next = resolveLink(readAttribute(attributes ?? '', 'href'), url);
    if (next && matchesCatalogUrl(next) && next.pathname === url.pathname &&
      next.searchParams.get('kind') === url.searchParams.get('kind') &&
      Number(next.searchParams.get('page')) === page + 1) {
      nextPageUrl = next.href;
      break;
    }
  }

  return {
    schemaVersion: 1,
    sourceName: 'LitMemo',
    updatedAt: new Date(Number.isFinite(latestTimestamp) ? latestTimestamp : Date.now()).toISOString(),
    basePath: `${ORIGIN}/`,
    categories: [{ id: activeCategoryId, label: activeCategoryLabel, dimension: 'charm', ...(nextPageUrl ? { nextPageUrl } : {}) }],
    books: [...books.values()],
    ...(nextPageUrl ? { nextPageUrl } : {}),
    searchUrlTemplate: LITMEMO_SEARCH_URL_TEMPLATE,
  };
}

function firstBookVolume(html: string, base: URL, worldId: string): string | undefined {
  const volumes = html.split(/<li\b[^>]*\bclass=["']sr-book["'][^>]*>/i).slice(1);
  for (const volume of volumes) {
    const kind = volume.match(/<span\b[^>]*\bclass=["']sr-kind["'][^>]*>([\s\S]*?)<\/span>/i)?.[1];
    if (!isNovelKind(kind)) continue;
    const attributes = volume.match(/<a\b([^>]*\bclass=["']sr-book-link["'][^>]*)>/i)?.[1];
    const link = resolveLink(readAttribute(attributes ?? '', 'href'), base);
    if (!link || link.search) continue;
    const match = link.pathname.match(BOOK_PATH);
    if (match?.[1] === worldId && match[2]) return link.href;
  }
  return undefined;
}

function parseBook(html: string, url: URL) {
  const match = matchesBookUrl(url) ? url.pathname.match(BOOK_PATH) : null;
  const worldId = match?.[1];
  const bookId = match?.[2];
  if (!worldId) throw new Error('LitMemo 章节目录地址格式不正确。');

  const title = cleanText(html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1]) || 'LitMemo';
  const author = cleanText(html.match(/<(a|span)\b[^>]*\bclass=["'][^"']*\bsr-author\b[^"']*["'][^>]*>([\s\S]*?)<\/\1>/i)?.[2]) || '未知作者';
  const chapters = new Map<string, { id: string; title: string; url: string }>();
  if (!bookId) {
    const chapterCatalogUrl = firstBookVolume(html, url, worldId);
    return { title, author, chapters: [], ...(chapterCatalogUrl ? { chapterCatalogUrl } : {}) };
  }

  const list = html.match(/<ol\b[^>]*\bclass=["']sr-list["'][^>]*>([\s\S]*?)<\/ol>/i)?.[1];
  for (const [, attributes, label] of (list ?? '').matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const link = resolveLink(readAttribute(attributes ?? '', 'href'), url);
    if (!link || !matchesChapterUrl(link)) continue;
    const parts = link.pathname.match(CHAPTER_PATH);
    const chapterId = parts?.[3];
    if (parts?.[1] !== worldId || parts[2] !== bookId || !chapterId || chapters.has(chapterId)) continue;
    const chapterTitle = cleanText(label?.match(/<span\b[^>]*\bclass=["']sr-list-title["'][^>]*>([\s\S]*?)<\/span>/i)?.[1]);
    if (chapterTitle) chapters.set(chapterId, { id: chapterId, title: chapterTitle, url: link.href });
  }

  return { title, author, chapters: [...chapters.values()] };
}

function parseChapterBody(html: string): string {
  const body = html.match(
    /<section\b[^>]*\bclass=["']sr-body-wrap["'][^>]*>\s*<div\b[^>]*\bclass=["']sr-prose["'][^>]*>([\s\S]*?)<\/section>/i
  )?.[1];
  if (!body) return '';

  return body.replace(/<(script|style|figure)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .split(/<br\s*\/?>|<\/p>/gi)
    .map(cleanText)
    .filter(Boolean)
    .join('\n\n');
}

export const litmemoWebnovelSource = {
  label: 'LitMemo',
  searchUrlTemplate: LITMEMO_SEARCH_URL_TEMPLATE,
  matchesCatalogUrl,
  matchesBookUrl,
  matchesChapterUrl,
  parseCatalog,
  parseBook,
  parseChapterBody,
};
