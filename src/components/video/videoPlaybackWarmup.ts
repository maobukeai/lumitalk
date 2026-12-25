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
  resolveHuangguoPlaybackUrl,
} from '../../infrastructure/video/huangguoDramaSource';
import {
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
  if (options?.isWeb) {
    void preloadHlsModule();
  }
  if (!items.length) return;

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
  if (options?.isWeb) {
    void preloadHlsModule();
  }
  if (video.isLive) {
    const liveEp = pickTargetEpisodeForWarmup(video, watchRecord);
    if (liveEp?.url) preconnectStreamOrigin(liveEp.url);
    return;
  }

  const targetEp = pickTargetEpisodeForWarmup(video, watchRecord);
  const rawUrl = targetEp?.url ?? '';
  if (!rawUrl) return;

  if (isFanqiePlaybackPlaceholder(rawUrl)) {
    warmFanqieEngine();
    void resolveFanqiePlaybackUrl(rawUrl).catch(() => {
      // 点击瞬间预热失败静默跳过，播放器挂载后会正常重试并展示错误
    });
    return;
  }

  if (isHuangguoPlaybackPlaceholder(rawUrl)) {
    void resolveHuangguoPlaybackUrl(rawUrl)
      .then((realUrl) => {
        prefetchNextEpisodeManifest(resolveWebPrefetchUrl(realUrl), { preconnectOnlySegments: true });
      })
      .catch(() => {
        // 静默跳过
      });
    return;
  }

  preconnectStreamOrigin(rawUrl);
  // 点击影片瞬间仅预热清单/子清单/密钥并提前建连切片 CDN，不抢先用 arrayBuffer() 阻塞首帧流式解码
  prefetchNextEpisodeManifest(resolveWebPrefetchUrl(rawUrl), { preconnectOnlySegments: true });
}

/**
 * 短剧沉浸播放空闲时，轻量预热列表里下一部短剧的第 1 集元数据（不动大文件带宽）。
 */
export function warmNextDramaCandidate(
  nextDrama: WarmableVideoItem | null | undefined,
  options?: { signal?: AbortSignal; forceProxy?: boolean }
): void {
  if (!nextDrama || nextDrama.isLive || options?.signal?.aborted) return;
  const firstEp = pickTargetEpisodeForWarmup(nextDrama);
  const rawUrl = firstEp?.url ?? '';
  if (!rawUrl) return;

  if (isFanqiePlaybackPlaceholder(rawUrl)) {
    const parsed = parseFanqiePlaceholder(rawUrl);
    const seriesId = parsed?.kind === 'series' ? parsed.seriesId : nextDrama.id;
    prefetchFanqieSeriesEpisodes(seriesId, { signal: options?.signal });
    return;
  }

  if (isHuangguoPlaybackPlaceholder(rawUrl)) {
    void resolveHuangguoPlaybackUrl(rawUrl, { signal: options?.signal }).catch(() => {
      // 静默跳过
    });
    return;
  }

  const targetUrl = resolveWebPrefetchUrl(rawUrl, Boolean(options?.forceProxy));
  prefetchNextEpisodeManifest(targetUrl, { signal: options?.signal, warmSegments: false });
}
