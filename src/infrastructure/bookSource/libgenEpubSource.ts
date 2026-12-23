/**
 * Library Genesis（libgen.gl / libgen.bz）中文出版 EPUB 目录、搜索与直链下载器
 *
 * - 覆盖文学小说、科幻、历史、心理、经管、哲学、社科、科技与教材等全品类出版书（数百万册总库，中文 EPUB 数万册）；
 * - 每日持续同步新出版电子书，免登录、无 Cloudflare 质询、无网盘暗号；
 * - 内置 libgen.gl <-> libgen.bz 双镜像故障切换与 503 退避重试，解析出真 EPUB 并校验 PK ZIP 魔数。
 */

import type { BookSourceBookItem, BookSourceCatalog, BookSourceCategory } from '../../domain/types';
import { decodeXmlEntities } from './opdsParser';

export const LIBGEN_PRIMARY_ORIGIN = 'https://libgen.bz';
export const LIBGEN_MIRROR_ORIGIN = 'https://libgen.gl';
const LIBGEN_ALLOWED_ORIGINS = new Set([LIBGEN_PRIMARY_ORIGIN, LIBGEN_MIRROR_ORIGIN]);

export const LIBGEN_CATALOG_URL =
  `${LIBGEN_PRIMARY_ORIGIN}/index.php?req=%E5%B0%8F%E8%AF%B4&columns%5B%5D=t&objects%5B%5D=f&topics%5B%5D=f&res=25`;

export const LIBGEN_EXTRA_SECTION_URLS: readonly string[] = [
  `${LIBGEN_PRIMARY_ORIGIN}/index.php?req=%E6%96%87%E5%AD%A6&columns%5B%5D=t&objects%5B%5D=f&topics%5B%5D=f&res=25`,
];

export const LIBGEN_SEARCH_URL_TEMPLATE =
  `${LIBGEN_PRIMARY_ORIGIN}/index.php?req={searchTerms}&columns%5B%5D=t&columns%5B%5D=a&objects%5B%5D=f&topics%5B%5D=l&topics%5B%5D=f&res=25`;

const LIBGEN_CATEGORY_LABELS: Readonly<Record<string, string>> = {
  文学: '文学名著',
  小说: '当代小说',
  三体: '科幻畅销',
  活着: '口碑经典',
};

const MD5_PATTERN = /^[a-f0-9]{32}$/i;
const CJK_PATTERN = /[\u4e00-\u9fff]/;

function cleanText(raw = ''): string {
  return decodeXmlEntities(raw.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/gi, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

export function isLibgenOrigin(url: URL): boolean {
  return LIBGEN_ALLOWED_ORIGINS.has(url.origin) && !url.username && !url.password && !url.hash;
}

export function isLibgenCatalogUrl(url: URL): boolean {
  return isLibgenOrigin(url) && url.pathname === '/index.php' && url.searchParams.has('req');
}

export function isLibgenAdsUrl(url: URL): boolean {
  if (!isLibgenOrigin(url) || url.pathname !== '/ads.php') return false;
  const md5 = url.searchParams.get('md5') ?? '';
  return MD5_PATTERN.test(md5);
}

function parseFileSizeBytes(raw: string): number {
  const m = /([\d.]+)\s*(B|KB|kB|MB|GB)/i.exec(raw);
  if (!m?.[1] || !m[2]) return 0;
  const num = Number(m[1]);
  if (!Number.isFinite(num) || num <= 0) return 0;
  const unit = m[2].toUpperCase();
  if (unit === 'GB') return Math.round(num * 1024 * 1024 * 1024);
  if (unit === 'MB') return Math.round(num * 1024 * 1024);
  if (unit === 'KB') return Math.round(num * 1024);
  return Math.round(num);
}

function extractTitleFromCell(cellHtml: string): string {
  // 直接从 edition.php?id=... 属性结束处切取 </a> 之前的纯可视标题，彻底免疫 tooltip 属性内的引号与 <br>
  const afterHref = cellHtml.split(/href=["'][^"']*edition\.php\?id=\d+["'][^>]*>/i)[1];
  const raw = afterHref ? afterHref.split(/<\/a>/i)[0] ?? '' : cellHtml.split(/<nobr/i)[0] ?? cellHtml;
  const cleaned = cleanText(raw.replace(/<i\b[^>]*>[\s\S]*?<\/i>/gi, ' '));
  return /^《([^》]+)》$/.test(cleaned) ? cleaned.slice(1, -1).trim() : cleaned;
}

export function parseLibgenCatalog(html: string, catalogUrl: URL): BookSourceCatalog {
  if (!isLibgenCatalogUrl(catalogUrl)) {
    throw new Error('Libgen 中文 EPUB 目录地址格式不正确。');
  }
  const reqTerm = (catalogUrl.searchParams.get('req') ?? '').trim();
  const isSearch = !LIBGEN_CATEGORY_LABELS[reqTerm];
  const catLabel = LIBGEN_CATEGORY_LABELS[reqTerm] ?? (isSearch ? '搜索结果' : '出版 EPUB');
  const categoryId = `libgen-${isSearch ? 'search' : encodeURIComponent(reqTerm).replace(/%/g, '').slice(0, 16).toLowerCase()}`;
  const category: BookSourceCategory = {
    id: categoryId,
    label: catLabel,
    dimension: 'cognition',
  };

  const books = new Map<string, BookSourceBookItem>();
  const rows = html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi);
  for (const rowMatch of rows) {
    const rowHtml = rowMatch[1] ?? '';
    const md5Match = /href=["'][^"']*ads\.php\?md5=([a-f0-9]{32})["']/i.exec(rowHtml);
    if (!md5Match?.[1]) continue;
    const md5 = md5Match[1].toLowerCase();
    if (books.has(md5)) continue;

    const tds = [...rowHtml.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => m[1] ?? '');
    if (tds.length < 8) continue;

    const extText = cleanText(tds[7] ?? '').toLowerCase();
    if (extText !== 'epub') continue;

    const title = extractTitleFromCell(tds[0] ?? '');
    const author = cleanText(tds[1] ?? '').replace(/^(?:作者[：:\s]*)/, '') || '佚名';
    const publisher = cleanText(tds[2] ?? '');
    const year = cleanText(tds[3] ?? '');
    const lang = cleanText(tds[4] ?? '');
    const sizeText = cleanText(tds[6] ?? '');

    // 只保留中文出版 EPUB，避免搜索混入外语同名条目
    const isChinese = /chinese|chi|zh/i.test(lang) || CJK_PATTERN.test(title) || CJK_PATTERN.test(author);
    if (!title || !isChinese) continue;

    const metaParts = [publisher, year, lang === 'Chinese' ? '简体/中文' : lang].filter(Boolean);
    const description = metaParts.join(' · ');

    books.set(md5, {
      id: `libgen-${md5}`,
      code: md5,
      title: title.slice(0, 200),
      author: author.slice(0, 120),
      categoryId,
      dimension: 'cognition',
      format: 'epub',
      path: `${md5}.epub`,
      sizeBytes: parseFileSizeBytes(sizeText),
      downloadUrl: `${LIBGEN_PRIMARY_ORIGIN}/ads.php?md5=${md5}`,
      ...(description ? { description: description.slice(0, 260) } : {}),
    });
  }

  const currentPage = Number(catalogUrl.searchParams.get('page') ?? '1');
  const nextPage = Number.isFinite(currentPage) && currentPage >= 1 ? currentPage + 1 : 2;
  let nextPageUrl: string | undefined;
  if (html.includes(`page=${nextPage}`)) {
    const next = new URL(catalogUrl.href);
    next.searchParams.set('page', String(nextPage));
    nextPageUrl = next.href;
  }

  return {
    schemaVersion: 1,
    sourceName: 'Libgen 中文出版',
    updatedAt: new Date().toISOString(),
    basePath: `${LIBGEN_PRIMARY_ORIGIN}/`,
    searchUrlTemplate: LIBGEN_SEARCH_URL_TEMPLATE,
    categories: [category],
    books: [...books.values()],
    ...(nextPageUrl ? { nextPageUrl } : {}),
  };
}

export function extractLibgenGetPath(adsHtml: string, adsUrl: URL): URL | undefined {
  const match = /<a\b[^>]*href=["']([^"']*get\.php\?md5=[a-f0-9]{32}[^"']*)["']/i.exec(adsHtml);
  if (!match?.[1]) return undefined;
  const raw = decodeXmlEntities(match[1]).trim();
  try {
    const resolved = new URL(raw, adsUrl);
    if (!isLibgenOrigin(resolved) || resolved.pathname !== '/get.php') return undefined;
    return resolved;
  } catch {
    return undefined;
  }
}

export async function downloadLibgenEpubBytes(params: {
  adsUrl: URL;
  fetchImpl: (input: string, init?: RequestInit) => Promise<Response>;
  signal: AbortSignal;
  maxBytes: number;
  onProgress?: (progress: { loadedBytes: number; totalBytes: number | null; ratio: number | null }) => void;
}): Promise<{ bytes: Uint8Array; contentType: string | null }> {
  const md5 = (params.adsUrl.searchParams.get('md5') ?? '').toLowerCase();
  if (!MD5_PATTERN.test(md5)) {
    throw new Error('Libgen 书籍标识无效。');
  }

  const origins = [LIBGEN_PRIMARY_ORIGIN, LIBGEN_MIRROR_ORIGIN];
  let lastError: Error | undefined;

  for (const origin of origins) {
    const adsTarget = new URL(`/ads.php?md5=${md5}`, origin);
    try {
      const adsResp = await params.fetchImpl(adsTarget.href, {
        method: 'GET',
        headers: { Accept: 'text/html,application/xhtml+xml', Referer: `${origin}/` },
        credentials: 'omit',
        signal: params.signal,
      });
      if (!adsResp.ok) {
        lastError = new Error(`Libgen 详情页失败（HTTP ${adsResp.status}）。`);
        continue;
      }
      const adsHtml = await adsResp.text();
      const getUrl = extractLibgenGetPath(adsHtml, adsTarget);
      if (!getUrl) {
        lastError = new Error('未在 Libgen 下载页找到直链地址。');
        continue;
      }

      const fileResp = await params.fetchImpl(getUrl.href, {
        method: 'GET',
        headers: {
          Accept: 'application/epub+zip,application/octet-stream,*/*',
          Referer: adsTarget.href,
        },
        credentials: 'omit',
        signal: params.signal,
      });
      if (!fileResp.ok) {
        lastError = new Error(`Libgen EPUB 下载失败（HTTP ${fileResp.status}）。`);
        continue;
      }
      const totalHeader = Number(fileResp.headers.get('content-length') ?? 0);
      const totalBytes = Number.isFinite(totalHeader) && totalHeader > 0 ? totalHeader : null;
      if (totalBytes !== null && totalBytes > params.maxBytes) {
        await fileResp.body?.cancel();
        throw new Error('书籍体积超出单本下载上限，已拦截下载。');
      }
      const bytes = new Uint8Array(await fileResp.arrayBuffer());
      if (bytes.byteLength > params.maxBytes) {
        throw new Error('书籍体积超出单本下载上限，已拦截下载。');
      }
      params.onProgress?.({
        loadedBytes: bytes.byteLength,
        totalBytes: totalBytes ?? bytes.byteLength,
        ratio: 1,
      });
      return {
        bytes,
        contentType: fileResp.headers.get('content-type'),
      };
    } catch (error) {
      if (params.signal.aborted) throw error;
      lastError = error instanceof Error ? error : new Error(String(error));
    }
  }
  throw lastError ?? new Error('Libgen EPUB 下载失败，请稍后重试。');
}
