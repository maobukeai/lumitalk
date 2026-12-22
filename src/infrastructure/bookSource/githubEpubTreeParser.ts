import type { BookSourceBookItem, BookSourceCatalog, BookSourceCategory } from '../../domain/types';

const GITHUB_API_ORIGIN = 'https://api.github.com';
const GITHUB_WEB_ORIGIN = 'https://github.com';
const GITHUB_RAW_ORIGIN = 'https://raw.githubusercontent.com';
const GITHUB_OWNER_REPO = '([A-Za-z0-9][A-Za-z0-9-]{0,38})\\/([A-Za-z0-9_.-]{1,100})';
const GITHUB_REF_PATTERN = '([A-Za-z0-9_.-]{1,128})';
const GITHUB_SHA40_PATTERN = '([a-fA-F0-9]{40})';
const GITHUB_TREE_PATH = new RegExp(`^\\/repos\\/${GITHUB_OWNER_REPO}\\/git\\/trees\\/${GITHUB_REF_PATTERN}$`);
const GITHUB_BLOB_PATH = new RegExp(`^\\/repos\\/${GITHUB_OWNER_REPO}\\/git\\/blobs\\/${GITHUB_SHA40_PATTERN}$`);
const GITHUB_WEB_TREE_PATH = new RegExp(`^\\/${GITHUB_OWNER_REPO}\\/tree\\/${GITHUB_REF_PATTERN}$`);
const GITHUB_WEB_TREE_LIST_PATH = new RegExp(`^\\/${GITHUB_OWNER_REPO}\\/tree-list\\/${GITHUB_SHA40_PATTERN}$`);
const GITHUB_RAW_EPUB_PATH = new RegExp(`^\\/${GITHUB_OWNER_REPO}\\/${GITHUB_SHA40_PATTERN}\\/(.+\\.epub)$`, 'i');
const MIN_EPUB_BYTES = 1_024;
const MAX_EPUB_BYTES = 100_000_000;
const EPUB_CATEGORY: BookSourceCategory = { id: 'github-epub', label: '电子书', dimension: 'cognition' };

export interface GitHubEpubTreeSource {
  owner: string;
  repository: string;
  ref: string;
}

export function parseGitHubEpubTreeSource(url: URL): GitHubEpubTreeSource | null {
  if (url.origin !== GITHUB_API_ORIGIN || url.username || url.password || url.hash || url.search !== '?recursive=1') {
    return null;
  }
  const match = GITHUB_TREE_PATH.exec(url.pathname);
  if (!match) return null;
  const [, owner, repository, ref] = match;
  if (!owner || !repository || !ref || repository.includes('..') || ref.includes('..')) return null;
  return { owner, repository, ref };
}

export function buildGitHubWebTreePageUrl(source: GitHubEpubTreeSource): string {
  return `${GITHUB_WEB_ORIGIN}/${source.owner}/${source.repository}/tree/${source.ref}`;
}

export function buildGitHubWebTreeListUrl(source: GitHubEpubTreeSource, commitOid: string): string {
  if (!/^[a-fA-F0-9]{40}$/.test(commitOid)) {
    throw new Error('GitHub 仓库提交标识无效。');
  }
  return `${GITHUB_WEB_ORIGIN}/${source.owner}/${source.repository}/tree-list/${commitOid.toLowerCase()}`;
}

export function isGitHubWebFallbackUrl(url: URL): boolean {
  if (url.origin !== GITHUB_WEB_ORIGIN || url.username || url.password || url.hash || url.search) {
    return false;
  }
  if (url.pathname.includes('..')) return false;
  return GITHUB_WEB_TREE_PATH.test(url.pathname) || GITHUB_WEB_TREE_LIST_PATH.test(url.pathname);
}

export function isGitHubEpubBlobUrl(url: URL): boolean {
  return url.origin === GITHUB_API_ORIGIN && !url.username && !url.password && !url.hash &&
    !url.search && !url.pathname.includes('..') && GITHUB_BLOB_PATH.test(url.pathname);
}

export function isGitHubRawEpubUrl(url: URL): boolean {
  if (url.origin !== GITHUB_RAW_ORIGIN || url.username || url.password || url.hash || url.search) {
    return false;
  }
  if (url.pathname.includes('..')) return false;
  const match = GITHUB_RAW_EPUB_PATH.exec(url.pathname);
  if (!match) return false;
  const [, owner, repository, oid, encodedPath] = match;
  if (!owner || !repository || !oid || !encodedPath || repository.includes('..')) return false;
  let decodedPath: string;
  try {
    decodedPath = encodedPath
      .split('/')
      .map((seg) => decodeURIComponent(seg))
      .join('/');
  } catch {
    return false;
  }
  return getEpubSegments(decodedPath) !== null;
}

export function extractGitHubWebCommitOid(html: string): string | null {
  if (typeof html !== 'string' || html.length === 0) return null;
  const direct = /"currentOid"\s*:\s*"([a-fA-F0-9]{40})"/.exec(html);
  if (direct?.[1]) return direct[1].toLowerCase();
  const escaped = /&quot;currentOid&quot;\s*:\s*&quot;([a-fA-F0-9]{40})&quot;/.exec(html);
  if (escaped?.[1]) return escaped[1].toLowerCase();
  return null;
}

function stablePathHashHex(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= ch + ((i + 1) & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

function deriveEpubTitle(segments: readonly string[]): string {
  const fileTitle = segments.at(-1)!.slice(0, -5).trim();
  const directoryTitle = segments.slice(0, -1).join(' / ').trim();
  return (/^(?:i?book|index)$/i.test(fileTitle) && directoryTitle ? directoryTitle : fileTitle)
    .slice(0, 200)
    .trimEnd();
}

function getEpubSegments(path: unknown): string[] | null {
  if (typeof path !== 'string' || path.length > 500 || path.includes('..') ||
    /[%\\\u0000-\u001f\u007f]/.test(path) || !/\.epub$/i.test(path)) return null;
  const segments = path.split('/');
  if (segments.some((part) => !part || part === '.')) return null;
  return segments;
}

export function parseGitHubEpubTreeCatalog(
  raw: unknown,
  source: GitHubEpubTreeSource
): BookSourceCatalog {
  const tree = raw as { tree?: unknown; truncated?: unknown } | null;
  if (tree?.truncated === true) {
    throw new Error('GitHub 书库目录被截断。请选择更小的公开仓库或子树。');
  }
  if (tree?.truncated !== false || !Array.isArray(tree.tree)) {
    throw new Error('GitHub 未返回有效的公开书库树目录。');
  }
  const books: BookSourceBookItem[] = [];
  const seenBlobs = new Set<string>();
  const downloadRoot = `${GITHUB_API_ORIGIN}/repos/${source.owner}/${source.repository}/git/blobs`;
  for (const item of tree.tree) {
    if (!item || typeof item !== 'object') continue;
    const { path, size, mode, type, sha } = item as Record<string, unknown>;
    if (type !== 'blob' || (mode !== '100644' && mode !== '100755') ||
      typeof size !== 'number' || !Number.isSafeInteger(size) ||
      size < MIN_EPUB_BYTES || size > MAX_EPUB_BYTES ||
      typeof sha !== 'string' || !/^[a-fA-F0-9]{40}$/.test(sha)) continue;

    const blobId = sha.toLowerCase();
    if (seenBlobs.has(blobId)) continue;
    const segments = getEpubSegments(path);
    if (!segments) continue;
    const title = deriveEpubTitle(segments);
    if (!title) continue;
    seenBlobs.add(blobId);
    books.push({
      id: `github-${blobId}`,
      code: blobId,
      title,
      author: '佚名',
      categoryId: EPUB_CATEGORY.id,
      dimension: EPUB_CATEGORY.dimension,
      format: 'epub',
      path: `github/${blobId}.epub`,
      sizeBytes: size,
      downloadUrl: `${downloadRoot}/${blobId}`,
    });
  }
  if (books.length === 0) throw new Error('GitHub 书库中没有可直接下载的 EPUB 文件。');
  return {
    schemaVersion: 1,
    protocol: 'github_epub_tree',
    sourceName: `${source.owner}/${source.repository}`.slice(0, 120),
    updatedAt: new Date().toISOString(),
    basePath: './',
    categories: [EPUB_CATEGORY],
    books,
  };
}

/**
 * 解析 GitHub Web 文件树接口（`https://github.com/<owner>/<repo>/tree-list/<oid>`）返回的 JSON，
 * 作为 `api.github.com` 匿名 60 次/小时限流时的免配额备用目录线路，并生成固定提交 OID 的
 * `raw.githubusercontent.com` 直链下载地址（同样不消耗 GitHub API 配额）。
 */
export function parseGitHubWebTreeListCatalog(
  raw: unknown,
  source: GitHubEpubTreeSource,
  commitOid: string
): BookSourceCatalog {
  if (!/^[a-fA-F0-9]{40}$/.test(commitOid)) {
    throw new Error('GitHub 书库提交标识无效。');
  }
  const normalizedOid = commitOid.toLowerCase();
  const payload = raw as { paths?: unknown } | null;
  if (!payload || !Array.isArray(payload.paths)) {
    throw new Error('GitHub 备用目录未返回有效的文件列表。');
  }
  const books: BookSourceBookItem[] = [];
  const seenPaths = new Set<string>();
  const rawBase = `${GITHUB_RAW_ORIGIN}/${source.owner}/${source.repository}/${normalizedOid}`;

  for (const item of payload.paths) {
    const segments = getEpubSegments(item);
    if (!segments) continue;
    const normalizedPath = segments.join('/');
    if (seenPaths.has(normalizedPath)) continue;
    const title = deriveEpubTitle(segments);
    if (!title) continue;
    seenPaths.add(normalizedPath);
    const idHash = stablePathHashHex(`${source.owner}/${source.repository}:${normalizedPath}`);
    const encodedPath = segments.map((seg) => encodeURIComponent(seg)).join('/');
    books.push({
      id: `github-raw-${idHash}`,
      code: idHash,
      title,
      author: '佚名',
      categoryId: EPUB_CATEGORY.id,
      dimension: EPUB_CATEGORY.dimension,
      format: 'epub',
      path: `github/${idHash}.epub`,
      sizeBytes: 0,
      downloadUrl: `${rawBase}/${encodedPath}`,
    });
  }

  if (books.length === 0) {
    throw new Error('GitHub 书库中没有可直接下载的 EPUB 文件。');
  }

  return {
    schemaVersion: 1,
    protocol: 'github_epub_tree',
    sourceName: `${source.owner}/${source.repository}`.slice(0, 120),
    updatedAt: new Date().toISOString(),
    basePath: './',
    categories: [EPUB_CATEGORY],
    books,
  };
}
