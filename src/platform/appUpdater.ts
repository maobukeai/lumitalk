import { loadLivePcm } from './livePcm';

export const APP_AUTHOR = '猫步可爱';
export const GITHUB_OWNER = 'maobukeai';
export const GITHUB_REPO = 'lumitalk';
export const GITHUB_REPO_URL = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}`;
export const GITHUB_RELEASES_URL = `${GITHUB_REPO_URL}/releases`;
export const GITHUB_LATEST_RELEASE_URL = `${GITHUB_REPO_URL}/releases/latest`;
export const GITHUB_LATEST_RELEASE_API_URL = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`;

const DEFAULT_UPDATE_TIMEOUT_MS = 12_000;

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
}

export interface ApkDownloadProgress {
  bytesWritten: number;
  totalBytes: number;
  percent: number | null;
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
}

export type DownloadApkResult =
  | { status: 'opened'; fileUri: string; fileName: string }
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
  return { name, downloadUrl, sizeBytes, contentType };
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
    const response = await fetchFn(apiUrl, {
      method: 'GET',
      headers: {
        Accept: 'application/vnd.github+json',
      },
      signal: controller.signal,
    });

    if (response.status === 404) {
      return {
        status: 'no_release',
        currentVersion,
        checkedAt,
        message: 'GitHub 暂未找到已发布的正式版本。',
      };
    }

    if (response.status === 403 || response.status === 429) {
      // GitHub API 匿名限流时，在原生/Node 环境回退探测 releases/latest 跳转页（网页端因 GitHub HTML 无 CORS 头跳过，避免控制台跨域报错）
      const isBrowserDom =
        typeof window !== 'undefined' && typeof document !== 'undefined';
      if (apiUrl === GITHUB_LATEST_RELEASE_API_URL && !isBrowserDom) {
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
              const release: GitHubReleaseInfo = {
                tagName: rawTag,
                version,
                name: `晴语 v${version}`,
                body: '当前 GitHub API 限流，已通过发布页检测到最新版本，请点击前往发布页查看更新日志与下载安装包。',
                publishedAt: null,
                htmlUrl: isTrustedGitHubUrl(redirectedUrl)
                  ? redirectedUrl
                  : GITHUB_LATEST_RELEASE_URL,
                prerelease: Boolean(parseSemver(rawTag)?.prerelease.length),
                apkAsset: null,
                checksumAsset: null,
              };
              return isNewerVersion(release.version, currentVersion)
                ? { status: 'available', currentVersion, release, checkedAt }
                : { status: 'up_to_date', currentVersion, release, checkedAt };
            }
          }
        } catch {
          // fallback failed, surface rateLimited cleanly
        }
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
    const resolvedAbis =
      options.supportedAbis !== undefined
        ? options.supportedAbis
        : getAndroidSupportedAbis();
    const release = parseGitHubRelease(payload, { supportedAbis: resolvedAbis });
    if (!release) {
      return {
        status: 'error',
        currentVersion,
        checkedAt,
        message: '无法解析 GitHub 版本信息，请前往 GitHub 页面查看。',
      };
    }

    if (isNewerVersion(release.version, currentVersion)) {
      return {
        status: 'available',
        currentVersion,
        release,
        checkedAt,
      };
    }

    return {
      status: 'up_to_date',
      currentVersion,
      release,
      checkedAt,
    };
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

/** Android 端下载 APK 到缓存目录并通过系统安装器打开 */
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

  let downloaded: DownloadableFileLike;
  try {
    downloaded = await adapter.downloadToCache({
      url: asset.downloadUrl,
      fileName,
      onProgress: ({ bytesWritten, totalBytes }) => {
        const effectiveTotal =
          totalBytes > 0 ? totalBytes : asset.sizeBytes > 0 ? asset.sizeBytes : -1;
        const percent =
          effectiveTotal > 0
            ? Math.min(100, Math.max(0, Math.round((bytesWritten / effectiveTotal) * 100)))
            : null;
        onProgress?.({
          bytesWritten,
          totalBytes: effectiveTotal,
          percent,
        });
      },
      signal,
    });
  } catch (error) {
    if (signal?.aborted || isAbortLikeError(error)) {
      return { status: 'cancelled' };
    }
    return {
      status: 'error',
      message: '下载安装包失败，请检查网络或改用浏览器下载。',
    };
  }

  if (
    options.checksumAsset &&
    isTrustedGitHubUrl(options.checksumAsset.downloadUrl) &&
    downloaded.sha256 !== undefined
  ) {
    try {
      const actualHashRaw =
        typeof downloaded.sha256 === 'function'
          ? await downloaded.sha256()
          : downloaded.sha256;
      const actualHash = typeof actualHashRaw === 'string' ? actualHashRaw.trim().toLowerCase() : '';
      const fetchFn = options.fetchImpl ?? globalThis.fetch;
      if (actualHash && /^[0-9a-f]{64}$/.test(actualHash) && typeof fetchFn === 'function') {
        const res = await fetchFn(options.checksumAsset.downloadUrl, {
          method: 'GET',
          signal,
        });
        if (res.ok) {
          const sumsText = await res.text();
          const expectedHash = parseSha256SumsForAsset(sumsText, asset.name);
          if (expectedHash && expectedHash !== actualHash) {
            try {
              await downloaded.delete?.();
            } catch {
              // ignore cleanup failure
            }
            return {
              status: 'error',
              message: '安装包完整性校验失败（SHA-256 不匹配），已取消安装，请前往 GitHub 页面重新下载。',
            };
          }
        }
      }
    } catch {
      // 若校验文件拉取超时或网络抖动，继续交给 Android 系统签名完整性校验
    }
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
