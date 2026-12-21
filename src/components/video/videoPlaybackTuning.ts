/**
 * 视频播放加载加速、防卡顿缓冲参数与长按倍速纯函数模块（零 React Native / DOM 依赖，便于全量单测）。
 */

import type { HlsConfig } from 'hls.js';
import type { BufferOptions, SeekTolerance } from 'expo-video';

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
    startFragPrefetch: true,
    maxBufferLength: isLive ? 15 : 45,
    maxMaxBufferLength: isLive ? 30 : 90,
    backBufferLength: isLive ? 10 : 30,
    maxBufferHole: 0.8,
    nudgeOffset: 0.2,
    nudgeMaxRetry: 8,
    abrEwmaDefaultEstimate: 1_500_000,
    fragLoadingTimeOut: 12_000,
    fragLoadingMaxRetry: 4,
    fragLoadingRetryDelay: 350,
    manifestLoadingTimeOut: 8_000,
    manifestLoadingMaxRetry: 3,
    manifestLoadingRetryDelay: 300,
    levelLoadingTimeOut: 8_000,
    levelLoadingMaxRetry: 3,
    levelLoadingRetryDelay: 300,
  };
}

/**
 * 为 Android (ExoPlayer) / iOS (AVPlayer) 生成快速起播 + 长缓冲抗抖动配置。
 * - 降低 minBufferForPlayback 至 1.2s（默认 2.0s–2.5s），显著缩短首帧起播等待；
 * - 点播前向缓冲拉高至 35s，并启用 prioritizeTimeOverSizeThreshold 与 64MB 缓冲上限，
 *   防止高码率 1080P/4K 视频因字节阈值过小被提前截断缓冲引发卡顿。
 */
export function buildNativeBufferOptions(isLive: boolean): BufferOptions {
  if (isLive) {
    return {
      minBufferForPlayback: 1.0,
      preferredForwardBufferDuration: 10,
      waitsToMinimizeStalling: false,
      prioritizeTimeOverSizeThreshold: true,
    };
  }
  return {
    minBufferForPlayback: 1.2,
    preferredForwardBufferDuration: 35,
    waitsToMinimizeStalling: true,
    prioritizeTimeOverSizeThreshold: true,
    maxBufferBytes: 64 * 1024 * 1024,
  };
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

/**
 * 在当前集播放过半后，静默预热下一集的 m3u8 清单与 CDN 边缘节点连接，加速切集秒开。
 */
export function prefetchNextEpisodeManifest(rawUrl?: string | null): void {
  if (!rawUrl || typeof fetch !== 'function') return;
  if (prefetchedManifestUrls.has(rawUrl)) return;
  if (prefetchedManifestUrls.size >= 24) {
    prefetchedManifestUrls.clear();
  }
  prefetchedManifestUrls.add(rawUrl);
  preconnectStreamOrigin(rawUrl);
  try {
    if (/\.m3u8(?:\?|$)/i.test(rawUrl)) {
      void fetch(rawUrl, {
        method: 'GET',
        mode: 'no-cors',
        credentials: 'omit',
      }).catch(() => {});
    }
  } catch {
    // Ignore restricted environments.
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
