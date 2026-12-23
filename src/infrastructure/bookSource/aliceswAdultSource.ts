/**
 * 爱丽丝书屋（www.alicesw.homes）原生 REST JSON API + Reader Ticket RC4 解密适配器
 *
 * - 全球华人大型 R18 全属性/SM/调教小说库，实测总库 50,239 本（全部 is_18plus=true）；
 * - 标签覆盖：调教 15,482 本 / SM 2,175 本（搜索 SM 命中 2,450 本）/ 母狗 969 本 / 束缚 365 本 / BDSM 159 本 / 主奴 96 本；
 * - 活跃度：实测 2026-12-23 分钟级实时更新；
 * - 访问协议：免登录无 CF 无验证码；章节接口需通过公开 POST /api/v1/reader/ticket 领取临时 Token，
 *   并在客户端用标准 RC4-drop256 解密 `nb-rs-v1:{nonce}:{token}` 得到干净 UTF-8 <p> 正文。
 */

import type { BookSourceBookItem, BookSourceCatalog } from '../../domain/types';
import { decodeXmlEntities } from './opdsParser';

export const ALICESW_ORIGIN = 'https://www.alicesw.homes';
export const ALICESW_CATALOG_URL = `${ALICESW_ORIGIN}/api/v1/search?sort=latest&page=1`;
export const ALICESW_SM_CATALOG_URL = `${ALICESW_ORIGIN}/api/v1/search?tag=SM&sort=latest&page=1`;
export const ALICESW_SEARCH_TEMPLATE = `${ALICESW_ORIGIN}/api/v1/search?q={searchTerms}&sort=latest&page=1`;

const ALICESW_READER_CLIENT = 'web-reader-1';
const ALICESW_CHAPTER_BATCH_LIMIT = 12;

export function isAliceswCatalogUrl(url: URL): boolean {
  return (
    url.origin === ALICESW_ORIGIN &&
    !url.username &&
    !url.password &&
    !url.hash &&
    url.pathname === '/api/v1/search'
  );
}

export function isAliceswBookChaptersUrl(url: URL): boolean {
  return (
    url.origin === ALICESW_ORIGIN &&
    !url.username &&
    !url.password &&
    !url.hash &&
    !url.search &&
    /^\/api\/v1\/books\/\d{1,10}\/chapters$/.test(url.pathname)
  );
}

interface AliceswSearchItem {
  id?: unknown;
  book_no?: unknown;
  title?: unknown;
  author_name?: unknown;
  cover_url?: unknown;
  summary?: unknown;
  description?: unknown;
  chapter_count?: unknown;
  last_chapter_at?: unknown;
}

interface AliceswSearchPayload {
  code?: number;
  data?: {
    items?: AliceswSearchItem[];
    page?: number;
    total?: number;
    total_pages?: number;
  };
}

interface AliceswChapterItem {
  chapter_no?: unknown;
  display_title?: unknown;
  title?: unknown;
  is_free?: unknown;
  unlock_price?: unknown;
}

function fnv1a(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i) & 255;
    h = Math.imul(h, 0x1000193) >>> 0;
  }
  return h >>> 0;
}

function toHex(n: number, len: number): string {
  return (n >>> 0).toString(16).padStart(len, '0');
}

function signReaderTicket(client: string, ts: number, nonce: string): string {
  const a = fnv1a(`nb-rtk-v1:${client}:${ts}:${nonce}`);
  const b = fnv1a(`nb-rtk-v1#:${nonce}:${ts}:${client}:${(a >>> 0).toString(16)}`);
  return toHex(a, 8) + toHex(b, 8);
}

function randomHex8(): string {
  const bytes = new Uint8Array(8);
  const cryptoObj = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    cryptoObj.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) out += toHex(bytes[i]!, 2);
  return out;
}

function decodeBase64Bytes(b64: string): Uint8Array {
  const clean = b64.replace(/\s+/g, '');
  if (!clean) return new Uint8Array(0);
  if (typeof globalThis.atob === 'function') {
    const bin = globalThis.atob(clean);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i) & 255;
    return out;
  }
  // Node / 无 atob 环境兜底
  const buf = Buffer.from(clean, 'base64');
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

function rc4Drop256(data: Uint8Array, keyStr: string): Uint8Array {
  const key = new TextEncoder().encode(keyStr);
  const s = new Uint8Array(256);
  for (let i = 0; i < 256; i += 1) s[i] = i;
  let j = 0;
  for (let i = 0; i < 256; i += 1) {
    j = (j + s[i]! + (key.length > 0 ? key[i % key.length]! : 0)) & 255;
    const tmp = s[i]!;
    s[i] = s[j]!;
    s[j] = tmp;
  }
  let i = 0;
  j = 0;
  for (let k = 0; k < 256; k += 1) {
    i = (i + 1) & 255;
    j = (j + s[i]!) & 255;
    const tmp = s[i]!;
    s[i] = s[j]!;
    s[j] = tmp;
  }
  const out = new Uint8Array(data.length);
  for (let k = 0; k < data.length; k += 1) {
    i = (i + 1) & 255;
    j = (j + s[i]!) & 255;
    const tmp = s[i]!;
    s[i] = s[j]!;
    s[j] = tmp;
    out[k] = data[k]! ^ s[(s[i]! + s[j]!) & 255]!;
  }
  return out;
}

function htmlToPlainText(rawHtml: string): string {
  const cleaned = rawHtml
    .replace(/<(?:script|style|noscript)\b[^>]*>[\s\S]*?<\/(?:script|style|noscript)>/gi, '')
    .replace(/<img\b[^>]*>/gi, '');
  const paragraphs = [...cleaned.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)]
    .map((m) => decodeXmlEntities((m[1] ?? '').replace(/<[^>]+>/g, '').replace(/&nbsp;/gi, ' ')).replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  if (paragraphs.length > 0) return paragraphs.join('\n\n');
  return cleaned
    .split(/<br\s*\/?>|<\/?(?:p|div)\b[^>]*>/gi)
    .map((seg) => decodeXmlEntities(seg.replace(/<[^>]+>/g, '').replace(/&nbsp;/gi, ' ')).replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n\n');
}

export function parseAliceswCatalog(jsonText: string, catalogUrl: URL): BookSourceCatalog {
  if (!isAliceswCatalogUrl(catalogUrl)) {
    throw new Error('爱丽丝书屋目录地址格式不正确。');
  }
  const payload = JSON.parse(jsonText) as AliceswSearchPayload;
  const items = Array.isArray(payload.data?.items) ? payload.data!.items! : [];
  const tagParam = catalogUrl.searchParams.get('tag')?.trim() ?? '';
  const queryParam = catalogUrl.searchParams.get('q')?.trim() ?? '';
  const currentPage = Number(payload.data?.page ?? catalogUrl.searchParams.get('page') ?? '1');
  const totalPages = Number(payload.data?.total_pages ?? '1');

  const category = {
    id: queryParam ? 'alicesw-search' : tagParam ? `alicesw-tag-${tagParam.slice(0, 16)}` : 'alicesw-latest',
    label: queryParam ? `搜索：${queryParam}` : tagParam ? `${tagParam}专区` : 'R18 最新 / SM 调教',
    dimension: 'care' as const,
  };

  const books = new Map<string, BookSourceBookItem>();
  for (const item of items) {
    const id = typeof item.id === 'number' && Number.isFinite(item.id) ? String(item.id) : '';
    const title = typeof item.title === 'string' ? item.title.trim() : '';
    if (!id || !title || books.has(id)) continue;
    const author = typeof item.author_name === 'string' && item.author_name.trim()
      ? item.author_name.trim()
      : '网络作者';
    const rawCover = typeof item.cover_url === 'string' ? item.cover_url.trim() : '';
    const coverUrl = rawCover.startsWith('/api/v1/media/')
      ? `${ALICESW_ORIGIN}${rawCover}`
      : /^https:\/\//i.test(rawCover)
        ? rawCover
        : undefined;
    const rawDesc = typeof item.summary === 'string'
      ? item.summary.trim()
      : typeof item.description === 'string'
        ? item.description.trim()
        : '';
    const chCount = typeof item.chapter_count === 'number' ? item.chapter_count : 0;
    const updated = typeof item.last_chapter_at === 'string' ? item.last_chapter_at.slice(0, 10) : '';
    const meta = [chCount > 0 ? `${chCount} 章` : '', updated ? `更新 ${updated}` : ''].filter(Boolean).join(' · ');
    const description = [meta, rawDesc].filter(Boolean).join(' — ').slice(0, 480);

    books.set(id, {
      id: `alicesw-${id}`,
      code: id.slice(0, 60),
      title: title.slice(0, 200),
      author: author.slice(0, 120),
      ...(description ? { description } : {}),
      categoryId: category.id,
      dimension: 'care',
      format: 'txt',
      path: `alicesw/${id}.txt`,
      sizeBytes: 0,
      downloadUrl: `${ALICESW_ORIGIN}/api/v1/books/${id}/chapters`,
      ...(coverUrl ? { coverUrl } : {}),
    });
  }

  let nextPageUrl: string | undefined;
  if (Number.isFinite(currentPage) && Number.isFinite(totalPages) && currentPage < totalPages) {
    const nextUrl = new URL(catalogUrl.href);
    nextUrl.searchParams.set('page', String(currentPage + 1));
    nextPageUrl = nextUrl.href;
  }

  return {
    schemaVersion: 1,
    sourceName: '爱丽丝书屋 18+',
    updatedAt: new Date().toISOString(),
    basePath: ALICESW_ORIGIN,
    categories: [category],
    books: [...books.values()],
    searchUrlTemplate: ALICESW_SEARCH_TEMPLATE,
    ...(nextPageUrl ? { nextPageUrl } : {}),
  };
}

let cachedTicket: { token: string; expiresAt: number } | null = null;

type AliceswFetchLike = (input: string, init?: RequestInit) => Promise<Response>;

async function fetchReaderTicket(
  fetchImpl: AliceswFetchLike,
  signal?: AbortSignal,
  forceRefresh = false
): Promise<string> {
  const now = Date.now();
  if (!forceRefresh && cachedTicket && now < cachedTicket.expiresAt - 90_000) {
    return cachedTicket.token;
  }
  const ts = Math.floor(now / 1000);
  const nonce = randomHex8();
  const sig = signReaderTicket(ALICESW_READER_CLIENT, ts, nonce);
  const resp = await fetchImpl(`${ALICESW_ORIGIN}/api/v1/reader/ticket`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Reader-Client': ALICESW_READER_CLIENT,
    },
    body: JSON.stringify({ ts, nonce, sig }),
    credentials: 'omit',
    signal,
  });
  if (!resp.ok) {
    throw new Error(`爱丽丝书屋领取阅读票据失败（HTTP ${resp.status}）。`);
  }
  const json = (await resp.json()) as { data?: { token?: string; expires_in?: number }; token?: string; expires_in?: number };
  const token = json.data?.token ?? json.token ?? '';
  if (!token) throw new Error('爱丽丝书屋未返回有效的阅读票据。');
  const ttlSec = Number(json.data?.expires_in ?? json.expires_in ?? 600);
  cachedTicket = { token, expiresAt: now + Math.max(120, ttlSec) * 1000 };
  return token;
}

export async function downloadAliceswBookBytes(params: {
  chaptersUrl: URL;
  fetchImpl: AliceswFetchLike;
  signal?: AbortSignal;
  maxBytes?: number;
  titleHint?: string;
  authorHint?: string;
}): Promise<Uint8Array> {
  if (!isAliceswBookChaptersUrl(params.chaptersUrl)) {
    throw new Error('爱丽丝书屋章节接口地址格式不正确。');
  }
  const bookId = /\/books\/(\d+)\/chapters$/.exec(params.chaptersUrl.pathname)?.[1] ?? '';

  const [metaResp, chResp] = await Promise.all([
    params.fetchImpl(`${ALICESW_ORIGIN}/api/v1/books/${bookId}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      credentials: 'omit',
      signal: params.signal,
    }).catch(() => null),
    params.fetchImpl(params.chaptersUrl.href, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      credentials: 'omit',
      signal: params.signal,
    }),
  ]);
  if (!chResp.ok) throw new Error(`拉取爱丽丝书屋章节目录失败（HTTP ${chResp.status}）。`);

  let bookTitle = params.titleHint?.trim() || `作品 ${bookId}`;
  let bookAuthor = params.authorHint?.trim() || '网络作者';
  let bookNo = bookId;
  if (metaResp?.ok) {
    try {
      const mj = (await metaResp.json()) as { data?: { title?: string; author_name?: string; original_author?: string; book_no?: number } };
      if (mj.data?.title) bookTitle = mj.data.title.trim();
      const rawAuthor = mj.data?.author_name || mj.data?.original_author;
      if (rawAuthor) bookAuthor = rawAuthor.trim();
      if (mj.data?.book_no) bookNo = String(mj.data.book_no);
    } catch {}
  }

  const cj = (await chResp.json()) as { data?: AliceswChapterItem[] };
  const allChapters = (Array.isArray(cj.data) ? cj.data : [])
    .filter((ch) => typeof ch.chapter_no === 'number' && Number.isFinite(ch.chapter_no))
    .filter((ch) => ch.is_free !== false && (!ch.unlock_price || ch.unlock_price === 0));
  if (allChapters.length === 0) {
    throw new Error('该作品暂无可免费直读的公开章节。');
  }

  const selected = allChapters.slice(0, ALICESW_CHAPTER_BATCH_LIMIT);
  let token = await fetchReaderTicket(params.fetchImpl, params.signal);

  const fetchOneChapter = async (chNo: number, allowRetry: boolean): Promise<string> => {
    const resp = await params.fetchImpl(`${ALICESW_ORIGIN}/api/v1/chapters/${chNo}`, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'X-Reader-Token': token,
        'X-Reader-Shield': '1',
      },
      credentials: 'omit',
      signal: params.signal,
    });
    if (resp.status === 403 && allowRetry) {
      token = await fetchReaderTicket(params.fetchImpl, params.signal, true);
      return fetchOneChapter(chNo, false);
    }
    if (!resp.ok) throw new Error(`拉取爱丽丝书屋章节失败（HTTP ${resp.status}）。`);
    const payload = (await resp.json()) as {
      data?: {
        can_read?: boolean;
        content?: string;
        content_encoded?: string;
        content_nonce?: string;
      };
    };
    const d = payload.data;
    if (!d?.can_read) return '';
    let html = typeof d.content === 'string' ? d.content : '';
    if (!html && typeof d.content_encoded === 'string' && typeof d.content_nonce === 'string') {
      const cipher = decodeBase64Bytes(d.content_encoded);
      const plain = rc4Drop256(cipher, `nb-rs-v1:${d.content_nonce}:${token}`);
      html = new TextDecoder('utf-8').decode(plain);
    }
    return htmlToPlainText(html);
  };

  const parts: string[] = [
    `《${bookTitle}》\n作者：${bookAuthor}\n来源：爱丽丝书屋 18+（公开免费章节）`,
  ];
  for (let i = 0; i < selected.length; i += 1) {
    const ch = selected[i]!;
    const chNo = Number(ch.chapter_no);
    const chTitle = (typeof ch.display_title === 'string' && ch.display_title.trim())
      || (typeof ch.title === 'string' && ch.title.trim())
      || `第 ${i + 1} 章`;
    const body = await fetchOneChapter(chNo, true);
    if (body) {
      parts.push(`${chTitle}\n\n${body}`);
    }
  }
  if (allChapters.length > selected.length) {
    parts.push(`--- 本次已抓取前 ${selected.length} / ${allChapters.length} 章，后续章节可前往原站阅读：${ALICESW_ORIGIN}/books/${bookNo}`);
  }

  const text = parts.join('\n\n\n');
  if (text.length < 100) {
    throw new Error('未能从爱丽丝书屋提取到有效正文内容。');
  }
  const bytes = new TextEncoder().encode(text);
  if (params.maxBytes && bytes.byteLength > params.maxBytes) {
    throw new Error(`书籍体积超出单本下载上限（${bytes.byteLength} > ${params.maxBytes}）。`);
  }
  return bytes;
}
