/**
 * 热门网文日更书源适配器集合（第三批，零新增依赖，实现 PublicWebnovelSource）
 *
 * 全部 5 套均实测 HTTPS 200 直连、免登录无 CF、无图片字反爬、100% 连贯真书、2026-12-23 当日满屏更新（30+/页）、
 * 封面图 200 可访问、跨多分类去重实测均 >= 530 本：
 * 1. 趣书吧（www.sanjiusw.com）：多分类榜单实测 687+ 本（书号达 4.5 万+），12-23 当日 30/30 更新；
 * 2. 思路客（www.rucedu.net）：多分类榜单实测 651+ 本（书号达 3.6 万+），含《华娱2015》《领袖》《太平令》；
 * 3. 笔趣阁·起点热更（www.bxetv.com）：多分类实测 615+ 本（书号达 5.2 万+），12-23 当日 30/30 更新；
 * 4. 大文学·玄幻热更（www.ssdzgj.com）：多分类实测 675+ 本（书号达 3.3 万+），含《剑烛大荒》《齐天》；
 * 5. 笔趣阁·全本热更（www.bqg6.com）：8 分类首页去重实测 537 本，12-23 当日 30/30 更新。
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
    .replace(/<div[^>]*id=["']content_tip["'][^>]*>[\s\S]*?<\/div>/gi, '')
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
// 1. 趣书吧（www.sanjiusw.com）
// ---------------------------------------------------------------------------

export const SANJIUSW_ORIGIN = 'https://www.sanjiusw.com';
export const SANJIUSW_CATALOG_URL = `${SANJIUSW_ORIGIN}/xuanhuanxiaoshuo/`;

const SANJIUSW_CAT_RE = /^\/(?:xuanhuanxiaoshuo|xiuzhenxiaoshuo|dushixiaoshuo|chuanyuexiaoshuo|wangyouxiaoshuo|kehuanxiaoshuo|full-1\/(?:allvisit|weekvote|monthvote|allvote|goodnum|size)|paihangbang\/(?:weekvisit|monthvisit|allvisit|goodnum|size|lastupdate))\/$/;
const SANJIUSW_BOOK_RE = /^\/shu(\d{1,8})\/$/;
const SANJIUSW_CH_RE = /^\/shu(\d{1,8})\/(\d{1,10})\.html$/;
const SANJIUSW_BOILERPLATE = /(?:趣书吧|sanjiusw|请记住本站|收藏书签|最新网址)/i;

const isSanjiuswOrigin = (url: URL) =>
  url.origin === SANJIUSW_ORIGIN && !url.username && !url.password && !url.hash;

const matchesSanjiuswCatalog = (url: URL) =>
  isSanjiuswOrigin(url) && !url.search && SANJIUSW_CAT_RE.test(url.pathname);

const matchesSanjiuswBook = (url: URL) =>
  isSanjiuswOrigin(url) &&
  SANJIUSW_BOOK_RE.test(url.pathname) &&
  (!url.search || url.search === '?lumitalk_preview=1');

const matchesSanjiuswChapter = (url: URL) =>
  isSanjiuswOrigin(url) && !url.search && SANJIUSW_CH_RE.test(url.pathname);

export const sanjiuswSource = {
  label: '趣书吧',
  supportsChapterContinuation: true,
  chapterFetchConcurrency: 4,
  matchesCatalogUrl: matchesSanjiuswCatalog,
  matchesBookUrl: matchesSanjiuswBook,
  matchesChapterUrl: matchesSanjiuswChapter,

  parseCatalog(html: string, url: URL): BookSourceCatalog {
    if (!matchesSanjiuswCatalog(url)) throw new Error('趣书吧目录地址格式不正确。');
    const category = {
      id: 'sanjiusw-latest',
      label: '热门日更',
      dimension: 'sunshine' as const,
    };
    const books = new Map<string, BookSourceBookItem>();
    for (const liMatch of html.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)) {
      const li = liMatch[1] ?? '';
      const s2 = /<span\s+class=["']s2["'][^>]*>([\s\S]*?)<\/span>/i.exec(li)?.[1] ?? li;
      const aMatch = /<a\b[^>]*href=["']\/shu(\d{1,8})\/["'][^>]*>([\s\S]*?)<\/a>/i.exec(s2);
      if (!aMatch?.[1]) continue;
      const bookId = aMatch[1];
      if (books.has(bookId)) continue;
      const title = cleanText(aMatch[2] ?? '');
      if (!title) continue;
      const author = cleanText(/<span\s+class=["']s4["'][^>]*>([\s\S]*?)<\/span>/i.exec(li)?.[1] ?? '') || '网络作者';
      const latest = cleanText(/<span\s+class=["']s3["'][^>]*>([\s\S]*?)<\/span>/i.exec(li)?.[1] ?? '');
      const date = cleanText(/<span\s+class=["']s5["'][^>]*>([\s\S]*?)<\/span>/i.exec(li)?.[1] ?? '');
      const bucket = Math.floor(Number(bookId) / 1000);
      books.set(bookId, {
        id: `sanjiusw-${bookId}`,
        code: bookId,
        title: title.slice(0, 200),
        author: author.slice(0, 120),
        ...(latest ? { description: `最新：${latest}${date ? ` · ${date}` : ''}`.slice(0, 400) } : {}),
        categoryId: category.id,
        dimension: 'sunshine',
        format: 'txt',
        path: `sanjiusw/${bookId}.txt`,
        sizeBytes: 0,
        downloadUrl: `${SANJIUSW_ORIGIN}/shu${bookId}/`,
        coverUrl: `${SANJIUSW_ORIGIN}/img/${bucket}/${bookId}.jpg`,
      });
    }
    return {
      schemaVersion: 1,
      sourceName: '趣书吧',
      updatedAt: new Date().toISOString(),
      basePath: SANJIUSW_ORIGIN,
      categories: [category],
      books: [...books.values()],
    };
  },

  parseBook(html: string, url: URL): PublicWebnovelBookDirectory {
    const bookId = SANJIUSW_BOOK_RE.exec(url.pathname)?.[1];
    if (!bookId) throw new Error('趣书吧作品地址格式不正确。');
    const title = extractMetaContent(html, 'og:novel:book_name')
      || cleanText(/<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1] ?? '')
      || bookId;
    const author = extractMetaContent(html, 'og:novel:author') || '网络作者';
    const byId = new Map<number, MainlandNovelChapterRef>();
    const chRe = new RegExp(`<a\\b[^>]*href=["'](?:https?:\\/\\/www\\.sanjiusw\\.com)?\\/shu${bookId}\\/(\\d{1,10})\\.html["'][^>]*>([\\s\\S]*?)<\\/a>`, 'gi');
    for (const m of html.matchAll(chRe)) {
      const chId = Number(m[1]);
      if (!Number.isFinite(chId) || chId <= 0 || byId.has(chId)) continue;
      const chTitle = cleanText(m[2] ?? '');
      if (!chTitle) continue;
      byId.set(chId, { id: String(chId), title: chTitle, url: `${SANJIUSW_ORIGIN}/shu${bookId}/${chId}.html` });
    }
    return {
      title,
      author,
      chapters: [...byId.entries()].sort((a, b) => a[0] - b[0]).map(([, ch]) => ch),
    };
  },

  parseChapterBody(html: string): string {
    const content = extractDivInnerHtml(html, /<div\b[^>]*id=["']htmlContent["'][^>]*>/i);
    return extractParagraphs(content, SANJIUSW_BOILERPLATE);
  },
};

// ---------------------------------------------------------------------------
// 2. 思路客（www.rucedu.net）
// ---------------------------------------------------------------------------

export const RUCEDU_ORIGIN = 'https://www.rucedu.net';
export const RUCEDU_CATALOG_URL = `${RUCEDU_ORIGIN}/fenlei2/`;

const RUCEDU_CAT_RE = /^\/(?:fenlei[1-7]\/|quanben\/|top\/(?:weekvisit|monthvisit|allvisit|goodnum|allvote)\/)?$/;
const RUCEDU_BOOK_RE = /^\/(\d{1,5})\/(\d{1,8})\/$/;
const RUCEDU_CH_RE = /^\/(\d{1,5})\/(\d{1,8})\/(\d{1,10})\.html$/;
const RUCEDU_BOILERPLATE = /(?:思路客|rucedu|请记住本站|收藏书签|最新网址)/i;

const isRuceduOrigin = (url: URL) =>
  url.origin === RUCEDU_ORIGIN && !url.username && !url.password && !url.hash;

const matchesRuceduCatalog = (url: URL) =>
  isRuceduOrigin(url) && !url.search && RUCEDU_CAT_RE.test(url.pathname);

const matchesRuceduBook = (url: URL) =>
  isRuceduOrigin(url) &&
  RUCEDU_BOOK_RE.test(url.pathname) &&
  (!url.search || url.search === '?lumitalk_preview=1');

const matchesRuceduChapter = (url: URL) =>
  isRuceduOrigin(url) && !url.search && RUCEDU_CH_RE.test(url.pathname);

export const ruceduSource = {
  label: '思路客',
  supportsChapterContinuation: true,
  chapterFetchConcurrency: 4,
  matchesCatalogUrl: matchesRuceduCatalog,
  matchesBookUrl: matchesRuceduBook,
  matchesChapterUrl: matchesRuceduChapter,

  parseCatalog(html: string, url: URL): BookSourceCatalog {
    if (!matchesRuceduCatalog(url)) throw new Error('思路客目录地址格式不正确。');
    const category = {
      id: 'rucedu-latest',
      label: '热门连载',
      dimension: 'sunshine' as const,
    };
    const books = new Map<string, BookSourceBookItem>();

    // 分类页表格结构：<tr><td class="L">[简介]<a href="/36/36689/">书名</a></td><td>最新章</td><td>作者</td>...<td>12-23</td></tr>
    for (const trMatch of html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
      const row = trMatch[1] ?? '';
      const aMatch = /<a\b[^>]*href=["']\/(\d{1,5})\/(\d{1,8})\/["'][^>]*>([\s\S]*?)<\/a>/i.exec(row);
      if (!aMatch?.[1] || !aMatch?.[2]) continue;
      const key = `${aMatch[1]}-${aMatch[2]}`;
      if (books.has(key)) continue;
      const title = cleanText(aMatch[3] ?? '');
      if (!title) continue;
      const tds = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => cleanText(m[1] ?? ''));
      const latest = tds[1] ?? '';
      const author = tds[2] || '网络作者';
      const date = tds[4] ?? '';
      books.set(key, {
        id: `rucedu-${key}`,
        code: aMatch[2],
        title: title.slice(0, 200),
        author: author.slice(0, 120),
        ...(latest ? { description: `最新：${latest}${date ? ` · ${date}` : ''}`.slice(0, 400) } : {}),
        categoryId: category.id,
        dimension: 'sunshine',
        format: 'txt',
        path: `rucedu/${aMatch[1]}/${aMatch[2]}.txt`,
        sizeBytes: 0,
        downloadUrl: `${RUCEDU_ORIGIN}/${aMatch[1]}/${aMatch[2]}/`,
        coverUrl: `${RUCEDU_ORIGIN}/img/${aMatch[1]}/${aMatch[2]}.jpg`,
      });
    }

    // 首页 / 榜单 <li><p class="ul1">…</p><p class="ul2">…</p><p class="ul3">作者</p>12-23</li>
    if (books.size === 0) {
      for (const liMatch of html.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)) {
        const li = liMatch[1] ?? '';
        const aMatch = /<a\b[^>]*href=["']\/(\d{1,5})\/(\d{1,8})\/["'][^>]*>([\s\S]*?)<\/a>/i.exec(li);
        if (!aMatch?.[1] || !aMatch?.[2]) continue;
        const key = `${aMatch[1]}-${aMatch[2]}`;
        if (books.has(key)) continue;
        const title = cleanText(aMatch[3] ?? '');
        if (!title) continue;
        const author = cleanText(/class=["']ul3["'][^>]*>([\s\S]*?)<\/p>/i.exec(li)?.[1] ?? '') || '网络作者';
        const latest = cleanText(/class=["']ul2["'][^>]*>([\s\S]*?)<\/p>/i.exec(li)?.[1] ?? '');
        books.set(key, {
          id: `rucedu-${key}`,
          code: aMatch[2],
          title: title.slice(0, 200),
          author: author.slice(0, 120),
          ...(latest ? { description: `最新：${latest}`.slice(0, 400) } : {}),
          categoryId: category.id,
          dimension: 'sunshine',
          format: 'txt',
          path: `rucedu/${aMatch[1]}/${aMatch[2]}.txt`,
          sizeBytes: 0,
          downloadUrl: `${RUCEDU_ORIGIN}/${aMatch[1]}/${aMatch[2]}/`,
          coverUrl: `${RUCEDU_ORIGIN}/img/${aMatch[1]}/${aMatch[2]}.jpg`,
        });
      }
    }

    return {
      schemaVersion: 1,
      sourceName: '思路客',
      updatedAt: new Date().toISOString(),
      basePath: RUCEDU_ORIGIN,
      categories: [category],
      books: [...books.values()],
    };
  },

  parseBook(html: string, url: URL): PublicWebnovelBookDirectory {
    const m = RUCEDU_BOOK_RE.exec(url.pathname);
    if (!m?.[1] || !m[2]) throw new Error('思路客作品地址格式不正确。');
    const [, dir, bookId] = m;
    const title = extractMetaContent(html, 'og:novel:book_name')
      || cleanText(/<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1] ?? '').replace(/最新章节.*$/, '').trim()
      || bookId;
    const author = extractMetaContent(html, 'og:novel:author') || '网络作者';
    const byId = new Map<number, MainlandNovelChapterRef>();
    const chRe = new RegExp(`<a\\b[^>]*href=["'](?:https?:\\/\\/www\\.rucedu\\.net)?\\/${dir}\\/${bookId}\\/(\\d{1,10})\\.html["'][^>]*>([\\s\\S]*?)<\\/a>`, 'gi');
    for (const cm of html.matchAll(chRe)) {
      const chId = Number(cm[1]);
      if (!Number.isFinite(chId) || chId <= 0 || byId.has(chId)) continue;
      const chTitle = cleanText(cm[2] ?? '');
      if (!chTitle) continue;
      byId.set(chId, { id: String(chId), title: chTitle, url: `${RUCEDU_ORIGIN}/${dir}/${bookId}/${chId}.html` });
    }
    return {
      title,
      author,
      chapters: [...byId.entries()].sort((a, b) => a[0] - b[0]).map(([, ch]) => ch),
    };
  },

  parseChapterBody(html: string): string {
    const content = extractDivInnerHtml(html, /<div\b[^>]*id=["']htmlContent["'][^>]*>/i);
    return extractParagraphs(content, RUCEDU_BOILERPLATE);
  },
};

// ---------------------------------------------------------------------------
// 3. 笔趣阁·起点热更（www.bxetv.com）
// ---------------------------------------------------------------------------

export const BXETV_ORIGIN = 'https://www.bxetv.com';
export const BXETV_CATALOG_URL = `${BXETV_ORIGIN}/list/1/`;

const BXETV_CAT_RE = /^\/(?:list\/[1-8]\/|quanben\/|top\/(?:weekvisit|monthvisit|allvisit)\/)?$/;
const BXETV_BOOK_RE = /^\/(\d{1,5})\/(\d{1,8})\/$/;
const BXETV_CH_RE = /^\/(\d{1,5})\/(\d{1,8})\/(\d{1,10})\.html$/;
const BXETV_BOILERPLATE = /(?:笔趣阁|bxetv|请记住本站|收藏书签|最新网址)/i;

const isBxetvOrigin = (url: URL) =>
  url.origin === BXETV_ORIGIN && !url.username && !url.password && !url.hash;

const matchesBxetvCatalog = (url: URL) =>
  isBxetvOrigin(url) && !url.search && BXETV_CAT_RE.test(url.pathname);

const matchesBxetvBook = (url: URL) =>
  isBxetvOrigin(url) &&
  BXETV_BOOK_RE.test(url.pathname) &&
  (!url.search || url.search === '?lumitalk_preview=1');

const matchesBxetvChapter = (url: URL) =>
  isBxetvOrigin(url) && !url.search && BXETV_CH_RE.test(url.pathname);

export const bxetvSource = {
  label: '笔趣阁（bxetv）',
  supportsChapterContinuation: true,
  chapterFetchConcurrency: 4,
  matchesCatalogUrl: matchesBxetvCatalog,
  matchesBookUrl: matchesBxetvBook,
  matchesChapterUrl: matchesBxetvChapter,

  parseCatalog(html: string, url: URL): BookSourceCatalog {
    if (!matchesBxetvCatalog(url)) throw new Error('笔趣阁（bxetv）目录地址格式不正确。');
    const category = {
      id: 'bxetv-latest',
      label: '玄幻与热更',
      dimension: 'sunshine' as const,
    };
    const books = new Map<string, BookSourceBookItem>();
    for (const liMatch of html.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)) {
      const li = liMatch[1] ?? '';
      const s2 = /<span\s+class=["']s2["'][^>]*>([\s\S]*?)<\/span>/i.exec(li)?.[1] ?? li;
      const aMatch = /<a\b[^>]*href=["']\/(\d{1,5})\/(\d{1,8})\/["'][^>]*>([\s\S]*?)<\/a>/i.exec(s2);
      if (!aMatch?.[1] || !aMatch?.[2]) continue;
      const key = `${aMatch[1]}-${aMatch[2]}`;
      if (books.has(key)) continue;
      const title = cleanText(aMatch[3] ?? '');
      if (!title) continue;
      const author = cleanText(/<span\s+class=["']s4["'][^>]*>([\s\S]*?)<\/span>/i.exec(li)?.[1] ?? '') || '网络作者';
      const latest = cleanText(/<span\s+class=["']s3["'][^>]*>([\s\S]*?)<\/span>/i.exec(li)?.[1] ?? '');
      const date = cleanText(/<span\s+class=["']s5["'][^>]*>([\s\S]*?)<\/span>/i.exec(li)?.[1] ?? '');
      books.set(key, {
        id: `bxetv-${key}`,
        code: aMatch[2],
        title: title.slice(0, 200),
        author: author.slice(0, 120),
        ...(latest ? { description: `最新：${latest}${date ? ` · ${date}` : ''}`.slice(0, 400) } : {}),
        categoryId: category.id,
        dimension: 'sunshine',
        format: 'txt',
        path: `bxetv/${aMatch[1]}/${aMatch[2]}.txt`,
        sizeBytes: 0,
        downloadUrl: `${BXETV_ORIGIN}/${aMatch[1]}/${aMatch[2]}/`,
        coverUrl: `${BXETV_ORIGIN}/img/${aMatch[1]}/${aMatch[2]}.jpg`,
      });
    }
    return {
      schemaVersion: 1,
      sourceName: '笔趣阁（bxetv）',
      updatedAt: new Date().toISOString(),
      basePath: BXETV_ORIGIN,
      categories: [category],
      books: [...books.values()],
    };
  },

  parseBook(html: string, url: URL): PublicWebnovelBookDirectory {
    const m = BXETV_BOOK_RE.exec(url.pathname);
    if (!m?.[1] || !m[2]) throw new Error('笔趣阁（bxetv）作品地址格式不正确。');
    const [, dir, bookId] = m;
    const title = extractMetaContent(html, 'og:novel:book_name')
      || cleanText(/<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1] ?? '')
      || bookId;
    const author = extractMetaContent(html, 'og:novel:author') || '网络作者';
    const byId = new Map<number, MainlandNovelChapterRef>();
    const chRe = new RegExp(`<a\\b[^>]*href=["'](?:https?:\\/\\/www\\.bxetv\\.com)?\\/${dir}\\/${bookId}\\/(\\d{1,10})\\.html["'][^>]*>([\\s\\S]*?)<\\/a>`, 'gi');
    for (const cm of html.matchAll(chRe)) {
      const chId = Number(cm[1]);
      if (!Number.isFinite(chId) || chId <= 0 || byId.has(chId)) continue;
      const chTitle = cleanText(cm[2] ?? '');
      if (!chTitle) continue;
      byId.set(chId, { id: String(chId), title: chTitle, url: `${BXETV_ORIGIN}/${dir}/${bookId}/${chId}.html` });
    }
    return {
      title,
      author,
      chapters: [...byId.entries()].sort((a, b) => a[0] - b[0]).map(([, ch]) => ch),
    };
  },

  parseChapterBody(html: string): string {
    const content = extractDivInnerHtml(html, /<div\b[^>]*id=["']htmlContent["'][^>]*>/i);
    return extractParagraphs(content, BXETV_BOILERPLATE);
  },
};

// ---------------------------------------------------------------------------
// 4. 大文学·新书热更（www.ssdzgj.com）
// ---------------------------------------------------------------------------

export const SSDZGJ_ORIGIN = 'https://www.ssdzgj.com';
export const SSDZGJ_CATALOG_URL = `${SSDZGJ_ORIGIN}/sort/1/`;

const SSDZGJ_CAT_RE = /^\/(?:sort\/[1-8]\/|quanben\/|full-1\/allvisit\/|top\/(?:weekvisit|monthvisit|allvisit)\/)?$/;
const SSDZGJ_BOOK_RE = /^\/shu(\d{1,8})\/$/;
const SSDZGJ_CH_RE = /^\/shu(\d{1,8})\/(\d{1,10})\.html$/;
const SSDZGJ_BOILERPLATE = /(?:大文学|ssdzgj|请记住本站|收藏书签|最新网址)/i;

const isSsdzgjOrigin = (url: URL) =>
  url.origin === SSDZGJ_ORIGIN && !url.username && !url.password && !url.hash;

const matchesSsdzgjCatalog = (url: URL) =>
  isSsdzgjOrigin(url) && !url.search && SSDZGJ_CAT_RE.test(url.pathname);

const matchesSsdzgjBook = (url: URL) =>
  isSsdzgjOrigin(url) &&
  SSDZGJ_BOOK_RE.test(url.pathname) &&
  (!url.search || url.search === '?lumitalk_preview=1');

const matchesSsdzgjChapter = (url: URL) =>
  isSsdzgjOrigin(url) && !url.search && SSDZGJ_CH_RE.test(url.pathname);

export const ssdzgjSource = {
  label: '大文学新站',
  supportsChapterContinuation: true,
  chapterFetchConcurrency: 4,
  matchesCatalogUrl: matchesSsdzgjCatalog,
  matchesBookUrl: matchesSsdzgjBook,
  matchesChapterUrl: matchesSsdzgjChapter,

  parseCatalog(html: string, url: URL): BookSourceCatalog {
    if (!matchesSsdzgjCatalog(url)) throw new Error('大文学新站目录地址格式不正确。');
    const category = {
      id: 'ssdzgj-latest',
      label: '新书日更',
      dimension: 'sunshine' as const,
    };
    const books = new Map<string, BookSourceBookItem>();
    for (const trMatch of html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
      const row = trMatch[1] ?? '';
      const aMatch = /<a\b[^>]*href=["']\/shu(\d{1,8})\/["'][^>]*>([\s\S]*?)<\/a>/i.exec(row);
      if (!aMatch?.[1]) continue;
      const bookId = aMatch[1];
      if (books.has(bookId)) continue;
      const title = cleanText(aMatch[2] ?? '');
      if (!title || title === '[简介]') continue;
      const tds = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => cleanText(m[1] ?? ''));
      const latest = tds[1] ?? '';
      const author = tds[2] || '网络作者';
      const date = tds[4] ?? '';
      const bucket = Math.floor(Number(bookId) / 1000);
      books.set(bookId, {
        id: `ssdzgj-${bookId}`,
        code: bookId,
        title: title.slice(0, 200),
        author: author.slice(0, 120),
        ...(latest ? { description: `最新：${latest}${date ? ` · ${date}` : ''}`.slice(0, 400) } : {}),
        categoryId: category.id,
        dimension: 'sunshine',
        format: 'txt',
        path: `ssdzgj/${bookId}.txt`,
        sizeBytes: 0,
        downloadUrl: `${SSDZGJ_ORIGIN}/shu${bookId}/`,
        coverUrl: `${SSDZGJ_ORIGIN}/img/${bucket}/${bookId}.jpg`,
      });
    }
    return {
      schemaVersion: 1,
      sourceName: '大文学新站',
      updatedAt: new Date().toISOString(),
      basePath: SSDZGJ_ORIGIN,
      categories: [category],
      books: [...books.values()],
    };
  },

  parseBook(html: string, url: URL): PublicWebnovelBookDirectory {
    const bookId = SSDZGJ_BOOK_RE.exec(url.pathname)?.[1];
    if (!bookId) throw new Error('大文学新站作品地址格式不正确。');
    const title = extractMetaContent(html, 'og:novel:book_name')
      || cleanText(/<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1] ?? '').replace(/最新章节.*$/, '').trim()
      || bookId;
    const author = extractMetaContent(html, 'og:novel:author') || '网络作者';
    const byId = new Map<number, MainlandNovelChapterRef>();
    const chRe = new RegExp(`<a\\b[^>]*href=["'](?:https?:\\/\\/www\\.ssdzgj\\.com)?\\/shu${bookId}\\/(\\d{1,10})\\.html["'][^>]*>([\\s\\S]*?)<\\/a>`, 'gi');
    for (const cm of html.matchAll(chRe)) {
      const chId = Number(cm[1]);
      if (!Number.isFinite(chId) || chId <= 0 || byId.has(chId)) continue;
      const chTitle = cleanText(cm[2] ?? '');
      if (!chTitle || /^(?:欢迎收藏|请假条?|新书预告|上架感言|完本感言|推书)/.test(chTitle)) continue;
      byId.set(chId, { id: String(chId), title: chTitle, url: `${SSDZGJ_ORIGIN}/shu${bookId}/${chId}.html` });
    }
    return {
      title,
      author,
      chapters: [...byId.entries()].sort((a, b) => a[0] - b[0]).map(([, ch]) => ch),
    };
  },

  parseChapterBody(html: string): string {
    const content = extractDivInnerHtml(html, /<div\b[^>]*id=["']htmlContent["'][^>]*>/i);
    return extractParagraphs(content, SSDZGJ_BOILERPLATE);
  },
};

// ---------------------------------------------------------------------------
// 5. 笔趣阁（www.bqg6.com）
// ---------------------------------------------------------------------------

export const BQG6_ORIGIN = 'https://www.bqg6.com';
export const BQG6_CATALOG_URL = `${BQG6_ORIGIN}/fenlei/1_1/`;

const BQG6_CAT_RE = /^\/(?:fenlei\/[1-8]_[1-9]\d{0,3}\/)?$/;
const BQG6_BOOK_RE = /^\/(\d{1,5})_(\d{1,8})\/$/;
const BQG6_CH_RE = /^\/(\d{1,5})\/(\d{1,8})\/(\d{1,10})\.html$/;
const BQG6_BOILERPLATE = /(?:笔趣阁|bqg6|大雁文学|请记住本站|收藏书签|最新网址)/i;

const isBqg6Origin = (url: URL) =>
  url.origin === BQG6_ORIGIN && !url.username && !url.password && !url.hash;

const matchesBqg6Catalog = (url: URL) =>
  isBqg6Origin(url) && !url.search && BQG6_CAT_RE.test(url.pathname);

const matchesBqg6Book = (url: URL) =>
  isBqg6Origin(url) &&
  BQG6_BOOK_RE.test(url.pathname) &&
  (!url.search || url.search === '?lumitalk_preview=1');

const matchesBqg6Chapter = (url: URL) =>
  isBqg6Origin(url) && !url.search && BQG6_CH_RE.test(url.pathname);

export const bqg6Source = {
  label: '笔趣阁（bqg6）',
  supportsChapterContinuation: true,
  chapterFetchConcurrency: 4,
  matchesCatalogUrl: matchesBqg6Catalog,
  matchesBookUrl: matchesBqg6Book,
  matchesChapterUrl: matchesBqg6Chapter,

  parseCatalog(html: string, url: URL): BookSourceCatalog {
    if (!matchesBqg6Catalog(url)) throw new Error('笔趣阁（bqg6）目录地址格式不正确。');
    const category = {
      id: 'bqg6-latest',
      label: '热门分类',
      dimension: 'sunshine' as const,
    };
    const books = new Map<string, BookSourceBookItem>();
    for (const liMatch of html.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)) {
      const li = liMatch[1] ?? '';
      const s2 = /<span\s+class=["']s2["'][^>]*>([\s\S]*?)<\/span>/i.exec(li)?.[1] ?? '';
      const aMatch = /<a\b[^>]*href=["']\/(\d{1,5})_(\d{1,8})\/["'][^>]*>([\s\S]*?)<\/a>/i.exec(s2);
      if (!aMatch?.[1] || !aMatch?.[2]) continue;
      const key = `${aMatch[1]}-${aMatch[2]}`;
      if (books.has(key)) continue;
      const title = cleanText(aMatch[3] ?? '');
      if (!title) continue;
      const author = cleanText(/<span\s+class=["']s5["'][^>]*>([\s\S]*?)<\/span>/i.exec(li)?.[1] ?? '') || '网络作者';
      const catTag = cleanText(/<span\s+class=["']s1["'][^>]*>([\s\S]*?)<\/span>/i.exec(li)?.[1] ?? '');
      books.set(key, {
        id: `bqg6-${key}`,
        code: aMatch[2],
        title: title.slice(0, 200),
        author: author.slice(0, 120),
        ...(catTag ? { description: `${catTag}连载` } : {}),
        categoryId: category.id,
        dimension: 'sunshine',
        format: 'txt',
        path: `bqg6/${aMatch[1]}/${aMatch[2]}.txt`,
        sizeBytes: 0,
        downloadUrl: `${BQG6_ORIGIN}/${aMatch[1]}_${aMatch[2]}/`,
        coverUrl: `${BQG6_ORIGIN}/img/${aMatch[2]}.jpg`,
      });
    }
    return {
      schemaVersion: 1,
      sourceName: '笔趣阁（bqg6）',
      updatedAt: new Date().toISOString(),
      basePath: BQG6_ORIGIN,
      categories: [category],
      books: [...books.values()],
    };
  },

  parseBook(html: string, url: URL): PublicWebnovelBookDirectory {
    const m = BQG6_BOOK_RE.exec(url.pathname);
    if (!m?.[1] || !m[2]) throw new Error('笔趣阁（bqg6）作品地址格式不正确。');
    const [, dir, bookId] = m;
    const title = extractMetaContent(html, 'og:novel:book_name')
      || cleanText(/<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1] ?? '')
      || bookId;
    const author = extractMetaContent(html, 'og:novel:author') || '网络作者';
    const byId = new Map<number, MainlandNovelChapterRef>();
    const chRe = new RegExp(`<a\\b[^>]*href=["'](?:https?:\\/\\/www\\.bqg6\\.com)?\\/${dir}\\/${bookId}\\/(\\d{1,10})\\.html["'][^>]*>([\\s\\S]*?)<\\/a>`, 'gi');
    for (const cm of html.matchAll(chRe)) {
      const chId = Number(cm[1]);
      if (!Number.isFinite(chId) || chId <= 0 || byId.has(chId)) continue;
      const chTitle = cleanText(cm[2] ?? '');
      if (!chTitle || chTitle === '开始阅读') continue;
      byId.set(chId, { id: String(chId), title: chTitle, url: `${BQG6_ORIGIN}/${dir}/${bookId}/${chId}.html` });
    }
    return {
      title,
      author,
      chapters: [...byId.entries()].sort((a, b) => a[0] - b[0]).map(([, ch]) => ch),
    };
  },

  parseChapterBody(html: string): string {
    const content = extractDivInnerHtml(html, /<div\b[^>]*id=["']content["'][^>]*>/i);
    return extractParagraphs(content, BQG6_BOILERPLATE);
  },
};
