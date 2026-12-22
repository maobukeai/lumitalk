import type { BookSourceBookItem, BookSourceCatalog } from '../../domain/types';
import type { MainlandNovelChapterRef } from './mainlandNovelSources';
import { decodeXmlEntities } from './opdsParser';

const ORIGIN = 'https://czbooks.net';
const LABEL = '小說狂人';
const CATALOG_PATH = /^\/c\/(herotic|blerotic)(?:\/([1-9]\d{0,2}))?$/;
const BOOK_PATH = /^\/n\/(cr[a-z0-9]{3,12})$/;
const CHAPTER_PATH = /^\/n\/(cr[a-z0-9]{3,12})\/([a-z0-9]{3,12})$/;
const SEARCH_TEMPLATE = `${ORIGIN}/s/{searchTerms}?q={searchTerms}`;
const MAX_SEARCH_RESULTS = 6;
const CATEGORY = { id: 'czbooks-adult-serials', label: '成人原创最近更新', dimension: 'sunshine' } as const;
const SEARCH_CATEGORY = { ...CATEGORY, id: 'czbooks-adult-search', label: '搜索结果' } as const;

export const CZBOOKS_ADULT_CATALOG_URL = `${ORIGIN}/c/herotic`;

function isSourceUrl(url: URL): boolean {
  return url.origin === ORIGIN && !url.username && !url.password && !url.hash;
}

function matchesCatalogUrl(url: URL): boolean {
  if (!isSourceUrl(url)) return false;
  if (CATALOG_PATH.test(url.pathname)) return !url.search;
  const q = url.searchParams.get('q');
  if (!q || q !== q.trim() || q.length > 100 || /[\/\\\u0000-\u001f\u007f]/.test(q) ||
      !/^\/s\/[^/]+$/.test(url.pathname) || [...url.searchParams].length !== 1) return false;
  try {
    return decodeURIComponent(url.pathname.slice(3)) === q;
  } catch {
    return false;
  }
}

function matchesBookUrl(url: URL): boolean {
  return isSourceUrl(url) && BOOK_PATH.test(url.pathname) &&
    (!url.search || url.search === '?lumitalk_preview=1');
}

function matchesChapterUrl(url: URL): boolean {
  return isSourceUrl(url) && CHAPTER_PATH.test(url.pathname) && !url.search;
}

function attribute(attrs: string, name: string): string {
  return new RegExp(`(?:^|\\s)${name}\\s*=\\s*(["'])(.*?)\\1`, 'is').exec(attrs)?.[2] ?? '';
}

function plainText(markup = ''): string {
  return decodeXmlEntities(markup.replace(/<[^>]+>/g, '').replace(/&nbsp;/gi, ' '))
    .replace(/\s+/g, ' ').trim();
}

function resolveLink(href: string, base: URL): URL | undefined {
  if (!href || /[\\\u0000-\u001f\u007f]|(?:^|\/)(?:\.|%2e){1,2}(?=[/?#]|$)/i.test(href)) return;
  try {
    const url = new URL(decodeXmlEntities(href), base);
    return isSourceUrl(url) ? url : undefined;
  } catch {
    return undefined;
  }
}

function textWithClass(markup: string, className: string): string {
  const block = new RegExp(`<div\\b[^>]*class\\s*=\\s*["'][^"']*\\b${className}\\b[^"']*["'][^>]*>([\\s\\S]*?)<\\/div>`, 'i');
  return plainText(block.exec(markup)?.[1]);
}

function parseCatalog(markup: string, url: URL): BookSourceCatalog {
  if (!matchesCatalogUrl(url)) throw new Error('小說狂人的目录地址不正确。');
  const section = CATALOG_PATH.exec(url.pathname);
  const category = section ? CATEGORY : SEARCH_CATEGORY;
  const cards = markup.split(/<li\b[^>]*class\s*=\s*["'][^"']*\bnovel-item-wrapper\b[^"']*["'][^>]*>/i).slice(1);
  const books = new Map<string, BookSourceBookItem>();
  for (const card of cards) {
    const row = card.split(/<\/ul>\s*<\/div>\s*<\/div>\s*<\/li>/i, 1)[0] ?? '';
    const state = textWithClass(row, 'novel-item-state');
    if (/試閱|试阅|付費|付费/.test(state)) continue;
    const title = textWithClass(row, 'novel-item-title');
    if (!title) continue;
    const link = row.match(/<a\b([^>]*)>/i);
    const bookUrl = resolveLink(attribute(link?.[1] ?? '', 'href'), url);
    const bookId = bookUrl && BOOK_PATH.exec(bookUrl.pathname)?.[1];
    if (!bookUrl || bookUrl.search || !bookId || books.has(bookId)) continue;
    const author = textWithClass(row, 'novel-item-author').replace(/^作者\s*[：:]\s*/, '');
    const latest = textWithClass(row, 'novel-item-newest-chapter').replace(/^最新\s*[：:]\s*/, '');
    const date = textWithClass(row, 'novel-item-date');
    const id = `czbooks-${bookId}`;
    books.set(bookId, {
      id, code: id, title: title.slice(0, 120), author: (author || '未知作者').slice(0, 80),
      categoryId: category.id, dimension: category.dimension,
      description: [state, latest && `最新：${latest}`, date && `更新：${date}`].filter(Boolean).join(' · ').slice(0, 480),
      format: 'txt', path: `czbooks/${bookId}.txt`, sizeBytes: 0,
      downloadUrl: bookUrl.href,
      preview: { format: 'txt', sizeBytes: 0, url: `${bookUrl.href}?lumitalk_preview=1` },
    });
    if (!section && books.size >= MAX_SEARCH_RESULTS) break;
  }
  const page = Number(section?.[2] ?? '1');
  const nextPageUrl = section && cards.length && page < 999
    ? section[1] === 'herotic' ? `${ORIGIN}/c/blerotic/${page}` : `${ORIGIN}/c/herotic/${page + 1}`
    : undefined;
  if (section && !cards.length && !/<title>[^<]*(?:情色工口|耽美工口)[^<]*<\/title>/i.test(markup)) {
    throw new Error('小說狂人暂未返回成人目录。');
  }
  return {
    schemaVersion: 1, sourceName: LABEL, updatedAt: new Date().toISOString(), basePath: `${ORIGIN}/`,
    searchUrlTemplate: SEARCH_TEMPLATE,
    categories: [nextPageUrl ? { ...category, nextPageUrl } : category],
    books: [...books.values()], ...(nextPageUrl ? { nextPageUrl } : {}),
  };
}

function verifySearchBook(markup: string, url: URL): boolean {
  if (!matchesBookUrl(url)) return false;
  const category = Array.from(markup.matchAll(/<a\b([^>]*)>/gi))
    .find(([, attrs]) => attribute(attrs ?? '', 'id') === 'novel-category');
  const href = resolveLink(attribute(category?.[1] ?? '', 'href'), url);
  return Boolean(href && CATALOG_PATH.test(href.pathname) && !href.search);
}

function parseBook(markup: string, url: URL) {
  if (!verifySearchBook(markup, url)) throw new Error('小說狂人未将这本作品标在成人分区。');
  const bookId = BOOK_PATH.exec(url.pathname)?.[1];
  const title = plainText(markup.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1]) || LABEL;
  const author = plainText(markup.match(/<a\b[^>]*href\s*=\s*["'](?:\/\/czbooks\.net)?\/a\/[^"']+["'][^>]*>([^<]+)<\/a>/i)?.[1]);
  const directory = markup.match(/<ul\b[^>]*id\s*=\s*["']chapter-list["'][^>]*>([\s\S]*?)<\/ul>/i)?.[1] ?? '';
  const chapters = new Map<string, MainlandNovelChapterRef>();
  for (const [, attrs = '', label = ''] of directory.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const chapterUrl = resolveLink(attribute(attrs, 'href'), url);
    const [, linkedId, id] = chapterUrl ? CHAPTER_PATH.exec(chapterUrl.pathname) ?? [] : [];
    const chapterTitle = plainText(label);
    if (!chapterUrl || linkedId !== bookId || !id || !chapterTitle || chapters.has(id) ||
        /付[費费]|鎖定|解鎖|试阅|試閱/.test(chapterTitle)) continue;
    const search = [...chapterUrl.searchParams];
    if (search.length && (search.length !== 1 || !/^\d{1,7}$/.test(chapterUrl.searchParams.get('chapterNumber') ?? ''))) continue;
    chapterUrl.search = '';
    chapters.set(id, { id, title: chapterTitle.slice(0, 120), url: chapterUrl.href });
  }
  return { title, author: author || '未知作者', chapters: [...chapters.values()] };
}

function parseChapterBody(markup: string): string {
  let start = 0;
  let depth = 0;
  let block = '';
  for (const tag of markup.matchAll(/<(\/?)div\b([^>]*)>/gi)) {
    if (depth) {
      depth += tag[1] ? -1 : 1;
      if (!depth) {
        block = markup.slice(start, tag.index);
        break;
      }
    } else if (!tag[1] && attribute(tag[2] ?? '', 'class') === 'content') {
      start = tag.index + tag[0].length;
      depth = 1;
    }
  }
  if (!block || /本章(?:為|是)付[費费]|請(?:先)?登入後閱讀|尚未解鎖|章節鎖定/.test(plainText(block))) return '';
  return block.replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .split(/<br\b[^>]*>|<\/?p\b[^>]*>|\r?\n/gi)
    .map(plainText).filter(Boolean).join('\n\n');
}

export const czbooksAdultWebnovelSource = {
  label: LABEL, supportsChapterContinuation: true, searchUrlTemplate: SEARCH_TEMPLATE,
  matchesCatalogUrl, matchesBookUrl, matchesChapterUrl,
  parseCatalog, parseBook, parseChapterBody,
  getCatalogBookVerifier: (catalogUrl: URL) => catalogUrl.pathname.startsWith('/s/') ? verifySearchBook : undefined,
};
