import type { BookSourceBookItem, BookSourceCatalog } from '../../domain/types';
import { decodeXmlEntities } from './opdsParser';

function cleanText(html = ''): string {
  return decodeXmlEntities(html.replace(/<[^>]+>/g, '').replace(/&nbsp;/gi, ' '))
    .replace(/\s+/g, ' ')
    .trim();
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

interface PoMobileConfig {
  readonly idPrefix: string;
  readonly label: string;
  readonly origin: string;
  readonly catalogUrl: string;
}

function createPoMobileAdultSource(config: PoMobileConfig) {
  const CATALOG_PATH = /^\/full\/([1-9]\d{0,4})\/$/;
  const BOOK_PATH = /^\/(\d{1,6})\/(\d{1,10})(?:_([1-9]\d{0,3}))?\/$/;
  const CHAPTER_PATH = /^\/(\d{1,6})\/(\d{1,10})\/(\d{1,12})\.html$/;
  const LIST_PAGE_SIZE = 20;
  const MAX_LIST_PAGE = 500;
  const CATEGORY = { id: `${config.idPrefix}-full`, label: '成人精选', dimension: 'care' } as const;

  const isSiteUrl = (url: URL) =>
    url.origin === config.origin && !url.username && !url.password && !url.hash;

  const matchesCatalogUrl = (url: URL) =>
    isSiteUrl(url) && !url.search && CATALOG_PATH.test(url.pathname);

  const matchesBookUrl = (url: URL) => {
    if (!isSiteUrl(url)) return false;
    const m = url.pathname.match(BOOK_PATH);
    if (!m?.[1] || !m[2] || m[3]) return false;
    return !url.search || url.search === '?lumitalk_preview=1';
  };

  const matchesChapterCatalogPageUrl = (url: URL, bookUrl?: URL): boolean => {
    if (!isSiteUrl(url) || url.search) return false;
    const m = url.pathname.match(BOOK_PATH);
    if (!m?.[1] || !m[2]) return false;
    const page = m[3] ? Number(m[3]) : 1;
    if (!Number.isSafeInteger(page) || page < 1 || page > MAX_LIST_PAGE) return false;
    if (bookUrl) {
      const bm = bookUrl.pathname.match(BOOK_PATH);
      if (!bm?.[1] || !bm[2] || bm[1] !== m[1] || bm[2] !== m[2]) return false;
    }
    return true;
  };

  const resolveChapterCatalogPageUrl = (bookUrl: URL, chapterIndex: number): URL | undefined => {
    const m = bookUrl.pathname.match(BOOK_PATH);
    if (!m?.[1] || !m[2]) return undefined;
    const page = Math.floor(Math.max(0, chapterIndex) / LIST_PAGE_SIZE) + 1;
    if (page > MAX_LIST_PAGE) return undefined;
    return new URL(page === 1 ? `/${m[1]}/${m[2]}/` : `/${m[1]}/${m[2]}_${page}/`, config.origin);
  };

  const matchesChapterUrl = (url: URL) =>
    isSiteUrl(url) && !url.search && CHAPTER_PATH.test(url.pathname);

  const parseCatalog = (html: string, url: URL): BookSourceCatalog => {
    if (!matchesCatalogUrl(url)) throw new Error(`${config.label}目录地址格式不正确。`);
    const books = new Map<string, BookSourceBookItem>();

    for (const block of html.matchAll(/<div\b[^>]*\bclass=["']content_link["'][^>]*>([\s\S]*?)<\/div>/gi)) {
      const card = block[1] ?? '';
      const titleMatch = card.match(/<p\b[^>]*\bclass=["']p2["'][^>]*>\s*<a\b[^>]*\bhref=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i);
      const bookUrl = resolveSameOrigin(titleMatch?.[1], url, config.origin);
      const pathMatch = bookUrl?.pathname.match(BOOK_PATH);
      const title = cleanText(titleMatch?.[2]);
      if (!bookUrl || !pathMatch?.[1] || !pathMatch[2] || bookUrl.search || !title) continue;
      const key = `${pathMatch[1]}-${pathMatch[2]}`;
      if (books.has(key)) continue;

      const genre = cleanText(card.match(/<p\b[^>]*\bclass=["']p1["'][^>]*>([\s\S]*?)<\/p>/i)?.[1]).replace(/^\[|\]$/g, '');
      const author = cleanText(card.match(/<p\b[^>]*\bclass=["']p3["'][^>]*>([\s\S]*?)<\/p>/i)?.[1]) || '未知作者';
      const id = `${config.idPrefix}-${key}`;
      books.set(key, {
        id,
        code: id,
        title: title.slice(0, 120),
        author: author.slice(0, 80),
        categoryId: CATEGORY.id,
        dimension: CATEGORY.dimension,
        description: genre ? `${genre} · 18+` : '18+ 中文连载/完本',
        format: 'txt',
        path: `${config.idPrefix}/${key}.txt`,
        sizeBytes: 0,
        downloadUrl: bookUrl.href,
        preview: { format: 'txt', sizeBytes: 0, url: `${bookUrl.href}?lumitalk_preview=1` },
      });
    }

    if (!books.size) throw new Error(`${config.label}目录暂未返回可用书目。`);
    const page = Number(url.pathname.match(CATALOG_PATH)?.[1] ?? 1);
    const nextPath = `/full/${page + 1}/`;
    const nextPageUrl = html.includes(`href="${nextPath}"`) ? `${config.origin}${nextPath}` : undefined;

    return {
      schemaVersion: 1,
      sourceName: config.label,
      updatedAt: new Date().toISOString(),
      basePath: `${config.origin}/`,
      categories: [CATEGORY],
      books: [...books.values()],
      ...(nextPageUrl ? { nextPageUrl } : {}),
    };
  };

  const parseBook = (html: string, url: URL) => {
    const match = url.pathname.match(BOOK_PATH);
    if (!match?.[1] || !match[2] || (!matchesBookUrl(url) && !matchesChapterCatalogPageUrl(url))) {
      throw new Error(`${config.label}作品地址格式不正确。`);
    }
    const [, dir, bookId, rawPage] = match;
    const page = rawPage ? Number(rawPage) : 1;
    const title = cleanText(html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1]) || config.label;
    const author =
      cleanText(html.match(/作者[：:]\s*(?:<a\b[^>]*>)?([^<\n]{1,40})/i)?.[1]) ||
      '未知作者';

    // 手机版书页包含两个 <ul class="p2">：首个为倒序「最新章节」，最后一个为当页正序分页目录（每页 20 章）。
    const p2Lists = [...html.matchAll(/<ul\b[^>]*\bclass=["'][^"']*\bp2\b[^"']*["'][^>]*>([\s\S]*?)<\/ul>/gi)];
    const hasPagedMarker = /<option\b[^>]*value=["'][^"']*_\d+\/#all["']/i.test(html) ||
      new RegExp(`href=["']\\/${dir}\\/${bookId}_\\d+\\/(?:#all)?["']`, 'i').test(html);
    const listHtml = p2Lists.length >= 2
      ? p2Lists[p2Lists.length - 1]![1] ?? html
      : p2Lists.length === 1 && hasPagedMarker
        ? p2Lists[0]![1] ?? html
        : html;

    const chapters = new Map<string, { id: string; title: string; url: string }>();
    for (const [, href, rawTitle] of listHtml.matchAll(/<a\b[^>]*\bhref=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
      const chUrl = resolveSameOrigin(href, url, config.origin);
      if (!chUrl || !matchesChapterUrl(chUrl)) continue;
      const cm = chUrl.pathname.match(CHAPTER_PATH);
      if (cm?.[1] !== dir || cm[2] !== bookId || !cm[3] || chapters.has(cm[3])) continue;
      const chTitle = cleanText(rawTitle);
      if (!chTitle || /^(?:立即阅读|开始阅读|继续阅读|加入书架|返回目录|TXT下载|查看目录|倒序|正序)$/.test(chTitle)) continue;
      chapters.set(cm[3], { id: cm[3], title: chTitle.slice(0, 120), url: chUrl.href });
    }
    const ordered = [...chapters.values()].sort((a, b) => Number(a.id) - Number(b.id));

    if (!hasPagedMarker) {
      return { title, author, chapters: ordered };
    }

    let maxPage = page;
    const optRe = new RegExp(`\\/${dir}\\/${bookId}_(\\d{1,3})\\/(?:#all)?`, 'gi');
    for (const pm of html.matchAll(optRe)) {
      const num = Number(pm[1]);
      if (Number.isSafeInteger(num) && num > maxPage && num <= MAX_LIST_PAGE) {
        maxPage = num;
      }
    }
    const chapterOffset = (page - 1) * LIST_PAGE_SIZE;
    if (maxPage > page) {
      return {
        title,
        author,
        chapters: ordered,
        chapterOffset,
        lastChapterCatalogUrl: `${config.origin}/${dir}/${bookId}_${maxPage}/`,
      };
    }
    return {
      title,
      author,
      chapters: ordered,
      chapterOffset,
      totalChapters: chapterOffset + ordered.length,
    };
  };

  const parseChapterBody = (html: string): string => {
    const open = /<div\b[^>]*\bid=["']novelcontent["'][^>]*>/i.exec(html);
    if (!open) return '';
    const start = open.index + open[0].length;
    const end = html.indexOf('</div>', start);
    const raw = (end > start ? html.slice(start, end) : html.slice(start))
      .replace(/<(?:script|style|noscript)\b[^>]*>[\s\S]*?<\/(?:script|style|noscript)>/gi, '');
    return raw
      .split(/<br\s*\/?>|<\/?(?:p|div)\b[^>]*>/gi)
      .map((line) => cleanText(line))
      .filter((line) => line && !/^(?:加入书签|上一章|下一章|返回目录|报错|本章未完|请记住本书)/.test(line))
      .join('\n\n');
  };

  return {
    label: config.label,
    supportsChapterContinuation: true,
    matchesCatalogUrl,
    matchesBookUrl,
    matchesChapterCatalogPageUrl,
    resolveChapterCatalogPageUrl,
    matchesChapterUrl,
    parseCatalog,
    parseBook,
    parseChapterBody,
  };
}

export const QINGRENYOUXI_CATALOG_URL = 'https://m.qingrenyouxi.com/full/1/';
export const qingrenyouxiAdultSource = createPoMobileAdultSource({
  idPrefix: 'qingrenyouxi',
  label: 'PO文阁',
  origin: 'https://m.qingrenyouxi.com',
  catalogUrl: QINGRENYOUXI_CATALOG_URL,
});

export const YUWANGSHE_CATALOG_URL = 'https://m.yuwangshe.one/full/1/';
export const yuwangsheAdultSource = createPoMobileAdultSource({
  idPrefix: 'yuwangshe',
  label: '欲望社',
  origin: 'https://m.yuwangshe.one',
  catalogUrl: YUWANGSHE_CATALOG_URL,
});

// 3. 海棠文学（m.haitangwx.com，简体中文 18+ 完本/连载，带封面与 <article id="nr"> 纯文字正文）
export const HAITANGWX_CATALOG_URL = 'https://m.haitangwx.com/full/1/';
const HT_ORIGIN = 'https://m.haitangwx.com';
const HT_COVER_ORIGIN = 'https://img.haitangwx.com';
const HT_CATALOG_PATH = /^\/full\/([1-9]\d{0,4})\/$/;
const HT_BOOK_PATH = /^\/book\/([1-9]\d{0,10})\.html$/;
const HT_LIST_PAGE_PATH = /^\/(\d{1,6})\/([1-9]\d{0,10})(?:_([1-9]\d{0,3}))?\/$/;
const HT_CHAPTER_PATH = /^\/(\d{1,6})\/([1-9]\d{0,10})\/([1-9]\d{0,12})\.html$/;
const HT_LIST_PAGE_SIZE = 40;
const HT_MAX_LIST_PAGE = 500;
const HT_CATEGORY = { id: 'haitangwx-full', label: '成人完本', dimension: 'care' } as const;

const isHtOrigin = (url: URL) =>
  url.origin === HT_ORIGIN && !url.username && !url.password && !url.hash;

function matchesHaitangListPage(url: URL, bookUrl?: URL): boolean {
  if (!isHtOrigin(url) || url.search) return false;
  const m = url.pathname.match(HT_LIST_PAGE_PATH);
  if (!m?.[1] || !m[2]) return false;
  const page = m[3] ? Number(m[3]) : 1;
  if (!Number.isSafeInteger(page) || page < 1 || page > HT_MAX_LIST_PAGE) return false;
  if (bookUrl) {
    const bookId = bookUrl.pathname.match(HT_BOOK_PATH)?.[1] ?? bookUrl.pathname.match(HT_LIST_PAGE_PATH)?.[2];
    if (!bookId || bookId !== m[2]) return false;
  }
  return true;
}

export const haitangwxAdultSource = {
  label: '海棠文学',
  supportsChapterContinuation: true,
  matchesCatalogUrl: (url: URL) => isHtOrigin(url) && !url.search && HT_CATALOG_PATH.test(url.pathname),
  matchesBookUrl: (url: URL) =>
    isHtOrigin(url) && HT_BOOK_PATH.test(url.pathname) &&
    (!url.search || url.search === '?lumitalk_preview=1'),
  matchesChapterCatalogPageUrl: matchesHaitangListPage,
  resolveChapterCatalogPageUrl(
    bookUrl: URL,
    chapterIndex: number,
    directory: { chapterCatalogPageBaseUrl?: string }
  ): URL | undefined {
    const baseRaw = directory.chapterCatalogPageBaseUrl;
    if (!baseRaw) return undefined;
    const baseUrl = resolveSameOrigin(baseRaw, bookUrl, HT_ORIGIN);
    const m = baseUrl?.pathname.match(HT_LIST_PAGE_PATH);
    if (!m?.[1] || !m[2]) return undefined;
    const page = Math.floor(Math.max(0, chapterIndex) / HT_LIST_PAGE_SIZE) + 1;
    if (page > HT_MAX_LIST_PAGE) return undefined;
    return new URL(page === 1 ? `/${m[1]}/${m[2]}/` : `/${m[1]}/${m[2]}_${page}/`, HT_ORIGIN);
  },
  matchesChapterUrl: (url: URL) => isHtOrigin(url) && !url.search && HT_CHAPTER_PATH.test(url.pathname),
  parseCatalog(html: string, url: URL): BookSourceCatalog {
    if (!haitangwxAdultSource.matchesCatalogUrl(url)) throw new Error('海棠文学目录地址格式不正确。');
    const books = new Map<string, BookSourceBookItem>();
    for (const match of html.matchAll(/<li\b[^>]*\bclass=["']tjimg["'][^>]*>([\s\S]*?)(?=<li\b[^>]*\bclass=["']tjimg["']|<\/ul>|$)/gi)) {
      const card = match[1] ?? '';
      const link = card.match(/<span\b[^>]*\bclass=["']xsm["'][^>]*>\s*<a\b[^>]*\bhref=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i)
        ?? card.match(/<a\b[^>]*\bhref=["'](\/book\/\d+\.html)["'][^>]*>([^<]+)<\/a>/i);
      const bookUrl = resolveSameOrigin(link?.[1], url, HT_ORIGIN);
      const bookId = bookUrl?.pathname.match(HT_BOOK_PATH)?.[1];
      const title = cleanText(link?.[2]);
      if (!bookUrl || !bookId || bookUrl.search || !title || books.has(bookId)) continue;
      const author = cleanText(card.match(/作者[：:]\s*(?:<a\b[^>]*>)?([^<\n]{1,40})/i)?.[1]) || '未知作者';
      const cover = resolveSameOrigin(card.match(/<img\b[^>]*\bsrc=["']([^"']+)["']/i)?.[1], url, HT_COVER_ORIGIN);
      const id = `haitangwx-${bookId}`;
      books.set(bookId, {
        id,
        code: id,
        title: title.slice(0, 120),
        author: author.slice(0, 80),
        categoryId: HT_CATEGORY.id,
        dimension: HT_CATEGORY.dimension,
        description: '18+ 简体中文完本',
        format: 'txt',
        path: `haitangwx/${bookId}.txt`,
        sizeBytes: 0,
        downloadUrl: bookUrl.href,
        preview: { format: 'txt', sizeBytes: 0, url: `${bookUrl.href}?lumitalk_preview=1` },
        ...(cover ? { coverUrl: cover.href } : {}),
      });
    }
    if (!books.size) throw new Error('海棠文学目录暂未返回可用书目。');
    const page = Number(url.pathname.match(HT_CATALOG_PATH)?.[1] ?? 1);
    const nextPath = `/full/${page + 1}/`;
    const nextPageUrl = html.includes(`href="${nextPath}"`) ? `${HT_ORIGIN}${nextPath}` : undefined;
    return {
      schemaVersion: 1,
      sourceName: '海棠文学',
      updatedAt: new Date().toISOString(),
      basePath: `${HT_ORIGIN}/`,
      categories: [HT_CATEGORY],
      books: [...books.values()],
      ...(nextPageUrl ? { nextPageUrl } : {}),
    };
  },
  parseBook(html: string, url: URL) {
    const listMatch = url.pathname.match(HT_LIST_PAGE_PATH);
    if (listMatch?.[1] && listMatch[2] && matchesHaitangListPage(url)) {
      const [, dir, bookId, rawPage] = listMatch;
      const page = rawPage ? Number(rawPage) : 1;
      const title = cleanText(html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1]).split(/[-_]/)[0]?.trim() || '海棠文学';
      const author = cleanText(html.match(/作者[：:]\s*(?:<a\b[^>]*>)?([^<\n]{1,40})/i)?.[1]) || '未知作者';
      const chapters = new Map<string, { id: string; title: string; url: string }>();
      for (const [, href, rawTitle] of html.matchAll(/<a\b[^>]*\bhref=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
        const chUrl = resolveSameOrigin(href, url, HT_ORIGIN);
        if (!chUrl || !haitangwxAdultSource.matchesChapterUrl(chUrl)) continue;
        const m = chUrl.pathname.match(HT_CHAPTER_PATH);
        if (m?.[1] !== dir || m[2] !== bookId || !m[3] || chapters.has(m[3])) continue;
        const chTitle = cleanText(rawTitle);
        if (!chTitle || /^(?:立即阅读|开始阅读|继续阅读|点击阅读|加入书架|返回目录|倒序|正序)$/.test(chTitle)) continue;
        chapters.set(m[3], { id: m[3], title: chTitle.slice(0, 120), url: chUrl.href });
      }
      const ordered = [...chapters.values()].sort((a, b) => Number(a.id) - Number(b.id));
      let maxLinkedPage = page;
      const pageRe = new RegExp(`href=["'](?:https?:\\/\\/m\\.haitangwx\\.com)?\\/${dir}\\/${bookId}_(\\d{1,3})\\/["']`, 'gi');
      for (const pm of html.matchAll(pageRe)) {
        const num = Number(pm[1]);
        if (Number.isSafeInteger(num) && num > maxLinkedPage && num <= HT_MAX_LIST_PAGE) {
          maxLinkedPage = num;
        }
      }
      const chapterOffset = (page - 1) * HT_LIST_PAGE_SIZE;
      const baseUrl = `${HT_ORIGIN}/${dir}/${bookId}/`;
      if (maxLinkedPage > page) {
        return {
          title,
          author,
          chapters: ordered,
          chapterOffset,
          chapterCatalogPageBaseUrl: baseUrl,
          lastChapterCatalogUrl: `${HT_ORIGIN}/${dir}/${bookId}_${maxLinkedPage}/`,
        };
      }
      return {
        title,
        author,
        chapters: ordered,
        chapterOffset,
        chapterCatalogPageBaseUrl: baseUrl,
        totalChapters: chapterOffset + ordered.length,
      };
    }

    const bookId = url.pathname.match(HT_BOOK_PATH)?.[1];
    if (!bookId || !haitangwxAdultSource.matchesBookUrl(url)) throw new Error('海棠文学作品地址格式不正确。');
    const title = cleanText(html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1]).split('-')[0]?.trim() || '海棠文学';
    const author = cleanText(html.match(/作者[：:]\s*(?:<a\b[^>]*>)?([^<\n]{1,40})/i)?.[1]) || '未知作者';
    // 手机版详情页只展示最新几章，优先跳转到完整目录页（/<dir>/<bookId>/）按第 1 章起正序读取
    const listHrefRe = new RegExp(`href=["']((?:https?:\\/\\/m\\.haitangwx\\.com)?\\/\\d{1,6}\\/${bookId}\\/)["']`, 'i');
    const listUrl = resolveSameOrigin(html.match(listHrefRe)?.[1], url, HT_ORIGIN);
    if (listUrl && matchesHaitangListPage(listUrl, url)) {
      return {
        title,
        author,
        chapters: [],
        chapterCatalogUrl: listUrl.href,
        chapterCatalogPageBaseUrl: listUrl.href,
      };
    }
    const chapters = new Map<string, { id: string; title: string; url: string }>();
    for (const [, href, rawTitle] of html.matchAll(/<a\b[^>]*\bhref=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
      const chUrl = resolveSameOrigin(href, url, HT_ORIGIN);
      if (!chUrl || !haitangwxAdultSource.matchesChapterUrl(chUrl)) continue;
      const m = chUrl.pathname.match(HT_CHAPTER_PATH);
      if (m?.[2] !== bookId || !m[3] || chapters.has(m[3])) continue;
      const chTitle = cleanText(rawTitle);
      if (!chTitle || /^(?:立即阅读|开始阅读|继续阅读|点击阅读|加入书架|返回目录|倒序|正序)$/.test(chTitle)) continue;
      chapters.set(m[3], { id: m[3], title: chTitle.slice(0, 120), url: chUrl.href });
    }
    return { title, author, chapters: [...chapters.values()].sort((a, b) => Number(a.id) - Number(b.id)) };
  },
  parseChapterBody(html: string): string {
    const open = /<article\b[^>]*\bid=["']nr["'][^>]*>/i.exec(html);
    if (!open) return '';
    const start = open.index + open[0].length;
    const end = html.indexOf('</article>', start);
    const raw = (end > start ? html.slice(start, end) : html.slice(start))
      .replace(/<(?:script|style|noscript)\b[^>]*>[\s\S]*?<\/(?:script|style|noscript)>/gi, '');
    return raw
      .split(/<br\s*\/?>|<\/?(?:p|div)\b[^>]*>/gi)
      .map((line) => cleanText(line))
      .filter((line) => line && !/^(?:加入书签|上一章|下一章|返回目录|报错|本章未完|海棠文学)/.test(line))
      .join('\n\n');
  },
};
