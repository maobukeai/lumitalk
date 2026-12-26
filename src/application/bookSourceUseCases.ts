/**
 * 晴语（LumiTalk）v3.1 私有在线书源应用层用例
 *
 * 职责：
 * - 管理非敏感书源配置（BookSourceStore）与隔离访问凭证（SecretStore）；
 * - 测试书源连通性、拉取/缓存目录、离线回退告警；
 * - 安全下载书籍字节并校验去重（alreadyImportedBookId），无缝衔接 `knowledgeUseCases.previewDocumentImport`。
 */

import { BookSourceConfigSchema } from '../domain/schemas';
import { parseComicChapterManifest } from '../components/reader/comicManifest';
import type {
  BookSourceAuthType,
  BookSourceBookItem,
  BookSourceCatalog,
  BookSourceConfig,
  BookSourceCoversIndex,
  BookSourceFormat,
  BookSourceTestResult,
  Dimension,
  KnowledgeItem,
} from '../domain/types';
import { assertBookCredentialTransport } from '../domain/serviceAddress';
import { isComicProtocol } from '../domain/storeCurator';
import { yieldForInput } from '../infrastructure/yieldForInput';
import {
  buildBookSourceAuthHeaders,
  buildBookSourceCatalogScopeFingerprint,
  buildBookSourceCredentialScopeKey,
  buildBookSourceSecretId,
  downloadBookBytes,
  fetchCatalog,
  fetchCoversIndex,
  fetchNextCatalogPage,
  isSameBookSourceOrigin,
  mergeBookSourceCatalogPages,
  normalizeBookSourceCatalogUrl,
  resolveBookCoverUrl,
  resolveBookItemDownloadUrl,
  resolveEffectiveSearchUrlTemplate,
  sanitizeBookSourceErrorMessage,
  searchOpdsCatalog,
  type BookSourceDownloadProgress,
  type BookSourceFetchLike,
  type BookSourceStore,
} from '../infrastructure/bookSource';
import {
  extractZipEntryBytes,
  MAX_EPUB_COVER_IMAGE_BYTES,
  parseDocument,
  parseZipEntries,
  type ParsedDocumentResult,
} from '../infrastructure/documents/documentParser';
import { extractCbzPreview } from '../infrastructure/documents/cbzParser';
import { bytesToBase64DataUri } from '../infrastructure/storage/comicAssetStore';
import type { AppRepository } from '../ports/repository';
import type { SecretStore } from '../ports/secretStore';
import {
  defaultIdGenerator,
  getNowIsoUtc,
  type ClockFn,
  type IdGeneratorFn,
} from './helpers';
import type { KnowledgeUseCases } from './knowledgeUseCases';

export type BookSourceListItem = BookSourceConfig & { hasSecret: boolean };

export interface SaveBookSourceInput {
  id?: string;
  name: string;
  catalogUrl: string;
  mediaKind?: BookSourceConfig['mediaKind'];
  authType: BookSourceAuthType;
  username?: string;
  secret?: string;
  clearSecret?: boolean;
  enabled?: boolean;
}

export interface TestBookSourceConnectionInput {
  sourceId?: string;
  catalogUrl: string;
  authType: BookSourceAuthType;
  username?: string;
  secret?: string;
  signal?: AbortSignal;
}

export interface LoadBookSourceCatalogOptions {
  forceRefresh?: boolean;
  /** 是否显式拉取独立 covers.json（默认在 catalog 携带 coversIndexPath 或携带 coversBasePath 且缺 coverPath 时自动静默拉取） */
  loadCoversIndex?: boolean;
  /** 等待其他分组或封面索引时，先提供已校验的书目，不把临时结果写入缓存。 */
  onCatalogReady?: (entry: LoadBookSourceCatalogResult) => void;
  signal?: AbortSignal;
}

export interface LoadBookSourceCatalogResult {
  catalog: BookSourceCatalog;
  coversIndex?: BookSourceCoversIndex | null;
  fromCache: boolean;
  fetchedAt: string;
  warning?: string;
}

export interface LoadMoreCatalogResult {
  catalog: BookSourceCatalog;
  addedCount: number;
  hasMore: boolean;
  fetchedAt: string;
}

export interface SearchRemoteBookSourceResult {
  books: BookSourceBookItem[];
  catalog: BookSourceCatalog;
  latencyMs: number;
}

export interface DownloadBookForPreviewInput {
  sourceId: string;
  book: BookSourceBookItem;
  catalog: BookSourceCatalog;
  coversIndex?: BookSourceCoversIndex | null;
  onProgress?: (progress: BookSourceDownloadProgress) => void;
  signal?: AbortSignal;
}

export interface DownloadBookForPreviewResult {
  fileName: string;
  bytes: Uint8Array;
  sha256: string;
  bookTitle: string;
  bookAuthor: string;
  dimension: Dimension;
  alreadyImportedBookId: string | null;
  matchedPersonalBookId?: string | null;
  matchedBuiltinBookId?: string | null;
  coverUri?: string | null;
}

export type RemoteBookPreviewInput = Omit<DownloadBookForPreviewInput, 'coversIndex'>;

export interface RemoteBookPreviewResult {
  text: string;
  chapterTitle?: string;
  fromPublisherSample: boolean;
}

export interface RemoteComicArchivePreviewResult {
  pages: { index: number; src: string; fallbackSrc?: string }[];
  totalPages: number;
}

export interface BookImportStatus {
  /** 仅当确认是同一书源原书（canonical booksource ID、显式 sourceId+book.id 或已验证的文件/内容 SHA-256 哈希匹配）才非空 */
  importedBookId: string | null;
  /** 用户自建同名本地笔记/文档 ID（仅书名相同但不是同一书源原书；绝不能冒充已下载原书） */
  matchedPersonalBookId: string | null;
  /** 同名内置原创精读 ID */
  matchedBuiltinBookId: string | null;
}

export interface FetchBookCoverDataUriInput {
  sourceId: string;
  coverUrl: string;
  signal?: AbortSignal;
}

export interface BookSourceUseCases {
  listBookSources(): Promise<BookSourceListItem[]>;
  getBookSource(sourceId: string): Promise<BookSourceListItem | null>;
  saveBookSource(input: SaveBookSourceInput): Promise<BookSourceListItem>;
  deleteBookSource(sourceId: string): Promise<void>;
  testBookSourceConnection(
    input: TestBookSourceConnectionInput
  ): Promise<BookSourceTestResult>;
  loadCatalog(
    sourceId: string,
    options?: LoadBookSourceCatalogOptions
  ): Promise<LoadBookSourceCatalogResult>;
  loadMoreCatalog(
    sourceId: string,
    options?: { signal?: AbortSignal; categoryId?: string }
  ): Promise<LoadMoreCatalogResult>;
  searchRemoteCatalog(
    sourceId: string,
    query: string,
    options?: { signal?: AbortSignal }
  ): Promise<SearchRemoteBookSourceResult>;
  downloadBookForPreview(
    input: DownloadBookForPreviewInput
  ): Promise<DownloadBookForPreviewResult>;
  previewRemoteBook(input: RemoteBookPreviewInput): Promise<RemoteBookPreviewResult>;
  previewComicArchive(input: RemoteBookPreviewInput): Promise<RemoteComicArchivePreviewResult>;
  fetchBookCoverDataUri(
    input: FetchBookCoverDataUriInput
  ): Promise<string | null>;
}

export interface DefaultBookSourceSeed {
  name?: string;
  catalogUrl: string;
}

export interface CreateBookSourceUseCasesDeps {
  store: BookSourceStore;
  secretStore: SecretStore;
  repository: AppRepository;
  knowledgeUseCases?: KnowledgeUseCases;
  fetchImpl?: BookSourceFetchLike;
  defaultBookSource?: DefaultBookSourceSeed | null;
  clock?: ClockFn;
  idGenerator?: IdGeneratorFn;
}

function normalizeBookTitle(raw: string | undefined | null): string {
  return (raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[《》「」『』"'“”‘’]/g, '')
    .replace(/\s+/g, '');
}

function deriveDownloadFileName(book: BookSourceBookItem): string {
  const rawSegments = book.path.split('/').filter((seg) => seg.trim().length > 0);
  const lastSegment = rawSegments[rawSegments.length - 1]?.trim() ?? '';
  let decodedName = lastSegment;
  try {
    decodedName = decodeURIComponent(lastSegment);
  } catch {
    decodedName = lastSegment;
  }

  const ext = `.${book.format.toLowerCase()}`;
  const cleanBase =
    decodedName.replace(/[\\/:*?"<>|\0]/g, '_').trim() ||
    `${book.code || book.id}${ext}`;

  if (cleanBase.toLowerCase().endsWith(ext)) {
    return cleanBase;
  }
  return `${cleanBase}${ext}`;
}

const READING_PREVIEW_CHARS = 4200;
const READING_FRONT_MATTER = /^(?:封面|版权(?:页|声明)?|版權(?:頁|聲明)?|免责声明|免責聲明|目[录錄]|[书書]目|插[图圖]|出版[说說]明|[内內]容[简簡]介|作者[简簡]介|[书書]籍[资資]料|关于本书|關於本書|cover|copyright|contents|tableofcontents|aboutthis(?:e)?book)$/i;
const GUTENBERG_START = /\*{3}\s*START OF (?:THIS|THE) PROJECT GUTENBERG EBOOK[^\n*]*\*{3}/i;
const WIKISOURCE_EXPORT_COVER = /(?:^|\n)以\d{4}年\d{1,2}月\d{1,2}日[从從][维維]基文[库庫][导導]出\s*$/;
const WIKISOURCE_NUMBERED_CHAPTER = /^第\s*[\d零〇一二两兩三四五六七八九十百千]+\s*[回卷章节節集篇]/;
const WIKISOURCE_CHAPTER_NAV = /^目[录錄]\n(?:[^\n]*\n){0,8}?(?:下一[回卷章节節集篇] *▶|全[书書][终終]) *(?:\n|$)/;

function isReadingFrontMatter(title: string): boolean {
  return READING_FRONT_MATTER.test(title.replace(/[\s·:：-]+/g, ''));
}

function stripMarkdownFrontMatter(text: string): { text: string; chapterTitle?: string } | null {
  const headings = [...text.matchAll(/^ {0,3}#{1,6}\s+([^\n]+?)\s*#*$/gm)];
  if (!headings[0] || !isReadingFrontMatter(headings[0][1]!)) return null;
  const start = headings.find((heading) => !isReadingFrontMatter(heading[1]!));
  return start
    ? { text: text.slice((start.index ?? 0) + start[0].length).trimStart(), chapterTitle: start[1]!.trim() }
    : { text: '' };
}

function stripGutenbergHeader(text: string): string {
  const marker = GUTENBERG_START.exec(text);
  return marker ? text.slice(marker.index + marker[0].length).trim() : text.trim();
}

function assertReadingPreviewActive(signal?: AbortSignal): void {
  if (!signal?.aborted) return;
  const error = new Error('已取消试读。');
  error.name = 'AbortError';
  throw error;
}

function extractReadingExcerpt(document: ParsedDocumentResult): Omit<RemoteBookPreviewResult, 'fromPublisherSample'> {
  if (document.isEmpty || document.requiresLocalReview || document.comicAssets?.length) {
    throw new Error(document.warning || '这份文件暂无可提取的试读正文。');
  }
  const markdown = document.format === 'md' ? stripMarkdownFrontMatter(document.text) : null;
  let excerpt: string;
  let chapterTitle: string | undefined;
  if (markdown) {
    excerpt = stripGutenbergHeader(markdown.text);
    chapterTitle = markdown.chapterTitle;
  } else {
    const chapters = document.chapters?.filter((section) => section.content.trim()) ?? [];
    const hasWikisourceCover = document.format === 'epub' &&
      chapters.slice(0, 3).some((section) => WIKISOURCE_EXPORT_COVER.test(section.content));
    const readable = chapters.filter((section) => !isReadingFrontMatter(section.chapterTitle))
      .map((section) => {
        let content = stripGutenbergHeader(section.content);
        if (hasWikisourceCover) {
          if (WIKISOURCE_EXPORT_COVER.test(content) || /^About this digital edition\b/i.test(content)) return null;
          content = content.replace(WIKISOURCE_CHAPTER_NAV, '').trimStart();
        }
        return { ...section, content };
      })
      .filter((section) => section !== null)
      .filter((section) => section.content);
    const hasGutenbergHeader = chapters.some((section) => GUTENBERG_START.test(section.content));
    const first = (hasWikisourceCover
      ? readable.find((section) => WIKISOURCE_NUMBERED_CHAPTER.test(section.chapterTitle))
      : hasGutenbergHeader ? readable.find((section) => section.content.length >= 100) : undefined) ?? readable[0];
    if (!first && chapters.length) throw new Error('这份文件只包含目录或前置信息，暂无可试读的正文。');
    excerpt = first
      ? readable.filter((section) => section.chapterIndex === first.chapterIndex && section.sectionIndex >= first.sectionIndex)
          .slice(0, 3).map((section) => section.content).join('\n\n')
      : stripGutenbergHeader(document.text);
    chapterTitle = first?.chapterTitle;
  }
  const text = excerpt.slice(0, READING_PREVIEW_CHARS).trimEnd();
  if (!text) throw new Error('这份文件暂无可提取的试读正文。');
  return {
    text: excerpt.length > text.length ? `${text}…` : text,
    ...(chapterTitle ? { chapterTitle } : {}),
  };
}

function resolvePreviewPageUrl(url: string | undefined, input: RemoteBookPreviewInput): string | undefined {
  if (!url) return undefined;
  if (/^data:image\/(?:jpeg|png|gif|webp|avif|bmp);base64,/i.test(url)) return url;
  try {
    return resolveBookItemDownloadUrl(url, input.catalog, { path: input.book.path, downloadUrl: url });
  } catch {
    return undefined;
  }
}

function normalizeBookSourceCatalogUrlSafe(rawUrl: string): string {
  try {
    return normalizeBookSourceCatalogUrl(rawUrl);
  } catch {
    return rawUrl.trim();
  }
}

function extractBookSourceOrigin(rawUrl: string): string | null {
  try {
    return new URL(normalizeBookSourceCatalogUrl(rawUrl)).origin;
  } catch {
    try {
      return new URL(rawUrl.trim()).origin;
    } catch {
      return null;
    }
  }
}

function resolveUserItemBookIdentifier(item: KnowledgeItem): string {
  if (item.bookId && item.bookId.trim().length > 0) {
    return item.bookId.trim();
  }
  if (item.sourceGroupId && item.sourceGroupId.trim().length > 0) {
    return item.sourceGroupId.trim();
  }
  return item.id;
}

function isExplicitBookSourceLabel(rawLabel: string): boolean {
  const trimmed = rawLabel.trim();
  if (!trimmed) return false;
  return (
    /^书源\s*[·・:\-\s]/.test(trimmed) ||
    trimmed.toLowerCase().includes('booksource')
  );
}

function parseBookSourceScopedId(
  rawId: string
): { sourceId: string | null; bookId: string } | null {
  const trimmed = rawId.trim();
  if (!trimmed.toLowerCase().startsWith('booksource:')) {
    return null;
  }
  const rest = trimmed.slice('booksource:'.length).trim();
  if (!rest) return null;
  const sepIndex = rest.indexOf(':');
  if (sepIndex === -1) {
    return { sourceId: null, bookId: rest };
  }
  const sourcePart = rest.slice(0, sepIndex).trim();
  const bookPart = rest.slice(sepIndex + 1).trim();
  if (!bookPart) return null;
  return {
    sourceId: sourcePart || null,
    bookId: bookPart,
  };
}

function isFromOtherBookSource(
  parsed: { sourceId: string | null; bookId: string } | null,
  cleanSourceId: string
): boolean {
  return Boolean(
    cleanSourceId.length > 0 &&
      parsed !== null &&
      parsed.sourceId !== null &&
      parsed.sourceId !== cleanSourceId
  );
}

/**
 * 比对知识库已有图书，严格区分三类状态：
 * - `importedBookId`：仅当确认是同一书源原书（规范 `booksource:` ID、显式同书源 provenance+书名/编码/作者、或已验证文件/内容 SHA-256 哈希匹配）才非空；
 * - `matchedPersonalBookId`：用户自建同名本地笔记/文档 ID（仅书名相同但并非同一书源原书，绝不冒充已下载原书，也不阻挡下载）；
 * - `matchedBuiltinBookId`：同名内置原创精读 ID（仅作温和提示，绝不阻挡下载）。
 */
export function findBookImportStatus(
  items: readonly KnowledgeItem[],
  book: Pick<BookSourceBookItem, 'id' | 'title' | 'author'> & {
    sha256?: string;
    code?: string;
  },
  sourceId?: string
): BookImportStatus {
  const cleanBookId = book.id.trim();
  const cleanSourceId = sourceId?.trim() ?? '';
  const cleanBookCode = book.code?.trim() ?? '';
  const bookIdCandidates = new Set<string>();
  if (cleanBookId.length > 0) {
    bookIdCandidates.add(cleanBookId);
    bookIdCandidates.add(`booksource:${cleanBookId}`);
    if (cleanSourceId.length > 0) {
      bookIdCandidates.add(`booksource:${cleanSourceId}:${cleanBookId}`);
    }
  }

  const normalizedTargetSha256 = book.sha256?.trim().toLowerCase() ?? '';
  const normalizedTargetTitle = normalizeBookTitle(book.title);
  const normalizedTargetAuthor = normalizeBookTitle(book.author);

  const userItems: KnowledgeItem[] = [];
  const builtinItems: KnowledgeItem[] = [];
  for (const item of items) {
    if (item.source === 'user') {
      userItems.push(item);
    } else if (item.source === 'builtin') {
      builtinItems.push(item);
    }
  }

  // 1. 查找同名内置原创精读（仅作温和提示，绝不阻挡原书下载）
  let matchedBuiltinBookId: string | null = null;
  if (normalizedTargetTitle.length > 0) {
    let builtinFallback: string | null = null;
    for (const item of builtinItems) {
      const itemTitle = normalizeBookTitle(item.bookTitle);
      if (!itemTitle || itemTitle !== normalizedTargetTitle) {
        continue;
      }
      if (item.bookId && item.bookId.trim().length > 0) {
        matchedBuiltinBookId = item.bookId.trim();
        break;
      }
      if (!builtinFallback) {
        builtinFallback = item.sourceGroupId?.trim() || item.id;
      }
    }
    if (!matchedBuiltinBookId && builtinFallback) {
      matchedBuiltinBookId = builtinFallback;
    }
  }

  // 2. 严格判定 importedBookId（仅强证据：规范书源 ID / SHA-256 哈希 / 显式书源 provenance）
  let importedBookId: string | null = null;

  // 2.1 优先精确匹配规范书源 ID / sourceGroupId / bookId（跨书源 scoped ID 严格跳过）
  for (const item of userItems) {
    const rawBookId = item.bookId?.trim() ?? '';
    const rawGroupId = item.sourceGroupId?.trim() ?? '';
    const parsedBookId = parseBookSourceScopedId(rawBookId);
    const parsedGroupId = parseBookSourceScopedId(rawGroupId);
    if (
      isFromOtherBookSource(parsedBookId, cleanSourceId) ||
      isFromOtherBookSource(parsedGroupId, cleanSourceId)
    ) {
      continue;
    }
    if (rawBookId && bookIdCandidates.has(rawBookId)) {
      importedBookId = rawBookId;
      break;
    }
    if (rawGroupId && bookIdCandidates.has(rawGroupId)) {
      importedBookId = resolveUserItemBookIdentifier(item);
      break;
    }
  }

  // 2.2 其次匹配已验证的文件/内容 SHA-256 哈希（contentHash）：优先同源匹配，跳过明确属于另一书源且作者不同的冲突条目
  if (!importedBookId && normalizedTargetSha256.length > 0) {
    let hashFallbackId: string | null = null;
    for (const item of userItems) {
      const itemHash = item.contentHash?.trim().toLowerCase() ?? '';
      if (!itemHash || itemHash !== normalizedTargetSha256) {
        continue;
      }
      const rawBookId = item.bookId?.trim() ?? '';
      const rawGroupId = item.sourceGroupId?.trim() ?? '';
      const rawLabel = item.sourceLabel?.trim() ?? '';
      const parsedBookId = parseBookSourceScopedId(rawBookId);
      const parsedGroupId = parseBookSourceScopedId(rawGroupId);
      const fromOtherSource =
        isFromOtherBookSource(parsedBookId, cleanSourceId) ||
        isFromOtherBookSource(parsedGroupId, cleanSourceId);
      const itemAuthor = normalizeBookTitle(item.bookAuthor);
      const hasAuthorConflict =
        normalizedTargetAuthor.length > 0 &&
        itemAuthor.length > 0 &&
        itemAuthor !== normalizedTargetAuthor;

      if (fromOtherSource && hasAuthorConflict) {
        continue;
      }

      const resolvedId = resolveUserItemBookIdentifier(item);
      const isSameSource =
        cleanSourceId.length > 0 &&
        ((parsedBookId !== null && parsedBookId.sourceId === cleanSourceId) ||
          (parsedGroupId !== null && parsedGroupId.sourceId === cleanSourceId) ||
          rawLabel.includes(cleanSourceId));
      if (isSameSource) {
        importedBookId = resolvedId;
        break;
      }
      if (!hashFallbackId) {
        hashFallbackId = resolvedId;
      }
    }
    if (!importedBookId && hashFallbackId) {
      importedBookId = hashFallbackId;
    }
  }

  // 2.3 最后仅接受显式来自同一书源渠道的记录（普通本地上传笔记与跨书源记录绝不能命中）
  if (!importedBookId && normalizedTargetTitle.length > 0) {
    for (const item of userItems) {
      const itemTitle = normalizeBookTitle(item.bookTitle);
      if (!itemTitle || itemTitle !== normalizedTargetTitle) {
        continue;
      }

      const rawBookId = item.bookId?.trim() ?? '';
      const rawGroupId = item.sourceGroupId?.trim() ?? '';
      const rawLabel = item.sourceLabel?.trim() ?? '';

      const parsedBookId = parseBookSourceScopedId(rawBookId);
      const parsedGroupId = parseBookSourceScopedId(rawGroupId);

      // 当传入 cleanSourceId 时，明确归属另一书源的记录严格跳过，绝不跨源命中
      if (
        isFromOtherBookSource(parsedBookId, cleanSourceId) ||
        isFromOtherBookSource(parsedGroupId, cleanSourceId)
      ) {
        continue;
      }

      // 若已明确携带其他书源书籍 ID（booksource:<sid>:<otherId>），绝不跨书误判
      if (
        parsedBookId &&
        cleanBookId.length > 0 &&
        parsedBookId.bookId !== cleanBookId
      ) {
        continue;
      }
      if (
        parsedGroupId &&
        cleanBookId.length > 0 &&
        parsedGroupId.bookId !== cleanBookId
      ) {
        continue;
      }

      const hasSameSourceIdProvenance =
        cleanSourceId.length > 0 &&
        (rawLabel.includes(cleanSourceId) ||
          (parsedBookId !== null && parsedBookId.sourceId === cleanSourceId) ||
          (parsedGroupId !== null && parsedGroupId.sourceId === cleanSourceId));

      const hasExplicitSourceLabel = isExplicitBookSourceLabel(rawLabel);
      const matchesCode =
        cleanBookCode.length > 0 &&
        (rawLabel.includes(cleanBookCode) ||
          rawGroupId.includes(cleanBookCode) ||
          rawBookId.includes(cleanBookCode));
      const itemAuthor = normalizeBookTitle(item.bookAuthor);
      const matchesAuthor =
        normalizedTargetAuthor.length > 0 &&
        itemAuthor.length > 0 &&
        itemAuthor === normalizedTargetAuthor;
      const itemHash = item.contentHash?.trim().toLowerCase() ?? '';
      const hasNoHashConflict =
        !normalizedTargetSha256 ||
        !itemHash ||
        itemHash === normalizedTargetSha256;
      const hasNoScopedPrefix =
        parsedBookId === null && parsedGroupId === null;

      // 当 cleanSourceId 非空时，绝不仅凭 matchesCode（相同书号）跨源命中；
      // 仅接受同 sourceId provenance，或无 booksource: 前缀的旧版书源记录满足同源标签 + 同作者 + 哈希不冲突
      const matchedLegacyProvenance =
        cleanSourceId.length > 0
          ? hasNoScopedPrefix &&
            hasExplicitSourceLabel &&
            matchesAuthor &&
            hasNoHashConflict
          : hasExplicitSourceLabel && (matchesCode || matchesAuthor);

      if (hasSameSourceIdProvenance || matchedLegacyProvenance) {
        importedBookId = resolveUserItemBookIdentifier(item);
        break;
      }
    }
  }

  // 3. 查找同名用户自建本地笔记/文档（仅书名匹配且不属于已确认的书源原书）
  let matchedPersonalBookId: string | null = null;
  if (normalizedTargetTitle.length > 0) {
    let personalFallback: string | null = null;
    for (const item of userItems) {
      const itemTitle = normalizeBookTitle(item.bookTitle);
      if (!itemTitle || itemTitle !== normalizedTargetTitle) {
        continue;
      }

      const resolvedId = resolveUserItemBookIdentifier(item);
      if (importedBookId && resolvedId === importedBookId) {
        continue;
      }

      const rawBookId = item.bookId?.trim() ?? '';
      const rawGroupId = item.sourceGroupId?.trim() ?? '';
      const rawLabel = item.sourceLabel?.trim() ?? '';
      const isBookSourceProvenance =
        parseBookSourceScopedId(rawBookId) !== null ||
        parseBookSourceScopedId(rawGroupId) !== null ||
        isExplicitBookSourceLabel(rawLabel);
      if (isBookSourceProvenance) {
        continue;
      }

      if (rawBookId.length > 0) {
        matchedPersonalBookId = rawBookId;
        break;
      }
      if (!personalFallback) {
        personalFallback = resolvedId;
      }
    }
    if (!matchedPersonalBookId && personalFallback) {
      matchedPersonalBookId = personalFallback;
    }
  }

  return {
    importedBookId,
    matchedPersonalBookId,
    matchedBuiltinBookId,
  };
}

/** 比对知识库已有图书，检测书源中的书籍是否已由用户实际导入入架（绝不返回 builtin 精读 ID） */
export function findAlreadyImportedBookId(
  items: readonly KnowledgeItem[],
  book: Pick<BookSourceBookItem, 'id' | 'title' | 'author'> & {
    sha256?: string;
    code?: string;
  },
  sourceId?: string
): string | null {
  return findBookImportStatus(items, book, sourceId).importedBookId;
}

/**
 * 批量判定某书源目录下哪些书已被用户实际导入入架（O(N + M) 索引查找，语义与逐本调用 findBookImportStatus 完全一致）。
 */
export function findImportedCatalogBookIds(
  items: readonly KnowledgeItem[],
  books: readonly (Pick<BookSourceBookItem, 'id' | 'title' | 'author'> & {
    sha256?: string;
    code?: string;
  })[],
  sourceId?: string
): Set<string> {
  const result = new Set<string>();
  if (books.length === 0 || items.length === 0) return result;

  const userItems: KnowledgeItem[] = [];
  for (const item of items) {
    if (item.source === 'user') userItems.push(item);
  }
  if (userItems.length === 0) return result;

  const byIdOrGroup = new Map<string, KnowledgeItem[]>();
  const byHash = new Map<string, KnowledgeItem[]>();
  const byTitle = new Map<string, KnowledgeItem[]>();
  const pushIndexed = (map: Map<string, KnowledgeItem[]>, key: string, item: KnowledgeItem) => {
    if (!key) return;
    const list = map.get(key);
    if (list) list.push(item);
    else map.set(key, [item]);
  };

  for (const item of userItems) {
    pushIndexed(byIdOrGroup, item.bookId?.trim() ?? '', item);
    pushIndexed(byIdOrGroup, item.sourceGroupId?.trim() ?? '', item);
    pushIndexed(byHash, item.contentHash?.trim().toLowerCase() ?? '', item);
    pushIndexed(byTitle, normalizeBookTitle(item.bookTitle), item);
  }

  const cleanSourceId = sourceId?.trim() ?? '';
  for (const book of books) {
    const cleanBookId = book.id.trim();
    const candidates = new Set<KnowledgeItem>();
    const addMatches = (list?: KnowledgeItem[]) => {
      if (!list) return;
      for (const item of list) candidates.add(item);
    };
    if (cleanBookId.length > 0) {
      addMatches(byIdOrGroup.get(cleanBookId));
      addMatches(byIdOrGroup.get(`booksource:${cleanBookId}`));
      if (cleanSourceId.length > 0) {
        addMatches(byIdOrGroup.get(`booksource:${cleanSourceId}:${cleanBookId}`));
      }
    }
    const sha = book.sha256?.trim().toLowerCase() ?? '';
    if (sha) addMatches(byHash.get(sha));
    const title = normalizeBookTitle(book.title);
    if (title) addMatches(byTitle.get(title));

    if (candidates.size === 0) continue;
    if (findBookImportStatus(Array.from(candidates), book, cleanSourceId).importedBookId) {
      result.add(book.id);
    }
  }
  return result;
}

const DEFAULT_ENV_BOOK_SOURCE_ID = 'booksrc-default-env';
const BOOK_COVER_FETCH_TIMEOUT_MS = 10_000;
const MAX_COVER_DATA_URI_LENGTH = 512_000;
const COVER_BASE64_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function encodeCoverBytesToBase64(bytes: Uint8Array): string {
  if (bytes.byteLength === 0) return '';
  const chunks: string[] = [];
  for (let i = 0; i < bytes.byteLength; i += 3) {
    const b0 = bytes[i]!;
    const hasB1 = i + 1 < bytes.byteLength;
    const hasB2 = i + 2 < bytes.byteLength;
    const b1 = hasB1 ? bytes[i + 1]! : 0;
    const b2 = hasB2 ? bytes[i + 2]! : 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;
    chunks.push(
      COVER_BASE64_ALPHABET[(triple >>> 18) & 0x3f]!,
      COVER_BASE64_ALPHABET[(triple >>> 12) & 0x3f]!,
      hasB1 ? COVER_BASE64_ALPHABET[(triple >>> 6) & 0x3f]! : '=',
      hasB2 ? COVER_BASE64_ALPHABET[triple & 0x3f]! : '='
    );
  }
  return chunks.join('');
}

function detectCoverImageMime(
  bytes: Uint8Array
): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (
    bytes.byteLength >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return 'image/jpeg';
  }
  if (
    bytes.byteLength >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (
    bytes.byteLength >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

function isLegacyCatalogWithoutCovers(cached: {
  catalog: BookSourceCatalog;
  coversIndex?: BookSourceCoversIndex | null;
}): boolean {
  if (
    cached.catalog.protocol === 'opds_1_2' ||
    cached.catalog.protocol === 'opds_2_0'
  ) {
    return false;
  }
  return (
    !cached.catalog.coversBasePath &&
    !cached.coversIndex &&
    cached.catalog.books.every((b) => !b.coverPath && !b.coverUrl)
  );
}

async function readBoundedCoverBytes(
  response: Response,
  maxBytes: number
): Promise<Uint8Array | null> {
  const rawLength =
    response.headers && typeof response.headers.get === 'function'
      ? response.headers.get('content-length')
      : null;
  if (rawLength) {
    const declared = Number.parseInt(rawLength.trim(), 10);
    if (Number.isFinite(declared) && declared > maxBytes) {
      try {
        await response.body?.cancel();
      } catch {
        // ignore cancel error
      }
      return null;
    }
  }

  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        total += value.byteLength;
        if (total > maxBytes) {
          try {
            await reader.cancel();
          } catch {
            // ignore
          }
          return null;
        }
        chunks.push(value);
      }
    } finally {
      try {
        reader.releaseLock();
      } catch {
        // ignore
      }
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return merged;
  }

  const buffer = await response.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  if (bytes.byteLength > maxBytes) {
    return null;
  }
  return bytes;
}

export function createBookSourceUseCases(
  deps: CreateBookSourceUseCasesDeps
): BookSourceUseCases {
  const clock: ClockFn = deps.clock ?? (() => new Date());
  const idGenerator: IdGeneratorFn = deps.idGenerator ?? defaultIdGenerator;
  let defaultSeedAttemptedInMemory = false;
  const coverUpgradeCheckedKeys = new Set<string>();

  const clearCoverUpgradeCheckedForSource = (sourceId: string): void => {
    const prefix = `${sourceId}::`;
    for (const key of coverUpgradeCheckedKeys) {
      if (key.startsWith(prefix)) {
        coverUpgradeCheckedKeys.delete(key);
      }
    }
  };

  const ensureDefaultBookSourceSeeded = async (): Promise<void> => {
    if (defaultSeedAttemptedInMemory) return;
    const rawUrl = deps.defaultBookSource?.catalogUrl?.trim() ?? '';
    if (!rawUrl) {
      defaultSeedAttemptedInMemory = true;
      return;
    }
    defaultSeedAttemptedInMemory = true;

    let normalizedUrl: string;
    try {
      normalizedUrl = normalizeBookSourceCatalogUrl(rawUrl);
    } catch {
      return;
    }

    if (deps.store.getSeededDefaultSourceUrl) {
      const prevSeededUrl = await deps.store.getSeededDefaultSourceUrl();
      if (prevSeededUrl === normalizedUrl) {
        return;
      }
    } else if (deps.store.hasSeededDefaultSource) {
      if (await deps.store.hasSeededDefaultSource()) {
        return;
      }
    }

    const existing = await deps.store.listSources();
    const alreadyConfigured = existing.some((s) => {
      try {
        return normalizeBookSourceCatalogUrl(s.catalogUrl) === normalizedUrl;
      } catch {
        return s.catalogUrl.trim() === normalizedUrl;
      }
    });
    if (alreadyConfigured) {
      await deps.store.markDefaultSourceSeeded?.(normalizedUrl);
      return;
    }

    try {
      const nowIso = getNowIsoUtc(clock);
      const defaultName =
        deps.defaultBookSource?.name?.trim() || '我的在线书架';
      const validated = BookSourceConfigSchema.parse({
        id: DEFAULT_ENV_BOOK_SOURCE_ID,
        name: defaultName,
        catalogUrl: normalizedUrl,
        authType: 'none',
        enabled: true,
        createdAt: nowIso,
        updatedAt: nowIso,
        lastSyncedAt: null,
        lastBookCount: null,
        credentialRevision: 1,
        credentialScopeKey: buildBookSourceCredentialScopeKey({
          catalogUrl: normalizedUrl,
          authType: 'none',
        }),
      });
      await deps.store.saveSource(validated);
      await deps.store.markDefaultSourceSeeded?.(normalizedUrl);
    } catch {
      // 无效的环境变量书源地址静默忽略，不影响正常启动
    }
  };

  const readScopedSecretForSource = async (
    source: BookSourceConfig
  ): Promise<string | null> => {
    if (source.authType === 'none') {
      return null;
    }
    const expectedScopeKey = buildBookSourceCredentialScopeKey(source);
    if (
      source.credentialScopeKey !== undefined &&
      source.credentialScopeKey !== expectedScopeKey
    ) {
      return null;
    }
    const scopedSecret = await deps.secretStore.getApiKey(
      buildBookSourceSecretId(source.id, source)
    );
    if (scopedSecret !== null) {
      return scopedSecret;
    }
    // 仅对尚未写入 credentialScopeKey 的 v3.1 历史书源兼容回退旧键；v4.1 起严禁跨作用域回退
    if (source.credentialScopeKey === undefined) {
      return deps.secretStore.getApiKey(buildBookSourceSecretId(source.id));
    }
    return null;
  };

  const hasScopedSecretForSource = async (
    source: BookSourceConfig
  ): Promise<boolean> => {
    const secret = await readScopedSecretForSource(source);
    return secret !== null && secret.trim().length > 0;
  };

  const readPreviewFromSource = async <T>(
    input: RemoteBookPreviewInput,
    parse: (bytes: Uint8Array, format: BookSourceFormat, fromPublisherSample: boolean) => Promise<T>,
    preferSample = false,
  ): Promise<T> => {
    assertReadingPreviewActive(input.signal);
    const source = await deps.store.getSource(input.sourceId.trim());
    if (!source) throw new Error('找不到该来源，请重新选择书源。');
    const secret = await readScopedSecretForSource(source);
    const read = async (sample?: BookSourceBookItem['preview']): Promise<T> => {
      assertReadingPreviewActive(input.signal);
      const format = sample?.format ?? input.book.format;
      const { bytes } = await downloadBookBytes({
        url: resolveBookItemDownloadUrl(source.catalogUrl, input.catalog, sample
          ? { path: input.book.path, downloadUrl: sample.url }
          : input.book),
        catalogUrl: source.catalogUrl,
        format,
        expectedSizeBytes: sample?.sizeBytes ?? input.book.sizeBytes,
        expectedSha256: sample ? undefined : input.book.sha256,
        authType: source.authType,
        username: source.username,
        secret,
        onProgress: input.onProgress,
        signal: input.signal,
        fetchImpl: deps.fetchImpl,
      });
      assertReadingPreviewActive(input.signal);
      const result = await parse(bytes, format, Boolean(sample));
      assertReadingPreviewActive(input.signal);
      return result;
    };

    const sample = input.book.preview;
    if (preferSample && sample && sample.url !== input.book.downloadUrl && sample.format !== 'cbz' && sample.format !== 'comic') {
      try {
        return await read(sample);
      } catch {
        assertReadingPreviewActive(input.signal);
      }
    }
    try {
      return await read();
    } catch (error) {
      assertReadingPreviewActive(input.signal);
      throw new Error(sanitizeBookSourceErrorMessage(error instanceof Error ? error.message : String(error), [
        secret,
        source.username && secret ? `${source.username}:${secret}` : null,
      ]));
    }
  };

  return {
    async listBookSources(): Promise<BookSourceListItem[]> {
      await ensureDefaultBookSourceSeeded();
      const sources = await deps.store.listSources();
      return Promise.all(
        sources.map(async (source) => {
          const hasSecret = await hasScopedSecretForSource(source);
          return {
            ...source,
            hasSecret,
          };
        })
      );
    },

    async getBookSource(sourceId) {
      const source = await deps.store.getSource(sourceId.trim());
      return source ? { ...source, hasSecret: await hasScopedSecretForSource(source) } : null;
    },

    async saveBookSource(
      input: SaveBookSourceInput
    ): Promise<BookSourceListItem> {
      const cleanId = input.id?.trim() || idGenerator('booksrc');
      const existing = await deps.store.getSource(cleanId);
      const rawNowIso = getNowIsoUtc(clock);
      // 确保编辑同一书源时 updatedAt 严格变化，即使在固定时钟单测下也能区分新旧快照版本
      const nowIso =
        existing && existing.updatedAt === rawNowIso
          ? new Date(Date.parse(rawNowIso) + 1).toISOString()
          : rawNowIso;

      const normalizedCatalogUrl = normalizeBookSourceCatalogUrl(
        input.catalogUrl
      );
      if (input.authType !== 'none' && !input.clearSecret) {
        assertBookCredentialTransport(new URL(normalizedCatalogUrl));
      }
      const cleanUsername =
        input.authType === 'basic'
          ? input.username?.trim() || undefined
          : undefined;
      const cleanSecret = input.secret?.trim() ?? '';

      const prevNormalizedCatalogUrl = existing
        ? normalizeBookSourceCatalogUrlSafe(existing.catalogUrl)
        : null;
      const catalogUrlChanged =
        existing !== null && prevNormalizedCatalogUrl !== normalizedCatalogUrl;

      const prevOrigin = existing
        ? extractBookSourceOrigin(existing.catalogUrl)
        : null;
      const nextOrigin = extractBookSourceOrigin(normalizedCatalogUrl);
      const originChanged =
        existing !== null &&
        (prevOrigin !== null && nextOrigin !== null
          ? prevOrigin !== nextOrigin
          : prevNormalizedCatalogUrl !== normalizedCatalogUrl);
      const usernameChanged =
        existing !== null &&
        (existing.username?.trim() ?? '') !== (cleanUsername ?? '');
      const authTypeChanged =
        existing !== null && existing.authType !== input.authType;
      const credentialScopeChanged =
        originChanged || usernameChanged || authTypeChanged;

      const shouldClearOldSecret =
        credentialScopeChanged ||
        input.authType === 'none' ||
        input.clearSecret === true;

      const shouldInvalidateCache =
        existing !== null &&
        (catalogUrlChanged ||
          usernameChanged ||
          authTypeChanged ||
          cleanSecret.length > 0 ||
          input.clearSecret === true);

      const nextCredentialRevision = existing
        ? shouldInvalidateCache
          ? (existing.credentialRevision ?? 0) + 1
          : (existing.credentialRevision ?? 1)
        : 1;

      const nextCredentialScopeKey = buildBookSourceCredentialScopeKey({
        catalogUrl: normalizedCatalogUrl,
        authType: input.authType,
        username: cleanUsername,
      });

      // 仅构造严格非敏感配置对象，严禁写入 secret/token/password
      const resolvedMediaKind = input.mediaKind ?? existing?.mediaKind;
      const candidate: BookSourceConfig = {
        id: cleanId,
        name: input.name.trim(),
        catalogUrl: normalizedCatalogUrl,
        ...(resolvedMediaKind !== undefined
          ? { mediaKind: resolvedMediaKind }
          : {}),
        authType: input.authType,
        ...(cleanUsername !== undefined ? { username: cleanUsername } : {}),
        enabled: input.enabled ?? existing?.enabled ?? true,
        createdAt: existing?.createdAt ?? nowIso,
        updatedAt: nowIso,
        credentialRevision: nextCredentialRevision,
        credentialScopeKey: nextCredentialScopeKey,
        ...(catalogUrlChanged || usernameChanged || authTypeChanged
          ? { lastSyncedAt: null, lastBookCount: null }
          : {
              ...(existing?.lastSyncedAt !== undefined
                ? { lastSyncedAt: existing.lastSyncedAt }
                : {}),
              ...(existing?.lastBookCount !== undefined
                ? { lastBookCount: existing.lastBookCount }
                : {}),
            }),
      };

      const parsed = BookSourceConfigSchema.safeParse(candidate);
      if (!parsed.success) {
        const summary = parsed.error.issues
          .map((i) => `${i.path.map(String).join('.') || '书源配置'}: ${i.message}`)
          .join('；');
        throw new Error(
          sanitizeBookSourceErrorMessage(`保存书源失败：${summary}`, [
            input.secret,
          ])
        );
      }

      const legacySecretId = buildBookSourceSecretId(cleanId);
      const nextScopedSecretId = buildBookSourceSecretId(cleanId, parsed.data);

      // 安全核心 A：换站/换号/换鉴权/关闭鉴权/显式清密时，必须先删除旧凭据（作用域键 + 兼容旧键）
      // 再清旧目录缓存与保存新站点配置，确保中途任意步骤抛错都绝不可能让新站点复用旧凭据。
      if (shouldClearOldSecret) {
        if (existing) {
          await deps.secretStore.deleteApiKey(
            buildBookSourceSecretId(cleanId, existing)
          );
        }
        await deps.secretStore.deleteApiKey(legacySecretId);
        if (input.authType === 'none' || input.clearSecret === true) {
          await deps.secretStore.deleteApiKey(nextScopedSecretId);
        }
      }

      // 安全核心 B：目录 URL / Basic 账号 / 鉴权方式 / 密钥任一变更时，先清理旧目录缓存
      if (shouldInvalidateCache) {
        await deps.store.clearCachedCatalog(cleanId);
      }
      clearCoverUpgradeCheckedForSource(cleanId);

      await deps.store.saveSource(parsed.data);

      // 仅在保存成功且需要凭证时写入新作用域凭据（并同步兼容旧键供存量检查）
      if (input.authType !== 'none' && input.clearSecret !== true) {
        if (cleanSecret.length > 0) {
          await deps.secretStore.setApiKey(nextScopedSecretId, cleanSecret);
          await deps.secretStore.setApiKey(legacySecretId, cleanSecret);
        } else if (
          existing &&
          !credentialScopeChanged &&
          existing.credentialScopeKey === undefined
        ) {
          // 同作用域平滑升级 v3.1 历史书源凭据至作用域键
          const legacySecret = await deps.secretStore.getApiKey(legacySecretId);
          if (legacySecret) {
            await deps.secretStore.setApiKey(nextScopedSecretId, legacySecret);
          }
        }
      }

      const hasSecret = await hasScopedSecretForSource(parsed.data);
      return {
        ...parsed.data,
        hasSecret,
      };
    },

    async deleteBookSource(sourceId: string): Promise<void> {
      const cleanId = sourceId.trim();
      if (!cleanId) {
        throw new Error('书源 ID 不能为空。');
      }
      const existing = await deps.store.getSource(cleanId);
      if (existing) {
        await deps.secretStore.deleteApiKey(
          buildBookSourceSecretId(cleanId, existing)
        );
      }
      await deps.secretStore.deleteApiKey(buildBookSourceSecretId(cleanId));
      await deps.store.deleteSource(cleanId);
      clearCoverUpgradeCheckedForSource(cleanId);
    },

    async testBookSourceConnection(
      input: TestBookSourceConnectionInput
    ): Promise<BookSourceTestResult> {
      const startedAt = Date.now();
      const cleanSourceId = input.sourceId?.trim() || undefined;
      let resolvedSecret: string | null = null;
      let resolvedUsername =
        input.authType === 'basic'
          ? input.username?.trim() || undefined
          : undefined;

      try {
        const normalizedInputUrl = normalizeBookSourceCatalogUrl(
          input.catalogUrl
        );
        const savedSource = cleanSourceId
          ? await deps.store.getSource(cleanSourceId)
          : null;

        if (input.authType !== 'none') {
          const providedSecret = input.secret?.trim() ?? '';
          if (providedSecret.length > 0) {
            resolvedSecret = providedSecret;
            if (
              input.authType === 'basic' &&
              !resolvedUsername &&
              savedSource &&
              savedSource.authType === 'basic' &&
              extractBookSourceOrigin(savedSource.catalogUrl) ===
                extractBookSourceOrigin(normalizedInputUrl)
            ) {
              resolvedUsername = savedSource.username;
            }
          } else if (cleanSourceId && savedSource) {
            const savedOrigin = extractBookSourceOrigin(savedSource.catalogUrl);
            const targetOrigin = extractBookSourceOrigin(normalizedInputUrl);
            const originChanged =
              savedOrigin !== null && targetOrigin !== null
                ? savedOrigin !== targetOrigin
                : normalizeBookSourceCatalogUrlSafe(savedSource.catalogUrl) !==
                  normalizedInputUrl;

            const savedUsername = savedSource.username?.trim() ?? '';
            const usernameChanged =
              input.authType === 'basic' &&
              resolvedUsername !== undefined &&
              resolvedUsername !== savedUsername;
            const authTypeChanged = savedSource.authType !== input.authType;

            if (originChanged || usernameChanged || authTypeChanged) {
              return {
                ok: false,
                sourceId: cleanSourceId,
                latencyMs: Math.max(0, Date.now() - startedAt),
                message: '切换了书源站点或账号，请重新填写该站点的访问凭证',
              };
            }

            if (input.authType === 'basic' && !resolvedUsername) {
              resolvedUsername = savedSource.username;
            }
            resolvedSecret = await readScopedSecretForSource(savedSource);
          }
        }

        const { catalog, latencyMs } = await fetchCatalog({
          catalogUrl: normalizedInputUrl,
          authType: input.authType,
          username: resolvedUsername,
          secret: resolvedSecret,
          signal: input.signal,
          fetchImpl: deps.fetchImpl,
        });

        const protocolBadge =
          catalog.protocol === 'opds_1_2'
            ? '（OPDS 1.2）'
            : catalog.protocol === 'opds_2_0'
              ? '（OPDS 2.0）'
              : catalog.protocol === 'mangadex_v5'
                ? '（MangaDex 漫画）'
                : catalog.protocol === 'peppercarrot_json'
                  ? '（开源全彩漫）'
                  : catalog.protocol === 'comic_rss'
                    ? '（RSS 漫画源）'
                    : isComicProtocol(catalog.protocol) ? '（在线漫画）' : '';
        const isComicSource = isComicProtocol(catalog.protocol) || savedSource?.mediaKind === 'comic';
        return {
          ok: true,
          ...(cleanSourceId ? { sourceId: cleanSourceId } : {}),
          sourceName: catalog.sourceName,
          bookCount: catalog.books.length,
          categoryCount: catalog.categories.length,
          latencyMs,
          message: isComicSource
            ? `漫画源连接成功${protocolBadge}`
            : `连接成功${protocolBadge}：发现 ${catalog.books.length} 本书（${catalog.categories.length} 个分类）`,
        };
      } catch (err) {
        const latencyMs = Math.max(0, Date.now() - startedAt);
        const rawMsg = err instanceof Error ? err.message : String(err);
        const safeMessage = sanitizeBookSourceErrorMessage(rawMsg, [
          input.secret,
          resolvedSecret,
          resolvedUsername && resolvedSecret
            ? `${resolvedUsername}:${resolvedSecret}`
            : null,
        ]);
        return {
          ok: false,
          ...(cleanSourceId ? { sourceId: cleanSourceId } : {}),
          latencyMs,
          message: safeMessage,
        };
      }
    },

    async loadCatalog(
      sourceId: string,
      options?: LoadBookSourceCatalogOptions
    ): Promise<LoadBookSourceCatalogResult> {
      const cleanId = sourceId.trim();
      const source = await deps.store.getSource(cleanId);
      if (!source) {
        throw new Error(`找不到指定的书源配置：${cleanId}`);
      }

      const expectedFingerprint = buildBookSourceCatalogScopeFingerprint(source);
      const rawCached = await deps.store.getCachedCatalog(
        source.id,
        expectedFingerprint
      );
      const cached =
        rawCached !== null && rawCached.scopeFingerprint === expectedFingerprint
          ? rawCached
          : null;

      const upgradeSessionKey = `${source.id}::${expectedFingerprint}`;
      const isLegacyCappedOpdsCache =
        cached !== null &&
        (cached.catalog.protocol === 'opds_1_2' ||
          cached.catalog.protocol === 'opds_2_0') &&
        !cached.catalog.nextPageUrl &&
        !cached.catalog.searchUrlTemplate &&
        cached.catalog.books.length <= 18;
      const isBundledComicCatalog = cached?.catalog.protocol === 'manhuazhijia_html' &&
        cached.catalog.sourceName === '漫画之家 · 国漫精选';
      const isLegacyMergedNovelCache =
        cached !== null &&
        (cached.catalog.protocol === 'novel_17k_html' ||
          cached.catalog.protocol === 'deqixs_html') &&
        cached.catalog.categories.length > 1 &&
        !cached.catalog.categories.some((cat) => Boolean(cat.nextPageUrl)) &&
        Boolean(cached.catalog.nextPageUrl);
      const shouldSilentUpgradeLegacyCovers =
        !options?.forceRefresh &&
        cached !== null &&
        !isBundledComicCatalog &&
        !coverUpgradeCheckedKeys.has(upgradeSessionKey) &&
        (isLegacyCatalogWithoutCovers(cached) ||
          isLegacyCappedOpdsCache ||
          isLegacyMergedNovelCache);

      if (!options?.forceRefresh && cached && !shouldSilentUpgradeLegacyCovers && !isBundledComicCatalog) {
        return {
          catalog: cached.catalog,
          coversIndex: cached.coversIndex ?? null,
          fromCache: true,
          fetchedAt: cached.fetchedAt,
        };
      }

      coverUpgradeCheckedKeys.add(upgradeSessionKey);
      if (cached && shouldSilentUpgradeLegacyCovers && !options?.signal?.aborted) {
        options?.onCatalogReady?.({ catalog: cached.catalog, fromCache: true, fetchedAt: cached.fetchedAt });
      }

      const secret = await readScopedSecretForSource(source);

      const snapshotUrl = source.catalogUrl;
      const snapshotUpdatedAt = source.updatedAt;
      const matchesRequest = (current: BookSourceConfig | null): current is BookSourceConfig =>
        Boolean(current && current.catalogUrl === snapshotUrl && current.updatedAt === snapshotUpdatedAt &&
          buildBookSourceCatalogScopeFingerprint(current) === expectedFingerprint);
      let acceptingPreview = Boolean(options?.onCatalogReady && !shouldSilentUpgradeLegacyCovers);
      const publishPreview = async (catalog: BookSourceCatalog) => {
        const current = await deps.store.getSource(source.id);
        if (!acceptingPreview || options?.signal?.aborted || !matchesRequest(current)) return;
        options?.onCatalogReady?.({ catalog, fetchedAt: getNowIsoUtc(clock), fromCache: false });
      };
      let fetchedCatalog: BookSourceCatalog;

      try {
        const { catalog } = await fetchCatalog({
          catalogUrl: snapshotUrl,
          authType: source.authType,
          username: source.username,
          secret,
          signal: options?.signal,
          fetchImpl: deps.fetchImpl,
          autoPrefetchTargetBooks: 0,
          onCatalogPreview: acceptingPreview
            ? (preview) => { void publishPreview(preview).catch(() => {}); }
            : undefined,
        });
        fetchedCatalog = catalog;
      } catch (err) {
        const rawMsg = err instanceof Error ? err.message : String(err);
        const safeMsg = sanitizeBookSourceErrorMessage(rawMsg, [
          secret,
          source.username && secret ? `${source.username}:${secret}` : null,
        ]);

        const latestOnError = await deps.store.getSource(source.id);
        const stillSameSource =
          latestOnError !== null &&
          latestOnError.catalogUrl === snapshotUrl &&
          latestOnError.updatedAt === snapshotUpdatedAt &&
          buildBookSourceCatalogScopeFingerprint(latestOnError) ===
            expectedFingerprint;

        if (stillSameSource && cached) {
          return {
            catalog: cached.catalog,
            coversIndex: cached.coversIndex ?? null,
            fromCache: true,
            fetchedAt: cached.fetchedAt,
            ...(shouldSilentUpgradeLegacyCovers
              ? {}
              : {
                  warning: `在线刷新书源目录失败，已回退本地离线缓存：${safeMsg}`,
                }),
          };
        }

        throw new Error(safeMsg);
      } finally {
        acceptingPreview = false;
      }

      // 若目录携带 coversIndexPath（或携带 coversBasePath 且书目缺 coverPath，或旧缓存升级时探测独立 covers.json，或显式请求 loadCoversIndex），静默拉取并缓存独立封面索引（失败绝不阻断目录加载）
      // 只在晴语目录推断相邻的 covers.json，外部协议使用目录声明的封面。
      const isOpdsCatalog =
        fetchedCatalog.protocol === 'opds_1_2' ||
        fetchedCatalog.protocol === 'opds_2_0';
      const usesLocalCatalogFormat = !fetchedCatalog.protocol || fetchedCatalog.protocol === 'lumitalk_v1';
      let fetchedCoversIndex: BookSourceCoversIndex | null = null;
      const shouldTryFetchCoversIndex =
        !isOpdsCatalog &&
        (options?.loadCoversIndex === true ||
          (options?.loadCoversIndex !== false &&
            (Boolean(fetchedCatalog.coversIndexPath?.trim()) ||
              (Boolean(fetchedCatalog.coversBasePath?.trim()) &&
                fetchedCatalog.books.some((b) => !b.coverPath)) ||
              (usesLocalCatalogFormat && shouldSilentUpgradeLegacyCovers &&
                !fetchedCatalog.coversBasePath &&
                fetchedCatalog.books.every((b) => !b.coverPath && !b.coverUrl)))));

      // 大目录先让用户操作，再序列化和写缓存。封面索引的网络等待本身就能让出线程。
      if ((shouldTryFetchCoversIndex || fetchedCatalog.books.length >= 1024) &&
          options?.onCatalogReady && !shouldSilentUpgradeLegacyCovers &&
          matchesRequest(await deps.store.getSource(source.id)) && !options.signal?.aborted) {
        options.onCatalogReady({ catalog: fetchedCatalog, fetchedAt: getNowIsoUtc(clock), fromCache: false });
        if (!shouldTryFetchCoversIndex) await yieldForInput();
      }
      if (shouldTryFetchCoversIndex) {
        fetchedCoversIndex = await fetchCoversIndex({
          catalogUrl: snapshotUrl,
          coversIndexPath: fetchedCatalog.coversIndexPath,
          authType: source.authType,
          username: source.username,
          secret,
          signal: options?.signal,
          fetchImpl: deps.fetchImpl,
        });
      }

      // 回写缓存与书源元数据前重新核验书源仍存在且地址/版本/作用域未变，防止慢刷新复活已删书源或串站/串号写错目录
      const latestSource = await deps.store.getSource(source.id);
      if (!matchesRequest(latestSource)) {
        throw new Error(
          !latestSource
            ? `书源「${source.name}」已被删除，已丢弃过期的目录刷新结果。`
            : `书源「${source.name}」配置已变更，已丢弃过期的目录刷新结果。`
        );
      }

      const fetchedAt = getNowIsoUtc(clock);
      await deps.store.saveCachedCatalog({
        sourceId: latestSource.id,
        catalog: fetchedCatalog,
        ...(fetchedCoversIndex ? { coversIndex: fetchedCoversIndex } : {}),
        fetchedAt,
        scopeFingerprint: expectedFingerprint,
      });

      await deps.store.saveSource({
        ...latestSource,
        updatedAt: fetchedAt,
        lastSyncedAt: fetchedAt,
        lastBookCount: fetchedCatalog.books.length,
      });

      return {
        catalog: fetchedCatalog,
        coversIndex: fetchedCoversIndex,
        fromCache: false,
        fetchedAt,
      };
    },

    async loadMoreCatalog(
      sourceId: string,
      options?: { signal?: AbortSignal; categoryId?: string }
    ): Promise<LoadMoreCatalogResult> {
      const cleanId = sourceId.trim();
      const source = await deps.store.getSource(cleanId);
      if (!source) {
        throw new Error(`找不到指定的书源配置：${cleanId}`);
      }

      const expectedFingerprint = buildBookSourceCatalogScopeFingerprint(source);
      const cached = await deps.store.getCachedCatalog(
        source.id,
        expectedFingerprint
      );
      if (!cached || cached.scopeFingerprint !== expectedFingerprint) {
        throw new Error('请先刷新书源目录，再加载更多书目。');
      }

      const requestedCategoryId = options?.categoryId?.trim() || undefined;
      const targetCategory = requestedCategoryId
        ? cached.catalog.categories.find((cat) => cat.id === requestedCategoryId)
        : undefined;
      const nextPageUrl = requestedCategoryId
        ? targetCategory?.nextPageUrl?.trim()
        : cached.catalog.nextPageUrl?.trim();
      if (!nextPageUrl) {
        return {
          catalog: cached.catalog,
          addedCount: 0,
          hasMore: false,
          fetchedAt: cached.fetchedAt,
        };
      }

      const secret = await readScopedSecretForSource(source);
      const snapshotUrl = source.catalogUrl;

      let nextCatalog: BookSourceCatalog;
      try {
        const res = await fetchNextCatalogPage({
          catalogUrl: snapshotUrl,
          nextPageUrl,
          authType: source.authType,
          username: source.username,
          secret,
          signal: options?.signal,
          fetchImpl: deps.fetchImpl,
        });
        nextCatalog = res.catalog;
      } catch (err) {
        const rawMsg = err instanceof Error ? err.message : String(err);
        const safeMsg = sanitizeBookSourceErrorMessage(rawMsg, [
          secret,
          source.username && secret ? `${source.username}:${secret}` : null,
        ]);
        throw new Error(safeMsg);
      }

      const latestSource = await deps.store.getSource(source.id);
      if (
        !latestSource ||
        latestSource.catalogUrl !== snapshotUrl ||
        buildBookSourceCatalogScopeFingerprint(latestSource) !==
          expectedFingerprint
      ) {
        throw new Error(`书源「${source.name}」配置已变更，已放弃旧分页结果。`);
      }

      const { catalog: mergedCatalog, addedCount } =
        mergeBookSourceCatalogPages(
          cached.catalog,
          nextCatalog,
          targetCategory ? { targetCategoryId: targetCategory.id } : undefined
        );
      const fetchedAt = getNowIsoUtc(clock);

      await deps.store.saveCachedCatalog({
        sourceId: latestSource.id,
        catalog: mergedCatalog,
        ...(cached.coversIndex ? { coversIndex: cached.coversIndex } : {}),
        fetchedAt,
        scopeFingerprint: expectedFingerprint,
      });

      await deps.store.saveSource({
        ...latestSource,
        updatedAt: fetchedAt,
        lastSyncedAt: fetchedAt,
        lastBookCount: mergedCatalog.books.length,
      });

      return {
        catalog: mergedCatalog,
        addedCount,
        hasMore: targetCategory
          ? Boolean(mergedCatalog.categories.find((c) => c.id === targetCategory.id)?.nextPageUrl)
          : Boolean(mergedCatalog.nextPageUrl),
        fetchedAt,
      };
    },

    async searchRemoteCatalog(
      sourceId: string,
      query: string,
      options?: { signal?: AbortSignal }
    ): Promise<SearchRemoteBookSourceResult> {
      const cleanId = sourceId.trim();
      const cleanQuery = query.trim();
      if (!cleanQuery) {
        throw new Error('请输入要搜索的关键词。');
      }
      const source = await deps.store.getSource(cleanId);
      if (!source) {
        throw new Error(`找不到指定的书源配置：${cleanId}`);
      }
      const expectedFingerprint = buildBookSourceCatalogScopeFingerprint(source);
      const cached = await deps.store.getCachedCatalog(
        source.id,
        expectedFingerprint
      );
      const searchUrlTemplate = resolveEffectiveSearchUrlTemplate(
        source.catalogUrl,
        cached?.catalog
      );
      if (!searchUrlTemplate) {
        throw new Error('当前书源暂未提供在线远程搜索接口。');
      }

      const secret = await readScopedSecretForSource(source);
      try {
        const res = await searchOpdsCatalog({
          catalogUrl: source.catalogUrl,
          searchUrlTemplate,
          query: cleanQuery,
          authType: source.authType,
          username: source.username,
          secret,
          signal: options?.signal,
          fetchImpl: deps.fetchImpl,
        });
        return {
          books: res.catalog.books,
          catalog: res.catalog,
          latencyMs: res.latencyMs,
        };
      } catch (err) {
        const rawMsg = err instanceof Error ? err.message : String(err);
        const safeMsg = sanitizeBookSourceErrorMessage(rawMsg, [
          secret,
          source.username && secret ? `${source.username}:${secret}` : null,
        ]);
        throw new Error(safeMsg);
      }
    },

    async previewRemoteBook(input) {
      if (input.book.format === 'cbz' || input.book.format === 'comic') {
        throw new Error('这是漫画，请使用页图预览。');
      }
      return readPreviewFromSource(input, async (bytes, format, fromPublisherSample) => ({
        ...extractReadingExcerpt(await parseDocument({ fileName: `preview.${format}`, bytes })),
        fromPublisherSample,
      }), true);
    },

    async previewComicArchive(input) {
      if (input.book.format !== 'cbz' && input.book.format !== 'epub' && input.book.format !== 'comic') {
        throw new Error('该漫画源请从章节目录打开页图。');
      }
      return readPreviewFromSource(input, async (bytes, format) => {
        if (format === 'cbz') {
          const first = await extractCbzPreview(bytes, { parseZipEntries, extractZipEntryBytes });
          return { pages: [{ index: 0, src: bytesToBase64DataUri(first.bytes, first.mimeType) }], totalPages: first.totalPages };
        }
        const document = await parseDocument({ fileName: `preview.${format}`, bytes });
        if (format === 'comic') {
          for (const chapter of document.chapters ?? []) {
            const manifest = parseComicChapterManifest(chapter.rawSourceText);
            const pages = (manifest?.pages ?? []).flatMap((page) => {
              const fallbackSrc = resolvePreviewPageUrl(page.fallbackSrc, input);
              const src = resolvePreviewPageUrl(page.src, input) ?? fallbackSrc;
              if (!src) return [];
              return [{ index: page.index, src, ...(fallbackSrc && fallbackSrc !== src ? { fallbackSrc } : {}) }];
            });
            if (pages.length) return { pages: pages.slice(0, 3), totalPages: pages.length };
          }
          throw new Error('该漫画清单没有可直接预览的页图，请打开阅读器加载章节。');
        }
        const assets = document.comicAssets ?? [];
        const firstPage = assets[0];
        if (!firstPage || document.requiresLocalReview) {
          throw new Error(document.warning || '该漫画文件暂无可预览的页图。');
        }
        return {
          pages: [{ index: 0, src: bytesToBase64DataUri(firstPage.bytes, firstPage.mimeType) }],
          totalPages: assets.length,
        };
      });
    },

    async downloadBookForPreview(
      input: DownloadBookForPreviewInput
    ): Promise<DownloadBookForPreviewResult> {
      const cleanSourceId = input.sourceId.trim();
      const source = await deps.store.getSource(cleanSourceId);
      if (!source) {
        throw new Error(`找不到指定的书源配置：${cleanSourceId}`);
      }

      const secret = await readScopedSecretForSource(source);

      const downloadUrl = resolveBookItemDownloadUrl(
        source.catalogUrl,
        input.catalog,
        input.book
      );

      const { bytes, sha256 } = await downloadBookBytes({
        url: downloadUrl,
        catalogUrl: source.catalogUrl,
        format: input.book.format,
        expectedSizeBytes: input.book.sizeBytes,
        expectedSha256: input.book.sha256,
        authType: source.authType,
        username: source.username,
        secret,
        onProgress: input.onProgress,
        signal: input.signal,
        fetchImpl: deps.fetchImpl,
      });

      const existingItems = await deps.repository.knowledgeRepo.listItems();
      const importStatus = findBookImportStatus(
        existingItems,
        {
          ...input.book,
          sha256: input.book.sha256 ?? sha256,
        },
        source.id
      );

      let resolvedCoversIndex = input.coversIndex ?? null;
      if (!resolvedCoversIndex && !input.book.coverPath) {
        try {
          const expectedFingerprint =
            buildBookSourceCatalogScopeFingerprint(source);
          const cachedEntry = await deps.store.getCachedCatalog(
            source.id,
            expectedFingerprint
          );
          if (cachedEntry?.coversIndex) {
            resolvedCoversIndex = cachedEntry.coversIndex;
          }
        } catch {
          // 缓存封面索引读取异常不阻断原书下载
        }
      }

      const coverUri = resolveBookCoverUrl(
        source.catalogUrl,
        input.book,
        input.catalog,
        resolvedCoversIndex
      );

      return {
        fileName: deriveDownloadFileName(input.book),
        bytes,
        sha256,
        bookTitle: input.book.title,
        bookAuthor: input.book.author,
        dimension: input.book.dimension,
        alreadyImportedBookId: importStatus.importedBookId,
        matchedPersonalBookId: importStatus.matchedPersonalBookId,
        matchedBuiltinBookId: importStatus.matchedBuiltinBookId,
        coverUri,
      };
    },

    async fetchBookCoverDataUri(
      input: FetchBookCoverDataUriInput
    ): Promise<string | null> {
      const cleanSourceId = input.sourceId.trim();
      const cleanCoverUrl = input.coverUrl.trim();
      if (!cleanSourceId || !cleanCoverUrl) {
        return null;
      }

      let parsedCoverUrl: URL;
      try {
        parsedCoverUrl = new URL(cleanCoverUrl);
      } catch {
        return null;
      }
      if (
        parsedCoverUrl.protocol !== 'http:' &&
        parsedCoverUrl.protocol !== 'https:'
      ) {
        return null;
      }

      const source = await deps.store.getSource(cleanSourceId);
      if (!source) {
        return null;
      }

      const fetchFn: BookSourceFetchLike | null =
        deps.fetchImpl ??
        (typeof globalThis.fetch === 'function'
          ? (reqUrl, init) => globalThis.fetch(reqUrl, init)
          : null);
      if (!fetchFn) {
        return null;
      }

      let sameOrigin = false;
      try {
        sameOrigin = isSameBookSourceOrigin(
          source.catalogUrl,
          parsedCoverUrl.toString()
        );
      } catch {
        sameOrigin = false;
      }

      let authHeaders: Record<string, string> = {};
      if (source.authType !== 'none' && sameOrigin) {
        try { assertBookCredentialTransport(parsedCoverUrl); } catch { return null; }
        const secret = await readScopedSecretForSource(source);
        try {
          authHeaders = buildBookSourceAuthHeaders({
            authType: source.authType,
            username: source.username,
            secret,
          });
        } catch {
          return null;
        }
      }

      const controller = new AbortController();
      const onExternalAbort = () => {
        controller.abort(input.signal?.reason);
      };
      if (input.signal) {
        if (input.signal.aborted) {
          return null;
        }
        input.signal.addEventListener('abort', onExternalAbort, { once: true });
      }
      const timeoutTimer = setTimeout(() => {
        controller.abort(new Error('timeout'));
      }, BOOK_COVER_FETCH_TIMEOUT_MS);

      try {
        const response = await fetchFn(parsedCoverUrl.toString(), {
          method: 'GET',
          headers: {
            Accept: 'image/jpeg, image/png, image/webp, image/*;q=0.8',
            ...authHeaders,
          },
          signal: controller.signal,
        });

        if (!response.ok) {
          return null;
        }

        const bytes = await readBoundedCoverBytes(
          response,
          MAX_EPUB_COVER_IMAGE_BYTES
        );
        if (!bytes || bytes.byteLength === 0) {
          return null;
        }

        const mime = detectCoverImageMime(bytes);
        if (!mime) {
          return null;
        }

        const dataUri = `data:${mime};base64,${encodeCoverBytesToBase64(bytes)}`;
        if (dataUri.length > MAX_COVER_DATA_URI_LENGTH) {
          return null;
        }
        return dataUri;
      } catch {
        return null;
      } finally {
        clearTimeout(timeoutTimer);
        if (input.signal) {
          input.signal.removeEventListener('abort', onExternalAbort);
        }
      }
    },
  };
}
