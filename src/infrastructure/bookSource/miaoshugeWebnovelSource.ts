import type { BookSourceBookItem, BookSourceCatalog } from '../../domain/types';
import type { MainlandNovelChapterRef } from './mainlandNovelSources';
import { decodeXmlEntities } from './opdsParser';
import type { PublicWebnovelBookDirectory } from './publicWebnovelSources';

const ORIGIN = 'https://www.miaodong.cc';
export const MIAOSHUGE_CATALOG_URL = `${ORIGIN}/sort/all.html`;
const SEARCH_PATH = '/search.html';
const SEARCH_TEMPLATE = `${ORIGIN}${SEARCH_PATH}?searchkey={searchTerms}`;
const SORT_PATH = /^\/sort\/(all|xuanhuan|xiuzhen|dushix|lishix|wangyou|kehuan|qita)(?:\/([1-9]\d{0,2}))?\.html$/;
const SORT_MAX_PAGE = 50;
const SORT_CATEGORY_LABELS: Readonly<Record<string, string>> = {
  all: '全部书库',
  xuanhuan: '玄幻',
  xiuzhen: '修真',
  dushix: '都市',
  lishix: '历史',
  wangyou: '网游',
  kehuan: '科幻',
  qita: '其他',
};
const BOOK_PATH = /^\/b_([1-9]\d{0,11})\/$/;
const CHAPTER_PATH = /^\/b_([1-9]\d{0,11})\/([1-9]\d{0,11})\.html$/;
const CHAPTER_CATALOG_PATH = '/novelsearch/novel/range.html';
const CHAPTER_CATALOG_PAGE_SIZE = 200;
const POSITIVE_NUMBER = /^[1-9]\d{0,11}$/;
const BODY_PATH = '/novelsearch/chapter/transcode.html';
const TEXT_UPSTREAM = /^http:\/\/book\.xs\.com\/files\/article\/txt\/\d{1,8}\/\d{1,12}\/\d{1,16}\.txt$/;
const LABEL = '妙书阁';

function isSiteUrl(url: URL): boolean {
  return url.origin === ORIGIN && !url.username && !url.password && !url.hash;
}

function resolveFetchUrl(url: URL): string {
  // 兼容已保存旧入口 https://www.miaodong.cc/：自动切到带真实封面与翻页的全部分类书库页
  if (isSiteUrl(url) && url.pathname === '/' && !url.search) {
    return MIAOSHUGE_CATALOG_URL;
  }
  return url.toString();
}

function matchesCatalogUrl(url: URL): boolean {
  if (!isSiteUrl(url)) return false;
  if (url.pathname === '/') return !url.search;
  if (!url.search) {
    const sortMatch = url.pathname.match(SORT_PATH);
    if (sortMatch) {
      const page = sortMatch[2] ? Number(sortMatch[2]) : 1;
      return page >= 1 && page <= SORT_MAX_PAGE;
    }
  }
  if (url.pathname !== SEARCH_PATH) return false;
  const entries = [...url.searchParams];
  const [key, query] = entries[0] ?? [];
  return entries.length === 1 && key === 'searchkey' && Boolean(
    query && query === query.trim() && query.length <= 100 && !/[\u0000-\u001f\u007f]/.test(query)
  );
}

function matchesBookUrl(url: URL): boolean {
  return isSiteUrl(url) && BOOK_PATH.test(url.pathname) &&
    (!url.search || url.search === '?lumitalk_preview=1');
}

function matchesChapterUrl(url: URL): boolean {
  return isSiteUrl(url) && !url.search && CHAPTER_PATH.test(url.pathname);
}

function matchesChapterCatalogPageUrl(url: URL, bookUrl?: URL): boolean {
  if (!isSiteUrl(url) || url.pathname !== CHAPTER_CATALOG_PATH || [...url.searchParams].length !== 4) return false;
  const { searchParams } = url;
  const bookId = searchParams.get('novelid') ?? '';
  const key = searchParams.get('novelkey') ?? '';
  const start = searchParams.get('start') ?? '';
  const end = searchParams.get('end') ?? '';
  return POSITIVE_NUMBER.test(bookId) && (!bookUrl || bookUrl.pathname.match(BOOK_PATH)?.[1] === bookId) &&
    /^[a-z0-9_-]{1,160}$/i.test(key) && POSITIVE_NUMBER.test(start) && POSITIVE_NUMBER.test(end) &&
    Number(end) >= Number(start) && Number(end) - Number(start) < CHAPTER_CATALOG_PAGE_SIZE;
}

function resolveChapterCatalogPageUrl(bookUrl: URL, chapterIndex: number, base?: string): URL | undefined {
  const url = base ? resolveLink(base, bookUrl) : undefined;
  if (!url || [...url.searchParams].length !== 2) return;
  const offset = Math.floor(chapterIndex / CHAPTER_CATALOG_PAGE_SIZE) * CHAPTER_CATALOG_PAGE_SIZE;
  url.searchParams.set('start', String(offset + 1));
  url.searchParams.set('end', String(offset + CHAPTER_CATALOG_PAGE_SIZE));
  if (matchesChapterCatalogPageUrl(url, bookUrl)) return url;
}

function matchesChapterBodyUrl(url: URL): boolean {
  return isSiteUrl(url) && url.pathname === BODY_PATH && [...url.searchParams].length === 2 &&
    url.searchParams.get('siteid') === '44' && TEXT_UPSTREAM.test(url.searchParams.get('url') ?? '');
}

function attribute(attributes: string, name: string): string {
  return attributes.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*(["'])([\\s\\S]*?)\\1`, 'i'))?.[2] ?? '';
}

function cleanText(markup = ''): string {
  return decodeXmlEntities(markup.replace(/<[^>]*>/g, '').replace(/&nbsp;/gi, ' '))
    .replace(/\s+/g, ' ').trim();
}

function resolveLink(raw: string, base: URL): URL | undefined {
  const link = decodeXmlEntities(raw).trim();
  if (!link || /[\\\u0000-\u001f\u007f]|(?:^|\/)(?:\.|%2e){1,2}(?=[/?#]|$)/i.test(link)) return;
  try {
    const target = new URL(link, base);
    if (isSiteUrl(target)) return target;
  } catch {
    return undefined;
  }
}

function fieldWithLabel(row: string, label: string): string {
  for (const [, field] of row.matchAll(/<dd\b[^>]*>([\s\S]*?)<\/dd>/gi)) {
    const value = cleanText(field);
    if (value.startsWith(`${label}：`)) return value.slice(label.length + 1).trim();
  }
  return '';
}

function parseCatalog(html: string, url: URL): BookSourceCatalog {
  if (!matchesCatalogUrl(url)) throw new Error('妙书阁的目录地址格式不正确。');
  const isSearch = url.pathname === SEARCH_PATH;
  const sortMatch = url.pathname.match(SORT_PATH);
  const sortSlug = sortMatch?.[1] ?? (url.pathname === '/' ? 'all' : null);
  const currentPage = sortMatch?.[2] ? Number(sortMatch[2]) : 1;
  const dlRows = [...html.matchAll(/<dl\b[^>]*>([\s\S]*?)<\/dl>/gi)].map(([, row = '']) => row);
  const useCardLayout = isSearch || dlRows.length > 0;
  const category = {
    id: isSearch
      ? 'miaoshuge-search'
      : sortSlug && useCardLayout
        ? `miaoshuge-${sortSlug}`
        : 'miaoshuge-updated',
    label: isSearch
      ? '搜索结果'
      : sortSlug && useCardLayout
        ? (SORT_CATEGORY_LABELS[sortSlug] ?? '全部书库')
        : '最新更新',
    dimension: 'sunshine',
  } as const;
  const legacyCatalog = !useCardLayout ? html.split(/<b\b[^>]*>\s*最新更新\s*<\/b>/i)[1] ?? '' : '';
  const rows = useCardLayout
    ? dlRows
    : [...legacyCatalog.matchAll(/<div\b[^>]*\bclass=["']row\s+tab-content["'][^>]*>([\s\S]*?)<\/div>\s*<\/div>/gi)]
      .map(([, row]) => row + '</div>');

  const books = new Map<string, BookSourceBookItem>();
  for (const row of rows) {
    const fields = new Map<string, string>();
    if (!useCardLayout) {
      for (const [, attributes = '', markup = ''] of row.matchAll(/<div\b([^>]*)>([\s\S]*?)<\/div>/gi)) {
        for (const name of attribute(attributes, 'class').split(/\s+/)) fields.set(name, markup);
      }
    }

    const heading = useCardLayout ? row.match(/<h3\b[^>]*>([\s\S]*?)<\/h3>/i)?.[1] : fields.get('bookname');
    const link = heading?.match(/<a\b([^>]*)>([\s\S]*?)<\/a>/i);
    const bookUrl = resolveLink(attribute(link?.[1] ?? '', 'href'), url);
    const bookId = bookUrl?.pathname.match(BOOK_PATH)?.[1];
    const title = cleanText(link?.[2]);
    if (!bookUrl || bookUrl.search || !bookId || !title || books.has(bookId)) continue;

    const author = useCardLayout ? fieldWithLabel(row, '作者') : cleanText(fields.get('author'));
    const status = useCardLayout ? fieldWithLabel(row, '状态') : '';
    const latest = useCardLayout ? fieldWithLabel(row, '最新章节') : cleanText(fields.get('chap'));
    const date = useCardLayout ? fieldWithLabel(row, '更新时间') : cleanText(fields.get('time'));
    const genre = cleanText(fields.get('kind')).replace(/^\[|\]$/g, '');
    const cover = resolveLink(attribute(row.match(/<img\b([^>]*)>/i)?.[1] ?? '', 'src'), url);
    const coverUrl = cover && !cover.search &&
      /^\/public\/cover\/(?:[a-f0-9]+\/)*[a-f0-9]+\.(?:gif|jpe?g|png|webp)$/i.test(cover.pathname)
      ? cover.href : undefined;
    const id = `miaoshuge-${bookId}`;
    books.set(bookId, {
      id,
      code: id,
      title: title.slice(0, 120),
      author: (author || '未知作者').slice(0, 80),
      categoryId: category.id,
      dimension: category.dimension,
      description: [genre || status, latest && `最新：${latest}`, date && `更新：${date}`].filter(Boolean).join(' · ').slice(0, 480),
      format: 'txt',
      path: `miaoshuge/${bookId}.txt`,
      sizeBytes: 0,
      downloadUrl: bookUrl.href,
      preview: { format: 'txt', sizeBytes: 0, url: `${bookUrl.href}?lumitalk_preview=1` },
      ...(coverUrl ? { coverUrl } : {}),
    });
  }

  const heading = cleanText(html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1]);
  if (!books.size && !(isSearch && heading.endsWith('搜索结果') && rows.length === 0)) {
    throw new Error('妙书阁暂未返回可识别的书目，请稍后重试。');
  }

  // 解析分页页码与站内总量（例如 <li class="page-item disabled"><a class="page-link">3047</a></li>）
  let totalResults: number | undefined;
  let nextPageUrl: string | undefined;
  if (!isSearch && sortSlug && useCardLayout) {
    const pagesBlock = html.match(/<div\b[^>]*\bclass=["'][^"']*\bpages\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i)?.[1] ?? '';
    const totalMatch = pagesBlock.match(/<li\b[^>]*\bdisabled\b[^>]*>\s*<a\b[^>]*>\s*(\d{2,7})\s*<\/a>/i)?.[1];
    if (totalMatch) {
      const parsedTotal = Number.parseInt(totalMatch, 10);
      if (Number.isFinite(parsedTotal) && parsedTotal > books.size) {
        totalResults = parsedTotal;
      }
    }
    const pageNums = [...pagesBlock.matchAll(new RegExp(`/sort/${sortSlug}/(\\d+)\\.html`, 'gi'))]
      .map((m) => Number.parseInt(m[1] ?? '0', 10))
      .filter((n) => Number.isFinite(n) && n >= 1 && n <= SORT_MAX_PAGE);
    const maxListedPage = pageNums.length > 0 ? Math.max(...pageNums) : 0;
    const nextPage = currentPage + 1;
    if (nextPage <= SORT_MAX_PAGE && (maxListedPage >= nextPage || (totalResults !== undefined && currentPage * 30 < totalResults))) {
      nextPageUrl = `${ORIGIN}/sort/${sortSlug}/${nextPage}.html`;
    }
  }

  return {
    schemaVersion: 1,
    sourceName: LABEL,
    updatedAt: new Date().toISOString(),
    basePath: MIAOSHUGE_CATALOG_URL,
    searchUrlTemplate: SEARCH_TEMPLATE,
    categories: [nextPageUrl ? { ...category, nextPageUrl } : category],
    books: [...books.values()],
    ...(nextPageUrl ? { nextPageUrl } : {}),
    ...(totalResults ? { totalResults } : {}),
  };
}

function parseDirectoryRange(json: string, url: URL) {
  const bookId = url.searchParams.get('novelid');
  const first = Number(url.searchParams.get('start'));
  const end = Number(url.searchParams.get('end'));
  const payload = JSON.parse(json) as { status?: unknown; start?: unknown; data?: unknown } | null;
  if (payload?.status !== 1 || Number(payload.start) !== first || !Array.isArray(payload.data) ||
      !payload.data.length || payload.data.length > end - first + 1) {
    throw new Error('妙书阁未返回完整的章节目录。');
  }
  const chapters = payload.data.map((row: { url_read?: string; name?: string } | null, index) => {
    const chapterUrl = typeof row?.url_read === 'string' ? resolveLink(row.url_read, url) : undefined;
    const chapterTitle = typeof row?.name === 'string' ? cleanText(row.name) : '';
    const match = chapterUrl?.pathname.match(CHAPTER_PATH);
    if (!chapterUrl || chapterUrl.search || match?.[1] !== bookId || Number(match?.[2]) !== first + index || !chapterTitle) {
      throw new Error('妙书阁目录页的章节编号不连续。');
    }
    return { id: String(first + index), title: chapterTitle.slice(0, 120), url: chapterUrl.href };
  });
  return { title: LABEL, author: '未知作者', chapters, chapterOffset: first - 1 };
}

function parseBook(html: string, url: URL) {
  if (matchesChapterCatalogPageUrl(url)) return parseDirectoryRange(html, url);
  const bookId = url.pathname.match(BOOK_PATH)?.[1];
  if (!matchesBookUrl(url) || !bookId) throw new Error('妙书阁的作品地址格式不正确。');

  const metadata = new Map<string, string>();
  for (const [, attributes = ''] of html.matchAll(/<meta\b([^>]*)>/gi)) {
    metadata.set(attribute(attributes, 'property'), cleanText(attribute(attributes, 'content')));
  }
  const title = metadata.get('og:novel:book_name') ||
    cleanText(html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1]) || LABEL;
  const author = metadata.get('og:novel:author') || '未知作者';
  const list = html.match(/<ul\b[^>]*\bid\s*=\s*["']chapterRangeList["'][^>]*>([\s\S]*?)<\/ul>/i)?.[1] ?? '';
  const chapters = new Map<string, MainlandNovelChapterRef>();
  for (const [, attributes = '', markup] of list.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const chapterUrl = resolveLink(attribute(attributes, 'href'), url);
    if (!chapterUrl || !matchesChapterUrl(chapterUrl)) continue;
    const [, linkedBookId, chapterId] = chapterUrl.pathname.match(CHAPTER_PATH) ?? [];
    const chapterTitle = cleanText(markup);
    if (!chapterId || linkedBookId !== bookId || !chapterTitle || chapters.has(chapterId)) continue;
    chapters.set(chapterId, { id: chapterId, title: chapterTitle.slice(0, 120), url: chapterUrl.href });
  }
  const chapterList = [...chapters.values()];
  const rangePanel = [...html.matchAll(/<div\b([^>]*)>/gi)]
    .map(([, attributes = '']) => attributes)
    .find((attributes) => attribute(attributes, 'id') === 'chapterRangeBox') ?? '';
  const listedCount = attribute(rangePanel, 'data-total');
  const lastPosition = attribute(rangePanel, 'data-last');
  // 原站脚本用 Math.max(data-total, data-last) 作为总章数：data-total 常小于 data-last
  //（例如 144 与 580），不能据此判定收录不完整；下方仍会校验目录连续性、最大编号与分页游标。
  const counts = [listedCount, lastPosition]
    .filter((value) => POSITIVE_NUMBER.test(value)).map(Number);
  const latestChapter = metadata.get('og:novel:latest_chapter_url')?.match(/\/b_(\d+)\/(\d+)\.html$/);
  if (latestChapter?.[1] === bookId) counts.push(Number(latestChapter[2]));
  const totalChapters = Math.max(chapterList.length, ...counts);
  const chapterCatalogPageBaseUrl = attribute(rangePanel, 'data-url');
  if (chapterList.length !== Math.min(totalChapters, CHAPTER_CATALOG_PAGE_SIZE) ||
      chapterList.some((chapter, index) => Number(chapter.id) !== index + 1) ||
      (totalChapters > chapterList.length && !resolveChapterCatalogPageUrl(url, chapterList.length, chapterCatalogPageBaseUrl))) {
    throw new Error('妙书阁的章节目录不完整，请刷新后重试。');
  }
  return { title, author, chapters: chapterList, totalChapters, chapterCatalogPageBaseUrl };
}

function resolveChapterBodyUrl(html: string, chapterUrl: URL): URL | undefined {
  if (!matchesChapterUrl(chapterUrl)) return;
  const request = /\$\.post\(\s*["']\/novelsearch\/chapter\/transcode\.html["']\s*,\s*\{\s*siteid\s*:\s*["']44["']\s*,\s*url\s*:\s*["']([^"']+)["']\s*\}/;
  for (const [, script = ''] of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
    const upstream = script.match(request)?.[1];
    if (!upstream || !TEXT_UPSTREAM.test(upstream)) continue;
    const target = new URL(BODY_PATH, ORIGIN);
    target.searchParams.set('siteid', '44');
    target.searchParams.set('url', upstream);
    return target;
  }
}

function parseChapterBody(html: string): string {
  if (!/<h2\b[^>]*>\s*妙书阁成功提示\s*<\/h2>/i.test(html)) return '';
  const content = html.match(/<p\b[^>]*\bclass\s*=\s*["']success["'][^>]*>([\s\S]*?)<\/p>/i)?.[1] ?? '';
  return content
    .replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .split(/<br\b[^>]*>|\r?\n/gi)
    .map(cleanText)
    .filter(Boolean)
    .join('\n\n');
}

export const miaoshugeWebnovelSource = {
  label: LABEL,
  supportsChapterContinuation: true,
  chapterFetchConcurrency: 2,
  searchUrlTemplate: SEARCH_TEMPLATE,
  resolveFetchUrl,
  matchesCatalogUrl,
  matchesBookUrl,
  matchesChapterUrl,
  matchesChapterCatalogPageUrl,
  resolveChapterCatalogPageUrl: (bookUrl: URL, chapterIndex: number, directory: PublicWebnovelBookDirectory) =>
    resolveChapterCatalogPageUrl(bookUrl, chapterIndex, directory.chapterCatalogPageBaseUrl),
  matchesChapterBodyUrl,
  parseCatalog,
  parseBook,
  parseChapterBody,
  resolveChapterBodyUrl,
};
