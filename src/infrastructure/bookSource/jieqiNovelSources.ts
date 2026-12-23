import type { BookSourceBookItem, BookSourceCatalog } from '../../domain/types';
import { decodeXmlEntities } from './opdsParser';

function cleanText(html = ''): string {
  return decodeXmlEntities(html.replace(/<[^>]+>/g, '').replace(/&nbsp;/gi, ' '))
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
  const cleaned = rawContent.replace(/<(?:script|style|noscript|ins)\b[^>]*>[\s\S]*?<\/(?:script|style|noscript|ins)>/gi, '');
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
  if (/[\\\u0000-\u001f]|(?:^|\/)(?:\.|%2e){1,2}(?=[/?#]|$)/i.test(trimmed)) return undefined;
  try {
    const resolved = new URL(trimmed, base);
    if (resolved.origin !== origin || resolved.username || resolved.password || resolved.hash) return undefined;
    return resolved;
  } catch {
    return undefined;
  }
}

interface SimpleWebnovelConfig {
  readonly idPrefix: string;
  readonly label: string;
  readonly origin: string;
  readonly catalogUrl: string;
  readonly catalogPathRe: RegExp;
  readonly bookPathRe: RegExp;
  readonly chapterPathRe: RegExp;
  readonly bodyDivRe: RegExp;
  readonly boilerplateRe: RegExp;
  readonly categoryLabel?: string;
  readonly dimension?: BookSourceBookItem['dimension'];
  readonly searchUrlTemplate?: string;
  readonly matchesSearchUrl?: (url: URL) => boolean;
  readonly parseSearchItems?: (html: string, url: URL, categoryId: string, dimension: BookSourceBookItem['dimension']) => BookSourceBookItem[];
  readonly deriveCoverUrl?: (bookUrl: URL, cardHtml: string, url: URL) => string | undefined;
  readonly parseNextPage?: (html: string, url: URL) => string | undefined;
  readonly parseCatalogBookId: (pathname: string) => string | undefined;
  readonly parseChapterPair: (pathname: string) => { bookId: string; chapterId: string } | undefined;
  readonly parseBookId: (pathname: string) => string | undefined;
}

function createSimpleWebnovelSource(config: SimpleWebnovelConfig) {
  const category = {
    id: `${config.idPrefix}-latest`,
    label: config.categoryLabel ?? '最近更新',
    dimension: config.dimension ?? 'sunshine',
  } as const;

  const isOriginUrl = (url: URL) =>
    url.origin === config.origin && !url.username && !url.password && !url.hash;

  const matchesCatalogUrl = (url: URL) =>
    (isOriginUrl(url) && !url.search && config.catalogPathRe.test(url.pathname)) ||
    Boolean(config.matchesSearchUrl?.(url));

  const matchesBookUrl = (url: URL) =>
    isOriginUrl(url) && config.bookPathRe.test(url.pathname) &&
    (!url.search || url.search === '?lumitalk_preview=1');

  const matchesChapterUrl = (url: URL) =>
    isOriginUrl(url) && !url.search && config.chapterPathRe.test(url.pathname);

  const parseCatalog = (html: string, url: URL): BookSourceCatalog => {
    if (!matchesCatalogUrl(url)) throw new Error(`${config.label}目录地址格式不正确。`);
    const isSearch = Boolean(config.matchesSearchUrl?.(url));
    if (isSearch && config.parseSearchItems) {
      const searchCategory = {
        id: `${config.idPrefix}-search`,
        label: '搜索结果',
        dimension: category.dimension,
      } as const;
      const searchBooks = config.parseSearchItems(html, url, searchCategory.id, searchCategory.dimension);
      return {
        schemaVersion: 1,
        sourceName: config.label,
        updatedAt: new Date().toISOString(),
        basePath: config.catalogUrl,
        categories: [searchCategory],
        books: searchBooks,
        ...(config.searchUrlTemplate ? { searchUrlTemplate: config.searchUrlTemplate } : {}),
      };
    }
    const books = new Map<string, BookSourceBookItem>();

    for (const rowMatch of html.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)) {
      const row = rowMatch[1] ?? '';
      const anchors = [...row.matchAll(/<a\b[^>]*\bhref=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)];
      let bookUrl: URL | undefined;
      let bookId: string | undefined;
      let title = '';
      for (const [, href, inner] of anchors) {
        const candidate = resolveSameOrigin(href, url, config.origin);
        if (!candidate || candidate.search || !config.bookPathRe.test(candidate.pathname)) continue;
        const id = config.parseCatalogBookId(candidate.pathname);
        const text = cleanText(inner);
        if (!id || !text || text.length < 2) continue;
        bookUrl = candidate;
        bookId = id;
        title = text;
        break;
      }
      if (!bookUrl || !bookId || !title || books.has(bookId)) continue;
      // 手机看书等站点会把「[分类]书名 作者:xxx 日期 简介：xxx」全部包在同一个 <a> 内，自动拆分清洗
      let cleanTitle = title;
      let extractedAuthor = '';
      let extractedDesc = '';
      if (title.includes('作者:') || title.includes('作者：')) {
        const parts = title.match(/^(?:\[[^\]]+\]\s*)?([\s\S]+?)\s+作者[:：]\s*([^\s\d]+?)(?:\s*\d{4}-\d{2}-\d{2})?(?:\s*简介[:：]([\s\S]*))?$/);
        if (parts?.[1]) {
          cleanTitle = parts[1].trim();
          extractedAuthor = (parts[2] ?? '').trim();
          extractedDesc = (parts[3] ?? '').trim();
        }
      }
      const author =
        extractedAuthor ||
        cleanText(row.match(/<span\b[^>]*\bclass=["']s5["'][^>]*>([\s\S]*?)<\/span>/i)?.[1]) ||
        cleanText(row.match(/作者[：:]\s*([^<\n]{1,30})/i)?.[1]) ||
        '未知作者';
      const genre = cleanText(row.match(/<span\b[^>]*\bclass=["']s1["'][^>]*>([\s\S]*?)<\/span>/i)?.[1]).replace(/^\[|\]$/g, '');
      const coverUrl = config.deriveCoverUrl?.(bookUrl, row, url);
      const recordId = `${config.idPrefix}-${bookId.replace(/[^a-zA-Z0-9_-]/g, '-')}`;
      books.set(bookId, {
        id: recordId,
        code: recordId,
        title: cleanTitle.slice(0, 120),
        author: author.slice(0, 80),
        categoryId: category.id,
        dimension: category.dimension,
        description: [genre, extractedDesc].filter(Boolean).join(' · ').slice(0, 480),
        format: 'txt',
        path: `${config.idPrefix}/${bookId}.txt`,
        sizeBytes: 0,
        downloadUrl: bookUrl.href,
        preview: { format: 'txt', sizeBytes: 0, url: `${bookUrl.href}?lumitalk_preview=1` },
        ...(coverUrl ? { coverUrl } : {}),
      });
    }

    if (!books.size && !isSearch) throw new Error(`${config.label}目录暂未返回可用书目。`);
    const nextPageUrl = isSearch ? undefined : config.parseNextPage?.(html, url);
    return {
      schemaVersion: 1,
      sourceName: config.label,
      updatedAt: new Date().toISOString(),
      basePath: config.catalogUrl,
      categories: [category],
      books: [...books.values()],
      ...(config.searchUrlTemplate ? { searchUrlTemplate: config.searchUrlTemplate } : {}),
      ...(nextPageUrl ? { nextPageUrl } : {}),
    };
  };

  const parseBook = (html: string, url: URL) => {
    const bookId = config.parseBookId(url.pathname);
    if (!bookId || !matchesBookUrl(url)) throw new Error(`${config.label}小说地址格式不正确。`);
    const rawH1 = (html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? '').replace(/<i\b[^>]*>[\s\S]*?<\/i>/gi, '');
    const title =
      cleanText(html.match(/<meta\b[^>]*\bproperty=["']og:title["'][^>]*\bcontent=["']([^"']+)["']/i)?.[1]) ||
      cleanText(rawH1) ||
      config.label;
    const author =
      cleanText(html.match(/<meta\b[^>]*\bproperty=["']og:novel:author["'][^>]*\bcontent=["']([^"']+)["']/i)?.[1]) ||
      cleanText(html.match(/作者[：:]\s*(?:<a\b[^>]*>)?([^<\n]{1,40})/i)?.[1]) ||
      '未知作者';

    const listHtml =
      extractDivInnerHtml(html, /<div\b[^>]*\bid=["']list["'][^>]*>/i) || html;
    const chapters = new Map<string, { id: string; title: string; url: string }>();
    for (const [, href, inner] of listHtml.matchAll(/<a\b[^>]*\bhref=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
      const chUrl = resolveSameOrigin(href, url, config.origin);
      if (!chUrl || !matchesChapterUrl(chUrl)) continue;
      const pair = config.parseChapterPair(chUrl.pathname);
      if (!pair || pair.bookId !== bookId || chapters.has(pair.chapterId)) continue;
      const chTitle = cleanText(inner);
      if (!chTitle || /^(?:开始阅读|立即阅读|加入书架|返回目录|TXT下载)$/.test(chTitle)) continue;
      chapters.set(pair.chapterId, { id: pair.chapterId, title: chTitle.slice(0, 120), url: chUrl.href });
    }
    const ordered = [...chapters.values()].sort((a, b) => Number(a.id) - Number(b.id));
    return { title: title.replace(/最新章节.*$/, '').trim() || config.label, author, chapters: ordered };
  };

  const parseChapterBody = (html: string) =>
    extractParagraphs(extractDivInnerHtml(html, config.bodyDivRe), config.boilerplateRe);

  return {
    label: config.label,
    supportsChapterContinuation: true,
    ...(config.searchUrlTemplate ? { searchUrlTemplate: config.searchUrlTemplate } : {}),
    matchesCatalogUrl,
    matchesBookUrl,
    matchesChapterUrl,
    parseCatalog,
    parseBook,
    parseChapterBody,
  };
}

// 1. 得奇小说网新站（www.deqitxt.com，简体中文日更，带高清封面）
export const DEQITXT_CATALOG_URL = 'https://www.deqitxt.com/';
export const DEQITXT_SEARCH_URL_TEMPLATE = 'https://www.deqitxt.com/so/so.aspx?key={searchTerms}';
export const deqitxtWebnovelSource = createSimpleWebnovelSource({
  idPrefix: 'deqitxt',
  label: '得奇小说网',
  origin: 'https://www.deqitxt.com',
  catalogUrl: DEQITXT_CATALOG_URL,
  catalogPathRe: /^\/(?:lianzai(?:\/\d{1,4})?)?$/,
  bookPathRe: /^\/([1-9]\d{0,9})\/$/,
  chapterPathRe: /^\/([1-9]\d{0,9})\/([1-9]\d{0,10})\.html$/,
  bodyDivRe: /<div\b[^>]*\bclass=["'][^"']*\bcon\b[^"']*["'][^>]*>/i,
  boilerplateRe: /^(?:本小?章未完|请点击下一页|点击下一页继续阅读|请记住本书首发域名|手机版阅读网址|最新网址|得奇小说网)/,
  searchUrlTemplate: DEQITXT_SEARCH_URL_TEMPLATE,
  matchesSearchUrl: (url) =>
    url.origin === 'https://www.deqitxt.com' &&
    !url.username &&
    !url.password &&
    !url.hash &&
    url.pathname === '/so/so.aspx' &&
    Boolean(url.searchParams.get('key')?.trim()) &&
    (url.searchParams.get('key')?.length ?? 0) <= 200,
  parseSearchItems: (html, url, categoryId, dimension) => {
    const books = new Map<string, BookSourceBookItem>();
    const blocks = html.split(/<div\b[^>]*\bclass=["']item["'][^>]*>/i).slice(1);
    for (const block of blocks) {
      const h3Match = /<h3[^>]*>\s*<a\b[^>]*\bhref=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i.exec(block);
      if (!h3Match?.[1]) continue;
      const bookUrl = resolveSameOrigin(h3Match[1], url, 'https://www.deqitxt.com');
      const bookId = bookUrl && !bookUrl.search ? bookUrl.pathname.match(/^\/([1-9]\d{0,9})\/$/)?.[1] : undefined;
      const title = cleanText(h3Match[2] ?? '');
      if (!bookUrl || !bookId || !title || books.has(bookId)) continue;
      const author = cleanText(block.match(/作者[：:]\s*([^<\n]{1,40})/i)?.[1]) || '未知作者';
      const spans = [...block.matchAll(/<span[^>]*>([\s\S]*?)<\/span>/gi)].map((m) => cleanText(m[1])).filter(Boolean);
      const cover = resolveSameOrigin(block.match(/<img\b[^>]*\bsrc=["']([^"']+)["']/i)?.[1], url, 'https://www.deqitxt.com');
      const coverUrl = cover?.pathname.startsWith('/files/cover/') ? cover.href : undefined;
      const recordId = `deqitxt-${bookId}`;
      books.set(bookId, {
        id: recordId,
        code: recordId,
        title: title.slice(0, 120),
        author: author.slice(0, 80),
        categoryId,
        dimension,
        description: spans.slice(0, 3).join(' · ').slice(0, 240),
        format: 'txt',
        path: `deqitxt/${bookId}.txt`,
        sizeBytes: 0,
        downloadUrl: bookUrl.href,
        preview: { format: 'txt', sizeBytes: 0, url: `${bookUrl.href}?lumitalk_preview=1` },
        ...(coverUrl ? { coverUrl } : {}),
      });
    }
    return [...books.values()];
  },
  deriveCoverUrl: (_bookUrl, row, url) => {
    const cover = resolveSameOrigin(row.match(/<img\b[^>]*\bsrc=["']([^"']+)["']/i)?.[1], url, 'https://www.deqitxt.com');
    return cover?.pathname.startsWith('/files/cover/') ? cover.href : undefined;
  },
  parseCatalogBookId: (p) => p.match(/^\/([1-9]\d{0,9})\/$/)?.[1],
  parseBookId: (p) => p.match(/^\/([1-9]\d{0,9})\/$/)?.[1],
  parseChapterPair: (p) => {
    const m = p.match(/^\/([1-9]\d{0,9})\/([1-9]\d{0,10})\.html$/);
    return m?.[1] && m[2] ? { bookId: m[1], chapterId: m[2] } : undefined;
  },
});

// 2. 手机看书（www.sjks88.com，简体中文当日更新，含二次元/网游/玄幻/同人）
export const SJKS88_CATALOG_URL = 'https://www.sjks88.com/latest/';
export const sjks88WebnovelSource = createSimpleWebnovelSource({
  idPrefix: 'sjks88',
  label: '手机看书',
  origin: 'https://www.sjks88.com',
  catalogUrl: SJKS88_CATALOG_URL,
  catalogPathRe: /^\/(?:latest\/(?:index_\d{1,4}\.html)?)?$/,
  bookPathRe: /^\/[a-zA-Z0-9]+\/([1-9]\d{0,9})\.html$/,
  chapterPathRe: /^\/[a-zA-Z0-9]+\/([1-9]\d{0,9})\/([1-9]\d{0,9})\.html$/,
  bodyDivRe: /<div\b[^>]*\bclass=["'][^"']*\bcontent\b[^"']*["'][^>]*>/i,
  boilerplateRe: /^(?:作者：|简介：|手机小说|手机看书|请记住本书|最新章节)/,
  parseCatalogBookId: (p) => p.match(/^\/[a-zA-Z0-9]+\/([1-9]\d{0,9})\.html$/)?.[1],
  parseBookId: (p) => p.match(/^\/[a-zA-Z0-9]+\/([1-9]\d{0,9})\.html$/)?.[1],
  parseChapterPair: (p) => {
    const m = p.match(/^\/[a-zA-Z0-9]+\/([1-9]\d{0,9})\/([1-9]\d{0,9})\.html$/);
    return m?.[1] && m[2] ? { bookId: m[1], chapterId: m[2] } : undefined;
  },
  parseNextPage: (html, url) => {
    const current = Number(url.pathname.match(/index_(\d+)\.html$/)?.[1] ?? 1);
    const nextPath = `/latest/index_${current + 1}.html`;
    return html.includes(nextPath) ? `https://www.sjks88.com${nextPath}` : undefined;
  },
});

// 3. 西红柿小说（www.fanqianxs.com，番茄系简体中文热门日更）
export const FANQIANXS_CATALOG_URL = 'https://www.fanqianxs.com/';
export const fanqianxsWebnovelSource = createSimpleWebnovelSource({
  idPrefix: 'fanqianxs',
  label: '西红柿小说',
  origin: 'https://www.fanqianxs.com',
  catalogUrl: FANQIANXS_CATALOG_URL,
  catalogPathRe: /^\/$/,
  bookPathRe: /^\/book\/([1-9]\d{0,9})\/$/,
  chapterPathRe: /^\/html\/([1-9]\d{0,9})\/([1-9]\d{0,10})\.html$/,
  bodyDivRe: /<div\b[^>]*\bid=["']htmlContent["'][^>]*>/i,
  boilerplateRe: /^(?:西红柿小说|请记住本书首发域名|手机版阅读网址|最新网址|本章未完)/,
  deriveCoverUrl: (bookUrl) => {
    const id = bookUrl.pathname.match(/^\/book\/([1-9]\d{0,9})\/$/)?.[1];
    if (!id) return undefined;
    const prefix = id.length > 3 ? id.slice(0, -3) : '0';
    return `https://www.fanqianxs.com/img/${prefix}/${id}.jpg`;
  },
  parseCatalogBookId: (p) => p.match(/^\/book\/([1-9]\d{0,9})\/$/)?.[1],
  parseBookId: (p) => p.match(/^\/book\/([1-9]\d{0,9})\/$/)?.[1],
  parseChapterPair: (p) => {
    const m = p.match(/^\/html\/([1-9]\d{0,9})\/([1-9]\d{0,10})\.html$/);
    return m?.[1] && m[2] ? { bookId: m[1], chapterId: m[2] } : undefined;
  },
});

// 4. 燃文小说（www.ranwena.com，经典简体中文热门日更）
export const RANWENA_CATALOG_URL = 'https://www.ranwena.com/';
export const ranwenaWebnovelSource = createSimpleWebnovelSource({
  idPrefix: 'ranwena',
  label: '燃文小说',
  origin: 'https://www.ranwena.com',
  catalogUrl: RANWENA_CATALOG_URL,
  catalogPathRe: /^\/$/,
  bookPathRe: /^\/files\/article\/(\d{1,5})\/(\d{1,10})\/$/,
  chapterPathRe: /^\/files\/article\/(\d{1,5})\/(\d{1,10})\/(\d{1,10})\.html$/,
  bodyDivRe: /<div\b[^>]*\bid=["']htmlContent["'][^>]*>/i,
  boilerplateRe: /^(?:燃文小说|请记住本书首发域名|手机版阅读网址|最新网址|本章未完)/,
  deriveCoverUrl: (bookUrl) => {
    const m = bookUrl.pathname.match(/^\/files\/article\/(\d{1,5})\/(\d{1,10})\/$/);
    return m?.[1] && m[2] ? `https://www.ranwena.com/img/${m[1]}/${m[2]}.jpg` : undefined;
  },
  parseCatalogBookId: (p) => p.match(/^\/files\/article\/(\d{1,5})\/(\d{1,10})\/$/)?.[2],
  parseBookId: (p) => p.match(/^\/files\/article\/(\d{1,5})\/(\d{1,10})\/$/)?.[2],
  parseChapterPair: (p) => {
    const m = p.match(/^\/files\/article\/(\d{1,5})\/(\d{1,10})\/(\d{1,10})\.html$/);
    return m?.[2] && m[3] ? { bookId: m[2], chapterId: m[3] } : undefined;
  },
});
