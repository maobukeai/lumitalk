/**
 * 晴语（LumiTalk）v3.1 私有在线书源安全 HTTP 客户端
 *
 * 安全基线：
 * - 严格禁止路径穿越（.. / 反斜杠 / 跳出 http(s) 协议或基准目录）；
 * - 纯 JS UTF-8 Base64 与纯 TS SHA-256 兜底，兼容 Web / React Native / Node；
 * - 流式读取实时拦截超限体积（目录 <= 5 MB、单书 <= 200 MB）；
 * - 强制校验 EPUB/DOCX（PK ZIP 魔数）与 PDF（%PDF- 魔数）以及 SHA-256 完整性；
 * - 全链路报错脱敏，绝不泄漏明文 secret 或 Authorization 头。
 */

import { buildLocalProxyUrl, getLocalProxyOrigin } from '../../platform/desktopRuntime';
import { isOfficialComicReaderUrl, isUnavailableCuratedSource } from '../../content/curatedBookSources';
import { validateBookCatalog } from './catalogValidation';
import { isHuangguoCatalogUrl } from '../video/huangguoDramaSource';
import { isFanqieOfficialManjuCatalogUrl } from '../video/fanqieDramaSource';
import { isM3uPlaylistUrl } from '../video/m3uPlaylistClient';
import { isMacCmsCatalogUrl } from '../video/macCmsClient';
import { resolveManagedMangaDexCatalogUrl } from '../../content/managedMangaDexCatalogs';
import { assertBookCredentialTransport, hasSensitiveCredentialsInUrl } from '../../domain/serviceAddress';
import {
  BookSourceCatalogSchema,
  BookSourceCoversIndexSchema,
} from '../../domain/schemas';
import {
  buildCatalogFromOpdsFeeds,
  looksLikeOpds20Json,
  looksLikeOpdsXml,
  mergeBookSourceCatalogPages,
  parseOpds12AtomXml,
  parseOpds20Json,
  synthesizeBookFromOpdsStub,
  type ParsedOpdsFeed,
} from './opdsParser';
import {
  buildGitHubWebTreeListUrl,
  buildGitHubWebTreePageUrl,
  extractGitHubWebCommitOid,
  isGitHubEpubBlobUrl,
  isGitHubRawEpubUrl,
  isGitHubWebFallbackUrl,
  parseGitHubEpubTreeCatalog,
  parseGitHubEpubTreeSource,
  parseGitHubWebTreeListCatalog,
  type GitHubEpubTreeSource,
} from './githubEpubTreeParser';
import { isHaodooCatalogUrl, parseHaodooCatalog } from './haodooCatalogParser';
import { isCbetaBookCatalogUrl, parseCbetaBookCatalog } from './cbetaCatalogParser';
import {
  downloadAliceswBookBytes,
  isAliceswBookChaptersUrl,
  isAliceswCatalogUrl,
  parseAliceswCatalog,
} from './aliceswAdultSource';
import {
  downloadArchiveOrgEpubBytes,
  isArchiveOrgBookMetadataUrl,
  isArchiveOrgCatalogUrl,
  parseArchiveOrgCatalog,
} from './archiveOrgEpubSource';
import {
  LIBGEN_CATALOG_URL,
  LIBGEN_EXTRA_SECTION_URLS,
  LIBGEN_MIRROR_ORIGIN,
  LIBGEN_PRIMARY_ORIGIN,
  downloadLibgenEpubBytes,
  isLibgenAdsUrl,
  isLibgenCatalogUrl,
  parseLibgenCatalog,
} from './libgenEpubSource';
import {
  downloadKgbookEpubBytes,
  isKgbookBookUrl,
  isKgbookCatalogUrl,
  parseKgbookCatalog,
} from './kgbookEpubSource';
import {
  TXT80_CATALOG_URL,
  TXT80_EXTRA_SECTION_URLS,
  downloadTxt80Bytes,
  isTxt80BookUrl,
  isTxt80CatalogUrl,
  parseTxt80Catalog,
} from './txt80BookSource';
import {
  downloadTxt8080Bytes,
  isTxt8080BookUrl,
  isTxt8080CatalogUrl,
  parseTxt8080Catalog,
} from './publishedBookSourcesRound2';
import {
  buildBh3ChaptersUrl,
  buildBh3ChapterUrl,
  isBh3CatalogUrl,
  parseBh3ComicCatalog,
  parseBh3ComicChapters,
  parseBh3ComicPages,
  parseBh3ComicTitle,
  readBh3BookId,
} from './bh3ComicSource';
import { isManhuakuCatalogUrl, parseManhuakuCatalog } from './manhuakuComicSource';
import { isManhuazhijiaCatalogUrl, parseManhuazhijiaCatalog } from './manhuazhijiaComicSource';
import { isManwaAdultCatalogUrl, parseManwaAdultCatalog } from './manwaComicSource';
import {
  buildKxManhuaVolumePayload,
  getKxManhuaWorkId,
  isKxManhuaCatalogUrl,
  isKxManhuaPublicPageUrl,
  parseKxManhuaCatalog,
} from './kxmanhuaComicSource';
import { isZaimanhuaCatalogUrl, parseZaimanhuaCatalog } from './zaimanhuaComicSource';
import { isGuazimanhuaCatalogUrl, parseGuazimanhuaCatalog } from './guazimanhuaComicSource';
import { isBzmangaCatalogUrl, parseBzmangaCatalog } from './bzmangaComicSource';
import { isKanmanCatalogUrl, parseKanmanCatalog } from './kanmanComicSource';
import { isRehanmanCatalogUrl, parseRehanmanCatalog } from './rehanmanComicSource';
import { isJjmhwCatalogUrl, parseJjmhwCatalog } from './jjmhwComicSource';
import { isHentaiclapCatalogUrl, parseHentaiclapCatalog } from './hentaiclapComicSource';
import { isWoimhCatalogUrl, parseWoimhCatalog } from './woimhComicSource';
import { isGodaCatalogUrl, parseGodaCatalog } from './godaComicSource';
import { isManhuauoCatalogUrl, parseManhuauoCatalog } from './manhuauoComicSource';
import { isWmh1234CatalogUrl, parseWmh1234Catalog } from './wmh1234ComicSource';
import { isWmanhuaCatalogUrl, parseWmanhuaCatalog } from './wmanhuaComicSource';
import {
  buildWordPressComicVolumePayload,
  getWordPressComicPostId,
  isWordPressComicCatalogUrl,
  parseWordPressComicCatalog,
} from './wordpressComicSource';
import {
  DEQIXS_EXTRA_GENRE_URLS,
  DEQIXS_UNIFIED_CATALOG_URL,
  NOVEL_17K_EXTRA_GENRE_URLS,
  NOVEL_17K_UNIFIED_CATALOG_URL,
  decodeNovelHtmlBytes,
  downloadMainlandNovelTxtBytes,
  is17kCatalogUrl,
  is17kSearchUrl,
  isDeqixsCatalogUrl,
  isMainlandNovelBookUrl,
  mergeNovelGenreCatalogs,
  parse17kCatalog,
  parse17kSearchJson,
  parseDeqixsCatalog,
} from './mainlandNovelSources';
import { getPublicWebnovelCatalogSource } from './publicWebnovelSources';
import type { ComicVolumeDownloadChapter, ComicVolumeDownloadPayload } from '../documents/cbzParser';
import { resolveMangaDexDevApiUrl } from './mangaDexWebTransport';
import { resolveMainlandComicDevUrl } from './mainlandComicWebTransport';
import { getChineseWikisourceCategory, parseChineseWikisourceCatalog } from './wikisourceCatalogParser';
import { rememberPublicComicFeed } from './comicPreviewClient';
import {
  buildComicRssVolumePayload,
  buildPepperCarrotVolumePayload,
  downloadMangaDexVolumePayload,
  enhanceMangaDexCatalogUrl,
  isMangaDexApiUrl,
  looksLikeMangaDexMangaCollection,
  looksLikePepperCarrotEpisodes,
  looksLikeRssOrAtomXml,
  parseComicRssOrAtomCatalog,
  parseMangaDexCatalog,
  parsePepperCarrotCatalog,
  requiresMangaDexChinese,
} from './comicSourceParser';
import type {
  BookSourceAuthType,
  BookSourceBookItem,
  BookSourceCatalog,
  BookSourceCategory,
  BookSourceCoversIndex,
  BookSourceFormat,
} from '../../domain/types';

interface UnifiedOpdsSection {
  readonly url: string;
  readonly category: BookSourceCategory;
  readonly synthesizeStubs?: boolean;
}

interface UnifiedOpdsSpec {
  readonly sourceName: string;
  readonly baseCategory: BookSourceCategory;
  readonly extras: readonly UnifiedOpdsSection[];
}

const UNIFIED_OPDS_SPECS: ReadonlyMap<string, UnifiedOpdsSpec> = new Map([
  [
    'https://opds.wol.moe/zh_CN/anime.xml',
    {
      sourceName: '轻小说文库',
      baseCategory: { id: 'wenku8-anime', label: '动画化精选', dimension: 'expression' },
      extras: [
        { url: 'https://opds.wol.moe/zh_CN/lastUpdate.xml', category: { id: 'wenku8-update', label: '最近更新', dimension: 'sunshine' } },
        { url: 'https://opds.wol.moe/zh_CN/fullFlag.xml', category: { id: 'wenku8-full', label: '完本小说', dimension: 'care' } },
        { url: 'https://opds.wol.moe/zh_CN/postDate.xml', category: { id: 'wenku8-new', label: '新作入库', dimension: 'charm' } },
      ],
    },
  ],
  [
    'https://www.gutenberg.org/ebooks/search.opds/?query=l.zh',
    {
      sourceName: '古腾堡计划',
      baseCategory: { id: 'pg-zh', label: '中文名著', dimension: 'cognition' },
      extras: [
        { url: 'https://www.gutenberg.org/ebooks/search.opds/?query=l.zh&sort_order=release_date', category: { id: 'pg-zh-new', label: '中文新入库', dimension: 'sunshine' }, synthesizeStubs: true },
        { url: 'https://www.gutenberg.org/ebooks/subject/4292.opds', category: { id: 'pg-qing', label: '清代小说', dimension: 'care' }, synthesizeStubs: true },
        { url: 'https://www.gutenberg.org/ebooks/search.opds/?sort_order=downloads', category: { id: 'pg-popular', label: '全球热门', dimension: 'charm' }, synthesizeStubs: true },
        { url: 'https://www.gutenberg.org/ebooks/search.opds/?query=l.ja', category: { id: 'pg-ja', label: '日本文学', dimension: 'care' }, synthesizeStubs: true },
        { url: 'https://www.gutenberg.org/ebooks/search.opds/?query=philosophy', category: { id: 'pg-philosophy', label: '哲学思想', dimension: 'cognition' }, synthesizeStubs: true },
        { url: 'https://www.gutenberg.org/ebooks/search.opds/?query=psychology', category: { id: 'pg-psychology', label: '心理学', dimension: 'empathy' }, synthesizeStubs: true },
        { url: 'https://www.gutenberg.org/ebooks/search.opds/?query=history', category: { id: 'pg-history', label: '历史传记', dimension: 'cognition' }, synthesizeStubs: true },
        { url: 'https://www.gutenberg.org/ebooks/search.opds/?query=science+fiction', category: { id: 'pg-scifi', label: '科幻经典', dimension: 'sunshine' }, synthesizeStubs: true },
        { url: 'https://www.gutenberg.org/ebooks/search.opds/?query=detective', category: { id: 'pg-detective', label: '侦探推理', dimension: 'cognition' }, synthesizeStubs: true },
        { url: 'https://www.gutenberg.org/ebooks/search.opds/?query=economics', category: { id: 'pg-economics', label: '经济商业', dimension: 'cognition' }, synthesizeStubs: true },
        { url: 'https://www.gutenberg.org/ebooks/search.opds/?query=rhetoric', category: { id: 'pg-rhetoric', label: '演讲修辞', dimension: 'expression' }, synthesizeStubs: true },
      ],
    },
  ],
  [
    'https://www.gutenberg.org/ebooks/subject/6316.opds',
    {
      sourceName: '古腾堡成人经典',
      baseCategory: { id: 'pg-adult-zh', label: '中文古典', dimension: 'care' },
      extras: [
        { url: 'https://www.gutenberg.org/ebooks/search.opds/?query=s.erotic+s.fiction+l.en', category: { id: 'pg-adult-en', label: '英文经典', dimension: 'care' }, synthesizeStubs: true },
      ],
    },
  ],
]);

function mergeUnifiedOpdsCatalogs(
  baseCatalog: BookSourceCatalog,
  spec: UnifiedOpdsSpec,
  extraSections: ReadonlyArray<{
    category: BookSourceCategory;
    books: readonly BookSourceBookItem[];
    nextPageUrl?: string;
  }>
): BookSourceCatalog {
  const seenKeys = new Set<string>();
  const books: BookSourceBookItem[] = [];
  const categories: BookSourceCategory[] = [];

  const pushSection = (
    category: BookSourceCategory,
    items: readonly BookSourceBookItem[],
    nextPageUrl?: string
  ) => {
    let added = 0;
    for (const book of items) {
      const key = book.code || book.id;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      books.push({
        ...book,
        categoryId: category.id,
        dimension: category.dimension,
      });
      added += 1;
    }
    if (added > 0) {
      categories.push({
        ...category,
        ...(nextPageUrl ? { nextPageUrl } : {}),
      });
    }
  };

  pushSection(spec.baseCategory, baseCatalog.books, baseCatalog.nextPageUrl);
  for (const section of extraSections) {
    pushSection(section.category, section.books, section.nextPageUrl);
  }

  return {
    ...baseCatalog,
    sourceName: spec.sourceName,
    categories,
    books,
  };
}

export const BOOK_SOURCE_MAX_CATALOG_BYTES = 5 * 1024 * 1024;
export const BOOK_SOURCE_MAX_COVERS_INDEX_BYTES = 2 * 1024 * 1024;
export const BOOK_SOURCE_MAX_BOOK_BYTES = 200 * 1024 * 1024;
export const BOOK_SOURCE_MAX_COMIC_BYTES = 200 * 1024 * 1024;
export const BOOK_SOURCE_CATALOG_TIMEOUT_MS = 35_000;
export const BOOK_SOURCE_COVERS_INDEX_TIMEOUT_MS = 10_000;
export const BOOK_SOURCE_DOWNLOAD_TIMEOUT_MS = 180_000;

const OPDS_MAX_NAV_SUBFEEDS = 6;
const OPDS_SUBFEED_CONCURRENCY = 12;
const OPDS_STUB_SOFT_DEADLINE_RATIO = 0.85;
const OPDS_AUTO_PREFETCH_DEFAULT_BOOKS = 100;
const OPDS_AUTO_PREFETCH_NEXT_BATCH_BOOKS = 50;
const OPDS_AUTO_PREFETCH_MAX_EXTRA_PAGES = 9;
const OPDS_AUTO_PREFETCH_CONCURRENCY = 5;
const OPDS_AUTO_PREFETCH_SOFT_BUDGET_MS = 10_000;

export type BookSourceFetchLike = (
  input: string,
  init?: RequestInit
) => Promise<Response>;

export interface BookSourceDownloadProgress {
  loadedBytes: number;
  totalBytes: number | null;
  ratio: number | null;
  unit?: 'bytes' | 'chapters';
}

export interface FetchBookSourceCatalogParams {
  catalogUrl: string;
  authType: BookSourceAuthType;
  username?: string;
  secret?: string | null;
  timeoutMs?: number;
  signal?: AbortSignal;
  fetchImpl?: BookSourceFetchLike;
  /** 远程搜索模式：不允许回退跟踪推荐/热门导航子目录，且空结果返回空书单而非抛错 */
  isSearchRequest?: boolean;
  /** 直接获取型 OPDS 分页自动预取目标本数（默认 100，设为 0 关闭预取） */
  autoPrefetchTargetBooks?: number;
  /** 仅展示已校验的首批结果，完整目录仍通过返回值交付。 */
  onCatalogPreview?: (catalog: BookSourceCatalog) => void;
}

export interface FetchBookSourceCatalogResult {
  catalog: BookSourceCatalog;
  latencyMs: number;
}

export interface FetchNextCatalogPageParams {
  catalogUrl: string;
  nextPageUrl: string;
  authType: BookSourceAuthType;
  username?: string;
  secret?: string | null;
  timeoutMs?: number;
  signal?: AbortSignal;
  fetchImpl?: BookSourceFetchLike;
}

export interface SearchOpdsCatalogParams {
  catalogUrl: string;
  searchUrlTemplate: string;
  query: string;
  authType: BookSourceAuthType;
  username?: string;
  secret?: string | null;
  timeoutMs?: number;
  signal?: AbortSignal;
  fetchImpl?: BookSourceFetchLike;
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
 * 判断 URL 路径是否属于标准 OPDS / Atom / XML 书源地址（无需自动补全 `/catalog.json`）。
 */
export function isExplicitOpdsOrFeedPath(pathname: string): boolean {
  const lower = pathname.toLowerCase();
  if (/\/(?:api\.php|api)\/provide\/vod\/?$/i.test(lower)) return true;
  if (
    /\.(?:json|opds|xml|atom|rss|php|m3u8?)\/?$/i.test(lower)
  ) {
    return true;
  }
  return /(?:^|\/)(?:opds|feeds?|atom|rss|catalog|api\/query|api\/opds|api\/v\d+|api\/edge|api\/fs|manga|anime|videos?|shows|items|library\/sections|search|json|zh_cn|zh_tw)(?:\/|$)/i.test(
    lower
  );
}

/**
 * 规范化书源目录地址：
 * - 保留明确指向 `.json` 或 OPDS（`.opds` / `.xml` / `.atom` / `/opds` / `/feeds/...`）的目录地址；
 * - 其余根地址或子目录地址（如 `https://xxx.workers.dev`、`https://pub-xxx.r2.dev/`）自动补全 `/catalog.json`。
 */
function hasDisallowedCatalogCredentials(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    const isHentaiclapSearch = isHentaiclapCatalogUrl(parsed) && parsed.pathname.startsWith('/search');
    const isDeqitxtSearch = parsed.origin === 'https://www.deqitxt.com' && parsed.pathname === '/so/so.aspx';
    if (isHentaiclapSearch || isDeqitxtSearch) {
      const sanitized = new URL(parsed.href);
      sanitized.searchParams.delete('key');
      return hasSensitiveCredentialsInUrl(sanitized.toString());
    }
  } catch {
    // Fall through to standard check.
  }
  return hasSensitiveCredentialsInUrl(rawUrl);
}

export function normalizeBookSourceCatalogUrl(rawUrl: string): string {
  const parsed = assertHttpOrHttpsUrl(rawUrl, '书源目录地址');
  if (hasDisallowedCatalogCredentials(rawUrl) || parsed.hash) {
    throw new Error('目录地址含账号、凭证或锚点。请使用干净的目录链接，在下方单独填写访问凭证。');
  }
  const managedCatalogUrl = resolveManagedMangaDexCatalogUrl(parsed);
  if (managedCatalogUrl) return managedCatalogUrl;
  if (isOfficialComicReaderUrl(parsed)) return parsed.toString();
  if (parseGitHubEpubTreeSource(parsed)) {
    assertNoTraversal(rawUrl, 'GitHub 书库目录地址');
  } else if (!isMacCmsCatalogUrl(parsed.href) && !isM3uPlaylistUrl(parsed.href) && !isHuangguoCatalogUrl(parsed.href) && !isFanqieOfficialManjuCatalogUrl(parsed.href) &&
    !isBh3CatalogUrl(parsed) && !isManhuazhijiaCatalogUrl(parsed) && !isManhuakuCatalogUrl(parsed) && !isManwaAdultCatalogUrl(parsed) && !isKxManhuaCatalogUrl(parsed) && !isZaimanhuaCatalogUrl(parsed) && !isGuazimanhuaCatalogUrl(parsed) && !isBzmangaCatalogUrl(parsed) && !isKanmanCatalogUrl(parsed) && !isRehanmanCatalogUrl(parsed) && !isJjmhwCatalogUrl(parsed) && !isHentaiclapCatalogUrl(parsed) && !isWoimhCatalogUrl(parsed) && !isGodaCatalogUrl(parsed) && !isManhuauoCatalogUrl(parsed) && !isWmh1234CatalogUrl(parsed) && !isWmanhuaCatalogUrl(parsed) && !isWordPressComicCatalogUrl(parsed) &&
    !is17kCatalogUrl(parsed) && !is17kSearchUrl(parsed) && !isDeqixsCatalogUrl(parsed) &&
    !isKgbookCatalogUrl(parsed) && !isTxt80CatalogUrl(parsed) && !isTxt8080CatalogUrl(parsed) &&
    !isLibgenCatalogUrl(parsed) && !isArchiveOrgCatalogUrl(parsed) &&
    !getPublicWebnovelCatalogSource(parsed) &&
    !isUnavailableCuratedSource({ catalogUrl: parsed.href }) &&
    !isHaodooCatalogUrl(parsed) && !isExplicitOpdsOrFeedPath(parsed.pathname)) {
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
 * 解析单本书籍的最终下载地址：
 * - OPDS 第三方书源携带经严格校验的 `book.downloadUrl` 时直接校验并返回；
 * - 晴语 v1 `catalog.json` 仍走 `resolveBookDownloadUrl` 相对安全目录校验。
 */
export function resolveBookItemDownloadUrl(
  catalogUrl: string,
  catalog: Pick<BookSourceCatalog, 'basePath'>,
  book: Pick<BookSourceBookItem, 'path' | 'downloadUrl'> & Partial<Pick<BookSourceBookItem, 'id'>>
): string {
  const external = book.downloadUrl?.trim();
  if (external) {
    assertNoTraversal(external, '书籍下载地址');
    const parsed = assertHttpOrHttpsUrl(external, '书籍下载地址');
    if (hasSensitiveCredentialsInUrl(external)) {
      throw new Error('书籍下载地址禁止包含账号或敏感查询凭证。');
    }
    if (parsed.searchParams.has('lumitalk_rss_idx') && !parsed.searchParams.has('lumitalk_rss_item') &&
        book.id && /^rss-\d+-[a-zA-Z0-9_-]+$/.test(book.id)) {
      parsed.searchParams.set('lumitalk_rss_book', book.id);
    }
    return parsed.toString();
  }
  return resolveBookDownloadUrl(catalogUrl, catalog.basePath, book.path);
}

/**
 * 解析书籍真实封面绝对地址（安全防穿越 + SHA-256 前 8 位内容版本缓存参数 `?v=xxxxxxxx`）：
 * 1. 优先使用 `book.coverPath` + `catalog?.coversBasePath ?? './covers/'`；
 * 2. 其次查找 `coversIndex?.covers[book.code]` + `coversIndex.basePath`；
 * 3. 再次使用 OPDS 书源解析出的 `book.coverUrl`（经严格 http/https 与无凭证校验）；
 * 4. 所有已声明地址均不可用时返回 `null`。
 */
export function resolveBookCoverUrl(
  catalogUrl: string,
  book: Pick<BookSourceBookItem, 'code' | 'coverPath' | 'coverSha256' | 'coverUrl'>,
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

  if (coverPath) {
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
      // A malformed relative path must not hide a separately supplied public cover.
    }
  }

  const externalCover = book.coverUrl?.trim();
  if (externalCover) {
    try {
      assertNoTraversal(externalCover, '书籍封面地址');
      const parsed = assertHttpOrHttpsUrl(externalCover, '书籍封面地址');
      if (hasSensitiveCredentialsInUrl(externalCover)) {
        return null;
      }
      return parsed.toString();
    } catch {
      return null;
    }
  }

  return null;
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
    if (!cleanUser) {
      throw new Error('当前书源使用 Basic 鉴权，请先填写访问账号。');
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

function isLocalhostWebPreview(): boolean {
  return getLocalProxyOrigin() !== null;
}

export function getDefaultBookSourceFetch(): BookSourceFetchLike {
  return getDefaultFetch();
}

const GITHUB_TREE_CACHE_FRESH_MS = 30 * 60 * 1000;
const GITHUB_TREE_CACHE_STALE_MS = 24 * 60 * 60 * 1000;
const GITHUB_TREE_CACHE_STORAGE_PREFIX = 'lumitalk:gh_tree_catalog_v1:';
const githubTreeMemoryCache = new Map<string, { savedAt: number; catalog: BookSourceCatalog }>();

function getGitHubTreeCacheKey(source: GitHubEpubTreeSource): string {
  return `${source.owner}/${source.repository}@${source.ref}`.toLowerCase();
}

function readCachedGitHubTreeCatalog(
  source: GitHubEpubTreeSource,
  maxAgeMs: number
): BookSourceCatalog | null {
  const key = getGitHubTreeCacheKey(source);
  const now = Date.now();
  const mem = githubTreeMemoryCache.get(key);
  if (mem && now - mem.savedAt <= maxAgeMs) {
    return mem.catalog;
  }
  if (typeof window !== 'undefined' && typeof window.localStorage !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(`${GITHUB_TREE_CACHE_STORAGE_PREFIX}${key}`);
      if (raw) {
        const parsed = JSON.parse(raw) as { savedAt?: unknown; catalog?: unknown } | null;
        if (
          parsed &&
          typeof parsed.savedAt === 'number' &&
          now - parsed.savedAt <= maxAgeMs &&
          parsed.catalog
        ) {
          const valid = BookSourceCatalogSchema.parse(parsed.catalog);
          githubTreeMemoryCache.set(key, { savedAt: parsed.savedAt, catalog: valid });
          return valid;
        }
      }
    } catch {
      // 忽略损坏缓存
    }
  }
  return null;
}

function writeCachedGitHubTreeCatalog(
  source: GitHubEpubTreeSource,
  catalog: BookSourceCatalog
): void {
  const key = getGitHubTreeCacheKey(source);
  const entry = { savedAt: Date.now(), catalog };
  githubTreeMemoryCache.set(key, entry);
  if (typeof window !== 'undefined' && typeof window.localStorage !== 'undefined') {
    try {
      window.localStorage.setItem(
        `${GITHUB_TREE_CACHE_STORAGE_PREFIX}${key}`,
        JSON.stringify(entry)
      );
    } catch {
      // 忽略存储配额不足
    }
  }
}

function getLocalGitHubBookProxyUrl(target: URL): string | undefined {
  if (
    !isLocalhostWebPreview() ||
    !(
      isHaodooCatalogUrl(target) ||
      parseGitHubEpubTreeSource(target) ||
      isGitHubEpubBlobUrl(target) ||
      isGitHubWebFallbackUrl(target) ||
      isGitHubRawEpubUrl(target)
    )
  ) {
    return;
  }
  return buildLocalProxyUrl(target.href, { redirect: 'error' }) ?? undefined;
}

function hasUnexpectedGitHubResponseUrl(response: Response, target: URL): boolean {
  return response.redirected || Boolean(response.url && response.url !== target.href &&
    response.url !== getLocalGitHubBookProxyUrl(target));
}

function getDefaultFetch(): BookSourceFetchLike {
  if (typeof globalThis.fetch !== 'function') {
    throw new Error('当前运行环境不支持 fetch 网络请求。');
  }
  return async (input, init) => {
    const target = isLocalhostWebPreview() && typeof input === 'string' && /^https:\/\//i.test(input) ? new URL(input) : null;
    if (
      target &&
      (isHaodooCatalogUrl(target) || isGitHubWebFallbackUrl(target)) &&
      init?.redirect === 'error'
    ) {
      const backend = getLocalGitHubBookProxyUrl(target);
      if (backend) return globalThis.fetch.call(globalThis, backend, { ...init, credentials: 'omit' });
    }
    const backend = resolveMangaDexDevApiUrl(input, init) ?? resolveMainlandComicDevUrl(input, init);
    if (backend) {
      return globalThis.fetch.call(globalThis, backend, { ...init, credentials: 'omit' });
    }
    try {
      return await globalThis.fetch.call(globalThis, input, init);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isCorsLikeFetchFailure =
        /failed to fetch|load failed|networkerror when attempting to fetch/i.test(
          msg
        );
      if (
        isCorsLikeFetchFailure &&
        isLocalhostWebPreview() &&
        typeof input === 'string' &&
        /^https:\/\//i.test(input) &&
        !isMangaDexApiUrl(input)
      ) {
        try {
          const target = new URL(input);
          if (typeof window === 'undefined' || target.origin !== window.location?.origin) {
            const strict = init?.redirect === 'error' ? getLocalGitHubBookProxyUrl(target) : undefined;
            const proxyUrl = strict ?? buildLocalProxyUrl(input);
            if (proxyUrl) {
              return await globalThis.fetch.call(globalThis, proxyUrl, init);
            }
          }
        } catch {
          // 忽略代理地址构造失败，回抛原始错误
        }
      }
      throw err;
    }
  };
}

function isBrowserRuntime(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof document !== 'undefined' &&
    typeof navigator !== 'undefined'
  );
}

function formatNetworkFetchError(
  rawMsg: string,
  purpose: 'catalog' | 'download'
): string {
  if (
    isBrowserRuntime() &&
    /failed to fetch|load failed|networkerror when attempting to fetch/i.test(
      rawMsg
    )
  ) {
    return purpose === 'download'
      ? '浏览器跨域策略（CORS）拦截了该第三方书源的电子书直链下载。请在 Android/iOS 客户端下载阅读，或在自建书源（如 Calibre-Web / Kavita）开启 CORS 响应头。'
      : '无法连接到书源（可能是网络不可达，或该第三方书源未开启浏览器 CORS 跨域头；Android/iOS 客户端不受此限制）。';
  }
  return rawMsg;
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

function assertHttpResponseOk(response: Response, authenticated = false): void {
  if (response.status === 401 || response.status === 403) {
    throw new Error(authenticated
      ? '鉴权失败：请检查书源访问 Token 或账号密码'
      : `来源拒绝免登录访问（HTTP ${response.status}），可以重试或换用其他来源。`);
  }
  if (response.status === 429) {
    throw new Error('来源请求过于频繁（HTTP 429），请稍后重试。');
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

  if (format === 'epub' || format === 'docx' || format === 'cbz') {
    const isZip =
      bytes.byteLength >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b;
    if (!isZip) {
      throw new Error(
        `文件格式校验失败：${format.toUpperCase()} 缺少合法 ZIP 文件头（PK），可能已损坏或返回了错误页面。`
      );
    }
    return;
  }

  if (format === 'comic') {
    const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes).trimStart();
    if (!text.startsWith('{') && !text.startsWith('[')) {
      throw new Error(
        '文件格式校验失败：在线漫画清单不是合法 JSON 格式，请检查漫画源地址。'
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

async function runWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const runners = Array.from(
    { length: Math.min(Math.max(1, concurrency), items.length) },
    async () => {
      while (true) {
        const idx = cursor;
        cursor += 1;
        if (idx >= items.length) break;
        results[idx] = await worker(items[idx]!, idx);
      }
    }
  );
  await Promise.all(runners);
  return results;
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

  // 子目录很快时只提交最终结果。慢源至多多渲染一次，避免每本书抵达都重排整个书城。
  let previewTimer: ReturnType<typeof setTimeout> | undefined;
  const schedulePreview = (build: () => BookSourceCatalog) => {
    if (!params.onCatalogPreview || params.isSearchRequest || signal.aborted || previewTimer !== undefined) return;
    previewTimer = setTimeout(() => {
      if (signal.aborted) return;
      const preview = build();
      const result = BookSourceCatalogSchema.safeParse({
        ...preview, books: preview.books.slice(0, 60), nextPageUrl: undefined,
      });
      if (result.success && result.data.books.length) params.onCatalogPreview?.(result.data);
    }, 50);
  };

  try {
    const normalizedCatalogUrl = enhanceMangaDexCatalogUrl(
      normalizeBookSourceCatalogUrl(params.catalogUrl)
    );
    const parsedUrl = assertHttpOrHttpsUrl(normalizedCatalogUrl, '书源目录地址');
    const githubSource = parseGitHubEpubTreeSource(parsedUrl);
    const haodooSource = isHaodooCatalogUrl(parsedUrl);
    const bh3Source = isBh3CatalogUrl(parsedUrl);
    const manhuakuSource = isManhuakuCatalogUrl(parsedUrl);
    const manhuazhijiaSource = isManhuazhijiaCatalogUrl(parsedUrl);
    const manwaSource = isManwaAdultCatalogUrl(parsedUrl);
    const kxManhuaSource = isKxManhuaCatalogUrl(parsedUrl);
    const zaimanhuaSource = isZaimanhuaCatalogUrl(parsedUrl);
    const guazimanhuaSource = isGuazimanhuaCatalogUrl(parsedUrl);
    const bzmangaSource = isBzmangaCatalogUrl(parsedUrl);
    const kanmanSource = isKanmanCatalogUrl(parsedUrl);
    const rehanmanSource = isRehanmanCatalogUrl(parsedUrl);
    const jjmhwSource = isJjmhwCatalogUrl(parsedUrl);
    const hentaiclapSource = isHentaiclapCatalogUrl(parsedUrl);
    const woimhSource = isWoimhCatalogUrl(parsedUrl);
    const godaSource = isGodaCatalogUrl(parsedUrl);
    const manhuauoSource = isManhuauoCatalogUrl(parsedUrl);
    const wmh1234Source = isWmh1234CatalogUrl(parsedUrl);
    const wmanhuaSource = isWmanhuaCatalogUrl(parsedUrl);
    const wordpressComicSource = isWordPressComicCatalogUrl(parsedUrl);
    const novel17kSource = is17kCatalogUrl(parsedUrl);
    const novel17kSearch = is17kSearchUrl(parsedUrl);
    const deqixsSource = isDeqixsCatalogUrl(parsedUrl);
    const kgbookSource = isKgbookCatalogUrl(parsedUrl);
    const txt80Source = isTxt80CatalogUrl(parsedUrl);
    const txt8080Source = isTxt8080CatalogUrl(parsedUrl);
    const libgenSource = isLibgenCatalogUrl(parsedUrl);
    const archiveOrgSource = isArchiveOrgCatalogUrl(parsedUrl);
    const aliceswSource = isAliceswCatalogUrl(parsedUrl);
    const publicWebnovel = getPublicWebnovelCatalogSource(parsedUrl);
    const chineseWikisource = getChineseWikisourceCategory(parsedUrl);
    const cbeta = isCbetaBookCatalogUrl(parsedUrl);
    const anonymousGitHub = Boolean(githubSource) || haodooSource;
    if (anonymousGitHub && params.authType !== 'none') {
      throw new Error('GitHub 公共 EPUB 书库仅支持匿名访问，请选择「无认证」。');
    }
    if (chineseWikisource && params.authType !== 'none') {
      throw new Error('中文维基文库的公开小说目录仅支持匿名访问。');
    }
    if (cbeta && params.authType !== 'none') throw new Error('CBETA 电子书目录仅支持匿名访问。');
    if (bh3Source && params.authType !== 'none') {
      throw new Error('崩坏3 官方漫画目录仅支持匿名访问。');
    }
    if (manhuakuSource && params.authType !== 'none') {
      throw new Error('漫画库的公开目录仅支持匿名访问。');
    }
    if (manhuazhijiaSource && params.authType !== 'none') {
      throw new Error('漫画之家公开漫画目录仅支持匿名访问。');
    }
    if (manwaSource && params.authType !== 'none') {
      throw new Error('漫蛙公开漫画目录仅支持匿名访问。');
    }
    if (kxManhuaSource && params.authType !== 'none') {
      throw new Error('开心看漫画公开目录仅支持匿名访问。');
    }
    if (zaimanhuaSource && params.authType !== 'none') {
      throw new Error('再漫画公开目录仅支持匿名访问。');
    }
    if (guazimanhuaSource && params.authType !== 'none') {
      throw new Error('瓜子漫画公开目录仅支持匿名访问。');
    }
    if (bzmangaSource && params.authType !== 'none') {
      throw new Error('包子漫画公开目录仅支持匿名访问。');
    }
    if (kanmanSource && params.authType !== 'none') {
      throw new Error('看漫公开目录仅支持匿名访问。');
    }
    if (rehanmanSource && params.authType !== 'none') {
      throw new Error('Rehanman 公开目录仅支持匿名访问。');
    }
    if (jjmhwSource && params.authType !== 'none') {
      throw new Error('漫小肆公开目录仅支持匿名访问。');
    }
    if (hentaiclapSource && params.authType !== 'none') {
      throw new Error('HentaiClap 公开目录仅支持匿名访问。');
    }
    if (woimhSource && params.authType !== 'none') {
      throw new Error('我爱漫画公开目录仅支持匿名访问。');
    }
    if (godaSource && params.authType !== 'none') {
      throw new Error('GoDa 漫画公开目录仅支持匿名访问。');
    }
    if (manhuauoSource && params.authType !== 'none') {
      throw new Error('喵趣漫画公开目录仅支持匿名访问。');
    }
    if (wmh1234Source && params.authType !== 'none') {
      throw new Error('漫画1234 公开目录仅支持匿名访问。');
    }
    if (wmanhuaSource && params.authType !== 'none') {
      throw new Error('W漫画 公开目录仅支持匿名访问。');
    }
    if (wordpressComicSource && params.authType !== 'none') {
      throw new Error('177 漫画公开目录仅支持匿名访问。');
    }
    if ((novel17kSource || novel17kSearch) && params.authType !== 'none') {
      throw new Error('17K 小说网公开目录仅支持匿名访问。');
    }
    if (deqixsSource && params.authType !== 'none') {
      throw new Error('得奇小说网公开目录仅支持匿名访问。');
    }
    if (kgbookSource && params.authType !== 'none') {
      throw new Error('苦瓜书盘公开目录仅支持匿名访问。');
    }
    if (txt80Source && params.authType !== 'none') {
      throw new Error('八零电子书公开目录仅支持匿名访问。');
    }
    if (txt8080Source && params.authType !== 'none') {
      throw new Error('8080 电子书公开目录仅支持匿名访问。');
    }
    if (libgenSource && params.authType !== 'none') {
      throw new Error('Libgen 中文出版目录仅支持匿名访问。');
    }
    if (archiveOrgSource && params.authType !== 'none') {
      throw new Error('Internet Archive 中文开放 EPUB 目录仅支持匿名访问。');
    }
    if (aliceswSource && params.authType !== 'none') {
      throw new Error('爱丽丝书屋目录仅支持匿名访问。');
    }
    if (publicWebnovel && params.authType !== 'none') {
      throw new Error('国内公开小说目录仅支持匿名访问。');
    }
    const publicCatalog =
      anonymousGitHub ||
      Boolean(chineseWikisource) ||
      cbeta ||
      bh3Source ||
      manhuakuSource ||
      manhuazhijiaSource ||
      manwaSource ||
      kxManhuaSource ||
      zaimanhuaSource ||
      guazimanhuaSource ||
      bzmangaSource ||
      kanmanSource ||
      rehanmanSource ||
      jjmhwSource ||
      hentaiclapSource ||
      woimhSource ||
      godaSource ||
      manhuauoSource ||
      wmh1234Source ||
      wmanhuaSource ||
      wordpressComicSource ||
      novel17kSource ||
      novel17kSearch ||
      deqixsSource ||
      kgbookSource ||
      txt80Source ||
      txt8080Source ||
      libgenSource ||
      archiveOrgSource ||
      aliceswSource ||
      Boolean(publicWebnovel);
    if (params.authType !== 'none') assertBookCredentialTransport(parsedUrl);
    const authHeaders = buildBookSourceAuthHeaders({
      authType: params.authType,
      username: params.username,
      secret: params.secret,
    });

    const fetchFeedText = async (
      targetUrl: string,
      requestSignal = signal
    ): Promise<{ text: string; contentType: string | null; wpTotalResults?: number; wpTotalPages?: number }> => {
      const targetParsed = assertHttpOrHttpsUrl(targetUrl, '书源目录地址');
      const sameOrigin = targetParsed.origin === parsedUrl.origin;
      const headers: Record<string, string> = {
        Accept: publicWebnovel ? (publicWebnovel.catalogAccept ?? 'text/html')
          : bh3Source || manhuakuSource || manhuazhijiaSource || manwaSource || kxManhuaSource || guazimanhuaSource || bzmangaSource || rehanmanSource || jjmhwSource || hentaiclapSource || woimhSource || godaSource || manhuauoSource || wmh1234Source || wmanhuaSource || novel17kSource || deqixsSource ? 'text/html' : haodooSource ? 'text/csv, text/plain;q=0.9' : githubSource
          ? 'application/vnd.github+json'
          : chineseWikisource || cbeta || novel17kSearch || zaimanhuaSource || kanmanSource ? 'application/json'
            : 'application/json, application/opds+json, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.5',
        ...(sameOrigin ? authHeaders : {}),
      };
      const response = await fetchFn(targetParsed.toString(), {
        method: 'GET',
        headers,
        signal: requestSignal,
        ...(publicCatalog ? { credentials: 'omit', redirect: 'error' } : {}),
      });
      if (anonymousGitHub && hasUnexpectedGitHubResponseUrl(response, targetParsed)) {
        throw new Error('GitHub 书库目录响应跳转到了其他地址。');
      }
      if (anonymousGitHub && (response.status === 429 || (response.status === 403 && response.headers.get('x-ratelimit-remaining') === '0'))) {
        throw new Error('GitHub 公共目录的匿名访问达到频率上限，请稍后再试。');
      }
      assertHttpResponseOk(response, sameOrigin && params.authType !== 'none');
      const bytes = await readResponseBytesWithLimit(
        response,
        BOOK_SOURCE_MAX_CATALOG_BYTES,
        '书源目录文件'
      );
      const contentType =
        response.headers && typeof response.headers.get === 'function'
          ? response.headers.get('content-type')
          : null;
      const readNonNegativeHeader = (name: string): number | undefined => {
        const value = response.headers?.get?.(name);
        if (!value || !/^\d{1,8}$/.test(value)) return undefined;
        const parsed = Number(value);
        return Number.isSafeInteger(parsed) ? parsed : undefined;
      };
      return {
        text: publicWebnovel || deqixsSource || novel17kSource || kgbookSource || txt80Source || txt8080Source
          ? decodeNovelHtmlBytes(bytes, contentType)
          : new TextDecoder('utf-8').decode(bytes),
        contentType,
        ...(readNonNegativeHeader('x-wp-total') !== undefined
          ? { wpTotalResults: readNonNegativeHeader('x-wp-total') }
          : {}),
        ...(readNonNegativeHeader('x-wp-totalpages') !== undefined
          ? { wpTotalPages: readNonNegativeHeader('x-wp-totalpages') }
          : {}),
      };
    };

    const parseOpdsDocument = (
      docText: string,
      docUrl: string,
      contentType: string | null
    ): ParsedOpdsFeed | null => {
      if (looksLikeOpdsXml(docText, contentType)) {
        return parseOpds12AtomXml(docText, docUrl);
      }
      try {
        const parsedJson: unknown = JSON.parse(docText);
        if (looksLikeOpds20Json(parsedJson)) {
          return parseOpds20Json(parsedJson as Record<string, unknown>, docUrl);
        }
      } catch {
        // 非 JSON 忽略
      }
      return null;
    };

    const resolveOpdsSubFeeds = async (
      rootFeed: ParsedOpdsFeed,
      depth: number
    ): Promise<{
      feeds: ParsedOpdsFeed[];
      fallbackBooks: BookSourceBookItem[];
    }> => {
      if (rootFeed.books.length > 0 || depth > 2 || signal.aborted) {
        return { feeds: [rootFeed], fallbackBooks: [] };
      }

      // 优先解析同源单书存根列表（如 Gutenberg search.opds 中的 /ebooks/<id>.opds），不人为限制本页数量
      const seenStubs = new Set<string>();
      const sameOriginStubs = rootFeed.bookDetailLinks.filter((link) => {
        try {
          if (seenStubs.has(link.href) || new URL(link.href).origin !== parsedUrl.origin) return false;
          seenStubs.add(link.href);
          return true;
        } catch {
          return false;
        }
      });

      if (sameOriginStubs.length > 0) {
        const softDeadlineMs = Math.max(
          10_000,
          Math.floor(timeoutMs * OPDS_STUB_SOFT_DEADLINE_RATIO)
        );
        // 详情并发完成时仍然保持源目录的顺序；预览和最终结果各合并一次。
        let readyCount = 0;
        const feedSlots: ParsedOpdsFeed[] = [];
        const fallbackSlots: BookSourceBookItem[] = [];
        const preview = () => buildCatalogFromOpdsFeeds(rootFeed, feedSlots.filter(Boolean), fallbackSlots.filter(Boolean));
        await runWithConcurrency(
          sameOriginStubs,
          OPDS_SUBFEED_CONCURRENCY,
          async (stub, index) => {
            if (signal.aborted) return null;
            const pastSoftDeadline =
              readyCount >= 10 &&
              Date.now() - startedAt >= softDeadlineMs;
            if (!pastSoftDeadline) {
              try {
                const subDoc = await fetchFeedText(stub.href);
                const parsedSub = parseOpdsDocument(
                  subDoc.text,
                  stub.href,
                  subDoc.contentType
                );
                if (parsedSub && parsedSub.books.length > 0) {
                  feedSlots[index] = parsedSub;
                  readyCount++;
                  schedulePreview(preview);
                  return parsedSub;
                }
              } catch {
                // 单个存根拉取失败时尝试使用存根元数据兜底
              }
            }
            if (signal.aborted) return null;
            const synthesized = synthesizeBookFromOpdsStub(stub);
            if (synthesized) {
              fallbackSlots[index] = synthesized;
              schedulePreview(preview);
            }
            return null;
          }
        );
        if (params.signal?.aborted) throw new Error('已取消拉取书源目录。');
        const collectedStubs = feedSlots.filter(Boolean);
        const fallbackBooks = fallbackSlots.filter(Boolean);
        return collectedStubs.length > 0 || fallbackBooks.length > 0
          ? { feeds: collectedStubs, fallbackBooks }
          : { feeds: [rootFeed], fallbackBooks: [] };
      }

      // 远程搜索请求无匹配结果时，严禁跟随通用推荐/热门导航目录返回无关书籍
      if (params.isSearchRequest) {
        return { feeds: [rootFeed], fallbackBooks: [] };
      }

      // 其次按优先级跟随同源导航目录（如 Popular / New / All Books）。
      const sameOriginNavs = [...new Set(rootFeed.navigationLinks.map((link) => link.href))]
        .filter((href) => {
          try {
            return new URL(href).origin === parsedUrl.origin;
          } catch {
            return false;
          }
        })
        .slice(0, OPDS_MAX_NAV_SUBFEEDS);

      if (sameOriginNavs.length === 0 || signal.aborted) {
        return { feeds: [rootFeed], fallbackBooks: [] };
      }

      // 只多读一个相邻分组。快分组可先展示，最终书序、分页和嵌套目录仍按导航优先级选择。
      const collected: ParsedOpdsFeed[] = [];
      const collectedFallbacks: BookSourceBookItem[] = [];
      const available: ParsedOpdsFeed[] = [];
      const navigation = new AbortController();
      const stop = () => navigation.abort();
      signal.addEventListener('abort', stop, { once: true });
      const readGroup = async (index: number) => {
        const href = sameOriginNavs[index];
        if (!href || navigation.signal.aborted) return null;
        try {
          const doc = await fetchFeedText(href, navigation.signal);
          if (navigation.signal.aborted) return null;
          const feed = parseOpdsDocument(doc.text, href, doc.contentType);
          if (feed?.books.length) {
            available[index] = feed;
            schedulePreview(() => buildCatalogFromOpdsFeeds(rootFeed, available.filter(Boolean)));
          }
          return feed;
        } catch {
          return null;
        }
      };
      try {
        let pending = readGroup(0);
        for (let i = 0; i < sameOriginNavs.length && !signal.aborted; i++) {
          const current = pending;
          pending = readGroup(i + 1);
          const subParsed = await current;
          if (!subParsed || signal.aborted) continue;
          if (subParsed.books.length > 0) {
            collected.push(subParsed);
            rootFeed.nextPageUrl ??= subParsed.nextPageUrl;
          } else if (depth < 2) {
            const nested = await resolveOpdsSubFeeds(subParsed, depth + 1);
            const withBooks = nested.feeds.filter((f) => f.books.length > 0);
            if (withBooks.length > 0 || nested.fallbackBooks.length > 0) {
              collected.push(...withBooks);
              collectedFallbacks.push(...nested.fallbackBooks);
              rootFeed.nextPageUrl ??= subParsed.nextPageUrl;
              break;
            }
          }
        }
      } finally {
        signal.removeEventListener('abort', stop);
        stop();
      }

      if (params.signal?.aborted) throw new Error('已取消拉取书源目录。');
      return collected.length > 0 || collectedFallbacks.length > 0
        ? { feeds: collected, fallbackBooks: collectedFallbacks }
        : { feeds: [rootFeed], fallbackBooks: [] };
    };

    const autoPrefetchOpdsPages = async (
      initialCatalog: BookSourceCatalog
    ): Promise<BookSourceCatalog> => {
      const targetBooks =
        params.autoPrefetchTargetBooks ?? OPDS_AUTO_PREFETCH_DEFAULT_BOOKS;
      if (
        params.isSearchRequest ||
        targetBooks <= initialCatalog.books.length ||
        !initialCatalog.nextPageUrl ||
        signal.aborted
      ) {
        return initialCatalog;
      }

      const checkSameOrigin = (candidateUrl: string): boolean => {
        try {
          return new URL(candidateUrl).origin === parsedUrl.origin;
        } catch {
          return false;
        }
      };

      if (!checkSameOrigin(initialCatalog.nextPageUrl)) {
        return initialCatalog;
      }

      const perPage = Math.max(1, initialCatalog.books.length);
      const extraPagesNeeded = Math.min(
        OPDS_AUTO_PREFETCH_MAX_EXTRA_PAGES,
        Math.ceil((targetBooks - initialCatalog.books.length) / perPage)
      );
      if (extraPagesNeeded <= 0) {
        return initialCatalog;
      }

      schedulePreview(() => initialCatalog);
      const fetchAndBuildPage = async (
        pageUrl: string
      ): Promise<BookSourceCatalog | null> => {
        if (signal.aborted || !checkSameOrigin(pageUrl)) {
          return null;
        }
        try {
          const doc = await fetchFeedText(pageUrl);
          const parsedPage = parseOpdsDocument(
            doc.text,
            pageUrl,
            doc.contentType
          );
          if (!parsedPage) return null;
          return buildCatalogFromOpdsFeeds(parsedPage, [parsedPage]);
        } catch {
          return null;
        }
      };

      let merged: BookSourceCatalog = initialCatalog;

      // 数字 ?page=N 分页快速并发预取路径（例如 opds.wol.moe/zh_CN/allVisit.xml?page=2）
      let numericNextPageUrl: URL | null = null;
      let nextPageNum = NaN;
      try {
        const probe = new URL(initialCatalog.nextPageUrl);
        const rawPage = probe.searchParams.get('page');
        if (rawPage && /^\d+$/.test(rawPage)) {
          const parsedNum = Number.parseInt(rawPage, 10);
          if (Number.isSafeInteger(parsedNum) && parsedNum >= 2) {
            numericNextPageUrl = probe;
            nextPageNum = parsedNum;
          }
        }
      } catch {
        numericNextPageUrl = null;
      }

      if (numericNextPageUrl && Number.isFinite(nextPageNum)) {
        const candidateUrls: string[] = [];
        for (let i = 0; i < extraPagesNeeded; i += 1) {
          const pageUrlObj = new URL(numericNextPageUrl.toString());
          pageUrlObj.searchParams.set('page', String(nextPageNum + i));
          const candidateStr = pageUrlObj.toString();
          if (!checkSameOrigin(candidateStr)) break;
          candidateUrls.push(candidateStr);
        }

        const fetchedPages = await runWithConcurrency(
          candidateUrls,
          OPDS_AUTO_PREFETCH_CONCURRENCY,
          async (pageUrl) => {
            if (
              signal.aborted ||
              Date.now() - startedAt >= OPDS_AUTO_PREFETCH_SOFT_BUDGET_MS
            ) {
              return null;
            }
            return fetchAndBuildPage(pageUrl);
          }
        );

        for (const pageCatalog of fetchedPages) {
          if (!pageCatalog) {
            // 保留上一页的 nextPageUrl，便于失败页后续重试
            break;
          }
          if (pageCatalog.books.length === 0) {
            const { nextPageUrl: _drop, ...rest } = merged;
            merged = rest;
            break;
          }
          const { catalog: nextMerged, addedCount } = mergeBookSourceCatalogPages(
            merged,
            pageCatalog
          );
          merged = nextMerged;
          if (
            addedCount === 0 ||
            !merged.nextPageUrl ||
            merged.books.length >= targetBooks ||
            !checkSameOrigin(merged.nextPageUrl)
          ) {
            break;
          }
        }
        return merged;
      }

      // 非数字 ?page=N 分页（如游标/offset 翻页）顺序预取兜底
      for (let i = 0; i < extraPagesNeeded; i += 1) {
        if (
          signal.aborted ||
          Date.now() - startedAt >= OPDS_AUTO_PREFETCH_SOFT_BUDGET_MS ||
          !merged.nextPageUrl ||
          merged.books.length >= targetBooks ||
          !checkSameOrigin(merged.nextPageUrl)
        ) {
          break;
        }
        const pageCatalog = await fetchAndBuildPage(merged.nextPageUrl);
        if (!pageCatalog) {
          break;
        }
        if (pageCatalog.books.length === 0) {
          const { nextPageUrl: _drop, ...rest } = merged;
          merged = rest;
          break;
        }
        const { catalog: nextMerged, addedCount } = mergeBookSourceCatalogPages(
          merged,
          pageCatalog
        );
        merged = nextMerged;
        if (addedCount === 0) {
          break;
        }
      }

      return merged;
    };

    const fetchGitHubWebFallbackCatalog = async (
      source: GitHubEpubTreeSource
    ): Promise<BookSourceCatalog> => {
      const pageUrl = new URL(buildGitHubWebTreePageUrl(source));
      const pageRes = await fetchFn(pageUrl.toString(), {
        method: 'GET',
        headers: { Accept: 'text/html, application/xhtml+xml' },
        signal,
        credentials: 'omit',
        redirect: 'error',
      });
      if (hasUnexpectedGitHubResponseUrl(pageRes, pageUrl)) {
        throw new Error('GitHub 备用目录响应跳转到了其他地址。');
      }
      assertHttpResponseOk(pageRes, false);
      const pageBytes = await readResponseBytesWithLimit(
        pageRes,
        BOOK_SOURCE_MAX_CATALOG_BYTES,
        'GitHub 备用目录页'
      );
      const html = new TextDecoder('utf-8').decode(pageBytes);
      const commitOid = extractGitHubWebCommitOid(html);
      if (!commitOid) {
        throw new Error('未能从 GitHub 页面解析出有效的目录提交标识。');
      }
      const treeListUrl = new URL(buildGitHubWebTreeListUrl(source, commitOid));
      const listRes = await fetchFn(treeListUrl.toString(), {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal,
        credentials: 'omit',
        redirect: 'error',
      });
      if (hasUnexpectedGitHubResponseUrl(listRes, treeListUrl)) {
        throw new Error('GitHub 备用文件列表响应跳转到了其他地址。');
      }
      assertHttpResponseOk(listRes, false);
      const listBytes = await readResponseBytesWithLimit(
        listRes,
        BOOK_SOURCE_MAX_CATALOG_BYTES,
        'GitHub 备用文件列表'
      );
      let rawList: unknown;
      try {
        rawList = JSON.parse(new TextDecoder('utf-8').decode(listBytes));
      } catch {
        throw new Error('GitHub 备用文件列表未返回有效的 JSON 数据。');
      }
      return BookSourceCatalogSchema.parse(
        parseGitHubWebTreeListCatalog(rawList, source, commitOid)
      );
    };

    const upstreamFeedUrl = publicWebnovel?.resolveFetchUrl
      ? publicWebnovel.resolveFetchUrl(parsedUrl)
      : parsedUrl.toString();

    if (githubSource) {
      if (!params.fetchImpl) {
        const cachedFresh = readCachedGitHubTreeCatalog(
          githubSource,
          GITHUB_TREE_CACHE_FRESH_MS
        );
        if (cachedFresh) {
          return {
            catalog: cachedFresh,
            latencyMs: Math.max(0, Date.now() - startedAt),
          };
        }
      }

      try {
        const { text: ghText } = await fetchFeedText(upstreamFeedUrl);
        let githubTree: unknown;
        try {
          githubTree = JSON.parse(ghText);
        } catch {
          throw new Error('GitHub 书库没有返回可识别的 JSON 目录。');
        }
        const catalog = BookSourceCatalogSchema.parse(
          parseGitHubEpubTreeCatalog(githubTree, githubSource)
        );
        if (!params.fetchImpl) {
          writeCachedGitHubTreeCatalog(githubSource, catalog);
        }
        return {
          catalog,
          latencyMs: Math.max(0, Date.now() - startedAt),
        };
      } catch (primaryErr) {
        const errMsg = primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
        const isRateLimitOrForbidden =
          errMsg.includes('达到频率上限') || /\bHTTP\s*(403|429)\b/i.test(errMsg);
        if (!isRateLimitOrForbidden || signal.aborted) {
          throw primaryErr;
        }
        try {
          const fallbackCatalog = await fetchGitHubWebFallbackCatalog(githubSource);
          if (!params.fetchImpl) {
            writeCachedGitHubTreeCatalog(githubSource, fallbackCatalog);
          }
          return {
            catalog: fallbackCatalog,
            latencyMs: Math.max(0, Date.now() - startedAt),
          };
        } catch {
          if (!params.fetchImpl) {
            const cachedStale = readCachedGitHubTreeCatalog(
              githubSource,
              GITHUB_TREE_CACHE_STALE_MS
            );
            if (cachedStale) {
              return {
                catalog: cachedStale,
                latencyMs: Math.max(0, Date.now() - startedAt),
              };
            }
          }
          throw primaryErr;
        }
      }
    }

    const { text, contentType, wpTotalResults, wpTotalPages } = await (async () => {
      if (!libgenSource) return fetchFeedText(upstreamFeedUrl);
      try {
        return await fetchFeedText(upstreamFeedUrl);
      } catch (err) {
        if (signal.aborted) throw err;
        const alt = upstreamFeedUrl.startsWith(LIBGEN_PRIMARY_ORIGIN)
          ? LIBGEN_MIRROR_ORIGIN + upstreamFeedUrl.slice(LIBGEN_PRIMARY_ORIGIN.length)
          : upstreamFeedUrl.startsWith(LIBGEN_MIRROR_ORIGIN)
            ? LIBGEN_PRIMARY_ORIGIN + upstreamFeedUrl.slice(LIBGEN_MIRROR_ORIGIN.length)
            : '';
        if (!alt) throw err;
        return fetchFeedText(alt);
      }
    })();

    if (publicWebnovel) {
      const catalog = BookSourceCatalogSchema.parse(publicWebnovel.parseCatalog(text, parsedUrl));
      const verifyBook = publicWebnovel.getCatalogBookVerifier?.(parsedUrl);
      if (verifyBook) {
        const checked = await Promise.allSettled(catalog.books.map(async (book) => {
          if (!book.downloadUrl) return undefined;
          const bookUrl = new URL(book.downloadUrl);
          if (bookUrl.origin !== parsedUrl.origin || bookUrl.search || !publicWebnovel.matchesBookUrl(bookUrl)) return undefined;
          const detail = await fetchFeedText(bookUrl.href);
          return verifyBook(detail.text, bookUrl) ? book : undefined;
        }));
        if (signal.aborted) throw signal.reason;
        const failure = checked.find((result) => result.status === 'rejected');
        if (failure && checked.every((result) => result.status === 'rejected')) throw failure.reason;
        catalog.books = checked.flatMap((result) => result.status === 'fulfilled' && result.value ? [result.value] : []);
      }
      return {
        catalog,
        latencyMs: Math.max(0, Date.now() - startedAt),
      };
    }

    if (bh3Source) {
      return {
        catalog: BookSourceCatalogSchema.parse(parseBh3ComicCatalog(text)),
        latencyMs: Math.max(0, Date.now() - startedAt),
      };
    }

    if (manhuakuSource) {
      return {
        catalog: BookSourceCatalogSchema.parse(parseManhuakuCatalog(text, parsedUrl)),
        latencyMs: Math.max(0, Date.now() - startedAt),
      };
    }

    if (manhuazhijiaSource) {
      return {
        catalog: BookSourceCatalogSchema.parse(parseManhuazhijiaCatalog(text, parsedUrl)),
        latencyMs: Math.max(0, Date.now() - startedAt),
      };
    }

    if (manwaSource) {
      return {
        catalog: BookSourceCatalogSchema.parse(parseManwaAdultCatalog(text, parsedUrl)),
        latencyMs: Math.max(0, Date.now() - startedAt),
      };
    }

    if (kxManhuaSource) {
      return {
        catalog: BookSourceCatalogSchema.parse(parseKxManhuaCatalog(text, parsedUrl)),
        latencyMs: Math.max(0, Date.now() - startedAt),
      };
    }

    if (zaimanhuaSource) {
      return {
        catalog: BookSourceCatalogSchema.parse(parseZaimanhuaCatalog(text, parsedUrl)),
        latencyMs: Math.max(0, Date.now() - startedAt),
      };
    }

    if (guazimanhuaSource) {
      return {
        catalog: BookSourceCatalogSchema.parse(parseGuazimanhuaCatalog(text, parsedUrl)),
        latencyMs: Math.max(0, Date.now() - startedAt),
      };
    }

    if (bzmangaSource) {
      return {
        catalog: BookSourceCatalogSchema.parse(parseBzmangaCatalog(text, parsedUrl)),
        latencyMs: Math.max(0, Date.now() - startedAt),
      };
    }

    if (kanmanSource) {
      return {
        catalog: BookSourceCatalogSchema.parse(parseKanmanCatalog(text, parsedUrl)),
        latencyMs: Math.max(0, Date.now() - startedAt),
      };
    }

    if (rehanmanSource) {
      return {
        catalog: BookSourceCatalogSchema.parse(parseRehanmanCatalog(text, parsedUrl)),
        latencyMs: Math.max(0, Date.now() - startedAt),
      };
    }

    if (jjmhwSource) {
      return {
        catalog: BookSourceCatalogSchema.parse(parseJjmhwCatalog(text, parsedUrl)),
        latencyMs: Math.max(0, Date.now() - startedAt),
      };
    }

    if (hentaiclapSource) {
      return {
        catalog: BookSourceCatalogSchema.parse(parseHentaiclapCatalog(text, parsedUrl)),
        latencyMs: Math.max(0, Date.now() - startedAt),
      };
    }

    if (woimhSource) {
      return {
        catalog: BookSourceCatalogSchema.parse(parseWoimhCatalog(text, parsedUrl)),
        latencyMs: Math.max(0, Date.now() - startedAt),
      };
    }

    if (godaSource) {
      return {
        catalog: BookSourceCatalogSchema.parse(parseGodaCatalog(text, parsedUrl)),
        latencyMs: Math.max(0, Date.now() - startedAt),
      };
    }

    if (manhuauoSource) {
      return {
        catalog: BookSourceCatalogSchema.parse(parseManhuauoCatalog(text, parsedUrl)),
        latencyMs: Math.max(0, Date.now() - startedAt),
      };
    }

    if (wmh1234Source) {
      return {
        catalog: BookSourceCatalogSchema.parse(parseWmh1234Catalog(text, parsedUrl)),
        latencyMs: Math.max(0, Date.now() - startedAt),
      };
    }

    if (wmanhuaSource) {
      return {
        catalog: BookSourceCatalogSchema.parse(parseWmanhuaCatalog(text, parsedUrl)),
        latencyMs: Math.max(0, Date.now() - startedAt),
      };
    }

    if (novel17kSearch) {
      return {
        catalog: BookSourceCatalogSchema.parse(parse17kSearchJson(text, parsedUrl)),
        latencyMs: Math.max(0, Date.now() - startedAt),
      };
    }

    if (novel17kSource) {
      const baseCatalog = parse17kCatalog(text, parsedUrl);
      if (parsedUrl.toString() === NOVEL_17K_UNIFIED_CATALOG_URL && !params.isSearchRequest) {
        schedulePreview(() => baseCatalog);
        const extraResults = await Promise.allSettled(
          NOVEL_17K_EXTRA_GENRE_URLS.map(async (genreUrl) => {
            const subDoc = await fetchFeedText(genreUrl);
            return parse17kCatalog(subDoc.text, genreUrl);
          })
        );
        const extras = extraResults.flatMap((result) =>
          result.status === 'fulfilled' ? [result.value] : []
        );
        return {
          catalog: BookSourceCatalogSchema.parse(
            mergeNovelGenreCatalogs(baseCatalog, extras, '17K 小说网')
          ),
          latencyMs: Math.max(0, Date.now() - startedAt),
        };
      }
      return {
        catalog: BookSourceCatalogSchema.parse(baseCatalog),
        latencyMs: Math.max(0, Date.now() - startedAt),
      };
    }

    if (deqixsSource) {
      const baseCatalog = parseDeqixsCatalog(text, parsedUrl);
      if (parsedUrl.toString() === DEQIXS_UNIFIED_CATALOG_URL && !params.isSearchRequest) {
        schedulePreview(() => baseCatalog);
        const extraResults = await Promise.allSettled(
          DEQIXS_EXTRA_GENRE_URLS.map(async (genreUrl) => {
            const subDoc = await fetchFeedText(genreUrl);
            return parseDeqixsCatalog(subDoc.text, genreUrl);
          })
        );
        const extras = extraResults.flatMap((result) =>
          result.status === 'fulfilled' ? [result.value] : []
        );
        return {
          catalog: BookSourceCatalogSchema.parse(
            mergeNovelGenreCatalogs(baseCatalog, extras, '得奇小说网')
          ),
          latencyMs: Math.max(0, Date.now() - startedAt),
        };
      }
      return {
        catalog: BookSourceCatalogSchema.parse(baseCatalog),
        latencyMs: Math.max(0, Date.now() - startedAt),
      };
    }

    if (libgenSource) {
      const fetchWithMirror = async (rawUrl: string): Promise<string> => {
        try {
          return (await fetchFeedText(rawUrl)).text;
        } catch (err) {
          if (signal.aborted || !rawUrl.startsWith(LIBGEN_PRIMARY_ORIGIN)) throw err;
          const mirrorUrl = LIBGEN_MIRROR_ORIGIN + rawUrl.slice(LIBGEN_PRIMARY_ORIGIN.length);
          return (await fetchFeedText(mirrorUrl)).text;
        }
      };
      const baseCatalog = parseLibgenCatalog(text, parsedUrl);
      if (parsedUrl.toString() === LIBGEN_CATALOG_URL && !params.isSearchRequest) {
        schedulePreview(() => baseCatalog);
        const extraResults = await Promise.allSettled(
          LIBGEN_EXTRA_SECTION_URLS.map(async (sectionUrl) => {
            const subHtml = await fetchWithMirror(sectionUrl);
            return parseLibgenCatalog(subHtml, new URL(sectionUrl));
          })
        );
        const extras = extraResults.flatMap((result) =>
          result.status === 'fulfilled' ? [result.value] : []
        );
        return {
          catalog: BookSourceCatalogSchema.parse(
            mergeNovelGenreCatalogs(baseCatalog, extras, 'Libgen 中文出版')
          ),
          latencyMs: Math.max(0, Date.now() - startedAt),
        };
      }
      return {
        catalog: BookSourceCatalogSchema.parse(baseCatalog),
        latencyMs: Math.max(0, Date.now() - startedAt),
      };
    }

    if (archiveOrgSource) {
      return {
        catalog: BookSourceCatalogSchema.parse(parseArchiveOrgCatalog(text, parsedUrl)),
        latencyMs: Math.max(0, Date.now() - startedAt),
      };
    }

    if (aliceswSource) {
      return {
        catalog: BookSourceCatalogSchema.parse(parseAliceswCatalog(text, parsedUrl)),
        latencyMs: Math.max(0, Date.now() - startedAt),
      };
    }

    if (kgbookSource) {
      return {
        catalog: BookSourceCatalogSchema.parse(parseKgbookCatalog(text, parsedUrl)),
        latencyMs: Math.max(0, Date.now() - startedAt),
      };
    }

    if (txt8080Source) {
      return {
        catalog: BookSourceCatalogSchema.parse(parseTxt8080Catalog(text, parsedUrl)),
        latencyMs: Math.max(0, Date.now() - startedAt),
      };
    }

    if (txt80Source) {
      const baseCatalog = parseTxt80Catalog(text, parsedUrl);
      if (parsedUrl.toString() === TXT80_CATALOG_URL && !params.isSearchRequest) {
        schedulePreview(() => baseCatalog);
        const extraResults = await Promise.allSettled(
          TXT80_EXTRA_SECTION_URLS.map(async (sectionUrl) => {
            const subDoc = await fetchFeedText(sectionUrl);
            return parseTxt80Catalog(subDoc.text, new URL(sectionUrl));
          })
        );
        const extras = extraResults.flatMap((result) =>
          result.status === 'fulfilled' ? [result.value] : []
        );
        return {
          catalog: BookSourceCatalogSchema.parse(
            mergeNovelGenreCatalogs(baseCatalog, extras, '八零电子书')
          ),
          latencyMs: Math.max(0, Date.now() - startedAt),
        };
      }
      return {
        catalog: BookSourceCatalogSchema.parse(baseCatalog),
        latencyMs: Math.max(0, Date.now() - startedAt),
      };
    }

    if (haodooSource) {
      return {
        catalog: BookSourceCatalogSchema.parse(parseHaodooCatalog(text)),
        latencyMs: Math.max(0, Date.now() - startedAt),
      };
    }

    // 1. 优先识别 OPDS 1.2 Atom XML，若未检出电子书则优雅尝试 RSS/Atom 网络条漫源
    if (looksLikeOpdsXml(text, contentType) || looksLikeRssOrAtomXml(text, contentType)) {
      if (looksLikeOpdsXml(text, contentType)) {
        const rootFeed = parseOpds12AtomXml(text, parsedUrl.toString());
        const resolved = await resolveOpdsSubFeeds(rootFeed, 0);
        let rawCatalog = buildCatalogFromOpdsFeeds(
          rootFeed,
          resolved.feeds,
          resolved.fallbackBooks
        );
        if (rawCatalog.books.length > 0 || params.isSearchRequest) {
          const unifiedSpec = !params.isSearchRequest
            ? UNIFIED_OPDS_SPECS.get(parsedUrl.toString())
            : undefined;
          let mergedUnified = false;
          if (unifiedSpec && rawCatalog.books.length > 0) {
            schedulePreview(() => rawCatalog);
            const extraResults = await Promise.allSettled(
              unifiedSpec.extras.map(async (section) => {
                const subDoc = await fetchFeedText(section.url);
                const parsedSub = parseOpdsDocument(subDoc.text, section.url, subDoc.contentType);
                if (!parsedSub) return { category: section.category, books: [] as BookSourceBookItem[] };
                const stubBooks = section.synthesizeStubs
                  ? parsedSub.bookDetailLinks
                      .map((stub) => synthesizeBookFromOpdsStub(stub))
                      .filter((book): book is BookSourceBookItem => book !== null)
                  : [];
                return {
                  category: section.category,
                  books: [...parsedSub.books, ...stubBooks],
                  ...(parsedSub.nextPageUrl ? { nextPageUrl: parsedSub.nextPageUrl } : {}),
                };
              })
            );
            const nonEmptyExtras = extraResults.flatMap((result) =>
              result.status === 'fulfilled' && result.value.books.length > 0
                ? [result.value]
                : []
            );
            if (nonEmptyExtras.length > 0) {
              rawCatalog = mergeUnifiedOpdsCatalogs(rawCatalog, unifiedSpec, nonEmptyExtras);
              mergedUnified = true;
            }
          }
          if (!mergedUnified && !params.isSearchRequest && rootFeed.books.length > 0) {
            rawCatalog = await autoPrefetchOpdsPages(rawCatalog);
          }
          const validatedOpds = BookSourceCatalogSchema.parse(rawCatalog);
          return {
            catalog: validatedOpds,
            latencyMs: Math.max(0, Date.now() - startedAt),
          };
        }
      }
      const rssComicCatalog = parseComicRssOrAtomCatalog(
        text,
        parsedUrl.toString()
      );
      if (rssComicCatalog && rssComicCatalog.books.length > 0) {
        const validatedRssComic = BookSourceCatalogSchema.parse(rssComicCatalog);
        if (params.authType === 'none') rememberPublicComicFeed(parsedUrl.toString(), text);
        return {
          catalog: validatedRssComic,
          latencyMs: Math.max(0, Date.now() - startedAt),
        };
      }
      throw new Error(
        'OPDS / RSS 目录解析完成，但未发现可直接下载的电子书或漫画图片（请检查具体子目录链接）。'
      );
    }

    // 2. JSON 格式：支持晴语 v1、OPDS 2.0、MangaDex API v5、Pepper&Carrot 开源漫画
    let rawJson: unknown;
    try {
      rawJson = JSON.parse(text);
    } catch {
      throw new Error(
        '书源目录解析失败：返回内容既不是合法 JSON（catalog.json / OPDS 2.0 / MangaDex / Pepper&Carrot），也不是标准 OPDS / RSS XML。'
      );
    }

    if (chineseWikisource) {
      const catalog = BookSourceCatalogSchema.parse(parseChineseWikisourceCatalog(rawJson, parsedUrl));
      return { catalog, latencyMs: Math.max(0, Date.now() - startedAt) };
    }
    if (cbeta) {
      const catalog = BookSourceCatalogSchema.parse(parseCbetaBookCatalog(rawJson, parsedUrl));
      return { catalog, latencyMs: Math.max(0, Date.now() - startedAt) };
    }

    if (wordpressComicSource) {
      const catalog = BookSourceCatalogSchema.parse(parseWordPressComicCatalog(rawJson, parsedUrl, {
        totalResults: wpTotalResults,
        totalPages: wpTotalPages,
      }));
      return { catalog, latencyMs: Math.max(0, Date.now() - startedAt) };
    }

    if (looksLikeMangaDexMangaCollection(rawJson)) {
      const mdCatalog = parseMangaDexCatalog(
        rawJson as Record<string, unknown>,
        parsedUrl.toString()
      );
      const validatedMd = BookSourceCatalogSchema.parse(mdCatalog);
      return {
        catalog: validatedMd,
        latencyMs: Math.max(0, Date.now() - startedAt),
      };
    }

    if (looksLikePepperCarrotEpisodes(rawJson, parsedUrl.toString())) {
      const pcCatalog = parsePepperCarrotCatalog(
        rawJson as { name: string; total_pages: number; translated_languages?: string[] }[],
        parsedUrl.toString()
      );
      const validatedPc = BookSourceCatalogSchema.parse(pcCatalog);
      if (params.authType === 'none') rememberPublicComicFeed(parsedUrl.toString(), text);
      return {
        catalog: validatedPc,
        latencyMs: Math.max(0, Date.now() - startedAt),
      };
    }

    const validatedV1 = await validateBookCatalog(rawJson, signal);
    if (validatedV1.success) {
      return {
        catalog: validatedV1.data,
        latencyMs: Math.max(0, Date.now() - startedAt),
      };
    }

    if (looksLikeOpds20Json(rawJson)) {
      const rootOpds2 = parseOpds20Json(
        rawJson as Record<string, unknown>,
        parsedUrl.toString()
      );
      const resolved = await resolveOpdsSubFeeds(rootOpds2, 0);
      let rawCatalog = buildCatalogFromOpdsFeeds(
        rootOpds2,
        resolved.feeds,
        resolved.fallbackBooks
      );
      if (rawCatalog.books.length === 0 && !params.isSearchRequest) {
        throw new Error(
          'OPDS 2.0 目录解析完成，但未发现可直接下载的 EPUB / PDF / TXT 书籍。'
        );
      }
      if (!params.isSearchRequest && rootOpds2.books.length > 0) {
        rawCatalog = await autoPrefetchOpdsPages(rawCatalog);
      }
      const validatedOpds2 = BookSourceCatalogSchema.parse(rawCatalog);
      return {
        catalog: validatedOpds2,
        latencyMs: Math.max(0, Date.now() - startedAt),
      };
    }

    const issueSummary = validatedV1.error.issues
      .slice(0, 3)
      .map(
        (issue) =>
          `${issue.path.map(String).join('.') || 'catalog'}: ${issue.message}`
      )
      .join('；');
    throw new Error(`书源目录协议校验失败（需符合协议 v1）：${issueSummary}`);
  } catch (err) {
    if (isTimedOut()) {
      throw new Error('连接书源目录超时，请检查网络或书源地址是否可达。');
    }
    if (params.signal?.aborted) {
      throw new Error('已取消拉取书源目录。');
    }
    const rawMsg = err instanceof Error ? err.message : String(err);
    throw new Error(
      sanitizeBookSourceErrorMessage(
        formatNetworkFetchError(rawMsg, 'catalog'),
        sensitiveValues
      )
    );
  } finally {
    if (previewTimer !== undefined) clearTimeout(previewTimer);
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

async function downloadBh3VolumePayload(
  bookUrl: string,
  bookId: string,
  fetchFn: BookSourceFetchLike,
  signal: AbortSignal
): Promise<ComicVolumeDownloadPayload> {
  const readText = async (url: string, accept: string): Promise<string> => {
    if (signal.aborted) throw new Error('已取消下载漫画清单。');
    const response = await fetchFn(url, {
      method: 'GET', headers: { Accept: accept }, signal, credentials: 'omit', redirect: 'error',
    });
    assertHttpResponseOk(response, false);
    const bytes = await readResponseBytesWithLimit(response, BOOK_SOURCE_MAX_CATALOG_BYTES, '崩坏3 漫画清单');
    return new TextDecoder('utf-8').decode(bytes);
  };
  const entries = parseBh3ComicChapters(await readText(buildBh3ChaptersUrl(bookId), 'application/json'), bookId);
  if (!entries.length) throw new Error('这部崩坏3 漫画暂无可阅读章节。');
  const workHtml = await readText(bookUrl, 'text/html');
  const chapters: ComicVolumeDownloadChapter[] = [];
  const concurrency = 3;
  for (let offset = 0; offset < entries.length; offset += concurrency) {
    const batch = await Promise.all(entries.slice(offset, offset + concurrency).map(async (entry) => {
      const html = await readText(buildBh3ChapterUrl(bookId, entry.id), 'text/html');
      return { chapterTitle: entry.title, pages: parseBh3ComicPages(html, bookId, entry.id) };
    }));
    chapters.push(...batch);
  }
  return {
    kind: 'lumitalk_comic_volume_v1',
    title: parseBh3ComicTitle(workHtml),
    author: '米哈游',
    layoutHint: 'comic_ltr',
    chapters,
  };
}

const WOL_EPUB_CHUNK_BYTES = 2 * 1024 * 1024;
const WOL_EPUB_CONCURRENCY = 3;

function isWolEpubAcquisition(url: URL): boolean {
  return url.origin === 'https://opds.wol.moe' && !url.username && !url.password && !url.search && !url.hash &&
    /^\/zh_(?:CN|TW)\/epub\/\d{1,12}\.epub$/.test(url.pathname);
}

async function readWolEpub(
  url: URL,
  fetchFn: BookSourceFetchLike,
  signal: AbortSignal,
  maxBytes: number,
  onProgress?: (progress: BookSourceDownloadProgress) => void,
): Promise<{ bytes: Uint8Array; contentType: string | null }> {
  let target = url.href;
  const readRange = async (start: number, end: number, total?: number, etag?: string) => {
    for (let attempt = 0; ; attempt += 1) {
      const request = createCombinedAbortSignal(25_000, signal);
      try {
        const response = await fetchFn(target, {
          method: 'GET',
          headers: { Accept: 'application/epub+zip', Range: `bytes=${start}-${end}` },
          credentials: 'omit',
          signal: request.signal,
        });
        assertHttpResponseOk(response, false);
        if (response.status === 200 && start === 0) {
          return {
            bytes: await readResponseBytesWithLimit(response, maxBytes, '轻小说整卷文件', onProgress),
            contentType: response.headers.get('content-type'),
          };
        }
        const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get('content-range') ?? '');
        const whole = Number(range?.[3]);
        const last = Math.min(end, whole - 1);
        const version = response.headers.get('etag') ?? undefined;
        if (response.status !== 206 || !Number.isSafeInteger(whole) || whole < 1 ||
            Number(range?.[1]) !== start || Number(range?.[2]) !== last ||
            (total !== undefined && whole !== total) || (etag !== undefined && version !== etag)) {
          await response.body?.cancel();
          throw new Error('轻小说分段下载地址或文件版本已变更，请重新下载。');
        }
        if (whole > maxBytes) {
          await response.body?.cancel();
          throw new Error(`书籍体积超出单本下载上限（${formatLimitMb(whole)} > ${formatLimitMb(maxBytes)}）。`);
        }
        const bytes = await readResponseBytesWithLimit(response, last - start + 1, '轻小说分段文件');
        if (bytes.length !== last - start + 1) throw new Error('轻小说分段文件不完整。');
        return { bytes, contentType: response.headers.get('content-type'), total: whole, etag: version, url: response.url };
      } catch (error) {
        if (attempt || signal.aborted || !(request.isTimedOut() || error instanceof TypeError ||
          (error instanceof Error && /HTTP (?:502|503|504)/.test(error.message)))) throw error;
      } finally {
        request.cleanup();
      }
    }
  };

  const first = await readRange(0, WOL_EPUB_CHUNK_BYTES - 1);
  if (first.total === undefined) return first;
  const total = first.total;
  onProgress?.({ loadedBytes: first.bytes.length, totalBytes: total, ratio: first.bytes.length / total });
  if (total === first.bytes.length) return first;
  if (first.url) {
    const cdn = new URL(first.url);
    if (cdn.origin === 'https://opds-epub.wol.moe' && !cdn.search && !cdn.hash &&
        /^\/\d{1,12}_zh_(?:CN|TW)_[a-z0-9]+\.epub$/i.test(cdn.pathname)) target = cdn.href;
  }
  const bytes = new Uint8Array(total);
  bytes.set(first.bytes);
  let loaded = first.bytes.length;
  for (let offset = loaded; offset < total; offset += WOL_EPUB_CHUNK_BYTES * WOL_EPUB_CONCURRENCY) {
    const offsets = Array.from({ length: WOL_EPUB_CONCURRENCY }, (_, index) => offset + index * WOL_EPUB_CHUNK_BYTES)
      .filter((start) => start < total);
    await Promise.all(offsets.map(async (start) => {
      const part = await readRange(start, Math.min(start + WOL_EPUB_CHUNK_BYTES, total) - 1, total, first.etag);
      bytes.set(part.bytes, start);
      loaded += part.bytes.length;
      onProgress?.({ loadedBytes: loaded, totalBytes: total, ratio: loaded / total });
    }));
  }
  return { bytes, contentType: first.contentType };
}

export async function downloadBookBytes(
  params: DownloadBookBytesParams
): Promise<DownloadBookBytesResult> {
  const sensitiveValues = buildSensitiveList(params);
  const fetchFn = params.fetchImpl ?? getDefaultFetch();
  const maxBytes =
    params.maxBytes ??
    (params.format === 'cbz'
      ? BOOK_SOURCE_MAX_COMIC_BYTES
      : BOOK_SOURCE_MAX_BOOK_BYTES);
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
    const wolEpub = params.format === 'epub' && params.authType === 'none' && isWolEpubAcquisition(parsedUrl);
    if (wolEpub) {
      const { bytes, contentType } = await readWolEpub(parsedUrl, fetchFn, signal, maxBytes, params.onProgress);
      assertBookFormatMagicBytes('epub', bytes, { contentType, expectedSha256: params.expectedSha256 });
      const sha256 = await computeSha256Hex(bytes);
      const expectedHash = params.expectedSha256?.trim().toLowerCase();
      if (expectedHash && sha256.toLowerCase() !== expectedHash) {
        throw new Error('文件完整性校验失败（SHA-256 哈希不匹配）：文件内容可能已损坏或被篡改。');
      }
      return { bytes, sha256 };
    }
    const githubBlobEpub = params.format === 'epub' && isGitHubEpubBlobUrl(parsedUrl);
    const githubRawEpub = params.format === 'epub' && isGitHubRawEpubUrl(parsedUrl);
    const githubEpub = githubBlobEpub || githubRawEpub;
    if (githubEpub && params.authType !== 'none') {
      throw new Error('GitHub 公共 EPUB 下载仅支持匿名访问。');
    }
    const bh3BookId = params.format === 'comic' ? readBh3BookId(parsedUrl) : null;
    const kxManhuaWorkId = params.format === 'comic' ? getKxManhuaWorkId(parsedUrl.href) : null;
    const wordpressComicPostId = params.format === 'comic' ? getWordPressComicPostId(parsedUrl.toString()) : null;
    if (bh3BookId && params.authType !== 'none') {
      throw new Error('崩坏3 官方漫画仅支持匿名访问。');
    }
    if (wordpressComicPostId && params.authType !== 'none') {
      throw new Error('177 漫画公开图集仅支持匿名访问。');
    }
    if (kxManhuaWorkId && params.authType !== 'none') {
      throw new Error('开心看漫画公开漫画仅支持匿名访问。');
    }
    const libgenEpub = params.format === 'epub' && isLibgenAdsUrl(parsedUrl);
    if (libgenEpub && params.authType !== 'none') {
      throw new Error('Libgen EPUB 下载仅支持匿名访问。');
    }
    if (libgenEpub) {
      const { bytes, contentType } = await downloadLibgenEpubBytes({
        adsUrl: parsedUrl,
        fetchImpl: fetchFn,
        signal,
        maxBytes,
        onProgress: params.onProgress,
      });
      assertBookFormatMagicBytes('epub', bytes, { contentType, expectedSha256: params.expectedSha256 });
      const sha256 = await computeSha256Hex(bytes);
      return { bytes, sha256 };
    }
    const archiveOrgEpub = params.format === 'epub' && isArchiveOrgBookMetadataUrl(parsedUrl);
    if (archiveOrgEpub && params.authType !== 'none') {
      throw new Error('Internet Archive 中文开放 EPUB 下载仅支持匿名访问。');
    }
    if (archiveOrgEpub) {
      const { bytes, contentType } = await downloadArchiveOrgEpubBytes({
        metadataUrl: parsedUrl,
        fetchImpl: fetchFn,
        signal,
        maxBytes,
        onProgress: params.onProgress,
      });
      assertBookFormatMagicBytes('epub', bytes, { contentType, expectedSha256: params.expectedSha256 });
      const sha256 = await computeSha256Hex(bytes);
      return { bytes, sha256 };
    }
    const aliceswBook = params.format === 'txt' && isAliceswBookChaptersUrl(parsedUrl);
    if (aliceswBook && params.authType !== 'none') {
      throw new Error('爱丽丝书屋仅支持匿名访问。');
    }
    if (aliceswBook) {
      const bytes = await downloadAliceswBookBytes({
        chaptersUrl: parsedUrl,
        fetchImpl: fetchFn,
        signal,
        maxBytes,
      });
      const sha256 = await computeSha256Hex(bytes);
      return { bytes, sha256 };
    }
    const kgbookEpub = params.format === 'epub' && isKgbookBookUrl(parsedUrl);
    if (kgbookEpub && params.authType !== 'none') {
      throw new Error('苦瓜书盘 EPUB 下载仅支持匿名访问。');
    }
    if (kgbookEpub) {
      const { bytes, contentType } = await downloadKgbookEpubBytes({
        bookUrl: parsedUrl,
        fetchImpl: fetchFn,
        signal,
        maxBytes,
        onProgress: params.onProgress,
      });
      assertBookFormatMagicBytes('epub', bytes, { contentType, expectedSha256: params.expectedSha256 });
      const sha256 = await computeSha256Hex(bytes);
      return { bytes, sha256 };
    }
    const txt80Book = params.format === 'txt' && isTxt80BookUrl(parsedUrl);
    if (txt80Book && params.authType !== 'none') {
      throw new Error('八零电子书 TXT 下载仅支持匿名访问。');
    }
    if (txt80Book) {
      const bytes = await downloadTxt80Bytes({
        bookUrl: parsedUrl,
        fetchImpl: fetchFn,
        signal,
        maxBytes,
        onProgress: params.onProgress,
      });
      const sha256 = await computeSha256Hex(bytes);
      return { bytes, sha256 };
    }
    const txt8080Book = params.format === 'txt' && isTxt8080BookUrl(parsedUrl);
    if (txt8080Book && params.authType !== 'none') {
      throw new Error('8080 电子书 TXT 下载仅支持匿名访问。');
    }
    if (txt8080Book) {
      const bytes = await downloadTxt8080Bytes({
        bookUrl: parsedUrl,
        fetchImpl: fetchFn,
        signal,
        maxBytes,
        onProgress: params.onProgress,
      });
      const sha256 = await computeSha256Hex(bytes);
      return { bytes, sha256 };
    }
    const mainlandNovelTxt = params.format === 'txt' && isMainlandNovelBookUrl(parsedUrl);
    if (mainlandNovelTxt && params.authType !== 'none') {
      throw new Error('国内公开小说仅支持匿名访问。');
    }
    if (mainlandNovelTxt) {
      const bytes = await downloadMainlandNovelTxtBytes({
        url: parsedUrl.toString(),
        fetchImpl: fetchFn,
        signal,
        onProgress: params.onProgress,
      });
      if (bytes.byteLength > maxBytes) {
        throw new Error(`书籍体积超出单本下载上限（${formatLimitMb(bytes.byteLength)} > ${formatLimitMb(maxBytes)}）。`);
      }
      const sha256 = await computeSha256Hex(bytes);
      return { bytes, sha256 };
    }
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

    // 在线漫画协议（format === 'comic'）：按来源协议动态生成标准化 ComicVolumeDownloadPayload JSON
    if (params.format === 'comic') {
      let payloadObj: unknown | null = null;
      const isRssVolume = parsedUrl.searchParams.has('lumitalk_rss_mode') ||
        parsedUrl.searchParams.has('lumitalk_rss_idx');
      if (bh3BookId) {
        payloadObj = await downloadBh3VolumePayload(parsedUrl.toString(), bh3BookId, fetchFn, signal);
      } else if (wordpressComicPostId) {
        const response = await fetchFn(parsedUrl.toString(), {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal,
          credentials: 'omit',
          redirect: 'error',
        });
        assertHttpResponseOk(response, false);
        const postBytes = await readResponseBytesWithLimit(
          response,
          BOOK_SOURCE_MAX_CATALOG_BYTES,
          '177 漫画作品详情',
          params.onProgress,
        );
        const postJson = JSON.parse(new TextDecoder('utf-8').decode(postBytes)) as unknown;
        payloadObj = buildWordPressComicVolumePayload(postJson);
      } else if (kxManhuaWorkId) {
        let catalogUrl: URL | null = null;
        try { catalogUrl = params.catalogUrl ? new URL(params.catalogUrl) : null; } catch { catalogUrl = null; }
        if (!catalogUrl || !isKxManhuaCatalogUrl(catalogUrl) || !isKxManhuaPublicPageUrl(parsedUrl)) {
          throw new Error('开心看漫画下载地址与公开目录不匹配。');
        }
        const fetchHtml = async (url: string): Promise<string> => {
          let target: URL;
          try { target = new URL(url); } catch { throw new Error('开心看漫画正文地址无效。'); }
          if (!isKxManhuaPublicPageUrl(target)) throw new Error('开心看漫画正文地址不属于已验证页面。');
          const response = await fetchFn(target.href, {
            method: 'GET',
            headers: { Accept: 'text/html' },
            signal,
            credentials: 'omit',
            redirect: 'error',
          });
          assertHttpResponseOk(response, false);
          const bytes = await readResponseBytesWithLimit(
            response,
            BOOK_SOURCE_MAX_CATALOG_BYTES,
            '开心看漫画正文',
            params.onProgress,
          );
          return new TextDecoder('utf-8').decode(bytes);
        };
        payloadObj = await buildKxManhuaVolumePayload(parsedUrl.href, fetchHtml);
      } else if (isMangaDexApiUrl(parsedUrl.toString()) && /\/manga\/[^/]+\/feed/i.test(parsedUrl.pathname)) {
        payloadObj = await downloadMangaDexVolumePayload({
          feedUrl: parsedUrl.toString(),
          chineseOnly: requiresMangaDexChinese(params.catalogUrl),
          fetchImpl: fetchFn,
          signal,
        });
      } else if (!isRssVolume && /(^|\.)peppercarrot\.com$/i.test(parsedUrl.hostname)) {
        const cleanUrl = `${parsedUrl.origin}${parsedUrl.pathname}`;
        const pcRes = await fetchFn(cleanUrl, {
          method: 'GET',
          headers: { Accept: 'application/json', ...authHeaders },
          signal,
        });
        assertHttpResponseOk(pcRes, shouldForwardAuth);
        const pcBytes = await readResponseBytesWithLimit(
          pcRes,
          BOOK_SOURCE_MAX_CATALOG_BYTES,
          '漫画目录文件',
          params.onProgress
        );
        const episodes = JSON.parse(new TextDecoder('utf-8').decode(pcBytes)) as {
          name: string;
          total_pages: number;
          translated_languages?: string[];
        }[];
        payloadObj = buildPepperCarrotVolumePayload(episodes, parsedUrl.toString());
      } else if (isRssVolume) {
        const cleanRss = new URL(parsedUrl.toString());
        cleanRss.searchParams.delete('lumitalk_rss_mode');
        cleanRss.searchParams.delete('lumitalk_rss_idx');
        cleanRss.searchParams.delete('lumitalk_rss_item');
        cleanRss.searchParams.delete('lumitalk_rss_book');
        const rssRes = await fetchFn(cleanRss.toString(), {
          method: 'GET',
          headers: {
            Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*',
            ...authHeaders,
          },
          signal,
        });
        assertHttpResponseOk(rssRes, shouldForwardAuth);
        const rssBytes = await readResponseBytesWithLimit(
          rssRes,
          BOOK_SOURCE_MAX_CATALOG_BYTES,
          '漫画订阅源',
          params.onProgress
        );
        const rssText = new TextDecoder('utf-8').decode(rssBytes);
        payloadObj = buildComicRssVolumePayload(rssText, parsedUrl.toString());
      }

      if (payloadObj) {
        const encoded = new TextEncoder().encode(JSON.stringify(payloadObj));
        params.onProgress?.({
          loadedBytes: encoded.byteLength,
          totalBytes: encoded.byteLength,
          ratio: 1,
        });
        const sha256 = await computeSha256Hex(encoded);
        return { bytes: encoded, sha256 };
      }
    }

    const response = await fetchFn(parsedUrl.toString(), {
      method: 'GET',
      headers: {
        ...authHeaders,
        ...(githubBlobEpub
          ? { Accept: 'application/vnd.github.raw+json' }
          : githubRawEpub
            ? { Accept: 'application/epub+zip, application/octet-stream, */*' }
            : {}),
      },
      signal,
      ...(githubEpub ? { credentials: 'omit', redirect: 'error' } : {}),
    });

    if (githubEpub && hasUnexpectedGitHubResponseUrl(response, parsedUrl)) {
      throw new Error('GitHub 书籍下载响应跳转到了其他地址。');
    }
    if (githubEpub && (response.status === 429 ||
      (response.status === 403 && response.headers.get('x-ratelimit-remaining') === '0'))) {
      throw new Error('GitHub 匿名访问已达到频率上限，请稍后再试。');
    }
    if (response.status === 202) {
      throw new Error('书籍文件正在由书源生成，请稍后再试。');
    }
    assertHttpResponseOk(response, shouldForwardAuth);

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
    throw new Error(
      sanitizeBookSourceErrorMessage(
        formatNetworkFetchError(rawMsg, 'download'),
        sensitiveValues
      )
    );
  } finally {
    cleanup();
  }
}

export function buildOpdsSearchUrl(
  searchUrlTemplate: string,
  query: string,
  catalogUrl: string
): string {
  const cleanQuery = query.trim();
  if (!cleanQuery) {
    throw new Error('请输入要搜索的关键词。');
  }
  const trimmedTemplate = searchUrlTemplate.trim();
  if (!trimmedTemplate || !/\{searchTerms\}/i.test(trimmedTemplate)) {
    throw new Error('当前书源不支持远程搜索模板。');
  }
  const rawUrl = trimmedTemplate.replace(
    /\{searchTerms\}/gi,
    encodeURIComponent(cleanQuery)
  );
  assertNoTraversal(rawUrl, '书源搜索地址');
  const parsed = assertHttpOrHttpsUrl(rawUrl, '书源搜索地址');
  if (hasDisallowedCatalogCredentials(parsed.toString())) {
    throw new Error('书源搜索地址禁止包含账号或敏感查询凭证。');
  }
  const isAllowed17kSearch = is17kCatalogUrl(catalogUrl) && is17kSearchUrl(parsed);
  if (
    !isSameBookSourceOrigin(catalogUrl, parsed.toString()) &&
    !isAllowed17kSearch
  ) {
    throw new Error('出于安全限制，书源远程搜索仅允许访问与书源目录同源的地址。');
  }
  return parsed.toString();
}

export async function fetchNextCatalogPage(
  params: FetchNextCatalogPageParams
): Promise<FetchBookSourceCatalogResult> {
  assertNoTraversal(params.nextPageUrl, '分页下一页地址');
  const nextParsed = assertHttpOrHttpsUrl(params.nextPageUrl, '分页下一页地址');
  if (hasDisallowedCatalogCredentials(nextParsed.toString())) {
    throw new Error('分页下一页地址禁止包含账号或敏感查询凭证。');
  }
  if (!isSameBookSourceOrigin(params.catalogUrl, nextParsed.toString())) {
    throw new Error('出于安全限制，OPDS 分页翻页仅允许访问与原书源同源的链接。');
  }
  return fetchCatalog({
    catalogUrl: nextParsed.toString(),
    authType: params.authType,
    username: params.username,
    secret: params.secret,
    timeoutMs: params.timeoutMs,
    signal: params.signal,
    fetchImpl: params.fetchImpl,
    autoPrefetchTargetBooks: OPDS_AUTO_PREFETCH_NEXT_BATCH_BOOKS,
  });
}

export async function searchOpdsCatalog(
  params: SearchOpdsCatalogParams
): Promise<FetchBookSourceCatalogResult> {
  const searchUrl = buildOpdsSearchUrl(
    params.searchUrlTemplate,
    params.query,
    params.catalogUrl
  );
  return fetchCatalog({
    catalogUrl: searchUrl,
    authType: params.authType,
    username: params.username,
    secret: params.secret,
    timeoutMs: params.timeoutMs,
    signal: params.signal,
    fetchImpl: params.fetchImpl,
    isSearchRequest: true,
    autoPrefetchTargetBooks: 0,
  });
}

export interface BookSourceClient {
  resolveBookDownloadUrl(
    catalogUrl: string,
    basePath: string,
    bookPath: string
  ): string;
  resolveBookItemDownloadUrl(
    catalogUrl: string,
    catalog: Pick<BookSourceCatalog, 'basePath'>,
    book: Pick<BookSourceBookItem, 'path' | 'downloadUrl'>
  ): string;
  resolveBookCoverUrl(
    catalogUrl: string,
    book: Pick<BookSourceBookItem, 'code' | 'coverPath' | 'coverSha256' | 'coverUrl'>,
    catalog?: Pick<BookSourceCatalog, 'coversBasePath'>,
    coversIndex?: BookSourceCoversIndex | null
  ): string | null;
  fetchCatalog(
    params: Omit<FetchBookSourceCatalogParams, 'fetchImpl'>
  ): Promise<FetchBookSourceCatalogResult>;
  fetchNextCatalogPage(
    params: Omit<FetchNextCatalogPageParams, 'fetchImpl'>
  ): Promise<FetchBookSourceCatalogResult>;
  searchOpdsCatalog(
    params: Omit<SearchOpdsCatalogParams, 'fetchImpl'>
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
    resolveBookItemDownloadUrl,
    resolveBookCoverUrl,
    fetchCatalog: (params) => fetchCatalog({ ...params, fetchImpl }),
    fetchNextCatalogPage: (params) =>
      fetchNextCatalogPage({ ...params, fetchImpl }),
    searchOpdsCatalog: (params) => searchOpdsCatalog({ ...params, fetchImpl }),
    fetchCoversIndex: (params) => fetchCoversIndex({ ...params, fetchImpl }),
    downloadBookBytes: (params) => downloadBookBytes({ ...params, fetchImpl }),
  };
}
