/**
 * HentaiClap（hentaiclap.com）成人同人/漫画源适配器（含 SM / 调教等标签搜索）
 *
 * 特点：
 * - `/language/chinese/?page=1` 实测共约 542 部（22 页 × 25），每日活跃更新；
 * - 语言结构诚实说明：该分区混有中文汉化/原创及部分英译/日标条目（实测首页 8/25、次页 16/25 为 CJK 标题）；
 * - 支持全站远程搜索 `/search/?key={searchTerms}`（注意参数名为 `key`），实测可检索「调教」「奴隶」「bondage」「bdsm」；
 * - 每本画册按单话（`完整本子`）呈现；`/read/{gid}/1/` 单次请求即可解析 `g_th` JSON 获知全部页图格式与宽高，
 *   图片 CDN（`m*.hentaiclap.com`）实测无 Referer 直连 `200`（WebP/JPEG/PNG/GIF）。
 */

import type { ComicPageRef } from '../../components/reader/comicManifest';
import type { BookSourceBookItem, BookSourceCatalog } from '../../domain/types';
import { decodeXmlEntities } from './opdsParser';

export const HENTAICLAP_ORIGIN = 'https://hentaiclap.com';
export const HENTAICLAP_CATALOG_URL = `${HENTAICLAP_ORIGIN}/language/chinese/?page=1`;
export const HENTAICLAP_SEARCH_URL_TEMPLATE = `${HENTAICLAP_ORIGIN}/search/?key={searchTerms}`;

const CATEGORY = { id: 'hentaiclap-adult-sm', label: '成人 18+', dimension: 'charm' } as const;
const GALLERY_PATH = /^\/gallery\/(\d{1,12})\/?$/;
const READ_PATH = /^\/read\/(\d{1,12})\/1\/?$/;
const MAX_PAGES = 600;
const EXT_MAP: Record<string, string> = {
  w: 'webp',
  j: 'jpg',
  p: 'png',
  g: 'gif',
};

export interface HentaiclapChapterRef {
  id: string;
  title: string;
  chapterNumber?: string;
}

function readAttr(tag: string, name: string): string | undefined {
  const match = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(tag);
  const value = match?.[1] ?? match?.[2];
  return value === undefined ? undefined : decodeXmlEntities(value).trim();
}

function cleanText(raw: string, limit = 200): string {
  return decodeXmlEntities(decodeXmlEntities(raw.replace(/<[^>]*>/g, ' ')))
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, limit);
}

/** Normalize and allowlist HentaiClap cover / page image URLs (`m*.hentaiclap.com`). */
export function normalizeHentaiclapImageUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('data:')) return undefined;
  try {
    const parsed = new URL(trimmed, HENTAICLAP_ORIGIN);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return undefined;
    if (!/^(?:m\d+\.)?hentaiclap\.com$/i.test(parsed.hostname)) return undefined;
    if (!/^\/\d+\/[a-z0-9]+\//i.test(parsed.pathname)) return undefined;
    return parsed.href;
  } catch {
    return undefined;
  }
}

export function isHentaiclapCatalogUrl(url: URL): boolean {
  if (url.origin !== HENTAICLAP_ORIGIN || url.username || url.password || url.hash) return false;
  if (url.pathname === '/language/chinese' || url.pathname === '/language/chinese/') {
    const page = url.searchParams.get('page');
    return page === null || /^[1-9]\d{0,3}$/.test(page);
  }
  if (url.pathname === '/search' || url.pathname === '/search/') {
    const key = url.searchParams.get('key');
    const page = url.searchParams.get('page');
    if (!key?.trim() || key.length > 200) return false;
    return page === null || /^[1-9]\d{0,3}$/.test(page);
  }
  return false;
}

export function isHentaiclapPublicPageUrl(url: URL): boolean {
  if (isHentaiclapCatalogUrl(url)) return true;
  if (url.origin !== HENTAICLAP_ORIGIN || url.username || url.password || url.hash || url.search) return false;
  return GALLERY_PATH.test(url.pathname) || READ_PATH.test(url.pathname);
}

export function isHentaiclapImageUrl(url: URL): boolean {
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) return false;
  if (!/^m\d+\.hentaiclap\.com$/i.test(url.hostname)) return false;
  return /^\/\d+\/[a-z0-9]+\/(?:cover|thumb|\d+)\.(?:webp|jpe?g|png|gif)$/i.test(url.pathname);
}

export function buildHentaiclapWorkUrl(workId: string): string {
  if (!/^\d{1,12}$/.test(workId)) throw new Error('HentaiClap 作品编号无效。');
  return `${HENTAICLAP_ORIGIN}/gallery/${workId}/`;
}

export function buildHentaiclapReaderUrl(workId: string): string {
  if (!/^\d{1,12}$/.test(workId)) throw new Error('HentaiClap 阅读地址编号无效。');
  return `${HENTAICLAP_ORIGIN}/read/${workId}/1/`;
}

export function resolveHentaiclapWorkId(
  catalogUrl: string,
  book: Pick<BookSourceBookItem, 'downloadUrl' | 'code'>
): string | null {
  try {
    const catalog = new URL(catalogUrl);
    if (!isHentaiclapCatalogUrl(catalog)) return null;
    if (book.downloadUrl) {
      const target = new URL(book.downloadUrl);
      if (target.origin === HENTAICLAP_ORIGIN && !target.search) {
        const id = GALLERY_PATH.exec(target.pathname)?.[1];
        if (id) return id;
      }
    }
    return /^\d{1,12}$/.test(book.code ?? '') ? book.code : null;
  } catch {
    return null;
  }
}

export function parseHentaiclapCatalog(html: string, requestedUrl: URL): BookSourceCatalog {
  if (!isHentaiclapCatalogUrl(requestedUrl)) throw new Error('HentaiClap 公开目录地址无效。');
  const isSearch = requestedUrl.pathname.startsWith('/search');
  const books = new Map<string, BookSourceBookItem>();

  // Match each gallery title link `<a href="/gallery/{id}/"><h2>...</h2></a>` and look backwards for its thumb image.
  for (const match of html.matchAll(/<a\b[^>]*href=["']\/gallery\/(\d{1,12})\/?["'][^>]*>\s*<h2[^>]*>([\s\S]*?)<\/h2>\s*<\/a>/gi)) {
    const id = match[1];
    if (!id || books.has(id)) continue;
    const title = cleanText(match[2] ?? '', 180);
    if (!title) continue;

    const matchIndex = match.index ?? 0;
    const prevBlock = html.slice(Math.max(0, matchIndex - 900), matchIndex);
    const galleryAnchor = prevBlock.lastIndexOf(`/gallery/${id}/`);
    const cardScope = galleryAnchor >= 0 ? prevBlock.slice(galleryAnchor) : prevBlock;
    const imgMatch = /<img\b((?:"[^"]*"|'[^']*'|[^'">])*)>/i.exec(cardScope);
    const rawCover = imgMatch
      ? readAttr(imgMatch[1] ?? '', 'data-src') ?? readAttr(imgMatch[1] ?? '', 'src')
      : undefined;
    const coverUrl = normalizeHentaiclapImageUrl(rawCover);

    const pageCountMatch = /class=["'][^"']*\bg_t\b[^"']*["'][^>]*>\s*(\d{1,4})\s*</i.exec(
      html.slice(Math.max(0, matchIndex - 1100), matchIndex)
    );
    const pageCount = pageCountMatch?.[1];

    books.set(id, {
      id: `hentaiclap-${id}`,
      code: id.slice(0, 60),
      title,
      author: '',
      ...(pageCount ? { description: `共 ${pageCount} 页 · 在线直读` } : {}),
      categoryId: CATEGORY.id,
      dimension: CATEGORY.dimension,
      format: 'comic',
      path: `hentaiclap/${id}.comic.json`,
      sizeBytes: 0,
      ...(coverUrl ? { coverUrl } : {}),
      downloadUrl: buildHentaiclapWorkUrl(id),
      comicReadingHint: 'manga_rtl',
      comicLanguageTag: 'zh',
    });
  }

  if (!books.size && !isSearch) {
    throw new Error('HentaiClap 未返回可读的成人画册目录。');
  }

  const page = Math.max(1, Number(requestedUrl.searchParams.get('page') ?? 1));
  const pageNumbers = [...html.matchAll(/[?&](?:amp;)?page=(\d+)/gi)]
    .map((m) => Number(m[1]))
    .filter((n) => Number.isFinite(n) && n > 0);
  const resultsMatch = /([\d,]+)\s*results?/i.exec(html);
  const totalResults = resultsMatch ? Number(resultsMatch[1]!.replace(/,/g, '')) : 0;
  const estimatedMaxPage = totalResults > 0 ? Math.ceil(totalResults / 25) : 0;
  const maxPage = Math.max(page, estimatedMaxPage, ...(pageNumbers.length ? pageNumbers : [page]));

  let nextPageUrl: string | undefined;
  if (page < maxPage && (books.size >= 20 || pageNumbers.some((n) => n > page))) {
    const next = new URL(requestedUrl.href);
    next.searchParams.set('page', String(page + 1));
    nextPageUrl = next.href;
  }

  return {
    schemaVersion: 1,
    protocol: 'hentaiclap_html',
    sourceName: 'HentaiClap 18+ SM/调教',
    updatedAt: new Date().toISOString(),
    basePath: './',
    categories: [CATEGORY],
    books: [...books.values()],
    searchUrlTemplate: HENTAICLAP_SEARCH_URL_TEMPLATE,
    ...(nextPageUrl ? { nextPageUrl } : {}),
  };
}

/** Each gallery is a single readable volume; page count is extracted when available. */
export function parseHentaiclapGalleryChapters(html: string, workId: string): HentaiclapChapterRef[] {
  if (!/^\d{1,12}$/.test(workId)) throw new Error('HentaiClap 作品编号无效。');
  const pages = /Pages\s*:?\s*(\d{1,4})/i.exec(html)?.[1] ?? /(\d{1,4})\s*pages/i.exec(html)?.[1];
  return [
    {
      id: workId,
      title: pages ? `完整本子（共 ${pages} 页）` : '完整本子（在线直读）',
      chapterNumber: '1',
    },
  ];
}

export function parseHentaiclapReaderPages(html: string): ComicPageRef[] {
  const baseMatch = /(https:\/\/m\d+\.hentaiclap\.com\/\d+\/[a-z0-9]+\/)\d+\.(?:webp|jpe?g|png|gif)/i.exec(html);
  const baseUrl = baseMatch?.[1];
  if (!baseUrl) {
    throw new Error('HentaiClap 未找到可读取的图床基址。');
  }

  const gthMatch = /g_th\s*=\s*\$\.parseJSON\(\s*'([^']+)'\s*\)|g_th\s*=\s*(\{[\s\S]*?\})\s*;/i.exec(html);
  const rawJson = gthMatch?.[1] ?? gthMatch?.[2];
  if (!rawJson) {
    throw new Error('HentaiClap 未找到页图索引（g_th）。');
  }

  let table: Record<string, string>;
  try {
    table = JSON.parse(rawJson) as Record<string, string>;
  } catch {
    throw new Error('HentaiClap 页图索引解析失败。');
  }

  const keys = Object.keys(table)
    .filter((k) => /^\d+$/.test(k))
    .sort((a, b) => Number(a) - Number(b))
    .slice(0, MAX_PAGES);

  const pages: ComicPageRef[] = [];
  for (const key of keys) {
    const spec = String(table[key] ?? '').split(',');
    const ext = EXT_MAP[spec[0]?.trim().toLowerCase() ?? ''];
    if (!ext) continue;
    const src = normalizeHentaiclapImageUrl(`${baseUrl}${key}.${ext}`);
    if (!src) continue;
    const width = Number(spec[1]);
    const height = Number(spec[2]);
    pages.push({
      index: pages.length,
      src,
      ...(Number.isFinite(width) && width > 0 ? { width: Math.round(width) } : {}),
      ...(Number.isFinite(height) && height > 0 ? { height: Math.round(height) } : {}),
    });
  }

  if (!pages.length) {
    throw new Error('HentaiClap 未返回有效正文页图。');
  }
  return pages;
}
