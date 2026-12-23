/**
 * 出版文学与传世典籍公开在线书源适配器
 *
 * 包含两套实测 >= 1,000 本、简体中文、免登录直读、无图片反爬的书店级书源：
 * 1. 落霞 123（www.luoxia123.com）：约 1,640 本，覆盖文学经典、外国译著、历史军事、科幻灵异、都市言情；
 * 2. 古诗文网 · 古籍典藏（www.gushiwen.cn/guwen/）：约 1,300+ 部中国传世古典典籍，持续校订。
 */

import type { BookSourceBookItem, BookSourceCatalog } from '../../domain/types';
import { decodeXmlEntities } from './opdsParser';
import type { PublicWebnovelBookDirectory } from './publicWebnovelSources';

function cleanText(raw = ''): string {
  return decodeXmlEntities(raw.replace(/<[^>]+>/g, '').replace(/&nbsp;/gi, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function extractDivInnerHtml(html: string, openTagPattern: RegExp): string {
  const open = openTagPattern.exec(html);
  if (!open) return '';
  const start = open.index + open[0].length;
  const tagRe = /<\/?div\b[^>]*>/gi;
  tagRe.lastIndex = start;
  let depth = 1;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(html)) !== null) {
    if (m[0].startsWith('</')) {
      depth -= 1;
      if (depth === 0) return html.slice(start, m.index);
    } else if (!m[0].endsWith('/>')) {
      depth += 1;
    }
  }
  return html.slice(start);
}

function extractParagraphs(rawContent: string, boilerplate: RegExp): string {
  if (!rawContent) return '';
  const cleaned = rawContent.replace(
    /<(?:script|style|noscript|ins)\b[^>]*>[\s\S]*?<\/(?:script|style|noscript|ins)>/gi,
    ''
  );
  const fromP = [...cleaned.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)]
    .map((m) => cleanText(m[1]))
    .filter((line) => line && !boilerplate.test(line));
  if (fromP.length > 0) return fromP.join('\n\n');
  return cleaned
    .split(/<br\s*\/?>|<\/?(?:p|div)\b[^>]*>/gi)
    .map((seg) => cleanText(seg))
    .filter((line) => line && !boilerplate.test(line))
    .join('\n\n');
}

function resolveSameOrigin(raw: string | undefined, base: URL, origin: string): URL | undefined {
  if (!raw) return undefined;
  const trimmed = decodeXmlEntities(raw).trim();
  if (!trimmed || /[\\\u0000-\u001f]|(?:^|\/)(?:\.|%2e){1,2}(?=[/?#]|$)/i.test(trimmed)) return undefined;
  try {
    const resolved = new URL(trimmed, base);
    if (resolved.origin !== origin || resolved.username || resolved.password || resolved.hash) return undefined;
    return resolved;
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// 1. 落霞 123（www.luoxia123.com）
// ---------------------------------------------------------------------------

export const LUOXIA123_ORIGIN = 'https://www.luoxia123.com';
export const LUOXIA123_CATALOG_URL = `${LUOXIA123_ORIGIN}/wenxue/`;

const LUOXIA123_CAT_SLUGS = new Set([
  'wenxue',
  'lishi',
  'lingyi',
  'yanqing',
  'xuanhuan',
  'chuanyue',
  'wangyou',
  'danmei',
]);
const LUOXIA123_RESERVED = new Set([...LUOXIA123_CAT_SLUGS, 'top', 'zuojia', 'e', 'd', 'search', 'skin']);
const LUOXIA123_CAT_LABELS: Readonly<Record<string, string>> = {
  wenxue: '文学经典',
  lishi: '历史军事',
  lingyi: '科幻灵异',
  yanqing: '都市言情',
  xuanhuan: '玄幻仙侠',
  chuanyue: '穿越架空',
  wangyou: '网游竞技',
  danmei: '耽美同人',
};
const LUOXIA123_CATALOG_PATH = /^\/(wenxue|lishi|lingyi|yanqing|xuanhuan|chuanyue|wangyou|danmei)\/(?:index_(\d{1,4})\.html)?$/;
const LUOXIA123_BOOK_PATH = /^\/([a-z0-9][a-z0-9_-]{1,63})\/$/;
const LUOXIA123_CHAPTER_PATH = /^\/([a-z0-9][a-z0-9_-]{1,63})\/(\d{1,12})\.html$/;
const LUOXIA123_BOILERPLATE = /(?:落霞小说|luoxia123|本站收录|如有侵权|版权归原作者|请记住本书)/i;

const isLuoxia123Origin = (url: URL) =>
  url.origin === LUOXIA123_ORIGIN && !url.username && !url.password && !url.hash;

const matchesLuoxia123Catalog = (url: URL) =>
  isLuoxia123Origin(url) && !url.search && LUOXIA123_CATALOG_PATH.test(url.pathname);

const matchesLuoxia123Book = (url: URL) => {
  if (!isLuoxia123Origin(url)) return false;
  if (url.search && url.search !== '?lumitalk_preview=1') return false;
  const match = LUOXIA123_BOOK_PATH.exec(url.pathname);
  return Boolean(match && match[1] && !LUOXIA123_RESERVED.has(match[1]));
};

const matchesLuoxia123Chapter = (url: URL) =>
  isLuoxia123Origin(url) && !url.search && LUOXIA123_CHAPTER_PATH.test(url.pathname);

export const luoxia123BookSource = {
  label: '落霞123',
  supportsChapterContinuation: true,
  chapterFetchConcurrency: 4,
  matchesCatalogUrl: matchesLuoxia123Catalog,
  matchesBookUrl: matchesLuoxia123Book,
  matchesChapterUrl: matchesLuoxia123Chapter,

  parseCatalog(html: string, url: URL): BookSourceCatalog {
    if (!matchesLuoxia123Catalog(url)) throw new Error('落霞 123 目录地址格式不正确。');
    const pathMatch = LUOXIA123_CATALOG_PATH.exec(url.pathname);
    const slug = pathMatch?.[1] ?? 'wenxue';
    const currentPage = pathMatch?.[2] ? Number(pathMatch[2]) : 1;
    const category = {
      id: `luoxia123-${slug}`,
      label: LUOXIA123_CAT_LABELS[slug] ?? '文学经典',
      dimension: 'cognition' as const,
    };

    const books = new Map<string, BookSourceBookItem>();
    const tbodyMatch = /<table\b[^>]*class=["'][^"']*\btable\b[^"']*["'][^>]*>[\s\S]*?<tbody[^>]*>([\s\S]*?)<\/tbody>/i.exec(html);
    if (tbodyMatch?.[1]) {
      for (const rowMatch of tbodyMatch[1].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
        const tds = [...(rowMatch[1] ?? '').matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)];
        const titleCell = tds[0]?.[1] ?? '';
        const anchor = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i.exec(titleCell);
        if (!anchor?.[1]) continue;
        const bookUrl = resolveSameOrigin(anchor[1], url, LUOXIA123_ORIGIN);
        if (!bookUrl || bookUrl.search || !matchesLuoxia123Book(bookUrl)) continue;
        const bookSlug = LUOXIA123_BOOK_PATH.exec(bookUrl.pathname)?.[1];
        if (!bookSlug || books.has(bookSlug)) continue;
        const title = cleanText(anchor[2] ?? '');
        if (!title) continue;
        const author = cleanText(tds[1]?.[1] ?? '') || '佚名';
        books.set(bookSlug, {
          id: `luoxia123-${bookSlug}`,
          code: bookSlug,
          title: title.slice(0, 200),
          author: author.slice(0, 120),
          categoryId: category.id,
          dimension: 'cognition',
          format: 'txt',
          path: `${slug}/${bookSlug}.txt`,
          sizeBytes: 0,
          downloadUrl: bookUrl.href,
        });
      }
    }
    if (books.size === 0) {
      for (const rowMatch of html.matchAll(/<li\b[^>]*class=["']list-group-item["'][^>]*>([\s\S]*?)<\/li>/gi)) {
        const anchor = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i.exec(rowMatch[1] ?? '');
        if (!anchor?.[1]) continue;
        const bookUrl = resolveSameOrigin(anchor[1], url, LUOXIA123_ORIGIN);
        if (!bookUrl || bookUrl.search || !matchesLuoxia123Book(bookUrl)) continue;
        const bookSlug = LUOXIA123_BOOK_PATH.exec(bookUrl.pathname)?.[1];
        if (!bookSlug || books.has(bookSlug)) continue;
        const title = cleanText(anchor[2] ?? '');
        if (!title) continue;
        books.set(bookSlug, {
          id: `luoxia123-${bookSlug}`,
          code: bookSlug,
          title: title.slice(0, 200),
          author: '佚名',
          categoryId: category.id,
          dimension: 'cognition',
          format: 'txt',
          path: `${slug}/${bookSlug}.txt`,
          sizeBytes: 0,
          downloadUrl: bookUrl.href,
        });
      }
    }

    const nextPageFile = `index_${currentPage + 1}.html`;
    const nextPageUrl = html.includes(nextPageFile)
      ? `${LUOXIA123_ORIGIN}/${slug}/${nextPageFile}`
      : undefined;

    return {
      schemaVersion: 1,
      sourceName: '落霞 123',
      updatedAt: new Date().toISOString(),
      basePath: `${LUOXIA123_ORIGIN}/`,
      categories: [category],
      books: [...books.values()],
      ...(nextPageUrl ? { nextPageUrl } : {}),
    };
  },

  parseBook(html: string, url: URL): PublicWebnovelBookDirectory {
    if (!matchesLuoxia123Book(url)) throw new Error('落霞 123 书籍地址格式不正确。');
    const bookSlug = LUOXIA123_BOOK_PATH.exec(url.pathname)?.[1] ?? '';

    const h1Match = /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html);
    const h1Raw = h1Match?.[1] ?? '';
    const authorMatch = /<small[^>]*>([\s\S]*?)<\/small>/i.exec(h1Raw);
    const author = cleanText(authorMatch?.[1] ?? '').replace(/^作者[：:\s]*/, '') || '佚名';
    const title = cleanText(h1Raw.replace(/<small[^>]*>[\s\S]*?<\/small>/gi, ''))
      || cleanText(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '').split(/[-_]/)[0]?.replace(/全文阅读$/, '').trim()
      || bookSlug;

    const chapters: PublicWebnovelBookDirectory['chapters'] = [];
    const seen = new Set<string>();
    const chRe = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    for (const match of html.matchAll(chRe)) {
      const chUrl = resolveSameOrigin(match[1], url, LUOXIA123_ORIGIN);
      if (!chUrl || !matchesLuoxia123Chapter(chUrl)) continue;
      const chParts = LUOXIA123_CHAPTER_PATH.exec(chUrl.pathname);
      if (!chParts || !chParts[2] || chParts[1] !== bookSlug || seen.has(chUrl.href)) continue;
      const chTitle = cleanText(match[2]);
      if (!chTitle || /^(?:开始阅读|立即阅读|点击阅读|返回目录)$/.test(chTitle)) continue;
      seen.add(chUrl.href);
      chapters.push({ id: chParts[2], title: chTitle, url: chUrl.href });
    }
    if (chapters.length === 0) throw new Error('落霞 123 未解析到可读章节。');
    return { title, author, chapters, totalChapters: chapters.length };
  },

  parseChapterBody(html: string): string {
    const content = extractDivInnerHtml(html, /<div\b[^>]*id=["']content["'][^>]*>/i);
    return extractParagraphs(content, LUOXIA123_BOILERPLATE);
  },
};

// ---------------------------------------------------------------------------
// 2. 古诗文网 · 古籍典藏（www.gushiwen.cn/guwen/）
// ---------------------------------------------------------------------------

export const GUSHIWEN_ORIGIN = 'https://www.gushiwen.cn';
export const GUSHIWEN_GUWEN_CATALOG_URL = `${GUSHIWEN_ORIGIN}/guwen/default.aspx?p=1`;

const GUSHIWEN_BOOK_PATH = /^\/guwen\/book_([a-z0-9]{6,24})\.aspx$/i;
const GUSHIWEN_CHAPTER_PATH = /^\/guwen\/bookv_([a-z0-9]{6,24})\.aspx$/i;
const GUSHIWEN_BOILERPLATE = /(?:古诗文网|古文岛|gushiwen|guwendao|完善|纠错|译文|注释|欣赏|朗诵)/i;

const isGushiwenOrigin = (url: URL) =>
  url.origin === GUSHIWEN_ORIGIN && !url.username && !url.password && !url.hash;

const matchesGushiwenCatalog = (url: URL) => {
  if (!isGushiwenOrigin(url)) return false;
  if (url.pathname === '/guwen/' && !url.search) return true;
  if (/^\/guwen\/default\.aspx$/i.test(url.pathname)) {
    const p = url.searchParams.get('p');
    return p !== null && /^[1-9]\d{0,2}$/.test(p);
  }
  return false;
};

const matchesGushiwenBook = (url: URL) =>
  isGushiwenOrigin(url) &&
  GUSHIWEN_BOOK_PATH.test(url.pathname) &&
  (!url.search || url.search === '?lumitalk_preview=1');

const matchesGushiwenChapter = (url: URL) =>
  isGushiwenOrigin(url) && !url.search && GUSHIWEN_CHAPTER_PATH.test(url.pathname);

export const gushiwenGuwenSource = {
  label: '古诗文网·古籍',
  supportsChapterContinuation: true,
  chapterFetchConcurrency: 4,
  matchesCatalogUrl: matchesGushiwenCatalog,
  matchesBookUrl: matchesGushiwenBook,
  matchesChapterUrl: matchesGushiwenChapter,

  parseCatalog(html: string, url: URL): BookSourceCatalog {
    if (!matchesGushiwenCatalog(url)) throw new Error('古诗文网古籍目录地址格式不正确。');
    const pageParam = url.searchParams.get('p');
    const currentPage = pageParam ? Number(pageParam) : 1;
    const category = {
      id: 'gushiwen-guwen',
      label: '传世古籍',
      dimension: 'cognition' as const,
    };

    const books = new Map<string, BookSourceBookItem>();
    const cards = html.split(/<div\b[^>]*class=["']sonspic["'][^>]*>/i).slice(1);
    for (const card of cards) {
      const linkMatch = /<a\b[^>]*href=["'](\/guwen\/book_([a-z0-9]{6,24})\.aspx)["'][^>]*>([\s\S]*?)<\/a>/i.exec(card);
      if (!linkMatch) continue;
      const [, relHref, bookId, rawTitle] = linkMatch;
      if (!relHref || !bookId || !rawTitle) continue;
      const title = cleanText(rawTitle);
      if (!title || books.has(bookId)) continue;
      const bookUrl = `${GUSHIWEN_ORIGIN}${relHref}`;

      const tags = [...card.matchAll(/<div\b[^>]*class=["']book-tag["'][^>]*>\s*<span[^>]*>([\s\S]*?)<\/span>/gi)]
        .map((m) => cleanText(m[1] ?? ''))
        .filter(Boolean);
      const author = tags[0] || '古籍佚名';
      const desc = cleanText(tags.slice(1).join(' · '));

      const coverMatch = /<img\b[^>]*src=["'](https?:\/\/[^"']+\.(?:jpg|jpeg|png|webp))["']/i.exec(card);

      books.set(bookId, {
        id: `gushiwen-${bookId}`,
        code: bookId,
        title: title.slice(0, 200),
        author: author.slice(0, 120),
        categoryId: category.id,
        dimension: 'cognition',
        format: 'txt',
        path: `guwen/${bookId}.txt`,
        sizeBytes: 0,
        downloadUrl: bookUrl,
        ...(coverMatch?.[1] ? { coverUrl: coverMatch[1].replace(/^http:\/\//i, 'https://') } : {}),
        ...(desc ? { description: desc.slice(0, 280) } : {}),
      });
    }

    const nextPage = currentPage + 1;
    const nextPageUrl = html.includes(`default.aspx?p=${nextPage}`)
      ? `${GUSHIWEN_ORIGIN}/guwen/default.aspx?p=${nextPage}`
      : undefined;

    return {
      schemaVersion: 1,
      sourceName: '古诗文网 · 古籍典藏',
      updatedAt: new Date().toISOString(),
      basePath: `${GUSHIWEN_ORIGIN}/`,
      categories: [category],
      books: [...books.values()],
      ...(nextPageUrl ? { nextPageUrl } : {}),
    };
  },

  parseBook(html: string, url: URL): PublicWebnovelBookDirectory {
    if (!matchesGushiwenBook(url)) throw new Error('古诗文网古籍地址格式不正确。');
    const h1 = /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1] ?? '';
    const title = cleanText(h1) || '未命名古籍';
    const authorMatch = /<div\b[^>]*class=["']book-tag["'][^>]*>\s*<span[^>]*>([^<]+)<\/span>/i.exec(html);
    const author = cleanText(authorMatch?.[1] ?? '') || '古籍佚名';

    const chapters: PublicWebnovelBookDirectory['chapters'] = [];
    const seen = new Set<string>();
    const chRe = /<a\b[^>]*href=["']([^"']*\/guwen\/bookv_[a-z0-9]{6,24}\.aspx)["'][^>]*>([\s\S]*?)<\/a>/gi;
    for (const match of html.matchAll(chRe)) {
      const chUrl = resolveSameOrigin(match[1], url, GUSHIWEN_ORIGIN);
      if (!chUrl || !matchesGushiwenChapter(chUrl) || seen.has(chUrl.href)) continue;
      const chId = GUSHIWEN_CHAPTER_PATH.exec(chUrl.pathname)?.[1];
      const chTitle = cleanText(match[2]);
      if (!chId || !chTitle) continue;
      seen.add(chUrl.href);
      chapters.push({ id: chId, title: chTitle, url: chUrl.href });
    }
    if (chapters.length === 0) throw new Error('古诗文网未解析到该古籍的卷章目录。');
    return { title, author, chapters, totalChapters: chapters.length };
  },

  parseChapterBody(html: string): string {
    const content = extractDivInnerHtml(html, /<div\b[^>]*class=["'][^"']*\bcontson\b[^"']*["'][^>]*>/i);
    if (!content) return '';
    return extractParagraphs(content, GUSHIWEN_BOILERPLATE);
  },
};
