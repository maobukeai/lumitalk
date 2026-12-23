/**
 * 综合书库（zh_classics）高质量书源适配器集合（零新增依赖，实现 PublicWebnovelSource）
 *
 * 包含 4 套实测 >= 600 本（最高约 13 万本）、简体中文为主、免登录无 CF、纯净文本的综合书库：
 * 1. 全本小说网（quanben.io）：约 13 万+ 本完结全本小说（9 大分类全覆盖），带封面/作者/简介/站内搜索；
 *    通过详情页 list.jsonp（需同源 Referer）一次拉取完整千章目录，失败时平滑退化至静态目录。
 * 2. 玩文学小说网（www.wanwx.com）：约 6.08 万本（shuku 共 1,522 页 × 40 本），2026-12-23 当日高频日更，
 *    覆盖玄幻/仙侠/都市/历史/游戏/科幻/灵异/完本全品类。
 * 3. 笔仙阁（www.bixiange.top）：约 2,900 本（8 大分类 × 11–15 页 × 25 本），2026-12-23 全分类活跃日更，
 *    带书封、完整分节目录与 GB18030 纯净正文。
 * 4. 大文学（www.dawenxue.net）：8 分类页 + 榜单去重实测 614 本（库内书号达 75,000+），
 *    都市页单页 30/60 本为 2026-12-23 当日更新，带书封（dephui.com）与完整章节目录。
 */

import type { BookSourceBookItem, BookSourceCatalog } from '../../domain/types';
import { decodeXmlEntities } from './opdsParser';
import type { MainlandNovelChapterRef, MainlandNovelFetchLike } from './mainlandNovelSources';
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
    .replace(/<span[^>]*id=["']ad["'][^>]*>[\s\S]*?<\/span>/gi, '')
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

function extractMetaContent(html: string, property: string): string {
  const escaped = property.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(
    `<meta[^>]+(?:property|name)=["']${escaped}["'][^>]*content=["']([^"']*)["']|<meta[^>]+content=["']([^"']*)["'][^>]+(?:property|name)=["']${escaped}["']`,
    'i'
  );
  const m = re.exec(html);
  return cleanText(m?.[1] ?? m?.[2] ?? '');
}

// ---------------------------------------------------------------------------
// 1. 全本小说网（quanben.io）— ~13 万+ 本全本完结小说 + 站内搜索 + JSONP 完整目录
// ---------------------------------------------------------------------------

export const QUANBEN_IO_ORIGIN = 'https://quanben.io';
export const QUANBEN_IO_CATALOG_URL = `${QUANBEN_IO_ORIGIN}/c/dushi.html`;
export const QUANBEN_IO_SEARCH_TEMPLATE = `${QUANBEN_IO_ORIGIN}/index.php?c=book&a=search&keywords={searchTerms}`;

const QUANBEN_CAT_LABELS: Record<string, string> = {
  xuanhuan: '玄幻',
  dushi: '都市',
  yanqing: '言情',
  chuanyue: '穿越',
  xuanyi: '悬疑',
  lishi: '历史',
  kehuan: '科幻',
  youxi: '游戏',
  lingyi: '灵异',
};

const QUANBEN_CAT_PATH = /^\/c\/(xuanhuan|dushi|yanqing|chuanyue|xuanyi|lishi|kehuan|youxi|lingyi)(?:_([1-9]\d{0,4}))?\.html$/;
const QUANBEN_BOOK_PATH = /^\/n\/([a-z0-9_-]{1,80})\/(?:list\.html)?$/i;
const QUANBEN_CHAPTER_PATH = /^\/n\/([a-z0-9_-]{1,80})\/(\d{1,7})\.html$/i;
const QUANBEN_BOILERPLATE = /(?:全本小说网|quanben\.io|文章内容不存在，或已被删除|请记住本站)/i;
const QUANBEN_CIPHER_CHARS = 'PXhw7UT1B0a9kQDKZsjIASmOezxYG4CHo5Jyfg2b8FLpEvRr3WtVnlqMidu6cN';

function encodeQuanbenCallback(str: string): string {
  let out = '';
  for (let i = 0; i < str.length; i += 1) {
    const ch = str[i]!;
    const idx = QUANBEN_CIPHER_CHARS.indexOf(ch);
    const code = idx === -1 ? ch : QUANBEN_CIPHER_CHARS[(idx + 3) % 62]!;
    const padA = QUANBEN_CIPHER_CHARS[Math.floor(Math.random() * 62)]!;
    const padB = QUANBEN_CIPHER_CHARS[Math.floor(Math.random() * 62)]!;
    out += `${padA}${code}${padB}`;
  }
  return out;
}

const isQuanbenOrigin = (url: URL) =>
  url.origin === QUANBEN_IO_ORIGIN && !url.username && !url.password && !url.hash;

const matchesQuanbenCatalog = (url: URL) => {
  if (!isQuanbenOrigin(url)) return false;
  if (!url.search && QUANBEN_CAT_PATH.test(url.pathname)) return true;
  if (url.pathname === '/index.php' && url.searchParams.get('c') === 'book' && url.searchParams.get('a') === 'search') {
    return Boolean(url.searchParams.get('keywords')?.trim());
  }
  return false;
};

const matchesQuanbenBook = (url: URL) =>
  isQuanbenOrigin(url) &&
  QUANBEN_BOOK_PATH.test(url.pathname) &&
  (!url.search || url.search === '?lumitalk_preview=1');

const matchesQuanbenChapter = (url: URL) =>
  isQuanbenOrigin(url) && !url.search && QUANBEN_CHAPTER_PATH.test(url.pathname);

function parseQuanbenChapterAnchors(html: string, slug: string): MainlandNovelChapterRef[] {
  const byNumber = new Map<number, MainlandNovelChapterRef>();
  const re = new RegExp(
    `<a\\b[^>]*href=["'](?:https?:\\/\\/quanben\\.io)?\\/n\\/${slug}\\/(\\d{1,7})\\.html["'][^>]*>([\\s\\S]*?)<\\/a>`,
    'gi'
  );
  for (const m of html.matchAll(re)) {
    const num = Number(m[1]);
    if (!Number.isFinite(num) || num <= 0 || byNumber.has(num)) continue;
    const title = cleanText(m[2] ?? '');
    if (!title || /^(?:上一页|下一页|目录|返回目录|开始阅读)$/i.test(title)) continue;
    byNumber.set(num, {
      id: String(num),
      title,
      url: `${QUANBEN_IO_ORIGIN}/n/${slug}/${num}.html`,
    });
  }
  return [...byNumber.entries()].sort((a, b) => a[0] - b[0]).map(([, item]) => item);
}

export const quanbenIoSource = {
  label: '全本小说网',
  supportsChapterContinuation: true,
  chapterFetchConcurrency: 4,
  searchUrlTemplate: QUANBEN_IO_SEARCH_TEMPLATE,
  matchesCatalogUrl: matchesQuanbenCatalog,
  matchesBookUrl: matchesQuanbenBook,
  matchesChapterUrl: matchesQuanbenChapter,

  parseCatalog(html: string, url: URL): BookSourceCatalog {
    if (!matchesQuanbenCatalog(url)) throw new Error('全本小说网目录地址格式不正确。');
    const isSearch = url.pathname === '/index.php';
    const catMatch = QUANBEN_CAT_PATH.exec(url.pathname);
    const catSlug = catMatch?.[1] ?? 'dushi';
    const category = {
      id: isSearch ? 'quanben-search' : `quanben-${catSlug}`,
      label: isSearch ? '搜索结果' : (QUANBEN_CAT_LABELS[catSlug] ?? '综合'),
      dimension: 'sunshine' as const,
    };

    const books = new Map<string, BookSourceBookItem>();
    const blocks = html.split(/<div\s+class=["']list2["'][^>]*>/i).slice(1);
    for (const block of blocks) {
      const linkMatch = /<a\b[^>]*href=["'](\/n\/([a-z0-9_-]{1,80})\/(?:list\.html)?)["'][^>]*>([\s\S]*?)<\/a>/i.exec(block);
      if (!linkMatch?.[2]) continue;
      const slug = linkMatch[2].toLowerCase();
      if (books.has(slug)) continue;
      const title = cleanText(linkMatch[3] ?? '');
      if (!title) continue;
      const authorMatch = /itemprop=["']author["'][^>]*>([\s\S]*?)<\/span>/i.exec(block);
      const author = cleanText(authorMatch?.[1] ?? '') || '网络作者';
      const descMatch = /itemprop=["']description["'][^>]*>([\s\S]*?)<\/p>/i.exec(block);
      const description = cleanText(descMatch?.[1] ?? '');
      const imgMatch = /<img\b[^>]*src=["']([^"']+)["']/i.exec(block);
      let coverUrl: string | undefined;
      if (imgMatch?.[1]) {
        const rawSrc = decodeXmlEntities(imgMatch[1]).trim();
        if (rawSrc.startsWith('//')) coverUrl = `https:${rawSrc}`;
        else if (/^https:\/\//i.test(rawSrc)) coverUrl = rawSrc;
        else if (rawSrc.startsWith('/')) coverUrl = `${QUANBEN_IO_ORIGIN}${rawSrc}`;
      }
      books.set(slug, {
        id: `quanben-${slug}`.slice(0, 64),
        code: slug.slice(0, 60),
        title: title.slice(0, 200),
        author: author.slice(0, 120),
        ...(description ? { description: description.slice(0, 500) } : {}),
        categoryId: category.id,
        dimension: category.dimension,
        format: 'txt',
        path: `quanben/${slug}.txt`,
        sizeBytes: 0,
        downloadUrl: `${QUANBEN_IO_ORIGIN}/n/${slug}/list.html`,
        ...(coverUrl ? { coverUrl } : {}),
      });
    }

    const nextMatch = /<a\b[^>]*href=["']([^"']+)["'][^>]*rel=["']next["']/i.exec(html)
      ?? /<p[^>]*class=["']page_next["'][^>]*>\s*<a\b[^>]*href=["']([^"']+)["']/i.exec(html);
    const nextUrl = !isSearch ? resolveSameOrigin(nextMatch?.[1], url, QUANBEN_IO_ORIGIN) : undefined;
    const nextPageUrl = nextUrl && matchesQuanbenCatalog(nextUrl) ? nextUrl.href : undefined;

    return {
      schemaVersion: 1,
      sourceName: '全本小说网',
      updatedAt: new Date().toISOString(),
      basePath: QUANBEN_IO_ORIGIN,
      categories: [category],
      books: [...books.values()],
      searchUrlTemplate: QUANBEN_IO_SEARCH_TEMPLATE,
      ...(nextPageUrl ? { nextPageUrl } : {}),
    };
  },

  parseBook(html: string, url: URL): PublicWebnovelBookDirectory {
    const m = QUANBEN_BOOK_PATH.exec(url.pathname);
    if (!m?.[1]) throw new Error('全本小说网作品地址格式不正确。');
    const slug = m[1];
    const title =
      cleanText(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1] ?? '') ||
      extractMetaContent(html, 'og:novel:book_name') ||
      slug;
    const author =
      cleanText(/itemprop=["']author["'][^>]*>([\s\S]*?)<\/span>/i.exec(html)?.[1] ?? '') ||
      cleanText(/作者\s*[:：]\s*([^<\r\n]+)/i.exec(html)?.[1] ?? '') ||
      '网络作者';
    return {
      title,
      author,
      chapters: parseQuanbenChapterAnchors(html, slug),
    };
  },

  async fetchBookDirectory(
    bookUrl: URL,
    bookHtml: string,
    fetchImpl: MainlandNovelFetchLike,
    signal?: AbortSignal
  ): Promise<PublicWebnovelBookDirectory> {
    const m = QUANBEN_BOOK_PATH.exec(bookUrl.pathname);
    if (!m?.[1]) throw new Error('全本小说网作品地址格式不正确。');
    const slug = m[1];
    const listUrl = `${QUANBEN_IO_ORIGIN}/n/${slug}/list.html`;
    let listHtml = bookHtml;
    if (!/load_more\(['"]\d+['"]\)/i.test(listHtml) && !/\/list\.html$/i.test(bookUrl.pathname)) {
      try {
        const resp = await fetchImpl(listUrl, {
          method: 'GET',
          headers: { Accept: 'text/html,*/*;q=0.5' },
          credentials: 'omit',
          signal,
        });
        if (resp.ok) listHtml = await resp.text();
      } catch {
        // 回退到详情页 HTML
      }
    }

    const baseDir = this.parseBook(listHtml, new URL(listUrl));
    const cb = /var\s+callback\s*=\s*['"]([a-z0-9_]+)['"]/i.exec(listHtml)?.[1];
    const bookId = /load_more\(\s*['"](\d{1,10})['"]\s*\)/i.exec(listHtml)?.[1];
    if (!cb || !bookId) return baseDir;

    try {
      const encoded = encodeQuanbenCallback(cb);
      const jsonpUrl = `${QUANBEN_IO_ORIGIN}/index.php?c=book&a=list.jsonp&callback=${encodeURIComponent(cb)}&book_id=${bookId}&b=${encodeURIComponent(encoded)}`;
      const resp = await fetchImpl(jsonpUrl, {
        method: 'GET',
        headers: {
          Accept: 'text/javascript,application/javascript,*/*;q=0.5',
          Referer: listUrl,
          'X-Proxy-Referer': listUrl,
        },
        credentials: 'omit',
        signal,
      });
      if (!resp.ok) return baseDir;
      const raw = await resp.text();
      const start = raw.indexOf('(');
      const end = raw.lastIndexOf(')');
      if (start < 0 || end <= start) return baseDir;
      const payload = JSON.parse(raw.slice(start + 1, end)) as { content?: unknown };
      if (typeof payload.content !== 'string' || !payload.content) return baseDir;
      const extraChapters = parseQuanbenChapterAnchors(payload.content, slug);
      if (extraChapters.length === 0) return baseDir;
      const merged = new Map<number, MainlandNovelChapterRef>();
      for (const ch of [...baseDir.chapters, ...extraChapters]) {
        const num = Number(/\/(\d+)\.html$/.exec(ch.url)?.[1]);
        if (Number.isFinite(num) && num > 0 && !merged.has(num)) merged.set(num, ch);
      }
      const chapters = [...merged.entries()].sort((a, b) => a[0] - b[0]).map(([, ch]) => ch);
      return { ...baseDir, chapters };
    } catch {
      return baseDir;
    }
  },

  parseChapterBody(html: string): string {
    const content = extractDivInnerHtml(html, /<div\b[^>]*id=["']content["'][^>]*>/i);
    if (!content || /文章内容不存在，或已被删除/.test(content)) return '';
    return extractParagraphs(content, QUANBEN_BOILERPLATE);
  },
};

// ---------------------------------------------------------------------------
// 2. 玩文学小说网（www.wanwx.com）— ~6.08 万本、2026-12-23 高频日更
// ---------------------------------------------------------------------------

export const WANWX_ORIGIN = 'https://www.wanwx.com';
export const WANWX_CATALOG_URL = `${WANWX_ORIGIN}/shuku/`;

const WANWX_SLUGS = 'shuku|xuanhuan|xianxia|dushi|lishi|wangyou|kehuan|kongbu|quanben';
const WANWX_CAT_LABELS: Record<string, string> = {
  shuku: '全部更新',
  xuanhuan: '玄幻奇幻',
  xianxia: '武侠仙侠',
  dushi: '都市言情',
  lishi: '历史军事',
  wangyou: '游戏竞技',
  kehuan: '科幻传奇',
  kongbu: '恐怖灵异',
  quanben: '完本小说',
};
const WANWX_CATALOG_PATH = new RegExp(`^\\/(${WANWX_SLUGS})\\/?$`);
const WANWX_BOOK_PATH = /^\/book\/([a-z0-9_-]{1,80})\.html$/i;
const WANWX_CHAPTER_PATH = /^\/book\/([a-z0-9_-]{1,80})\/(\d{1,8})\.html$/i;
const WANWX_BOILERPLATE = /(?:玩文学小说网|wanwx\.com|请记住本站|收藏书签|本章未完)/i;

const isWanwxOrigin = (url: URL) =>
  url.origin === WANWX_ORIGIN && !url.username && !url.password && !url.hash;

const matchesWanwxCatalog = (url: URL) => {
  if (!isWanwxOrigin(url) || !WANWX_CATALOG_PATH.test(url.pathname)) return false;
  if (!url.search) return true;
  const page = url.searchParams.get('page');
  return Boolean(page && /^[1-9]\d{0,4}$/.test(page));
};

const matchesWanwxBook = (url: URL) =>
  isWanwxOrigin(url) &&
  WANWX_BOOK_PATH.test(url.pathname) &&
  (!url.search || url.search === '?lumitalk_preview=1');

const matchesWanwxChapter = (url: URL) =>
  isWanwxOrigin(url) && !url.search && WANWX_CHAPTER_PATH.test(url.pathname);

export const wanwxSource = {
  label: '玩文学小说网',
  supportsChapterContinuation: true,
  chapterFetchConcurrency: 4,
  matchesCatalogUrl: matchesWanwxCatalog,
  matchesBookUrl: matchesWanwxBook,
  matchesChapterUrl: matchesWanwxChapter,

  parseCatalog(html: string, url: URL): BookSourceCatalog {
    if (!matchesWanwxCatalog(url)) throw new Error('玩文学小说网目录地址格式不正确。');
    const slugMatch = WANWX_CATALOG_PATH.exec(url.pathname);
    const catSlug = slugMatch?.[1] ?? 'shuku';
    const category = {
      id: `wanwx-${catSlug}`,
      label: WANWX_CAT_LABELS[catSlug] ?? '最近更新',
      dimension: 'sunshine' as const,
    };

    const books = new Map<string, BookSourceBookItem>();
    for (const trMatch of html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
      const row = trMatch[1] ?? '';
      const linkMatch = /<a\b[^>]*href=["']((?:https?:\/\/www\.wanwx\.com)?\/book\/([a-z0-9_-]{1,80})\.html)["'][^>]*>([\s\S]*?)<\/a>/i.exec(row);
      if (!linkMatch?.[2]) continue;
      const slug = linkMatch[2].toLowerCase();
      if (books.has(slug)) continue;
      const title = cleanText(linkMatch[3] ?? '');
      if (!title) continue;
      const tds = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => cleanText(m[1] ?? ''));
      const latestChapter = tds[1] ?? '';
      const author = tds[2] || '网络作者';
      const updated = tds[3] ?? '';
      books.set(slug, {
        id: `wanwx-${slug}`.slice(0, 64),
        code: slug.slice(0, 60),
        title: title.slice(0, 200),
        author: author.slice(0, 120),
        ...(latestChapter ? { description: `最新：${latestChapter}${updated ? ` · ${updated}` : ''}` } : {}),
        categoryId: category.id,
        dimension: category.dimension,
        format: 'txt',
        path: `wanwx/${slug}.txt`,
        sizeBytes: 0,
        downloadUrl: `${WANWX_ORIGIN}/book/${slug}.html`,
      });
    }

    const nextMatch = /<a\b[^>]*href=["']([^"']+)["'][^>]*>\s*下一页\s*<\/a>/i.exec(html);
    let nextPageUrl: string | undefined;
    if (nextMatch?.[1]) {
      const candidate = resolveSameOrigin(nextMatch[1], url, WANWX_ORIGIN);
      if (candidate) {
        if (!candidate.pathname.endsWith('/')) candidate.pathname += '/';
        if (matchesWanwxCatalog(candidate)) nextPageUrl = candidate.href;
      }
    }

    return {
      schemaVersion: 1,
      sourceName: '玩文学小说网',
      updatedAt: new Date().toISOString(),
      basePath: WANWX_ORIGIN,
      categories: [category],
      books: [...books.values()],
      ...(nextPageUrl ? { nextPageUrl } : {}),
    };
  },

  parseBook(html: string, url: URL): PublicWebnovelBookDirectory {
    const m = WANWX_BOOK_PATH.exec(url.pathname);
    if (!m?.[1]) throw new Error('玩文学小说网作品地址格式不正确。');
    const slug = m[1];
    const title =
      cleanText(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1] ?? '') ||
      extractMetaContent(html, 'og:novel:book_name') ||
      slug;
    const author =
      extractMetaContent(html, 'og:novel:author') ||
      cleanText(/作者\s*[:：]\s*([^<\s]+)/i.exec(html)?.[1] ?? '') ||
      '网络作者';

    const byId = new Map<number, MainlandNovelChapterRef>();
    const chRe = new RegExp(
      `<a\\b[^>]*href=["'](?:https?:\\/\\/www\\.wanwx\\.com)?\\/book\\/${slug}\\/(\\d{1,8})\\.html["'][^>]*>([\\s\\S]*?)<\\/a>`,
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
        url: `${WANWX_ORIGIN}/book/${slug}/${chId}.html`,
      });
    }
    const chapters = [...byId.entries()].sort((a, b) => a[0] - b[0]).map(([, ch]) => ch);
    return { title, author, chapters };
  },

  parseChapterBody(html: string): string {
    const content = extractDivInnerHtml(html, /<div\b[^>]*id=["']htmlContent["'][^>]*>/i);
    return extractParagraphs(content, WANWX_BOILERPLATE);
  },
};

// ---------------------------------------------------------------------------
// 3. 笔仙阁（www.bixiange.top）— ~2,900 本、8 分类全量日更（GB18030）
// ---------------------------------------------------------------------------

export const BIXIANGE_ORIGIN = 'https://www.bixiange.top';
export const BIXIANGE_CATALOG_URL = `${BIXIANGE_ORIGIN}/dsyq/`;

const BIXIANGE_SLUGS = 'dsyq|wxxz|xhqh|cyjk|khjj|ghxy|jsls|trxs';
const BIXIANGE_CAT_LABELS: Record<string, string> = {
  dsyq: '都市言情',
  wxxz: '武侠修真',
  xhqh: '玄幻奇幻',
  cyjk: '穿越架空',
  khjj: '科幻竞技',
  ghxy: '鬼话悬疑',
  jsls: '军事历史',
  trxs: '同人小说',
};
const BIXIANGE_CATALOG_PATH = new RegExp(`^\\/(${BIXIANGE_SLUGS})\\/(?:index_(\\d{1,3})\\.html)?$`);
const BIXIANGE_BOOK_PATH = new RegExp(`^\\/(${BIXIANGE_SLUGS})\\/(\\d{1,8})\\/?$`);
const BIXIANGE_CHAPTER_PATH = new RegExp(`^\\/(${BIXIANGE_SLUGS})\\/(\\d{1,8})\\/index\\/(\\d{1,6})\\.html$`);
const BIXIANGE_BOILERPLATE = /(?:笔仙阁|bixiange|电子书共享平台|如有侵权|版权归原作者)/i;

const isBixiangeOrigin = (url: URL) =>
  url.origin === BIXIANGE_ORIGIN && !url.username && !url.password && !url.hash;

const matchesBixiangeCatalog = (url: URL) =>
  isBixiangeOrigin(url) && !url.search && BIXIANGE_CATALOG_PATH.test(url.pathname);

const matchesBixiangeBook = (url: URL) =>
  isBixiangeOrigin(url) &&
  BIXIANGE_BOOK_PATH.test(url.pathname) &&
  (!url.search || url.search === '?lumitalk_preview=1');

const matchesBixiangeChapter = (url: URL) =>
  isBixiangeOrigin(url) && !url.search && BIXIANGE_CHAPTER_PATH.test(url.pathname);

export const bixiangeSource = {
  label: '笔仙阁',
  supportsChapterContinuation: true,
  chapterFetchConcurrency: 4,
  matchesCatalogUrl: matchesBixiangeCatalog,
  matchesBookUrl: matchesBixiangeBook,
  matchesChapterUrl: matchesBixiangeChapter,

  parseCatalog(html: string, url: URL): BookSourceCatalog {
    if (!matchesBixiangeCatalog(url)) throw new Error('笔仙阁目录地址格式不正确。');
    const pathMatch = BIXIANGE_CATALOG_PATH.exec(url.pathname);
    const slug = pathMatch?.[1] ?? 'dsyq';
    const category = {
      id: `bixiange-${slug}`,
      label: BIXIANGE_CAT_LABELS[slug] ?? '都市言情',
      dimension: 'sunshine' as const,
    };

    const books = new Map<string, BookSourceBookItem>();
    for (const liMatch of html.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)) {
      const li = liMatch[1] ?? '';
      const linkMatch = new RegExp(
        `href=["'](\\/(${BIXIANGE_SLUGS})\\/(\\d{1,8}))["'][^>]*>([\\s\\S]*?)<\\/a>`,
        'gi'
      );
      const matches = [...li.matchAll(linkMatch)];
      const titleMatch = matches.find((m) => cleanText(m[4] ?? '').length > 0);
      if (!titleMatch?.[1] || !titleMatch[3]) continue;
      const key = `${titleMatch[2]}-${titleMatch[3]}`;
      if (books.has(key)) continue;
      const rawTitle = cleanText(titleMatch[4] ?? '').replace(/\(\s*\d+\s*-\s*\d+\s*\)\s*$/, '').trim();
      if (!rawTitle) continue;
      const imgMatch = /<img\b[^>]*src=["']([^"']+)["']/i.exec(li);
      const coverUrl = imgMatch?.[1] ? resolveSameOrigin(imgMatch[1], url, BIXIANGE_ORIGIN)?.href : undefined;
      const author = cleanText(/作者\s*[:：]\s*([^<]+)/i.exec(li)?.[1] ?? '') || '网络作者';
      const desc = cleanText(/<div\s+class=["']descript["'][^>]*>([\s\S]*?)<\/div>/i.exec(li)?.[1] ?? '');
      books.set(key, {
        id: `bixiange-${key}`,
        code: key,
        title: rawTitle.slice(0, 200),
        author: author.slice(0, 120),
        ...(desc ? { description: desc.slice(0, 500) } : {}),
        categoryId: category.id,
        dimension: category.dimension,
        format: 'txt',
        path: `bixiange/${titleMatch[2]}/${titleMatch[3]}.txt`,
        sizeBytes: 0,
        downloadUrl: `${BIXIANGE_ORIGIN}${titleMatch[1].replace(/\/?$/, '/')}`,
        ...(coverUrl ? { coverUrl } : {}),
      });
    }

    const nextMatch = /<a\b[^>]*href=["']([^"']+)["'][^>]*>\s*下一页\s*<\/a>/i.exec(html);
    const nextUrl = resolveSameOrigin(nextMatch?.[1], url, BIXIANGE_ORIGIN);
    const nextPageUrl = nextUrl && matchesBixiangeCatalog(nextUrl) ? nextUrl.href : undefined;

    return {
      schemaVersion: 1,
      sourceName: '笔仙阁',
      updatedAt: new Date().toISOString(),
      basePath: BIXIANGE_ORIGIN,
      categories: [category],
      books: [...books.values()],
      ...(nextPageUrl ? { nextPageUrl } : {}),
    };
  },

  parseBook(html: string, url: URL): PublicWebnovelBookDirectory {
    const m = BIXIANGE_BOOK_PATH.exec(url.pathname);
    if (!m?.[1] || !m[2]) throw new Error('笔仙阁作品地址格式不正确。');
    const [, slug, bookId] = m;
    const rawTitle = cleanText(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1] ?? '');
    const title = rawTitle.replace(/\(\s*\d+\s*-\s*\d+\s*\)\s*$/, '').trim() || bookId;
    const author =
      (cleanText(/作者\s*[:：]\s*([^<]+)/i.exec(html)?.[1] ?? '').replace(/[_|｜\-—\s]*笔仙阁.*$/, '').trim()) ||
      '网络作者';

    const byIndex = new Map<number, MainlandNovelChapterRef>();
    const chRe = new RegExp(
      `<a\\b[^>]*href=["'](?:https?:\\/\\/www\\.bixiange\\.top)?\\/${slug}\\/${bookId}\\/index\\/(\\d{1,6})\\.html["'][^>]*>([\\s\\S]*?)<\\/a>`,
      'gi'
    );
    for (const cm of html.matchAll(chRe)) {
      const idx = Number(cm[1]);
      if (!Number.isFinite(idx) || idx <= 0 || byIndex.has(idx)) continue;
      const chTitle = cleanText(cm[2] ?? '');
      if (!chTitle || chTitle === '在线阅读') continue;
      byIndex.set(idx, {
        id: String(idx),
        title: chTitle,
        url: `${BIXIANGE_ORIGIN}/${slug}/${bookId}/index/${idx}.html`,
      });
    }
    const chapters = [...byIndex.entries()].sort((a, b) => a[0] - b[0]).map(([, ch]) => ch);
    return { title, author, chapters };
  },

  parseChapterBody(html: string): string {
    const content = extractDivInnerHtml(html, /<div\b[^>]*id=["']mycontent["'][^>]*>/i);
    return extractParagraphs(content, BIXIANGE_BOILERPLATE);
  },
};

// ---------------------------------------------------------------------------
// 4. 大文学（www.dephui.com，原 dawenxue.net 301 跳转主站）— 8 分类 + 榜单 614+ 本、极高日更频率
// ---------------------------------------------------------------------------

export const DAWENXUE_ORIGIN = 'https://www.dephui.com';
export const DAWENXUE_CATALOG_URL = `${DAWENXUE_ORIGIN}/fenlei4/`;

const DAWENXUE_CAT_LABELS: Record<string, string> = {
  '1': '言情小说',
  '2': '玄幻小说',
  '3': '武侠小说',
  '4': '都市小说',
  '5': '历史小说',
  '6': '网游小说',
  '7': '科幻小说',
  '8': '其他小说',
};
const DAWENXUE_CATALOG_PATH = /^\/(?:fenlei([1-8])\/|top\/(?:weekvisit|monthvisit|allvisit)\.html|quanben\/allvisit\.html)$/;
const DAWENXUE_BOOK_PATH = /^\/(\d{1,8})\/$/;
const DAWENXUE_CHAPTER_PATH = /^\/(\d{1,8})\/(\d{1,10})\.html$/;
const DAWENXUE_BOILERPLATE = /(?:大文学|dawenxue|dephui|请记住本站|收藏书签)/i;

const isDawenxueOrigin = (url: URL) =>
  url.origin === DAWENXUE_ORIGIN && !url.username && !url.password && !url.hash;

const matchesDawenxueCatalog = (url: URL) =>
  isDawenxueOrigin(url) && !url.search && DAWENXUE_CATALOG_PATH.test(url.pathname);

const matchesDawenxueBook = (url: URL) =>
  isDawenxueOrigin(url) &&
  DAWENXUE_BOOK_PATH.test(url.pathname) &&
  (!url.search || url.search === '?lumitalk_preview=1');

const matchesDawenxueChapter = (url: URL) =>
  isDawenxueOrigin(url) && !url.search && DAWENXUE_CHAPTER_PATH.test(url.pathname);

export const dawenxueSource = {
  label: '大文学',
  supportsChapterContinuation: true,
  chapterFetchConcurrency: 4,
  matchesCatalogUrl: matchesDawenxueCatalog,
  matchesBookUrl: matchesDawenxueBook,
  matchesChapterUrl: matchesDawenxueChapter,

  parseCatalog(html: string, url: URL): BookSourceCatalog {
    if (!matchesDawenxueCatalog(url)) throw new Error('大文学目录地址格式不正确。');
    const pathMatch = DAWENXUE_CATALOG_PATH.exec(url.pathname);
    const catId = pathMatch?.[1];
    const category = {
      id: catId ? `dawenxue-f${catId}` : 'dawenxue-top',
      label: catId ? (DAWENXUE_CAT_LABELS[catId] ?? '都市小说') : '热门榜单',
      dimension: 'sunshine' as const,
    };

    const books = new Map<string, BookSourceBookItem>();
    for (const liMatch of html.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)) {
      const li = liMatch[1] ?? '';
      const s2Match = /<span\s+class=["']s2["'][^>]*>([\s\S]*?)<\/span>/i.exec(li);
      const bookLink = /<a\b[^>]*href=["']\/(\d{1,8})\/["'][^>]*>([\s\S]*?)<\/a>/i.exec(s2Match?.[1] ?? li);
      if (!bookLink?.[1]) continue;
      const bookId = bookLink[1];
      if (books.has(bookId)) continue;
      const title = cleanText(bookLink[2] ?? '');
      if (!title) continue;
      const author = cleanText(/<span\s+class=["']s4["'][^>]*>([\s\S]*?)<\/span>/i.exec(li)?.[1] ?? '') || '网络作者';
      const latest = cleanText(/<span\s+class=["']s3["'][^>]*>([\s\S]*?)<\/span>/i.exec(li)?.[1] ?? '');
      const date = cleanText(/<span\s+class=["']s5["'][^>]*>([\s\S]*?)<\/span>/i.exec(li)?.[1] ?? '');
      const bucket = Math.floor(Number(bookId) / 1000);
      books.set(bookId, {
        id: `dawenxue-${bookId}`,
        code: bookId,
        title: title.slice(0, 200),
        author: author.slice(0, 120),
        ...(latest ? { description: `最新：${latest}${date ? ` · ${date}` : ''}` } : {}),
        categoryId: category.id,
        dimension: category.dimension,
        format: 'txt',
        path: `dawenxue/${bookId}.txt`,
        sizeBytes: 0,
        downloadUrl: `${DAWENXUE_ORIGIN}/${bookId}/`,
        coverUrl: `https://www.dephui.com/img/${bucket}/${bookId}.jpg`,
      });
    }

    return {
      schemaVersion: 1,
      sourceName: '大文学',
      updatedAt: new Date().toISOString(),
      basePath: DAWENXUE_ORIGIN,
      categories: [category],
      books: [...books.values()],
    };
  },

  parseBook(html: string, url: URL): PublicWebnovelBookDirectory {
    const m = DAWENXUE_BOOK_PATH.exec(url.pathname);
    if (!m?.[1]) throw new Error('大文学作品地址格式不正确。');
    const bookId = m[1];
    const title =
      extractMetaContent(html, 'og:novel:book_name') ||
      cleanText(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1] ?? '') ||
      bookId;
    const author = extractMetaContent(html, 'og:novel:author') || '网络作者';

    const byId = new Map<number, MainlandNovelChapterRef>();
    const chRe = new RegExp(
      `<a\\b[^>]*href=["'](?:https?:\\/\\/www\\.(?:dephui\\.com|dawenxue\\.net))?\\/${bookId}\\/(\\d{1,10})\\.html["'][^>]*>([\\s\\S]*?)<\\/a>`,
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
        url: `${DAWENXUE_ORIGIN}/${bookId}/${chId}.html`,
      });
    }
    const chapters = [...byId.entries()].sort((a, b) => a[0] - b[0]).map(([, ch]) => ch);
    return { title, author, chapters };
  },

  parseChapterBody(html: string): string {
    const content = extractDivInnerHtml(html, /<div\b[^>]*id=["']htmlContent["'][^>]*>/i);
    return extractParagraphs(content, DAWENXUE_BOILERPLATE);
  },
};
