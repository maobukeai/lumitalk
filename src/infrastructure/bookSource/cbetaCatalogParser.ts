import type { BookSourceBookItem, BookSourceCatalog, BookSourceCategory } from '../../domain/types';

const ORIGIN = 'https://cbdata.dila.edu.tw';
const SEARCH_PATH = '/stable/search/title';
const DOWNLOAD_ROOT = `${ORIGIN}/stable/download/epub/`;
const WORK_CODE = /^([A-Z]{1,3})\d{3,5}[a-z]?$/;
const SEARCH_PAGE_SIZE = 40;
export const CBETA_BOOK_CATALOG_URL = `${ORIGIN}/stable/download/all-works.json`;
export const CBETA_SEARCH_URL_TEMPLATE = `${ORIGIN}${SEARCH_PATH}?q={searchTerms}&rows=${SEARCH_PAGE_SIZE}`;
const SEARCH_TEMPLATE = CBETA_SEARCH_URL_TEMPLATE;
const COLLECTIONS: Readonly<Record<string, string>> = { T: '大正藏', X: '卍续藏', A: '赵城金藏' };

export function isCbetaBookCatalogUrl(url: URL): boolean {
  if (url.href === CBETA_BOOK_CATALOG_URL) return true;
  if (url.origin !== ORIGIN || url.username || url.password || url.hash || url.pathname !== SEARCH_PATH) return false;
  const query = url.searchParams.get('q') ?? '';
  if (!query.trim() || query.length > 100 || /[\u0000-\u001f\u007f]/.test(query)) return false;
  for (const [key, value] of url.searchParams) {
    if (url.searchParams.getAll(key).length !== 1) return false;
    if (key === 'q') continue;
    if (key === 'rows' && /^([1-9]|[1-3][0-9]|40)$/.test(value)) continue;
    if (key === 'start' && /^(0|[1-9]\d{0,4})$/.test(value)) continue;
    return false;
  }
  return true;
}

export function parseCbetaBookCatalog(input: unknown, url: URL): BookSourceCatalog {
  const error = 'CBETA 未返回可识别的佛典目录。';
  if (!isCbetaBookCatalogUrl(url)) throw new Error(error);
  const isSearch = url.pathname === SEARCH_PATH;
  const result = input as { results?: unknown; num_found?: unknown } | null;
  const entries = isSearch ? result?.results : input;
  if (!Array.isArray(entries) || entries.length > 50_000) throw new Error(error);
  const seen = new Set<string>();
  const categories = new Map<string, BookSourceCategory>();
  const books: BookSourceBookItem[] = [];
  for (const row of entries) {
    if (!row || typeof row.work !== 'string') continue;
    const work = row.work as string;
    const collection = work.match(WORK_CODE)?.[1];
    const rawTitle = isSearch ? row.content : row.title;
    const title = typeof rawTitle === 'string' ? rawTitle.trim().slice(0, 200) : '';
    if (!collection || !title || seen.has(work)) continue;
    const volumes = isSearch ? row.juan : Array.isArray(row.juans) ? row.juans.length : null;
    if (!Number.isSafeInteger(volumes) || volumes < 1) continue;
    seen.add(work);
    const categoryId = `cbeta-${collection.toLowerCase()}`;
    categories.set(categoryId, { id: categoryId, label: COLLECTIONS[collection] ?? `${collection} 藏经`, dimension: 'cognition' });
    const author = typeof row.byline === 'string' ? row.byline.trim().slice(0, 160) : '';
    books.push({
      id: `cbeta-${work}`, code: work, title, author: author || '佚名', categoryId, dimension: 'cognition',
      description: `经号 ${work} · 全 ${volumes} 卷`, format: 'epub', path: `${collection}/${work}.epub`, sizeBytes: 0,
      downloadUrl: `${DOWNLOAD_ROOT}${collection}/${work}.epub`,
    });
  }
  const total = isSearch ? result?.num_found : books.length;
  const totalResults = typeof total === 'number' && Number.isSafeInteger(total) && total >= 0 ? total : undefined;
  if (!isSearch && !books.length) throw new Error(error);
  const next = new URL(url);
  const nextStart = Number(url.searchParams.get('start') ?? 0) + entries.length;
  const hasMore = isSearch && entries.length > 0 && totalResults !== undefined && nextStart < totalResults;
  if (hasMore) next.searchParams.set('start', String(nextStart));
  return {
    schemaVersion: 1, sourceName: 'CBETA 中文电子佛典', updatedAt: new Date().toISOString(), basePath: DOWNLOAD_ROOT,
    categories: [...categories.values()], books, searchUrlTemplate: SEARCH_TEMPLATE,
    ...(totalResults !== undefined ? { totalResults } : {}),
    ...(hasMore ? { nextPageUrl: next.href } : {}),
  };
}
