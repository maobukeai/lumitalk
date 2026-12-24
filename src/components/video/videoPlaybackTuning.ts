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
const proxyPreferredHosts = new Set<string>();
const MAX_PREFETCH_CACHE = 48;
const MAX_PROXY_PREFERRED_HOSTS = 100;
const MP4_PREFETCH_RANGE_BYTES = 524_287; // 前 512KB（覆盖 MP4 moov + 首帧）
const HLS_PREFETCH_SEGMENTS = 2;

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

  const task = (async (): Promise<CachedHlsAsset | null> => {
    try {
      const resp = await fetch(url, { method: 'GET', mode: 'cors', credentials: 'omit', signal });
      if (!resp.ok || signal?.aborted) return null;
      const finalUrl = resp.url || url;
      const expiresAt = Date.now() + HLS_RAM_CACHE_TTL_MS;
      if (kind === 'text') {
        const text = await resp.text();
        if (signal?.aborted) return null;
        const asset: CachedHlsAsset = { finalUrl, text, bytes: text.length * 2, expiresAt };
        storeHlsRamAsset(url, asset);
        return asset;
      }
      const buffer = await resp.arrayBuffer();
      if (signal?.aborted) return null;
      const asset: CachedHlsAsset = { finalUrl, buffer, bytes: buffer.byteLength, expiresAt };
      storeHlsRamAsset(url, asset);
      return asset;
    } catch {
      return null;
    }
  })();

  hlsInflightFetches.set(url, task);
  void task.finally(() => {
    if (hlsInflightFetches.get(url) === task) {
      hlsInflightFetches.delete(url);
    }
  });
  return task;
}

/**
 * 供 hls.js 自定义 Loader 复用的预热结果查询（命中已缓存或正在进行中的同 URL 请求）：
 * - 返回 Promise 时表示命中（RAM 秒返或复用在途请求，彻底消除重复请求慢源站）；
 * - 返回 null 时交回 hls.js 默认 Loader 走正常网络请求。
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
    return inflight.then(extract);
  }
  return null;
}

/**
 * 包装 hls.js 默认 Loader：优先 0ms 命中内存预热缓存或复用在途预热请求（无视源站 Cache-Control 缺失），
 * 未命中或失败时无缝回退默认 Loader。
 */
export function createPrefetchAwareHlsLoader(
  BaseLoader: HlsConfig['loader']
): HlsConfig['loader'] {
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
      const isFullRequest = context.rangeStart === undefined && context.rangeEnd === undefined;
      const hitPromise = isFullRequest
        ? lookupPrefetchedHlsResource(context.url, context.responseType)
        : null;
      if (!hitPromise) {
        super.load(context, config, callbacks);
        return;
      }

      const startMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
      this.context = context;
      void hitPromise.then((hit) => {
        if (this.prefetchAborted) return;
        if (!hit) {
          super.load(context, config, callbacks);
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

export function shouldPreferProxyForUrl(rawUrl: string): boolean {
  const host = getStreamHostname(rawUrl);
  return host !== null && proxyPreferredHosts.has(host);
}

export function rememberProxyPreferredHost(rawUrl: string): void {
  const host = getStreamHostname(rawUrl);
  if (!host) return;
  if (proxyPreferredHosts.size >= MAX_PROXY_PREFERRED_HOSTS && !proxyPreferredHosts.has(host)) {
    const oldest = proxyPreferredHosts.values().next().value;
    if (oldest) proxyPreferredHosts.delete(oldest);
  }
  proxyPreferredHosts.add(host);
}

export function forgetProxyPreferredHost(rawUrl: string): void {
  const host = getStreamHostname(rawUrl);
  if (host) proxyPreferredHosts.delete(host);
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

function extractFirstHlsVariantUrl(manifestText: string, baseUrl: string): string | null {
  const lines = manifestText.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i]!.trim().startsWith('#EXT-X-STREAM-INF')) {
      for (let j = i + 1; j < lines.length; j += 1) {
        const next = lines[j]!.trim();
        if (next && !next.startsWith('#')) {
          try {
            return new URL(next, baseUrl).href;
          } catch {
            return null;
          }
        }
      }
    }
  }
  return null;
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
  options?: { signal?: AbortSignal; warmSegments?: boolean }
): void {
  if (!rawUrl || typeof fetch !== 'function') return;
  if (rawUrl.startsWith('file://')) return;
  const signal = options?.signal;
  if (signal?.aborted) return;
  if (!rememberPrefetchUrl(prefetchedManifestUrls, rawUrl)) return;
  preconnectStreamOrigin(rawUrl);

  const warmSegments = options?.warmSegments !== false;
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
          if (!warmSegments) {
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
          const variantUrl = extractFirstHlsVariantUrl(manifest, mediaUrl);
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
            if (rememberPrefetchUrl(prefetchedSegmentUrls, segUrl)) {
              warmTargets.push(segUrl);
            }
          }
          // 并发拉取 AES-128 密钥与首 2 个切片并写入 RAM 预热池，切集与起播 0ms 复用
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
  hlsRamCache.clear();
  hlsInflightFetches.clear();
  hlsRamCacheTotalBytes = 0;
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
