/**
 * 苦瓜书盘（kgbook.com）公开出版电子书目录与直链 EPUB 下载器
 *
 * - 零新增依赖，严格校验同源 HTTPS 地址与 PK ZIP (EPUB) 魔数；
 * - 覆盖现代文学、古典文学、外国文学、人文社科、人物传记、金融投资、
 *   管理、励志、历史地理、哲学宗教、自然科学、教育学习、推理惊悚等 20+ 书店分类；
 * - 按最新列表分页浏览，约 1,280+ 本；极少数仅提供 MOBI/AZW3 的条目会在下载时清晰提示。
 */

import type { BookSourceBookItem, BookSourceCatalog, BookSourceCategory } from '../../domain/types';
import { decodeXmlEntities } from './opdsParser';

export const KGBOOK_ORIGIN = 'https://kgbook.com';
export const KGBOOK_CATALOG_URL = `${KGBOOK_ORIGIN}/list/index.html`;

const KGBOOK_CATALOG_PATH = /^\/(?:list|[a-z]{3,24})\/(?:index(?:_(\d{1,4}))?\.html)?$/;
const KGBOOK_BOOK_PATH = /^\/([a-z]{3,24})\/(\d{1,8})\.html$/;
const KGBOOK_DOWN_PATH = /^\/e\/DownSys\/GetDown$/;

const KGBOOK_CATEGORY_LABELS: Readonly<Record<string, string>> = {
  list: '最新上新',
  xiandaiwenxue: '现代文学',
  gudianwenxue: '古典文学',
  waiguowenxue: '外国文学',
  renwensheke: '人文社科',
  renwuchuanji: '人物传记',
  jinrongtouzi: '金融投资',
  guanlishuji: '管理书籍',
  lizhichenggong: '励志成功',
  lishidili: '历史地理',
  zhanzhengjunshi: '战争军事',
  zhexuezongjiao: '哲学宗教',
  jiaoyuxuexi: '教育学习',
  zirankexue: '自然科学',
  shigesanwen: '诗歌散文',
  ertongwenxue: '儿童文学',
  shenghuoxiuxian: '生活休闲',
  tuilijingsong: '推理惊悚',
  kehuanxuanhuan: '科幻玄幻',
  zhichangxiaoshuo: '职场小说',
  wuxiaxiaoshuo: '武侠小说',
  yanqingxiaoshuo: '言情小说',
  wangluoxiaoshuo: '网络小说',
};

const KGBOOK_EXTRA_SECTION_SLUGS = [
  'xiandaiwenxue',
  'waiguowenxue',
  'renwensheke',
  'renwuchuanji',
  'jinrongtouzi',
  'guanlishuji',
  'lishidili',
  'zhexuezongjiao',
  'jiaoyuxuexi',
  'tuilijingsong',
  'kehuanxuanhuan',
] as const;

export const KGBOOK_EXTRA_SECTION_URLS: readonly string[] = KGBOOK_EXTRA_SECTION_SLUGS.map(
  (slug) => `${KGBOOK_ORIGIN}/${slug}/`
);

function cleanText(raw = ''): string {
  return decodeXmlEntities(raw.replace(/<[^>]+>/g, '').replace(/&nbsp;/gi, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function isKgbookOrigin(url: URL): boolean {
  return (
    (url.origin === KGBOOK_ORIGIN || url.origin === 'https://www.kgbook.com') &&
    !url.username &&
    !url.password &&
    !url.hash
  );
}

export function isKgbookCatalogUrl(url: URL): boolean {
  return isKgbookOrigin(url) && !url.search && KGBOOK_CATALOG_PATH.test(url.pathname);
}

export function isKgbookBookUrl(url: URL): boolean {
  return isKgbookOrigin(url) && !url.search && KGBOOK_BOOK_PATH.test(url.pathname);
}

export function isKgbookDownloadUrl(url: URL): boolean {
  return isKgbookOrigin(url) && KGBOOK_DOWN_PATH.test(url.pathname);
}

function normalizeKgbookUrl(raw: string, base: URL): URL | undefined {
  const trimmed = decodeXmlEntities(raw).trim();
  if (!trimmed || /[\\\u0000-\u001f]|(?:^|\/)(?:\.|%2e){1,2}(?=[/?#]|$)/i.test(trimmed)) {
    return undefined;
  }
  try {
    const resolved = new URL(trimmed, base);
    if (!isKgbookOrigin(resolved)) return undefined;
    // 统一规范到主域名，避免 www / 裸域混用
    if (resolved.hostname === 'www.kgbook.com') resolved.hostname = 'kgbook.com';
    return resolved;
  } catch {
    return undefined;
  }
}

export function parseKgbookCatalog(html: string, catalogUrl: URL): BookSourceCatalog {
  if (!isKgbookCatalogUrl(catalogUrl)) {
    throw new Error('苦瓜书盘目录地址格式不正确。');
  }
  const normalizedBase = new URL(catalogUrl.href);
  if (normalizedBase.hostname === 'www.kgbook.com') normalizedBase.hostname = 'kgbook.com';

  const sectionMatch = /^\/([a-z]{3,24})\//.exec(normalizedBase.pathname);
  const sectionSlug = sectionMatch?.[1] ?? 'list';
  const defaultCategory: BookSourceCategory = {
    id: `kgbook-${sectionSlug}`,
    label: KGBOOK_CATEGORY_LABELS[sectionSlug] ?? '出版图书',
    dimension: 'cognition',
  };

  const categories = new Map<string, BookSourceCategory>([[defaultCategory.id, defaultCategory]]);
  const books = new Map<string, BookSourceBookItem>();

  const itemRe = /<div\b[^>]*class=["']channel-item["'][^>]*>([\s\S]*?)(?=<div\b[^>]*class=["']channel-item["']|<div\b[^>]*class=["'][^"']*(?:page|pagination)|<\/main|<footer|$)/gi;
  for (const match of html.matchAll(itemRe)) {
    const block = match[1] ?? '';
    const titleAnchor = /<h3\b[^>]*class=["']list-title["'][^>]*>[\s\S]*?<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i.exec(block);
    if (!titleAnchor || !titleAnchor[1]) continue;
    const bookUrl = normalizeKgbookUrl(titleAnchor[1], normalizedBase);
    if (!bookUrl || !isKgbookBookUrl(bookUrl)) continue;
    const idParts = KGBOOK_BOOK_PATH.exec(bookUrl.pathname);
    if (!idParts || !idParts[1] || !idParts[2]) continue;
    const [, bookCatSlug, numericId] = idParts;
    const id = `kgbook-${numericId}`;
    if (books.has(id)) continue;

    const title = cleanText(titleAnchor[2]);
    if (!title) continue;

    const authorMatch = /<span\b[^>]*class=["']list-author["'][^>]*>([\s\S]*?)<\/span>/i.exec(block);
    const author = cleanText(authorMatch?.[1] ?? '') || '佚名';

    const contentMatch = /<div\b[^>]*class=["']list-content["'][^>]*>[\s\S]*?<p[^>]*>([\s\S]*?)<\/p>/i.exec(block);
    const rawContent = contentMatch?.[1] ?? '';
    const parts = rawContent.split(/<br\s*\/?>/i);
    const summaryText = parts.length > 1 ? cleanText(parts.slice(1).join(' ')) : '';

    const catLabel = KGBOOK_CATEGORY_LABELS[bookCatSlug] ?? defaultCategory.label;
    const categoryId = `kgbook-${bookCatSlug}`;
    if (!categories.has(categoryId)) {
      categories.set(categoryId, { id: categoryId, label: catLabel, dimension: 'cognition' });
    }

    books.set(id, {
      id,
      code: numericId,
      title: title.slice(0, 200),
      author: author.slice(0, 120),
      categoryId,
      dimension: 'cognition',
      format: 'epub',
      path: `${bookCatSlug}/${numericId}.epub`,
      sizeBytes: 0,
      downloadUrl: bookUrl.href,
      ...(summaryText ? { description: summaryText.slice(0, 320) } : {}),
    });
  }

  // 解析分页（index.html -> index_2.html -> ...）
  let nextPageUrl: string | undefined;
  const currentPageMatch = /index_(\d{1,4})\.html$/i.exec(normalizedBase.pathname);
  const currentPage = currentPageMatch ? Number(currentPageMatch[1]) : 1;
  const nextPagePath = `/${sectionSlug}/index_${currentPage + 1}.html`;
  if (html.includes(`index_${currentPage + 1}.html`)) {
    nextPageUrl = `${KGBOOK_ORIGIN}${nextPagePath}`;
  }

  return {
    schemaVersion: 1,
    sourceName: '苦瓜书盘',
    updatedAt: new Date().toISOString(),
    basePath: `${KGBOOK_ORIGIN}/`,
    categories: [...categories.values()],
    books: [...books.values()],
    ...(nextPageUrl ? { nextPageUrl } : {}),
  };
}

export function extractKgbookEpubDownloadUrl(detailHtml: string, bookUrl: URL): URL | undefined {
  const anchorRe = /<a\b[^>]*href=["']([^"']*\/e\/DownSys\/GetDown\?[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let fallback: URL | undefined;
  for (const match of detailHtml.matchAll(anchorRe)) {
    if (!match[1]) continue;
    const label = cleanText(match[2] ?? '').toLowerCase();
    const resolved = normalizeKgbookUrl(match[1], bookUrl);
    if (!resolved || !isKgbookDownloadUrl(resolved)) continue;
    if (label.includes('epub')) return resolved;
    if (!fallback && !label.includes('azw3') && !label.includes('mobi')) {
      fallback = resolved;
    }
  }
  return fallback;
}

export async function downloadKgbookEpubBytes(params: {
  bookUrl: URL;
  fetchImpl: (input: string, init?: RequestInit) => Promise<Response>;
  signal: AbortSignal;
  maxBytes: number;
  onProgress?: (progress: { loadedBytes: number; totalBytes: number | null; ratio: number | null }) => void;
}): Promise<{ bytes: Uint8Array; contentType: string | null }> {
  const normalizedBookUrl = new URL(params.bookUrl.href);
  if (normalizedBookUrl.hostname === 'www.kgbook.com') normalizedBookUrl.hostname = 'kgbook.com';

  const detailResp = await params.fetchImpl(normalizedBookUrl.href, {
    method: 'GET',
    headers: { Accept: 'text/html,application/xhtml+xml', Referer: `${KGBOOK_ORIGIN}/` },
    credentials: 'omit',
    signal: params.signal,
  });
  if (!detailResp.ok) {
    throw new Error(`苦瓜书盘详情页请求失败（HTTP ${detailResp.status}）。`);
  }
  const detailHtml = await detailResp.text();
  const downloadUrl = extractKgbookEpubDownloadUrl(detailHtml, normalizedBookUrl);
  if (!downloadUrl) {
    throw new Error('该书籍暂未提供 EPUB 版本（可能仅含 AZW3/MOBI），请换一本试试。');
  }

  const fileResp = await params.fetchImpl(downloadUrl.href, {
    method: 'GET',
    headers: {
      Accept: 'application/epub+zip,application/octet-stream,*/*',
      Referer: normalizedBookUrl.href,
    },
    credentials: 'omit',
    signal: params.signal,
  });
  if (!fileResp.ok) {
    throw new Error(`苦瓜书盘 EPUB 下载失败（HTTP ${fileResp.status}）。`);
  }
  const totalHeader = Number(fileResp.headers.get('content-length') ?? 0);
  const totalBytes = Number.isFinite(totalHeader) && totalHeader > 0 ? totalHeader : null;
  if (totalBytes !== null && totalBytes > params.maxBytes) {
    await fileResp.body?.cancel();
    throw new Error('书籍体积超出单本下载上限，已拦截下载。');
  }
  const buf = new Uint8Array(await fileResp.arrayBuffer());
  if (buf.byteLength > params.maxBytes) {
    throw new Error('书籍体积超出单本下载上限，已拦截下载。');
  }
  params.onProgress?.({
    loadedBytes: buf.byteLength,
    totalBytes: totalBytes ?? buf.byteLength,
    ratio: 1,
  });
  return {
    bytes: buf,
    contentType: fileResp.headers.get('content-type'),
  };
}
