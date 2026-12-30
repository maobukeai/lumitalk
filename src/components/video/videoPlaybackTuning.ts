/**
 * 视频播放加载加速、防卡顿缓冲参数与长按倍速纯函数模块（零 React Native / DOM 依赖，便于全量单测）。
 */

import type { FragmentLoaderContext, HlsConfig } from 'hls.js';
import type { BufferOptions, SeekTolerance } from 'expo-video';
import type { HlsVodBuffer } from './hlsVodBuffer';
import type { VideoPlayerDisplayControls } from './videoPlayerTypes';
import { DESKTOP_MEDIA_ORIGIN, getLocalProxyOrigin, isTauriDesktop } from '../../platform/desktopRuntime';
import {
  canStartHlsLevel, parseHlsVideoLevel, selectBestHlsLevel, videoConnectionProfile, type HlsVideoLevel,
} from '../../infrastructure/video/videoResolution';

/** 长按画面触发临时倍速的按住阈值（ms），对标腾讯视频 / 爱奇艺 / B 站手感 */
export const LONG_PRESS_BOOST_DELAY_MS = 260;

/** ExoPlayer 在没有媒体的时间线上也可能报告结束，此时不能自动切集。 */
export function hasPlaybackTimeline(wasReady: boolean, hadFrame: boolean, duration: number): boolean {
  return wasReady || hadFrame || (Number.isFinite(duration) && duration > 0);
}

/** HLS.js 致命网络 / 解码错误最大自动恢复次数 */
export const MAX_HLS_NETWORK_RECOVERIES = 4;
export const MAX_HLS_MANIFEST_RECOVERIES = 2;
export const MAX_HLS_MEDIA_RECOVERIES = 3;

const HLS_NETWORK_RECOVERY_DELAYS_MS = [600, 1400, 2800, 4500] as const;

export function computeHlsNetworkRecoveryDelayMs(attemptIndex: number): number {
  const idx = Math.max(0, Math.min(HLS_NETWORK_RECOVERY_DELAYS_MS.length - 1, Math.floor(attemptIndex)));
  return HLS_NETWORK_RECOVERY_DELAYS_MS[idx] ?? 2800;
}

export type HlsNetworkRecoveryAction =
  | { readonly kind: 'prefer_native' }
  | { readonly kind: 'switch_to_proxy'; readonly rememberHost: boolean }
  | { readonly kind: 'switch_to_direct'; readonly forgetHost: boolean }
  | { readonly kind: 'retry_load'; readonly delayMs: number; readonly reloadManifest: boolean }
  | { readonly kind: 'silent_rebuild'; readonly delayMs: number }
  | { readonly kind: 'fail'; readonly message: string; readonly forgetProxyHost: boolean };

/**
 * 统一编排 Web 端 HLS.js 遇到致命网络错误时的阶梯自愈策略：
 * 1. 直连遇到跨域 / 0 / 403 / 451 立即切本地代理；
 * 2. 临时波动 / 429 限流 / 5xx 先按退避重试（含无 levels 时重拉清单），配合暂停后台并发预取；
 * 3. 单路重试耗尽后自动尝试切换另一通道（直连 ↔ 代理）或执行 1 次断点静默重建，彻底避免播一半频繁弹「重试播放」。
 */
export function planHlsNetworkRecovery(input: {
  readonly httpStatus?: number;
  readonly supportsNativeHls: boolean;
  readonly canProxy: boolean;
  readonly useProxy: boolean;
  readonly firstFrameSeen: boolean;
  readonly hasLevels: boolean;
  readonly slowSwitchFromDirect: boolean;
  readonly networkRecoveries: number;
  readonly manifestRecoveries: number;
  readonly hasTriedProxyFallback: boolean;
  readonly hasTriedDirectFallback: boolean;
  readonly hasAutoRebuilt: boolean;
}): HlsNetworkRecoveryAction {
  const status = input.httpStatus;

  if (input.supportsNativeHls && !input.canProxy && !input.firstFrameSeen && !status) {
    return { kind: 'prefer_native' };
  }

  // 直连遇到跨域 / ORB / 防盗链 403 / 451 时优先切本地代理
  if (
    !input.useProxy &&
    input.canProxy &&
    !input.hasTriedProxyFallback &&
    (!status || status === 0 || status === 403 || status === 451)
  ) {
    return { kind: 'switch_to_proxy', rememberHost: true };
  }

  // 因直连偏慢切到代理后若代理反而报错，立即无感切回直连
  if (input.useProxy && input.slowSwitchFromDirect) {
    return { kind: 'switch_to_direct', forgetHost: true };
  }

  // 明确的权限拒绝（非限流 429）：若走代理且尚未试过直连，先给直连一次机会；否则直接报错
  if (status === 401 || status === 403 || status === 451) {
    if (input.useProxy && !input.hasTriedDirectFallback) {
      return { kind: 'switch_to_direct', forgetHost: true };
    }
    return {
      kind: 'fail',
      message: `视频源限制了播放请求（HTTP ${status}）。`,
      forgetProxyHost: input.useProxy,
    };
  }

  // 已有可用清单（播中分片超时/断流/429 限流）：带退避从断点续拉
  if (input.hasLevels && input.networkRecoveries < MAX_HLS_NETWORK_RECOVERIES) {
    return {
      kind: 'retry_load',
      delayMs: computeHlsNetworkRecoveryDelayMs(input.networkRecoveries),
      reloadManifest: false,
    };
  }

  // 起播/切集阶段清单瞬间抖动（levels 为空）：给 2 次带退避的重拉清单机会，不再一抖即死
  if (!input.hasLevels && input.manifestRecoveries < MAX_HLS_MANIFEST_RECOVERIES) {
    return {
      kind: 'retry_load',
      delayMs: computeHlsNetworkRecoveryDelayMs(input.manifestRecoveries),
      reloadManifest: true,
    };
  }

  // 当前路径退避重试耗尽：若存在另一路径（直连 ↔ 代理）尚未尝试，自动切换并断点续播
  if (input.useProxy && !input.hasTriedDirectFallback) {
    return { kind: 'switch_to_direct', forgetHost: true };
  }
  if (!input.useProxy && input.canProxy && !input.hasTriedProxyFallback) {
    return { kind: 'switch_to_proxy', rememberHost: false };
  }

  // 429 限流在耗尽重试且换路无果后给出明确提示
  if (status === 429) {
    return {
      kind: 'fail',
      message: '视频源请求过于频繁（HTTP 429），请稍后重试。',
      forgetProxyHost: input.useProxy,
    };
  }

  // 最后一道无感自愈：重建一次 HLS 实例并从断点续播（等价于自动帮用户点一次「重试播放」）
  if (!input.hasAutoRebuilt) {
    return { kind: 'silent_rebuild', delayMs: 900 };
  }

  return {
    kind: 'fail',
    message: '视频流加载失败，可能存在网络波动或跨域限制。',
    forgetProxyHost: input.useProxy,
  };
}

/** 连滑时仅缓冲足够起播和短暂停留的片段。慢速连接、直播仍沿用播放器原配置。 */
export const DRAMA_PREVIEW_MS = 1200;
export function dramaStartBufferSeconds(rate: number): number {
  return Math.ceil(5 * Math.min(4, Math.max(1, Number.isFinite(rate) ? rate : 1)));
}

/** 清单首片选择和媒体元素首次定位必须使用相同的边界，避免从开头再跳一次。 */
export function resolveWebPlaybackStart(resume?: number, intro?: number, duration?: number) {
  const position = typeof resume === 'number' && Number.isFinite(resume) ? Math.max(0, resume) : 0;
  const skip = typeof intro === 'number' && Number.isFinite(intro) ? Math.max(0, intro) : 0;
  const length = duration && Number.isFinite(duration) && duration > 0 ? duration : Infinity;
  if (skip > position && length > 10) {
    const target = Math.min(skip, length - 5);
    if (target > 1) return { seconds: target, skippedIntro: true };
  }
  const target = Math.min(position, length - 2);
  return { seconds: target > 3 ? target : 0, skippedIntro: false };
}

/** 触发下一集清单静默预热的当前播放进度阈值（60%） */
export const NEXT_EPISODE_PREFETCH_RATIO = 0.6;

/** 播放器可选常规倍速档位（支持 0.5x ~ 3.0x，含 3.0x 极速档） */
export const VIDEO_PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2, 3] as const;
export const MAX_SELECTABLE_PLAYBACK_RATE = 3;

/** 归一化持久化保存或外部传入的常规播放倍速（允许 0.5x ~ 3.0x，非法回退 1.0x） */
export function sanitizeSelectablePlaybackRate(rate: unknown): number {
  if (typeof rate === 'number' && Number.isFinite(rate) && rate >= 0.5 && rate <= MAX_SELECTABLE_PLAYBACK_RATE) {
    return Math.round(rate * 100) / 100;
  }
  return 1;
}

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
 * - 开启 startFragPrefetch，在媒体元素挂载前即可加载首片；
 * - 放宽 maxBufferHole 与 nudge 重试，自动平滑跳过第三方资源站 m3u8 常见微小时间戳断层；
 * - 普通影视由 HlsVodBuffer 在确认清单不再滚动后按倍速扩充缓冲。
 */
export function buildHlsTuningConfig(
  isLive: boolean,
  options?: { progressive?: boolean }
): Partial<HlsConfig> {
  const fragTtfbMs = isLive ? 10_000 : 15_000;
  const fragTotalMs = isLive ? 25_000 : 60_000;
  return {
    enableWorker: true,
    lowLatencyMode: Boolean(isLive),
    progressive: options?.progressive ?? true,
    startFragPrefetch: true,
    maxBufferLength: isLive ? 15 : 45,
    maxMaxBufferLength: isLive ? 30 : 90,
    backBufferLength: isLive ? 10 : 30,
    maxBufferHole: 0.8,
    nudgeOffset: 0.2,
    nudgeMaxRetry: 8,
    abrEwmaDefaultEstimate: 3_000_000,
    // 显式声明 hls.js v1.7+ 现代 LoadPolicy，防止弃用 fragLoadingTimeOut 被映射到 maxLoadTimeMs 把整片传输上限砍成 12s
    fragLoadPolicy: {
      default: {
        maxTimeToFirstByteMs: fragTtfbMs,
        maxLoadTimeMs: fragTotalMs,
        timeoutRetry: {
          maxNumRetry: 4,
          retryDelayMs: 500,
          maxRetryDelayMs: 4000,
        },
        errorRetry: {
          maxNumRetry: 6,
          retryDelayMs: 800,
          maxRetryDelayMs: 8000,
        },
      },
    },
    manifestLoadPolicy: {
      default: {
        maxTimeToFirstByteMs: 12_000,
        maxLoadTimeMs: 25_000,
        timeoutRetry: {
          maxNumRetry: 3,
          retryDelayMs: 400,
          maxRetryDelayMs: 3000,
        },
        errorRetry: {
          maxNumRetry: 3,
          retryDelayMs: 800,
          maxRetryDelayMs: 4000,
        },
      },
    },
    playlistLoadPolicy: {
      default: {
        maxTimeToFirstByteMs: 12_000,
        maxLoadTimeMs: 25_000,
        timeoutRetry: {
          maxNumRetry: 3,
          retryDelayMs: 400,
          maxRetryDelayMs: 3000,
        },
        errorRetry: {
          maxNumRetry: 3,
          retryDelayMs: 800,
          maxRetryDelayMs: 4000,
        },
      },
    },
    // 保留旧字段兼容外部读取与历史单测（hls.js 1.7+ 在 policy 已存在时会自动忽略这些字段）
    fragLoadingTimeOut: fragTotalMs,
    fragLoadingMaxRetry: 6,
    fragLoadingRetryDelay: 800,
    manifestLoadingTimeOut: 12_000,
    manifestLoadingMaxRetry: 3,
    manifestLoadingRetryDelay: 400,
    levelLoadingTimeOut: 12_000,
    levelLoadingMaxRetry: 3,
    levelLoadingRetryDelay: 400,
  };
}

interface HlsFragmentKeyLike {
  encrypted?: boolean;
  method?: string | null;
}

interface HlsFragmentLike {
  encrypted?: boolean;
  decryptdata?: HlsFragmentKeyLike | null;
  levelkeys?: Record<string, HlsFragmentKeyLike | undefined> | null;
}

interface HlsLevelDetailsLike {
  encryptedFragments?: readonly unknown[];
  fragments?: readonly HlsFragmentLike[];
}

function isEncryptedKeyLike(key: unknown): boolean {
  if (!key || typeof key !== 'object') return false;
  const rec = key as HlsFragmentKeyLike;
  if (rec.encrypted === true) return true;
  const method = typeof rec.method === 'string' ? rec.method.trim().toUpperCase() : '';
  return method.length > 0 && method !== 'NONE';
}

/**
 * 检测解析后的 HLS 媒体播放列表是否包含加密分片（如 AES-128 / AES-256）。
 * hls.js 在 `progressive: true` 模式下对 AES-128 分片按 128KB 切块喂给 WebCrypto/软解时，
 * 因半截密文缺少 PKCS#7 末尾填充会直接触发 decrypt/demuxer 失败；检测到加密流必须切回整片模式。
 */
export function isEncryptedHlsLevelDetails(
  details: HlsLevelDetailsLike | null | undefined
): boolean {
  if (!details) return false;
  if (Array.isArray(details.encryptedFragments) && details.encryptedFragments.length > 0) {
    return true;
  }
  if (!Array.isArray(details.fragments)) return false;
  return details.fragments.some(
    (frag) =>
      Boolean(frag?.encrypted) ||
      isEncryptedKeyLike(frag?.decryptdata) ||
      Boolean(frag?.levelkeys && Object.values(frag.levelkeys).some((key) => isEncryptedKeyLike(key)))
  );
}

/** 检测单个 HLS FragmentLoaderContext 是否属于加密媒体分片。 */
export function isEncryptedHlsFragmentContext(context: unknown): boolean {
  if (!context || typeof context !== 'object') return false;
  const frag = (context as { frag?: HlsFragmentLike | null }).frag;
  if (!frag) return false;
  return (
    Boolean(frag.encrypted) ||
    isEncryptedKeyLike(frag.decryptdata) ||
    Boolean(frag.levelkeys && Object.values(frag.levelkeys).some((key) => isEncryptedKeyLike(key)))
  );
}

/** 判断某次 HLS 错误是否应立即关闭 progressive 分块流式解封装并降级为整片解析。 */
export function shouldDisableProgressiveForHlsError(
  errorData: {
    type?: string;
    details?: string;
    fatal?: boolean;
    reason?: string;
    error?: { message?: string } | null;
  } | null | undefined
): boolean {
  if (!errorData || errorData.type !== 'mediaError') return false;
  const details = String(errorData.details || '');
  if (details === 'fragDecryptError') return true;
  const reason = `${errorData.reason || ''} ${errorData.error?.message || ''}`.toLowerCase();
  if (
    reason.includes('decrypt') ||
    reason.includes('probing fragment') ||
    reason.includes('transmuxer-worker push error') ||
    reason.includes('transmuxer-interface push error')
  ) {
    return true;
  }
  return Boolean(errorData.fatal);
}

/** 普通在线点播按实际观看时长留余量。直播、本地和短剧保留各自的快速起播策略。 */
export function buildNativeBufferOptions(
  isLive: boolean,
  mediaUrl?: string | null,
  { rate = 1, shortDrama = false, recovering = false, lowMemory = false }:
    { rate?: number; shortDrama?: boolean; recovering?: boolean; lowMemory?: boolean } = {},
): BufferOptions {
  if (isLive) {
    return {
      minBufferForPlayback: 0.6,
      preferredForwardBufferDuration: 10,
      waitsToMinimizeStalling: false,
      prioritizeTimeOverSizeThreshold: true,
    };
  }
  if (isLocalVideoFile(mediaUrl ?? undefined)) {
    return {
      minBufferForPlayback: 0.15,
      preferredForwardBufferDuration: 15,
      waitsToMinimizeStalling: false,
      prioritizeTimeOverSizeThreshold: true,
      maxBufferBytes: 32 * 1024 * 1024,
    };
  }
  if (shortDrama) {
    return {
      minBufferForPlayback: 0.5,
      preferredForwardBufferDuration: 35,
      waitsToMinimizeStalling: true,
      prioritizeTimeOverSizeThreshold: true,
      maxBufferBytes: 64 * 1024 * 1024,
    };
  }
  const speed = Number.isFinite(rate) ? Math.min(4, Math.max(1, rate)) : 1;
  return {
    // ExoPlayer 的起播/恢复门槛按实际播放秒数计算，前向缓冲则按媒体秒数计算。
    minBufferForPlayback: recovering ? 2.5 : 0.5,
    preferredForwardBufferDuration: lowMemory ? 35 : Math.ceil(90 * speed),
    waitsToMinimizeStalling: true,
    // expo-video 同时把前向时长设为 minBuffer 和 maxBuffer，时间优先会越过字节阈值。
    prioritizeTimeOverSizeThreshold: false,
    maxBufferBytes: (lowMemory ? 32 : 96) * 1024 * 1024,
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

const preconnectedOrigins = new Map<string, { at: number; dns: HTMLLinkElement; link: HTMLLinkElement }>();
const prefetchedMp4Urls = new Map<string, number>();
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
  responseMs?: number;
  receivedAt?: number;
  transferMs?: number;
  playbackStart?: { bytes: number; elapsedMs: number; at: number };
  text?: string;
  buffer?: ArrayBuffer;
  bytes: number;
  expiresAt: number;
  rolling?: boolean;
}

function isRollingPlaylist(text: string): boolean {
  return /^#EXT-X-(?:TARGETDURATION|MEDIA-SEQUENCE|PART|SERVER-CONTROL|PLAYLIST-TYPE):/im.test(text) &&
    !/^#EXT-X-(?:ENDLIST\s*$|PLAYLIST-TYPE:\s*VOD\s*$)/im.test(text);
}

const HLS_RAM_CACHE_TTL_MS = 3 * 60 * 1000;
const HLS_RAM_CACHE_MAX_BYTES = 12 * 1024 * 1024;
const HLS_RAM_CACHE_MAX_ENTRIES = 32;
const hlsRamCache = new Map<string, CachedHlsAsset>();
type DramaRequest = 'opening' | 'continuation' | { previousPlaylist: string };
interface PendingHlsAsset {
  drama?: DramaRequest;
  controller: AbortController;
  handoffUntil: number;
  episode: string;
  selected: boolean;
  preferStreaming: boolean;
  onLargeResponse?: () => void;
  result: Promise<CachedHlsAsset | null>;
}
const hlsInflight = new Map<string, PendingHlsAsset>();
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

/** 慢源上，地址、清单和首片的三次往返可能跨过两次连续滑动。 */
export function hlsPlaylistLead(url: string): number {
  const cached = peekHlsRamAsset(url);
  if (!cached?.text || cached.rolling) return 0;
  const ms = cached.responseMs ?? 0;
  return ms >= 320 ? 2 : ms >= 150 ? 1 : 0;
}

// 同源的两份短分片点播清单都很慢时，给前台请求留出起跑时间，再低优先级取相邻首片。
// 不猜测复杂清单、直播和未知连接的吞吐能力。前台已等待太久时，仍等缓冲充足。
export function adjacentDramaDelay(current: string, next: string): number | undefined {
  const connection = (globalThis.navigator as { connection?: { effectiveType?: string; downlink?: number } } | undefined)?.connection;
  if (shouldLimitVideoPrefetch() || connection?.effectiveType !== '4g' || (connection.downlink ?? 4) < 4) return;
  if (current.includes('/__dev_opds_proxy') || next.includes('/__dev_opds_proxy')) return;
  const active = peekHlsRamAsset(current);
  if (!active?.receivedAt || hlsPlaylistLead(current) !== 2 || hlsPlaylistLead(next) !== 2) return;
  const age = Date.now() - active.receivedAt;
  if (age < 0 || age > 500) return;
  for (const manifest of [active, peekHlsRamAsset(next)]) {
    if (!manifest?.text || !/^#EXT-X-ENDLIST/m.test(manifest.text) ||
        /^#EXT-X-(STREAM-INF|KEY|MAP|BYTERANGE):/im.test(manifest.text)) return;
    const duration = Number(manifest.text.match(/^#EXTINF:\s*([0-9.]+)/im)?.[1]);
    const first = extractFirstHlsSegmentUrls(manifest.text, manifest.finalUrl, 1)[0];
    if (!(duration >= 1.5 && duration <= 4) || !first ||
        new URL(first).origin !== new URL(active.finalUrl).origin) return;
  }
  return Math.max(0, 135 - age);
}

/** 错开背景首片前先为正在播放的第二个分片占位，播放器会接手同一次下载。 */
export function prepareDramaContinuation(url: string, signal: AbortSignal) {
  const manifest = peekHlsRamAsset(url);
  if (!manifest?.text || signal.aborted) return;
  const second = extractFirstHlsSegmentUrls(manifest.text, manifest.finalUrl, 2)[1];
  if (second && new URL(second).origin === new URL(manifest.finalUrl).origin) {
    void fetchAndCacheHlsAsset(second, 'buffer', url, signal, manifest, undefined, 'continuation');
  }
}

/** 播放器直取的首片只记录耗时，不复制视频内容，也不把它当成缓存命中。 */
export function rememberDramaTransfer(url: string, segment: string, bytes: number, elapsedMs: number) {
  const manifest = peekHlsRamAsset(url);
  if (!manifest?.text || manifest.rolling || !(bytes > 0 && elapsedMs > 0) ||
      !Number.isFinite(bytes) || !Number.isFinite(elapsedMs)) return;
  if (extractFirstHlsSegmentUrls(manifest.text, manifest.finalUrl, 1)[0] !== segment) return;
  manifest.playbackStart = { bytes, elapsedMs, at: Date.now() };
}

/** 开播只认缓存。当前播放缓冲足够后，可使用播放器刚测到的同一首片耗时。 */
export function getWarmDramaStart(url: string, allowMeasured = false): { origin?: string; elapsedMs: number } | undefined {
  const manifest = peekHlsRamAsset(url);
  const text = manifest?.text;
  if (!manifest || !text || manifest.rolling || /^#EXT-X-(STREAM-INF|KEY|MAP|BYTERANGE):/im.test(text)) return;
  const seconds = Number(text.match(/^#EXTINF:\s*([0-9.]+)/im)?.[1]);
  if (!(seconds >= 1.5)) return;
  const first = extractFirstHlsSegmentUrls(text, manifest.finalUrl, 1)[0];
  if (!first) return;
  const fragment = peekHlsRamAsset(first);
  if (!fragment?.buffer) {
    const measured = allowMeasured && manifest.playbackStart;
    if (!measured || Date.now() - measured.at > 1100) return;
    return {
      origin: measured.bytes <= SMALL_SEGMENT_BYTES ? new URL(first).origin : undefined,
      elapsedMs: measured.elapsedMs,
    };
  }
  // 大片段也应限制并行预取，但不能用它的耗时延长前台接管的等待。
  return {
    origin: fragment.bytes <= SMALL_SEGMENT_BYTES ? new URL(first).origin : undefined,
    elapsedMs: fragment.transferMs ?? 0,
  };
}

const PREFETCH_TIMEOUT_MS = 5_000;
const FOREGROUND_HANDOFF_MS = 1_200;
const SMALL_SEGMENT_HANDOFF_MS = 320;
const MAX_SEGMENT_HANDOFF_MS = 650;
const MAX_BUSY_HANDOFF_MS = 900;

// 相邻首片可能排在本集的第二片之后。刚实际收到同源小首片时，给队列至多两次传输时间。
function segmentHandoffMs(pending: PendingHlsAsset, url: string) {
  if (!pending.drama) {
    return Math.min(MAX_BUSY_HANDOFF_MS, Math.max(SMALL_SEGMENT_HANDOFF_MS, pending.handoffUntil - Date.now()));
  }
  if (typeof pending.drama === 'object') {
    const prior = getWarmDramaStart(pending.drama.previousPlaylist, true);
    if (prior?.origin && prior.origin === new URL(url).origin) {
      return Math.min(2200, Math.max(FOREGROUND_HANDOFF_MS, prior.elapsedMs * 2));
    }
  }
  return FOREGROUND_HANDOFF_MS;
}

const SMALL_SEGMENT_BYTES = 512 * 1024;
const MAX_MANIFEST_BYTES = 2 * 1024 * 1024;

export function canUseHlsMediaSource(): boolean {
  if (typeof MediaSource === 'undefined') return false;
  // WebKit 的原生 HLS 支持系统级播放与画中画。
  return typeof navigator === 'undefined' || navigator.vendor !== 'Apple Computer, Inc.';
}

export function videoPrefetchConnection(): 'limited' | 'slow' | 'normal' {
  return videoConnectionProfile();
}

export function shouldLimitVideoPrefetch(): boolean {
  return videoPrefetchConnection() !== 'normal';
}

export function hasWarmHlsSegment(url: string): boolean {
  return Boolean(peekHlsRamAsset(url)?.buffer || hlsInflight.has(url));
}

async function readBoundedBuffer(resp: Response, limit: number): Promise<ArrayBuffer | null> {
  if (Number(resp.headers?.get('content-length')) > limit) return null;
  const reader = resp.body?.getReader?.();
  if (!reader) {
    const bytes = await resp.arrayBuffer();
    return bytes.byteLength <= limit ? bytes : null;
  }
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > limit) {
        void reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes.buffer;
}

async function fetchAndCacheHlsAsset(
  url: string,
  kind: 'text' | 'buffer',
  episode: string,
  signal?: AbortSignal,
  playlist?: CachedHlsAsset,
  previousStart?: ReturnType<typeof getWarmDramaStart>,
  drama?: DramaRequest,
): Promise<CachedHlsAsset | null> {
  if (signal?.aborted) return null;
  const cached = peekHlsRamAsset(url);
  if (cached && ((kind === 'text' && cached.text !== undefined) || (kind === 'buffer' && cached.buffer !== undefined))) {
    return cached;
  }
  const existing = hlsInflight.get(url);
  if (existing && !existing.controller.signal.aborted) return existing.result;

  const localController = new AbortController();
  const start = Date.now();
  // 同源清单的首字节耗时可用于估计首片的等待时间。只增加还没等过的部分。
  const origin = playlist && new URL(url).origin;
  let estimate = playlist?.responseMs && origin === new URL(playlist.finalUrl).origin
    ? Math.min(MAX_SEGMENT_HANDOFF_MS, playlist.responseMs + 80) : 0;
  // 当前播放和预取可能在同一条连接上排队。前一集的小分片确实传得慢时，给两次传输留时间。
  if (previousStart && origin && origin === previousStart.origin) {
    estimate = Math.max(estimate, Math.min(2 * MAX_BUSY_HANDOFF_MS, previousStart.elapsedMs * 2 + 100));
  }
  const slowOpening = drama === 'opening' && playlist?.responseMs && playlist.responseMs >= 320 &&
    origin === new URL(playlist.finalUrl).origin && playlist.text && /^#EXT-X-ENDLIST/m.test(playlist.text);
  const pending: PendingHlsAsset = {
    drama: drama === 'opening' && !slowOpening ? undefined : drama,
    controller: localController, episode, selected: false, preferStreaming: false,
    handoffUntil: start + estimate,
    result: Promise.resolve(null),
  };
  // 切集时旧页面会退出。已被点击的请求继续交给新播放器，其他预取照常取消。
  const onExternalAbort = () => {
    if (!pending.selected) localController.abort();
  };
  signal?.addEventListener('abort', onExternalAbort, { once: true });
  const timer = setTimeout(() => localController.abort(), PREFETCH_TIMEOUT_MS);
  const task = (async (): Promise<CachedHlsAsset | null> => {
    try {
      if (localController.signal.aborted) return null;
      const resp = await fetch(url, {
        method: 'GET',
        mode: 'cors',
        credentials: 'omit',
        signal: localController.signal,
        ...(typeof drama === 'object' ? { priority: 'low' as const } : {}),
      });
      if (!resp.ok || resp.status === 206 || localController.signal.aborted) {
        localController.abort();
        return null;
      }
      const finalUrl = resp.url || url;
      const expiresAt = Date.now() + HLS_RAM_CACHE_TTL_MS;
      if (kind === 'text') {
        const responseMs = Date.now() - start;
        const binary = resp.body?.getReader ? await readBoundedBuffer(resp, MAX_MANIFEST_BYTES) : undefined;
        if (binary === null) {
          localController.abort();
          return null;
        }
        const text = binary ? new TextDecoder().decode(binary) : await resp.text();
        if (localController.signal.aborted || text.length > MAX_MANIFEST_BYTES || !text.trimStart().startsWith('#EXTM3U')) return null;
        // 一些点播目录也会返回直播或仍在增长的 EVENT 清单，窗口不能冻结到点播缓存过期。
        const rolling = isRollingPlaylist(text);
        const asset: CachedHlsAsset = {
          finalUrl, responseMs, receivedAt: Date.now(), text, bytes: text.length * 2, rolling,
          expiresAt: rolling ? Date.now() + 1000 : expiresAt,
        };
        storeHlsRamAsset(url, asset);
        return asset;
      }
      const total = Number(resp.headers?.get('content-length'));
      if (!(total > 0 && total <= SMALL_SEGMENT_BYTES) && !isLikelyHlsKeyUrl(url)) {
        pending.preferStreaming = true;
        pending.onLargeResponse?.();
        if (localController.signal.aborted) return null;
      }
      const buffer = await readBoundedBuffer(resp, HLS_RAM_CACHE_MAX_BYTES / 2);
      if (!buffer?.byteLength || localController.signal.aborted) {
        localController.abort();
        return null;
      }
      const asset: CachedHlsAsset = {
        finalUrl, buffer, bytes: buffer.byteLength, expiresAt,
        transferMs: Date.now() - start,
      };
      storeHlsRamAsset(url, asset);
      return asset;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onExternalAbort);
    }
  })();

  pending.result = task;
  hlsInflight.set(url, pending);
  void task.finally(() => {
    if (hlsInflight.get(url) === pending) hlsInflight.delete(url);
  });
  return task;
}

/**
 * 供 hls.js 自定义 Loader 复用的预热结果查询：
 * - 已完成的 RAM 缓存（m3u8 / key / 已完整下完的 ts）：0ms 秒返；
 * - 仍在途的 m3u8 / enc.key：合并复用到同一请求（省掉 1~4s 重复往返）；
 * - 仅短暂等待已选中剧集的小分片。大分片、分块传输和未选中资源直接交回流式下载。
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
      // 只把刚取到的窗口交给首次加载。之后的轮询必须请求源站。
      if (asset.rolling) asset.expiresAt = 0;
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
  const inflight = hlsInflight.get(url);
  if (inflight && !inflight.controller.signal.aborted) {
    const media = wantBuffer && !isLikelyHlsKeyUrl(url);
    const releaseToPlayer = () => {
      if (hlsInflight.get(url) === inflight) {
        hlsInflight.delete(url);
        inflight.controller.abort();
      }
    };
    if (media && ((!inflight.selected && inflight.drama !== 'continuation') || inflight.preferStreaming)) {
      releaseToPlayer();
      return null;
    }
    inflight.selected = true;
    return new Promise((resolve) => {
      const fallback = () => {
        clearTimeout(timer);
        releaseToPlayer();
        resolve(null);
      };
      // 首卡和慢清单确认后的两个请求，可能正在同一通道排队。响应头表明不适合小文件接管时仍立即回退。
      const timeout = media ? segmentHandoffMs(inflight, url) : FOREGROUND_HANDOFF_MS;
      const timer = setTimeout(fallback, timeout);
      if (media) inflight.onLargeResponse = fallback;
      void inflight.result.then((asset) => {
        clearTimeout(timer);
        if (!inflight.controller.signal.aborted) resolve(extract(asset));
        else resolve(null);
      });
    });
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
    vodBuffer?: HlsVodBuffer;
    onMediaCacheHit?: () => void;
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
    private abortSegment?: (notify: boolean) => void;

    override abort(): void {
      this.prefetchAborted = true;
      if (this.abortSegment) {
        this.abortSegment(true);
        return;
      }
      super.abort();
    }

    override destroy(): void {
      this.prefetchAborted = true;
      this.abortSegment?.(false);
      super.destroy();
    }

    override load(
      context: Parameters<InstanceType<HlsConfig['loader']>['load']>[0],
      config: Parameters<InstanceType<HlsConfig['loader']>['load']>[1],
      callbacks: Parameters<InstanceType<HlsConfig['loader']>['load']>[2]
    ): void {
      this.prefetchAborted = false;
      const isMediaSegment = context.responseType === 'arraybuffer' && !isLikelyHlsKeyUrl(context.url);
      // AES-128 等加密切片绝不能走 128KB 分块 progressive 流式投喂，强制 highWaterMark = Infinity 收齐整片后再解密
      const effectiveConfig =
        isMediaSegment && isEncryptedHlsFragmentContext(context) && Number.isFinite(config.highWaterMark)
          ? { ...config, highWaterMark: Infinity }
          : config;
      const startMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const wrappedCallbacks =
        onMediaLoadProgress && isMediaSegment && callbacks.onProgress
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

      // hls.js 对完整分片传 0/0，对真正的字节范围请求传非零 rangeEnd。
      const isFullRequest = !context.rangeStart && !context.rangeEnd;
      const segment = isFullRequest && context.type === 'media-fragment'
        ? options?.vodBuffer?.take(context as FragmentLoaderContext) : undefined;
      const hitPromise: Promise<{
        url: string; data: string | ArrayBuffer; bytes: number; transferMs?: number; firstByteMs?: number;
      } | null> | null = segment?.result ?? (isFullRequest
        ? lookupPrefetchedHlsResource(context.url, context.responseType)
        : null);
      if (!hitPromise) {
        super.load(context, effectiveConfig, wrappedCallbacks);
        return;
      }

      this.context = context;
      if (segment) {
        // 等待在途分片时也要让 hls.js 能测量等待、取消下载和紧急降档。
        this.stats.loading.start = startMs;
        this.abortSegment = (notify) => {
          this.abortSegment = undefined;
          segment.controller.abort();
          this.stats.aborted = true;
          if (notify) callbacks.onAbort?.(this.stats, context, null);
        };
        segment.attach(this.stats, effectiveConfig.loadPolicy?.maxLoadTimeMs, effectiveConfig.highWaterMark,
          isMediaSegment && callbacks.onProgress ? (chunk) => {
            if (!this.prefetchAborted) wrappedCallbacks.onProgress?.(this.stats, context, chunk, null);
          } : undefined);
      }
      void hitPromise.then((hit) => {
        if (this.prefetchAborted) return;
        this.abortSegment = undefined;
        if (!hit) {
          // 交给解码器的前缀不能重复投喂。发生断流时由 hls.js 重置本片再重试。
          if (segment?.delivered) {
            if (segment.timedOut) callbacks.onTimeout(this.stats, context, null);
            else callbacks.onError({ code: 502, text: 'Incomplete segment' }, context, null, this.stats);
            return;
          }
          this.stats.loading.start = 0;
          this.stats.loading.first = 0;
          this.stats.loading.end = 0;
          this.stats.loaded = this.stats.total = 0;
          super.load(context, effectiveConfig, wrappedCallbacks);
          return;
        }
        if (isMediaSegment && context.type === 'media-fragment' &&
            typeof (context as FragmentLoaderContext).frag?.sn === 'number') {
          options?.onMediaCacheHit?.();
        }
        const endMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
        const stats = this.stats;
        // 保留实际传输时间，避免 ABR 把内存交接速度误认为可用网络带宽。
        stats.loading.start = typeof hit.transferMs === 'number' ? endMs - hit.transferMs : startMs;
        stats.loading.first = typeof hit.firstByteMs === 'number' ? stats.loading.start + hit.firstByteMs : endMs;
        stats.loading.end = endMs;
        stats.loaded = hit.bytes;
        stats.total = hit.bytes;
        // 流式模式只补发尚未交接的尾部，已缓存的整片则一次交付。
        const stream = isMediaSegment && Boolean(callbacks.onProgress);
        if (stream && typeof hit.data !== 'string' && hit.data.byteLength) {
          callbacks.onProgress?.(stats, context, hit.data, null);
        }
        if (this.prefetchAborted) return;
        callbacks.onSuccess(
          { url: hit.url, data: stream ? new ArrayBuffer(0) : hit.data, code: 200 },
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
    const previous = preconnectedOrigins.get(origin);
    const now = Date.now();
    if (previous && now - previous.at < 45_000) return;
    const retire = previous ? origin : preconnectedOrigins.size >= 12 ? preconnectedOrigins.keys().next().value : undefined;
    if (retire) {
      const old = preconnectedOrigins.get(retire);
      old?.link.remove();
      old?.dns.remove();
      preconnectedOrigins.delete(retire);
    }

    const dns = document.createElement('link');
    dns.rel = 'dns-prefetch';
    dns.href = origin;
    document.head.appendChild(dns);

    const link = document.createElement('link');
    link.rel = 'preconnect';
    link.href = origin;
    link.crossOrigin = 'anonymous';
    document.head.appendChild(link);
    preconnectedOrigins.set(origin, { at: now, dns, link });
  } catch {
    // Ignore malformed URLs.
  }
}

function extractPreferredHlsVariantUrl(manifestText: string, baseUrl: string): string | null {
  if (!manifestText.includes('#EXT-X-STREAM-INF')) return null;
  const lines = manifestText.split(/\r?\n/);
  const variants: (HlsVideoLevel & { url: string })[] = [];
  let pending: HlsVideoLevel | undefined;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line.startsWith('#EXT-X-STREAM-INF')) {
      pending = parseHlsVideoLevel(line);
    } else if (pending && line && !line.startsWith('#')) {
      try { variants.push({ ...pending, url: new URL(line, baseUrl).href }); }
      catch { /* 跳过无效地址。 */ }
      pending = undefined;
    }
  }
  const best = selectBestHlsLevel(variants);
  return (best === null ? variants.find(canStartHlsLevel) : variants[best])?.url ?? null;
}

function extractFirstHlsKeyUrl(manifestText: string, baseUrl: string): string | null {
  if (!manifestText.includes('#EXT-X-KEY')) return null;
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
export async function prefetchNextEpisodeManifest(
  rawUrl?: string | null,
  options?: {
    signal?: AbortSignal;
    warmSegments?: boolean;
    preconnectOnlySegments?: boolean;
    segmentCount?: 1 | 2;
    onVodPlaylist?: () => void;
    drama?: DramaRequest;
    previousStart?: ReturnType<typeof getWarmDramaStart>;
  }
): Promise<void> {
  const signal = options?.signal;
  if (!rawUrl || typeof fetch !== 'function' || rawUrl.startsWith('file://') || signal?.aborted) return;
  // 桌面端已经将 MP4 放入本地缓存。无需再通过桥接层复制开头的 512 KiB。
  if (rawUrl.startsWith(`${DESKTOP_MEDIA_ORIGIN}/`)) return;
  preconnectStreamOrigin(rawUrl);
  const onlyManifest = options?.warmSegments === false;
  const onlyConnect = options?.preconnectOnlySegments || shouldLimitVideoPrefetch();

  try {
    if (isHlsStreamLikeUrl(rawUrl)) {
      // 缓存和在途表按资源去重。只预读过主清单的任务仍然可以升级为首片预热。
      if (options?.preconnectOnlySegments && !signal) {
        for (const request of hlsInflight.values()) {
          if (request.episode === rawUrl) request.selected = true;
        }
      }
      const master = await fetchAndCacheHlsAsset(rawUrl, 'text', rawUrl, signal);
      // 弱网让前台播放器按带宽选档，避免先取一份不会播放的高码率子清单。
      if (!master?.text || signal?.aborted || onlyManifest || shouldLimitVideoPrefetch()) return;
      const variant = extractPreferredHlsVariantUrl(master.text, master.finalUrl);
      // 无可用视频档时，不能把主清单里的子清单地址当作视频分片预取。
      if (!variant && master.text.includes('#EXT-X-STREAM-INF')) return;
      if (variant) preconnectStreamOrigin(variant);
      const media = variant ? await fetchAndCacheHlsAsset(variant, 'text', rawUrl, signal) : master;
      if (!media?.text || media.rolling || signal?.aborted) return;
      options?.onVodPlaylist?.();
      const key = extractFirstHlsKeyUrl(media.text, media.finalUrl);
      const segments = extractFirstHlsSegmentUrls(media.text, media.finalUrl, options?.segmentCount);
      if (key) preconnectStreamOrigin(key);
      for (const url of segments) preconnectStreamOrigin(url);

      const targets = new Set<string>();
      if (key && !shouldLimitVideoPrefetch()) targets.add(key);
      // BYTERANGE 清单可能指向同一个数 GB 的文件，不能当普通切片全文下载。
      if (!onlyConnect && !/^#EXT-X-BYTERANGE:/im.test(media.text)) {
        const init = media.text.match(/^#EXT-X-MAP:([^\r\n]+)/im)?.[1];
        const uri = init?.match(/URI="([^"]+)"/i)?.[1];
        if (init && uri && !/BYTERANGE=/i.test(init)) targets.add(new URL(uri, media.finalUrl).href);
        for (const url of segments) targets.add(url);
      }
      await Promise.all(Array.from(targets, (target) =>
        fetchAndCacheHlsAsset(target, 'buffer', rawUrl, signal, media, options?.previousStart, options?.drama)));
      return;
    }
    if (!isMp4StreamLikeUrl(rawUrl) || onlyManifest || onlyConnect) return;
    if ((prefetchedMp4Urls.get(rawUrl) ?? 0) > Date.now()) return;
    if (prefetchedMp4Urls.size >= MAX_PREFETCH_CACHE) {
      const oldest = prefetchedMp4Urls.keys().next().value;
      if (oldest) prefetchedMp4Urls.delete(oldest);
    }
    prefetchedMp4Urls.set(rawUrl, Date.now() + HLS_RAM_CACHE_TTL_MS);
    const controller = new AbortController();
    const cancel = () => controller.abort();
    signal?.addEventListener('abort', cancel, { once: true });
    const timer = setTimeout(cancel, PREFETCH_TIMEOUT_MS);
    try {
      const resp = await fetch(rawUrl, {
        method: 'GET',
        headers: { Range: `bytes=0-${MP4_PREFETCH_RANGE_BYTES}` },
        credentials: 'omit',
        signal: controller.signal,
      });
      if (resp.status !== 206 || !await readBoundedBuffer(resp, MP4_PREFETCH_RANGE_BYTES + 1)) {
        // 忽略 Range 的服务端会返回整部影片。
        controller.abort();
        prefetchedMp4Urls.delete(rawUrl);
      }
    } catch {
      prefetchedMp4Urls.delete(rawUrl);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
    }
  } catch {
    // 预热不干扰前台播放。
  }
}

export function clearPrefetchCacheForTest(): void {
  for (const { link, dns } of preconnectedOrigins.values()) {
    link.remove();
    dns.remove();
  }
  preconnectedOrigins.clear();
  prefetchedMp4Urls.clear();
  proxyPreferredHosts.clear();
  proxyPreferredHydrated = false;
  for (const pending of hlsInflight.values()) pending.controller.abort();
  hlsInflight.clear();
  hlsRamCache.clear();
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
  columns: 3 | 4 | 5;
  batchCount: 4 | 5 | 6;
  gap: number;
  cellWidth: number;
  posterWidth: number;
  posterHeight: number;
}

/**
 * 根据「猜你喜欢」内层网格可用宽度计算多列卡片尺寸。
 * 手机端恒定 3 列 × 2 行（每批 6 部，单卡精简内边距 4px + 边框 1px 共 10px），
 * 平板 4 列、桌面大屏 5 列，严格保证列宽总和不超过 gridWidth、海报永不裁边。
 */
export function computeVideoSuggestionLayout(gridWidth: number): VideoSuggestionLayoutMetrics {
  const safeWidth = Number.isFinite(gridWidth) && gridWidth > 0 ? gridWidth : 320;
  const isWide = safeWidth >= 480;
  const columns: 3 | 4 | 5 = safeWidth >= 820 ? 5 : isWide ? 4 : 3;
  const batchCount: 4 | 5 | 6 = columns === 5 ? 5 : columns === 4 ? 4 : 6;
  const gap = isWide ? 10 : 8;
  const cardInset = isWide ? 14 : 10;
  const cellWidth = Math.max(76, Math.floor((safeWidth - gap * (columns - 1)) / columns));
  const posterWidth = Math.max(60, cellWidth - cardInset);
  const posterHeight = Math.round(posterWidth * 1.35);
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
  variant: 'initial' | 'local' | 'buffering';
  tone: 'emerald' | 'amber';
  title: string;
  subtitle: string | null;
}

export function isLocalVideoFile(uri?: string): boolean {
  return !!uri && /^(?:file|content|asset|android\.resource):\//i.test(uri);
}

/** 播中网络波动显示轻态缓冲胶囊的防抖阈值（ms），过滤常规切片无缝切换，避免一闪一闪 */
export const VIDEO_BUFFERING_DEBOUNCE_MS = 260;

/** 跳播时原生端会立即停止出帧，缓冲文案则会延后显示。两者之间仍然是等待，不是暂停。 */
export function isPlaybackPaused(
  controls?: Pick<VideoPlayerDisplayControls, 'ready' | 'playing' | 'waitingForData' | 'buffering'> | null,
): boolean {
  return Boolean(controls?.ready && !controls.playing && !controls.waitingForData && !controls.buffering);
}

/** 本地文件只显示一行提示，播放中的缓冲仅显示底边流光。 */
export function resolveVideoLoadingPresentation(params: {
  isError: boolean;
  isLoading: boolean;
  hasFirstFrame: boolean;
  autoPlay: boolean;
  buffering: boolean;
  checkingHd?: boolean;
  useProxy?: boolean;
  isLive?: boolean;
  isLocal?: boolean;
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
    if (params.isLocal && !params.isLive) {
      return { visible: true, variant: 'local', tone: 'emerald', title: '正在打开本地视频', subtitle: null };
    }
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
