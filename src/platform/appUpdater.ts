import { loadLivePcm } from './livePcm';
import { isTauriDesktop } from './desktopRuntime';
import { openDesktopExternalUrl } from './desktopUpdater';

export const APP_AUTHOR = '猫步可爱';
export const GITHUB_OWNER = 'maobukeai';
export const GITHUB_REPO = 'lumitalk';
export const GITHUB_REPO_URL = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}`;
export const GITHUB_RELEASES_URL = `${GITHUB_REPO_URL}/releases`;
export const GITHUB_LATEST_RELEASE_URL = `${GITHUB_REPO_URL}/releases/latest`;
export const GITHUB_LATEST_MANIFEST_URL = `${GITHUB_REPO_URL}/releases/latest/download/latest.json`;
export const GITHUB_LATEST_RELEASE_API_URL = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`;
export const GITHUB_DOWNLOAD_MIRROR_PREFIXES: readonly string[] = [
  'https://gh-proxy.com/',
  'https://ghfast.top/',
];

const DEFAULT_UPDATE_TIMEOUT_MS = 12_000;
const MIRROR_MANIFEST_TIMEOUT_MS = 5_000;

interface CachedApiReleaseEntry {
  etag: string;
  release: GitHubReleaseInfo;
}

const cachedApiReleaseByUrl = new Map<string, CachedApiReleaseEntry>();

/** 仅供单元测试重置 GitHub API ETag 缓存 */
export function clearUpdateApiCacheForTests(): void {
  cachedApiReleaseByUrl.clear();
}

function buildMirrorManifestUrls(manifestUrl: string): string[] {
  if (!isTrustedGitHubUrl(manifestUrl)) return [];
  const trimmed = manifestUrl.trim();
  const isOfficialManifest = new RegExp(
    `^https://github\\.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases/`,
    'i'
  ).test(trimmed);
  if (!isOfficialManifest) return [];
  return GITHUB_DOWNLOAD_MIRROR_PREFIXES.map((prefix) => `${prefix}${trimmed}`);
}

async function fetchJsonWithSubTimeout(
  fetchFn: typeof fetch,
  url: string,
  outerSignal: AbortSignal,
  subTimeoutMs: number
): Promise<Response> {
  const subController = new AbortController();
  const onOuterAbort = () => subController.abort();
  if (outerSignal.aborted) {
    subController.abort();
  } else {
    outerSignal.addEventListener('abort', onOuterAbort, { once: true });
  }
  const subTimer = setTimeout(() => subController.abort(), Math.max(1000, subTimeoutMs));
  try {
    return await fetchFn(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: subController.signal,
    });
  } finally {
    clearTimeout(subTimer);
    outerSignal.removeEventListener('abort', onOuterAbort);
  }
}

export interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

export interface ReleaseAssetInfo {
  name: string;
  downloadUrl: string;
  sizeBytes: number;
  contentType: string;
  sha256?: string | null;
}

export interface GitHubReleaseInfo {
  tagName: string;
  version: string;
  name: string;
  body: string;
  publishedAt: string | null;
  htmlUrl: string;
  prerelease: boolean;
  apkAsset: ReleaseAssetInfo | null;
  windowsAsset?: ReleaseAssetInfo | null;
  checksumAsset: ReleaseAssetInfo | null;
}

export type UpdateCheckResult =
  | {
      status: 'available';
      currentVersion: string;
      release: GitHubReleaseInfo;
      checkedAt: string;
    }
  | {
      status: 'up_to_date';
      currentVersion: string;
      release: GitHubReleaseInfo;
      checkedAt: string;
    }
  | {
      status: 'no_release';
      currentVersion: string;
      checkedAt: string;
      message: string;
    }
  | {
      status: 'error';
      currentVersion: string;
      checkedAt: string;
      rateLimited?: boolean;
      message: string;
    };

export interface CheckForUpdateOptions {
  currentVersion: string;
  fetchImpl?: typeof fetch;
  apiUrl?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  now?: () => Date;
  supportedAbis?: readonly string[] | null;
  desktopFallback?: () => Promise<unknown>;
  manifestUrl?: string;
}

export interface ApkDownloadProgress {
  bytesWritten: number;
  totalBytes: number;
  percent: number | null;
  speedBps?: number | null;
  sourceLabel?: string | null;
}

export interface DownloadableFileLike {
  uri: string;
  preview?: (options?: { mimeType?: string }) => Promise<void>;
  sha256?: string | null | (() => Promise<string | null> | string | null);
  delete?: () => Promise<void> | void;
}

export interface FileSystemDownloadAdapter {
  downloadToCache(params: {
    url: string;
    fileName: string;
    onProgress?: (data: { bytesWritten: number; totalBytes: number }) => void;
    signal?: AbortSignal;
  }): Promise<DownloadableFileLike>;
}

export interface DownloadApkOptions {
  asset: ReleaseAssetInfo;
  checksumAsset?: ReleaseAssetInfo | null;
  fetchImpl?: typeof fetch;
  onProgress?: (progress: ApkDownloadProgress) => void;
  signal?: AbortSignal;
  fileSystemAdapter?: FileSystemDownloadAdapter;
  disableMirrors?: boolean;
}

export type DownloadApkResult =
  | {
      status: 'opened';
      fileUri: string;
      fileName: string;
      checksumVerified?: boolean;
    }
  | {
      status: 'permission_required';
      fileUri: string;
      fileName: string;
      message: string;
    }
  | {
      status: 'downloaded_open_failed';
      fileUri: string;
      fileName: string;
      message: string;
    }
  | { status: 'cancelled' }
  | { status: 'error'; message: string };

/**
 * 解析语义化版本（支持可选的 `v`/`V` 前缀、预发布标签，忽略 build metadata `+...`）。
 */
export function parseSemver(raw: string): ParsedSemver | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const match =
    /^[vV]?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(
      trimmed
    );
  if (!match) return null;

  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (
    !Number.isSafeInteger(major) ||
    !Number.isSafeInteger(minor) ||
    !Number.isSafeInteger(patch)
  ) {
    return null;
  }

  const prereleaseRaw = match[4];
  const prerelease = prereleaseRaw
    ? prereleaseRaw.split('.').filter((part) => part.length > 0)
    : [];

  return { major, minor, patch, prerelease };
}

function comparePrereleaseIdentifiers(a: string, b: string): number {
  const aIsNum = /^\d+$/.test(a);
  const bIsNum = /^\d+$/.test(b);
  if (aIsNum && bIsNum) {
    const diff = Number(a) - Number(b);
    return diff === 0 ? 0 : diff < 0 ? -1 : 1;
  }
  if (aIsNum && !bIsNum) return -1;
  if (!aIsNum && bIsNum) return 1;
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/**
 * 按 SemVer 2.0.0 比较两个版本号；返回值 <0 / 0 / >0。
 * 若任一输入非法，抛出异常（上层 `isNewerVersion` 会安全返回 false）。
 */
export function compareVersions(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) {
    throw new Error(`Invalid semver comparison: "${a}" vs "${b}"`);
  }

  if (pa.major !== pb.major) return pa.major < pb.major ? -1 : 1;
  if (pa.minor !== pb.minor) return pa.minor < pb.minor ? -1 : 1;
  if (pa.patch !== pb.patch) return pa.patch < pb.patch ? -1 : 1;

  const aPre = pa.prerelease;
  const bPre = pb.prerelease;
  if (aPre.length === 0 && bPre.length === 0) return 0;
  if (aPre.length === 0) return 1; // 正式版大于同号预发布版
  if (bPre.length === 0) return -1;

  const maxLen = Math.max(aPre.length, bPre.length);
  for (let i = 0; i < maxLen; i++) {
    const partA = aPre[i];
    const partB = bPre[i];
    if (partA === undefined) return -1;
    if (partB === undefined) return 1;
    const cmp = comparePrereleaseIdentifiers(partA, partB);
    if (cmp !== 0) return cmp;
  }
  return 0;
}

/** 仅当两个版本均合法且 candidate 严格高于 current 时返回 true */
export function isNewerVersion(candidate: string, current: string): boolean {
  if (!parseSemver(candidate) || !parseSemver(current)) {
    return false;
  }
  return compareVersions(candidate, current) > 0;
}

/** 校验链接是否为可信的 HTTPS GitHub 域名 */
export function isTrustedGitHubUrl(rawUrl: string): boolean {
  if (typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  const host = parsed.hostname.toLowerCase();
  if (host === 'github.com' || host === 'api.github.com') {
    return true;
  }
  return host.endsWith('.githubusercontent.com');
}

export interface DownloadCandidate {
  url: string;
  label: string;
  isMirror: boolean;
}

/**
 * 为已通过安全校验的 GitHub 官方安装包地址生成下载候选线路。
 * 仅在已取得权威 SHA-256 摘要（`allowMirrors = true`）时才启用 HTTPS 加速镜像，
 * 确保第三方节点无法篡改安装包；镜像异常或校验失败时会立即回退至 GitHub 官方直连。
 */
export function buildAcceleratedDownloadCandidates(
  githubUrl: string,
  allowMirrors: boolean
): DownloadCandidate[] {
  if (!isTrustedGitHubUrl(githubUrl)) return [];
  const trimmed = githubUrl.trim();
  const isOfficialReleaseAsset = new RegExp(
    `^https://github\\.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases/download/`,
    'i'
  ).test(trimmed);
  const direct: DownloadCandidate = {
    url: trimmed,
    label: 'GitHub 直连',
    isMirror: false,
  };
  if (!allowMirrors || !isOfficialReleaseAsset) {
    return [direct];
  }
  const mirrors: DownloadCandidate[] = GITHUB_DOWNLOAD_MIRROR_PREFIXES.map(
    (prefix, idx) => ({
      url: `${prefix}${trimmed}`,
      label: `加速线路 ${idx + 1}`,
      isMirror: true,
    })
  );
  return [...mirrors, direct];
}

/** 从 GitHub release tag HTML 中温和提取更新说明纯文本（仅作为无 API / 无 latest.json 时的兜底） */
export function extractReleaseNotesFromHtml(html: string): string {
  if (typeof html !== 'string' || !html) return '';
  const match =
    /<div[^>]*class="[^"]*\bmarkdown-body\b[^"]*"[^>]*>([\s\S]*?)<\/div>/i.exec(
      html
    );
  const rawFragment = match?.[1] ?? '';
  if (!rawFragment) return '';
  const text = rawFragment
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return text.slice(0, 4000);
}

export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** 温和清理 GitHub Release Markdown 标记，提升手机端阅读体验 */
export function formatReleaseNotes(raw: string): string {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (!trimmed) {
    return '本次更新包含功能优化与问题修复，可前往 GitHub 查看完整说明。';
  }
  const normalized = trimmed.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n').map((line) => {
    let cleaned = line;
    // 去掉标题井号前缀
    cleaned = cleaned.replace(/^\s{0,3}#{1,6}\s+/, '');
    // 列表符号统一为中文阅读友好的圆点
    cleaned = cleaned.replace(/^\s*[-*+]\s+/, '• ');
    // 链接 [label](url) -> label
    cleaned = cleaned.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '$1');
    // 粗体 / 斜体 / 行内代码标记剥离
    cleaned = cleaned.replace(/\*\*([^*]+)\*\*/g, '$1');
    cleaned = cleaned.replace(/__([^_]+)__/g, '$1');
    cleaned = cleaned.replace(/`([^`]+)`/g, '$1');
    return cleaned.trimEnd();
  });
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

function parseAssetRecord(item: unknown): ReleaseAssetInfo | null {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
  const obj = item as Record<string, unknown>;
  const name = typeof obj.name === 'string' ? obj.name.trim() : '';
  const downloadUrl =
    typeof obj.browser_download_url === 'string'
      ? obj.browser_download_url.trim()
      : '';
  if (!name || !downloadUrl || !isTrustedGitHubUrl(downloadUrl)) {
    return null;
  }
  const sizeBytes =
    typeof obj.size === 'number' && Number.isFinite(obj.size) && obj.size >= 0
      ? obj.size
      : 0;
  const contentType =
    typeof obj.content_type === 'string' ? obj.content_type.trim() : '';
  const rawDigest = typeof obj.digest === 'string' ? obj.digest.trim() : '';
  const digestMatch = /^(?:sha256:)?([0-9a-fA-F]{64})$/.exec(rawDigest);
  const sha256 = digestMatch?.[1] ? digestMatch[1].toLowerCase() : null;
  return { name, downloadUrl, sizeBytes, contentType, ...(sha256 ? { sha256 } : {}) };
}

const ABI_SPECIFIC_APK = /(?:^|[._ -])(?:arm64|armeabi|armv7a?|aarch64|x86|x64|amd64|riscv64|mips(?:64)?)[._ -]/i;

const CANONICAL_ABI_PATTERNS: ReadonlyArray<{ abi: string; pattern: RegExp }> = [
  { abi: 'arm64-v8a', pattern: /(?:^|[._ -])(?:arm64-v8a|arm64|aarch64)(?:[._ -]|\.apk$)/i },
  { abi: 'armeabi-v7a', pattern: /(?:^|[._ -])(?:armeabi-v7a|armeabi|armv7a?)(?:[._ -]|\.apk$)/i },
  { abi: 'x86_64', pattern: /(?:^|[._ -])(?:x86_64|x64|amd64)(?:[._ -]|\.apk$)/i },
  { abi: 'x86', pattern: /(?:^|[._ -])x86(?:[._ -]|\.apk$)/i },
  { abi: 'riscv64', pattern: /(?:^|[._ -])riscv64(?:[._ -]|\.apk$)/i },
];

function normalizeAbiName(raw: string): string | null {
  const clean = raw.trim().toLowerCase();
  if (!clean) return null;
  if (clean === 'arm64-v8a' || clean === 'arm64' || clean === 'aarch64') return 'arm64-v8a';
  if (clean === 'armeabi-v7a' || clean === 'armeabi' || clean === 'armv7a' || clean === 'armv7') {
    return 'armeabi-v7a';
  }
  if (clean === 'x86_64' || clean === 'x64' || clean === 'amd64') return 'x86_64';
  if (clean === 'x86') return 'x86';
  if (clean === 'riscv64') return 'riscv64';
  return clean;
}

function detectApkAbi(assetName: string): string | null {
  for (const entry of CANONICAL_ABI_PATTERNS) {
    if (entry.pattern.test(assetName)) return entry.abi;
  }
  return null;
}

/**
 * 读取当前 Android 设备支持的 CPU ABI 优先级列表（源自 `Build.SUPPORTED_ABIS`）。
 * 非 Android / Web / 单元测试 / 旧二进制安全返回空数组，不猜测架构。
 */
export function getAndroidSupportedAbis(): string[] {
  try {
    const mod = loadLivePcm();
    const raw = mod?.supportedAbis?.();
    if (!Array.isArray(raw)) return [];
    const seen = new Set<string>();
    const normalized: string[] = [];
    for (const item of raw) {
      if (typeof item !== 'string') continue;
      const abi = normalizeAbiName(item);
      if (abi && !seen.has(abi)) {
        seen.add(abi);
        normalized.push(abi);
      }
    }
    return normalized;
  } catch {
    return [];
  }
}

/**
 * 按设备支持的 ABI 优先级选择最轻量安装包：
 * - 当已知 `supportedAbis`（如 `['arm64-v8a', 'armeabi-v7a']`）时，优先匹配对应架构的签名正式包（如 ~34 MB 的 arm64-v8a 包），显著减少更新下载流量；
 * - 若无匹配架构分包或未提供 `supportedAbis`，安全回退至 `universal` 通用包 / 旧版无后缀包，绝不盲猜设备架构；
 * - 始终严格过滤 `unsigned` 未签名包，且优先正式包而非 `debug` 包。
 */
export function pickApkAsset(
  assets: unknown[],
  supportedAbis?: readonly string[] | null
): ReleaseAssetInfo | null {
  if (!Array.isArray(assets)) return null;
  const signedApks = assets
    .map(parseAssetRecord)
    .filter(
      (asset): asset is ReleaseAssetInfo =>
        asset !== null &&
        /\.apk$/i.test(asset.name) &&
        !asset.name.toLowerCase().includes('unsigned')
    );
  if (signedApks.length === 0) return null;

  const baseScore = (asset: ReleaseAssetInfo): number => {
    const lower = asset.name.toLowerCase();
    let value = 0;
    if (!lower.includes('debug')) value += 100;
    if (lower.includes('lumitalk')) value += 20;
    if (lower.includes('universal')) value += 10;
    return value;
  };

  // 1. 若调用方/系统明确提供了设备支持的 ABI 列表，按系统优先顺序精准匹配分包
  if (Array.isArray(supportedAbis) && supportedAbis.length > 0) {
    const normalizedAbis: string[] = [];
    const seen = new Set<string>();
    for (const rawAbi of supportedAbis) {
      if (typeof rawAbi !== 'string') continue;
      const abi = normalizeAbiName(rawAbi);
      if (abi && !seen.has(abi)) {
        seen.add(abi);
        normalizedAbis.push(abi);
      }
    }
    for (const abi of normalizedAbis) {
      const matching = signedApks.filter((asset) => detectApkAbi(asset.name) === abi);
      if (matching.length > 0) {
        matching.sort((a, b) => baseScore(b) - baseScore(a));
        const best = matching[0];
        // 仅当匹配项为正式包（非 debug）时直接选用，否则继续寻找其他可用正式包或 universal
        if (best && !best.name.toLowerCase().includes('debug')) {
          return best;
        }
      }
    }
  }

  // 2. 回退到 universal 通用包或无架构后缀包（未知设备架构时绝不猜测分包）
  const universalCandidates = signedApks.filter(
    (asset) => !ABI_SPECIFIC_APK.test(asset.name)
  );
  if (universalCandidates.length === 0) return null;

  universalCandidates.sort((a, b) => baseScore(b) - baseScore(a));
  return universalCandidates[0] ?? null;
}

/** 判断当前 APK 资产属于标准版（arm64-v8a）、兼容版（universal）还是其他架构分包 */
export function getApkVariantInfo(assetName: string): {
  kind: 'arm64-v8a' | 'armeabi-v7a' | 'x86_64' | 'x86' | 'riscv64' | 'universal';
  label: string;
  shortLabel: string;
} {
  const abi = detectApkAbi(assetName);
  if (abi === 'arm64-v8a') {
    return {
      kind: 'arm64-v8a',
      label: 'Android 标准版（arm64-v8a）',
      shortLabel: '标准版 arm64',
    };
  }
  if (abi === 'armeabi-v7a') {
    return {
      kind: 'armeabi-v7a',
      label: 'Android 32位版（armeabi-v7a）',
      shortLabel: '32位版',
    };
  }
  if (abi === 'x86_64') {
    return {
      kind: 'x86_64',
      label: 'Android 模拟器版（x86_64）',
      shortLabel: 'x86_64',
    };
  }
  if (abi === 'x86') {
    return {
      kind: 'x86',
      label: 'Android 模拟器版（x86）',
      shortLabel: 'x86',
    };
  }
  if (abi === 'riscv64') {
    return {
      kind: 'riscv64',
      label: 'Android RISC-V 版（riscv64）',
      shortLabel: 'riscv64',
    };
  }
  return {
    kind: 'universal',
    label: 'Android 兼容版（universal）',
    shortLabel: '兼容版',
  };
}

/** 获取 Windows 安装包的用户友好名称 */
export function getWindowsVariantLabel(assetName: string): string {
  const lower = assetName.toLowerCase();
  if (lower.endsWith('.msi')) {
    return 'Windows MSI 安装包（x64）';
  }
  if (lower.includes('arm64') || lower.includes('aarch64')) {
    return 'Windows 安装包（ARM64）';
  }
  return 'Windows 安装包（x64）';
}

/** 匹配 Windows 桌面端正式安装包（优先 NSIS `*-setup.exe`，其次 `.exe` / `.msi`，忽略 unsigned / debug / blockmap） */
export function pickWindowsInstallerAsset(assets: unknown[]): ReleaseAssetInfo | null {
  if (!Array.isArray(assets)) return null;
  const candidates = assets
    .map(parseAssetRecord)
    .filter((asset): asset is ReleaseAssetInfo => {
      if (!asset) return false;
      const lower = asset.name.toLowerCase();
      if (lower.includes('unsigned') || lower.includes('blockmap')) return false;
      if (!lower.endsWith('.exe') && !lower.endsWith('.msi')) return false;
      return true;
    });
  if (candidates.length === 0) return null;

  const score = (asset: ReleaseAssetInfo): number => {
    const lower = asset.name.toLowerCase();
    let value = 0;
    if (!lower.includes('debug')) value += 100;
    if (lower.includes('lumitalk')) value += 40;
    if (lower.includes('windows') || lower.includes('win')) value += 20;
    if (lower.includes('x64') || lower.includes('amd64') || lower.includes('x86_64')) value += 15;
    if (lower.includes('setup') && lower.endsWith('.exe')) value += 12;
    else if (lower.endsWith('.exe')) value += 6;
    else if (lower.endsWith('.msi')) value += 4;
    return value;
  };

  candidates.sort((a, b) => score(b) - score(a));
  return candidates[0] ?? null;
}

/** 按目标运行端选出对应安装包资产与展示标签 */
export function getReleaseAssetForPlatform(
  release: GitHubReleaseInfo,
  target: 'android' | 'desktop-windows' | 'web' | 'ios'
): { asset: ReleaseAssetInfo | null; label: string; isWindows: boolean } {
  if (target === 'desktop-windows') {
    const win = release.windowsAsset ?? null;
    if (win) {
      return {
        asset: win,
        label: getWindowsVariantLabel(win.name),
        isWindows: true,
      };
    }
    return {
      asset: null,
      label: '未找到 Windows 安装包，请前往 GitHub 发布页查看',
      isWindows: true,
    };
  }
  if (target === 'android' && release.apkAsset) {
    return {
      asset: release.apkAsset,
      label: getApkVariantInfo(release.apkAsset.name).label,
      isWindows: false,
    };
  }
  return {
    asset: null,
    label: '前往 GitHub 发布页选择安装包',
    isWindows: false,
  };
}

/** 从 GitHub releases/expanded_assets HTML 片段中提取可信的下载资产列表（用于 REST API 限流降级） */
export function parseExpandedAssetsHtml(html: string): Array<{
  name: string;
  browser_download_url: string;
  size: number;
  content_type: string;
}> {
  if (typeof html !== 'string' || !html) return [];
  const regex = new RegExp(
    `href="(\\/${GITHUB_OWNER}\\/${GITHUB_REPO}\\/releases\\/download\\/[^"]+)"`,
    'gi'
  );
  const seen = new Set<string>();
  const assets: Array<{
    name: string;
    browser_download_url: string;
    size: number;
    content_type: string;
  }> = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(html)) !== null) {
    const href = match[1];
    if (!href) continue;
    const fullUrl = `https://github.com${href}`;
    if (!isTrustedGitHubUrl(fullUrl)) continue;
    const rawName = href.split('/').pop()?.split(/[?#]/)[0] ?? '';
    let name = rawName;
    try {
      name = decodeURIComponent(rawName);
    } catch {
      // keep raw
    }
    if (!name || seen.has(name)) continue;
    seen.add(name);
    const lower = name.toLowerCase();
    const contentType = lower.endsWith('.apk')
      ? 'application/vnd.android.package-archive'
      : lower.endsWith('.exe')
        ? 'application/vnd.microsoft.portable-executable'
        : lower.endsWith('.msi')
          ? 'application/x-msi'
          : lower.endsWith('.txt')
            ? 'text/plain'
            : 'application/octet-stream';
    assets.push({
      name,
      browser_download_url: fullUrl,
      size: 0,
      content_type: contentType,
    });
  }
  return assets;
}

/** 解析 SHA256SUMS.txt 文本并匹配目标文件名的 64 位十六进制摘要 */
export function parseSha256SumsForAsset(
  sumsText: string,
  assetName: string
): string | null {
  const target = assetName.trim().split(/[\\/]/).pop()?.toLowerCase() ?? '';
  if (!target) return null;
  for (const rawLine of sumsText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = /^([0-9a-fA-F]{64})\s+\*?(.+)$/.exec(line);
    if (!match) continue;
    const hash = match[1]!.toLowerCase();
    const file = match[2]!.trim().split(/[\\/]/).pop()?.toLowerCase() ?? '';
    if (file === target) {
      return hash;
    }
  }
  return null;
}

/** 匹配校验文件（如 SHA256SUMS.txt） */
export function pickChecksumAsset(assets: unknown[]): ReleaseAssetInfo | null {
  if (!Array.isArray(assets)) return null;
  const parsed = assets
    .map(parseAssetRecord)
    .filter((asset): asset is ReleaseAssetInfo => asset !== null);
  return (
    parsed.find((asset) => /sha256sums/i.test(asset.name)) ??
    parsed.find((asset) => /sha256.*\.txt$/i.test(asset.name)) ??
    null
  );
}

function normalizeVersionText(tagName: string): string {
  const trimmed = tagName.trim();
  const parsed = parseSemver(trimmed);
  if (!parsed) return '';
  const base = `${parsed.major}.${parsed.minor}.${parsed.patch}`;
  return parsed.prerelease.length > 0
    ? `${base}-${parsed.prerelease.join('.')}`
    : base;
}

/** 解析 GitHub Releases API 返回体；过滤草稿与无合法版本号的记录 */
export function parseGitHubRelease(
  payload: unknown,
  options?: { supportedAbis?: readonly string[] | null }
): GitHubReleaseInfo | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return null;
  }
  const obj = payload as Record<string, unknown>;
  if (obj.draft === true) return null;

  const tagName = typeof obj.tag_name === 'string' ? obj.tag_name.trim() : '';
  const version = normalizeVersionText(tagName);
  if (!version) return null;

  const rawName = typeof obj.name === 'string' ? obj.name.trim() : '';
  const body = typeof obj.body === 'string' ? obj.body.trim() : '';
  const publishedAt =
    typeof obj.published_at === 'string' && obj.published_at.trim().length > 0
      ? obj.published_at.trim()
      : null;
  const rawHtmlUrl =
    typeof obj.html_url === 'string' ? obj.html_url.trim() : '';
  const htmlUrl = isTrustedGitHubUrl(rawHtmlUrl)
    ? rawHtmlUrl
    : GITHUB_LATEST_RELEASE_URL;
  const assets = Array.isArray(obj.assets) ? obj.assets : [];

  return {
    tagName,
    version,
    name: rawName || `晴语 v${version}`,
    body,
    publishedAt,
    htmlUrl,
    prerelease: obj.prerelease === true,
    apkAsset: pickApkAsset(assets, options?.supportedAbis),
    windowsAsset: pickWindowsInstallerAsset(assets),
    checksumAsset: pickChecksumAsset(assets),
  };
}

function isAbortLikeError(error: unknown): boolean {
  if (!error) return false;
  if (typeof error === 'object' && 'name' in error) {
    const name = String((error as { name?: unknown }).name);
    if (name === 'AbortError') return true;
  }
  return /abort/i.test(String(error));
}

/** 请求 GitHub 公开 Releases API 检查更新（绝不发送任何用户数据或密钥） */
export async function checkForGitHubUpdate(
  options: CheckForUpdateOptions
): Promise<UpdateCheckResult> {
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const apiUrl = options.apiUrl ?? GITHUB_LATEST_RELEASE_API_URL;
  const timeoutMs = options.timeoutMs ?? DEFAULT_UPDATE_TIMEOUT_MS;
  const nowFn = options.now ?? (() => new Date());
  const checkedAt = nowFn().toISOString();
  const currentVersion = normalizeVersionText(options.currentVersion) || options.currentVersion.trim();

  if (typeof fetchFn !== 'function') {
    return {
      status: 'error',
      currentVersion,
      checkedAt,
      message: '当前运行环境不支持网络请求，请前往 GitHub 查看更新。',
    };
  }

  if (!isTrustedGitHubUrl(apiUrl)) {
    return {
      status: 'error',
      currentVersion,
      checkedAt,
      message: '更新接口地址未通过安全校验。',
    };
  }

  const controller = new AbortController();
  let timedOut = false;
  const onExternalAbort = () => controller.abort();
  if (options.signal) {
    if (options.signal.aborted) {
      controller.abort();
    } else {
      options.signal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, Math.max(1000, timeoutMs));

  try {
    const resolvedAbis =
      options.supportedAbis !== undefined
        ? options.supportedAbis
        : getAndroidSupportedAbis();

    const toReleaseResult = (release: GitHubReleaseInfo): UpdateCheckResult =>
      isNewerVersion(release.version, currentVersion)
        ? { status: 'available', currentVersion, release, checkedAt }
        : { status: 'up_to_date', currentVersion, release, checkedAt };

    const isDefaultOfficialApi = apiUrl === GITHUB_LATEST_RELEASE_API_URL;
    const isBrowserDom =
      typeof window !== 'undefined' && typeof document !== 'undefined';

    // 0. Tauri 桌面端优先走 Rust 原生通道直连官方静态 latest.json（无 CORS 限制、完全不消耗 GitHub API 60次/小时配额）
    let desktopAttempted = false;
    if (typeof options.desktopFallback === 'function' && isDefaultOfficialApi) {
      desktopAttempted = true;
      try {
        const fallbackPayload = await options.desktopFallback();
        const release = parseGitHubRelease(fallbackPayload, {
          supportedAbis: resolvedAbis,
        });
        if (release) {
          return toReleaseResult(release);
        }
      } catch {
        // Rust 通道暂不可用时自动继续走下方 HTTP 路径
      }
    }

    // 1. 优先读取随 Release 发布的静态 latest.json（零 GitHub API 匿名限流，且自带完整更新日志与 SHA-256 摘要）
    const manifestUrl =
      options.manifestUrl ??
      (isDefaultOfficialApi ? GITHUB_LATEST_MANIFEST_URL : null);
    const triedMirrorManifestUrls = new Set<string>();

    const tryMirrorManifests = async (): Promise<GitHubReleaseInfo | null> => {
      if (!manifestUrl) return null;
      const mirrorUrls = buildMirrorManifestUrls(manifestUrl);
      const perAttemptMs = Math.min(
        MIRROR_MANIFEST_TIMEOUT_MS,
        Math.max(2000, Math.floor(timeoutMs * 0.5))
      );
      for (const mirrorUrl of mirrorUrls) {
        if (controller.signal.aborted) break;
        if (triedMirrorManifestUrls.has(mirrorUrl)) continue;
        triedMirrorManifestUrls.add(mirrorUrl);
        try {
          const mirrorRes = await fetchJsonWithSubTimeout(
            fetchFn,
            mirrorUrl,
            controller.signal,
            perAttemptMs
          );
          if (mirrorRes.ok && typeof mirrorRes.json === 'function') {
            const payload: unknown = await mirrorRes.json();
            // parseGitHubRelease 仍强制要求所有下载链接与 htmlUrl 通过 isTrustedGitHubUrl 校验
            const release = parseGitHubRelease(payload, {
              supportedAbis: resolvedAbis,
            });
            if (release) return release;
          }
        } catch {
          // 当前加速镜像超时或不可用，顺延下一候选
        }
      }
      return null;
    };

    if (manifestUrl && isTrustedGitHubUrl(manifestUrl)) {
      // 1a. 非浏览器端（Android / iOS / Node）或显式指定 manifestUrl：直连官方静态 latest.json，零限流
      if (!isBrowserDom || options.manifestUrl) {
        try {
          const manifestRes = await fetchFn(manifestUrl, {
            method: 'GET',
            headers: {
              Accept: 'application/json',
            },
            signal: controller.signal,
          });
          if (manifestRes.ok && typeof manifestRes.json === 'function') {
            const manifestPayload: unknown = await manifestRes.json();
            const manifestRelease = parseGitHubRelease(manifestPayload, {
              supportedAbis: resolvedAbis,
            });
            if (manifestRelease) {
              return toReleaseResult(manifestRelease);
            }
          }
        } catch {
          // latest.json 暂不可用（如旧版本未附带或网络抖动），自动继续回退
        }
      } else {
        // 1b. Web 浏览器端：优先走支持 CORS 的静态 latest.json 镜像通道，绕开 api.github.com 60次/小时匿名限流
        const mirrorRelease = await tryMirrorManifests();
        if (mirrorRelease) {
          return toReleaseResult(mirrorRelease);
        }
      }
    }

    // 2. 回退到 GitHub REST API，并附带 If-None-Match ETag（命中 304 Not Modified 时 GitHub 不扣减限流配额）
    const cachedApiEntry = cachedApiReleaseByUrl.get(apiUrl);
    const apiHeaders: Record<string, string> = {
      Accept: 'application/vnd.github+json',
    };
    if (cachedApiEntry?.etag) {
      apiHeaders['If-None-Match'] = cachedApiEntry.etag;
    }

    const response = await fetchFn(apiUrl, {
      method: 'GET',
      headers: apiHeaders,
      signal: controller.signal,
    });

    if (response.status === 304 && cachedApiEntry) {
      return toReleaseResult(cachedApiEntry.release);
    }

    if (response.status === 404) {
      return {
        status: 'no_release',
        currentVersion,
        checkedAt,
        message: 'GitHub 暂未找到已发布的正式版本。',
      };
    }

    if (response.status === 403 || response.status === 429) {
      // GitHub API 匿名限流时：桌面端若尚未尝试过 Rust 兜底，再尝试一次
      if (typeof options.desktopFallback === 'function' && !desktopAttempted) {
        try {
          const fallbackPayload = await options.desktopFallback();
          const release = parseGitHubRelease(fallbackPayload, {
            supportedAbis: resolvedAbis,
          });
          if (release) {
            return toReleaseResult(release);
          }
        } catch {
          // fallback failed, continue to next fallback
        }
      }
      // 非桌面原生/Node 环境回退探测 releases/latest 跳转页（网页端因 GitHub HTML 无 CORS 头跳过，避免控制台跨域报错）
      if (isDefaultOfficialApi && !isBrowserDom) {
        try {
          const webRes = await fetchFn(GITHUB_LATEST_RELEASE_URL, {
            method: 'GET',
            headers: { Accept: 'text/html' },
            signal: controller.signal,
          });
          const redirectedUrl =
            (typeof webRes.url === 'string' && webRes.url.trim()) ||
            webRes.headers?.get?.('location') ||
            '';
          const tagMatch = /\/releases\/tag\/([^/?#]+)/i.exec(redirectedUrl);
          if (tagMatch?.[1]) {
            const rawTag = decodeURIComponent(tagMatch[1]);
            const version = normalizeVersionText(rawTag);
            if (version) {
              let fallbackNotes = '';
              if (typeof webRes.text === 'function') {
                try {
                  const tagHtml = await webRes.text();
                  fallbackNotes = extractReleaseNotesFromHtml(tagHtml);
                } catch {
                  // ignore html notes parse error
                }
              }
              let fallbackAssets: unknown[] = [];
              try {
                const expandedUrl = `${GITHUB_RELEASES_URL}/expanded_assets/${encodeURIComponent(rawTag)}`;
                const expandedRes = await fetchFn(expandedUrl, {
                  method: 'GET',
                  headers: { Accept: 'text/html' },
                  signal: controller.signal,
                });
                if (expandedRes.ok && typeof expandedRes.text === 'function') {
                  const html = await expandedRes.text();
                  fallbackAssets = parseExpandedAssetsHtml(html);
                }
              } catch {
                // ignore expanded_assets failure; still return version link
              }
              const release: GitHubReleaseInfo = {
                tagName: rawTag,
                version,
                name: `晴语 v${version}`,
                body:
                  fallbackNotes ||
                  (fallbackAssets.length > 0
                    ? '已获取最新版本与安装包链接，点击即可下载升级；完整更新说明可前往 GitHub 发布页查看。'
                    : '已检测到最新版本，请前往 GitHub 发布页查看更新说明与下载安装包。'),
                publishedAt: null,
                htmlUrl: isTrustedGitHubUrl(redirectedUrl)
                  ? redirectedUrl
                  : GITHUB_LATEST_RELEASE_URL,
                prerelease: Boolean(parseSemver(rawTag)?.prerelease.length),
                apkAsset: pickApkAsset(fallbackAssets, resolvedAbis),
                windowsAsset: pickWindowsInstallerAsset(fallbackAssets),
                checksumAsset: pickChecksumAsset(fallbackAssets),
              };
              return toReleaseResult(release);
            }
          }
        } catch {
          // fallback failed, continue to mirror manifest fallback
        }
      }
      // 最后兜底：若尚有未尝试的静态 latest.json 镜像线路，再试一次避免触发限流提示
      const mirrorFallbackRelease = await tryMirrorManifests();
      if (mirrorFallbackRelease) {
        return toReleaseResult(mirrorFallbackRelease);
      }
      return {
        status: 'error',
        currentVersion,
        checkedAt,
        rateLimited: true,
        message: 'GitHub 请求较频繁，请稍后重试或前往 GitHub 页面查看。',
      };
    }

    if (!response.ok) {
      return {
        status: 'error',
        currentVersion,
        checkedAt,
        message: `检查更新失败（HTTP ${response.status}），请稍后重试。`,
      };
    }

    const payload: unknown = await response.json();
    const release = parseGitHubRelease(payload, { supportedAbis: resolvedAbis });
    if (!release) {
      return {
        status: 'error',
        currentVersion,
        checkedAt,
        message: '无法解析 GitHub 版本信息，请前往 GitHub 页面查看。',
      };
    }

    const responseEtag = response.headers?.get?.('etag')?.trim() ?? '';
    if (responseEtag) {
      cachedApiReleaseByUrl.set(apiUrl, { etag: responseEtag, release });
    }

    return toReleaseResult(release);
  } catch (error) {
    if (timedOut) {
      return {
        status: 'error',
        currentVersion,
        checkedAt,
        message: '连接 GitHub 超时，请检查网络或前往 GitHub 页面查看。',
      };
    }
    if (options.signal?.aborted && isAbortLikeError(error)) {
      return {
        status: 'error',
        currentVersion,
        checkedAt,
        message: '已取消检查更新。',
      };
    }
    return {
      status: 'error',
      currentVersion,
      checkedAt,
      message: '网络连接失败，请稍后重试或前往 GitHub 页面查看。',
    };
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', onExternalAbort);
  }
}

/** 安全打开可信 GitHub URL（APK 直链优先系统浏览器，普通页面优先应用内浏览器） */
export async function openExternalGitHubUrl(url: string): Promise<void> {
  if (!isTrustedGitHubUrl(url)) {
    throw new Error('仅支持打开可信的 GitHub HTTPS 链接。');
  }

  let platformOs: string = 'web';
  let linkingOpenUrl: ((target: string) => Promise<unknown>) | null = null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const rn = require('react-native') as {
      Platform?: { OS?: string };
      Linking?: { openURL?: (target: string) => Promise<unknown> };
    };
    if (typeof rn?.Platform?.OS === 'string') {
      platformOs = rn.Platform.OS;
    }
    if (typeof rn?.Linking?.openURL === 'function') {
      linkingOpenUrl = (target: string) => rn.Linking!.openURL!(target);
    }
  } catch {
    // 非 React Native 环境按 web 降级
  }

  if (isTauriDesktop()) {
    try {
      await openDesktopExternalUrl(url);
      return;
    } catch {
      // 回退 window.open
    }
  }

  if (platformOs === 'web') {
    const win = (globalThis as { window?: { open?: (u: string, t: string, f: string) => unknown } }).window;
    if (typeof win?.open === 'function') {
      win.open(url, '_blank', 'noopener,noreferrer');
      return;
    }
    if (linkingOpenUrl) {
      await linkingOpenUrl(url);
      return;
    }
    throw new Error('当前环境无法打开外部链接。');
  }

  const isDirectAssetDownload = /\.(apk|aab|zip|txt)$/i.test(url.split('?')[0] ?? '');
  if (isDirectAssetDownload && linkingOpenUrl) {
    await linkingOpenUrl(url);
    return;
  }

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const webBrowser = require('expo-web-browser') as {
      openBrowserAsync?: (
        target: string,
        opts?: Record<string, unknown>
      ) => Promise<unknown>;
    };
    if (typeof webBrowser?.openBrowserAsync === 'function') {
      await webBrowser.openBrowserAsync(url, {
        toolbarColor: '#FBF8F3',
        controlsColor: '#135E4C',
        showTitle: true,
      });
      return;
    }
  } catch {
    // 回退系统 Linking.openURL
  }
  if (linkingOpenUrl) {
    await linkingOpenUrl(url);
    return;
  }
  throw new Error('当前环境无法打开外部链接。');
}

/** 清理 APK 文件名，防止路径穿越与非法字符 */
export function sanitizeApkFileName(rawName: string): string {
  const base = rawName.split(/[\\/]/).pop() ?? 'LumiTalk-update.apk';
  const cleaned = base
    .replace(/[^0-9A-Za-z._-]/g, '_')
    .replace(/\.{2,}/g, '.')
    .replace(/^\.+/, '');
  if (!cleaned) return 'LumiTalk-update.apk';
  return /\.apk$/i.test(cleaned) ? cleaned : `${cleaned}.apk`;
}

function createDefaultExpoFileSystemAdapter(): FileSystemDownloadAdapter {
  return {
    async downloadToCache({ url, fileName, onProgress, signal }) {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const fsMod = require('expo-file-system') as typeof import('expo-file-system');
      // 清理旧版本残留在缓存目录的安装包，避免重复占据空间
      try {
        const cacheDir = new fsMod.Directory(fsMod.Paths.cache);
        if (cacheDir.exists) {
          for (const entry of cacheDir.list()) {
            const name = entry.uri.split(/[\\/]/).pop() ?? '';
            if (name !== fileName && /^LumiTalk-[^/\\]*\.apk$/i.test(name)) {
              try {
                entry.delete();
              } catch {
                // ignore single cleanup error
              }
            }
          }
        }
      } catch {
        // ignore cache scan errors
      }
      const destination = new fsMod.File(fsMod.Paths.cache, fileName);
      const downloaded = await fsMod.File.downloadFileAsync(url, destination, {
        idempotent: true,
        onProgress,
        signal,
      });
      const downloadedRecord = downloaded as unknown as {
        uri: string;
        sha256?: string | null;
        delete?: () => void;
        preview?: (opts?: { mimeType?: string }) => Promise<void>;
      };
      return {
        uri: downloaded.uri,
        sha256:
          typeof downloadedRecord.sha256 === 'string'
            ? downloadedRecord.sha256
            : async () => {
                try {
                  // eslint-disable-next-line @typescript-eslint/no-require-imports
                  const cryptoMod = require('expo-crypto') as {
                    digest?: (alg: string, data: Uint8Array) => Promise<ArrayBuffer>;
                    CryptoDigestAlgorithm?: { SHA256?: string };
                  };
                  if (typeof cryptoMod?.digest === 'function' && typeof downloaded.bytes === 'function') {
                    const bytes = await downloaded.bytes();
                    const digest = await cryptoMod.digest(
                      cryptoMod.CryptoDigestAlgorithm?.SHA256 ?? 'SHA-256',
                      bytes
                    );
                    return Array.from(new Uint8Array(digest))
                      .map((b) => b.toString(16).padStart(2, '0'))
                      .join('');
                  }
                } catch {
                  // ignore if expo-crypto unavailable
                }
                return null;
              },
        delete:
          typeof downloadedRecord.delete === 'function'
            ? () => downloadedRecord.delete?.()
            : undefined,
        preview:
          typeof downloaded.preview === 'function'
            ? (opts) => downloaded.preview(opts)
            : undefined,
      };
    },
  };
}

/** 打开 Android「允许安装未知应用」系统设置页 */
export function openAndroidInstallPermissionSettings(): boolean {
  try {
    const mod = loadLivePcm();
    return mod?.openInstallUnknownAppsSettings?.() === true;
  } catch {
    return false;
  }
}

/** 再次拉起已下载缓存目录中的 Android APK 安装器（免重复下载） */
export async function reopenCachedAndroidApk(
  fileUri: string,
  fileName: string
): Promise<DownloadApkResult> {
  const safeName = sanitizeApkFileName(fileName);
  try {
    const mod = loadLivePcm();
    if (typeof mod?.installApk === 'function') {
      const outcome = await mod.installApk(fileUri);
      if (outcome === 'opened') {
        return { status: 'opened', fileUri, fileName: safeName };
      }
      if (outcome === 'permission_required') {
        return {
          status: 'permission_required',
          fileUri,
          fileName: safeName,
          message: '请先在系统设置中开启“允许晴语安装未知应用”，返回后点击直接安装即可。',
        };
      }
    }
  } catch {
    // 回退 expo-file-system preview
  }

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const fsMod = require('expo-file-system') as typeof import('expo-file-system');
    const file = new fsMod.File(fileUri);
    if (file.exists && typeof file.preview === 'function') {
      await file.preview({
        mimeType: 'application/vnd.android.package-archive',
      });
      return { status: 'opened', fileUri, fileName: safeName };
    }
  } catch {
    // fall through
  }

  return {
    status: 'downloaded_open_failed',
    fileUri,
    fileName: safeName,
    message: '未能再次打开系统安装器，请重新下载安装包或改用浏览器下载。',
  };
}

/** Android 端下载 APK 到缓存目录并通过系统安装器打开（有 SHA-256 摘要时自动启用加速镜像并在校验失败时回退官方直连） */
export async function downloadAndInstallAndroidApk(
  options: DownloadApkOptions
): Promise<DownloadApkResult> {
  const { asset, onProgress, signal } = options;
  if (!isTrustedGitHubUrl(asset.downloadUrl)) {
    return {
      status: 'error',
      message: '安装包下载地址未通过 GitHub 安全校验，请前往发布页手动下载。',
    };
  }

  const fileName = sanitizeApkFileName(asset.name);
  const adapter =
    options.fileSystemAdapter ?? createDefaultExpoFileSystemAdapter();
  const fetchFn = options.fetchImpl ?? globalThis.fetch;

  // 1. 优先确认权威 SHA-256 摘要（来自 latest.json digest，或从官方 GitHub 拉取仅 ~382B 的 SHA256SUMS.txt）
  let expectedHash =
    typeof asset.sha256 === 'string' && /^[0-9a-f]{64}$/i.test(asset.sha256.trim())
      ? asset.sha256.trim().toLowerCase()
      : null;
  if (
    !expectedHash &&
    options.checksumAsset &&
    isTrustedGitHubUrl(options.checksumAsset.downloadUrl) &&
    typeof fetchFn === 'function'
  ) {
    const checksumController = new AbortController();
    const onAbortChecksum = () => checksumController.abort();
    if (signal?.aborted) {
      return { status: 'cancelled' };
    }
    signal?.addEventListener('abort', onAbortChecksum, { once: true });
    const checksumTimer = setTimeout(() => checksumController.abort(), 4000);
    try {
      const res = await fetchFn(options.checksumAsset.downloadUrl, {
        method: 'GET',
        signal: checksumController.signal,
      });
      if (res.ok) {
        const sumsText = await res.text();
        expectedHash = parseSha256SumsForAsset(sumsText, asset.name);
      }
    } catch {
      // 无法在 4s 内预取摘要时，绝不启用第三方加速镜像，仅使用官方 GitHub 直连
    } finally {
      clearTimeout(checksumTimer);
      signal?.removeEventListener('abort', onAbortChecksum);
    }
  }

  const allowMirrors = Boolean(expectedHash && !options.disableMirrors);
  const candidates = buildAcceleratedDownloadCandidates(
    asset.downloadUrl,
    allowMirrors
  );

  let downloaded: DownloadableFileLike | null = null;
  let checksumVerified = false;
  let hashMismatchDetected = false;

  for (const candidate of candidates) {
    if (signal?.aborted) {
      return { status: 'cancelled' };
    }
    const startedAt = Date.now();
    let candidateFile: DownloadableFileLike;
    try {
      candidateFile = await adapter.downloadToCache({
        url: candidate.url,
        fileName,
        onProgress: ({ bytesWritten, totalBytes }) => {
          const effectiveTotal =
            totalBytes > 0 ? totalBytes : asset.sizeBytes > 0 ? asset.sizeBytes : -1;
          const percent =
            effectiveTotal > 0
              ? Math.min(100, Math.max(0, Math.round((bytesWritten / effectiveTotal) * 100)))
              : null;
          const elapsedSec = (Date.now() - startedAt) / 1000;
          const speedBps =
            elapsedSec >= 0.25 && bytesWritten > 0
              ? Math.round(bytesWritten / elapsedSec)
              : null;
          onProgress?.({
            bytesWritten,
            totalBytes: effectiveTotal,
            percent,
            speedBps,
            sourceLabel: candidate.label,
          });
        },
        signal,
      });
    } catch (error) {
      if (signal?.aborted || isAbortLikeError(error)) {
        return { status: 'cancelled' };
      }
      // 当前线路失败，自动切换下一条候选线路（镜像 -> 官方直连）
      continue;
    }

    if (expectedHash) {
      try {
        let actualHash = '';
        const nativeMod = loadLivePcm();
        if (typeof nativeMod?.sha256File === 'function') {
          const nativeHash = await nativeMod.sha256File(candidateFile.uri);
          if (typeof nativeHash === 'string') {
            actualHash = nativeHash.trim().toLowerCase();
          }
        }
        if (!actualHash && candidateFile.sha256 !== undefined) {
          const actualHashRaw =
            typeof candidateFile.sha256 === 'function'
              ? await candidateFile.sha256()
              : candidateFile.sha256;
          actualHash =
            typeof actualHashRaw === 'string'
              ? actualHashRaw.trim().toLowerCase()
              : '';
        }
        if (actualHash && /^[0-9a-f]{64}$/.test(actualHash)) {
          if (actualHash !== expectedHash) {
            hashMismatchDetected = true;
            try {
              await candidateFile.delete?.();
            } catch {
              // ignore cleanup failure
            }
            // 若加速镜像文件摘要不符，丢弃并自动回退至下一条线路（最终兜底官方直连）
            continue;
          }
          checksumVerified = true;
        }
      } catch {
        // 若本地哈希计算不可用，继续交给 Android 系统签名完整性校验
      }
    }

    downloaded = candidateFile;
    break;
  }

  if (!downloaded) {
    return {
      status: 'error',
      message: hashMismatchDetected
        ? '安装包完整性校验失败（SHA-256 不匹配），已取消安装，请前往 GitHub 页面重新下载。'
        : '下载安装包失败，请检查网络或改用浏览器下载。',
    };
  }

  // 优先走原生安装桥：提前检查 Android 8.0+ 安装未知应用权限，并通过 FileProvider 精准拉起系统安装器
  try {
    const nativeMod = loadLivePcm();
    if (typeof nativeMod?.installApk === 'function') {
      const outcome = await nativeMod.installApk(downloaded.uri);
      if (outcome === 'opened') {
        return {
          status: 'opened',
          fileUri: downloaded.uri,
          fileName,
          checksumVerified,
        };
      }
      if (outcome === 'permission_required') {
        return {
          status: 'permission_required',
          fileUri: downloaded.uri,
          fileName,
          message: '请先在系统设置中开启“允许晴语安装未知应用”，返回后点击直接安装即可。',
        };
      }
    }
  } catch {
    // 若原生模块调用异常，继续回退 expo-file-system preview
  }

  if (typeof downloaded.preview !== 'function') {
    return {
      status: 'downloaded_open_failed',
      fileUri: downloaded.uri,
      fileName,
      message: '安装包已下载，但当前环境不支持自动拉起安装器，请改用浏览器下载安装。',
    };
  }

  try {
    await downloaded.preview({
      mimeType: 'application/vnd.android.package-archive',
    });
    return {
      status: 'opened',
      fileUri: downloaded.uri,
      fileName,
      checksumVerified,
    };
  } catch {
    return {
      status: 'downloaded_open_failed',
      fileUri: downloaded.uri,
      fileName,
      message: '安装包已下载，未能自动打开系统安装器。你可在系统设置允许晴语安装未知应用，或改用浏览器下载。',
    };
  }
}
