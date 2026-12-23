import type { ComicPageRef } from '../../components/reader/comicManifest';
import type { BookSourceBookItem, BookSourceCatalog } from '../../domain/types';
import { decodeXmlEntities } from './opdsParser';

const ORIGIN = 'https://www.manhuaku.com.cn';
const IMAGE_ORIGIN = 'https://image1.manhuaku.com.cn';
const CATEGORY = { id: 'manhuaku-catalog', label: '中文漫画', dimension: 'cognition' } as const;
const WORK_PATH = /^\/comic\/(\d{1,12})\.html$/;
const CHAPTER_PATH = /^\/chapter\/(\d{1,12})-(\d{1,12})\.html$/;
const COVER_PATH = /^\/mh\/([a-f0-9]{32})\/cover\.(?:webp|jpe?g|png)$/i;
const PAGE_PATH = /^\/mh\/([a-f0-9]{32})\/[^/]+\/([1-9]\d*)\.(?:webp|jpe?g|png)$/i;

export const MANHUAKU_CATALOG_URL = `${ORIGIN}/categories?page=1`;
export const MANHUAKU_SEARCH_URL_TEMPLATE = `${ORIGIN}/search?query={searchTerms}`;

function sourceUrl(value: string, origin = ORIGIN): URL | null {
  if (/[\\\r\n\t]|(?:^|\/)(?:\.|%2e){1,2}(?=[/?#]|$)/i.test(value)) return null;
  try {
    const url = new URL(value, origin);
    return url.origin === origin && !url.username && !url.password && !url.hash ? url : null;
  } catch {
    return null;
  }
}

export function isManhuakuCatalogUrl(url: URL): boolean {
  if (url.origin !== ORIGIN || url.username || url.password || url.hash) return false;
  const params = url.searchParams;
  const pages = params.getAll('page');
  if (url.pathname === '/categories') {
    const categories = params.getAll('category');
    return categories.length <= 1 && (!categories.length || /^[123]$/.test(categories[0] ?? '')) &&
      pages.length <= 1 && (!pages.length || /^[1-9]\d{0,3}$/.test(pages[0] ?? '')) &&
      [...params.keys()].every((key) => key === 'category' || key === 'page');
  }
  if (url.pathname === '/search') {
    const queries = params.getAll('query');
    const q = queries[0]?.trim() ?? '';
    return queries.length === 1 && q.length > 0 && q.length <= 200 &&
      pages.length <= 1 && (!pages.length || /^[1-9]\d{0,3}$/.test(pages[0] ?? '')) &&
      [...params.keys()].every((key) => key === 'query' || key === 'page');
  }
  return false;
}

export function isManhuakuPublicPageUrl(url: URL): boolean {
  return isManhuakuCatalogUrl(url) || (url.origin === ORIGIN && !url.username && !url.password &&
    !url.search && !url.hash && (WORK_PATH.test(url.pathname) || CHAPTER_PATH.test(url.pathname)));
}

function attr(tag: string, name: string): string | undefined {
  const match = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(tag);
  const value = match?.[1] ?? match?.[2];
  return value === undefined ? undefined : decodeXmlEntities(value).trim();
}

function hasClass(tag: string, name: string): boolean {
  return attr(tag, 'class')?.split(/\s+/).includes(name) ?? false;
}

function cleanLabel(html: string): string {
  return decodeXmlEntities(decodeXmlEntities(html.replace(/<[^>]*>/g, ' '))).replace(/\s+/g, ' ').trim().slice(0, 180);
}

function getCover(raw: string | undefined): { url: string; series: string } | null {
  if (!raw?.startsWith('https://')) return null;
  const url = sourceUrl(raw, IMAGE_ORIGIN);
  const series = url && !url.search ? COVER_PATH.exec(url.pathname)?.[1] : undefined;
  return url && series ? { url: url.href, series } : null;
}

export function parseManhuakuCatalog(html: string, requestedUrl: URL): BookSourceCatalog {
  if (!isManhuakuCatalogUrl(requestedUrl)) throw new Error('漫画库目录地址无效。');
  const page = Number(requestedUrl.searchParams.get('page') ?? 1);
  const books = new Map<string, BookSourceBookItem>();
  let nextPageUrl: string | undefined;
  for (const [, attrs = '', content = ''] of html.matchAll(/<a\b((?:"[^"]*"|'[^']*'|[^'">])*)>([\s\S]*?)<\/a>/gi)) {
    const raw = attr(attrs, 'href');
    const target = raw && sourceUrl(raw);
    if (!target) continue;
    if (isManhuakuCatalogUrl(target) && Number(target.searchParams.get('page')) === page + 1 && cleanLabel(content) === '下一页') {
      nextPageUrl = target.href;
    }
    if (!hasClass(attrs, 'book') || target.search) continue;
    const id = WORK_PATH.exec(target.pathname)?.[1];
    const title = cleanLabel(/<h3\b[^>]*>([\s\S]*?)<\/h3>/i.exec(content)?.[1] ?? '');
    const thumb = /<div\b((?:"[^"]*"|'[^']*'|[^'">])*)>/i.exec(content)?.[1] ?? '';
    const cover = getCover(/background-image\s*:\s*url\(['"]([^'"]+)['"]\)/i.exec(attr(thumb, 'style') ?? '')?.[1]);
    if (!id || !title || !cover || books.has(id)) continue;
    books.set(id, {
      id: `manhuaku-${id}`,
      code: id,
      title,
      author: '',
      categoryId: CATEGORY.id,
      dimension: CATEGORY.dimension,
      format: 'comic',
      path: `manhuaku/${id}.comic.json`,
      sizeBytes: 0,
      coverUrl: cover.url,
      downloadUrl: target.href,
      comicReadingHint: 'webtoon',
      comicLanguageTag: 'zh',
    });
  }
  if (!books.size && requestedUrl.pathname !== '/search') throw new Error('漫画库未返回可读的中文漫画目录。');
  return {
    schemaVersion: 1,
    protocol: 'manhuaku_html',
    sourceName: '漫画库 全站连载与完结',
    updatedAt: new Date().toISOString(),
    basePath: './',
    categories: [CATEGORY],
    books: [...books.values()],
    searchUrlTemplate: MANHUAKU_SEARCH_URL_TEMPLATE,
    ...(nextPageUrl ? { nextPageUrl } : {}),
  };
}

interface ManhuakuWork {
  id: string;
  url: string;
  series: string;
}

export function resolveManhuakuWork(catalogUrl: string, book: Pick<BookSourceBookItem, 'downloadUrl' | 'coverUrl'>): ManhuakuWork | null {
  const catalog = sourceUrl(catalogUrl);
  const url = book.downloadUrl && sourceUrl(book.downloadUrl);
  const id = url && !url.search && WORK_PATH.exec(url.pathname)?.[1];
  const cover = getCover(book.coverUrl);
  return catalog && isManhuakuCatalogUrl(catalog) && url && id && cover ? { id, url: url.href, series: cover.series } : null;
}

export function parseManhuakuEntryChapter(html: string, work: ManhuakuWork): string {
  const cover = [...html.matchAll(/<meta\b([^>]+)>/gi)]
    .find(([, attrs = '']) => attr(attrs, 'property') === 'og:image');
  if (!cover || getCover(attr(cover[1] ?? '', 'content'))?.series !== work.series) {
    throw new Error('漫画库作品详情与目录不符。请刷新漫画目录。');
  }
  let latestUrl: string | undefined;
  for (const [, attrs = '', content = ''] of html.matchAll(/<a\b([^>]+)>([\s\S]*?)<\/a>/gi)) {
    const raw = attr(attrs, 'href');
    const url = raw && sourceUrl(raw);
    if (!url || url.search || CHAPTER_PATH.exec(url.pathname)?.[1] !== work.id) continue;
    if (cleanLabel(content) === '从第一章开始阅读') return url.href;
    if (attr(attrs, 'id') === 'readBtn') latestUrl = url.href;
  }
  if (!latestUrl) throw new Error('漫画库作品尚未返回可读的章节。');
  return latestUrl;
}

export function buildManhuakuChapterUrl(work: ManhuakuWork, chapterId: string): string {
  if (!/^\d{1,12}$/.test(chapterId)) throw new Error('漫画库章节地址无效。');
  return `${ORIGIN}/chapter/${work.id}-${chapterId}.html`;
}

export function parseManhuakuChapters(html: string, work: ManhuakuWork): Array<{ id: string; title: string; chapterNumber?: string }> {
  const drawer = /<div\s+class="drawer-list"[^>]*>([\s\S]*?)<\/div>/i.exec(html)?.[1] ?? '';
  const chapters = new Map<string, { id: string; title: string; chapterNumber?: string }>();
  for (const [, attrs = '', content = ''] of drawer.matchAll(/<a\b([^>]+)>([\s\S]*?)<\/a>/gi)) {
    const raw = attr(attrs, 'href');
    const target = raw && sourceUrl(raw);
    const path = target && !target.search && CHAPTER_PATH.exec(target.pathname);
    const id = path && path[2];
    if (!path || path[1] !== work.id || !id || chapters.has(id)) continue;
    const title = cleanLabel(content);
    if (!title) continue;
    const chapterNumber = /^(?:第\s*)?(\d+(?:\.\d+)?)(?=[话話回章\s.、：:]|$)/.exec(title)?.[1];
    chapters.set(id, { id, title, ...(chapterNumber ? { chapterNumber } : {}) });
  }
  if (!chapters.size) throw new Error('漫画库未返回完整章节目录，请稍后重试。');
  return [...chapters.values()];
}

export function parseManhuakuPages(html: string, work: ManhuakuWork): ComicPageRef[] {
  const pages = new Map<number, string>();
  for (const [, attrs = ''] of html.matchAll(/<img\b((?:"[^"]*"|'[^']*'|[^'">])*)>/gi)) {
    if (!hasClass(attrs, 'chapter-image')) continue;
    const raw = attr(attrs, 'data-src') ?? attr(attrs, 'src');
    const image = raw?.startsWith('https://') && sourceUrl(raw, IMAGE_ORIGIN);
    const path = image && !image.search && PAGE_PATH.exec(image.pathname);
    if (!image || !path) continue;
    if (path[1] !== work.series) throw new Error('漫画库返回了其他作品的页图，请选择别的章节。');
    pages.set(Number(path[2]), image.href);
  }
  if (!pages.size) throw new Error('漫画库未返回可读页图，请选择别的章节。');
  return [...pages.entries()].sort(([a], [b]) => a - b).map(([, src], index) => ({ index, src }));
}
