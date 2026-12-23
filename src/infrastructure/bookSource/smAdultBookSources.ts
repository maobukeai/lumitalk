/**
 * 成人 18+ / SM / 调教 书源适配器集合（第三批，零新增依赖，实现 PublicWebnovelSource）
 *
 * 包含 3 套实测可用、免登录无 CF、无图片字反爬的 SM / 重口 18+ 书源：
 * 1. 第一版主 18+（www.diyibanzhu.me）：17,577 本，2026-12-23 当日高频日更，首页满屏调教/母猪/女奴/人妻；
 * 2. 肉书屋 18+（www.roushuwu.com）：约 11.4 万本（3,797 页 × 30 本），满屏重口 SM/NPH/高H/调教，活跃更新至 2026-12；
 * 3. 中文成人文学网·性爱调教（blog.xbookcn.net）：老牌华人成人文学殿堂，独立「性爱调教」SM 专区（全站短篇 16,100 篇）。
 */

import type { BookSourceBookItem, BookSourceCatalog } from '../../domain/types';
import { decodeXmlEntities } from './opdsParser';
import type { MainlandNovelChapterRef } from './mainlandNovelSources';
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
// 1. 第一版主 18+（www.diyibanzhu.me）— 17,577 本，2026-12-23 高频日更
// ---------------------------------------------------------------------------

export const DIYIBANZHU_ORIGIN = 'https://www.diyibanzhu.me';
export const DIYIBANZHU_CATALOG_URL =
  `${DIYIBANZHU_ORIGIN}/wap.php?action=shuku&tid=&over=&order=3&uid=&totalresult=17577&pageno=1`;

const DIYIBANZHU_BOILERPLATE = /(?:第一版主|diyibanzhu|安卓APP|chrome浏览器输入网址|拉倒底部)/i;

const isDiyibanzhuOrigin = (url: URL) =>
  url.origin === DIYIBANZHU_ORIGIN && !url.username && !url.password && !url.hash;

const matchesDiyibanzhuCatalog = (url: URL) =>
  isDiyibanzhuOrigin(url) &&
  url.pathname === '/wap.php' &&
  url.searchParams.get('action') === 'shuku';

const matchesDiyibanzhuBook = (url: URL) =>
  isDiyibanzhuOrigin(url) &&
  url.pathname === '/wap.php' &&
  url.searchParams.get('action') === 'list' &&
  /^\d{1,8}$/.test(url.searchParams.get('id') ?? '');

const matchesDiyibanzhuChapter = (url: URL) =>
  isDiyibanzhuOrigin(url) &&
  url.pathname === '/wap.php' &&
  url.searchParams.get('action') === 'article' &&
  /^\d{1,10}$/.test(url.searchParams.get('id') ?? '');

export const diyibanzhuMeSource = {
  label: '第一版主 18+',
  preservesBookQuery: true,
  supportsChapterContinuation: true,
  chapterFetchConcurrency: 4,
  matchesCatalogUrl: matchesDiyibanzhuCatalog,
  matchesBookUrl: matchesDiyibanzhuBook,
  matchesChapterUrl: matchesDiyibanzhuChapter,

  parseCatalog(html: string, url: URL): BookSourceCatalog {
    if (!matchesDiyibanzhuCatalog(url)) throw new Error('第一版主目录地址格式不正确。');
    const currentPage = Math.max(1, Number(url.searchParams.get('pageno') ?? '1') || 1);
    const category = {
      id: 'diyibanzhu-shuku',
      label: '全部更新 / 调教',
      dimension: 'care' as const,
    };

    const books = new Map<string, BookSourceBookItem>();
    const entryRe = /<a\s+class=["']name["'][^>]*href=["']([^"']*action=list&(?:amp;)?id=(\d{1,8})[^"']*)["'][^>]*>([\s\S]*?)<\/a>([\s\S]{0,650}?)(?=<a\s+class=["']name["']|<div\s+class=["']page|$)/gi;
    for (const m of html.matchAll(entryRe)) {
      const bookId = m[2];
      if (!bookId || books.has(bookId)) continue;
      const title = cleanText(m[3] ?? '');
      if (!title) continue;
      const tail = m[4] ?? '';
      const author = cleanText(/class=["']author["'][^>]*>([\s\S]*?)<\/a>/i.exec(tail)?.[1] ?? '') || '网络作者';
      const latest = cleanText(/最新章节[：:\s]*(?:<a[^>]*>)?([^<\n]+)/i.exec(tail)?.[1] ?? '');
      const date = /\b(20\d{2}-\d{2}-\d{2})\b/.exec(tail)?.[1] ?? '';
      books.set(bookId, {
        id: `diyibanzhu-${bookId}`,
        code: bookId,
        title: title.slice(0, 200),
        author: author.slice(0, 120),
        ...(latest ? { description: `最新：${latest}${date ? ` · ${date}` : ''}`.slice(0, 400) } : {}),
        categoryId: category.id,
        dimension: 'care',
        format: 'txt',
        path: `diyibanzhu/${bookId}.txt`,
        sizeBytes: 0,
        downloadUrl: `${DIYIBANZHU_ORIGIN}/wap.php?action=list&id=${bookId}`,
      });
    }

    const totalResult = /totalresult=(\d+)/i.exec(html)?.[1] ?? url.searchParams.get('totalresult') ?? '17577';
    const nextPageNo = currentPage + 1;
    const hasNext = html.includes(`pageno=${nextPageNo}`);
    const nextPageUrl = hasNext
      ? `${DIYIBANZHU_ORIGIN}/wap.php?action=shuku&tid=&over=&order=3&uid=&totalresult=${totalResult}&pageno=${nextPageNo}`
      : undefined;

    return {
      schemaVersion: 1,
      sourceName: '第一版主 18+',
      updatedAt: new Date().toISOString(),
      basePath: DIYIBANZHU_ORIGIN,
      categories: [category],
      books: [...books.values()],
      ...(nextPageUrl ? { nextPageUrl } : {}),
    };
  },

  parseBook(html: string, url: URL): PublicWebnovelBookDirectory {
    if (!matchesDiyibanzhuBook(url)) throw new Error('第一版主作品地址格式不正确。');
    const bookId = url.searchParams.get('id') ?? '';
    const title =
      cleanText(/<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1] ?? '') ||
      cleanText(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '').replace(/最新章节.*$/, '').trim() ||
      bookId;
    const author = cleanText(/作者[：:\s]*(?:<a[^>]*>)?([^<\s|]+)/i.exec(html)?.[1] ?? '') || '网络作者';

    const byId = new Map<number, MainlandNovelChapterRef>();
    const chRe = /<a\b[^>]*href=["']([^"']*action=article&(?:amp;)?id=(\d{1,10})[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi;
    for (const cm of html.matchAll(chRe)) {
      const chId = Number(cm[2]);
      if (!Number.isFinite(chId) || chId <= 0 || byId.has(chId)) continue;
      const chTitle = cleanText(cm[3] ?? '');
      if (!chTitle || /从头开始阅读/.test(chTitle)) continue;
      byId.set(chId, {
        id: String(chId),
        title: chTitle,
        url: `${DIYIBANZHU_ORIGIN}/wap.php?action=article&id=${chId}`,
      });
    }
    const chapters = [...byId.entries()].sort((a, b) => a[0] - b[0]).map(([, ch]) => ch);
    return { title, author, chapters };
  },

  parseChapterBody(html: string): string {
    const content =
      extractDivInnerHtml(html, /<div\b[^>]*id=["']nr1["'][^>]*>/i) ||
      extractDivInnerHtml(html, /<div\b[^>]*class=["']page-content[^"']*["'][^>]*>/i);
    return extractParagraphs(content, DIYIBANZHU_BOILERPLATE);
  },
};

// ---------------------------------------------------------------------------
// 2. 肉书屋 18+（www.roushuwu.com）— ~11.4 万本重口 SM / NPH / 肉文（GB18030）
// ---------------------------------------------------------------------------

export const ROUSHUWU_ORIGIN = 'https://www.roushuwu.com';
export const ROUSHUWU_CATALOG_URL = `${ROUSHUWU_ORIGIN}/xuanhuan/1.html`;

const ROUSHUWU_SLUGS = 'xuanhuan|wuxia|dushi|lishi|wangyou|qita|wanben';
const ROUSHUWU_CAT_LABELS: Record<string, string> = {
  xuanhuan: '玄幻奇幻 / 重口 SM',
  wuxia: '武侠仙侠',
  dushi: '都市言情',
  lishi: '穿越历史',
  wangyou: '网游竞技',
  qita: '其他类型',
  wanben: '完结小说',
};
const ROUSHUWU_CATALOG_PATH = new RegExp(`^\\/(${ROUSHUWU_SLUGS})\\/([1-9]\\d{0,4})\\.html$`);
const ROUSHUWU_BOOK_PATH = /^\/(\d{1,5})\/(\d{1,8})\/$/;
const ROUSHUWU_CHAPTER_PATH = /^\/(\d{1,5})\/(\d{1,8})\/(\d{1,10})\.html$/;
const ROUSHUWU_BOILERPLATE = /(?:肉书屋|roushuwu|请记住本站|收藏书签|坚持抵制淫秽)/i;

const isRoushuwuOrigin = (url: URL) =>
  url.origin === ROUSHUWU_ORIGIN && !url.username && !url.password && !url.hash;

const matchesRoushuwuCatalog = (url: URL) =>
  isRoushuwuOrigin(url) && !url.search && ROUSHUWU_CATALOG_PATH.test(url.pathname);

const matchesRoushuwuBook = (url: URL) =>
  isRoushuwuOrigin(url) &&
  ROUSHUWU_BOOK_PATH.test(url.pathname) &&
  (!url.search || url.search === '?lumitalk_preview=1');

const matchesRoushuwuChapter = (url: URL) =>
  isRoushuwuOrigin(url) && !url.search && ROUSHUWU_CHAPTER_PATH.test(url.pathname);

const ROUSHUWU_COVER_ORIGIN = 'https://img.roushuwu.com';
const ROUSHUWU_COVER_PATH = /^\/image\/\d{1,6}\/\d{1,10}\/\d{1,10}s?\.(?:jpg|jpeg|png|webp)$/i;

function resolveRoushuwuCoverUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = decodeXmlEntities(raw).trim();
  if (!trimmed || /[\\\u0000-\u001f]|(?:^|\/)(?:\.|%2e){1,2}(?=[/?#]|$)/i.test(trimmed)) return undefined;
  try {
    const parsed = new URL(trimmed, ROUSHUWU_ORIGIN);
    if (parsed.username || parsed.password || parsed.hash || parsed.search) return undefined;
    if (parsed.hostname.toLowerCase() !== 'img.roushuwu.com') return undefined;
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined;
    if (!ROUSHUWU_COVER_PATH.test(parsed.pathname)) return undefined;
    return `${ROUSHUWU_COVER_ORIGIN}${parsed.pathname}`;
  } catch {
    return undefined;
  }
}

export const roushuwuSource = {
  label: '肉书屋 18+',
  supportsChapterContinuation: true,
  chapterFetchConcurrency: 4,
  matchesCatalogUrl: matchesRoushuwuCatalog,
  matchesBookUrl: matchesRoushuwuBook,
  matchesChapterUrl: matchesRoushuwuChapter,

  parseCatalog(html: string, url: URL): BookSourceCatalog {
    if (!matchesRoushuwuCatalog(url)) throw new Error('肉书屋目录地址格式不正确。');
    const pm = ROUSHUWU_CATALOG_PATH.exec(url.pathname);
    const slug = pm?.[1] ?? 'xuanhuan';
    const currentPage = Number(pm?.[2] ?? '1');
    const category = {
      id: `roushuwu-${slug}`,
      label: ROUSHUWU_CAT_LABELS[slug] ?? '热门肉文',
      dimension: 'care' as const,
    };

    const books = new Map<string, BookSourceBookItem>();
    const hasNovelBox = /<div\s+class=["']novel_box["'][^>]*>/i.test(html);
    const blocks = hasNovelBox
      ? html.split(/<div\s+class=["']novel_box["'][^>]*>/i).slice(1)
      : html.split(/<div\s+class=["']novel_info["'][^>]*>/i).slice(1);
    for (const block of blocks) {
      const linkMatch = /<p\s+class=["']novel_name["'][^>]*>\s*<a\b[^>]*href=["'](?:https?:\/\/www\.roushuwu\.com)?\/(\d{1,5})\/(\d{1,8})\/["'][^>]*>([\s\S]*?)<\/a>/i.exec(block);
      if (!linkMatch?.[1] || !linkMatch[2]) continue;
      const key = `${linkMatch[1]}-${linkMatch[2]}`;
      if (books.has(key)) continue;
      const title = cleanText(linkMatch[3] ?? '');
      if (!title) continue;
      const author = cleanText(/class=["']novel_author["'][^>]*>[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/i.exec(block)?.[1] ?? '') || '网络作者';
      const intro = cleanText(/class=["']novel_intro["'][^>]*>([\s\S]*?)<\/p>/i.exec(block)?.[1] ?? '').slice(0, 260);
      const coverUrl = resolveRoushuwuCoverUrl(/<img\b[^>]*\bsrc=["']([^"']+)["']/i.exec(block)?.[1]);
      books.set(key, {
        id: `roushuwu-${key}`,
        code: linkMatch[2],
        title: title.slice(0, 200),
        author: author.slice(0, 120),
        ...(intro ? { description: intro } : {}),
        ...(coverUrl ? { coverUrl } : {}),
        categoryId: category.id,
        dimension: 'care',
        format: 'txt',
        path: `roushuwu/${linkMatch[1]}/${linkMatch[2]}.txt`,
        sizeBytes: 0,
        downloadUrl: `${ROUSHUWU_ORIGIN}/${linkMatch[1]}/${linkMatch[2]}/`,
      });
    }

    const nextFile = `/${slug}/${currentPage + 1}.html`;
    const nextPageUrl = html.includes(nextFile) ? `${ROUSHUWU_ORIGIN}${nextFile}` : undefined;

    return {
      schemaVersion: 1,
      sourceName: '肉书屋 18+',
      updatedAt: new Date().toISOString(),
      basePath: ROUSHUWU_ORIGIN,
      categories: [category],
      books: [...books.values()],
      ...(nextPageUrl ? { nextPageUrl } : {}),
    };
  },

  parseBook(html: string, url: URL): PublicWebnovelBookDirectory {
    const m = ROUSHUWU_BOOK_PATH.exec(url.pathname);
    if (!m?.[1] || !m[2]) throw new Error('肉书屋作品地址格式不正确。');
    const [, dir, bookId] = m;
    const rawTitle = cleanText(/<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1] ?? '')
      || cleanText(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '').replace(/最新章节.*$/, '').trim()
      || bookId;
    const author = cleanText(/作者[：:\s]*(?:<a[^>]*>)?([^<\s|]+)/i.exec(html)?.[1] ?? '') || '网络作者';

    const byId = new Map<number, MainlandNovelChapterRef>();
    const chRe = new RegExp(
      `<a\\b[^>]*href=["'](?:https?:\\/\\/www\\.roushuwu\\.com)?(?:\\/${dir}\\/${bookId}\\/)?(\\d{5,10})\\.html["'][^>]*>([\\s\\S]*?)<\\/a>`,
      'gi'
    );
    for (const cm of html.matchAll(chRe)) {
      const chId = Number(cm[1]);
      if (!Number.isFinite(chId) || chId <= 0 || byId.has(chId)) continue;
      const chTitle = cleanText(cm[2] ?? '');
      if (!chTitle) continue;
      byId.set(chId, {
        id: String(chId),
        title: chTitle,
        url: `${ROUSHUWU_ORIGIN}/${dir}/${bookId}/${chId}.html`,
      });
    }
    const chapters = [...byId.entries()].sort((a, b) => a[0] - b[0]).map(([, ch]) => ch);
    return { title: rawTitle, author, chapters };
  },

  parseChapterBody(html: string): string {
    const content = extractDivInnerHtml(html, /<div\b[^>]*class=["']chapter_content["'][^>]*>/i);
    return extractParagraphs(content, ROUSHUWU_BOILERPLATE);
  },
};

// ---------------------------------------------------------------------------
// 3. 中文成人文学网·性爱调教（blog.xbookcn.net）— 独立 SM / 调教 / 捆绑专区
// ---------------------------------------------------------------------------

export const XBOOKCN_ORIGIN = 'https://blog.xbookcn.net';
export const XBOOKCN_SM_CATALOG_URL = `${XBOOKCN_ORIGIN}/search/label/${encodeURIComponent('性爱调教')}`;

const XBOOKCN_POST_PATH = /^\/\d{4}\/\d{2}\/[a-z0-9_-]+\.html$/i;
const XBOOKCN_BOILERPLATE = /(?:中文成人文学网|xbookcn\.net|本文由|版权归)/i;

const isXbookcnOrigin = (url: URL) =>
  url.origin === XBOOKCN_ORIGIN && !url.username && !url.password && !url.hash;

const matchesXbookcnCatalog = (url: URL) =>
  isXbookcnOrigin(url) && (url.pathname === '/' || /^\/search\/label\//.test(url.pathname));

const matchesXbookcnBook = (url: URL) =>
  isXbookcnOrigin(url) &&
  XBOOKCN_POST_PATH.test(url.pathname) &&
  (!url.search || url.search === '?lumitalk_preview=1');

export const xbookcnSmSource = {
  label: '中文成人文学网 · 性爱调教',
  completeBookInPage: true,
  supportsChapterContinuation: false,
  matchesCatalogUrl: matchesXbookcnCatalog,
  matchesBookUrl: matchesXbookcnBook,
  matchesChapterUrl: matchesXbookcnBook,

  parseCatalog(html: string, url: URL): BookSourceCatalog {
    if (!matchesXbookcnCatalog(url)) throw new Error('中文成人文学网目录地址格式不正确。');
    const isSmLabel = decodeURIComponent(url.pathname).includes('调教');
    const category = {
      id: isSmLabel ? 'xbookcn-sm' : 'xbookcn-all',
      label: isSmLabel ? '性爱调教 · SM' : '短篇成人文学',
      dimension: 'care' as const,
    };

    const books = new Map<string, BookSourceBookItem>();
    const postRe = /<h3\b[^>]*class=["'][^"']*post-title[^"']*["'][^>]*>[\s\S]*?<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    for (const m of html.matchAll(postRe)) {
      const postUrl = resolveSameOrigin(m[1], url, XBOOKCN_ORIGIN);
      if (!postUrl || !XBOOKCN_POST_PATH.test(postUrl.pathname)) continue;
      const slug = postUrl.pathname.replace(/[^a-z0-9]/gi, '-').replace(/^-|-$/g, '').slice(0, 56);
      if (!slug || books.has(slug)) continue;
      const title = cleanText(m[2] ?? '');
      if (!title) continue;
      books.set(slug, {
        id: `xbookcn-${slug}`.slice(0, 64),
        code: slug,
        title: title.slice(0, 200),
        author: '中文成人文学网',
        categoryId: category.id,
        dimension: 'care',
        format: 'txt',
        path: `xbookcn/${slug}.txt`,
        sizeBytes: 0,
        downloadUrl: postUrl.href,
        description: isSmLabel ? 'SM / 性爱调教 / 束缚短篇完整全文' : '经典短篇成人文学完整全文',
      });
    }

    const olderMatch = /class=["']blog-pager-older-link["'][^>]*href=["']([^"']+)["']|href=["']([^"']+)["'][^>]*class=["']blog-pager-older-link["']/i.exec(html);
    const nextUrl = resolveSameOrigin(olderMatch?.[1] ?? olderMatch?.[2], url, XBOOKCN_ORIGIN);
    const nextPageUrl = nextUrl && matchesXbookcnCatalog(nextUrl) ? nextUrl.href : undefined;

    return {
      schemaVersion: 1,
      sourceName: '中文成人文学网 · 性爱调教',
      updatedAt: new Date().toISOString(),
      basePath: XBOOKCN_ORIGIN,
      categories: [category],
      books: [...books.values()],
      ...(nextPageUrl ? { nextPageUrl } : {}),
    };
  },

  parseBook(html: string, url: URL): PublicWebnovelBookDirectory {
    const title =
      cleanText(/<h3\b[^>]*class=["'][^"']*post-title[^"']*["'][^>]*>([\s\S]*?)<\/h3>/i.exec(html)?.[1] ?? '') ||
      cleanText(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '') ||
      '短篇作品';
    const body = this.parseChapterBody(html);
    const authorMatch = /作者[：:\s]*([^\s\n<，,。]{1,20})/.exec(body.slice(0, 80));
    const author = authorMatch?.[1]?.trim() || '中文成人文学网';
    return {
      title,
      author,
      chapters: [{ id: '1', title, url: `${url.origin}${url.pathname}`, inlineBody: body }],
    };
  },

  parseChapterBody(html: string): string {
    const m = /<div\b[^>]*id=["']post-body-\d+["'][^>]*>([\s\S]*?)<div\s+(?:style=["']clear:|class=["']post-footer)/i.exec(html);
    const inner = m?.[1] ?? extractDivInnerHtml(html, /<div\b[^>]*id=["']post-body-\d+["'][^>]*>/i);
    return extractParagraphs(inner, XBOOKCN_BOILERPLATE);
  },
};
