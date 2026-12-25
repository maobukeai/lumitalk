import type { BookSourceBookItem, BookSourceCatalog } from '../../domain/types';
import { decodeXmlEntities } from './opdsParser';

const ORIGIN = 'https://www.luo8.cc';
export const LUOBA_CATALOG_URL = `${ORIGIN}/full/`;
const SEARCH_PATH = '/search.php';
const SEARCH_TEMPLATE = `${ORIGIN}${SEARCH_PATH}?q={searchTerms}`;
const FULL_PATH = /^\/full\/(?:([0-8])_([1-9]\d{0,4})\.html)?$/;
const BOOK_PATH = /^\/(\d{1,8}\/\d{1,10})\/$/;
const DIRECTORY_PATH = /^\/(\d{1,8}\/\d{1,10})\/index_([1-9]\d{0,4})\.html$/;
const CHAPTER_PATH = /^\/(\d{1,8}\/\d{1,10})\/(\d{1,12})(?:_([2-9]|[1-9]\d))?\.html$/;
const PAGE_SIZE = 100;
const NAME = '落吧小说网';

function plainText(html = ''): string {
  return decodeXmlEntities(html.replace(/<[^>]+>/g, '').replace(/&nbsp;/gi, ' ')).replace(/\s+/g, ' ').trim();
}

function isSiteUrl(url: URL): boolean {
  return url.origin === ORIGIN && !url.username && !url.password && !url.hash;
}

function readLink(raw: string | undefined, base: URL): URL | undefined {
  if (!raw) return;
  try {
    const url = new URL(decodeXmlEntities(raw), base);
    if (isSiteUrl(url)) return url;
  } catch {
    return;
  }
}

function matchesCatalogUrl(url: URL): boolean {
  if (!isSiteUrl(url)) return false;
  if (FULL_PATH.test(url.pathname)) return !url.search;
  if (url.pathname !== SEARCH_PATH) return false;
  const query = url.searchParams.get('q') ?? '';
  if (!query.trim() || query.length > 100 || /[\u0000-\u001f\u007f]/.test(query)) return false;
  for (const [key, value] of url.searchParams) {
    if (url.searchParams.getAll(key).length !== 1 || (key !== 'q' && (key !== 'p' || !/^[1-9]\d{0,4}$/.test(value)))) return false;
  }
  return true;
}

function matchesBookUrl(url: URL): boolean {
  return isSiteUrl(url) && BOOK_PATH.test(url.pathname) && (!url.search || url.search === '?lumitalk_preview=1');
}

function matchesChapterCatalogPageUrl(url: URL, bookUrl?: URL): boolean {
  const directory = url.pathname.match(DIRECTORY_PATH);
  return Boolean(isSiteUrl(url) && !url.search && directory &&
    (!bookUrl || bookUrl.pathname.match(BOOK_PATH)?.[1] === directory[1]));
}

function matchesChapterUrl(url: URL): boolean {
  return isSiteUrl(url) && !url.search && CHAPTER_PATH.test(url.pathname);
}

function resolveChapterCatalogPageUrl(bookUrl: URL, index: number): URL {
  return new URL(`index_${Math.floor(index / PAGE_SIZE) + 1}.html`, bookUrl);
}

function labeledField(row: string, label: string): string {
  return plainText(row.match(new RegExp(`<dd\\b[^>]*>\\s*${label}：([\\s\\S]*?)<\\/dd>`, 'i'))?.[1]);
}

function parseCatalog(html: string, url: URL): BookSourceCatalog {
  if (!matchesCatalogUrl(url)) throw new Error('落吧小说网目录地址格式不正确。');
  const isSearch = url.pathname === SEARCH_PATH;
  const category = { id: 'luoba-books', label: isSearch ? '搜索结果' : '完本书单', dimension: 'sunshine' } as const;
  const books = new Map<string, BookSourceBookItem>();
  for (const [, row = ''] of html.matchAll(/<dl\b[^>]*>([\s\S]*?)<\/dl>/gi)) {
    const heading = row.match(/<h3\b[^>]*>\s*<a\b[^>]*\bhref=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i);
    const bookUrl = readLink(heading?.[1], url);
    const bookPath = bookUrl?.pathname.match(BOOK_PATH)?.[1];
    const title = plainText(heading?.[2]).replace(/^\[[^\]]+\]\s*/, '');
    if (!bookUrl || !bookPath || !matchesBookUrl(bookUrl) || bookUrl.search || !title || books.has(bookPath)) continue;
    const id = `luoba-${bookPath.replace('/', '-')}`;
    const latest = labeledField(row, '最新章节');
    const updated = labeledField(row, '更新时间');
    const cover = readLink(row.match(/<img\b[^>]*?\s+src=["']([^"']+)["']/i)?.[1], url);
    books.set(bookPath, {
      id, code: id, title: title.slice(0, 120), author: (labeledField(row, '作者') || '未知作者').slice(0, 80),
      categoryId: category.id, dimension: category.dimension,
      description: [latest && `最新：${latest}`, updated && `更新：${updated}`].filter(Boolean).join(' · ').slice(0, 480),
      format: 'txt', path: `luoba/${id}.txt`, sizeBytes: 0, downloadUrl: bookUrl.href,
      preview: { format: 'txt', sizeBytes: 0, url: `${bookUrl.href}?lumitalk_preview=1` },
      ...(cover?.pathname.startsWith(`/images/${bookPath}/`) && !cover.search ? { coverUrl: cover.href } : {}),
    });
  }
  if (!books.size && (!isSearch || !/<title>[^<]*搜索结果\(共0条记录\)/i.test(html))) {
    throw new Error('落吧小说网暂未返回可识别的目录。');
  }
  const page = url.pathname.match(FULL_PATH);
  const nextPath = `/full/${page?.[1] ?? '0'}_${Number(page?.[2] ?? 1) + 1}.html`;
  const nextPageUrl = !isSearch && html.includes(`href="${nextPath}"`) ? `${ORIGIN}${nextPath}` : undefined;
  return {
    schemaVersion: 1, sourceName: NAME, updatedAt: new Date().toISOString(), basePath: LUOBA_CATALOG_URL,
    categories: [category], books: [...books.values()], searchUrlTemplate: SEARCH_TEMPLATE,
    ...(nextPageUrl ? { nextPageUrl } : {}),
  };
}

function parseBook(html: string, url: URL) {
  const page = url.pathname.match(DIRECTORY_PATH);
  const bookPath = url.pathname.match(BOOK_PATH)?.[1] ?? page?.[1];
  if (!bookPath || (!matchesBookUrl(url) && !matchesChapterCatalogPageUrl(url))) {
    throw new Error('落吧小说网作品地址格式不正确。');
  }
  const meta = new Map([...html.matchAll(/<meta\s+property=["']og:novel:([^"']+)["']\s+content=["']([^"']*)["']/gi)]
    .map(([, key = '', value = '']) => [key, value]));
  const range = html.match(/章节列表\s*[，,]\s*第\s*(\d+)\s*章\s*[~～]\s*(\d+)\s*章\s*\/\s*共\s*(\d+)\s*章/);
  const chapterOffset = (Number(page?.[2] ?? 1) - 1) * PAGE_SIZE;
  const totalChapters = Number(range?.[3]);
  const end = Math.min(chapterOffset + PAGE_SIZE, totalChapters);
  const list = html.match(/<div\b[^>]*\bclass=["']book_list\s+book_list2["'][^>]*>([\s\S]*?)<\/div>/i)?.[1] ?? '';
  const chapters = new Map<string, { id: string; title: string; url: string }>();
  for (const [, raw, label] of list.matchAll(/<a\b[^>]*\bhref=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const link = readLink(raw, url);
    const path = link?.pathname.match(CHAPTER_PATH);
    const id = path?.[2];
    const title = plainText(label);
    if (link && matchesChapterUrl(link) && path?.[1] === bookPath && !path[3] && id && title) {
      chapters.set(id, { id, title: title.slice(0, 120), url: link.href });
    }
  }
  if (!Number.isSafeInteger(totalChapters) || chapterOffset >= totalChapters ||
    Number(range?.[1]) !== chapterOffset + 1 || Number(range?.[2]) !== end || chapters.size !== end - chapterOffset) {
    throw new Error('落吧小说网的这一页目录缺章或顺序有误。');
  }
  const directory = [...chapters.values()];
  const latestUrl = readLink(meta.get('latest_chapter_url'), url);
  if (end === totalChapters && latestUrl?.href !== directory.at(-1)?.url) {
    throw new Error('落吧小说网的目录末章与书页最新章不一致。');
  }
  return {
    title: plainText(meta.get('book_name')) || NAME,
    author: plainText(meta.get('author')) || '未知作者',
    chapters: directory, chapterOffset, totalChapters,
  };
}

function parseChapterBody(html: string): string {
  const article = html.match(/<article\b[^>]*\bclass=["']font_max["'][^>]*>([\s\S]*?)<\/article>/i)?.[1];
  const body = article?.replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .split(/<br\b[^>]*>|<\/p\s*>/i).map(plainText)
    .filter((line) => line && !/^(?:本章未完|请点击下一页|请记住本书首发域名|最新网址|第\s*[（(]\s*\d+\s*\/\s*\d+\s*[）)]\s*页)/.test(line)).join('\n\n');
  if (!body) throw new Error('落吧小说网未返回这一页的正文。');
  return body;
}

function parseNextChapterPageUrl(html: string, url: URL): URL | undefined {
  const current = url.pathname.match(CHAPTER_PATH);
  if (!current) return;
  const raw = html.match(/<a\s+id=["']next["'][^>]*\bhref=["']([^"']+)["']/i)?.[1];
  const target = readLink(raw, url);
  const next = target?.pathname.match(CHAPTER_PATH);
  if (next && next[1] === current[1] && next[2] === current[2]) {
    if (!target || !matchesChapterUrl(target) || Number(next[3]) !== Number(current[3] ?? 1) + 1) {
      throw new Error('落吧小说网的正文分页地址不连续。');
    }
    return target;
  }
}

export const luobaWebnovelSource = {
  label: NAME,
  supportsChapterContinuation: true,
  chapterFetchConcurrency: 1,
  htmlFetchRetryDelaysMs: [600, 1500, 3000, 5000],
  chapterRetryDelayMs: 1800,
  pageRequestDelayMs: 150,
  searchUrlTemplate: SEARCH_TEMPLATE,
  matchesCatalogUrl, matchesBookUrl, matchesChapterCatalogPageUrl, matchesChapterUrl,
  resolveChapterCatalogPageUrl, parseCatalog, parseBook, parseChapterBody, parseNextChapterPageUrl,
};
