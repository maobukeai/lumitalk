/**
 * 影视与短剧全链路预热调度器（零重型 UI 依赖，可独立单测）。
 *
 * 覆盖三个关键提速时机：
 * 1. 目录加载完成（warmVideoChannelCatalog）：预热 hls.js 模块、对首屏 CDN 做 DNS/TLS preconnect、
 *    提前冷启红果内置 Rust 引擎并预拉首推剧分集目录 JSON（数 KB，零大流量）；
 * 2. 点击影片瞬间（warmVideoPlaybackTarget）：不等 Modal 渲染与展开动画，立即复用在途去重池
 *    拉取目标集播放地址 / m3u8 与首片；
 * 3. 短剧空闲期（warmNextDramaCandidate）：当前集稳定播放后，轻量预热下一部剧第 1 集元数据，
 *    上滑切剧显著缩短等待。
 */

import { SharedRequestPool } from '../../infrastructure/video/sharedRequestPool';
import {
  isFanqiePlaybackPlaceholder,
  parseFanqiePlaceholder,
  prefetchFanqieSeriesEpisodes,
  resolveFanqiePlaybackUrl,
  warmFanqieEngine,
} from '../../infrastructure/video/fanqieDramaSource';
import {
  HUANGGUO_ORIGIN,
  isHuangguoPlaybackPlaceholder,
  peekResolvedHuangguoPlaybackUrl,
  resolveHuangguoPlaybackUrl,
} from '../../infrastructure/video/huangguoDramaSource';
import {
  canUseHlsMediaSource,
  isMp4StreamLikeUrl,
  shouldLimitVideoPrefetch,
  preconnectStreamOrigin,
  prefetchNextEpisodeManifest,
  preloadHlsModule,
  resolveWebPrefetchUrl,
} from './videoPlaybackTuning';

export interface WarmableVideoEpisode {
  id: string;
  title: string;
  url: string;
}

export interface WarmableVideoLine {
  id: string;
  episodes: readonly WarmableVideoEpisode[];
}

export interface WarmableVideoItem {
  id: string;
  isLive?: boolean;
  lines: readonly WarmableVideoLine[];
}

export interface WarmableWatchRecord {
  lineId?: string;
  episodeId?: string;
  episodeTitle?: string;
  episodeIndex?: number;
}

export function pickTargetEpisodeForWarmup(
  video: WarmableVideoItem,
  watchRecord?: WarmableWatchRecord | null
): WarmableVideoEpisode | null {
  const lines = video.lines.filter((line) => line.episodes.length > 0);
  if (lines.length === 0) return null;
  const line = lines.find((entry) => entry.id === watchRecord?.lineId) ?? lines[0];
  if (!line || line.episodes.length === 0) return null;
  const byId = watchRecord?.episodeId
    ? line.episodes.find((ep) => ep.id === watchRecord.episodeId)
    : undefined;
  const byTitle =
    watchRecord?.episodeTitle && byId?.title !== watchRecord.episodeTitle
      ? line.episodes.find((ep) => ep.title === watchRecord.episodeTitle)
      : undefined;
  return (
    byTitle ??
    byId ??
    (typeof watchRecord?.episodeIndex === 'number' ? line.episodes[watchRecord.episodeIndex] : undefined) ??
    line.episodes[0] ??
    null
  );
}

/**
 * 目录刷新后执行的零打扰轻量预热：
 * - Web/桌面端预加载 hls.js chunk；
 * - 红果源提前初始化内置引擎 + 预拉首推剧分集目录 JSON；
 * - 普通源对前 3 部不重复的 CDN 域名提前建连（DNS + TLS）。
 */
export function warmVideoChannelCatalog(
  items: readonly WarmableVideoItem[],
  options?: { isWeb?: boolean }
): void {
  if (!items.length || shouldLimitVideoPrefetch()) return;

  let needsHls = false;
  let fanqieWarmed = false;
  let huangguoPreconnected = false;
  const preconnectedCountLimit = 3;
  let directPreconnected = 0;

  for (let i = 0; i < Math.min(items.length, 4); i += 1) {
    const item = items[i];
    if (!item) continue;
    const firstEp = pickTargetEpisodeForWarmup(item);
    const url = firstEp?.url ?? '';
    if (!url) continue;

    if (isFanqiePlaybackPlaceholder(url)) {
      if (!fanqieWarmed) {
        fanqieWarmed = true;
        warmFanqieEngine();
        const parsed = parseFanqiePlaceholder(url);
        const seriesId = parsed?.kind === 'series' ? parsed.seriesId : item.id;
        prefetchFanqieSeriesEpisodes(seriesId);
      }
      continue;
    }

    if (options?.isWeb && !needsHls && !isMp4StreamLikeUrl(url)) needsHls = true;
    if (isHuangguoPlaybackPlaceholder(url)) {
      if (!huangguoPreconnected) {
        huangguoPreconnected = true;
        preconnectStreamOrigin(HUANGGUO_ORIGIN);
      }
      continue;
    }

    if (directPreconnected < preconnectedCountLimit) {
      preconnectStreamOrigin(url);
      directPreconnected += 1;
    }
  }
  if (needsHls && canUseHlsMediaSource()) void preloadHlsModule();
}

/**
 * 用户点击影片卡片的同一帧立刻触发：提前启动目标集解析 / 清单与首片预热，
 * 复用在途 Promise 去重池与 HTTP 缓存，与 Modal 展开动画完全并行。
 */
export function warmVideoPlaybackTarget(
  video: WarmableVideoItem,
  watchRecord?: WarmableWatchRecord | null,
  options?: { isWeb?: boolean }
): void {
  const url = pickTargetEpisodeForWarmup(video, watchRecord)?.url;
  if (!url) return;
  if (options?.isWeb && !isMp4StreamLikeUrl(url) && canUseHlsMediaSource()) void preloadHlsModule();
  if (video.isLive) preconnectStreamOrigin(url);
  else warmEpisode(url, options?.isWeb);
}

const episodeRequests = new SharedRequestPool<string>();
let clickIntent: AbortController | undefined;

/** 点击和后台切集共用解析。点击先接管，再取消旧播放器的后台任务。 */
export function resolvePlaybackEpisode(url: string, signal?: AbortSignal): Promise<string> {
  const resolve = isFanqiePlaybackPlaceholder(url) ? resolveFanqiePlaybackUrl
    : isHuangguoPlaybackPlaceholder(url) ? resolveHuangguoPlaybackUrl : null;
  if (!resolve) return Promise.resolve(url);
  return episodeRequests.run(url, signal, (shared) => resolve(url, { signal: shared }));
}

export function warmEpisode(rawUrl: string, isWeb = true): void {
  if (!rawUrl) return;
  const useMediaCache = isWeb && (typeof document === 'undefined' || canUseHlsMediaSource());
  const fanqie = isFanqiePlaybackPlaceholder(rawUrl);
  const huangguo = isHuangguoPlaybackPlaceholder(rawUrl);
  // 已解析的地址必须在当前点击栈内标记接管。即使只等一个微任务，旧面板也可能先取消预取。
  const cached = huangguo ? peekResolvedHuangguoPlaybackUrl(rawUrl) : null;
  if (fanqie || (huangguo && !cached)) {
    if (fanqie) warmFanqieEngine();
    const intent = new AbortController();
    const task = resolvePlaybackEpisode(rawUrl, intent.signal);
    clickIntent?.abort();
    clickIntent = intent;
    // 覆盖点击到弹层订阅之间的间隙。旧点击失效时不能把前台播放器一并取消。
    const timeout = setTimeout(() => intent.abort(), 2_000);
    void task
      .then((realUrl) => {
        if (!intent.signal.aborted && !fanqie && useMediaCache) {
          void prefetchNextEpisodeManifest(resolveWebPrefetchUrl(realUrl), { preconnectOnlySegments: true });
        }
      })
      .catch(() => {})
      .finally(() => {
        clearTimeout(timeout);
        if (clickIntent === intent) clickIntent = undefined;
      });
    return;
  }

  clickIntent?.abort();
  clickIntent = undefined;
  const url = cached ?? rawUrl;
  preconnectStreamOrigin(url);
  // 点击影片瞬间仅预热清单/子清单/密钥并提前建连切片 CDN，不抢先用 arrayBuffer() 阻塞首帧流式解码
  if (useMediaCache) void prefetchNextEpisodeManifest(resolveWebPrefetchUrl(url), { preconnectOnlySegments: true });
}

/** 同一播放器只安排一个后台队列。首帧、缓冲和切集都由上层控制。 */
export function schedulePlaybackWarmup(options: {
  episodes: readonly WarmableVideoEpisode[];
  currentIndex: number;
  nextDrama?: WarmableVideoItem | null;
  nextDramaEpisode?: WarmableVideoEpisode;
  isWeb: boolean;
  forceProxy: boolean;
}): (() => void) | undefined {
  const { episodes, currentIndex, isWeb, forceProxy } = options;
  // 原生端由 VideoPlayer 直接准备可接管的播放器实例。
  if (!isWeb || currentIndex < 0 || shouldLimitVideoPrefetch()) return;
  const nextUrl = episodes[currentIndex + 1]?.url;
  // 连续切集时只准备同剧内容，避免下部剧的分集请求反复被取消。
  const nextDrama = currentIndex === episodes.length - 1 ? options.nextDrama : null;
  if (!nextUrl && !nextDrama) return;
  const controller = new AbortController();
  const { signal } = controller;
  const run = async () => {
    if (nextUrl) {
      try {
        const resolved = await resolvePlaybackEpisode(nextUrl, signal);
        if (signal.aborted) return;
        await prefetchNextEpisodeManifest(resolveWebPrefetchUrl(resolved, forceProxy), { signal });
      } catch {
        // 下一集解析失败不影响当前播放。
      }
    }
    if (signal.aborted) return;
    if (nextDrama) warmNextDramaCandidate(nextDrama, {
      signal, forceProxy, isWeb, warmSegments: true,
      episode: options.nextDramaEpisode,
    });
    const second = episodes[currentIndex + 2]?.url;
    if (second && !isFanqiePlaybackPlaceholder(second) && !isHuangguoPlaybackPlaceholder(second)) {
      void prefetchNextEpisodeManifest(resolveWebPrefetchUrl(second, forceProxy), { signal, warmSegments: false });
    }
  };
  const timer = setTimeout(() => { void run(); }, 250);
  return () => {
    clearTimeout(timer);
    controller.abort();
  };
}

/**
 * 在最后一集提前准备下一部的首片，其余时间只取首集元数据。
 */
export function warmNextDramaCandidate(
  nextDrama: WarmableVideoItem | null | undefined,
  options?: {
    signal?: AbortSignal;
    forceProxy?: boolean;
    isWeb?: boolean;
    warmSegments?: boolean;
    episode?: WarmableVideoEpisode;
  }
): void {
  if (!nextDrama || nextDrama.isLive || options?.signal?.aborted) return;
  const firstEp = options?.episode ?? pickTargetEpisodeForWarmup(nextDrama);
  const rawUrl = firstEp?.url ?? '';
  if (!rawUrl) return;

  if (isFanqiePlaybackPlaceholder(rawUrl)) {
    if (options?.isWeb && options.warmSegments) {
      // 末集且当前缓冲充足时才准备下一部的实际播放地址。桌面端解析后已生成本地文件。
      void resolvePlaybackEpisode(rawUrl, options.signal).catch(() => {});
      return;
    }
    const parsed = parseFanqiePlaceholder(rawUrl);
    const seriesId = parsed?.kind === 'series' ? parsed.seriesId : nextDrama.id;
    prefetchFanqieSeriesEpisodes(seriesId, { signal: options?.signal });
    return;
  }

  if (isHuangguoPlaybackPlaceholder(rawUrl)) {
    // 短效地址留到末集再解析，避免每次切集取消又重发同一请求。
    if (!options?.isWeb || !options.warmSegments) {
      preconnectStreamOrigin(HUANGGUO_ORIGIN);
      return;
    }
    void resolvePlaybackEpisode(rawUrl, options.signal).then((url) =>
      prefetchNextEpisodeManifest(resolveWebPrefetchUrl(url, options.forceProxy), { signal: options.signal })
    ).catch(() => {});
    return;
  }

  if (options?.isWeb === false) return;
  const targetUrl = resolveWebPrefetchUrl(rawUrl, Boolean(options?.forceProxy));
  void prefetchNextEpisodeManifest(targetUrl, { signal: options?.signal, warmSegments: Boolean(options?.warmSegments) });
}
