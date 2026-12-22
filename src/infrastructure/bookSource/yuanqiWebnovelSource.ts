import type { BookSourceBookItem, BookSourceCatalog } from '../../domain/types';
import { decodeXmlEntities } from './opdsParser';
import type { PublicWebnovelBookDirectory } from './publicWebnovelSources';

const ORIGIN = 'https://www.yuanqinovel.com';
export const YUANQI_CATALOG_URL = `${ORIGIN}/feed/updates.atom`;
export const YUANQI_LIBRARY_CATALOG_URL = `${ORIGIN}/category/xuanhuan`;
export const YUANQI_SEARCH_URL_TEMPLATE = `${ORIGIN}/search?keyword={searchTerms}`;
const BOOK_PATH = /^\/novel\/([a-z0-9]{1,16})(?:-[^/?#]+)?$/i;
const CATEGORY_PATH = /^\/category\/([a-z0-9-]{1,24})$/i;
const CHAPTER_PATH = /^\/novel\/([a-z0-9]{1,16})(?:-[^/?#]+)?\/chapter\/([a-z0-9]{1,16})$/i;
const CHAPTER_CATALOG_PATH = /^\/novel\/([a-z0-9]{1,16})\/chapters\/([a-z0-9]{1,16})$/i;
const CHAPTER_CATALOG_PAGE_SIZE = 200;
const CATEGORY = { id: 'yuanqi-updates', label: '最近更新', dimension: 'charm' } as const;
const YUANQI_CATEGORY_LABELS: Readonly<Record<string, string>> = {
  xuanhuan: '玄幻',
  qihuan: '奇幻',
  xianxia: '仙侠',
  kehuan: '科幻',
  dushi: '都市',
  youxi: '游戏',
  qingxiaoshuo: '轻小说',
  yanqing: '言情',
  zonghe: '综合',
};

function isPublicOrigin(url: URL): boolean {
  return url.origin === ORIGIN && !url.username && !url.password && !url.hash;
}

function matchesCatalogUrl(url: URL): boolean {
  if (!isPublicOrigin(url)) return false;
  if (url.href === YUANQI_CATALOG_URL) return true;
  if (url.pathname === '/' && !url.search) return true;
  if (CATEGORY_PATH.test(url.pathname)) {
    for (const [key, value] of url.searchParams) {
      if (url.searchParams.getAll(key).length !== 1) return false;
      if (key === 'page' && /^[1-9]\d{0,3}$/.test(value)) continue;
      return false;
    }
    return true;
  }
  if (url.pathname === '/search') {
    const keyword = url.searchParams.get('keyword')?.trim() ?? '';
    if (!keyword || keyword.length > 80) return false;
    for (const [key, value] of url.searchParams) {
      if (url.searchParams.getAll(key).length !== 1) return false;
      if (key === 'keyword') continue;
      if (key === 'page' && /^[1-9]\d{0,3}$/.test(value)) continue;
      return false;
    }
    return true;
  }
  return false;
}

function matchesBookUrl(url: URL): boolean {
  return isPublicOrigin(url) && BOOK_PATH.test(url.pathname) &&
    (url.search === '' || url.search === '?lumitalk_preview=1');
}

function matchesChapterUrl(url: URL): boolean {
  return isPublicOrigin(url) && CHAPTER_PATH.test(url.pathname) && url.search === '';
}

function matchesChapterCatalogPageUrl(url: URL, bookUrl?: URL): boolean {
  const bookId = url.pathname.match(CHAPTER_CATALOG_PATH)?.[1];
  return Boolean(bookId && isPublicOrigin(url) && !url.search &&
    (!bookUrl || bookId === bookUrl.pathname.match(BOOK_PATH)?.[1]));
}

function resolveChapterCatalogPageUrl(bookUrl: URL, chapterIndex: number, directory: PublicWebnovelBookDirectory): URL | undefined {
  const bookId = bookUrl.pathname.match(BOOK_PATH)?.[1];
  const page = Math.floor(chapterIndex / CHAPTER_CATALOG_PAGE_SIZE) + 1;
  const cursor = directory.chapters[page - 1]?.id;
  if (bookId && cursor) return new URL(`/novel/${bookId}/chapters/${cursor}`, ORIGIN);
}

function textFromMarkup(markup = ''): string {
  return decodeXmlEntities(markup.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
}

function resolveLink(href: string | undefined): URL | null {
  if (!href) return null;
  const link = decodeXmlEntities(href).trim();
  if (/[\\\u0000-\u001f]|(?:^|\/)(?:\.|%2e){1,2}(?=[/?#]|$)/i.test(link)) return null;
  try {
    return new URL(link, ORIGIN);
  } catch {
    return null;
  }
}

function parseHtmlCatalog(html: string, url: URL): BookSourceCatalog {
  const isSearch = url.pathname === '/search';
  const slug = url.pathname.match(CATEGORY_PATH)?.[1]?.toLowerCase();
  const catId = isSearch ? 'yuanqi-search' : slug ? `yuanqi-${slug}` : CATEGORY.id;
  const catLabel = isSearch ? '全站搜索' : (slug ? (YUANQI_CATEGORY_LABELS[slug] ?? slug) : '精选推荐');

  const books: BookSourceBookItem[] = [];
  const seen = new Set<string>();
  const cardBlocks = [...html.matchAll(/<article\b[^>]*\bclass=["'][^"']*\bnovel-card\b[^"']*["'][^>]*>([\s\S]*?)<\/article>/gi)];

  for (const [, card = ''] of cardBlocks) {
    const href = card.match(/<a\b[^>]*\bhref=(["'])(\/novel\/[^"']+)\1/i)?.[2];
    const bookUrl = resolveLink(href);
    if (!bookUrl || !matchesBookUrl(bookUrl) || bookUrl.search) continue;
    const id = bookUrl.pathname.match(BOOK_PATH)?.[1];
    const title = textFromMarkup(card.match(/<h3\b[^>]*>([\s\S]*?)<\/h3>/i)?.[1]);
    if (!id || !title || seen.has(id)) continue;
    seen.add(id);

    const author = textFromMarkup(
      card.match(/<a\b[^>]*\bclass=["'][^"']*\bauthor-link\b[^"']*["'][^>]*>([\s\S]*?)<\/a>/i)?.[1] ??
      card.match(/<p\b[^>]*\bclass=["'][^"']*\bnovel-author\b[^"']*["'][^>]*>([\s\S]*?)<\/p>/i)?.[1]?.replace(/作者[：:]/, '')
    ) || '未知作者';
    const desc = textFromMarkup(card.match(/<p\b[^>]*\bclass=["'][^"']*\bnovel-desc\b[^"']*["'][^>]*>([\s\S]*?)<\/p>/i)?.[1]);
    const rawCover = card.match(/<img\b[^>]*?\s+src=(["'])([^"']+)\1/i)?.[2];
    const coverLink = resolveLink(rawCover);
    const coverUrl = coverLink && isPublicOrigin(coverLink) && !coverLink.search && /\.(?:webp|jpe?g|png)$/i.test(coverLink.pathname)
      ? coverLink.href
      : undefined;

    books.push({
      id: `yuanqi-${id}`,
      code: `yq-${id}`,
      title: title.slice(0, 120),
      author: author.slice(0, 80),
      categoryId: catId,
      dimension: 'charm',
      description: desc.slice(0, 480),
      format: 'txt',
      path: `yuanqi/${id}.txt`,
      sizeBytes: 0,
      downloadUrl: bookUrl.href,
      ...(coverUrl ? { coverUrl } : {}),
      preview: { format: 'txt', url: `${bookUrl.href}?lumitalk_preview=1`, sizeBytes: 0 },
    });
  }

  if (!books.length && !isSearch) throw new Error('缘起书屋目录暂未解析出书籍。');

  const page = Number(url.searchParams.get('page') ?? 1);
  let nextPageUrl: string | undefined;
  const nextHref = html.match(new RegExp(`href=["']([^"']*page=${page + 1}[^"']*)["']`, 'i'))?.[1];
  const nextLink = resolveLink(nextHref);
  if (nextLink && matchesCatalogUrl(nextLink) && nextLink.pathname === url.pathname) {
    nextPageUrl = nextLink.href;
  }

  return {
    schemaVersion: 1,
    sourceName: '缘起书屋',
    updatedAt: new Date().toISOString(),
    basePath: `${ORIGIN}/`,
    categories: [{ id: catId, label: catLabel, dimension: 'charm', ...(nextPageUrl ? { nextPageUrl } : {}) }],
    books,
    ...(nextPageUrl ? { nextPageUrl } : {}),
    searchUrlTemplate: YUANQI_SEARCH_URL_TEMPLATE,
  };
}

function parseCatalog(xml: string, url: URL): BookSourceCatalog {
  if (!matchesCatalogUrl(url)) throw new Error('缘起书屋目录地址格式不正确。');
  if (url.pathname !== '/feed/updates.atom' && !/<feed\b/i.test(xml)) {
    return parseHtmlCatalog(xml, url);
  }

  const books: BookSourceBookItem[] = [];
  const seen = new Set<string>();
  let lastUpdate = '';
  for (const [, entry] of xml.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi)) {
    const href = entry?.match(/<link\b(?=[^>]*\brel=["']alternate["'])[^>]*\bhref=(["'])(.*?)\1/i)?.[2];
    const bookUrl = resolveLink(href);
    if (!bookUrl) continue;
    const id = bookUrl.pathname.match(BOOK_PATH)?.[1];
    const title = textFromMarkup(entry?.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1]);
    if (!matchesBookUrl(bookUrl) || bookUrl.search || !id || !title || seen.has(id)) continue;
    seen.add(id);

    const author = textFromMarkup(entry?.match(/<author>\s*<name>([\s\S]*?)<\/name>/i)?.[1]);
    const date = entry?.match(/<updated>([^<]+)<\/updated>/i)?.[1]?.trim();
    if (date && Number.isFinite(Date.parse(date)) && (!lastUpdate || Date.parse(date) > Date.parse(lastUpdate))) {
      lastUpdate = date;
    }
    books.push({
      id: `yuanqi-${id}`,
      code: `yq-${id}`,
      title: title.slice(0, 120),
      author: (author || '未知作者').slice(0, 80),
      categoryId: CATEGORY.id,
      dimension: CATEGORY.dimension,
      description: textFromMarkup(entry?.match(/<summary\b[^>]*>([\s\S]*?)<\/summary>/i)?.[1]).slice(0, 480),
      format: 'txt',
      path: `yuanqi/${id}.txt`,
      sizeBytes: 0,
      downloadUrl: bookUrl.href,
      preview: { format: 'txt', url: `${bookUrl.href}?lumitalk_preview=1`, sizeBytes: 0 },
    });
  }
  if (!books.length) throw new Error('缘起书屋最近更新目录暂未返回书籍。');
  const hasFullSiteLink = /<link\b[^>]*href=["']https:\/\/www\.yuanqinovel\.com\/["']/i.test(xml);
  return {
    schemaVersion: 1,
    sourceName: '缘起书屋',
    updatedAt: lastUpdate ? new Date(lastUpdate).toISOString() : new Date().toISOString(),
    basePath: `${ORIGIN}/`,
    categories: [CATEGORY],
    books,
    ...(hasFullSiteLink ? { nextPageUrl: YUANQI_LIBRARY_CATALOG_URL } : {}),
    searchUrlTemplate: YUANQI_SEARCH_URL_TEMPLATE,
  };
}

function parseBook(html: string, url: URL) {
  const catalogPath = url.pathname.match(CHAPTER_CATALOG_PATH);
  const bookId = url.pathname.match(BOOK_PATH)?.[1] ?? catalogPath?.[1];
  if (!bookId || (!matchesBookUrl(url) && !matchesChapterCatalogPageUrl(url))) {
    throw new Error('缘起书屋书籍地址格式不正确。');
  }
  const title = textFromMarkup(html.match(/<h1\b[^>]*\bitemprop=["']name["'][^>]*>([\s\S]*?)<\/h1>/i)?.[1])
    .replace(/\s*·\s*[^\s·]{1,10}小说\s*$/, '');
  const author = textFromMarkup(html.match(/<a\b[^>]*\bitemprop=["']author["'][^>]*>([\s\S]*?)<\/a>/i)?.[1]);
  const list = html.match(/<ul\b[^>]*\bid=["']chapterList["'][^>]*>([\s\S]*?)<\/ul>/i)?.[1] ?? '';
  const chapters: { id: string; title: string; url: string }[] = [];
  const seen = new Set<string>();
  for (const [, , href, chapterTitle] of list.matchAll(/<a\b[^>]*\bhref=(["'])(.*?)\1[^>]*>([\s\S]*?)<\/a>/gi)) {
    const chapterUrl = resolveLink(href);
    if (!chapterUrl) continue;
    const match = chapterUrl.pathname.match(CHAPTER_PATH);
    const id = match?.[2];
    if (!matchesChapterUrl(chapterUrl) || match?.[1] !== bookId || !id || seen.has(id)) continue;
    const name = textFromMarkup(chapterTitle);
    if (!name) continue;
    seen.add(id);
    chapters.push({ id, title: name, url: chapterUrl.href });
  }
  const pagination = html.match(/\bclass=["']pagination-desc["'][^>]*>\s*第\s*(\d+)\s*\/\s*(\d+)\s*页[，,]\s*共\s*(\d+)\s*章/i);
  const chapterCount = html.match(/\bclass=["']chapter-count["'][^>]*>\s*\(共\s*(\d+)\s*章\)/i)?.[1];
  const page = Number(pagination?.[1] ?? 1);
  const pageCount = Number(pagination?.[2] ?? 1);
  const totalChapters = Number(pagination?.[3] ?? chapterCount ?? chapters.length);
  const chapterOffset = (page - 1) * CHAPTER_CATALOG_PAGE_SIZE;
  if (!Number.isSafeInteger(totalChapters) || page < 1 || page > pageCount ||
    (catalogPath ? !pagination || page < 2 : page !== 1) ||
    (chapterCount !== undefined && Number(chapterCount) !== totalChapters) ||
    pageCount !== Math.max(1, Math.ceil(totalChapters / CHAPTER_CATALOG_PAGE_SIZE)) ||
    chapters.length !== Math.min(CHAPTER_CATALOG_PAGE_SIZE, totalChapters - chapterOffset)) {
    throw new Error('缘起书屋的章节目录不完整，请刷新后重试。');
  }

  if (page === 1 && pageCount > 1) {
    // 原站目录页的游标是首张目录中相同序号的章节 ID。
    // 用原站显示的第二页和末页链接验证映射，避免目录改版时读错位置。
    const verifiedPages = new Set<number>();
    for (const [, href, pageLabel] of html.matchAll(/<a\b[^>]*\bhref=["']([^"']+)["'][^>]*>\s*(\d+)\s*<\/a>/gi)) {
      const target = resolveLink(href);
      const match = target?.pathname.match(CHAPTER_CATALOG_PATH);
      const pageNumber = Number(pageLabel);
      if (!target || target.hash !== '#chapters' || match?.[1] !== bookId) continue;
      target.hash = '';
      if (!matchesChapterCatalogPageUrl(target) || match[2] !== chapters[pageNumber - 1]?.id) {
        throw new Error('缘起书屋目录游标已变动，请刷新后重试。');
      }
      verifiedPages.add(pageNumber);
    }
    if (!verifiedPages.has(2) || !verifiedPages.has(pageCount)) {
      throw new Error('缘起书屋没有提供可识别的后续目录页。');
    }
  }
  if (page === pageCount && chapters.length) {
    const latest = [...html.matchAll(/<a\b([^>]*)>/gi)]
      .find(([, attributes = '']) => /\bclass=["'][^"']*\bbtn-latest-chapter\b/i.test(attributes));
    const latestUrl = resolveLink(latest?.[1]?.match(/\bhref=["']([^"']+)["']/i)?.[1]);
    if (latestUrl && latestUrl.href !== chapters.at(-1)?.url) {
      throw new Error('缘起书屋目录末章与原站最新章节不一致。');
    }
  }
  return { title: title || '未命名小说', author: author || '未知作者', chapters, chapterOffset, totalChapters };
}

function parseChapterBody(html: string): string {
  const body = html.match(/<div\b[^>]*\bclass=["'][^"']*\bchapter-body\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i)?.[1];
  if (!body) return '';
  return body.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .split(/<\/p\s*>|<br\s*\/?>/i).map(textFromMarkup).filter(Boolean).join('\n\n');
}

export const yuanqiWebnovelSource = {
  label: '缘起书屋',
  supportsChapterContinuation: true,
  catalogAccept: 'text/html, application/atom+xml;q=0.9, application/xml;q=0.8',
  searchUrlTemplate: YUANQI_SEARCH_URL_TEMPLATE,
  matchesCatalogUrl,
  matchesBookUrl,
  matchesChapterUrl,
  matchesChapterCatalogPageUrl,
  resolveChapterCatalogPageUrl,
  parseCatalog,
  parseBook,
  parseChapterBody,
};
