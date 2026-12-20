import type { BookSourceBookItem, BookSourceCatalog, BookSourceCategory } from '../../domain/types';

const GITHUB_API_ORIGIN = 'https://api.github.com';
const GITHUB_TREE_PATH = /^\/repos\/([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([A-Za-z0-9_.-]{1,100})\/git\/trees\/([A-Za-z0-9_.-]{1,128})$/;
const GITHUB_BLOB_PATH = /^\/repos\/[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}\/git\/blobs\/[a-f0-9]{40}$/i;
const MIN_EPUB_BYTES = 1_024;
const MAX_EPUB_BYTES = 100_000_000;
const EPUB_CATEGORY: BookSourceCategory = { id: 'github-epub', label: '电子书', dimension: 'cognition' };

interface GitHubEpubTreeSource {
  owner: string;
  repository: string;
}

export function parseGitHubEpubTreeSource(url: URL): GitHubEpubTreeSource | null {
  if (url.origin !== GITHUB_API_ORIGIN || url.username || url.password || url.hash || url.search !== '?recursive=1') {
    return null;
  }
  const match = GITHUB_TREE_PATH.exec(url.pathname);
  if (!match) return null;
  const [, owner, repository, ref] = match;
  if (!owner || !repository || !ref || repository.includes('..') || ref.includes('..')) return null;
  return { owner, repository };
}

export function isGitHubEpubBlobUrl(url: URL): boolean {
  return url.origin === GITHUB_API_ORIGIN && !url.username && !url.password && !url.hash &&
    !url.search && !url.pathname.includes('..') && GITHUB_BLOB_PATH.test(url.pathname);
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
    const fileTitle = segments.at(-1)!.slice(0, -5).trim();
    const directoryTitle = segments.slice(0, -1).join(' / ').trim();
    const title = (/^(?:i?book|index)$/i.test(fileTitle) && directoryTitle ? directoryTitle : fileTitle)
      .slice(0, 200).trimEnd();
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
