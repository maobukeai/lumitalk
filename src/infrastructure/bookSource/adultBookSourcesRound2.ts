/**
 * 成人 18+ 小说日更书源适配器集合（第二批，零新增依赖）
 *
 * 包含 3 套实测 >= 2,000 本、2026-12-23 当日活跃更新、免登录无 CF、无图片字反爬的纯净文本书源：
 * 1. 耽美小说网（www.blxsw.cc）：仅现代都市即约 1.7 万本（含 GL百合/穿越/玄幻），2026-12-23 日更；
 * 2. 耽美小说（www.dmxs.org）：约 2,600+ 本（BL/ABO/同人），2026-12-23 日更；
 * 3. 禁忌书屋 cool18（www.cool18.com/bbs4/）：数万篇原创成人长短篇，单贴 <pre> 直出完整全文。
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
// 1. 耽美小说网（www.blxsw.cc）— 现代都市/GL百合/穿越/玄幻 完结分批连读
// ---------------------------------------------------------------------------

export const BLXSW_ORIGIN = 'https://www.blxsw.cc';
export const BLXSW_CATALOG_URL = `${BLXSW_ORIGIN}/xiandaidushi/`;

const BLXSW_SLUGS = 'xiandaidushi|GLbaihe|chuanyuechongsheng|xuanhuanlingyi|gudaiyanqing|BLtongren';
const BLXSW_CATALOG_PATH = new RegExp(`^\\/(${BLXSW_SLUGS})\\/(?:index_(\\d{1,4})\\.html)?$`);
const BLXSW_BOOK_PATH = new RegExp(`^\\/(${BLXSW_SLUGS})\\/(\\d{1,8})\\.html$`);
const BLXSW_CHAPTER_PATH = new RegExp(`^\\/(${BLXSW_SLUGS})\\/(\\d{1,8})(?:_(\\d{1,4}))?\\.html$`);
const BLXSW_BOILERPLATE = /(?:耽美小说网|blxsw|如有侵权|版权归原作者)/i;

const isBlxswOrigin = (url: URL) =>
  url.origin === BLXSW_ORIGIN && !url.username && !url.password && !url.hash;

const matchesBlxswCatalog = (url: URL) =>
  isBlxswOrigin(url) && !url.search && BLXSW_CATALOG_PATH.test(url.pathname);

const matchesBlxswBook = (url: URL) =>
  isBlxswOrigin(url) && BLXSW_BOOK_PATH.test(url.pathname) && (!url.search || url.search === '?lumitalk_preview=1');

const matchesBlxswChapter = (url: URL) =>
  isBlxswOrigin(url) && !url.search && BLXSW_CHAPTER_PATH.test(url.pathname);

export const blxswAdultSource = {
  label: '耽美小说网',
  supportsChapterContinuation: true,
  chapterFetchConcurrency: 4,
  matchesCatalogUrl: matchesBlxswCatalog,
  matchesBookUrl: matchesBlxswBook,
  matchesChapterUrl: matchesBlxswChapter,

  parseCatalog(html: string, url: URL): BookSourceCatalog {
    if (!matchesBlxswCatalog(url)) throw new Error('耽美小说网目录地址格式不正确。');
    const pathMatch = BLXSW_CATALOG_PATH.exec(url.pathname);
    const slug = pathMatch?.[1] ?? 'xiandaidushi';
    const currentPage = pathMatch?.[2] ? Number(pathMatch[2]) : 1;
    const category = {
      id: `blxsw-${slug}`,
      label: slug === 'GLbaihe' ? 'GL百合' : '现代都市',
      dimension: 'care' as const,
    };

    const books = new Map<string, BookSourceBookItem>();
    const liRe = /<li\b[^>]*>([\s\S]*?)<\/li>/gi;
    for (const match of html.matchAll(liRe)) {
      const li = match[1] ?? '';
      const aMatch = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i.exec(li);
      if (!aMatch?.[1]) continue;
      const bookUrl = resolveSameOrigin(aMatch[1], url, BLXSW_ORIGIN);
      if (!bookUrl || bookUrl.search || !matchesBlxswBook(bookUrl)) continue;
      const idParts = BLXSW_BOOK_PATH.exec(bookUrl.pathname);
      const bookId = idParts?.[2];
      const bookSlug = idParts?.[1] ?? slug;
      if (!bookId || books.has(bookId)) continue;

      const rawInner = aMatch[2] ?? '';
      const authorMatch = /<span\b[^>]*class=["']list-author-1["'][^>]*>([\s\S]*?)<\/span>/i.exec(rawInner);
      const author = cleanText(authorMatch?.[1] ?? '').replace(/^作者[：:\s]*/, '') || '佚名';
      const title = cleanText(
        rawInner
          .replace(/<span\b[^>]*class=["']list-class-name-1["'][^>]*>[\s\S]*?<\/span>/gi, '')
          .replace(/<span\b[^>]*class=["']list-author-1["'][^>]*>[\s\S]*?<\/span>/gi, '')
      );
      if (!title) continue;

      const dateText = cleanText(/<span\b[^>]*class=["']list-news-time["'][^>]*>([\s\S]*?)<\/span>/i.exec(li)?.[1] ?? '');

      books.set(bookId, {
        id: `blxsw-${bookId}`,
        code: bookId,
        title: title.slice(0, 200),
        author: author.slice(0, 120),
        categoryId: category.id,
        dimension: 'care',
        format: 'txt',
        path: `${bookSlug}/${bookId}.txt`,
        sizeBytes: 0,
        downloadUrl: bookUrl.href,
        ...(dateText ? { description: `18+ 耽美/百合 · 更新 ${dateText}` } : {}),
      });
    }

    const nextFile = `index_${currentPage + 1}.html`;
    const nextPageUrl = html.includes(nextFile)
      ? `${BLXSW_ORIGIN}/${slug}/${nextFile}`
      : undefined;

    return {
      schemaVersion: 1,
      sourceName: '耽美小说网',
      updatedAt: new Date().toISOString(),
      basePath: `${BLXSW_ORIGIN}/`,
      categories: [category],
      books: [...books.values()],
      ...(nextPageUrl ? { nextPageUrl } : {}),
    };
  },

  parseBook(html: string, url: URL): PublicWebnovelBookDirectory {
    if (!matchesBlxswBook(url)) throw new Error('耽美小说网书籍地址格式不正确。');
    const idParts = BLXSW_BOOK_PATH.exec(url.pathname);
    const bookSlug = idParts?.[1] ?? 'xiandaidushi';
    const bookId = idParts?.[2] ?? '';

    const title = cleanText(/<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1] ?? '') || '未命名小说';
    const author = cleanText(/作者[：:\s]*([^<&\n]{1,40})/.exec(html)?.[1] ?? '') || '佚名';

    const tailMatch = new RegExp(`\\/${bookSlug}\\/${bookId}_(\\d{1,4})\\.html["'][^>]*>尾页`, 'i').exec(html);
    const lastIdx = tailMatch?.[1] ? Math.min(Number(tailMatch[1]), 600) : 0;

    const chapters: PublicWebnovelBookDirectory['chapters'] = [
      { id: '0', title: '第 1 页', url: `${BLXSW_ORIGIN}/${bookSlug}/${bookId}.html` },
    ];
    if (lastIdx > 0) {
      for (let i = 1; i <= lastIdx; i += 1) {
        chapters.push({
          id: String(i),
          title: `第 ${i + 1} 页`,
          url: `${BLXSW_ORIGIN}/${bookSlug}/${bookId}_${i}.html`,
        });
      }
    } else {
      const seen = new Set<string>([chapters[0]!.url]);
      const pRe = new RegExp(`href=["'](\\/${bookSlug}\\/${bookId}_(\\d{1,4})\\.html)["']`, 'gi');
      for (const m of html.matchAll(pRe)) {
        const chUrl = `${BLXSW_ORIGIN}${m[1]}`;
        if (seen.has(chUrl) || !m[2]) continue;
        seen.add(chUrl);
        chapters.push({ id: m[2], title: `第 ${Number(m[2]) + 1} 页`, url: chUrl });
      }
      chapters.sort((a, b) => Number(a.id) - Number(b.id));
    }

    return { title, author, chapters, totalChapters: chapters.length };
  },

  parseChapterBody(html: string): string {
    const tdMatch = /<td\b[^>]*id=["']text["'][^>]*>([\s\S]*?)<\/td>/i.exec(html);
    if (!tdMatch?.[1]) return '';
    return extractParagraphs(tdMatch[1], BLXSW_BOILERPLATE);
  },
};

// ---------------------------------------------------------------------------
// 2. 耽美小说（www.dmxs.org）— BL / ABO / 同人日更站
// ---------------------------------------------------------------------------

export const DMXS_ORIGIN = 'https://www.dmxs.org';
export const DMXS_CATALOG_URL = `${DMXS_ORIGIN}/book/`;

const DMXS_SLUGS = 'book|BLTR|xhly|GLBH|gdjk|cycs';
const DMXS_CATALOG_PATH = new RegExp(`^\\/(${DMXS_SLUGS})\\/(?:index_(\\d{1,4})\\.html)?$`);
const DMXS_BOOK_PATH = new RegExp(`^\\/(${DMXS_SLUGS})\\/(\\d{1,8})\\.html$`);
const DMXS_CHAPTER_PATH = /^\/view\/(\d{1,4})-(\d{1,8})-(\d{1,6})\.html$/;
const DMXS_BOILERPLATE = /(?:耽美小说|dmxs\.org|如有侵权|版权归原作者)/i;

const isDmxsOrigin = (url: URL) =>
  url.origin === DMXS_ORIGIN && !url.username && !url.password && !url.hash;

const matchesDmxsCatalog = (url: URL) =>
  isDmxsOrigin(url) && !url.search && DMXS_CATALOG_PATH.test(url.pathname);

const matchesDmxsBook = (url: URL) =>
  isDmxsOrigin(url) && DMXS_BOOK_PATH.test(url.pathname) && (!url.search || url.search === '?lumitalk_preview=1');

const matchesDmxsChapter = (url: URL) =>
  isDmxsOrigin(url) && !url.search && DMXS_CHAPTER_PATH.test(url.pathname);

export const dmxsAdultSource = {
  label: '耽美小说',
  supportsChapterContinuation: true,
  chapterFetchConcurrency: 4,
  matchesCatalogUrl: matchesDmxsCatalog,
  matchesBookUrl: matchesDmxsBook,
  matchesChapterUrl: matchesDmxsChapter,

  parseCatalog(html: string, url: URL): BookSourceCatalog {
    if (!matchesDmxsCatalog(url)) throw new Error('耽美小说目录地址格式不正确。');
    const pathMatch = DMXS_CATALOG_PATH.exec(url.pathname);
    const slug = pathMatch?.[1] ?? 'book';
    const currentPage = pathMatch?.[2] ? Number(pathMatch[2]) : 1;
    const category = {
      id: `dmxs-${slug}`,
      label: 'BL / ABO 日更',
      dimension: 'care' as const,
    };

    const books = new Map<string, BookSourceBookItem>();
    const blocks = html.split(/<div\b[^>]*class=["']bk["'][^>]*>/i).slice(1);
    for (const block of blocks) {
      const aMatch = /<a\b[^>]*href=["']([^"']+)["'][^>]*>/i.exec(block);
      if (!aMatch?.[1]) continue;
      const bookUrl = resolveSameOrigin(aMatch[1], url, DMXS_ORIGIN);
      if (!bookUrl || bookUrl.search || !matchesDmxsBook(bookUrl)) continue;
      const idParts = DMXS_BOOK_PATH.exec(bookUrl.pathname);
      const bookId = idParts?.[2];
      const bookSlug = idParts?.[1] ?? slug;
      if (!bookId || books.has(bookId)) continue;

      const title = cleanText(/<h3[^>]*>([\s\S]*?)<\/h3>/i.exec(block)?.[1] ?? '');
      if (!title) continue;
      const author = cleanText(/作者[：:]\s*([^<\n]+)/.exec(block)?.[1] ?? '') || '佚名';
      const intro = cleanText(/<p[^>]*>([\s\S]*?)<\/p>/i.exec(block)?.[1] ?? '').slice(0, 260);

      books.set(bookId, {
        id: `dmxs-${bookId}`,
        code: bookId,
        title: title.slice(0, 200),
        author: author.slice(0, 120),
        categoryId: category.id,
        dimension: 'care',
        format: 'txt',
        path: `${bookSlug}/${bookId}.txt`,
        sizeBytes: 0,
        downloadUrl: bookUrl.href,
        ...(intro ? { description: intro } : {}),
      });
    }

    const nextFile = `index_${currentPage + 1}.html`;
    const nextPageUrl = html.includes(nextFile)
      ? `${DMXS_ORIGIN}/${slug}/${nextFile}`
      : undefined;

    return {
      schemaVersion: 1,
      sourceName: '耽美小说 (dmxs)',
      updatedAt: new Date().toISOString(),
      basePath: `${DMXS_ORIGIN}/`,
      categories: [category],
      books: [...books.values()],
      ...(nextPageUrl ? { nextPageUrl } : {}),
    };
  },

  parseBook(html: string, url: URL): PublicWebnovelBookDirectory {
    if (!matchesDmxsBook(url)) throw new Error('耽美小说书籍地址格式不正确。');
    const bookId = DMXS_BOOK_PATH.exec(url.pathname)?.[2] ?? '';
    const title = cleanText(/<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1] ?? '') || '未命名小说';
    const author = cleanText(/作者[：:]\s*(?:<a[^>]*>)?([^<\n]+)/.exec(html)?.[1] ?? '') || '佚名';

    const chapters: PublicWebnovelBookDirectory['chapters'] = [];
    const seen = new Set<string>();
    const chRe = /<a\b[^>]*href=["']([^"']*\/view\/\d+-\d+-\d+\.html)["'][^>]*>([\s\S]*?)<\/a>/gi;
    for (const match of html.matchAll(chRe)) {
      const chUrl = resolveSameOrigin(match[1], url, DMXS_ORIGIN);
      if (!chUrl || !matchesDmxsChapter(chUrl) || seen.has(chUrl.href)) continue;
      const parts = DMXS_CHAPTER_PATH.exec(chUrl.pathname);
      if (!parts || !parts[3] || parts[2] !== bookId) continue;
      const chTitle = cleanText(match[2] ?? '');
      if (!chTitle || /^(?:在线阅读|开始阅读|立即阅读|txt下载)$/i.test(chTitle)) continue;
      seen.add(chUrl.href);
      chapters.push({ id: parts[3], title: chTitle, url: chUrl.href });
    }
    if (chapters.length === 0) throw new Error('耽美小说未解析到可读章节。');
    return { title, author, chapters, totalChapters: chapters.length };
  },

  parseChapterBody(html: string): string {
    const content = extractDivInnerHtml(html, /<div\b[^>]*class=["'][^"']*\bread_chapterDetail\b[^"']*["'][^>]*>/i);
    return extractParagraphs(content, DMXS_BOILERPLATE);
  },
};

// ---------------------------------------------------------------------------
// 3. 禁忌书屋 cool18（www.cool18.com/bbs4/）— 单贴 <pre> 直出全文
// ---------------------------------------------------------------------------

export const COOL18_ORIGIN = 'https://www.cool18.com';
export const COOL18_CATALOG_URL = `${COOL18_ORIGIN}/bbs4/index.php?action=search&act=threadsearch&app=forum&type=%E9%83%BD%E5%B8%82&submit=%E6%9F%A5%E8%AF%A2`;

const COOL18_BOILERPLATE = /(?:禁忌书屋|cool18|酷18|留园网|评分|点赞|举报|本帖由)/i;
const COOL18_SKIP_TITLE = /(?:征文|总目录|书库藏文|版规|公告|求书|讨论|推荐帖|求助)/;

const isCool18Origin = (url: URL) =>
  url.origin === COOL18_ORIGIN && !url.username && !url.password && !url.hash;

const matchesCool18Catalog = (url: URL) =>
  isCool18Origin(url) &&
  (url.pathname === '/bbs4/' || (url.pathname === '/bbs4/index.php' && url.searchParams.get('act') !== 'threadview'));

const matchesCool18Book = (url: URL) =>
  isCool18Origin(url) &&
  url.pathname === '/bbs4/index.php' &&
  url.searchParams.get('act') === 'threadview' &&
  /^\d{5,12}$/.test(url.searchParams.get('tid') ?? '');

export const cool18AdultSource = {
  label: '禁忌书屋',
  completeBookInPage: true,
  matchesCatalogUrl: matchesCool18Catalog,
  matchesBookUrl: matchesCool18Book,
  matchesChapterUrl: matchesCool18Book,

  parseCatalog(html: string, url: URL): BookSourceCatalog {
    if (!matchesCool18Catalog(url)) throw new Error('禁忌书屋目录地址格式不正确。');
    const category = {
      id: 'cool18-latest',
      label: '原创精选 · 18+',
      dimension: 'care' as const,
    };

    const books = new Map<string, BookSourceBookItem>();
    const aRe = /<a\b[^>]*href=["']([^"']*tid=(\d{6,10})[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi;
    for (const match of html.matchAll(aRe)) {
      const tid = match[2];
      if (!tid || books.has(tid)) continue;
      const rawTitle = cleanText(match[3] ?? '');
      if (!rawTitle || rawTitle.length < 3 || COOL18_SKIP_TITLE.test(rawTitle)) continue;

      const authorMatch = /(?:作者|作)[：:\s]*([^\s[\]()（）【】]{1,20})/.exec(rawTitle);
      const author = authorMatch?.[1]?.trim() || '书屋作者';
      const bookUrl = `${COOL18_ORIGIN}/bbs4/index.php?app=forum&act=threadview&tid=${tid}`;

      books.set(tid, {
        id: `cool18-${tid}`,
        code: tid,
        title: rawTitle.slice(0, 180),
        author: author.slice(0, 60),
        categoryId: category.id,
        dimension: 'care',
        format: 'txt',
        path: `cool18/${tid}.txt`,
        sizeBytes: 0,
        downloadUrl: bookUrl,
        description: '18+ 成人文学原帖全文直出，免登录无图片反爬（简繁混排）。',
      });
    }

    return {
      schemaVersion: 1,
      sourceName: '禁忌书屋 (cool18)',
      updatedAt: new Date().toISOString(),
      basePath: `${COOL18_ORIGIN}/bbs4/`,
      categories: [category],
      books: [...books.values()],
    };
  },

  parseBook(html: string, url: URL): PublicWebnovelBookDirectory {
    if (!matchesCool18Book(url)) throw new Error('禁忌书屋帖子地址格式不正确。');
    const tid = url.searchParams.get('tid') ?? '0';
    const rawTitle = cleanText(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '');
    const title = rawTitle.replace(/\s*-\s*禁忌书屋.*$/i, '').trim() || `禁忌书屋 ${tid}`;
    const authorMatch = /(?:作者|作)[：:\s]*([^\s[\]()（）【】]{1,20})/.exec(title);
    const author = authorMatch?.[1]?.trim() || '书屋作者';
    const body = this.parseChapterBody(html);
    if (!body || body.length < 100) {
      throw new Error('该帖正文过短或仅含目录说明，请换一篇试试。');
    }
    return {
      title,
      author,
      chapters: [{ id: tid, title: '全文', url: url.href, inlineBody: body }],
      totalChapters: 1,
    };
  },

  parseChapterBody(html: string): string {
    const preMatch = /<pre\b[^>]*>([\s\S]*?)<\/pre>/i.exec(html);
    if (!preMatch?.[1]) return '';
    const text = decodeXmlEntities(
      preMatch[1]
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<[^>]+>/g, '')
    )
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !COOL18_BOILERPLATE.test(line))
      .join('\n\n');
    return text.trim();
  },
};
