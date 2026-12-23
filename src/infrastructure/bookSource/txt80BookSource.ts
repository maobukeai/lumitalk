/**
 * 八零电子书（www.txt80.com）全本 TXT 目录与直链下载器
 *
 * - 零新增依赖，严格校验同源 HTTPS 地址与 TXT 文本内容；
 * - 文学名著（约 1,231 本）+ 军事历史 + 科幻灵异 + 武侠 + 都市 + 言情，全站约 5.3 万本全本 TXT；
 * - 带高清书封、作者、简介、更新日期与文件大小；下载自动 GB18030/UTF-8 转码。
 */

import type { BookSourceBookItem, BookSourceCatalog, BookSourceCategory } from '../../domain/types';
import { decodeNovelHtmlBytes } from './mainlandNovelSources';
import { decodeXmlEntities } from './opdsParser';

export const TXT80_ORIGIN = 'https://www.txt80.com';
export const TXT80_CATALOG_URL = `${TXT80_ORIGIN}/wenxue/`;

const TXT80_SECTION_LABELS: Readonly<Record<string, string>> = {
  wenxue: '文学名著',
  new: '最近更新',
  junshi: '军事历史',
  kehuan: '科幻灵异',
  wuxia: '武侠仙侠',
  dushi: '都市小说',
  xuanhuan: '玄幻奇幻',
  yanqing: '言情小说',
  wangyou: '网游竞技',
  qita: '其他小说',
};

export const TXT80_EXTRA_SECTION_URLS: readonly string[] = [
  `${TXT80_ORIGIN}/new/`,
  `${TXT80_ORIGIN}/junshi/`,
  `${TXT80_ORIGIN}/kehuan/`,
  `${TXT80_ORIGIN}/wuxia/`,
  `${TXT80_ORIGIN}/dushi/`,
];

const TXT80_CATALOG_PATH = /^\/(wenxue|new|junshi|kehuan|wuxia|dushi|xuanhuan|yanqing|wangyou|qita)\/(?:index_(\d{1,5})\.html)?$/;
const TXT80_BOOK_PATH = /^\/(?:[a-z]+)\/(?:\d{4}\/\d{2}\/)?txt(\d{1,8})\.html$/;
const TXT80_DOWN_PAGE_PATH = /^\/down\/txt[a-z0-9]{4,24}\.html$/i;

function cleanText(raw = ''): string {
  return decodeXmlEntities(raw.replace(/<[^>]+>/g, '').replace(/&nbsp;/gi, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function isTxt80Origin(url: URL): boolean {
  return (
    (url.origin === TXT80_ORIGIN || url.origin === 'https://www.txt80.cc' || url.origin === 'https://txt80.com') &&
    !url.username &&
    !url.password &&
    !url.hash
  );
}

function isTxt80FileHost(url: URL): boolean {
  return (
    url.protocol === 'https:' &&
    !url.username &&
    !url.password &&
    !url.hash &&
    /^(?:d\.txt80\.(?:la|com|cc|net))$/i.test(url.hostname) &&
    /\.txt$/i.test(url.pathname)
  );
}

export function isTxt80CatalogUrl(url: URL): boolean {
  return isTxt80Origin(url) && !url.search && TXT80_CATALOG_PATH.test(url.pathname);
}

export function isTxt80BookUrl(url: URL): boolean {
  return isTxt80Origin(url) && !url.search && TXT80_BOOK_PATH.test(url.pathname);
}

function normalizeTxt80PageUrl(raw: string, base: URL): URL | undefined {
  const trimmed = decodeXmlEntities(raw).trim();
  if (!trimmed || /[\\\u0000-\u001f]|(?:^|\/)(?:\.|%2e){1,2}(?=[/?#]|$)/i.test(trimmed)) {
    return undefined;
  }
  try {
    const resolved = new URL(trimmed, base);
    if (!isTxt80Origin(resolved)) return undefined;
    resolved.hostname = 'www.txt80.com';
    return resolved;
  } catch {
    return undefined;
  }
}

export function parseTxt80Catalog(html: string, catalogUrl: URL): BookSourceCatalog {
  if (!isTxt80CatalogUrl(catalogUrl)) {
    throw new Error('八零电子书目录地址格式不正确。');
  }
  const pathMatch = TXT80_CATALOG_PATH.exec(catalogUrl.pathname);
  const slug = pathMatch?.[1] ?? 'wenxue';
  const currentPage = pathMatch?.[2] ? Number(pathMatch[2]) : 1;
  const sectionLabel = TXT80_SECTION_LABELS[slug] ?? '文学名著';

  const defaultCat: BookSourceCategory = {
    id: `txt80-${slug}`,
    label: sectionLabel,
    dimension: slug === 'wenxue' || slug === 'junshi' ? 'cognition' : 'sunshine',
  };
  const categories = new Map<string, BookSourceCategory>([[defaultCat.id, defaultCat]]);
  const books = new Map<string, BookSourceBookItem>();

  const blocks = html.split(/<div\b[^>]*class=["']slist["'][^>]*>/i).slice(1);
  for (const rawBlock of blocks) {
    const block = rawBlock.split(/<\/div>\s*<\/div>/i)[0] ?? rawBlock;
    const hrefMatch = /<h4[^>]*>\s*<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i.exec(block)
      ?? /<a\b[^>]*href=["'](\/[^"']*txt\d+\.html)["'][^>]*>/i.exec(block);
    if (!hrefMatch || !hrefMatch[1]) continue;
    const bookUrl = normalizeTxt80PageUrl(hrefMatch[1], catalogUrl);
    if (!bookUrl || !isTxt80BookUrl(bookUrl)) continue;
    const idMatch = TXT80_BOOK_PATH.exec(bookUrl.pathname);
    if (!idMatch || !idMatch[1]) continue;
    const numericId = idMatch[1];
    const id = `txt80-${numericId}`;
    if (books.has(id)) continue;

    let title = cleanText(hrefMatch[2] ?? '');
    if (!title) {
      const altMatch = /alt=["']([^"']+?)(?:图片)?["']/i.exec(block);
      title = cleanText(altMatch?.[1] ?? '');
    }
    title = title.replace(/^[《「【]+/, '').replace(/[》」】]+$/, '').replace(/(?:全本|全集)?\s*TXT\s*下载$/i, '').replace(/[《》]+/g, '').trim();
    if (!title) continue;

    const authorMatch = /小说作者[：:]\s*(?:<a[^>]*>)?([^<]+)/i.exec(block);
    const author = cleanText(authorMatch?.[1] ?? '') || '佚名';

    const catTextMatch = /小说类别[：:]\s*<a[^>]*>([^<]+)<\/a>/i.exec(block);
    const catLabel = cleanText(catTextMatch?.[1] ?? '') || sectionLabel;
    const categoryId = catLabel === sectionLabel ? defaultCat.id : `txt80-${slug}`;

    const introMatch = /小说简介[：:]<\/b>\s*([\s\S]*?)(?:<span>|<\/p>)/i.exec(block);
    const description = cleanText(introMatch?.[1] ?? '').slice(0, 320);

    const coverMatch = /<img[^>]+src=["'](https?:\/\/[^"']+\.(?:jpg|jpeg|png|webp))["']/i.exec(block);
    const coverUrl = coverMatch?.[1]?.replace(/^http:\/\//i, 'https://');

    const sizeMatch = /小说大小[：:]\s*([\d.]+)\s*(KB|MB)/i.exec(block);
    let sizeBytes = 0;
    if (sizeMatch && sizeMatch[1] && sizeMatch[2]) {
      const n = Number(sizeMatch[1]);
      if (Number.isFinite(n) && n > 0) {
        sizeBytes = Math.round(n * (sizeMatch[2].toUpperCase() === 'MB' ? 1024 * 1024 : 1024));
      }
    }

    books.set(id, {
      id,
      code: numericId,
      title: title.slice(0, 200),
      author: author.slice(0, 120),
      categoryId,
      dimension: defaultCat.dimension,
      format: 'txt',
      path: `${slug}/txt${numericId}.txt`,
      sizeBytes,
      downloadUrl: bookUrl.href,
      ...(coverUrl ? { coverUrl } : {}),
      ...(description ? { description } : {}),
    });
  }

  let nextPageUrl: string | undefined;
  const nextHref = `index_${currentPage + 1}.html`;
  if (html.includes(nextHref)) {
    nextPageUrl = `${TXT80_ORIGIN}/${slug}/${nextHref}`;
  }

  return {
    schemaVersion: 1,
    sourceName: '八零电子书',
    updatedAt: new Date().toISOString(),
    basePath: `${TXT80_ORIGIN}/`,
    categories: [...categories.values()],
    books: [...books.values()],
    ...(nextPageUrl ? { nextPageUrl } : {}),
  };
}

export function extractTxt80DownPageUrl(detailHtml: string, bookUrl: URL): URL | undefined {
  const match = /<a\b[^>]*href=["']([^"']*\/down\/txt[a-z0-9]{4,24}\.html)["']/i.exec(detailHtml);
  if (!match?.[1]) return undefined;
  const resolved = normalizeTxt80PageUrl(match[1], bookUrl);
  if (!resolved || !TXT80_DOWN_PAGE_PATH.test(resolved.pathname)) return undefined;
  return resolved;
}

export function extractTxt80FileUrls(downPageHtml: string): URL[] {
  const urls: URL[] = [];
  const seen = new Set<string>();
  const re = /<a\b[^>]*href=["']\s*([^"']+\.txt)\s*["']/gi;
  for (const match of downPageHtml.matchAll(re)) {
    if (!match[1]) continue;
    const raw = decodeXmlEntities(match[1]).trim();
    try {
      const parsed = new URL(raw);
      if (!isTxt80FileHost(parsed) || seen.has(parsed.href)) continue;
      seen.add(parsed.href);
      urls.push(parsed);
    } catch {
      continue;
    }
  }
  return urls;
}

export async function downloadTxt80Bytes(params: {
  bookUrl: URL;
  fetchImpl: (input: string, init?: RequestInit) => Promise<Response>;
  signal: AbortSignal;
  maxBytes: number;
  onProgress?: (progress: { loadedBytes: number; totalBytes: number | null; ratio: number | null }) => void;
}): Promise<Uint8Array> {
  const normalizedBookUrl = new URL(params.bookUrl.href);
  normalizedBookUrl.hostname = 'www.txt80.com';

  const detailResp = await params.fetchImpl(normalizedBookUrl.href, {
    method: 'GET',
    headers: { Accept: 'text/html,application/xhtml+xml', Referer: `${TXT80_ORIGIN}/` },
    credentials: 'omit',
    signal: params.signal,
  });
  if (!detailResp.ok) {
    throw new Error(`八零电子书详情页请求失败（HTTP ${detailResp.status}）。`);
  }
  const detailBuf = new Uint8Array(await detailResp.arrayBuffer());
  const detailHtml = decodeNovelHtmlBytes(detailBuf, detailResp.headers.get('content-type'));
  const downPageUrl = extractTxt80DownPageUrl(detailHtml, normalizedBookUrl);
  if (!downPageUrl) {
    throw new Error('未在该书页面找到 TXT 下载入口，请换一本试试。');
  }

  const downPageResp = await params.fetchImpl(downPageUrl.href, {
    method: 'GET',
    headers: { Accept: 'text/html,application/xhtml+xml', Referer: normalizedBookUrl.href },
    credentials: 'omit',
    signal: params.signal,
  });
  if (!downPageResp.ok) {
    throw new Error(`八零电子书下载页请求失败（HTTP ${downPageResp.status}）。`);
  }
  const downPageBuf = new Uint8Array(await downPageResp.arrayBuffer());
  const downPageHtml = decodeNovelHtmlBytes(downPageBuf, downPageResp.headers.get('content-type'));
  const fileUrls = extractTxt80FileUrls(downPageHtml);
  if (fileUrls.length === 0) {
    throw new Error('未在下载页找到有效的全本 TXT 文件链接。');
  }

  let lastError: Error | undefined;
  for (const fileUrl of fileUrls) {
    try {
      const fileResp = await params.fetchImpl(fileUrl.href, {
        method: 'GET',
        headers: { Accept: 'text/plain,*/*', Referer: downPageUrl.href },
        credentials: 'omit',
        signal: params.signal,
      });
      if (!fileResp.ok) {
        lastError = new Error(`TXT 文件下载失败（HTTP ${fileResp.status}）。`);
        continue;
      }
      const rawBuf = new Uint8Array(await fileResp.arrayBuffer());
      if (rawBuf.byteLength < 64) {
        lastError = new Error('下载到的 TXT 内容为空或过短。');
        continue;
      }
      if (rawBuf.byteLength > params.maxBytes) {
        throw new Error('书籍体积超出单本下载上限，已拦截下载。');
      }
      // 自动识别 GB18030/GBK/UTF-8，统一转为 UTF-8 保存，彻底避免阅读器乱码
      const decoded = decodeNovelHtmlBytes(rawBuf, fileResp.headers.get('content-type'));
      const utf8Bytes = new TextEncoder().encode(decoded);
      params.onProgress?.({
        loadedBytes: utf8Bytes.byteLength,
        totalBytes: utf8Bytes.byteLength,
        ratio: 1,
      });
      return utf8Bytes;
    } catch (error) {
      if (params.signal.aborted) throw error;
      lastError = error instanceof Error ? error : new Error(String(error));
    }
  }
  throw lastError ?? new Error('八零电子书 TXT 下载失败，请稍后重试。');
}
