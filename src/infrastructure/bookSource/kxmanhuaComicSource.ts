import type { ComicPageRef } from '../../components/reader/comicManifest';
import type { BookSourceBookItem, BookSourceCatalog } from '../../domain/types';
import type { ComicVolumeDownloadPayload } from '../documents/cbzParser';
import { decodeXmlEntities } from './opdsParser';

const ORIGIN = 'https://kxmanhua.com';
const IMAGE_ORIGIN = 'https://img.imh99.top';
const CATEGORY = { id: 'kxmanhua-adult-cn', label: '成人 18+', dimension: 'cognition' } as const;
const WORK_PATH = /^\/manga\/(\d{1,12})\/?$/;
const CHAPTER_PATH = /^\/manga\/(\d{1,12})\/detail\/(\d{1,12})\/?$/;
const COVER_PATH = /^\/webtoon\/cover-image\/\d{1,12}_\d+\.(?:webp|jpe?g|png)$/i;
const PAGE_PATH = /^\/webtoon\/content\/\d{1,12}\/\d{1,12}\/\d{3,5}_\d+\.(?:webp|jpe?g|png)$/i;
const MAX_CHAPTERS = 600;
const MAX_PAGES_PER_CHAPTER = 1200;

export const KXMANHUA_ADULT_CATALOG_URL = `${ORIGIN}/manga/library?type=2`;
export const KXMANHUA_SEARCH_URL_TEMPLATE = `${ORIGIN}/manga/search?keyword={searchTerms}`;

export interface KxManhuaChapterRef {
  id: string;
  title: string;
  chapterNumber?: string;
}

function readAttribute(attributes: string, name: string): string | undefined {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`(?:^|\\s)${escaped}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(attributes);
  const value = match?.[1] ?? match?.[2] ?? match?.[3];
  return value === undefined ? undefined : decodeXmlEntities(value).trim();
}

function cleanText(raw: string, limit = 240): string {
  return decodeXmlEntities(decodeXmlEntities(raw.replace(/<[^>]*>/g, ' ')))
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, limit);
}

function sourceUrl(raw: string, base = ORIGIN): URL | null {
  if (!raw || raw.length > 3000 || /[\0\r\n\\]/.test(raw)) return null;
  try {
    const url = new URL(raw, base);
    if (url.protocol !== 'https:' || url.origin !== ORIGIN || url.username || url.password || url.hash) return null;
    if (/(?:^|\/)\.\.(?:\/|$)/.test(url.pathname) || /%2e%2e/i.test(url.pathname)) return null;
    return url;
  } catch {
    return null;
  }
}

function imageUrl(raw: string | undefined, kind: 'cover' | 'page'): URL | null {
  if (!raw || raw.length > 3000 || /[\0\r\n\\]/.test(raw)) return null;
  try {
    const url = new URL(raw, IMAGE_ORIGIN);
    const pathPattern = kind === 'cover' ? COVER_PATH : PAGE_PATH;
    if (url.origin !== IMAGE_ORIGIN || url.username || url.password || url.hash || url.search || !pathPattern.test(url.pathname)) {
      return null;
    }
    return url;
  } catch {
    return null;
  }
}

function oneValue(url: URL, key: string, expected: string): boolean {
  const values = url.searchParams.getAll(key);
  return values.length === 1 && values[0] === expected;
}

function validPageValue(value: string | null): boolean {
  return value === null || /^[1-9]\d{0,3}$/.test(value);
}

export function isKxManhuaCatalogUrl(url: URL): boolean {
  if (url.origin !== ORIGIN || url.username || url.password || url.hash) return false;
  const entries = [...url.searchParams.entries()];
  if (entries.some(([key]) => !['type', 'complete', 'page', 'orderby', 'keyword'].includes(key))) return false;
  if ([...new Set(entries.map(([key]) => key))].some((key) => url.searchParams.getAll(key).length > 1)) return false;
  const page = url.searchParams.get('page');
  if (!validPageValue(page)) return false;

  if (url.pathname === '/manga/library') {
    return oneValue(url, 'type', '2') && !url.searchParams.has('keyword') &&
      (!url.searchParams.has('complete') || ['0', '1'].includes(url.searchParams.get('complete') ?? '')) &&
      (!url.searchParams.has('orderby') || ['0', '1', '2'].includes(url.searchParams.get('orderby') ?? ''));
  }
  if (url.pathname === '/manga/search') {
    const keyword = url.searchParams.get('keyword');
    return Boolean(keyword?.trim()) && keyword!.length <= 200 &&
      !url.searchParams.has('type') && !url.searchParams.has('complete') && !url.searchParams.has('orderby');
  }
  return false;
}

export function isKxManhuaImageUrl(url: URL): boolean {
  return imageUrl(url.href, 'page') !== null || imageUrl(url.href, 'cover') !== null;
}

export function isKxManhuaPublicPageUrl(url: URL): boolean {
  if (isKxManhuaCatalogUrl(url)) return true;
  if (url.origin !== ORIGIN || url.username || url.password || url.hash || url.search) return false;
  return WORK_PATH.test(url.pathname) || CHAPTER_PATH.test(url.pathname);
}

function parseWorkId(raw: string): string | null {
  const url = sourceUrl(raw);
  const id = url && !url.search ? WORK_PATH.exec(url.pathname)?.[1] : undefined;
  return id ?? null;
}

export function getKxManhuaWorkId(raw: string): string | null {
  return parseWorkId(raw);
}

function cardStarts(html: string): number[] {
  return [...html.matchAll(/<div\b[^>]*class=(?:"[^"]*\bproduct__item\b[^"]*"|'[^']*\bproduct__item\b[^']*')[^>]*>/gi)]
    .map((match) => match.index ?? -1)
    .filter((index) => index >= 0);
}

function parseCards(html: string): BookSourceBookItem[] {
  const starts = cardStarts(html);
  const books = new Map<string, BookSourceBookItem>();
  starts.forEach((start, index) => {
    const segment = html.slice(start, starts[index + 1] ?? Math.min(html.length, start + 7000));
    const anchors = [...segment.matchAll(/<a\b((?:"[^"]*"|'[^']*'|[^'">])*)>([\s\S]*?)<\/a>/gi)];
    for (const [, attributes = '', label = ''] of anchors) {
      const rawHref = readAttribute(attributes, 'href');
      const work = rawHref ? sourceUrl(rawHref) : null;
      const id = work && !work.search ? WORK_PATH.exec(work.pathname)?.[1] : undefined;
      if (!work || !id) continue;
      const title = (readAttribute(attributes, 'title')?.replace(/^漫画\s*/, '') || cleanText(label)).slice(0, 200);
      if (!title || books.has(id)) break;
      const rawCover = [...segment.matchAll(/<div\b((?:"[^"]*"|'[^']*'|[^'">])*)>/gi)]
        .map(([, attrs = '']) => readAttribute(attrs, 'data-setbg'))
        .find((candidate) => imageUrl(candidate, 'cover'));
      const cover = imageUrl(rawCover, 'cover');
      books.set(id, {
        id: `kxmanhua-${id}`,
        code: id,
        title,
        author: '',
        categoryId: CATEGORY.id,
        dimension: CATEGORY.dimension,
        format: 'comic',
        path: `kxmanhua/${id}.comic.json`,
        sizeBytes: 0,
        ...(cover ? { coverUrl: cover.href } : {}),
        downloadUrl: work.href,
        comicReadingHint: 'webtoon',
        comicLanguageTag: 'zh-CN',
      });
      break;
    }
  });
  return [...books.values()];
}

export function parseKxManhuaCatalog(html: string, requestedUrl: URL): BookSourceCatalog {
  if (!isKxManhuaCatalogUrl(requestedUrl)) throw new Error('开心看漫画公开目录地址无效。');
  const books = parseCards(html);
  const isSearch = requestedUrl.pathname === '/manga/search';
  if (!books.length && !isSearch) throw new Error('开心看漫画没有返回可读取的简体中文漫画目录。');
  const page = Number(requestedUrl.searchParams.get('page') ?? 1);
  let nextPageUrl: string | undefined;
  for (const [, attributes = '', label = ''] of html.matchAll(/<a\b((?:"[^"]*"|'[^']*'|[^'">])*)>([\s\S]*?)<\/a>/gi)) {
    const raw = readAttribute(attributes, 'href');
    const target = raw ? sourceUrl(raw, requestedUrl.href) : null;
    if (!target || !isKxManhuaCatalogUrl(target) || target.pathname !== requestedUrl.pathname) continue;
    const targetPage = Number(target.searchParams.get('page') ?? 1);
    if (targetPage === page + 1 && /(?:下一页|下页|^\s*\d+\s*$)/.test(cleanText(label))) {
      nextPageUrl = target.href;
      break;
    }
  }
  return {
    schemaVersion: 1,
    protocol: 'kxmanhua_html',
    sourceName: '开心看漫画 18+（简体中文）',
    updatedAt: new Date().toISOString(),
    basePath: './',
    categories: [CATEGORY],
    books,
    searchUrlTemplate: KXMANHUA_SEARCH_URL_TEMPLATE,
    ...(nextPageUrl ? { nextPageUrl } : {}),
  };
}

export function resolveKxManhuaWork(
  catalogUrl: string,
  book: Pick<BookSourceBookItem, 'downloadUrl' | 'code'>
): { id: string; url: string } | null {
  let catalog: URL;
  try { catalog = new URL(catalogUrl); } catch { return null; }
  const workId = book.downloadUrl ? parseWorkId(book.downloadUrl) : null;
  if (!isKxManhuaCatalogUrl(catalog) || !workId || (book.code && book.code !== workId)) return null;
  const url = sourceUrl(book.downloadUrl!);
  return url ? { id: workId, url: url.href } : null;
}

export function parseKxManhuaChapters(html: string, workId: string): KxManhuaChapterRef[] {
  if (!/^\d{1,12}$/.test(workId)) throw new Error('开心看漫画作品编号无效。');
  const chapters = new Map<string, KxManhuaChapterRef>();
  for (const [, attributes = '', label = ''] of html.matchAll(/<a\b((?:"[^"]*"|'[^']*'|[^'">])*)>([\s\S]*?)<\/a>/gi)) {
    const raw = readAttribute(attributes, 'href');
    const target = raw ? sourceUrl(raw) : null;
    const path = target && !target.search ? CHAPTER_PATH.exec(target.pathname) : undefined;
    const chapterId = path?.[2];
    if (!path || path[1] !== workId || !chapterId || chapters.has(chapterId)) continue;
    const title = cleanText(label) || readAttribute(attributes, 'title') || '';
    const number = title.match(/第\s*(\d+(?:\.\d+)?)(?=话|集|章|回)/)?.[1];
    if (!title || !number) continue;
    if (chapters.size >= MAX_CHAPTERS) throw new Error('开心看漫画章节数超出完整下载上限。');
    chapters.set(chapterId, { id: chapterId, title, chapterNumber: number });
  }
  return [...chapters.values()];
}

export function buildKxManhuaChapterUrl(workId: string, chapterId: string): string {
  if (!/^\d{1,12}$/.test(workId) || !/^\d{1,12}$/.test(chapterId)) {
    throw new Error('开心看漫画章节地址无效。');
  }
  return `${ORIGIN}/manga/${workId}/detail/${chapterId}`;
}

export function parseKxManhuaChapterPages(html: string, requestedUrl: string, workId: string): ComicPageRef[] {
  const url = sourceUrl(requestedUrl);
  const chapter = url && !url.search ? CHAPTER_PATH.exec(url.pathname) : undefined;
  if (!url || !chapter || chapter[1] !== workId) throw new Error('开心看漫画章节页面地址无效。');
  const pages = new Map<number, string>();
  for (const [, attributes = ''] of html.matchAll(/<img\b((?:"[^"]*"|'[^']*'|[^'">])*)>/gi)) {
    const raw = readAttribute(attributes, 'data-src') || readAttribute(attributes, 'data-original') || readAttribute(attributes, 'src');
    const image = imageUrl(raw, 'page');
    if (!image) continue;
    const number = /\/(\d{3,5})_\d+\.[a-z0-9]+$/i.exec(image.pathname)?.[1];
    if (!number) continue;
    if (!pages.has(Number(number)) && pages.size >= MAX_PAGES_PER_CHAPTER) {
      throw new Error('开心看漫画这一话页数超出完整阅读上限。');
    }
    pages.set(Number(number), image.href);
  }
  return [...pages.entries()].sort(([left], [right]) => left - right).map(([number, src], index) => ({
    index,
    src,
    alt: `第 ${number + 1} 页`,
  }));
}

export async function buildKxManhuaVolumePayload(
  workUrl: string,
  fetchHtml: (url: string) => Promise<string>
): Promise<ComicVolumeDownloadPayload> {
  const workId = parseWorkId(workUrl);
  if (!workId) throw new Error('开心看漫画作品地址无效。');
  const detail = await fetchHtml(workUrl);
  const chapters = parseKxManhuaChapters(detail, workId);
  if (!chapters.length) throw new Error('开心看漫画没有返回完整章节目录。');
  const title = cleanText(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(detail)?.[1] ?? '') ||
    cleanText(/<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(detail)?.[1] ?? '', 200).split('-')[0]?.trim() || '开心看漫画';
  const allChapters: Array<{ chapter: KxManhuaChapterRef; pages: ComicPageRef[] }> = new Array(chapters.length);
  let nextIndex = 0;
  await Promise.all(Array.from({ length: Math.min(6, chapters.length) }, async () => {
    while (true) {
      const index = nextIndex++;
      const chapter = chapters[index];
      if (!chapter) return;
      const url = buildKxManhuaChapterUrl(workId, chapter.id);
      const html = await fetchHtml(url);
      const pages = parseKxManhuaChapterPages(html, url, workId);
      if (!pages.length) throw new Error(`开心看漫画${chapter.title}没有返回完整正文页图。`);
      allChapters[index] = { chapter, pages };
    }
  }));
  return {
    kind: 'lumitalk_comic_volume_v1',
    title,
    layoutHint: 'webtoon',
    chapters: allChapters.reverse().map(({ chapter, pages }, index) => ({
      chapterIndex: index,
      chapterTitle: chapter.title,
      layoutHint: 'webtoon',
      pages,
    })),
  };
}
