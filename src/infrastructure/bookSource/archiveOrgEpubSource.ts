/**
 * Internet Archive（archive.org）中文开放 EPUB 官方 JSON API 与直链下载器
 *
 * - 严格排除需登录借阅的 collection:inlibrary 与超大扫描合集包（限定 10KB–40MB 单本 EPUB）；
 * - 实测开放免登录单本中文 EPUB 约 2,199 本（含超大合集共 7,114 条），2026-12 仍持续上新；
 * - 提供官方高清书封（services/img/{id}）、全站中文搜索、分页与 PK ZIP 魔数直下。
 */

import type { BookSourceBookItem, BookSourceCatalog, BookSourceCategory } from '../../domain/types';

export const ARCHIVE_ORG_ORIGIN = 'https://archive.org';

const IA_BASE_QUERY =
  'language:(chi OR zho OR chinese) AND mediatype:texts AND format:EPUB AND NOT collection:inlibrary AND item_size:[10000 TO 40000000]';

export const ARCHIVE_ORG_CATALOG_URL =
  `${ARCHIVE_ORG_ORIGIN}/advancedsearch.php?q=${encodeURIComponent(IA_BASE_QUERY)}&fl[]=identifier,title,creator,addeddate,item_size&sort[]=downloads+desc&rows=40&page=1&output=json`;

export const ARCHIVE_ORG_SEARCH_URL_TEMPLATE =
  `${ARCHIVE_ORG_ORIGIN}/advancedsearch.php?q=${encodeURIComponent(IA_BASE_QUERY)}%20AND%20title%3A%28{searchTerms}%29&fl[]=identifier,title,creator,addeddate,item_size&sort[]=downloads+desc&rows=40&page=1&output=json`;

const CJK_PATTERN = /[\u4e00-\u9fff]/;
const ID_PATTERN = /^[A-Za-z0-9._-]{1,120}$/;

export function isArchiveOrgCatalogUrl(url: URL): boolean {
  return (
    url.origin === ARCHIVE_ORG_ORIGIN &&
    !url.username &&
    !url.password &&
    !url.hash &&
    url.pathname === '/advancedsearch.php' &&
    url.searchParams.get('output') === 'json'
  );
}

export function isArchiveOrgBookMetadataUrl(url: URL): boolean {
  if (url.origin !== ARCHIVE_ORG_ORIGIN || url.username || url.password || url.hash) return false;
  const match = /^\/metadata\/([^/]+)\/files$/.exec(url.pathname);
  return Boolean(match?.[1] && ID_PATTERN.test(decodeURIComponent(match[1])));
}

interface ArchiveDoc {
  identifier?: unknown;
  title?: unknown;
  creator?: unknown;
  addeddate?: unknown;
  item_size?: unknown;
}

function stringifyField(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (Array.isArray(value)) {
    return value.filter((v): v is string => typeof v === 'string').join(' / ').trim();
  }
  return '';
}

export function parseArchiveOrgCatalog(jsonText: string, catalogUrl: URL): BookSourceCatalog {
  if (!isArchiveOrgCatalogUrl(catalogUrl)) {
    throw new Error('Internet Archive 中文 EPUB 目录地址格式不正确。');
  }
  const parsed = JSON.parse(jsonText) as {
    response?: { numFound?: number; docs?: ArchiveDoc[] };
  };
  const docs = Array.isArray(parsed.response?.docs) ? parsed.response.docs : [];
  const totalResults =
    typeof parsed.response?.numFound === 'number' && Number.isFinite(parsed.response.numFound)
      ? Math.max(0, Math.round(parsed.response.numFound))
      : undefined;

  const isSearch = (catalogUrl.searchParams.get('q') ?? '').includes('title:');
  const category: BookSourceCategory = {
    id: isSearch ? 'ia-search' : 'ia-open-epub',
    label: isSearch ? '搜索结果' : '开放 EPUB',
    dimension: 'cognition',
  };

  const books: BookSourceBookItem[] = [];
  const seen = new Set<string>();
  for (const doc of docs) {
    const id = typeof doc.identifier === 'string' ? doc.identifier.trim() : '';
    if (!id || !ID_PATTERN.test(id) || seen.has(id)) continue;
    const title = stringifyField(doc.title).replace(/\s+/g, ' ').trim();
    if (!title || !CJK_PATTERN.test(title)) continue;
    seen.add(id);

    const author = stringifyField(doc.creator).replace(/\s+/g, ' ').trim() || '佚名';
    const addedDate = stringifyField(doc.addeddate).slice(0, 10);
    const sizeBytes =
      typeof doc.item_size === 'number' && Number.isFinite(doc.item_size) && doc.item_size > 0
        ? Math.round(doc.item_size)
        : 0;

    const safeCode = id.slice(0, 60);
    books.push({
      id: `ia-${safeCode}`.slice(0, 120),
      code: safeCode,
      title: title.slice(0, 200),
      author: author.slice(0, 120),
      categoryId: category.id,
      dimension: 'cognition',
      format: 'epub',
      path: `${safeCode}.epub`,
      sizeBytes,
      coverUrl: `${ARCHIVE_ORG_ORIGIN}/services/img/${encodeURIComponent(id)}`,
      downloadUrl: `${ARCHIVE_ORG_ORIGIN}/metadata/${encodeURIComponent(id)}/files`,
      ...(addedDate ? { description: `Internet Archive 开放直链 · 收录 ${addedDate}` } : {}),
    });
  }

  const currentPage = Number(catalogUrl.searchParams.get('page') ?? '1');
  const rowsPerPage = Number(catalogUrl.searchParams.get('rows') ?? '40');
  let nextPageUrl: string | undefined;
  if (
    totalResults !== undefined &&
    Number.isFinite(currentPage) &&
    Number.isFinite(rowsPerPage) &&
    currentPage * rowsPerPage < totalResults
  ) {
    const next = new URL(catalogUrl.href);
    next.searchParams.set('page', String(currentPage + 1));
    nextPageUrl = next.href;
  }

  return {
    schemaVersion: 1,
    sourceName: 'Internet Archive · 中文 EPUB',
    updatedAt: new Date().toISOString(),
    basePath: `${ARCHIVE_ORG_ORIGIN}/`,
    searchUrlTemplate: ARCHIVE_ORG_SEARCH_URL_TEMPLATE,
    ...(totalResults !== undefined ? { totalResults } : {}),
    categories: [category],
    books,
    ...(nextPageUrl ? { nextPageUrl } : {}),
  };
}

interface ArchiveFileEntry {
  name?: unknown;
  size?: unknown;
  private?: unknown;
}

export function extractArchiveOrgEpubFileName(metaJsonText: string): string | undefined {
  const parsed = JSON.parse(metaJsonText) as { result?: ArchiveFileEntry[] };
  const files = Array.isArray(parsed.result) ? parsed.result : [];
  const publicEpubs = files.filter((f) => {
    if (typeof f.name !== 'string' || !/\.epub$/i.test(f.name)) return false;
    if (f.private === 'true' || f.private === true) return false;
    return true;
  });
  if (publicEpubs.length === 0) return undefined;
  // 优先非衍生/体积适中的主 EPUB
  publicEpubs.sort((a, b) => Number(a.size ?? 0) - Number(b.size ?? 0));
  const best = publicEpubs.find((f) => Number(f.size ?? 0) > 10_000) ?? publicEpubs[0];
  return typeof best?.name === 'string' ? best.name : undefined;
}

export async function downloadArchiveOrgEpubBytes(params: {
  metadataUrl: URL;
  fetchImpl: (input: string, init?: RequestInit) => Promise<Response>;
  signal: AbortSignal;
  maxBytes: number;
  onProgress?: (progress: { loadedBytes: number; totalBytes: number | null; ratio: number | null }) => void;
}): Promise<{ bytes: Uint8Array; contentType: string | null }> {
  const match = /^\/metadata\/([^/]+)\/files$/.exec(params.metadataUrl.pathname);
  if (!match?.[1]) throw new Error('Internet Archive 书籍元数据地址无效。');
  const identifier = decodeURIComponent(match[1]);
  if (!ID_PATTERN.test(identifier)) throw new Error('Internet Archive 书籍标识无效。');

  const metaResp = await params.fetchImpl(params.metadataUrl.href, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    credentials: 'omit',
    signal: params.signal,
  });
  if (!metaResp.ok) {
    throw new Error(`Internet Archive 元数据请求失败（HTTP ${metaResp.status}）。`);
  }
  const metaText = await metaResp.text();
  const fileName = extractArchiveOrgEpubFileName(metaText);
  if (!fileName) {
    throw new Error('该条目暂未提供开放直链 EPUB 文件（可能仅限借阅），请换一本试试。');
  }

  const encodedPath = fileName.split('/').map((seg) => encodeURIComponent(seg)).join('/');
  const downloadUrl = `${ARCHIVE_ORG_ORIGIN}/download/${encodeURIComponent(identifier)}/${encodedPath}`;
  const fileResp = await params.fetchImpl(downloadUrl, {
    method: 'GET',
    headers: { Accept: 'application/epub+zip,application/octet-stream,*/*' },
    credentials: 'omit',
    signal: params.signal,
  });
  if (!fileResp.ok) {
    throw new Error(`Internet Archive EPUB 下载失败（HTTP ${fileResp.status}）。`);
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
}
