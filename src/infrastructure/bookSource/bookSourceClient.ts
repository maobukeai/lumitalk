/**
 * 晴语（LumiTalk）v3.1 私有在线书源安全 HTTP 客户端
 *
 * 安全基线：
 * - 严格禁止路径穿越（.. / 反斜杠 / 跳出 http(s) 协议或基准目录）；
 * - 纯 JS UTF-8 Base64 与纯 TS SHA-256 兜底，兼容 Web / React Native / Node；
 * - 流式读取实时拦截超限体积（目录 <= 5 MB、单书 <= 30 MB）；
 * - 强制校验 EPUB/DOCX（PK ZIP 魔数）与 PDF（%PDF- 魔数）以及 SHA-256 完整性；
 * - 全链路报错脱敏，绝不泄漏明文 secret 或 Authorization 头。
 */

import { assertBookCredentialTransport, hasSensitiveCredentialsInUrl } from '../../domain/serviceAddress';
import {
  BookSourceCatalogSchema,
  BookSourceCoversIndexSchema,
} from '../../domain/schemas';
import type {
  BookSourceAuthType,
  BookSourceBookItem,
  BookSourceCatalog,
  BookSourceCoversIndex,
  BookSourceFormat,
} from '../../domain/types';

export const BOOK_SOURCE_MAX_CATALOG_BYTES = 5 * 1024 * 1024;
export const BOOK_SOURCE_MAX_COVERS_INDEX_BYTES = 2 * 1024 * 1024;
export const BOOK_SOURCE_MAX_BOOK_BYTES = 30 * 1024 * 1024;
export const BOOK_SOURCE_CATALOG_TIMEOUT_MS = 15_000;
export const BOOK_SOURCE_COVERS_INDEX_TIMEOUT_MS = 10_000;
export const BOOK_SOURCE_DOWNLOAD_TIMEOUT_MS = 60_000;

export type BookSourceFetchLike = (
  input: string,
  init?: RequestInit
) => Promise<Response>;

export interface BookSourceDownloadProgress {
  loadedBytes: number;
  totalBytes: number | null;
  ratio: number | null;
}

export interface FetchBookSourceCatalogParams {
  catalogUrl: string;
  authType: BookSourceAuthType;
  username?: string;
  secret?: string | null;
  timeoutMs?: number;
  signal?: AbortSignal;
  fetchImpl?: BookSourceFetchLike;
}

export interface FetchBookSourceCatalogResult {
  catalog: BookSourceCatalog;
  latencyMs: number;
}

export interface FetchBookSourceCoversIndexParams {
  catalogUrl: string;
  coversIndexPath?: string;
  authType: BookSourceAuthType;
  username?: string;
  secret?: string | null;
  timeoutMs?: number;
  signal?: AbortSignal;
  fetchImpl?: BookSourceFetchLike;
}

export interface DownloadBookBytesParams {
  url: string;
  format: BookSourceFormat;
  /** 所属书源目录地址，用于同源校验（跨站下载默认禁止转发原站 Authorization 头） */
  catalogUrl?: string;
  /** 是否显式允许跨站转发原站 Authorization 鉴权头（默认 false，严禁默认跨站泄露凭据） */
  allowCrossOriginAuth?: boolean;
  expectedSizeBytes?: number;
  expectedSha256?: string;
  authType: BookSourceAuthType;
  username?: string;
  secret?: string | null;
  maxBytes?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  onProgress?: (progress: BookSourceDownloadProgress) => void;
  fetchImpl?: BookSourceFetchLike;
}

export interface DownloadBookBytesResult {
  bytes: Uint8Array;
  sha256: string;
}

// ---------------------------------------------------------------------------
// 1. 纯 JS UTF-8 Base64 编码（零 Node Buffer 依赖，Web / RN 双端通用）
// ---------------------------------------------------------------------------

const BASE64_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function encodeUtf8ToBase64(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let output = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i]!;
    const hasB1 = i + 1 < bytes.length;
    const hasB2 = i + 2 < bytes.length;
    const b1 = hasB1 ? bytes[i + 1]! : 0;
    const b2 = hasB2 ? bytes[i + 2]! : 0;

    const triplet = (b0 << 16) | (b1 << 8) | b2;
    output += BASE64_ALPHABET[(triplet >> 18) & 0x3f];
    output += BASE64_ALPHABET[(triplet >> 12) & 0x3f];
    output += hasB1 ? BASE64_ALPHABET[(triplet >> 6) & 0x3f] : '=';
    output += hasB2 ? BASE64_ALPHABET[triplet & 0x3f] : '=';
  }
  return output;
}

// ---------------------------------------------------------------------------
// 2. SHA-256：优先 WebCrypto subtle，提供纯 TS FIPS 180-4 兜底
// ---------------------------------------------------------------------------

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr32(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i]!.toString(16).padStart(2, '0');
  }
  return hex;
}

/** 纯 TypeScript 同步 SHA-256（用于 HTTP 非安全上下文或无 crypto.subtle 环境兜底） */
export function computeSha256HexSync(data: Uint8Array): string {
  const len = data.length;
  const totalPaddedLen = Math.ceil((len + 9) / 64) * 64;
  const padded = new Uint8Array(totalPaddedLen);
  padded.set(data);
  padded[len] = 0x80;

  const view = new DataView(padded.buffer);
  const bitLenHigh = Math.floor(len / 0x20000000);
  const bitLenLow = (len << 3) >>> 0;
  view.setUint32(totalPaddedLen - 8, bitLenHigh, false);
  view.setUint32(totalPaddedLen - 4, bitLenLow, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);

  for (let offset = 0; offset < totalPaddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const w15 = w[i - 15]!;
      const w2 = w[i - 2]!;
      const s0 = rotr32(w15, 7) ^ rotr32(w15, 18) ^ (w15 >>> 3);
      const s1 = rotr32(w2, 17) ^ rotr32(w2, 19) ^ (w2 >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i]! + w[i]!) >>> 0;
      const S0 = rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((word) => word.toString(16).padStart(8, '0'))
    .join('');
}

export async function computeSha256Hex(data: Uint8Array): Promise<string> {
  try {
    const subtle = globalThis.crypto?.subtle;
    if (subtle && typeof subtle.digest === 'function') {
      const exactBuffer = data.buffer.slice(
        data.byteOffset,
        data.byteOffset + data.byteLength
      ) as ArrayBuffer;
      const digest = await subtle.digest('SHA-256', exactBuffer);
      return bytesToHex(new Uint8Array(digest));
    }
  } catch {
    // 非安全上下文或受限宿主下回退纯 TS SHA-256 实现
  }
  return computeSha256HexSync(data);
}

// ---------------------------------------------------------------------------
// 3. 脱敏、鉴权与路径安全工具
// ---------------------------------------------------------------------------

export function sanitizeBookSourceErrorMessage(
  rawMessage: string,
  sensitiveValues: readonly (string | null | undefined)[] = []
): string {
  let sanitized = rawMessage;

  // 清除任何可能带入报错的 Authorization 头明文
  sanitized = sanitized.replace(
    /\b(Authorization\s*:\s*)?(Bearer|Basic)\s+[A-Za-z0-9\-._~+/=]+/gi,
    '$1$2 [REDACTED]'
  );

  for (const val of sensitiveValues) {
    const trimmed = val?.trim();
    if (!trimmed) continue;
    const variants = new Set<string>([
      trimmed,
      encodeURIComponent(trimmed),
      encodeUtf8ToBase64(trimmed),
    ]);
    for (const candidate of variants) {
      if (candidate.length > 0 && sanitized.includes(candidate)) {
        sanitized = sanitized.split(candidate).join('[REDACTED]');
      }
    }
  }

  return sanitized;
}

function assertHttpOrHttpsUrl(rawUrl: string, label: string): URL {
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`${label}格式无效，请提供合法的 http:// 或 https:// 地址。`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`${label}仅允许 http:// 或 https:// 协议。`);
  }
  return parsed;
}

function assertNoTraversal(raw: string, label: string): void {
  if (/[\0\r\n\\]/.test(raw)) {
    throw new Error(`${label}包含非法控制字符或反斜杠。`);
  }
  if (raw.includes('..')) {
    throw new Error(`${label}禁止包含 .. 路径穿越。`);
  }
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    throw new Error(`${label}包含无效的 URL 编码。`);
  }
  if (/[\0\r\n\\]/.test(decoded) || decoded.includes('..')) {
    throw new Error(`${label}禁止包含编码后的 .. 路径穿越或非法字符。`);
  }
}

/**
 * 安全拼接书籍下载地址：
 * - 严格禁止 `bookPath` / `basePath` 包含 `..` 或跳出 `http:`/`https:` 协议；
 * - 兼容 Cloudflare Worker (`https://books.example.com/catalog.json` + `./books/` + `001.epub`)、
 *   Hugging Face (`https://huggingface.co/datasets/user/repo/resolve/main/catalog.json` + `./books/` + `001.epub`)、
 *   以及本地服务 (`http://127.0.0.1:8788/catalog.json`)。
 */
/**
 * 规范化书源目录地址：
 * - 允许用户仅填写书源根地址或子目录地址（如 `https://xxx.workers.dev`、`https://pub-xxx.r2.dev/`），
 *   自动补全 `/catalog.json`，避免因忘写文件名导致 404；
 * - 若路径已明确指向 `.json` 文件（如 `/catalog.json`、`/v1/index.json`），则原样保留。
 */
export function normalizeBookSourceCatalogUrl(rawUrl: string): string {
  const parsed = assertHttpOrHttpsUrl(rawUrl, '书源目录地址');
  if (hasSensitiveCredentialsInUrl(rawUrl) || parsed.hash) {
    throw new Error('目录地址含账号、凭证或锚点。请使用干净的目录链接，在下方单独填写访问凭证。');
  }
  const lowerPath = parsed.pathname.toLowerCase();
  if (!lowerPath.endsWith('.json')) {
    const trimmedPath = parsed.pathname.replace(/\/+$/, '');
    parsed.pathname = `${trimmedPath}/catalog.json`;
  }
  return parsed.toString();
}

export function resolveBookDownloadUrl(
  catalogUrl: string,
  basePath: string,
  bookPath: string
): string {
  const catalogParsed = assertHttpOrHttpsUrl(
    normalizeBookSourceCatalogUrl(catalogUrl),
    '书源目录地址'
  );

  const trimmedBookPath = bookPath.trim();
  if (trimmedBookPath.length === 0) {
    throw new Error('书籍路径不能为空。');
  }
  assertNoTraversal(trimmedBookPath, '书籍路径');
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmedBookPath)) {
    throw new Error('书籍路径必须为相对路径，禁止指定独立协议。');
  }
  if (trimmedBookPath.startsWith('//') || trimmedBookPath.startsWith('/')) {
    throw new Error('书籍路径必须为相对路径，禁止以 / 或 // 开头。');
  }

  const trimmedBasePath = basePath.trim();
  if (trimmedBasePath.length > 0) {
    assertNoTraversal(trimmedBasePath, '书源 basePath');
    if (trimmedBasePath.startsWith('//')) {
      throw new Error('书源 basePath 禁止使用协议相对地址（//）。');
    }
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmedBasePath)) {
      assertHttpOrHttpsUrl(trimmedBasePath, '书源 basePath');
    }
  }

  // catalog.json 所在目录基准
  const catalogDirUrl = new URL('./', catalogParsed);

  let effectiveBaseUrl: URL;
  if (
    trimmedBasePath === '' ||
    trimmedBasePath === '.' ||
    trimmedBasePath === './'
  ) {
    effectiveBaseUrl = catalogDirUrl;
  } else {
    const baseWithSlash = trimmedBasePath.endsWith('/')
      ? trimmedBasePath
      : `${trimmedBasePath}/`;
    effectiveBaseUrl = new URL(baseWithSlash, catalogDirUrl);
  }

  if (
    effectiveBaseUrl.protocol !== 'http:' &&
    effectiveBaseUrl.protocol !== 'https:'
  ) {
    throw new Error('解析后的书源基准地址跳出了 http/https 协议范围。');
  }

  const normalizedBookRel = trimmedBookPath.replace(/^(\.\/)+/, '');
  const resolvedUrl = new URL(normalizedBookRel, effectiveBaseUrl);

  if (resolvedUrl.protocol !== 'http:' && resolvedUrl.protocol !== 'https:') {
    throw new Error('解析后的书籍下载地址跳出了 http/https 协议范围。');
  }

  // 确保最终路径严格位于 effectiveBaseUrl 所在目录之下，杜绝任何目录越界
  if (
    resolvedUrl.origin !== effectiveBaseUrl.origin ||
    !resolvedUrl.pathname.startsWith(effectiveBaseUrl.pathname)
  ) {
    throw new Error('书籍路径越界：解析结果跳出了书源基准目录。');
  }

  return resolvedUrl.toString();
}

/**
 * 解析书籍真实封面绝对地址（安全防穿越 + SHA-256 前 8 位内容版本缓存参数 `?v=xxxxxxxx`）：
 * 1. 优先使用 `book.coverPath` + `catalog?.coversBasePath ?? './covers/'`；
 * 2. 其次查找 `coversIndex?.covers[book.code]` + `coversIndex.basePath`；
 * 3. 若未配置封面或路径存在非法穿越/越界，优雅返回 `null`。
 */
export function resolveBookCoverUrl(
  catalogUrl: string,
  book: Pick<BookSourceBookItem, 'code' | 'coverPath' | 'coverSha256'>,
  catalog?: Pick<BookSourceCatalog, 'coversBasePath'>,
  coversIndex?: BookSourceCoversIndex | null
): string | null {
  let coverPath: string | undefined;
  let coversBasePath: string | undefined;
  let coverSha256: string | undefined;

  const explicitCoverPath = book.coverPath?.trim();
  if (explicitCoverPath && explicitCoverPath.length > 0) {
    coverPath = explicitCoverPath;
    coversBasePath = catalog?.coversBasePath ?? './covers/';
    coverSha256 = book.coverSha256?.trim() || undefined;
  } else if (coversIndex && coversIndex.covers) {
    const trimmedCode = book.code.trim();
    const indexEntry =
      coversIndex.covers[trimmedCode] ?? coversIndex.covers[book.code];
    if (indexEntry && indexEntry.path?.trim()) {
      coverPath = indexEntry.path.trim();
      coversBasePath = coversIndex.basePath ?? './covers/';
      coverSha256 = indexEntry.sha256?.trim() || undefined;
    }
  }

  if (!coverPath) {
    return null;
  }

  try {
    const resolved = resolveBookDownloadUrl(
      catalogUrl,
      coversBasePath ?? './covers/',
      coverPath
    );
    if (coverSha256 && /^[a-fA-F0-9]{8,}$/.test(coverSha256)) {
      const urlObj = new URL(resolved);
      urlObj.searchParams.set('v', coverSha256.slice(0, 8).toLowerCase());
      return urlObj.toString();
    }
    return resolved;
  } catch {
    return null;
  }
}

/**
 * 校验目标书籍下载地址与书源目录地址是否同源（协议 + 主机 + 端口一致）。
 * 用于防止跨站 CDN 或异域 basePath 下载时误转发原站 Authorization 凭据。
 */
export function isSameBookSourceOrigin(
  catalogUrl: string,
  targetUrl: string
): boolean {
  const catalogParsed = assertHttpOrHttpsUrl(
    normalizeBookSourceCatalogUrl(catalogUrl),
    '书源目录地址'
  );
  const targetParsed = assertHttpOrHttpsUrl(targetUrl, '书籍下载地址');
  return catalogParsed.origin === targetParsed.origin;
}

export function buildBookSourceAuthHeaders(params: {
  authType: BookSourceAuthType;
  username?: string;
  secret?: string | null;
}): Record<string, string> {
  if (params.authType === 'none') {
    return {};
  }

  const cleanSecret = params.secret?.trim() ?? '';
  if (params.authType === 'bearer') {
    if (!cleanSecret) {
      throw new Error('当前书源使用 Bearer Token 鉴权，请先填写访问 Token。');
    }
    return {
      Authorization: `Bearer ${cleanSecret}`,
    };
  }

  if (params.authType === 'basic') {
    const cleanUser = params.username?.trim() ?? '';
    if (!cleanUser || !cleanSecret) {
      throw new Error('当前书源使用 Basic 鉴权，请填写完整的账号与密码。');
    }
    return {
      Authorization: `Basic ${encodeUtf8ToBase64(`${cleanUser}:${cleanSecret}`)}`,
    };
  }

  return {};
}

// ---------------------------------------------------------------------------
// 4. 响应流式读取、超时与格式魔数校验
// ---------------------------------------------------------------------------

function getDefaultFetch(): BookSourceFetchLike {
  if (typeof globalThis.fetch !== 'function') {
    throw new Error('当前运行环境不支持 fetch 网络请求。');
  }
  return (input, init) => globalThis.fetch(input, init);
}

function createCombinedAbortSignal(
  timeoutMs: number,
  externalSignal?: AbortSignal
): {
  signal: AbortSignal;
  isTimedOut: () => boolean;
  cleanup: () => void;
} {
  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason);
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error('timeout'));
  }, timeoutMs);

  return {
    signal: controller.signal,
    isTimedOut: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    },
  };
}

function concatChunks(chunks: readonly Uint8Array[], totalBytes: number): Uint8Array {
  const out = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

function parseContentLength(headers: Headers | undefined): number | null {
  if (!headers || typeof headers.get !== 'function') return null;
  const raw = headers.get('content-length');
  if (!raw) return null;
  const num = Number.parseInt(raw.trim(), 10);
  return Number.isFinite(num) && num >= 0 ? num : null;
}

function formatLimitMb(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  return Number.isInteger(mb) ? `${mb} MB` : `${mb.toFixed(1)} MB`;
}

async function readResponseBytesWithLimit(
  response: Response,
  maxBytes: number,
  label: string,
  onProgress?: (progress: BookSourceDownloadProgress) => void
): Promise<Uint8Array> {
  const totalBytes = parseContentLength(response.headers);
  if (totalBytes !== null && totalBytes > maxBytes) {
    try {
      await response.body?.cancel();
    } catch {
      // 忽略取消流异常
    }
    throw new Error(
      `${label}体积超出上限（${formatLimitMb(totalBytes)} > ${formatLimitMb(maxBytes)}），已中止下载。`
    );
  }

  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let loadedBytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;

        loadedBytes += value.byteLength;
        if (loadedBytes > maxBytes) {
          try {
            await reader.cancel();
          } catch {
            // 忽略取消流异常
          }
          throw new Error(
            `${label}体积超出上限（超过 ${formatLimitMb(maxBytes)}），已中止下载。`
          );
        }

        chunks.push(value);
        onProgress?.({
          loadedBytes,
          totalBytes,
          ratio:
            totalBytes !== null && totalBytes > 0
              ? Math.min(1, loadedBytes / totalBytes)
              : null,
        });
      }
    } finally {
      try {
        reader.releaseLock();
      } catch {
        // 已释放忽略
      }
    }
    return concatChunks(chunks, loadedBytes);
  }

  const buffer = await response.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  if (bytes.byteLength > maxBytes) {
    throw new Error(
      `${label}体积超出上限（超过 ${formatLimitMb(maxBytes)}），已拦截。`
    );
  }
  onProgress?.({
    loadedBytes: bytes.byteLength,
    totalBytes: totalBytes ?? bytes.byteLength,
    ratio: 1,
  });
  return bytes;
}

function assertHttpResponseOk(response: Response): void {
  if (response.status === 401 || response.status === 403) {
    throw new Error('鉴权失败：请检查书源访问 Token 或账号密码');
  }
  if (response.status === 404) {
    throw new Error('目标资源不存在（HTTP 404），请检查书源目录或书籍路径。');
  }
  if (!response.ok) {
    throw new Error(`书源请求失败（HTTP ${response.status}）。`);
  }
}

export interface AssertBookFormatOptions {
  contentType?: string | null;
  expectedSha256?: string;
}

function isHtmlContentType(contentType: string | null | undefined): boolean {
  if (!contentType) return false;
  const mediaType = contentType.split(';')[0]?.trim().toLowerCase() ?? '';
  return mediaType === 'text/html' || mediaType === 'application/xhtml+xml';
}

function looksLikeHtmlDocumentHead(bytes: Uint8Array): boolean {
  const sampleLen = Math.min(bytes.byteLength, 512);
  if (sampleLen === 0) return false;
  const headText = new TextDecoder('utf-8', { fatal: false })
    .decode(bytes.subarray(0, sampleLen))
    .replace(/^\uFEFF/, '')
    .trimStart()
    .toLowerCase();
  if (headText.length === 0) return false;
  return (
    /^<!doctype\s+html\b/i.test(headText) ||
    /^<html(?:\s|>|$)/i.test(headText) ||
    /^<\?xml\b[^>]*>\s*(?:<!doctype\s+html\b|<html(?:\s|>|$))/i.test(headText)
  );
}

export function assertBookFormatMagicBytes(
  format: BookSourceFormat,
  bytes: Uint8Array,
  options?: AssertBookFormatOptions
): void {
  if (bytes.byteLength === 0) {
    throw new Error('下载的书籍文件为空，请检查书源文件是否完整。');
  }

  if (format === 'epub' || format === 'docx') {
    const isZip =
      bytes.byteLength >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b;
    if (!isZip) {
      throw new Error(
        `文件格式校验失败：${format.toUpperCase()} 缺少合法 ZIP 文件头（PK），可能已损坏或返回了错误页面。`
      );
    }
    return;
  }

  if (format === 'pdf') {
    const isPdf =
      bytes.byteLength >= 5 &&
      bytes[0] === 0x25 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x44 &&
      bytes[3] === 0x46 &&
      bytes[4] === 0x2d;
    if (!isPdf) {
      throw new Error(
        '文件格式校验失败：PDF 缺少合法 %PDF- 文件头，可能已损坏或返回了错误页面。'
      );
    }
    return;
  }

  // 无 SHA-256 校验的纯文本（TXT / MD）书源：拦截 HTML 登录页 / 网关错误页，拒绝把网页当作书籍正文
  if (
    (format === 'txt' || format === 'md') &&
    !(options?.expectedSha256?.trim())
  ) {
    if (isHtmlContentType(options?.contentType)) {
      throw new Error(
        `文件格式校验失败：预期下载 ${format.toUpperCase()} 纯文本，但服务器返回了 HTML 页面（text/html），疑似登录页或错误页，已拒绝当作正文。`
      );
    }
    if (looksLikeHtmlDocumentHead(bytes)) {
      throw new Error(
        `文件格式校验失败：预期下载 ${format.toUpperCase()} 纯文本，但返回内容为 HTML 文档（疑似登录页或拦截页），已拒绝当作正文。`
      );
    }
  }
}

// ---------------------------------------------------------------------------
// 5. 核心网络请求方法：fetchCatalog / downloadBookBytes
// ---------------------------------------------------------------------------

function buildSensitiveList(params: {
  username?: string;
  secret?: string | null;
}): string[] {
  const list: string[] = [];
  if (params.secret?.trim()) {
    list.push(params.secret.trim());
    if (params.username?.trim()) {
      list.push(`${params.username.trim()}:${params.secret.trim()}`);
    }
  }
  return list;
}

export async function fetchCatalog(
  params: FetchBookSourceCatalogParams
): Promise<FetchBookSourceCatalogResult> {
  const sensitiveValues = buildSensitiveList(params);
  const fetchFn = params.fetchImpl ?? getDefaultFetch();
  const timeoutMs = params.timeoutMs ?? BOOK_SOURCE_CATALOG_TIMEOUT_MS;
  const startedAt = Date.now();

  const { signal, isTimedOut, cleanup } = createCombinedAbortSignal(
    timeoutMs,
    params.signal
  );

  try {
    const parsedUrl = assertHttpOrHttpsUrl(
      normalizeBookSourceCatalogUrl(params.catalogUrl),
      '书源目录地址'
    );
    if (params.authType !== 'none') assertBookCredentialTransport(parsedUrl);
    const authHeaders = buildBookSourceAuthHeaders({
      authType: params.authType,
      username: params.username,
      secret: params.secret,
    });

    const response = await fetchFn(parsedUrl.toString(), {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        ...authHeaders,
      },
      signal,
    });

    assertHttpResponseOk(response);

    const bytes = await readResponseBytesWithLimit(
      response,
      BOOK_SOURCE_MAX_CATALOG_BYTES,
      '书源目录文件'
    );

    const text = new TextDecoder('utf-8').decode(bytes);
    let rawJson: unknown;
    try {
      rawJson = JSON.parse(text);
    } catch {
      throw new Error('书源目录 JSON 解析失败：返回内容不是合法的 JSON 格式。');
    }

    const validated = BookSourceCatalogSchema.safeParse(rawJson);
    if (!validated.success) {
      const issueSummary = validated.error.issues
        .slice(0, 3)
        .map((issue) => `${issue.path.map(String).join('.') || 'catalog'}: ${issue.message}`)
        .join('；');
      throw new Error(`书源目录协议校验失败（需符合协议 v1）：${issueSummary}`);
    }

    const latencyMs = Math.max(0, Date.now() - startedAt);
    return {
      catalog: validated.data,
      latencyMs,
    };
  } catch (err) {
    if (isTimedOut()) {
      throw new Error('连接书源目录超时，请检查网络或书源地址是否可达。');
    }
    if (params.signal?.aborted) {
      throw new Error('已取消拉取书源目录。');
    }
    const rawMsg = err instanceof Error ? err.message : String(err);
    throw new Error(sanitizeBookSourceErrorMessage(rawMsg, sensitiveValues));
  } finally {
    cleanup();
  }
}

/**
 * 轻量拉取独立封面索引 `covers.json`：
 * - 任意 404、网络异常、超时、协议不合法均优雅返回 `null`，绝不阻断目录加载！
 */
export async function fetchCoversIndex(
  params: FetchBookSourceCoversIndexParams
): Promise<BookSourceCoversIndex | null> {
  const fetchFn = params.fetchImpl ?? getDefaultFetch();
  const timeoutMs = params.timeoutMs ?? BOOK_SOURCE_COVERS_INDEX_TIMEOUT_MS;
  const { signal, cleanup } = createCombinedAbortSignal(
    timeoutMs,
    params.signal
  );

  try {
    const indexRelPath = params.coversIndexPath?.trim() || './covers.json';
    const indexUrl = resolveBookDownloadUrl(
      params.catalogUrl,
      './',
      indexRelPath
    );

    const sameOrigin = isSameBookSourceOrigin(params.catalogUrl, indexUrl);
    if (sameOrigin && params.authType !== 'none') assertBookCredentialTransport(new URL(indexUrl));
    const authHeaders =
      params.authType !== 'none' && sameOrigin
        ? buildBookSourceAuthHeaders({
            authType: params.authType,
            username: params.username,
            secret: params.secret,
          })
        : {};

    const response = await fetchFn(indexUrl, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        ...authHeaders,
      },
      signal,
    });

    if (!response.ok) {
      return null;
    }

    const bytes = await readResponseBytesWithLimit(
      response,
      BOOK_SOURCE_MAX_COVERS_INDEX_BYTES,
      '书源封面索引文件'
    );
    const text = new TextDecoder('utf-8').decode(bytes);
    const rawJson: unknown = JSON.parse(text);
    const validated = BookSourceCoversIndexSchema.safeParse(rawJson);
    return validated.success ? validated.data : null;
  } catch {
    return null;
  } finally {
    cleanup();
  }
}

export async function downloadBookBytes(
  params: DownloadBookBytesParams
): Promise<DownloadBookBytesResult> {
  const sensitiveValues = buildSensitiveList(params);
  const fetchFn = params.fetchImpl ?? getDefaultFetch();
  const maxBytes = params.maxBytes ?? BOOK_SOURCE_MAX_BOOK_BYTES;
  const timeoutMs = params.timeoutMs ?? BOOK_SOURCE_DOWNLOAD_TIMEOUT_MS;

  if (
    typeof params.expectedSizeBytes === 'number' &&
    params.expectedSizeBytes > maxBytes
  ) {
    throw new Error(
      `书籍体积超出单本下载上限（${formatLimitMb(params.expectedSizeBytes)} > ${formatLimitMb(maxBytes)}），已拦截下载。`
    );
  }

  const { signal, isTimedOut, cleanup } = createCombinedAbortSignal(
    timeoutMs,
    params.signal
  );

  try {
    const parsedUrl = assertHttpOrHttpsUrl(params.url, '书籍下载地址');
    let shouldForwardAuth = params.authType !== 'none';
    if (shouldForwardAuth && params.catalogUrl?.trim()) {
      const sameOrigin = isSameBookSourceOrigin(
        params.catalogUrl,
        parsedUrl.toString()
      );
      if (!sameOrigin && params.allowCrossOriginAuth !== true) {
        shouldForwardAuth = false;
      }
    }

    if (shouldForwardAuth) assertBookCredentialTransport(parsedUrl);
    const authHeaders = shouldForwardAuth
      ? buildBookSourceAuthHeaders({
          authType: params.authType,
          username: params.username,
          secret: params.secret,
        })
      : {};

    const response = await fetchFn(parsedUrl.toString(), {
      method: 'GET',
      headers: {
        ...authHeaders,
      },
      signal,
    });

    assertHttpResponseOk(response);

    const contentType =
      response.headers && typeof response.headers.get === 'function'
        ? response.headers.get('content-type')
        : null;

    const bytes = await readResponseBytesWithLimit(
      response,
      maxBytes,
      '书籍文件',
      params.onProgress
    );

    assertBookFormatMagicBytes(params.format, bytes, {
      contentType,
      expectedSha256: params.expectedSha256,
    });

    const sha256 = await computeSha256Hex(bytes);
    const expectedHash = params.expectedSha256?.trim().toLowerCase();
    if (expectedHash && sha256.toLowerCase() !== expectedHash) {
      throw new Error(
        '文件完整性校验失败（SHA-256 哈希不匹配）：文件内容可能已损坏或被篡改。'
      );
    }

    return { bytes, sha256 };
  } catch (err) {
    if (isTimedOut()) {
      throw new Error('下载书籍文件超时，请检查网络连接后重试。');
    }
    if (params.signal?.aborted) {
      throw new Error('已取消下载书籍文件。');
    }
    const rawMsg = err instanceof Error ? err.message : String(err);
    throw new Error(sanitizeBookSourceErrorMessage(rawMsg, sensitiveValues));
  } finally {
    cleanup();
  }
}

export interface BookSourceClient {
  resolveBookDownloadUrl(
    catalogUrl: string,
    basePath: string,
    bookPath: string
  ): string;
  resolveBookCoverUrl(
    catalogUrl: string,
    book: Pick<BookSourceBookItem, 'code' | 'coverPath' | 'coverSha256'>,
    catalog?: Pick<BookSourceCatalog, 'coversBasePath'>,
    coversIndex?: BookSourceCoversIndex | null
  ): string | null;
  fetchCatalog(
    params: Omit<FetchBookSourceCatalogParams, 'fetchImpl'>
  ): Promise<FetchBookSourceCatalogResult>;
  fetchCoversIndex(
    params: Omit<FetchBookSourceCoversIndexParams, 'fetchImpl'>
  ): Promise<BookSourceCoversIndex | null>;
  downloadBookBytes(
    params: Omit<DownloadBookBytesParams, 'fetchImpl'>
  ): Promise<DownloadBookBytesResult>;
}

export function createBookSourceClient(options?: {
  fetchImpl?: BookSourceFetchLike;
}): BookSourceClient {
  const fetchImpl = options?.fetchImpl;
  return {
    resolveBookDownloadUrl,
    resolveBookCoverUrl,
    fetchCatalog: (params) => fetchCatalog({ ...params, fetchImpl }),
    fetchCoversIndex: (params) => fetchCoversIndex({ ...params, fetchImpl }),
    downloadBookBytes: (params) => downloadBookBytes({ ...params, fetchImpl }),
  };
}
