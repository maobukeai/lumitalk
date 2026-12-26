/**
 * 视频播放加载加速、防卡顿缓冲参数与长按倍速纯函数模块（零 React Native / DOM 依赖，便于全量单测）。
 */

import type { HlsConfig } from 'hls.js';
import type { BufferOptions, SeekTolerance } from 'expo-video';
import { getLocalProxyOrigin, isTauriDesktop } from '../../platform/desktopRuntime';

/** 长按画面触发临时倍速的按住阈值（ms），对标腾讯视频 / 爱奇艺 / B 站手感 */
export const LONG_PRESS_BOOST_DELAY_MS = 260;

/** HLS.js 致命网络 / 解码错误最大自动恢复次数 */
export const MAX_HLS_NETWORK_RECOVERIES = 3;
export const MAX_HLS_MEDIA_RECOVERIES = 3;

/** 触发下一集清单静默预热的当前播放进度阈值（60%） */
export const NEXT_EPISODE_PREFETCH_RATIO = 0.6;

/**
 * 计算长按倍速时的临时倍率：
 * - 普通速率（0.5x ~ 1.5x）长按立即 2.0x 极速快进；
 * - 若当前已是 2.0x 及以上，则进一步升档至 3.0x。
 */
export function computeLongPressBoostRate(normalRate: number): number {
  const safe = Number.isFinite(normalRate) && normalRate > 0 ? normalRate : 1;
  return safe >= 1.99 ? 3 : 2;
}

/** 长按左右滑可切换的三档倍速微档点 */
export const SPEED_BOOST_TIERS = [1.5, 2.0, 3.0] as const;

export type SpeedVisualTier = 'slow' | 'normal' | 'fast' | 'turbo';

export interface SpeedVisualProfile {
  readonly tier: SpeedVisualTier;
  readonly accent: string;
  readonly rimGlow: string;
  readonly cycleMs: number;
  readonly showChevrons: boolean;
}

/**
 * 格式化极简倍速数字（使用标准乘号 `×`，例如 1.0× / 1.25× / 1.5× / 2.0× / 3.0×）。
 */
export function formatSpeedMicroLabel(rate: number): string {
  const safe = Number.isFinite(rate) && rate > 0 ? Math.min(4, Math.max(0.25, rate)) : 1;
  const rounded = Math.round(safe * 100) / 100;
  if (Math.abs(rounded - Math.round(rounded)) < 0.001) {
    return `${rounded.toFixed(1)}×`;
  }
  const oneDecimal = Math.round(rounded * 10) / 10;
  if (Math.abs(rounded - oneDecimal) < 0.001) {
    return `${oneDecimal.toFixed(1)}×`;
  }
  return `${rounded.toFixed(2).replace(/0$/, '')}×`;
}

/**
 * 按当前倍速档位返回视觉色相与流速节拍：
 * - 3.0× 极速档：琥珀暖金 + 440ms 高频流动箭头
 * - 2.0× 常用快进：薄荷柔光 + 620ms 轻快流动箭头
 * - 1.25×~1.5× 微快进：霜白微亮 + 860ms 平顺流动箭头
 * - <=1.0× 常速/慢放：克制静点 + 无快进箭头
 */
export function resolveSpeedVisualProfile(rate: number): SpeedVisualProfile {
  const safe = Number.isFinite(rate) && rate > 0 ? rate : 1;
  if (safe >= 2.75) {
    return {
      tier: 'turbo',
      accent: '#F8CB86',
      rimGlow: 'rgba(248, 203, 134, 0.34)',
      cycleMs: 440,
      showChevrons: true,
    };
  }
  if (safe >= 1.9) {
    return {
      tier: 'fast',
      accent: '#7DF3C5',
      rimGlow: 'rgba(125, 243, 197, 0.32)',
      cycleMs: 620,
      showChevrons: true,
    };
  }
  if (safe > 1.05) {
    return {
      tier: 'fast',
      accent: '#EAF9F2',
      rimGlow: 'rgba(234, 249, 242, 0.24)',
      cycleMs: 860,
      showChevrons: true,
    };
  }
  return {
    tier: safe < 0.95 ? 'slow' : 'normal',
    accent: 'rgba(255, 255, 255, 0.88)',
    rimGlow: 'rgba(255, 255, 255, 0.16)',
    cycleMs: 0,
    showChevrons: false,
  };
}

/**
 * 判断是否需要渲染背后高斯模糊海报层：
 * - 加载首帧期间显示，消除黑屏闪烁；
 * - 播放就绪后仅对竖屏 / 4:3 等左右留黑边的画面（宽高比 < 1.55）保留氛围模糊，
 *   16:9 横屏视频直接卸载模糊图，节省整屏 GPU 实时合成开销，显著降低移动端卡顿。
 */
export function shouldShowAmbientPoster(options: {
  posterUrl?: string | null;
  ready: boolean;
  resolution?: { width: number; height: number } | null;
}): boolean {
  if (!options.posterUrl) return false;
  if (!options.ready) return true;
  const res = options.resolution;
  if (!res || res.width <= 0 || res.height <= 0) return false;
  return res.width / res.height < 1.55;
}

/**
 * 为 Web 端 HLS.js 生成高吞吐防卡顿 + 首帧秒开配置。
 * - 开启 Web Worker 分离 TS/fMP4 解封装，避免阻塞主线程导致 UI/字幕掉帧；
 * - 开启 startFragPrefetch 预取下一个分片，消除切片切换停顿；
 * - 放宽 maxBufferHole 与 nudge 重试，自动平滑跳过第三方资源站 m3u8 常见微小时间戳断层；
 * - 提高点播前向缓冲上限（45s–90s）并限制回看缓冲（30s），兼顾抗抖动与内存占用。
 */
export function buildHlsTuningConfig(isLive: boolean): Partial<HlsConfig> {
  return {
    enableWorker: true,
    lowLatencyMode: Boolean(isLive),
    progressive: true,
    startFragPrefetch: true,
    maxBufferLength: isLive ? 15 : 45,
    maxMaxBufferLength: isLive ? 30 : 90,
    backBufferLength: isLive ? 10 : 30,
    maxBufferHole: 0.8,
    nudgeOffset: 0.2,
    nudgeMaxRetry: 8,
    abrEwmaDefaultEstimate: 3_000_000,
    fragLoadingTimeOut: 12_000,
    fragLoadingMaxRetry: 4,
    fragLoadingRetryDelay: 250,
    manifestLoadingTimeOut: 8_000,
    manifestLoadingMaxRetry: 3,
    manifestLoadingRetryDelay: 200,
    levelLoadingTimeOut: 8_000,
    levelLoadingMaxRetry: 3,
    levelLoadingRetryDelay: 200,
  };
}

/**
 * 为 Android (ExoPlayer) / iOS (AVPlayer) 生成快速起播 + 长缓冲抗抖动配置。
 * - 本地已落盘文件（`file://`，如内置红果短剧解密 MP4）：只需 0.15s 起播缓冲即可瞬间吐首帧；
 * - 在线点播（影视 / 短剧 HLS）：`minBufferForPlayback` 降至 0.5s（默认 2.0s），大幅缩短首帧等待，
 *   同时保持 35s 前向缓冲与 64MB 上限防止高码率 1080p 卡顿；
 * - 直播流：0.6s 快速拉起，关闭停顿等待。
 */
export function buildNativeBufferOptions(isLive: boolean, mediaUrl?: string | null): BufferOptions {
  if (isLive) {
    return {
      minBufferForPlayback: 0.6,
      preferredForwardBufferDuration: 10,
      waitsToMinimizeStalling: false,
      prioritizeTimeOverSizeThreshold: true,
    };
  }
  if (typeof mediaUrl === 'string' && mediaUrl.startsWith('file://')) {
    return {
      minBufferForPlayback: 0.15,
      preferredForwardBufferDuration: 15,
      waitsToMinimizeStalling: false,
      prioritizeTimeOverSizeThreshold: true,
      maxBufferBytes: 32 * 1024 * 1024,
    };
  }
  return {
    minBufferForPlayback: 0.5,
    preferredForwardBufferDuration: 35,
    waitsToMinimizeStalling: true,
    prioritizeTimeOverSizeThreshold: true,
    maxBufferBytes: 64 * 1024 * 1024,
  };
}

type HlsConstructor = typeof import('hls.js').default;
let cachedHlsCtor: HlsConstructor | null = null;
let inflightHlsImport: Promise<HlsConstructor | null> | null = null;

/** 同步获取已预热的 hls.js 构造函数（0ms 命中，避免切集或二次打开再走异步 import）。 */
export function getCachedHlsConstructor(): HlsConstructor | null {
  return cachedHlsCtor;
}

/**
 * 在进入影视/短剧频道时静默预加载 hls.js chunk 至内存缓存，
 * 让点击任意 HLS 视频时首帧启动跳过动态加载延迟。
 */
export function preloadHlsModule(): Promise<HlsConstructor | null> {
  if (cachedHlsCtor) return Promise.resolve(cachedHlsCtor);
  if (inflightHlsImport) return inflightHlsImport;
  inflightHlsImport = import('hls.js')
    .then((mod) => {
      const ctor = mod.default ?? null;
      cachedHlsCtor = ctor;
      return ctor;
    })
    .catch(() => {
      inflightHlsImport = null;
      return null;
    });
  return inflightHlsImport;
}

/**
 * 为原生播放器配置关键帧吸附容差，拖动进度条与跳过片头响应更跟手、减少长时间解码停顿。
 */
export function buildNativeSeekTolerance(): SeekTolerance {
  return {
    toleranceBefore: 0.5,
    toleranceAfter: 0.5,
  };
}

/**
 * 判断设备当前是否处于手机横屏沉浸态（宽大于高且可视高度紧凑），
 * 用于无缝展开横屏影院画布而不销毁底层播放器。
 */
export function resolveVideoLayoutMode(width: number, height: number): {
  isDesktopWide: boolean;
  isPhoneLandscape: boolean;
} {
  const safeW = Number.isFinite(width) ? width : 390;
  const safeH = Number.isFinite(height) ? height : 844;
  const isDesktopWide = safeW >= 900 && safeH >= 540;
  const isPhoneLandscape = !isDesktopWide && safeW > safeH && safeH < 540;
  return { isDesktopWide, isPhoneLandscape };
}

const preconnectedOrigins = new Set<string>();
const prefetchedManifestUrls = new Set<string>();
const prefetchedSegmentUrls = new Set<string>();
const proxyPreferredHosts = new Map<string, number>();
const PROXY_PREFERRED_STORAGE_KEY = 'lumitalk.video.proxyPreferredHosts.v1';
const PROXY_PREFERRED_TTL_MS = 24 * 60 * 60 * 1000;
let proxyPreferredHydrated = false;
const MAX_PREFETCH_CACHE = 48;
const MAX_PROXY_PREFERRED_HOSTS = 100;
const MP4_PREFETCH_RANGE_BYTES = 524_287; // 前 512KB（覆盖 MP4 moov + 首帧）
const HLS_PREFETCH_SEGMENTS = 2;

/** 首帧直连过慢自动切代理的判定阈值（只针对尚未出首帧的直连片段） */
export const SLOW_DIRECT_STALL_MS = 3200;
export const SLOW_DIRECT_CHECK_MS = 2200;
export const SLOW_DIRECT_MIN_BYTES_PER_SEC = 130 * 1024;
export const SLOW_DIRECT_MIN_REMAINING_MS = 2500;

export function shouldSwitchSlowDirectToProxy(params: {
  elapsedMs: number;
  loadedBytes: number;
  totalBytes?: number;
}): boolean {
  const elapsed = Number.isFinite(params.elapsedMs) ? params.elapsedMs : 0;
  const loaded = Number.isFinite(params.loadedBytes) ? Math.max(0, params.loadedBytes) : 0;
  const total =
    typeof params.totalBytes === 'number' && Number.isFinite(params.totalBytes) && params.totalBytes > 0
      ? params.totalBytes
      : 0;
  if (elapsed >= SLOW_DIRECT_STALL_MS && loaded === 0) return true;
  if (elapsed < SLOW_DIRECT_CHECK_MS || loaded <= 0) return false;
  if (total > 0 && loaded >= total) return false;
  const bytesPerSec = (loaded * 1000) / elapsed;
  if (bytesPerSec >= SLOW_DIRECT_MIN_BYTES_PER_SEC) return false;
  if (total > 0) {
    const remainingMs = ((total - loaded) * 1000) / Math.max(1, bytesPerSec);
    return remainingMs >= SLOW_DIRECT_MIN_REMAINING_MS;
  }
  return true;
}

function isLikelyHlsKeyUrl(rawUrl: string): boolean {
  if (/\.(?:key|k)(?:\?|$)/i.test(rawUrl)) return true;
  try {
    const parsed = new URL(rawUrl, 'http://localhost');
    if (parsed.pathname === '/__dev_opds_proxy') {
      const inner = parsed.searchParams.get('url') ?? '';
      return /\.(?:key|k)(?:\?|$)/i.test(inner);
    }
  } catch {
    // ignore invalid URL
  }
  return false;
}

interface CachedHlsAsset {
  finalUrl: string;
  text?: string;
  buffer?: ArrayBuffer;
  bytes: number;
  expiresAt: number;
}

const HLS_RAM_CACHE_TTL_MS = 3 * 60 * 1000;
const HLS_RAM_CACHE_MAX_BYTES = 12 * 1024 * 1024;
const HLS_RAM_CACHE_MAX_ENTRIES = 32;
const hlsRamCache = new Map<string, CachedHlsAsset>();
const hlsInflightFetches = new Map<string, Promise<CachedHlsAsset | null>>();
const hlsInflightControllers = new Map<string, AbortController>();
let hlsRamCacheTotalBytes = 0;

function evictHlsRamCacheIfNeeded(incomingBytes: number): void {
  const now = Date.now();
  for (const [k, entry] of hlsRamCache) {
    if (entry.expiresAt <= now) {
      hlsRamCacheTotalBytes = Math.max(0, hlsRamCacheTotalBytes - entry.bytes);
      hlsRamCache.delete(k);
    }
  }
  while (
    hlsRamCache.size > 0 &&
    (hlsRamCache.size >= HLS_RAM_CACHE_MAX_ENTRIES ||
      hlsRamCacheTotalBytes + incomingBytes > HLS_RAM_CACHE_MAX_BYTES)
  ) {
    const oldestKey = hlsRamCache.keys().next().value;
    if (!oldestKey) break;
    const old = hlsRamCache.get(oldestKey);
    if (old) hlsRamCacheTotalBytes = Math.max(0, hlsRamCacheTotalBytes - old.bytes);
    hlsRamCache.delete(oldestKey);
  }
}

function storeHlsRamAsset(url: string, asset: CachedHlsAsset): void {
  if (asset.bytes <= 0 || asset.bytes > HLS_RAM_CACHE_MAX_BYTES / 2) return;
  const existing = hlsRamCache.get(url);
  if (existing) {
    hlsRamCacheTotalBytes = Math.max(0, hlsRamCacheTotalBytes - existing.bytes);
    hlsRamCache.delete(url);
  }
  evictHlsRamCacheIfNeeded(asset.bytes);
  hlsRamCache.set(url, asset);
  hlsRamCacheTotalBytes += asset.bytes;
}

function peekHlsRamAsset(url: string): CachedHlsAsset | null {
  const hit = hlsRamCache.get(url);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    hlsRamCacheTotalBytes = Math.max(0, hlsRamCacheTotalBytes - hit.bytes);
    hlsRamCache.delete(url);
    return null;
  }
  return hit;
}

async function fetchAndCacheHlsAsset(
  url: string,
  kind: 'text' | 'buffer',
  signal?: AbortSignal
): Promise<CachedHlsAsset | null> {
  const cached = peekHlsRamAsset(url);
  if (cached && ((kind === 'text' && cached.text !== undefined) || (kind === 'buffer' && cached.buffer !== undefined))) {
    return cached;
  }
  const existing = hlsInflightFetches.get(url);
  if (existing) return existing;

  const localController = new AbortController();
  const onExternalAbort = () => localController.abort();
  signal?.addEventListener('abort', onExternalAbort, { once: true });
  hlsInflightControllers.set(url, localController);

  const task = (async (): Promise<CachedHlsAsset | null> => {
    try {
      if (localController.signal.aborted) return null;
      const resp = await fetch(url, {
        method: 'GET',
        mode: 'cors',
        credentials: 'omit',
        signal: localController.signal,
      });
      if (!resp.ok || localController.signal.aborted) return null;
      const finalUrl = resp.url || url;
      const expiresAt = Date.now() + HLS_RAM_CACHE_TTL_MS;
      if (kind === 'text') {
        const text = await resp.text();
        if (localController.signal.aborted) return null;
        const asset: CachedHlsAsset = { finalUrl, text, bytes: text.length * 2, expiresAt };
        storeHlsRamAsset(url, asset);
        return asset;
      }
      const buffer = await resp.arrayBuffer();
      if (localController.signal.aborted) return null;
      const asset: CachedHlsAsset = { finalUrl, buffer, bytes: buffer.byteLength, expiresAt };
      storeHlsRamAsset(url, asset);
      return asset;
    } catch {
      return null;
    } finally {
      signal?.removeEventListener('abort', onExternalAbort);
    }
  })();

  hlsInflightFetches.set(url, task);
  void task.finally(() => {
    if (hlsInflightFetches.get(url) === task) {
      hlsInflightFetches.delete(url);
    }
    if (hlsInflightControllers.get(url) === localController) {
      hlsInflightControllers.delete(url);
    }
  });
  return task;
}

/**
 * 供 hls.js 自定义 Loader 复用的预热结果查询：
 * - 已完成的 RAM 缓存（m3u8 / key / 已完整下完的 ts）：0ms 秒返；
 * - 仍在途的 m3u8 / enc.key：合并复用到同一请求（省掉 1~4s 重复往返）；
 * - 仍在途的大体积媒体切片（.ts/.m4s）：立即取消非流式预热并交回 hls.js 原生 progressive 流式下载，
 *   避免 `resp.arrayBuffer()` 把首帧解码卡死到整段下完。
 */
export function lookupPrefetchedHlsResource(
  url: string,
  responseType: string
): Promise<{ url: string; data: string | ArrayBuffer; bytes: number } | null> | null {
  const wantText = responseType === 'text' || responseType === '';
  const wantBuffer = responseType === 'arraybuffer';
  if (!wantText && !wantBuffer) return null;

  const extract = (asset: CachedHlsAsset | null) => {
    if (!asset) return null;
    if (wantText && asset.text !== undefined) {
      return { url: asset.finalUrl, data: asset.text, bytes: asset.bytes };
    }
    if (wantBuffer && asset.buffer !== undefined) {
      // 复制一份独立 ArrayBuffer，避免 hls.js Worker postMessage 转移所有权后把缓存里的缓冲区置空
      return { url: asset.finalUrl, data: asset.buffer.slice(0), bytes: asset.buffer.byteLength };
    }
    return null;
  };

  const cached = peekHlsRamAsset(url);
  if (cached) {
    const payload = extract(cached);
    if (payload) return Promise.resolve(payload);
  }
  const inflight = hlsInflightFetches.get(url);
  if (inflight) {
    if (wantBuffer && !isLikelyHlsKeyUrl(url)) {
      const controller = hlsInflightControllers.get(url);
      if (controller) {
        controller.abort();
        hlsInflightControllers.delete(url);
        hlsInflightFetches.delete(url);
        prefetchedSegmentUrls.delete(url);
      }
      return null;
    }
    return inflight.then(extract);
  }
  return null;
}

/**
 * 包装 hls.js 默认 Loader：优先 0ms 命中内存预热缓存或复用在途预热请求（无视源站 Cache-Control 缺失），
 * 未命中或失败时无缝回退默认 Loader。
 */
export function createPrefetchAwareHlsLoader(
  BaseLoader: HlsConfig['loader'],
  options?: {
    onMediaLoadProgress?: (info: {
      url: string;
      elapsedMs: number;
      loadedBytes: number;
      totalBytes: number;
    }) => void;
  }
): HlsConfig['loader'] {
  const onMediaLoadProgress = options?.onMediaLoadProgress;
  return class PrefetchAwareHlsLoader extends BaseLoader {
    private prefetchAborted = false;

    override abort(): void {
      this.prefetchAborted = true;
      super.abort();
    }

    override destroy(): void {
      this.prefetchAborted = true;
      super.destroy();
    }

    override load(
      context: Parameters<InstanceType<HlsConfig['loader']>['load']>[0],
      config: Parameters<InstanceType<HlsConfig['loader']>['load']>[1],
      callbacks: Parameters<InstanceType<HlsConfig['loader']>['load']>[2]
    ): void {
      this.prefetchAborted = false;
      const isMediaSegment = context.responseType === 'arraybuffer' && !isLikelyHlsKeyUrl(context.url);
      const startMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const wrappedCallbacks =
        onMediaLoadProgress && isMediaSegment
          ? {
              ...callbacks,
              onProgress: (
                stats: Parameters<NonNullable<typeof callbacks.onProgress>>[0],
                ctx: Parameters<NonNullable<typeof callbacks.onProgress>>[1],
                data: Parameters<NonNullable<typeof callbacks.onProgress>>[2],
                networkDetails: Parameters<NonNullable<typeof callbacks.onProgress>>[3]
              ) => {
                if (!this.prefetchAborted) {
                  const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
                  onMediaLoadProgress({
                    url: ctx.url,
                    elapsedMs: Math.max(0, nowMs - startMs),
                    loadedBytes: stats.loaded,
                    totalBytes: stats.total,
                  });
                }
                callbacks.onProgress?.(stats, ctx, data, networkDetails);
              },
            }
          : callbacks;

      const isFullRequest = context.rangeStart === undefined && context.rangeEnd === undefined;
      const hitPromise = isFullRequest
        ? lookupPrefetchedHlsResource(context.url, context.responseType)
        : null;
      if (!hitPromise) {
        super.load(context, config, wrappedCallbacks);
        return;
      }

      this.context = context;
      void hitPromise.then((hit) => {
        if (this.prefetchAborted) return;
        if (!hit) {
          super.load(context, config, wrappedCallbacks);
          return;
        }
        const endMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
        const stats = this.stats;
        stats.loading.start = startMs;
        stats.loading.first = endMs;
        stats.loading.end = endMs;
        stats.loaded = hit.bytes;
        stats.total = hit.bytes;
        callbacks.onSuccess(
          { url: hit.url, data: hit.data, code: 200 },
          stats,
          context,
          null
        );
      });
    }
  };
}

function getStreamHostname(rawUrl: string): string | null {
  try {
    return new URL(rawUrl).hostname.toLowerCase() || null;
  } catch {
    return null;
  }
}

function hydrateProxyPreferredHosts(): void {
  if (proxyPreferredHydrated) return;
  proxyPreferredHydrated = true;
  try {
    const storage = (globalThis as { localStorage?: { getItem?: (k: string) => string | null } }).localStorage;
    const raw = storage?.getItem?.(PROXY_PREFERRED_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
    const now = Date.now();
    for (const [host, exp] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof host === 'string' && host && typeof exp === 'number' && Number.isFinite(exp) && exp > now) {
        proxyPreferredHosts.set(host.toLowerCase(), exp);
        if (proxyPreferredHosts.size >= MAX_PROXY_PREFERRED_HOSTS) break;
      }
    }
  } catch {
    // Node / 隐私模式忽略
  }
}

function persistProxyPreferredHosts(): void {
  try {
    const storage = (globalThis as { localStorage?: { setItem?: (k: string, v: string) => void } }).localStorage;
    if (typeof storage?.setItem !== 'function') return;
    const obj: Record<string, number> = {};
    const now = Date.now();
    for (const [host, exp] of proxyPreferredHosts.entries()) {
      if (exp > now) obj[host] = exp;
    }
    storage.setItem(PROXY_PREFERRED_STORAGE_KEY, JSON.stringify(obj));
  } catch {
    // Node / 配额满忽略
  }
}

export function shouldPreferProxyForUrl(rawUrl: string): boolean {
  hydrateProxyPreferredHosts();
  const host = getStreamHostname(rawUrl);
  if (!host) return false;
  const exp = proxyPreferredHosts.get(host);
  if (!exp) return false;
  if (exp <= Date.now()) {
    proxyPreferredHosts.delete(host);
    persistProxyPreferredHosts();
    return false;
  }
  return true;
}

export function rememberProxyPreferredHost(rawUrl: string): void {
  hydrateProxyPreferredHosts();
  const host = getStreamHostname(rawUrl);
  if (!host) return;
  if (proxyPreferredHosts.size >= MAX_PROXY_PREFERRED_HOSTS && !proxyPreferredHosts.has(host)) {
    const oldest = proxyPreferredHosts.keys().next().value;
    if (oldest) proxyPreferredHosts.delete(oldest);
  }
  proxyPreferredHosts.set(host, Date.now() + PROXY_PREFERRED_TTL_MS);
  persistProxyPreferredHosts();
}

export function forgetProxyPreferredHost(rawUrl: string): void {
  hydrateProxyPreferredHosts();
  const host = getStreamHostname(rawUrl);
  if (host && proxyPreferredHosts.delete(host)) {
    persistProxyPreferredHosts();
  }
}

export function isLocalDevProxyWeb(): boolean {
  if (isTauriDesktop()) return true;
  if (typeof window === 'undefined' || !window.location?.origin) return false;
  if (typeof __DEV__ === 'boolean' && !__DEV__) return false;
  return /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/i.test(window.location.origin);
}

export function canProxyStreamOnLocalWeb(rawUrl: string): boolean {
  if (!isLocalDevProxyWeb()) return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.pathname === '/__dev_opds_proxy') return false;
    return true;
  } catch {
    return false;
  }
}

export function buildLocalStreamProxyUrl(rawUrl: string, rewriteHls: boolean): string {
  const origin = getLocalProxyOrigin() ?? (typeof window !== 'undefined' ? window.location.origin : '');
  return `${origin}/__dev_opds_proxy?url=${encodeURIComponent(rawUrl)}${
    rewriteHls ? '&rewrite=hls' : ''
  }`;
}

export function isHlsStreamLikeUrl(rawUrl: string): boolean {
  if (/\.m3u8(?:\?|$)/i.test(rawUrl)) return true;
  try {
    const parsed = new URL(rawUrl, 'http://localhost');
    if (parsed.pathname === '/__dev_opds_proxy') {
      if (parsed.searchParams.get('rewrite') === 'hls') return true;
      const inner = parsed.searchParams.get('url') ?? '';
      return /\.m3u8(?:\?|$)/i.test(inner);
    }
  } catch {
    // ignore invalid URL
  }
  return false;
}

export function isMp4StreamLikeUrl(rawUrl: string): boolean {
  if (/\.mp4(?:\?|$)/i.test(rawUrl)) return true;
  try {
    const parsed = new URL(rawUrl, 'http://localhost');
    if (parsed.pathname === '/__dev_opds_proxy') {
      const inner = parsed.searchParams.get('url') ?? '';
      return /\.mp4(?:\?|$)/i.test(inner);
    }
  } catch {
    // ignore invalid URL
  }
  return false;
}

/**
 * 统一解析预热请求应使用的 URL，保证与 `VideoPlayer.web.tsx` 实际播放的 `activeUrl` 字节级一致，
 * 让浏览器 HTTP 缓存 100% 命中（不再因为代理前缀/rewrite=hls 差异白白预热）。
 */
export function resolveWebPrefetchUrl(rawUrl: string, forceProxy = false): string {
  if (!rawUrl || !canProxyStreamOnLocalWeb(rawUrl)) return rawUrl;
  if (forceProxy || shouldPreferProxyForUrl(rawUrl)) {
    return buildLocalStreamProxyUrl(rawUrl, isHlsStreamLikeUrl(rawUrl));
  }
  return rawUrl;
}

/**
 * Web 端预建视频源 CDN 的 DNS + TLS 连接，缩短首片握手耗时。
 */
export function preconnectStreamOrigin(rawUrl?: string | null): void {
  if (!rawUrl || typeof document === 'undefined' || !document.head) return;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return;
    const origin = parsed.origin;
    if (preconnectedOrigins.has(origin) || preconnectedOrigins.size >= 12) return;
    preconnectedOrigins.add(origin);

    const dns = document.createElement('link');
    dns.rel = 'dns-prefetch';
    dns.href = origin;
    document.head.appendChild(dns);

    const link = document.createElement('link');
    link.rel = 'preconnect';
    link.href = origin;
    link.crossOrigin = 'anonymous';
    document.head.appendChild(link);
  } catch {
    // Ignore malformed URLs.
  }
}

function rememberPrefetchUrl(set: Set<string>, url: string): boolean {
  if (set.has(url)) return false;
  if (set.size >= MAX_PREFETCH_CACHE) {
    const oldest = set.values().next().value;
    if (oldest) set.delete(oldest);
  }
  set.add(url);
  return true;
}

function extractPreferredHlsVariantUrl(manifestText: string, baseUrl: string): string | null {
  const lines = manifestText.split(/\r?\n/);
  const variants: { url: string; area: number; bandwidth: number }[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const header = lines[i]!.trim();
    if (!header.startsWith('#EXT-X-STREAM-INF')) continue;
    const resMatch = header.match(/RESOLUTION=(\d+)x(\d+)/i);
    const bwMatch = header.match(/BANDWIDTH=(\d+)/i);
    const area =
      resMatch && Number(resMatch[1]) > 0 && Number(resMatch[2]) > 0
        ? Number(resMatch[1]) * Number(resMatch[2])
        : 0;
    const bandwidth = bwMatch ? Number(bwMatch[1]) || 0 : 0;
    for (let j = i + 1; j < lines.length; j += 1) {
      const next = lines[j]!.trim();
      if (next && !next.startsWith('#')) {
        try {
          variants.push({ url: new URL(next, baseUrl).href, area, bandwidth });
        } catch {
          // ignore invalid URI
        }
        break;
      }
    }
  }
  if (variants.length === 0) return null;
  // 与 VideoPlayer.web.tsx selectBestHlsLevel 对齐：优先预热最高分辨率档位（无分辨率声明时保留首位）
  let best = variants[0]!;
  for (let i = 1; i < variants.length; i += 1) {
    const candidate = variants[i]!;
    if (candidate.area > best.area) {
      best = candidate;
    } else if (candidate.area === best.area && best.area === 0 && candidate.bandwidth > best.bandwidth) {
      // 仅当均无 RESOLUTION 时维持与播放器默认档位一致（保留首个）
      continue;
    }
  }
  return best.url;
}

function extractFirstHlsKeyUrl(manifestText: string, baseUrl: string): string | null {
  for (const rawLine of manifestText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith('#EXT-X-KEY') || /METHOD=NONE/i.test(line)) continue;
    const match = line.match(/URI="([^"]+)"/i);
    if (!match?.[1]) continue;
    try {
      return new URL(match[1], baseUrl).href;
    } catch {
      return null;
    }
  }
  return null;
}

function extractFirstHlsSegmentUrls(manifestText: string, baseUrl: string, limit = HLS_PREFETCH_SEGMENTS): string[] {
  const out: string[] = [];
  for (const rawLine of manifestText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    try {
      out.push(new URL(line, baseUrl).href);
      if (out.length >= limit) break;
    } catch {
      // skip invalid URI
    }
  }
  return out;
}

/**
 * 静默预热下一集的播放清单、AES-128 密钥与首分片 / 首段 MP4 Range（进入浏览器缓存或 CDN 边缘节点），
 * 兼容裸 URL 与 `/__dev_opds_proxy?url=...&rewrite=hls` 代理 URL。
 * 中断或失败时自动回滚去重记录，避免未完成项被永久跳过。
 */
export function prefetchNextEpisodeManifest(
  rawUrl?: string | null,
  options?: { signal?: AbortSignal; warmSegments?: boolean; preconnectOnlySegments?: boolean }
): void {
  if (!rawUrl || typeof fetch !== 'function') return;
  if (rawUrl.startsWith('file://')) return;
  const signal = options?.signal;
  if (signal?.aborted) return;
  if (!rememberPrefetchUrl(prefetchedManifestUrls, rawUrl)) return;
  preconnectStreamOrigin(rawUrl);

  const warmSegments = options?.warmSegments !== false;
  const preconnectOnlySegments = Boolean(options?.preconnectOnlySegments);
  const rollback = () => {
    prefetchedManifestUrls.delete(rawUrl);
  };

  try {
    if (isHlsStreamLikeUrl(rawUrl)) {
      void (async () => {
        let completed = false;
        try {
          const masterAsset = await fetchAndCacheHlsAsset(rawUrl, 'text', signal);
          if (!masterAsset?.text || signal?.aborted) {
            rollback();
            return;
          }
          if (!warmSegments && !preconnectOnlySegments) {
            completed = true;
            return;
          }
          const manifest = masterAsset.text;
          if (!manifest.trimStart().startsWith('#EXTM3U') || signal?.aborted) {
            rollback();
            return;
          }
          let mediaUrl = masterAsset.finalUrl || rawUrl;
          let mediaText = manifest;
          const variantUrl = extractPreferredHlsVariantUrl(manifest, mediaUrl);
          if (variantUrl && rememberPrefetchUrl(prefetchedManifestUrls, variantUrl)) {
            preconnectStreamOrigin(variantUrl);
            const variantAsset = await fetchAndCacheHlsAsset(variantUrl, 'text', signal);
            if (!variantAsset?.text || signal?.aborted) {
              prefetchedManifestUrls.delete(variantUrl);
              rollback();
              return;
            }
            mediaUrl = variantAsset.finalUrl || variantUrl;
            mediaText = variantAsset.text;
          }
          const keyUrl = extractFirstHlsKeyUrl(mediaText, mediaUrl);
          const segments = extractFirstHlsSegmentUrls(mediaText, mediaUrl, HLS_PREFETCH_SEGMENTS);
          const warmTargets: string[] = [];
          if (keyUrl && !signal?.aborted && rememberPrefetchUrl(prefetchedSegmentUrls, keyUrl)) {
            preconnectStreamOrigin(keyUrl);
            warmTargets.push(keyUrl);
          }
          for (const segUrl of segments) {
            if (signal?.aborted) break;
            // 魔都等源的切片在独立 CDN 域名（如 bf.modujx17.com），发现后立刻提前建连
            preconnectStreamOrigin(segUrl);
            // 点击影片瞬间的预热仅预建切片域名 TLS 连接 + 缓存清单与密钥，避免非流式 arrayBuffer() 阻塞首帧
            if (!preconnectOnlySegments && rememberPrefetchUrl(prefetchedSegmentUrls, segUrl)) {
              warmTargets.push(segUrl);
            }
          }
          // 并发拉取 AES-128 密钥与（仅后台下一集）首 2 个切片并写入 RAM 预热池
          if (warmTargets.length > 0 && !signal?.aborted) {
            await Promise.allSettled(
              warmTargets.map(async (targetUrl) => {
                const asset = await fetchAndCacheHlsAsset(targetUrl, 'buffer', signal);
                if (!asset) prefetchedSegmentUrls.delete(targetUrl);
              })
            );
          }
          completed = !signal?.aborted;
        } finally {
          if (!completed) rollback();
        }
      })().catch(rollback);
      return;
    }

    if (isMp4StreamLikeUrl(rawUrl)) {
      if (preconnectOnlySegments) {
        rollback();
        return;
      }
      void fetch(rawUrl, {
        method: 'GET',
        headers: { Range: `bytes=0-${MP4_PREFETCH_RANGE_BYTES}` },
        credentials: 'omit',
        signal,
      })
        .then(async (resp) => {
          if (resp.ok && !signal?.aborted) await resp.arrayBuffer();
          else rollback();
        })
        .catch(rollback);
      return;
    }
    rollback();
  } catch {
    rollback();
  }
}

export function clearPrefetchCacheForTest(): void {
  prefetchedManifestUrls.clear();
  prefetchedSegmentUrls.clear();
  proxyPreferredHosts.clear();
  proxyPreferredHydrated = false;
  for (const ctrl of hlsInflightControllers.values()) {
    ctrl.abort();
  }
  hlsInflightControllers.clear();
  hlsRamCache.clear();
  hlsInflightFetches.clear();
  hlsRamCacheTotalBytes = 0;
  try {
    const storage = (globalThis as { localStorage?: { removeItem?: (k: string) => void } }).localStorage;
    storage?.removeItem?.(PROXY_PREFERRED_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export interface VideoSuggestionLayoutMetrics {
  isWide: boolean;
  columns: 2 | 4 | 5;
  batchCount: 4 | 5;
  gap: number;
  cellWidth: number;
  posterWidth: number;
  posterHeight: number;
}

/**
 * 根据「猜你喜欢」内层网格可用宽度计算多列卡片尺寸。
 * 窄屏手机恒定至少 2 列，并扣除卡片内边距 (12px) 与边框 (2px)，彻底避免因 2px 溢出退化成一排 1 个。
 */
export function computeVideoSuggestionLayout(gridWidth: number): VideoSuggestionLayoutMetrics {
  const safeWidth = Number.isFinite(gridWidth) && gridWidth > 0 ? gridWidth : 300;
  const isWide = safeWidth >= 480;
  const columns: 2 | 4 | 5 = safeWidth >= 820 ? 5 : isWide ? 4 : 2;
  const batchCount: 4 | 5 = columns === 5 ? 5 : 4;
  const gap = isWide ? 10 : 8;
  const cellWidth = Math.max(76, Math.floor((safeWidth - gap * (columns - 1)) / columns));
  const posterWidth = Math.max(60, cellWidth - 14);
  const posterHeight = Math.round(posterWidth * 1.34);
  return { isWide, columns, batchCount, gap, cellWidth, posterWidth, posterHeight };
}

/**
 * 计算拖拽进度条时的目标秒数，兼容普通横轴拖拽与手机端 90° 顺时针旋转全屏画布。
 */
export function computeScrubSecondsFromDelta(params: {
  grantLocationX: number;
  deltaX: number;
  deltaY: number;
  trackWidth: number;
  maximum: number;
  rotated?: boolean;
}): number {
  const { grantLocationX, deltaX, deltaY, trackWidth, maximum, rotated = false } = params;
  if (!Number.isFinite(trackWidth) || trackWidth <= 0 || !Number.isFinite(maximum) || maximum <= 0) {
    return 0;
  }
  const axisDelta = rotated ? deltaY : deltaX;
  const x = grantLocationX + axisDelta;
  const ratio = Math.min(1, Math.max(0, x / trackWidth));
  return ratio * maximum;
}

export interface VideoSafeInsets {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

/**
 * 将设备物理安全区映射到播放器画布坐标系：
 * - 非全屏：返回全 0（由外部页面容器避让安全区）；
 * - 竖握手机顺时针旋转 90° 伪横屏（rotated = true）：
 *   物理顶部（刘海/挖孔）→ 画布左侧；物理底部（手势条）→ 画布右侧；
 *   物理右侧 → 画布顶部；物理左侧 → 画布底部；
 *   并给旋转后的左右两侧保留 12dp 屏幕圆角底距，避免顶/底栏贴进大圆角或压住挖孔。
 * - 真实横屏 / 桌面全屏（rotated = false）：直接沿用各边安全区，若一侧存在挖孔则对侧保留 12dp 圆角缓冲。
 */
export function resolveOverlaySafeInsets(params: {
  fullScreen: boolean;
  rotated: boolean;
  safeInsets?: Partial<VideoSafeInsets> | null;
}): VideoSafeInsets {
  if (!params.fullScreen) {
    return { top: 0, bottom: 0, left: 0, right: 0 };
  }
  const safeNum = (v: number | undefined) =>
    typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0;
  const rawTop = safeNum(params.safeInsets?.top);
  const rawBottom = safeNum(params.safeInsets?.bottom);
  const rawLeft = safeNum(params.safeInsets?.left);
  const rawRight = safeNum(params.safeInsets?.right);

  if (params.rotated) {
    const cornerFloor = 12;
    return {
      top: rawRight,
      bottom: rawLeft,
      left: Math.max(rawTop, cornerFloor),
      right: Math.max(rawBottom, cornerFloor),
    };
  }

  const hasHorizontalCutout = rawLeft > 0 || rawRight > 0;
  return {
    top: rawTop,
    bottom: rawBottom,
    left: hasHorizontalCutout ? Math.max(rawLeft, 12) : rawLeft,
    right: hasHorizontalCutout ? Math.max(rawRight, 12) : rawRight,
  };
}

/**
 * 计算竖握手机 90° 顺时针伪横屏画布的宽高：
 * 优先采用 Modal 内舞台实际布局尺寸（覆盖 Android 沉浸状态栏/导航栏全高，避免 useWindowDimensions 漏算导致留黑边），
 * 尚未完成全屏布局前安全回退到窗口宽高互换。
 */
export function resolveRotatedCanvasDimensions(params: {
  rotateCanvas: boolean;
  windowWidth: number;
  windowHeight: number;
  stageWidth?: number;
  stageHeight?: number;
}): { width: number; height: number } {
  const winW = Number.isFinite(params.windowWidth) && params.windowWidth > 0 ? params.windowWidth : 390;
  const winH = Number.isFinite(params.windowHeight) && params.windowHeight > 0 ? params.windowHeight : 844;
  if (!params.rotateCanvas) {
    return { width: winW, height: winH };
  }
  const stW = params.stageWidth ?? 0;
  const stH = params.stageHeight ?? 0;
  if (
    Number.isFinite(stW) &&
    Number.isFinite(stH) &&
    stW > 0 &&
    stH > stW &&
    stH >= winH * 0.9
  ) {
    return { width: stH, height: stW };
  }
  return { width: winH, height: winW };
}

export interface VideoLoadingPresentation {
  visible: boolean;
  variant: 'initial' | 'buffering';
  tone: 'emerald' | 'amber';
  title: string;
  subtitle: string | null;
}

/** 播中网络波动显示轻态缓冲胶囊的防抖阈值（ms），过滤常规切片无缝切换，避免一闪一闪 */
export const VIDEO_BUFFERING_DEBOUNCE_MS = 260;

/**
 * 统一解析 Web / Native 播放器的加载与缓冲浮层呈现：
 * - 错误态：立即隐藏（让位给错误重试面板）；
 * - 初始起播 / 仅加载到 metadata 尚未吐出首帧（autoPlay）/ 画质校验中 / 本地代理加速切线：
 *   展示完整 A+B+C 融合起播态（星环声波冰玻球 + 状态胶囊 + 银幕柔光 + 底部翡翠/琥珀流光条）；
 * - 首帧播放后的网络卡顿缓冲：自动退化为轻态单行迷你星环胶囊，不压暗、不挡脸。
 */
export function resolveVideoLoadingPresentation(params: {
  isError: boolean;
  isLoading: boolean;
  hasFirstFrame: boolean;
  autoPlay: boolean;
  buffering: boolean;
  checkingHd?: boolean;
  useProxy?: boolean;
  isLive?: boolean;
}): VideoLoadingPresentation {
  if (params.isError) {
    return { visible: false, variant: 'initial', tone: 'emerald', title: '', subtitle: null };
  }
  if (params.checkingHd) {
    return {
      visible: true,
      variant: 'initial',
      tone: 'emerald',
      title: '正在确认高清画质',
      subtitle: '校验视频流',
    };
  }
  if (params.isLoading || (params.autoPlay && !params.hasFirstFrame)) {
    if (params.useProxy) {
      return {
        visible: true,
        variant: 'initial',
        tone: 'amber',
        title: '正在加速切线',
        subtitle: '本地代理拉流',
      };
    }
    return {
      visible: true,
      variant: 'initial',
      tone: 'emerald',
      title: params.isLive ? '正在连接直播流' : '正在加载视频',
      subtitle: params.isLive ? '实时画面' : '高清首帧',
    };
  }
  if (params.buffering) {
    return {
      visible: true,
      variant: 'buffering',
      tone: params.useProxy ? 'amber' : 'emerald',
      title: '正在缓冲',
      subtitle: null,
    };
  }
  return { visible: false, variant: 'initial', tone: 'emerald', title: '', subtitle: null };
}

/**
 * 将实际解码宽高标准化为专业清晰度档位（兼容 2.35:1 宽银幕裁剪如 1920×818 / 1920×804 与竖屏 1080×1920）：
 * - 避免把宽银幕 1080P 怪异地显示成 "818P" / "804P"。
 */
export function formatVideoQualityLabel(
  resolution?: { width: number; height: number } | null
): string | null {
  if (!resolution) return null;
  const w = Number.isFinite(resolution.width) ? Math.round(resolution.width) : 0;
  const h = Number.isFinite(resolution.height) ? Math.round(resolution.height) : 0;
  if (w <= 0 || h <= 0) return null;
  const longSide = Math.max(w, h);
  const shortSide = Math.min(w, h);
  if (longSide >= 3600 || shortSide >= 2000) return '4K';
  if (longSide >= 2400 || shortSide >= 1350) return '2K';
  if (longSide >= 1720 || shortSide >= 960) return '1080P';
  if (longSide >= 1200 || shortSide >= 680) return '720P';
  if (longSide >= 800 || shortSide >= 460) return '480P';
  return `${shortSide}P`;
}
