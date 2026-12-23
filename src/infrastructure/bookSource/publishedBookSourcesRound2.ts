/**
 * 出版图书源适配器集合（第二批，零新增依赖）
 *
 * 包含 3 套实测 >= 1,100 本（最高约 9 万本）、简体中文为主、免登录无 CF 无网盘直读/直下的图书源：
 * 1. 8080 电子书（www.txt8080.com）：`/new/` 共 3,000 页，2026-12-23 当日更新，
 *    与 txt80.cc 书单独立，通过 `down.8080txt.com` 直链下载完整 TXT（带 `pic.8080txt.com` 书封）；
 * 2. 虚阁网（www.xuges.com）：13 大出版文学分类实测 1,100+ 本（古典/二十四史/现代名家/港台/
 *    外国文学《绝叫》《漫长的告别》《素食者》/传记/侦探推理/科幻/影视原著），纯净 HTTPS 章节直读；
 * 3. 书栈网（www.bookstack.cn）：约 2,500+ 本（100 页 × 25 本）中文开源技术/AI/编程/数据库出版书籍，
 *    持续更新，带 `static.bookstack.cn` 高清书封与 `<article>` 纯净正文。
 */

import type { BookSourceBookItem, BookSourceCatalog } from '../../domain/types';
import { decodeXmlEntities } from './opdsParser';
import type { PublicWebnovelBookDirectory } from './publicWebnovelSources';

function decodeTxtBytes(bytes: Uint8Array, contentType?: string | null): string {
  const ct = contentType ?? '';
  let sample = '';
  const limit = Math.min(bytes.length, 2048);
  for (let i = 0; i < limit; i += 1) sample += String.fromCharCode(bytes[i]!);
  const preferGb = /gbk|gb2312|gb18030/i.test(ct) || /charset=["']?gb/i.test(sample);
  try {
    if (preferGb) return new TextDecoder('gb18030').decode(bytes);
    const utf8 = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return utf8;
  } catch {
    return new TextDecoder(preferGb ? 'utf-8' : 'gb18030').decode(bytes);
  }
}

function cleanText(raw = ''): string {
  return decodeXmlEntities(raw.replace(/<[^>]+>/g, '').replace(/&nbsp;/gi, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function resolveSameOrigin(raw: string | undefined, base: URL, origin: string): URL | undefined {
  if (!raw) return undefined;
  const trimmed = decodeXmlEntities(raw).trim();
  if (!trimmed || /[\\\u0000-\u001f]/i.test(trimmed)) return undefined;
  try {
    const resolved = new URL(trimmed, base);
    if (resolved.origin !== origin || resolved.username || resolved.password || resolved.hash) return undefined;
    return resolved;
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// 1. 8080 电子书（www.txt8080.com）— 真·HTTPS 整本 TXT 直下 + 2026-12-23 日更
// ---------------------------------------------------------------------------

export const TXT8080_ORIGIN = 'https://www.txt808.cc';
export const TXT8080_CATALOG_URL = `${TXT8080_ORIGIN}/new/`;

const TXT8080_CAT_PATH = /^\/(new|all|hot|dushi|xuanhuan|wuxia|wangyou|yanqing|danmei|boy)\/(?:index_(\d{1,5})\.html)?$/;
const TXT8080_BOOK_PATH = /^\/[a-z]+\/txt(\d{1,8})\.html$/;
const TXT8080_DOWN_PATH = /^\/down\/txt[a-z0-9]{4,24}\.html$/i;

const isTxt8080Origin = (url: URL) =>
  (url.origin === TXT8080_ORIGIN || url.origin === 'https://www.txt8080.com' || url.origin === 'https://www.8080txt.com') &&
  !url.username && !url.password && !url.hash;

const isTxt8080FileHost = (url: URL) =>
  url.protocol === 'https:' &&
  !url.username && !url.password && !url.hash &&
  /^(?:down\.(?:8080txt\.com|txt8080\.cc))$/i.test(url.hostname) &&
  /\.txt$/i.test(url.pathname);

export function isTxt8080CatalogUrl(url: URL): boolean {
  return isTxt8080Origin(url) && !url.search && TXT8080_CAT_PATH.test(url.pathname);
}

export function isTxt8080BookUrl(url: URL): boolean {
  return isTxt8080Origin(url) && !url.search && TXT8080_BOOK_PATH.test(url.pathname);
}

export function parseTxt8080Catalog(html: string, catalogUrl: URL): BookSourceCatalog {
  if (!isTxt8080CatalogUrl(catalogUrl)) throw new Error('8080 电子书目录地址格式不正确。');
  const pm = TXT8080_CAT_PATH.exec(catalogUrl.pathname);
  const slug = pm?.[1] ?? 'new';
  const currentPage = pm?.[2] ? Number(pm[2]) : 1;
  const category = {
    id: `txt8080-${slug}`,
    label: slug === 'new' ? '最新全本 TXT' : '全本图书库',
    dimension: 'sunshine' as const,
  };

  const books = new Map<string, BookSourceBookItem>();
  const blocks = html.split(/<div\s+class=["']slist["'][^>]*>/i).slice(1);
  for (const block of blocks) {
    const linkMatch = /<a\b[^>]*href=["'](\/[a-z]+\/txt(\d{1,8})\.html)["'][^>]*>/i.exec(block);
    if (!linkMatch?.[1] || !linkMatch?.[2]) continue;
    const bookId = linkMatch[2];
    if (books.has(bookId)) continue;
    const titleMatch = /<h4[^>]*>[\s\S]*?<a\b[^>]*>([\s\S]*?)<\/a>/i.exec(block);
    const rawTitle = cleanText(titleMatch?.[1] ?? '')
      .replace(/^《|》.*$/g, '')
      .replace(/全本TXT(?:小说)?下载$/i, '')
      .trim();
    if (!rawTitle) continue;
    const author = cleanText(/作者[：:\s]*(?:<[^>]+>)*([^<>"'\s/]+)/i.exec(block)?.[1] ?? '') || '网络作者';
    const imgMatch = /<img\b[^>]*src=["'](https?:\/\/pic\.8080txt\.com\/[^"']+)["']/i.exec(block);
    const coverUrl = imgMatch?.[1] ? imgMatch[1].replace(/^http:/i, 'https:') : undefined;
    const date = /\b(20\d{2}-\d{2}-\d{2})\b/.exec(block)?.[1] ?? '';

    books.set(bookId, {
      id: `txt8080-${bookId}`,
      code: bookId,
      title: rawTitle.slice(0, 200),
      author: author.slice(0, 120),
      ...(date ? { description: `全本 TXT 直下 · 更新 ${date}` } : { description: '全本 TXT 直下' }),
      categoryId: category.id,
      dimension: 'sunshine',
      format: 'txt',
      path: `txt8080/${bookId}.txt`,
      sizeBytes: 0,
      downloadUrl: `${TXT8080_ORIGIN}${linkMatch[1]}`,
      ...(coverUrl ? { coverUrl } : {}),
    });
  }

  const nextFile = `/${slug}/index_${currentPage + 1}.html`;
  const nextPageUrl = html.includes(nextFile) ? `${TXT8080_ORIGIN}${nextFile}` : undefined;

  return {
    schemaVersion: 1,
    sourceName: '8080 电子书',
    updatedAt: new Date().toISOString(),
    basePath: TXT8080_ORIGIN,
    categories: [category],
    books: [...books.values()],
    ...(nextPageUrl ? { nextPageUrl } : {}),
  };
}

export async function downloadTxt8080Bytes(params: {
  bookUrl: URL;
  fetchImpl: (input: string, init?: RequestInit) => Promise<Response>;
  signal?: AbortSignal;
  maxBytes?: number;
  onProgress?: (progress: { loadedBytes: number; totalBytes: number | null; ratio: number }) => void;
}): Promise<Uint8Array> {
  if (!isTxt8080BookUrl(params.bookUrl)) throw new Error('8080 电子书作品地址格式不正确。');
  const bookResp = await params.fetchImpl(params.bookUrl.href, {
    method: 'GET',
    headers: { Accept: 'text/html,*/*;q=0.5' },
    credentials: 'omit',
    signal: params.signal,
  });
  if (!bookResp.ok) throw new Error(`打开 8080 电子书详情页失败（HTTP ${bookResp.status}）。`);
  const bookHtml = decodeTxtBytes(new Uint8Array(await bookResp.arrayBuffer()), bookResp.headers.get('content-type'));

  const downPageMatch = /href=["'](\/down\/txt[a-z0-9]{4,24}\.html)["']/i.exec(bookHtml);
  if (!downPageMatch?.[1]) throw new Error('未能找到 8080 电子书下载入口。');
  const downPageUrl = `${TXT8080_ORIGIN}${downPageMatch[1]}`;
  if (!TXT8080_DOWN_PATH.test(new URL(downPageUrl).pathname)) throw new Error('8080 电子书下载入口路径异常。');

  const downResp = await params.fetchImpl(downPageUrl, {
    method: 'GET',
    headers: { Accept: 'text/html,*/*;q=0.5' },
    credentials: 'omit',
    signal: params.signal,
  });
  if (!downResp.ok) throw new Error(`打开 8080 电子书下载页失败（HTTP ${downResp.status}）。`);
  const downHtml = decodeTxtBytes(new Uint8Array(await downResp.arrayBuffer()), downResp.headers.get('content-type'));

  const txtMatches = [...downHtml.matchAll(/href=["'](https:\/\/down\.(?:8080txt\.com|txt8080\.cc)\/[^"']+\.txt)["']/gi)]
    .map((m) => m[1]!)
    .filter(Boolean);
  if (txtMatches.length === 0) throw new Error('未能找到 8080 电子书直链 TXT 地址。');

  let lastErr: unknown;
  for (const rawTxtUrl of txtMatches) {
    try {
      const txtUrl = new URL(rawTxtUrl);
      if (!isTxt8080FileHost(txtUrl)) continue;
      const resp = await params.fetchImpl(txtUrl.href, {
        method: 'GET',
        headers: { Accept: 'text/plain,*/*;q=0.5' },
        credentials: 'omit',
        signal: params.signal,
      });
      if (!resp.ok) {
        lastErr = new Error(`HTTP ${resp.status}`);
        continue;
      }
      const rawBuf = new Uint8Array(await resp.arrayBuffer());
      if (rawBuf.byteLength < 200) {
        lastErr = new Error('下载的 TXT 文件过小');
        continue;
      }
      if (params.maxBytes && rawBuf.byteLength > params.maxBytes) {
        throw new Error(`书籍体积超出单本下载上限（${rawBuf.byteLength} > ${params.maxBytes}）。`);
      }
      const decoded = decodeTxtBytes(rawBuf, resp.headers.get('content-type'));
      params.onProgress?.({ loadedBytes: rawBuf.byteLength, totalBytes: rawBuf.byteLength, ratio: 1 });
      return new TextEncoder().encode(decoded);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('下载 8080 电子书 TXT 失败。');
}

// ---------------------------------------------------------------------------
// 2. 虚阁网（www.xuges.com）— 1,100+ 本实体书店级经典出版文学/历史/推理/外国名著
// ---------------------------------------------------------------------------

export const XUGES_ORIGIN = 'https://www.xuges.com';
export const XUGES_CATALOG_URL = `${XUGES_ORIGIN}/wg/index.htm`;

const XUGES_CAT_LABELS: Record<string, string> = {
  wg: '外国经典文学',
  wgwx: '外国文学',
  gdwx: '古典文学',
  xdwx: '现代文学',
  xdmj: '名家全集',
  ls: '二十四史与历史',
  gt: '港台文学',
  zj: '人物传记',
  wuxia: '武侠经典',
  zt: '侦探推理',
  kh: '科幻文学',
  js: '军事纪实',
  yq: '经典言情',
  ysyz: '影视原著',
};

const XUGES_CAT_PATH = /^\/(wg|wgwx|gdwx|xdwx|xdmj|ls|gt|zj|wuxia|zt|kh|js|yq|ysyz)\/index\.htm$/;
const XUGES_BOOK_PATH = /^\/[a-z0-9_]+\/[a-z0-9_]+\/(?:[a-z0-9_]+\/)?index\.htm$/i;
const XUGES_CH_PATH = /^\/[a-z0-9_]+\/(?:[a-z0-9_]+\/)?(\d{1,5})\.htm$/i;

const isXugesOrigin = (url: URL) =>
  url.origin === XUGES_ORIGIN && !url.username && !url.password && !url.hash;

const matchesXugesCatalog = (url: URL) =>
  isXugesOrigin(url) && !url.search && XUGES_CAT_PATH.test(url.pathname);

const matchesXugesBook = (url: URL) =>
  isXugesOrigin(url) &&
  !matchesXugesCatalog(url) &&
  XUGES_BOOK_PATH.test(url.pathname) &&
  (!url.search || url.search === '?lumitalk_preview=1');

const matchesXugesChapter = (url: URL) =>
  isXugesOrigin(url) && !url.search && XUGES_CH_PATH.test(url.pathname);

export const xugesSource = {
  label: '虚阁网',
  supportsChapterContinuation: true,
  chapterFetchConcurrency: 4,
  matchesCatalogUrl: matchesXugesCatalog,
  matchesBookUrl: matchesXugesBook,
  matchesChapterUrl: matchesXugesChapter,

  parseCatalog(html: string, url: URL): BookSourceCatalog {
    if (!matchesXugesCatalog(url)) throw new Error('虚阁网目录地址格式不正确。');
    const slug = XUGES_CAT_PATH.exec(url.pathname)?.[1] ?? 'wgwx';
    const category = {
      id: `xuges-${slug}`,
      label: XUGES_CAT_LABELS[slug] ?? '出版文学',
      dimension: 'cognition' as const,
    };

    const books = new Map<string, BookSourceBookItem>();
    for (const m of html.matchAll(/<a\b[^>]*href=["']([^"']*index\.htm)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
      const href = m[1];
      if (!href || /^(?:\/|https?:)/i.test(href)) continue;
      const resolved = resolveSameOrigin(href, url, XUGES_ORIGIN);
      if (!resolved || !matchesXugesBook(resolved)) continue;
      const title = cleanText(m[2] ?? '');
      if (!title || title.length < 2 || /^(?:首页|返回|上页|下页|新近收录|更多)/.test(title)) continue;
      const key = resolved.pathname.replace(/^\/|\/index\.htm$/g, '').replace(/\//g, '-').slice(0, 56);
      if (!key || books.has(key)) continue;
      books.set(key, {
        id: `xuges-${key}`.slice(0, 64),
        code: key,
        title: title.slice(0, 200),
        author: '虚阁网出版库',
        description: `${category.label} · 经典出版书目纯净在线阅读`,
        categoryId: category.id,
        dimension: 'cognition',
        format: 'txt',
        path: `xuges/${key}.txt`,
        sizeBytes: 0,
        downloadUrl: resolved.href,
      });
    }

    return {
      schemaVersion: 1,
      sourceName: '虚阁网',
      updatedAt: new Date().toISOString(),
      basePath: XUGES_ORIGIN,
      categories: [category],
      books: [...books.values()],
    };
  },

  parseBook(html: string, url: URL): PublicWebnovelBookDirectory {
    const rawTitle = cleanText(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '')
      .replace(/_虚阁网.*$/, '')
      .trim();
    const parts = rawTitle.split(/[|｜]/);
    const title = parts[0]?.trim() || '出版图书';
    const author = parts[1]?.trim() || '虚阁网出版库';

    const byNum = new Map<number, { id: string; title: string; url: string }>();
    for (const m of html.matchAll(/<a\b[^>]*href=["'](\d{1,5}\.htm)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
      const num = Number(m[1]!.replace('.htm', ''));
      if (!Number.isFinite(num) || num <= 0 || byNum.has(num)) continue;
      const chTitle = cleanText(m[2] ?? '').replace(/^[·•\s]+/, '');
      if (!chTitle || /^(?:目录\+作者简介|本书目录)$/.test(chTitle)) continue;
      const chUrl = resolveSameOrigin(m[1], url, XUGES_ORIGIN);
      if (!chUrl) continue;
      byNum.set(num, {
        id: String(num),
        title: /^\(\d+\)$|^\d+$/.test(chTitle) ? `第 ${num} 节` : chTitle,
        url: chUrl.href,
      });
    }
    return {
      title,
      author,
      chapters: [...byNum.entries()].sort((a, b) => a[0] - b[0]).map(([, ch]) => ch),
    };
  },

  parseChapterBody(html: string): string {
    const stripped = html
      .replace(/<(?:script|style|head|noscript)\b[^>]*>[\s\S]*?<\/(?:script|style|head|noscript)>/gi, '')
      .replace(/<tr\b[^>]*>(?:(?!<\/tr>)[\s\S])*?class=["'](?:zhs|zhx|td2|jz)["'](?:(?!<\/tr>)[\s\S])*?<\/tr>/gi, '');
    const tdCandidates = [...stripped.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)]
      .map((m) => m[1] ?? '')
      .filter((cell) => !/<table\b/i.test(cell))
      .map((cell) => cell
        .split(/<br\s*\/?>|<\/?(?:p|div)\b[^>]*>/gi)
        .map((seg) => cleanText(seg))
        .filter((line) => line && !/(?:虚阁网|上页|下页)/.test(line))
        .join('\n\n'))
      .sort((a, b) => b.length - a.length);
    return tdCandidates[0] ?? '';
  },
};

// ---------------------------------------------------------------------------
// 3. 书栈网（www.bookstack.cn）— 2,500+ 本中文开源 IT/AI/编程出版书籍
// ---------------------------------------------------------------------------

export const BOOKSTACK_ORIGIN = 'https://www.bookstack.cn';
export const BOOKSTACK_CATALOG_URL = `${BOOKSTACK_ORIGIN}/explore?tab=popular&page=1`;
export const BOOKSTACK_SEARCH_URL_TEMPLATE = `${BOOKSTACK_ORIGIN}/search/result?wd={searchTerms}&tab=book`;

const BOOKSTACK_BOOK_PATH = /^\/books\/([a-z0-9._-]{1,100})$/i;
const BOOKSTACK_READ_PATH = /^\/read\/([a-z0-9._-]{1,100})\/.+$/i;

const isBookstackOrigin = (url: URL) =>
  url.origin === BOOKSTACK_ORIGIN && !url.username && !url.password && !url.hash;

const matchesBookstackCatalog = (url: URL) => {
  if (!isBookstackOrigin(url)) return false;
  if (url.pathname === '/explore') return true;
  if (url.pathname === '/search/result') {
    const wd = url.searchParams.get('wd')?.trim() ?? '';
    return wd.length > 0 && wd.length <= 200;
  }
  return false;
};

const matchesBookstackBook = (url: URL) =>
  isBookstackOrigin(url) &&
  BOOKSTACK_BOOK_PATH.test(url.pathname) &&
  (!url.search || url.search === '?lumitalk_preview=1');

const matchesBookstackChapter = (url: URL) =>
  isBookstackOrigin(url) && BOOKSTACK_READ_PATH.test(url.pathname);

export const bookstackSource = {
  label: '书栈网',
  supportsChapterContinuation: true,
  chapterFetchConcurrency: 3,
  searchUrlTemplate: BOOKSTACK_SEARCH_URL_TEMPLATE,
  matchesCatalogUrl: matchesBookstackCatalog,
  matchesBookUrl: matchesBookstackBook,
  matchesChapterUrl: matchesBookstackChapter,

  parseCatalog(html: string, url: URL): BookSourceCatalog {
    if (!matchesBookstackCatalog(url)) throw new Error('书栈网目录地址格式不正确。');
    const isSearch = url.pathname === '/search/result';
    const currentPage = Math.max(1, Number(url.searchParams.get('page') ?? '1') || 1);
    const tab = url.searchParams.get('tab') ?? 'popular';
    const category = {
      id: isSearch ? 'bookstack-search' : `bookstack-${tab}`,
      label: isSearch ? '搜索结果' : '开源技术书籍',
      dimension: 'cognition' as const,
    };

    const books = new Map<string, BookSourceBookItem>();
    if (isSearch) {
      const blocks = html.split(/<li\s+class=["']clearfix["'][^>]*>/i).slice(1);
      for (const block of blocks) {
        const aMatch = /<a\b[^>]*href=["'](\/books\/([a-z0-9._-]{1,100}))["'][^>]*>/i.exec(block);
        if (!aMatch?.[1] || !aMatch?.[2]) continue;
        const slug = aMatch[2];
        if (books.has(slug)) continue;
        const titleAttrMatch = /<a\b[^>]*href=["']\/books\/[a-z0-9._-]{1,100}["'][^>]*title=["']([^"']+)["']/i.exec(block);
        const h4Match = /<h4[^>]*>([\s\S]*?)<\/h4>/i.exec(block);
        const title = cleanText(titleAttrMatch?.[1] ?? h4Match?.[1] ?? '');
        if (!title) continue;
        const imgMatch = /<img\b[^>]*src=["'](https:\/\/static\.bookstack\.cn\/[^"']+)["']/i.exec(block);
        const descMatch = /<div\b[^>]*class=["'][^"']*description[^"']*["'][^>]*>([\s\S]*?)<\/div>/i.exec(block);
        const description = cleanText(descMatch?.[1] ?? '') || '中文 IT / AI / 编程开源电子书，纯净章节直读';
        books.set(slug, {
          id: `bookstack-${slug}`.slice(0, 64),
          code: slug.slice(0, 60),
          title: title.slice(0, 200),
          author: '开源社区',
          description: description.slice(0, 480),
          categoryId: category.id,
          dimension: 'cognition',
          format: 'txt',
          path: `bookstack/${slug}.txt`,
          sizeBytes: 0,
          downloadUrl: `${BOOKSTACK_ORIGIN}${aMatch[1]}`,
          ...(imgMatch?.[1] ? { coverUrl: imgMatch[1] } : {}),
        });
      }
    } else {
      const blocks = html.split(/<dl\s+class=["']manual-item-standard["'][^>]*>/i).slice(1);
      for (const block of blocks) {
        const aMatch = /<a\b[^>]*href=["'](\/books\/([a-z0-9._-]{1,100}))["'][^>]*title=["']([^"']+)["']/i.exec(block);
        if (!aMatch?.[1] || !aMatch?.[2] || !aMatch?.[3]) continue;
        const slug = aMatch[2];
        if (books.has(slug)) continue;
        const title = cleanText(aMatch[3]);
        if (!title) continue;
        const imgMatch = /<img\b[^>]*src=["'](https:\/\/static\.bookstack\.cn\/[^"']+)["']/i.exec(block);
        books.set(slug, {
          id: `bookstack-${slug}`.slice(0, 64),
          code: slug.slice(0, 60),
          title: title.slice(0, 200),
          author: '开源社区',
          description: '中文 IT / AI / 编程开源电子书，纯净章节直读',
          categoryId: category.id,
          dimension: 'cognition',
          format: 'txt',
          path: `bookstack/${slug}.txt`,
          sizeBytes: 0,
          downloadUrl: `${BOOKSTACK_ORIGIN}${aMatch[1]}`,
          ...(imgMatch?.[1] ? { coverUrl: imgMatch[1] } : {}),
        });
      }
    }

    const nextPageNo = currentPage + 1;
    const hasNext = !isSearch && currentPage < 100 && html.includes(`page=${nextPageNo}`);
    const nextUrl = new URL(url.href);
    nextUrl.searchParams.set('page', String(nextPageNo));

    return {
      schemaVersion: 1,
      sourceName: '书栈网',
      updatedAt: new Date().toISOString(),
      basePath: BOOKSTACK_ORIGIN,
      categories: [category],
      books: [...books.values()],
      searchUrlTemplate: BOOKSTACK_SEARCH_URL_TEMPLATE,
      ...(hasNext ? { nextPageUrl: nextUrl.href } : {}),
    };
  },

  parseBook(html: string, url: URL): PublicWebnovelBookDirectory {
    const slug = BOOKSTACK_BOOK_PATH.exec(url.pathname)?.[1];
    if (!slug) throw new Error('书栈网书籍地址格式不正确。');
    const title = cleanText(/<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1] ?? '')
      || cleanText(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '').replace(/[-–—_]\s*书栈网.*$/, '').trim()
      || slug;

    const seen = new Set<string>();
    const chapters: { id: string; title: string; url: string }[] = [];
    const escapedSlug = slug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const chRe = new RegExp(`<a\\b[^>]*href=["'](\\/read\\/${escapedSlug}\\/[^"']+)["'][^>]*>([\\s\\S]*?)<\\/a>`, 'gi');
    for (const m of html.matchAll(chRe)) {
      const href = m[1]!;
      const resolved = resolveSameOrigin(href, url, BOOKSTACK_ORIGIN);
      if (!resolved || seen.has(resolved.href)) continue;
      const chTitle = cleanText(m[2] ?? '');
      if (!chTitle || /^(?:SUMMARY|CONTRIBUTING)$/i.test(chTitle)) continue;
      seen.add(resolved.href);
      chapters.push({ id: String(chapters.length + 1), title: chTitle, url: resolved.href });
    }
    return { title, author: '开源社区', chapters };
  },

  parseChapterBody(html: string): string {
    const m = /<article\b[^>]*>([\s\S]*?)<\/article>/i.exec(html);
    const raw = (m?.[1] ?? '').replace(/<(?:script|style|noscript)\b[^>]*>[\s\S]*?<\/(?:script|style|noscript)>/gi, '');
    return raw
      .split(/<\/?(?:p|div|h[1-6]|li|pre|tr|blockquote)\b[^>]*>|<br\s*\/?>/gi)
      .map((seg) => cleanText(seg))
      .filter(Boolean)
      .join('\n\n');
  },
};
