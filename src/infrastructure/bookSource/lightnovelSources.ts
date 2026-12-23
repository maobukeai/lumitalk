/**
 * 轻小说与动漫同人日更书源适配器集合（零新增依赖，实现 PublicWebnovelSource）
 *
 * 包含 4 套实测 >= 800 本、简体中文为主、2026-12 活跃/日更、免登录无 CF 的优质书源：
 * 1. 神凑轻小说文库（www.shencou.net）：约 5,000 部正统日本动漫轻小说（角川/电击/MF文库J等），高清书封；
 * 2. 同人小说网（www.trxs.cc）：约 2,400+ 本，日更 20+ 本，高清书封、作者与简介齐全；
 * 3. 全本同人小说网（www.qbtr.cc）：约 800 本精校全本轻小说/同人，日更 ~3 本；
 * 4. ESJ Zone（www.esjzone.cc）：日轻自翻与原创轻小说社区，每日更新，自动过滤 18+ 条目。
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
  const cleaned = rawContent
    .replace(/<(?:script|style|noscript|ins)\b[^>]*>[\s\S]*?<\/(?:script|style|noscript|ins)>/gi, '')
    .replace(/<img\b[^>]*>/gi, '');
  const fromP = [...cleaned.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)]
    .map((m) => cleanText(m[1] ?? ''))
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
// 1. 神凑轻小说文库（www.shencou.net）
// ---------------------------------------------------------------------------

export const SHENCOU_ORIGIN = 'https://www.shencou.net';
export const SHENCOU_CATALOG_URL = `${SHENCOU_ORIGIN}/modules/article/toplist.php?sort=lastupdate&page=1`;

const SHENCOU_BOOK_PATH = /^\/books\/read_(\d{1,8})\.html$/;
const SHENCOU_INDEX_PATH = /^\/read\/(\d{1,6})\/(\d{1,8})\/index\.html$/;
const SHENCOU_CHAPTER_PATH = /^\/read\/(\d{1,6})\/(\d{1,8})\/(\d{1,10})\.html$/;
const SHENCOU_BOILERPLATE = /(?:神凑轻小说|shencou|wowenku|轻小说文库|请记住本站|收藏书签)/i;

const isShencouOrigin = (url: URL) =>
  url.origin === SHENCOU_ORIGIN && !url.username && !url.password && !url.hash;

const matchesShencouCatalog = (url: URL) =>
  isShencouOrigin(url) &&
  url.pathname === '/modules/article/toplist.php' &&
  /^[1-9]\d{0,3}$/.test(url.searchParams.get('page') ?? '');

const matchesShencouBook = (url: URL) =>
  isShencouOrigin(url) &&
  (SHENCOU_BOOK_PATH.test(url.pathname) || SHENCOU_INDEX_PATH.test(url.pathname)) &&
  (!url.search || url.search === '?lumitalk_preview=1');

const matchesShencouChapter = (url: URL) =>
  isShencouOrigin(url) && !url.search && SHENCOU_CHAPTER_PATH.test(url.pathname);

export const shencouLightnovelSource = {
  label: '神凑轻小说',
  supportsChapterContinuation: true,
  chapterFetchConcurrency: 4,
  matchesCatalogUrl: matchesShencouCatalog,
  matchesBookUrl: matchesShencouBook,
  matchesChapterUrl: matchesShencouChapter,

  parseCatalog(html: string, url: URL): BookSourceCatalog {
    if (!matchesShencouCatalog(url)) throw new Error('神凑轻小说目录地址格式不正确。');
    const currentPage = Number(url.searchParams.get('page') ?? '1');
    const category = {
      id: 'shencou-latest',
      label: '最近更新',
      dimension: 'sunshine' as const,
    };

    const books = new Map<string, BookSourceBookItem>();
    const chunks = html.split(/width:382px/i).slice(1);
    for (const chunk of chunks) {
      const bookMatch = /href=["']https?:\/\/(?:www\.(?:shencou\.net|wowenku\.com))?\/books\/read_(\d{1,8})\.html["'][^>]*>([\s\S]*?)<\/a>/i.exec(chunk)
        ?? /href=["']\/books\/read_(\d{1,8})\.html["'][^>]*>([\s\S]*?)<\/a>/i.exec(chunk);
      const allLinks = [...chunk.matchAll(/href=["'](?:https?:\/\/www\.(?:shencou\.net|wowenku\.com))?\/books\/read_(\d{1,8})\.html["'][^>]*>([\s\S]*?)<\/a>/gi)];
      const titleLink = allLinks.find((m) => cleanText(m[2] ?? '').length > 0) ?? bookMatch;
      const bookId = titleLink?.[1];
      const title = cleanText(titleLink?.[2] ?? '');
      if (!bookId || !title || books.has(bookId)) continue;

      const authorMatch = /著作作者[：:]\s*([^·<\n]+)/.exec(chunk);
      const author = cleanText(authorMatch?.[1] ?? '') || '佚名';
      const coverMatch = /<img\b[^>]*src=["'](https?:\/\/[^"']+\.(?:jpg|jpeg|png|webp))["']/i.exec(chunk);
      const publisherMatch = /·来自\s*([^<\n]+)/.exec(chunk);
      const description = cleanText(publisherMatch?.[1] ?? '');

      books.set(bookId, {
        id: `shencou-${bookId}`,
        code: bookId,
        title: title.slice(0, 200),
        author: author.slice(0, 120),
        categoryId: category.id,
        dimension: 'sunshine',
        format: 'txt',
        path: `shencou/${bookId}.txt`,
        sizeBytes: 0,
        downloadUrl: `${SHENCOU_ORIGIN}/books/read_${bookId}.html`,
        ...(coverMatch?.[1] ? { coverUrl: coverMatch[1].replace(/^http:\/\//i, 'https://') } : {}),
        ...(description ? { description: `文库：${description}`.slice(0, 260) } : {}),
      });
    }

    const nextPage = currentPage + 1;
    let nextPageUrl: string | undefined;
    if (html.includes(`page=${nextPage}`)) {
      const next = new URL(url.href);
      next.searchParams.set('page', String(nextPage));
      nextPageUrl = next.href;
    }

    return {
      schemaVersion: 1,
      sourceName: '神凑轻小说文库',
      updatedAt: new Date().toISOString(),
      basePath: `${SHENCOU_ORIGIN}/`,
      categories: [category],
      books: [...books.values()],
      ...(nextPageUrl ? { nextPageUrl } : {}),
    };
  },

  parseBook(html: string, url: URL): PublicWebnovelBookDirectory {
    if (!matchesShencouBook(url)) throw new Error('神凑轻小说书籍地址格式不正确。');

    // 如果是书籍介绍页 (/books/read_XXX.html)，提取对应的目录页 /read/N/XXX/index.html
    if (SHENCOU_BOOK_PATH.test(url.pathname)) {
      const indexMatch = /href=["'](?:https?:\/\/www\.(?:shencou\.net|wowenku\.com))?(\/read\/\d{1,6}\/\d{1,8}\/index\.html)["']/i.exec(html);
      const rawTitle = cleanText(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '');
      const parts = rawTitle.split('-');
      const title = (parts[0] ?? '未命名轻小说').trim();
      const author = (parts[1] ?? '佚名').trim();
      if (!indexMatch?.[1]) {
        throw new Error('神凑轻小说未找到章节目录链接。');
      }
      const catalogPageUrl = `${SHENCOU_ORIGIN}${indexMatch[1]}`;
      return {
        title,
        author,
        chapters: [],
        chapterCatalogUrl: catalogPageUrl,
        totalChapters: 0,
      };
    }

    // 章节目录页 (/read/N/XXX/index.html)
    const h1 = cleanText(/<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1] ?? '')
      || cleanText(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '').split('-')[0]
      || '未命名轻小说';
    const title = h1.replace(/全文阅读$/, '').trim();
    const authorMatch = /作者[：:\s]*([^<\s]+)/.exec(html);
    const author = cleanText(authorMatch?.[1] ?? '') || '佚名';

    const chapters: PublicWebnovelBookDirectory['chapters'] = [];
    const seen = new Set<string>();
    const chRe = /<a\b[^>]*href=["'](\d{1,10}\.html)["'][^>]*>([\s\S]*?)<\/a>/gi;
    for (const match of html.matchAll(chRe)) {
      const rel = match[1];
      const chTitle = cleanText(match[2] ?? '');
      if (!rel || !chTitle) continue;
      // 自动跳过纯图片/插图/彩页章节，保证首章即可读正文
      if (/(?:插图|彩页|动漫图片|图片赏析)/.test(chTitle)) continue;
      const chUrl = resolveSameOrigin(rel, url, SHENCOU_ORIGIN);
      if (!chUrl || !matchesShencouChapter(chUrl) || seen.has(chUrl.href)) continue;
      seen.add(chUrl.href);
      chapters.push({ id: rel.replace(/\.html$/i, ''), title: chTitle, url: chUrl.href });
    }
    if (chapters.length === 0) throw new Error('神凑轻小说未解析到文字章节。');
    return { title, author, chapters, totalChapters: chapters.length };
  },

  parseChapterBody(html: string): string {
    const startIdx = html.indexOf('<!--go-->');
    if (startIdx >= 0) {
      const endIdx = html.indexOf('<!--over-->', startIdx);
      const raw = html.slice(startIdx + '<!--go-->'.length, endIdx > startIdx ? endIdx : undefined);
      return extractParagraphs(raw, SHENCOU_BOILERPLATE);
    }
    const content = extractDivInnerHtml(html, /<div\b[^>]*id=["']content["'][^>]*>/i);
    return extractParagraphs(content, SHENCOU_BOILERPLATE);
  },
};

// ---------------------------------------------------------------------------
// 2 & 3. 同人小说网（www.trxs.cc）& 全本同人小说网（www.qbtr.cc）共用工厂
// ---------------------------------------------------------------------------

function createTrxsFamilySource(config: {
  idPrefix: string;
  label: string;
  origin: string;
  slugs: readonly string[];
  categoryLabels: Readonly<Record<string, string>>;
  defaultSlug: string;
}) {
  const pathSlugGroup = config.slugs.join('|');
  const catalogPathRe = new RegExp(`^\\/(${pathSlugGroup})\\/(?:index_(\\d{1,4})\\.html)?$`);
  const bookPathRe = new RegExp(`^\\/(${pathSlugGroup})\\/(\\d{1,8})\\.html$`);
  const chapterPathRe = new RegExp(`^\\/(${pathSlugGroup})\\/(\\d{1,8})\\/(\\d{1,8})\\.html$`);
  const boilerplateRe = /(?:同人小说网|全本同人|trxs|qbtr|本站所有小说|如有侵权|版权归原作者)/i;

  const isOrigin = (url: URL) =>
    url.origin === config.origin && !url.username && !url.password && !url.hash;
  const matchesCatalog = (url: URL) =>
    isOrigin(url) && !url.search && catalogPathRe.test(url.pathname);
  const matchesBook = (url: URL) =>
    isOrigin(url) && bookPathRe.test(url.pathname) && (!url.search || url.search === '?lumitalk_preview=1');
  const matchesChapter = (url: URL) =>
    isOrigin(url) && !url.search && chapterPathRe.test(url.pathname);

  return {
    label: config.label,
    supportsChapterContinuation: true,
    chapterFetchConcurrency: 4,
    matchesCatalogUrl: matchesCatalog,
    matchesBookUrl: matchesBook,
    matchesChapterUrl: matchesChapter,

    parseCatalog(html: string, url: URL): BookSourceCatalog {
      if (!matchesCatalog(url)) throw new Error(`${config.label}目录地址格式不正确。`);
      const m = catalogPathRe.exec(url.pathname);
      const slug = m?.[1] ?? config.defaultSlug;
      const currentPage = m?.[2] ? Number(m[2]) : 1;
      const category = {
        id: `${config.idPrefix}-${slug}`,
        label: config.categoryLabels[slug] ?? '最近更新',
        dimension: 'sunshine' as const,
      };

      const books = new Map<string, BookSourceBookItem>();
      const blocks = html.split(/<div\b[^>]*class=["']bk["'][^>]*>/i).slice(1);
      for (const block of blocks) {
        const hrefMatch = /<a\b[^>]*href=["']([^"']+)["'][^>]*>/i.exec(block);
        if (!hrefMatch?.[1]) continue;
        const bookUrl = resolveSameOrigin(hrefMatch[1], url, config.origin);
        if (!bookUrl || bookUrl.search || !matchesBook(bookUrl)) continue;
        const idParts = bookPathRe.exec(bookUrl.pathname);
        const bookId = idParts?.[2];
        const bookSlug = idParts?.[1] ?? slug;
        if (!bookId || books.has(bookId)) continue;

        const title = cleanText(/<h3[^>]*>([\s\S]*?)<\/h3>/i.exec(block)?.[1] ?? '');
        if (!title) continue;
        const author = cleanText(/作者[：:]\s*([^<\n]+)/.exec(block)?.[1] ?? '') || '佚名';
        const intro = cleanText(/<p[^>]*>([\s\S]*?)<\/p>/i.exec(block)?.[1] ?? '').slice(0, 260);
        const coverRaw = /<img\b[^>]*src=["']([^"']+\.(?:jpg|jpeg|png|webp))["']/i.exec(block)?.[1];
        const coverUrl = coverRaw ? resolveSameOrigin(coverRaw, url, config.origin)?.href : undefined;

        books.set(bookId, {
          id: `${config.idPrefix}-${bookId}`,
          code: bookId,
          title: title.slice(0, 200),
          author: author.slice(0, 120),
          categoryId: category.id,
          dimension: 'sunshine',
          format: 'txt',
          path: `${bookSlug}/${bookId}.txt`,
          sizeBytes: 0,
          downloadUrl: bookUrl.href,
          ...(coverUrl ? { coverUrl } : {}),
          ...(intro ? { description: intro } : {}),
        });
      }

      const nextFile = `index_${currentPage + 1}.html`;
      const nextPageUrl = html.includes(nextFile)
        ? `${config.origin}/${slug}/${nextFile}`
        : undefined;

      return {
        schemaVersion: 1,
        sourceName: config.label,
        updatedAt: new Date().toISOString(),
        basePath: `${config.origin}/`,
        categories: [category],
        books: [...books.values()],
        ...(nextPageUrl ? { nextPageUrl } : {}),
      };
    },

    parseBook(html: string, url: URL): PublicWebnovelBookDirectory {
      if (!matchesBook(url)) throw new Error(`${config.label}书籍地址格式不正确。`);
      const idParts = bookPathRe.exec(url.pathname);
      const bookSlug = idParts?.[1] ?? '';
      const bookId = idParts?.[2] ?? '';

      const title = cleanText(/<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1] ?? '') || '未命名小说';
      const author = cleanText(/作者[：:]\s*(?:<a[^>]*>)?([^<\n]+)/.exec(html)?.[1] ?? '') || '佚名';

      const chapters: PublicWebnovelBookDirectory['chapters'] = [];
      const seen = new Set<string>();
      const chRe = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
      for (const match of html.matchAll(chRe)) {
        const chUrl = resolveSameOrigin(match[1], url, config.origin);
        if (!chUrl || !matchesChapter(chUrl) || seen.has(chUrl.href)) continue;
        const chParts = chapterPathRe.exec(chUrl.pathname);
        if (!chParts || !chParts[3] || chParts[1] !== bookSlug || chParts[2] !== bookId) continue;
        const chTitle = cleanText(match[2] ?? '');
        if (!chTitle || /^(?:开始阅读|立即阅读|点击阅读|返回目录)$/.test(chTitle)) continue;
        seen.add(chUrl.href);
        chapters.push({ id: chParts[3], title: chTitle, url: chUrl.href });
      }
      if (chapters.length === 0) throw new Error(`${config.label}未解析到可读章节。`);
      return { title, author, chapters, totalChapters: chapters.length };
    },

    parseChapterBody(html: string): string {
      const content = extractDivInnerHtml(html, /<div\b[^>]*class=["'][^"']*\bread_chapterDetail\b[^"']*["'][^>]*>/i);
      return extractParagraphs(content, boilerplateRe);
    },
  };
}

export const TRXS_CATALOG_URL = 'https://www.trxs.cc/tongren/';
export const trxsLightnovelSource = createTrxsFamilySource({
  idPrefix: 'trxs',
  label: '同人小说网',
  origin: 'https://www.trxs.cc',
  slugs: ['tongren'],
  categoryLabels: { tongren: '同人轻小说' },
  defaultSlug: 'tongren',
});

export const QBTR_CATALOG_URL = 'https://www.qbtr.cc/tongren/';
export const qbtrLightnovelSource = createTrxsFamilySource({
  idPrefix: 'qbtr',
  label: '全本同人小说网',
  origin: 'https://www.qbtr.cc',
  slugs: ['tongren', 'changgui'],
  categoryLabels: { tongren: '同人全本', changgui: '常规全本' },
  defaultSlug: 'tongren',
});

// ---------------------------------------------------------------------------
// 4. ESJ Zone（www.esjzone.cc）— 自动过滤 18+ 条目
// ---------------------------------------------------------------------------

export const ESJZONE_ORIGIN = 'https://www.esjzone.cc';
export const ESJZONE_CATALOG_URL = `${ESJZONE_ORIGIN}/list-11/`;

const ESJZONE_CATALOG_PATH = /^\/list-(\d{2})\/(?:(\d{1,4})\.html)?$/;
const ESJZONE_BOOK_PATH = /^\/detail\/(\d{6,14})\.html$/;
const ESJZONE_CHAPTER_PATH = /^\/forum\/(\d{6,14})\/(\d{4,12})\.html$/;
const ESJZONE_LIST_LABELS: Readonly<Record<string, string>> = {
  '01': '原创轻小说',
  '02': '全部最新',
  '11': '日轻最新',
  '12': '韩轻最新',
  '13': '日轻完结',
};
const ESJZONE_BOILERPLATE = /(?:esjzone|請先登入|登录后阅读|本站僅供交流)/i;

const isEsjOrigin = (url: URL) =>
  url.origin === ESJZONE_ORIGIN && !url.username && !url.password && !url.hash;

const matchesEsjCatalog = (url: URL) =>
  isEsjOrigin(url) && !url.search && ESJZONE_CATALOG_PATH.test(url.pathname);

const matchesEsjBook = (url: URL) =>
  isEsjOrigin(url) && ESJZONE_BOOK_PATH.test(url.pathname) && (!url.search || url.search === '?lumitalk_preview=1');

const matchesEsjChapter = (url: URL) =>
  isEsjOrigin(url) && !url.search && ESJZONE_CHAPTER_PATH.test(url.pathname);

export const esjzoneLightnovelSource = {
  label: 'ESJ Zone',
  supportsChapterContinuation: true,
  chapterFetchConcurrency: 4,
  matchesCatalogUrl: matchesEsjCatalog,
  matchesBookUrl: matchesEsjBook,
  matchesChapterUrl: matchesEsjChapter,

  parseCatalog(html: string, url: URL): BookSourceCatalog {
    if (!matchesEsjCatalog(url)) throw new Error('ESJ Zone 目录地址格式不正确。');
    const pathMatch = ESJZONE_CATALOG_PATH.exec(url.pathname);
    const listCode = pathMatch?.[1] ?? '11';
    const currentPage = pathMatch?.[2] ? Number(pathMatch[2]) : 1;
    const category = {
      id: `esjzone-${listCode}`,
      label: ESJZONE_LIST_LABELS[listCode] ?? '轻小说',
      dimension: 'sunshine' as const,
    };

    const books = new Map<string, BookSourceBookItem>();
    const cards = html.split(/<div\b[^>]*class=["']card mb-30["'][^>]*>/i).slice(1);
    for (const card of cards) {
      // 自动跳过带 18+ 角标的书籍，保持轻小说频道干净
      if (/product-badge[^>]*>\s*18\+/i.test(card)) continue;
      const linkMatch = /href=["'](\/detail\/(\d{6,14})\.html)["']/i.exec(card);
      const bookId = linkMatch?.[2];
      if (!bookId || books.has(bookId)) continue;
      const title = cleanText(/<h5\b[^>]*class=["']card-title["'][^>]*>([\s\S]*?)<\/h5>/i.exec(card)?.[1] ?? '');
      if (!title) continue;
      const coverMatch = /data-src=["'](https?:\/\/[^"']+)["']/i.exec(card);
      const coverUrl = coverMatch?.[1]?.replace(/^http:\/\//i, 'https://');

      books.set(bookId, {
        id: `esjzone-${bookId}`,
        code: bookId,
        title: title.slice(0, 200),
        author: 'ESJ 译者',
        categoryId: category.id,
        dimension: 'sunshine',
        format: 'txt',
        path: `esjzone/${bookId}.txt`,
        sizeBytes: 0,
        downloadUrl: `${ESJZONE_ORIGIN}/detail/${bookId}.html`,
        ...(coverUrl ? { coverUrl } : {}),
      });
    }

    const nextPageUrl = books.size >= 15
      ? `${ESJZONE_ORIGIN}/list-${listCode}/${currentPage + 1}.html`
      : undefined;

    return {
      schemaVersion: 1,
      sourceName: 'ESJ Zone',
      updatedAt: new Date().toISOString(),
      basePath: `${ESJZONE_ORIGIN}/`,
      categories: [category],
      books: [...books.values()],
      ...(nextPageUrl ? { nextPageUrl } : {}),
    };
  },

  parseBook(html: string, url: URL): PublicWebnovelBookDirectory {
    if (!matchesEsjBook(url)) throw new Error('ESJ Zone 书籍地址格式不正确。');
    const bookId = ESJZONE_BOOK_PATH.exec(url.pathname)?.[1] ?? '';
    const title = cleanText(/<h2[^>]*>([\s\S]*?)<\/h2>/i.exec(html)?.[1] ?? '') || '未命名轻小说';
    const author = cleanText(/作者[：:]<\/strong>\s*(?:<a[^>]*>)?([^<]+)/i.exec(html)?.[1] ?? '') || 'ESJ 译者';

    const chapters: PublicWebnovelBookDirectory['chapters'] = [];
    const seen = new Set<string>();
    const chRe = /<a\b[^>]*href=["']([^"']*\/forum\/\d{6,14}\/\d{4,12}\.html)["'][^>]*>([\s\S]*?)<\/a>/gi;
    for (const match of html.matchAll(chRe)) {
      const chUrl = resolveSameOrigin(match[1], url, ESJZONE_ORIGIN);
      if (!chUrl || !matchesEsjChapter(chUrl) || seen.has(chUrl.href)) continue;
      const parts = ESJZONE_CHAPTER_PATH.exec(chUrl.pathname);
      if (!parts || !parts[2] || parts[1] !== bookId) continue;
      const chTitle = cleanText(match[2] ?? '');
      if (!chTitle) continue;
      seen.add(chUrl.href);
      chapters.push({ id: parts[2], title: chTitle, url: chUrl.href });
    }
    if (chapters.length === 0) throw new Error('ESJ Zone 未解析到公开章节（部分书目需站外跳转或登录）。');
    return { title, author, chapters, totalChapters: chapters.length };
  },

  parseChapterBody(html: string): string {
    const content = extractDivInnerHtml(html, /<div\b[^>]*class=["'][^"']*\bforum-content\b[^"']*["'][^>]*>/i);
    return extractParagraphs(content, ESJZONE_BOILERPLATE);
  },
};
