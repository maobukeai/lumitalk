import type HlsType from 'hls.js';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, radius, resolveTouchHitSlop, spacing, typography } from '../../theme/tokens';
import { classifyVideoDimensions, HD_QUALITY_ERROR, selectBestHlsLevel, selectHdHlsLevels } from '../../infrastructure/video/videoResolution';
import type { VideoFrameResolution, VideoPlayerProps } from './videoPlayerTypes';
import { isVideoSpace, videoKeyTarget } from './videoKeyboard';
import { declaredBitrate, selectedQualityChoice, webQualityChoices, type VideoQualityInfo } from './videoQuality';
import { VideoLoadingOverlay } from './VideoLoadingOverlay';
import { HlsVodBuffer } from './hlsVodBuffer';
import { canEnhanceVideo, useAnimeUpscale, useVideoEnhancement } from './useVideoEnhancement';
import { loadMediaRenderer } from '../../platform/loadMediaRenderer';
import { hasWebPlaybackHeadroom, isFastOpeningSegment } from './playbackStandby';
import { isLocalDramaFile, takeLocalDramaVideo } from './localVideoStandby';
import {
  buildHlsTuningConfig,
  DRAMA_PREVIEW_MS,
  dramaStartBufferSeconds,
  buildLocalStreamProxyUrl,
  canProxyStreamOnLocalWeb,
  canUseHlsMediaSource,
  createPrefetchAwareHlsLoader,
  forgetProxyPreferredHost,
  getCachedHlsConstructor,
  isEncryptedHlsLevelDetails,
  MAX_HLS_MEDIA_RECOVERIES,
  NEXT_EPISODE_PREFETCH_RATIO,
  planHlsNetworkRecovery,
  preconnectStreamOrigin,
  prefetchNextEpisodeManifest,
  preloadHlsModule,
  rememberDramaTransfer,
  rememberProxyPreferredHost,
  resolveVideoLoadingPresentation,
  resolveWebPlaybackStart,
  resolveWebPrefetchUrl,
  shouldDisableProgressiveForHlsError,
  shouldLimitVideoPrefetch,
  shouldPreferProxyForUrl,
  shouldShowAmbientPoster,
  shouldSwitchSlowDirectToProxy,
  SLOW_DIRECT_STALL_MS,
  VIDEO_BUFFERING_DEBOUNCE_MS,
} from './videoPlaybackTuning';

export type { VideoPlayerDisplayControls, VideoPlayerProps } from './videoPlayerTypes';

type VideoElement = HTMLVideoElement & {
  webkitSupportsFullscreen?: boolean;
  webkitEnterFullscreen?: () => void;
  webkitPresentationMode?: 'inline' | 'fullscreen' | 'picture-in-picture';
  webkitSupportsPresentationMode?: (mode: 'picture-in-picture') => boolean;
  webkitSetPresentationMode?: (mode: 'inline' | 'picture-in-picture') => void;
};

const PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2, 3] as const;
const PROGRESS_THROTTLE_MS = 3000;
const SNAPSHOT_THROTTLE_MS = 1000;
const OUTRO_MIN_DURATION_SEC = 90;
const OUTRO_COUNTDOWN_START_SEC = 3;

function isHlsStream(url: string, type: 'hls' | 'progressive'): boolean {
  return type === 'hls' || /\.m3u8(?:\?|$)/i.test(url);
}

function normalizeRate(rate?: number): number {
  if (typeof rate === 'number' && Number.isFinite(rate) && rate >= 0.5 && rate <= 4) {
    return rate;
  }
  return 1;
}

function formatRateLabel(rate: number): string {
  return Number.isInteger(rate) ? `${rate.toFixed(1)}x` : `${rate}x`;
}

function getNextRate(current: number): number {
  const idx = PLAYBACK_RATES.findIndex((item) => Math.abs(item - current) < 0.01);
  if (idx < 0) return 1;
  return PLAYBACK_RATES[(idx + 1) % PLAYBACK_RATES.length] ?? 1;
}

function formatClock(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function VideoPlayer(props: VideoPlayerProps) {
  return <WebPlaybackSession key={`${props.type}:${props.mediaUrl}:${props.enforceHd === true}`} {...props} />;
}

/** 在 layout 阶段把已准备的本地节点交给原播放逻辑。没有命中时按正常流程加载。 */
function LocalDramaSurface({ url, videoRef, title, style, poster }: {
  url: string;
  videoRef: { current: VideoElement | null };
  title: string;
  style: CSSProperties;
  poster?: string | null;
}) {
  const container = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const host = container.current;
    if (!host) return;
    const video = takeLocalDramaVideo(url) ?? document.createElement('video');
    if (!video.crossOrigin) video.crossOrigin = 'anonymous';
    video.tabIndex = 0;
    video.playsInline = true;
    video.preload = 'auto';
    videoRef.current = video;
    host.appendChild(video);
    return () => {
      videoRef.current = null;
      video.remove();
    };
  }, [url, videoRef]);
  useLayoutEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.setAttribute('aria-label', title);
    if (poster) video.poster = poster;
    else video.removeAttribute('poster');
    Object.assign(video.style, style);
  }, [title, style, poster, videoRef]);
  return <div ref={container} style={{ display: 'contents' }} />;
}

function WebPlaybackSession({
  mediaUrl,
  enforceHd = false,
  qualityPreference = 'auto',
  onQualityFallback,
  type,
  title,
  posterUrl,
  isLive = false,
  autoPlay = false,
  initialPositionSec,
  initialMuted = false,
  initialVolume = 1,
  playbackRate,
  skipIntroSec = 0,
  skipOutroSec = 0,
  aspectMode,
  showToolbar = true,
  integratedControls = false,
  hasPrevEpisode = false,
  hasNextEpisode = false,
  shortDrama = false,
  deferFeedback = false,
  nextEpisodeUrl = null,
  onPrevEpisode,
  onNextEpisode,
  onPlaybackRateChange,
  onDisplayControlsChange,
  onTimeSnapshot,
  onProgress,
  onEnded,
  onSwitchLine,
  hasAlternateLines = false,
}: VideoPlayerProps) {
  const isHls = isHlsStream(mediaUrl, type);
  const localBlob = mediaUrl.startsWith('blob:');
  const canProxy = !localBlob && canProxyStreamOnLocalWeb(mediaUrl);
  const videoRef = useRef<VideoElement | null>(null);
  const stageRef = useRef<HTMLElement | null>(null);

  const [useProxy, setUseProxy] = useState(() => canProxy && shouldPreferProxyForUrl(mediaUrl));
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [hasFirstFrame, setHasFirstFrame] = useState(false);
  const [hasHeadroom, setHasHeadroom] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(initialMuted);
  const [volume, setVolumeState] = useState(() => Number.isFinite(initialVolume)
    ? Math.min(1, Math.max(0, initialVolume)) : 1);
  const initialAudio = useRef({ muted, volume });
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [usingHlsJs, setUsingHlsJs] = useState(false);
  const [preferNative, setPreferNative] = useState(false);
  const [disableProgressive, setDisableProgressive] = useState(false);
  const [localRate, setLocalRate] = useState<number>(() => normalizeRate(playbackRate));
  const [localAspectMode, setLocalAspectMode] = useState<'contain' | 'cover'>(
    () => aspectMode ?? 'contain',
  );
  const [pipActive, setPipActive] = useState(false);
  const [resolution, setResolution] = useState<VideoFrameResolution>();
  const [qualityInfo, setQualityInfo] = useState<VideoQualityInfo>();
  const [enhance] = useVideoEnhancement();
  const [anime] = useAnimeUpscale();
  const [enhancementStatus, setEnhancementStatus] = useState('');
  const [preserveRange, setPreserveRange] = useState(false);
  const preferenceRef = useRef(qualityPreference);
  const fallbackRef = useRef(onQualityFallback);
  fallbackRef.current = onQualityFallback;
  const applyQualityRef = useRef<(() => void) | null>(null);
  // Switching levels must not recreate the video element, HLS loader or playback session.
  useEffect(() => {
    preferenceRef.current = qualityPreference;
    applyQualityRef.current?.();
  }, [qualityPreference]);
  const [introToastText, setIntroToastText] = useState<string | null>(null);
  const [outroCountdownSec, setOutroCountdownSec] = useState<number | null>(null);
  const [outroCancelled, setOutroCancelled] = useState(false);
  const outroCountdownActive = outroCountdownSec !== null && outroCountdownSec > 0;

  const onProgressRef = useRef(onProgress);
  const onTimeSnapshotRef = useRef(onTimeSnapshot);
  const onEndedRef = useRef(onEnded);
  const onNextEpisodeRef = useRef(onNextEpisode);
  const onPlaybackRateChangeRef = useRef(onPlaybackRateChange);
  const autoPlayRef = useRef(autoPlay);
  const isLiveRef = useRef(isLive);
  const initialPositionRef = useRef(initialPositionSec);
  const skipIntroSecRef = useRef(skipIntroSec);
  const skipOutroSecRef = useRef(skipOutroSec);
  const hasNextEpisodeRef = useRef(hasNextEpisode);
  const nextEpisodeUrlRef = useRef(nextEpisodeUrl);
  const hasPrefetchedNextRef = useRef(false);
  const outroCancelledRef = useRef(outroCancelled);
  const rateRef = useRef(localRate);

  const hasSeekedInitialRef = useRef(false);
  const hasAutoSkippedOutroRef = useRef(false);
  const outroCountdownActiveRef = useRef(false);
  const hasTriedSlowProxyRef = useRef(false);
  const slowSwitchFromDirectRef = useRef(false);
  const hasTriedProxyFallbackRef = useRef(false);
  const hasTriedDirectFallbackRef = useRef(false);
  const lastSilentRebuildAtRef = useRef(0);
  const lastProgressSentAtRef = useRef(0);
  const lastSnapshotSentAtRef = useRef(0);
  const lastKnownTimeRef = useRef(0);
  const lastKnownDurationRef = useRef(0);

  onProgressRef.current = onProgress;
  onTimeSnapshotRef.current = onTimeSnapshot;
  onEndedRef.current = onEnded;
  onNextEpisodeRef.current = onNextEpisode;
  onPlaybackRateChangeRef.current = onPlaybackRateChange;
  autoPlayRef.current = autoPlay;
  isLiveRef.current = isLive;
  initialPositionRef.current = initialPositionSec;
  skipIntroSecRef.current = skipIntroSec;
  skipOutroSecRef.current = skipOutroSec;
  hasNextEpisodeRef.current = hasNextEpisode;
  nextEpisodeUrlRef.current = nextEpisodeUrl;
  outroCancelledRef.current = outroCancelled;
  rateRef.current = localRate;

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = initialAudio.current.muted;
    video.volume = initialAudio.current.volume;
    const syncAudio = () => {
      setMuted(video.muted);
      setVolumeState(video.volume);
    };
    syncAudio();
    video.addEventListener('volumechange', syncAudio);
    return () => video.removeEventListener('volumechange', syncAudio);
  }, []);

  useEffect(() => {
    if (typeof playbackRate === 'number' && Number.isFinite(playbackRate) && playbackRate > 0) {
      setLocalRate(normalizeRate(playbackRate));
    }
  }, [playbackRate]);

  useEffect(() => {
    if (aspectMode === 'contain' || aspectMode === 'cover') {
      setLocalAspectMode(aspectMode);
    }
  }, [aspectMode]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || isLive) return;
    try {
      video.defaultPlaybackRate = localRate;
      video.playbackRate = localRate;
    } catch {
      // ignore unsupported rate assignment before metadata
    }
  }, [localRate, isLive]);

  useEffect(() => {
    if (!introToastText) return;
    const timer = setTimeout(() => {
      setIntroToastText(null);
    }, 3000);
    return () => clearTimeout(timer);
  }, [introToastText]);

  const triggerOutroAdvance = useCallback(() => {
    if (hasAutoSkippedOutroRef.current) return;
    hasAutoSkippedOutroRef.current = true;
    outroCountdownActiveRef.current = false;
    setOutroCountdownSec(null);

    const video = videoRef.current;
    const finalDur =
      video && Number.isFinite(video.duration) && video.duration > 0
        ? video.duration
        : lastKnownDurationRef.current;
    if (finalDur > 0) {
      lastKnownTimeRef.current = finalDur;
      onProgressRef.current?.(finalDur, finalDur);
    }
    if (onNextEpisodeRef.current) {
      onNextEpisodeRef.current();
    } else {
      onEndedRef.current?.();
    }
  }, []);

  useEffect(() => {
    if (outroCountdownSec === null) return;
    if (outroCountdownSec <= 0) {
      triggerOutroAdvance();
      return;
    }
    const timer = setTimeout(() => {
      setOutroCountdownSec((prev) => (prev === null ? null : prev - 1));
    }, 1000);
    return () => clearTimeout(timer);
  }, [outroCountdownSec, triggerOutroAdvance]);

  useEffect(() => {
    if (skipOutroSec <= 0 || isLive || !hasNextEpisode) {
      outroCountdownActiveRef.current = false;
      setOutroCountdownSec(null);
    }
  }, [skipOutroSec, isLive, hasNextEpisode]);

  const emitProgress = useCallback((force: boolean, overridePos?: number, overrideDur?: number) => {
    const video = videoRef.current;
    const rawPos =
      typeof overridePos === 'number'
        ? overridePos
        : video && Number.isFinite(video.currentTime)
          ? video.currentTime
          : lastKnownTimeRef.current;
    const rawDur =
      typeof overrideDur === 'number'
        ? overrideDur
        : video && Number.isFinite(video.duration) && video.duration > 0
          ? video.duration
          : lastKnownDurationRef.current;

    if (!Number.isFinite(rawPos) || rawPos < 0) return;
    const safeDur = Number.isFinite(rawDur) && rawDur > 0 ? rawDur : 0;

    lastKnownTimeRef.current = rawPos;
    if (safeDur > 0) lastKnownDurationRef.current = safeDur;

    const now = Date.now();
    if (force || now - lastSnapshotSentAtRef.current >= SNAPSHOT_THROTTLE_MS) {
      lastSnapshotSentAtRef.current = now;
      onTimeSnapshotRef.current?.(rawPos, safeDur);
    }

    if (!force && now - lastProgressSentAtRef.current < PROGRESS_THROTTLE_MS) {
      return;
    }
    if (!force && rawPos <= 0) return;

    lastProgressSentAtRef.current = now;
    onProgressRef.current?.(rawPos, safeDur);
  }, []);

  const activeUrl = useProxy && canProxy ? buildLocalStreamProxyUrl(mediaUrl, isHls) : mediaUrl;
  // The desktop file protocol grants anonymous access on both 200 and 206 responses.
  const useAnonymousCors = useProxy || usingHlsJs || isLocalDramaFile(activeUrl);
  const ready = status === 'ready';
  useEffect(() => {
    const video = videoRef.current;
    if (!enhance || !integratedControls || !video || !ready || !hasFirstFrame || !canEnhanceVideo()) {
      setEnhancementStatus('');
      return;
    }
    const original = pipActive ? '画中画使用原画' : isLive ? '直播使用原画' :
      preserveRange ? '保留原始色彩或高帧率' : localRate > 1.25 ? '当前倍速使用原画' :
        buffering ? '缓冲结束后按需增强' : '';
    setEnhancementStatus(original);
    if (original) return;
    let cancelled = false;
    let dispose: (() => void) | undefined;
    const timer = setTimeout(() => {
      void Promise.all([import('./videoDetailRenderer.web'), loadMediaRenderer()]).then(([{ enhancePlayback }, { detailRenderer }]) => {
        if (!cancelled && videoRef.current === video) {
          dispose = enhancePlayback(video, localAspectMode, anime, setEnhancementStatus, detailRenderer);
        }
      }).catch(() => {
        if (!cancelled) setEnhancementStatus('原画 · 增强模块加载失败');
      });
    }, DRAMA_PREVIEW_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      dispose?.();
    };
  }, [activeUrl, attempt, enhance, anime, integratedControls, ready, hasFirstFrame, pipActive, isLive,
    preserveRange, buffering, localRate, localAspectMode]);
  const showAmbientPoster = !deferFeedback && !(shortDrama && ready && localAspectMode === 'cover') &&
    shouldShowAmbientPoster({ posterUrl, ready, resolution });

  useEffect(() => {
    hasPrefetchedNextRef.current = false;
    if (!localBlob) preconnectStreamOrigin(mediaUrl);
  }, [mediaUrl, localBlob]);

  const videoStyle = useMemo<CSSProperties>(
    () => ({
      position: 'relative',
      zIndex: 1,
      width: '100%',
      height: '100%',
      display: 'block',
      visibility: enforceHd && status !== 'ready' ? 'hidden' : 'visible',
      backgroundColor: showAmbientPoster ? 'transparent' : '#0B1014',
      objectFit: localAspectMode,
    }),
    [localAspectMode, enforceHd, status, showAmbientPoster],
  );

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    let cancelled = false;
    let hlsInstance: HlsType | null = null;
    let vodBuffer: HlsVodBuffer | undefined;
    let expandBuffer: ReturnType<typeof setTimeout> | undefined;
    let hasSpareBuffer = false;
    let openingSegmentReady = false;
    let refreshController: AbortController | undefined;
    let networkRecoveries = 0;
    let manifestRecoveries = 0;
    let mediaRecoveries = 0;
    let networkRecoveryTimer: ReturnType<typeof setTimeout> | null = null;
    let failed = false;
    let qualityRejected = false;
    let qualityVerified = false;
    let qualityTimeout: ReturnType<typeof setTimeout> | null = null;
    let bufferingTimer: ReturnType<typeof setTimeout> | null = null;
    let slowDirectStallTimer: ReturnType<typeof setTimeout> | null = null;
    let firstFrameSeen = false;
    let firstFragLoadedBytes = 0;
    let switchingSlowRoute = false;
    let autoplayAttempted = false;

    const clearNetworkRecoveryTimer = () => {
      if (networkRecoveryTimer !== null) {
        clearTimeout(networkRecoveryTimer);
        networkRecoveryTimer = null;
      }
    };

    const snapshotPositionForRecovery = () => {
      if (isLiveRef.current) return;
      const cur = Number.isFinite(video.currentTime) && video.currentTime > 0
        ? video.currentTime
        : lastKnownTimeRef.current;
      if (cur > 1) {
        lastKnownTimeRef.current = cur;
        initialPositionRef.current = cur;
        hasSeekedInitialRef.current = false;
      }
    };

    const clearSlowDirectStallTimer = () => {
      if (slowDirectStallTimer !== null) {
        clearTimeout(slowDirectStallTimer);
        slowDirectStallTimer = null;
      }
    };

    const switchSlowDirectToProxy = () => {
      if (cancelled || failed || switchingSlowRoute || firstFrameSeen || useProxy || !canProxy) return;
      if (hasTriedSlowProxyRef.current) return;
      switchingSlowRoute = true;
      hasTriedSlowProxyRef.current = true;
      slowSwitchFromDirectRef.current = true;
      clearSlowDirectStallTimer();
      rememberProxyPreferredHost(mediaUrl);
      if (hlsInstance) {
        try {
          hlsInstance.destroy();
        } catch {
          // ignore destroy error
        }
        hlsInstance = null;
      }
      setUseProxy(true);
    };

    const clearBufferingIndicator = () => {
      if (bufferingTimer !== null) {
        clearTimeout(bufferingTimer);
        bufferingTimer = null;
      }
      if (!cancelled) setBuffering(false);
    };

    const scheduleBufferingIndicator = () => {
      if (cancelled || failed || video.paused || bufferingTimer !== null) return;
      bufferingTimer = setTimeout(() => {
        bufferingTimer = null;
        if (!cancelled && !failed && !video.paused && video.readyState < video.HAVE_FUTURE_DATA) {
          setBuffering(true);
        }
      }, VIDEO_BUFFERING_DEBOUNCE_MS);
    };

    hasSeekedInitialRef.current = false;
    setStatus('loading');
    setHasFirstFrame(false);
    setHasHeadroom(false);
    setBuffering(false);
    setPlaying(false);
    setErrorMessage(null);
    setResolution(undefined);
    setQualityInfo(undefined);
    setPreserveRange(false);

    const failPlayback = (message: string) => {
      failed = true;
      clearNetworkRecoveryTimer();
      vodBuffer?.clear();
      if (qualityTimeout !== null) clearTimeout(qualityTimeout);
      clearBufferingIndicator();
      video.pause();
      setStatus('error');
      setErrorMessage(message);
    };

    const confirmHd = (requireDimensions = false) => {
      if (failed) return false;
      if (!enforceHd) return true;
      if (qualityRejected) return false;
      const quality = classifyVideoDimensions(video.videoWidth, video.videoHeight);
      if (quality === 'hd') {
        qualityVerified = true;
        return true;
      }
      if (quality === 'sd' || requireDimensions) {
        qualityRejected = true;
        video.pause();
        hlsInstance?.stopLoad();
        failPlayback(quality === 'sd' ? HD_QUALITY_ERROR : '暂未取得可验证的画质，请切换线路或重试。');
      }
      return false;
    };
    qualityTimeout = enforceHd ? setTimeout(() => {
      if (!cancelled && !qualityVerified) confirmHd(true);
    }, 25_000) : null;

    const initialTarget = (duration?: number) => resolveWebPlaybackStart(
      lastKnownTimeRef.current > 0 || lastKnownDurationRef.current > 0
        ? lastKnownTimeRef.current : initialPositionRef.current,
      skipIntroSecRef.current,
      duration
    );

    const applyInitialSeekAndRate = () => {
      if (cancelled) return;
      if (!isLiveRef.current) {
        try {
          video.playbackRate = rateRef.current;
        } catch {
          // ignore
        }
      }
      if (!hasSeekedInitialRef.current && !isLiveRef.current) {
        const duration = video.duration;
        if (Number.isFinite(duration) && duration > 0) {
          const { seconds, skippedIntro } = initialTarget(duration);
          if (seconds > 0) {
            try {
              if (Math.abs(video.currentTime - seconds) > 0.1) video.currentTime = seconds;
              if (skippedIntro) setIntroToastText(`已自动跳过片头 ${formatClock(seconds)}`);
            } catch {
              // Some streams cannot seek until more metadata is available.
            }
          }
          hasSeekedInitialRef.current = true;
        }
      }
      setStatus((prev) => (prev === 'error' ? prev : 'ready'));
      if (!isLiveRef.current && Number.isFinite(video.duration) && video.duration > 0) {
        onTimeSnapshotRef.current?.(video.currentTime, video.duration);
      }
    };

    const recordResolution = () => {
      const { videoWidth: width, videoHeight: height } = video;
      if (width <= 0 || height <= 0) return;
      setResolution((current) => current?.width === width && current.height === height ? current : { width, height });
    };

    const tryAutoplay = () => {
      if (!autoPlayRef.current || autoplayAttempted || video.readyState < video.HAVE_CURRENT_DATA) return;
      autoplayAttempted = true;
      if (video.paused) void video.play().catch(() => {});
    };

    const handleLoadedMetadata = () => {
      if (!cancelled && confirmHd()) {
        if (useProxy) rememberProxyPreferredHost(mediaUrl);
        recordResolution();
        applyInitialSeekAndRate();
      }
    };

    const handleLoadedData = () => {
      if (cancelled || !confirmHd()) return;
      firstFrameSeen = true;
      slowSwitchFromDirectRef.current = false;
      clearSlowDirectStallTimer();
      setHasFirstFrame(true);
      clearBufferingIndicator();
      if (!hasSeekedInitialRef.current) {
        applyInitialSeekAndRate();
      } else {
        setStatus((prev) => (prev === 'error' ? prev : 'ready'));
      }
      recordResolution();
      tryAutoplay();
    };

    const handleCanPlay = () => {
      if (cancelled || !confirmHd()) return;
      if (video.readyState >= video.HAVE_CURRENT_DATA) {
        firstFrameSeen = true;
        slowSwitchFromDirectRef.current = false;
        clearSlowDirectStallTimer();
        setHasFirstFrame(true);
      }
      clearBufferingIndicator();
      if (!hasSeekedInitialRef.current) {
        applyInitialSeekAndRate();
      } else {
        setStatus((prev) => (prev === 'error' ? prev : 'ready'));
      }
      recordResolution();
      tryAutoplay();
    };

    const handleResize = () => {
      if (cancelled || !confirmHd()) return;
      recordResolution();
      if (enforceHd) applyInitialSeekAndRate();
      tryAutoplay();
    };

    const handlePlay = () => {
      if (!cancelled && !failed) setPlaying(!video.paused);
    };

    const handlePlaying = () => {
      if (cancelled || failed) return;
      firstFrameSeen = true;
      networkRecoveries = 0;
      manifestRecoveries = 0;
      mediaRecoveries = 0;
      clearNetworkRecoveryTimer();
      slowSwitchFromDirectRef.current = false;
      clearSlowDirectStallTimer();
      setHasFirstFrame(true);
      clearBufferingIndicator();
      setPlaying(!video.paused);
      if (shortDrama) checkBuffer();
    };

    // 只计算播放点所在的连续区间。拖动之后，其他位置的缓存不能用于当前播放。
    const checkBuffer = () => {
      if (cancelled || isLive || (isHls && !hlsInstance)) return;
      let canWarm = false;
      if (firstFrameSeen && !failed && !video.seeking && !document.hidden && !shouldLimitVideoPrefetch()) {
        canWarm = hasWebPlaybackHeadroom(video, hasSpareBuffer, shortDrama, openingSegmentReady);
      }
      if (hasSpareBuffer === canWarm) return;
      hasSpareBuffer = canWarm;
      setHasHeadroom(canWarm);
      if (!canWarm && refreshController) {
        refreshController.abort();
        refreshController = undefined;
        hasPrefetchedNextRef.current = false;
      }
    };

    const handleWaiting = () => {
      if (cancelled || failed || video.paused) return;
      checkBuffer();
      scheduleBufferingIndicator();
    };

    const handleSeeked = () => {
      if (cancelled || failed || isLiveRef.current || (enforceHd && !qualityVerified) || qualityRejected) return;
      emitProgress(true);
    };

    const handleDurationChange = () => {
      if (cancelled || failed || isLiveRef.current || !hasSeekedInitialRef.current || !Number.isFinite(video.duration)) return;
      onTimeSnapshotRef.current?.(video.currentTime, video.duration);
    };

    const handleTimeUpdate = () => {
      if (cancelled || failed || (enforceHd && !qualityVerified) || qualityRejected || hasAutoSkippedOutroRef.current) return;
      if (video.readyState >= video.HAVE_CURRENT_DATA) {
        setHasFirstFrame(true);
        clearBufferingIndicator();
      }
      emitProgress(false);
      checkBuffer();

      const duration = video.duration;
      const current = video.currentTime;
      const outroSec = skipOutroSecRef.current;

      if (
        hasSpareBuffer &&
        !video.paused &&
        !hasPrefetchedNextRef.current &&
        hasNextEpisodeRef.current &&
        nextEpisodeUrlRef.current &&
        Number.isFinite(duration) &&
        duration > 180 &&
        Number.isFinite(current) &&
        (duration - current - outroSec) / Math.max(0.25, video.playbackRate) <= 90 &&
        current / duration >= NEXT_EPISODE_PREFETCH_RATIO
      ) {
        hasPrefetchedNextRef.current = true;
        const nextForPrefetch = resolveWebPrefetchUrl(nextEpisodeUrlRef.current, useProxy);
        refreshController = new AbortController();
        void prefetchNextEpisodeManifest(nextForPrefetch, { signal: refreshController.signal });
      }

      if (
        !isLiveRef.current &&
        !video.paused &&
        outroSec > 0 &&
        hasNextEpisodeRef.current &&
        !outroCancelledRef.current &&
        Number.isFinite(duration) &&
        duration > OUTRO_MIN_DURATION_SEC &&
        Number.isFinite(current)
      ) {
        const remaining = duration - current;
        if (remaining <= outroSec && remaining > 0.8) {
          if (!outroCountdownActiveRef.current) {
            outroCountdownActiveRef.current = true;
            setOutroCountdownSec(OUTRO_COUNTDOWN_START_SEC);
          }
        } else if (outroCountdownActiveRef.current && remaining > outroSec + 2) {
          // User manually scrubbed backwards out of the outro window
          outroCountdownActiveRef.current = false;
          setOutroCountdownSec(null);
        }
      }
    };

    const handlePause = () => {
      clearBufferingIndicator();
      if (!cancelled) setPlaying(false);
      if (cancelled || (enforceHd && !qualityVerified) || qualityRejected || hasAutoSkippedOutroRef.current) return;
      if (outroCountdownActiveRef.current) {
        outroCountdownActiveRef.current = false;
        setOutroCountdownSec(null);
      }
      if (video.currentTime > 0) {
        emitProgress(true);
      }
    };

    const handleEnded = () => {
      clearBufferingIndicator();
      if (!cancelled) setPlaying(false);
      if (cancelled || (enforceHd && !qualityVerified) || qualityRejected || hasAutoSkippedOutroRef.current) return;
      outroCountdownActiveRef.current = false;
      setOutroCountdownSec(null);
      const finalDur =
        Number.isFinite(video.duration) && video.duration > 0
          ? video.duration
          : lastKnownDurationRef.current;
      const finalPos = finalDur > 0 ? finalDur : video.currentTime;
      emitProgress(true, finalPos, finalDur);
      onEndedRef.current?.();
    };

    const handleNativeVideoError = () => {
      if (cancelled || failed || hlsInstance || qualityRejected) return;
      if (!useProxy && canProxy) {
        rememberProxyPreferredHost(mediaUrl);
        setUseProxy(true);
        return;
      }
      if (useProxy) forgetProxyPreferredHost(mediaUrl);
      failPlayback('视频暂时无法播放，请重试或切换其他线路。');
    };

    const handleEnterPip = () => {
      if (!cancelled) setPipActive(true);
    };

    const handleLeavePip = () => {
      if (!cancelled) setPipActive(false);
    };

    const handleWebKitPresentationModeChange = () => {
      if (!cancelled) setPipActive(video.webkitPresentationMode === 'picture-in-picture');
    };

    const handleRateChange = () => {
      if (cancelled || isLiveRef.current || video.readyState < video.HAVE_METADATA) return;
      const nextRate = normalizeRate(video.playbackRate);
      vodBuffer?.setRate(nextRate);
      checkBuffer();
      if (video.playbackRate === rateRef.current) return;
      setLocalRate(nextRate);
      onPlaybackRateChangeRef.current?.(nextRate);
    };

    video.addEventListener('loadedmetadata', handleLoadedMetadata);
    video.addEventListener('loadeddata', handleLoadedData);
    video.addEventListener('canplay', handleCanPlay);
    video.addEventListener('resize', handleResize);
    video.addEventListener('timeupdate', handleTimeUpdate);
    video.addEventListener('progress', checkBuffer);
    video.addEventListener('seeking', checkBuffer);
    document.addEventListener('visibilitychange', checkBuffer);
    video.addEventListener('play', handlePlay);
    video.addEventListener('playing', handlePlaying);
    video.addEventListener('waiting', handleWaiting);
    video.addEventListener('stalled', handleWaiting);
    video.addEventListener('seeked', handleSeeked);
    video.addEventListener('durationchange', handleDurationChange);
    video.addEventListener('pause', handlePause);
    video.addEventListener('ended', handleEnded);
    video.addEventListener('error', handleNativeVideoError);
    video.addEventListener('ratechange', handleRateChange);
    video.addEventListener('enterpictureinpicture', handleEnterPip);
    video.addEventListener('leavepictureinpicture', handleLeavePip);
    video.addEventListener('webkitpresentationmodechanged', handleWebKitPresentationModeChange);

    const setupPlayback = async () => {
      if (!isHls) {
        setUsingHlsJs(false);
        if (shortDrama && isLocalDramaFile(activeUrl) && !video.error && video.getAttribute('src') === activeUrl) {
          // 预载事件可能早于订阅，按就绪阶段补齐，不能重新 load 抹去已解码的第一帧。
          if (video.readyState >= video.HAVE_METADATA) handleLoadedMetadata();
          if (video.readyState >= video.HAVE_CURRENT_DATA) handleLoadedData();
          return;
        }
        video.src = activeUrl;
        video.load();
        return;
      }

      const supportsNativeHls = Boolean(
        video.canPlayType('application/vnd.apple.mpegurl') ||
          video.canPlayType('application/x-mpegURL'),
      );

      // 部分 Chromium/WebView2 也会返回 "maybe"，但原生 HLS 读不到预热的 JS 缓存。
      const useNative = () => {
        setUsingHlsJs(false);
        if (!useProxy) video.removeAttribute('crossorigin');
        video.src = activeUrl;
        video.load();
      };
      if (supportsNativeHls && (preferNative || isLive || !canUseHlsMediaSource())) {
        useNative();
        return;
      }

      try {
        const Hls = getCachedHlsConstructor() ?? (await preloadHlsModule());
        if (cancelled) return;
        if (!Hls || !Hls.isSupported()) {
          if (supportsNativeHls) return useNative();
          setUsingHlsJs(false);
          failPlayback('当前浏览器不支持 HLS 流媒体播放。');
          return;
        }

        setUsingHlsJs(true);
        const seekOnStart = !isLive && initialTarget().seconds > 0;
        const hls = new Hls({
          ...buildHlsTuningConfig(Boolean(isLive), { progressive: !disableProgressive }),
          ...(seekOnStart ? { autoStartLoad: false } : {}),
        });
        if (!isLive && !shortDrama && !localBlob) {
          vodBuffer = new HlsVodBuffer(hls.config);
          vodBuffer.setRate(rateRef.current);
          hls.on(Hls.Events.DESTROYING, () => vodBuffer?.clear());
        }
        // 先让 hls.js 选出支持渐进加载的 FetchLoader。构造时传自定义 loader 会禁用 progressive。
        if (!isLive && !localBlob) hls.config.loader = createPrefetchAwareHlsLoader(hls.config.loader, {
          vodBuffer,
          onMediaCacheHit: () => { if (!firstFrameSeen) openingSegmentReady = true; },
          onMediaLoadProgress: ({ elapsedMs, loadedBytes, totalBytes }) => {
            if (cancelled || failed || firstFrameSeen || useProxy || !canProxy || hasTriedSlowProxyRef.current) return;
            firstFragLoadedBytes = Math.max(firstFragLoadedBytes, loadedBytes);
            if (shouldSwitchSlowDirectToProxy({ elapsedMs, loadedBytes, totalBytes })) {
              switchSlowDirectToProxy();
            }
          },
        });
        hlsInstance = hls;
        if (shortDrama && !isLive && !shouldLimitVideoPrefetch()) {
          const { maxBufferLength, maxMaxBufferLength } = hls.config;
          const preview = dramaStartBufferSeconds(rateRef.current);
          hls.config.maxBufferLength = preview;
          hls.config.maxMaxBufferLength = preview;
          expandBuffer = setTimeout(() => {
            if (cancelled || hlsInstance !== hls) return;
            hls.config.maxBufferLength = maxBufferLength;
            // 发生过内存不足时，保留 hls.js 自行调低的限制。
            if (hls.config.maxMaxBufferLength === preview) hls.config.maxMaxBufferLength = maxMaxBufferLength;
          }, DRAMA_PREVIEW_MS);
        }

        hls.on(Hls.Events.FRAG_LOADING, (_, { frag }) => {
          if (vodBuffer && !cancelled && !failed) {
            const level = hls.levels[frag.level];
            vodBuffer.onLoading(frag, level?.details, hls.levels.length === 1 && !level?.bitrate);
          }
          if (cancelled || failed || firstFrameSeen || useProxy || !canProxy || hasTriedSlowProxyRef.current) {
            return;
          }
          if (slowDirectStallTimer !== null) return;
          firstFragLoadedBytes = 0;
          slowDirectStallTimer = setTimeout(() => {
            slowDirectStallTimer = null;
            if (shouldSwitchSlowDirectToProxy({ elapsedMs: SLOW_DIRECT_STALL_MS, loadedBytes: firstFragLoadedBytes })) {
              switchSlowDirectToProxy();
            }
          }, SLOW_DIRECT_STALL_MS);
        });

        // MSE 追加完成不一定触发 video.progress。快速切集时不能等下一个 timeupdate。
        if (shortDrama) hls.on(Hls.Events.FRAG_BUFFERED, (_, { frag, part, stats, id }) => {
          if (!openingSegmentReady && !seekOnStart && id === 'main' && !part && typeof frag.sn === 'number' &&
              frag.start <= 0.125 && !stats.retry && !stats.aborted && stats.loaded > 0) {
            const elapsed = stats.loading.end - stats.loading.start;
            if (!cancelled && !failed) rememberDramaTransfer(activeUrl, frag.url, stats.loaded, elapsed);
            openingSegmentReady = isFastOpeningSegment(frag.duration, video.playbackRate, elapsed);
          }
          checkBuffer();
        });
        hls.on(Hls.Events.FRAG_LOADED, (_, { frag }) => {
          vodBuffer?.onLoaded(frag);
          clearSlowDirectStallTimer();
          // 只要有任意分片成功落地，说明当前网络通路已恢复，清零连续失败计数，避免长剧集累计 3 次后误弹窗。
          networkRecoveries = 0;
          manifestRecoveries = 0;
          clearNetworkRecoveryTimer();
        });

        // 检测到 AES-128/256 等整片加密清单时，在首个分片与 Transmuxer 初始化前关闭 progressive：
        // 避免 hls.js 边下边切 128KB 残片喂给 WebCrypto/软解导致 PKCS#7 padding 校验崩溃，
        // 同时让密钥与分片并行下载以进一步提速。
        const disableProgressiveIfEncrypted = (details: Parameters<typeof isEncryptedHlsLevelDetails>[0]) => {
          if (hls.config.progressive && isEncryptedHlsLevelDetails(details)) {
            hls.config.progressive = false;
          }
        };

        hls.on(Hls.Events.LEVEL_LOADED, (_event, data) => {
          disableProgressiveIfEncrypted(data?.details);
        });
        hls.on(Hls.Events.AUDIO_TRACK_LOADED, (_event, data) => {
          disableProgressiveIfEncrypted(data?.details);
        });

        let choices: VideoQualityInfo['choices'] = [];
        const publishQuality = (level: number) => {
          if (cancelled || failed || hlsInstance !== hls) return;
          const current = hls.levels[level];
          setPreserveRange(Boolean(current && ((current.videoRange && current.videoRange !== 'SDR') ||
            current.frameRate > 40)));
          // averageBitrate can fall back to hls.js's live estimate for a media-only playlist.
          // Show only values declared by the master, never a measured sample as the nominal rate.
          const bitrate = declaredBitrate(Number(current?.attrs?.['AVERAGE-BANDWIDTH']), Number(current?.attrs?.BANDWIDTH));
          // A media-only playlist normally has no declared size or rate. Its
          // decoded size already arrives via loadedmetadata. Avoid publishing
          // another state change to the whole player as the first segment loads.
          setQualityInfo(prev => {
            if (!choices.length && !bitrate) return undefined;
            return prev?.choices === choices && prev.bitrate === bitrate
              ? prev : { mode: 'level', choices, bitrate };
          });
        };
        const applyQuality = () => {
          if (cancelled || failed || hlsInstance !== hls) return;
          const next = selectedQualityChoice(choices, preferenceRef.current)?.level ?? -1;
          if (next === hls.manualLevel) return;
          vodBuffer?.clear();
          // nextLevel preserves the fragment currently being shown. -1 restores adaptive playback.
          hls.nextLevel = next;
        };
        hls.on(Hls.Events.LEVEL_SWITCHED, (_, { level }) => publishQuality(level));
        hls.on(Hls.Events.LEVELS_UPDATED, () => {
          if (applyQualityRef.current !== applyQuality || cancelled || failed) return;
          choices = webQualityChoices(hls.levels);
          publishQuality(hls.currentLevel);
          applyQuality();
        });
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (cancelled || qualityRejected) return;
          if (hls.levels.some((lvl) => isEncryptedHlsLevelDetails(lvl?.details))) {
            hls.config.progressive = false;
          }
          if (enforceHd) {
            const hd = selectHdHlsLevels(hls.levels);
            if (hd) {
              // Keep adaptive switching inside the HD variants while still starting at the best one.
              hd.remove.forEach((index) => hls.removeLevel(index));
              hls.startLevel = shouldLimitVideoPrefetch() ? 0 : hd.start;
            }
          } else {
            // 与预取使用相同的网络策略。自动模式保留平滑降级空间。
            const best = selectBestHlsLevel(hls.levels);
            if (best !== null) {
              hls.startLevel = best;
            }
          }
          choices = webQualityChoices(hls.levels);
          applyQualityRef.current = applyQuality;
          const manual = selectedQualityChoice(choices, preferenceRef.current)?.level;
          if (manual !== undefined) {
            hls.startLevel = manual;
            hls.loadLevel = manual;
          }
          publishQuality(hls.currentLevel);
          if (seekOnStart) {
            // 单码率片单在这里已知总时长。超长片头、过期进度都不能选到片尾以外的分片。
            const details = hls.levels[0]?.details;
            const { seconds } = initialTarget(details?.totalduration);
            hls.config.startPosition = seconds || -1;
            hls.startLoad(hls.config.startPosition);
          }
        });

        hls.on(Hls.Events.ERROR, (_event, data) => {
          if (cancelled || qualityRejected) return;
          // hls.js may abandon a manually selected rendition while recovering. Reflect the
          // actual policy so the user can select that rendition again, or leave it on auto.
          if (hlsInstance === hls && hls.autoLevelEnabled && selectedQualityChoice(choices, preferenceRef.current)) {
            preferenceRef.current = 'auto';
            fallbackRef.current?.('auto');
          }

          // 二重防线：若流式 progressive 期间出现加密解密失败或解封装探测崩溃（即使尚未升级为 fatal），
          // 立即无感切回整片下载模式重建播放，不再白等 6 次分片失败后弹「视频解码异常」。
          if (!disableProgressive && hls.config.progressive && shouldDisableProgressiveForHlsError(data)) {
            if (!isLiveRef.current && lastKnownTimeRef.current > 1) {
              initialPositionRef.current = lastKnownTimeRef.current;
              hasSeekedInitialRef.current = false;
            }
            hls.destroy();
            hlsInstance = null;
            setDisableProgressive(true);
            return;
          }

          if (!data.fatal) return;

          if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
            // 立即中止后台多路预取并冷静退避 30s，避免并发争抢把免费 CDN 限流节点继续打挂。
            vodBuffer?.backoff(30_000);
            const httpStatus = data.response?.code;
            const action = planHlsNetworkRecovery({
              httpStatus,
              supportsNativeHls,
              canProxy,
              useProxy,
              firstFrameSeen,
              hasLevels: hls.levels.length > 0,
              slowSwitchFromDirect: slowSwitchFromDirectRef.current,
              networkRecoveries,
              manifestRecoveries,
              hasTriedProxyFallback: hasTriedProxyFallbackRef.current,
              hasTriedDirectFallback: hasTriedDirectFallbackRef.current,
              hasAutoRebuilt: Date.now() - lastSilentRebuildAtRef.current < 45_000,
            });

            if (action.kind === 'prefer_native') {
              clearNetworkRecoveryTimer();
              setPreferNative(true);
              return;
            }
            if (action.kind === 'switch_to_proxy') {
              clearNetworkRecoveryTimer();
              snapshotPositionForRecovery();
              hasTriedProxyFallbackRef.current = true;
              if (action.rememberHost) rememberProxyPreferredHost(mediaUrl);
              hls.destroy();
              hlsInstance = null;
              setUseProxy(true);
              return;
            }
            if (action.kind === 'switch_to_direct') {
              clearNetworkRecoveryTimer();
              snapshotPositionForRecovery();
              slowSwitchFromDirectRef.current = false;
              hasTriedDirectFallbackRef.current = true;
              if (action.forgetHost) forgetProxyPreferredHost(mediaUrl);
              hls.destroy();
              hlsInstance = null;
              setUseProxy(false);
              return;
            }
            if (action.kind === 'retry_load') {
              if (action.reloadManifest) manifestRecoveries += 1;
              else networkRecoveries += 1;
              clearNetworkRecoveryTimer();
              if (firstFrameSeen && !cancelled) setBuffering(true);
              networkRecoveryTimer = setTimeout(() => {
                networkRecoveryTimer = null;
                if (cancelled || failed || hlsInstance !== hls) return;
                if (action.reloadManifest) {
                  hls.loadSource(activeUrl);
                } else {
                  const resumePos = !isLiveRef.current && Number.isFinite(video.currentTime) && video.currentTime > 0
                    ? video.currentTime
                    : -1;
                  hls.startLoad(resumePos);
                }
              }, action.delayMs);
              return;
            }
            if (action.kind === 'silent_rebuild') {
              clearNetworkRecoveryTimer();
              snapshotPositionForRecovery();
              lastSilentRebuildAtRef.current = Date.now();
              if (firstFrameSeen && !cancelled) setBuffering(true);
              networkRecoveryTimer = setTimeout(() => {
                networkRecoveryTimer = null;
                if (cancelled || failed) return;
                if (hlsInstance === hls) {
                  try {
                    hls.destroy();
                  } catch {
                    // ignore destroy error
                  }
                  hlsInstance = null;
                }
                setAttempt((count) => count + 1);
              }, action.delayMs);
              return;
            }

            if (action.forgetProxyHost) forgetProxyPreferredHost(mediaUrl);
            hls.destroy();
            hlsInstance = null;
            failPlayback(action.message);
            return;
          }

          if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
            if (mediaRecoveries < MAX_HLS_MEDIA_RECOVERIES) {
              mediaRecoveries += 1;
              if (mediaRecoveries === 2) {
                hls.swapAudioCodec();
              }
              hls.recoverMediaError();
              return;
            }
            hls.destroy();
            hlsInstance = null;
            failPlayback('视频解码异常，请重试或切换其他线路。');
            return;
          }

          hls.destroy();
          hlsInstance = null;
          failPlayback('视频暂时无法播放，请重试或切换其他线路。');
        });

        // 并行发起 m3u8 加载与 MediaSource 挂载，免等 MEDIA_ATTACHED 回调再发网络请求
        hls.loadSource(activeUrl);
        hls.attachMedia(video);
      } catch {
        if (!cancelled) {
          setUsingHlsJs(false);
          if (supportsNativeHls) setPreferNative(true);
          else failPlayback('播放器引擎初始化失败，请重试。');
        }
      }
    };

    void setupPlayback();

    return () => {
      cancelled = true;
      applyQualityRef.current = null;
      clearNetworkRecoveryTimer();
      vodBuffer?.clear();
      refreshController?.abort();
      clearSlowDirectStallTimer();
      if (qualityTimeout !== null) clearTimeout(qualityTimeout);
      const finalDur =
        Number.isFinite(video.duration) && video.duration > 0
          ? video.duration
          : lastKnownDurationRef.current;
      const canUseVideoPosition = (!enforceHd || qualityVerified) && !qualityRejected && !hasAutoSkippedOutroRef.current;
      const finalPos = canUseVideoPosition && Number.isFinite(video.currentTime)
        ? video.currentTime
        : lastKnownTimeRef.current;
      if (finalPos > 0) {
        lastKnownTimeRef.current = finalPos;
        onProgressRef.current?.(finalPos, finalDur);
      }

      video.removeEventListener('loadedmetadata', handleLoadedMetadata);
      video.removeEventListener('loadeddata', handleLoadedData);
      video.removeEventListener('canplay', handleCanPlay);
      clearTimeout(expandBuffer);
      video.removeEventListener('resize', handleResize);
      video.removeEventListener('timeupdate', handleTimeUpdate);
      video.removeEventListener('progress', checkBuffer);
      video.removeEventListener('seeking', checkBuffer);
      document.removeEventListener('visibilitychange', checkBuffer);
      video.removeEventListener('play', handlePlay);
      if (bufferingTimer !== null) {
        clearTimeout(bufferingTimer);
        bufferingTimer = null;
      }
      video.removeEventListener('playing', handlePlaying);
      video.removeEventListener('waiting', handleWaiting);
      video.removeEventListener('stalled', handleWaiting);
      video.removeEventListener('seeked', handleSeeked);
      video.removeEventListener('durationchange', handleDurationChange);
      video.removeEventListener('pause', handlePause);
      video.removeEventListener('ended', handleEnded);
      video.removeEventListener('error', handleNativeVideoError);
      video.removeEventListener('ratechange', handleRateChange);
      video.removeEventListener('enterpictureinpicture', handleEnterPip);
      video.removeEventListener('leavepictureinpicture', handleLeavePip);
      video.removeEventListener('webkitpresentationmodechanged', handleWebKitPresentationModeChange);

      if (hlsInstance) {
        try {
          hlsInstance.destroy();
        } catch {
          // ignore cleanup error
        }
        hlsInstance = null;
      }

      try {
        video.pause();
        video.removeAttribute('src');
        video.load();
      } catch {
        // ignore cleanup error
      }
    };
  }, [activeUrl, isHls, isLive, attempt, useProxy, canProxy, emitProgress, enforceHd, preferNative, disableProgressive, shortDrama]);

  const enterFullscreen = useCallback(async () => {
    const stage = stageRef.current;
    const video = videoRef.current;
    if (!integratedControls && document.fullscreenEnabled && typeof stage?.requestFullscreen === 'function') {
      await stage.requestFullscreen();
    } else if (video?.webkitSupportsFullscreen && typeof video.webkitEnterFullscreen === 'function') {
      video.webkitEnterFullscreen();
    } else {
      throw new Error('Fullscreen is unavailable.');
    }
  }, [integratedControls]);

  const handleTogglePip = useCallback(async () => {
    const video = videoRef.current;
    if (video && document.pictureInPictureElement === video) {
      await document.exitPictureInPicture();
    } else if (video && document.pictureInPictureEnabled && typeof video.requestPictureInPicture === 'function') {
      await video.requestPictureInPicture();
    } else if (video?.webkitSupportsPresentationMode?.('picture-in-picture') && video.webkitSetPresentationMode) {
      video.webkitSetPresentationMode(video.webkitPresentationMode === 'picture-in-picture' ? 'inline' : 'picture-in-picture');
    } else {
      throw new Error('Picture in picture is unavailable.');
    }
  }, []);

  const [availableDisplayModes, setAvailableDisplayModes] = useState({ fullscreen: false, pip: false });
  useEffect(() => {
    const video = videoRef.current;
    if (!video || typeof document === 'undefined') return;
    setAvailableDisplayModes({
      fullscreen: (!integratedControls && document.fullscreenEnabled && typeof stageRef.current?.requestFullscreen === 'function') ||
        (video.webkitSupportsFullscreen === true && typeof video.webkitEnterFullscreen === 'function'),
      pip: status === 'ready' && Boolean(resolution) && !video.disablePictureInPicture && (
        (document.pictureInPictureEnabled && typeof video.requestPictureInPicture === 'function') ||
        (typeof video.webkitSetPresentationMode === 'function' && video.webkitSupportsPresentationMode?.('picture-in-picture') === true)
      ),
    });
  }, [status, resolution, integratedControls]);

  const togglePlayback = useCallback(() => {
    const video = videoRef.current;
    if (!video || !ready) return;
    if (enforceHd && classifyVideoDimensions(video.videoWidth, video.videoHeight) !== 'hd') return;
    if (video.paused) void video.play().catch(() => setPlaying(false));
    else video.pause();
  }, [ready, enforceHd]);

  const seekTo = useCallback((seconds: number) => {
    const video = videoRef.current;
    if (!video || !ready || isLive || !Number.isFinite(seconds)) return;
    if (!Number.isFinite(video.duration) || video.duration <= 0) return;
    const target = Math.max(0, Math.min(seconds, video.duration));
    try {
      video.currentTime = target;
    } catch {
      return;
    }
    onTimeSnapshotRef.current?.(target, video.duration);
  }, [ready, isLive]);

  const setVolume = useCallback((level: number) => {
    const video = videoRef.current;
    if (!video || !Number.isFinite(level)) return;
    video.volume = Math.max(0, Math.min(level, 1));
    video.muted = false;
  }, []);

  const toggleMute = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.volume === 0) setVolume(1);
    else video.muted = !video.muted;
  }, [setVolume]);

  useEffect(() => {
    onDisplayControlsChange?.({
      mediaUrl,
      ready,
      failed: status === 'error',
      buffering: hasFirstFrame && buffering,
      canResolve: shortDrama && hasFirstFrame && !buffering && (!isHls || usingHlsJs),
      canPrefetch: hasFirstFrame && hasHeadroom && !buffering && (!isHls || usingHlsJs),
      playing: ready && playing,
      muted: muted || volume === 0,
      volume,
      togglePlayback,
      seekTo,
      toggleMute,
      setVolume,
      outroCountdownActive,
      mediaFormat: isHls ? 'hls' : 'progressive',
      resolution: ready ? resolution : undefined,
      enhancementStatus,
      quality: ready ? qualityInfo : undefined,
      enterFullscreen: ready && availableDisplayModes.fullscreen ? enterFullscreen : undefined,
      togglePictureInPicture: ready && availableDisplayModes.pip ? handleTogglePip : undefined,
      pictureInPictureActive: pipActive,
      viaProxy: useProxy,
    });
  }, [
    mediaUrl, shortDrama, ready, status, hasFirstFrame, hasHeadroom, buffering, usingHlsJs, playing, muted, volume, togglePlayback, seekTo, toggleMute, setVolume, outroCountdownActive,
    isHls, resolution, qualityInfo, enhancementStatus, useProxy, availableDisplayModes, pipActive, enterFullscreen, handleTogglePip, onDisplayControlsChange,
  ]);

  useEffect(() => () => onDisplayControlsChange?.(null), [onDisplayControlsChange]);

  useEffect(() => {
    // Integrated players own the shortcuts, including the decision to defer a key to a menu.
    if (typeof window === 'undefined' || integratedControls) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (videoKeyTarget(event) !== 'player') return;

      const video = videoRef.current;
      if (!video) return;

      const key = event.key;
      if (isVideoSpace(event)) {
        if (event.repeat || (video.controls && (video.ownerDocument.activeElement === video || event.composedPath().includes(video)))) return;
        event.preventDefault();
        togglePlayback();
        return;
      }

      if ((key === 'ArrowLeft' || key === 'ArrowRight') && !isLiveRef.current) {
        event.preventDefault();
        seekTo(video.currentTime + (key === 'ArrowLeft' ? -10 : 10));
        return;
      }

      if (key === 'ArrowUp' || key === 'ArrowDown') {
        event.preventDefault();
        setVolume(Math.round(video.volume * 10 + (key === 'ArrowUp' ? 1 : -1)) / 10);
        return;
      }

      if (key === 'm' || key === 'M') {
        event.preventDefault();
        toggleMute();
        return;
      }

      if (key === 'f' || key === 'F') {
        event.preventDefault();
        if (typeof document === 'undefined') return;
        if (document.fullscreenElement) {
          void document.exitFullscreen().catch(() => {});
        } else {
          void enterFullscreen().catch(() => {});
        }
        return;
      }

      if ((key === 'n' || key === 'N') && hasNextEpisodeRef.current && onNextEpisodeRef.current) {
        event.preventDefault();
        onNextEpisodeRef.current();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [integratedControls, enterFullscreen, togglePlayback, seekTo, toggleMute, setVolume]);

  const handleRetry = useCallback(() => {
    hasTriedSlowProxyRef.current = false;
    slowSwitchFromDirectRef.current = false;
    hasTriedProxyFallbackRef.current = false;
    hasTriedDirectFallbackRef.current = false;
    lastSilentRebuildAtRef.current = 0;
    setUseProxy(false);
    setPreferNative(false);
    setAttempt((count) => count + 1);
  }, []);

  const handleCycleRate = useCallback(() => {
    const next = getNextRate(localRate);
    setLocalRate(next);
    onPlaybackRateChange?.(next);
  }, [localRate, onPlaybackRateChange]);

  const handleToggleAspect = useCallback(() => {
    setLocalAspectMode((prev) => (prev === 'contain' ? 'cover' : 'contain'));
  }, []);

  const handleCancelOutro = useCallback(() => {
    outroCountdownActiveRef.current = false;
    setOutroCancelled(true);
    setOutroCountdownSec(null);
  }, []);

  return (
    <View style={integratedControls ? styles.integratedFrame : styles.shell}>
      <View
        ref={(node) => {
          stageRef.current = node as unknown as HTMLElement | null;
        }}
        style={integratedControls ? styles.integratedFrame : styles.stage}
      >
        {showAmbientPoster && posterUrl ? (
          <>
            <img
              src={posterUrl}
              alt=""
              aria-hidden="true"
              style={{
                position: 'absolute',
                inset: 0,
                width: '100%',
                height: '100%',
                objectFit: 'cover',
                transform: 'scale(1.16)',
                filter: 'blur(34px) saturate(160%) brightness(0.58)',
                pointerEvents: 'none',
                zIndex: 0,
              }}
            />
            <div
              aria-hidden="true"
              style={{
                position: 'absolute',
                inset: 0,
                background:
                  'radial-gradient(circle at center, rgba(6, 10, 14, 0.08) 32%, rgba(6, 10, 14, 0.58) 100%)',
                pointerEvents: 'none',
                zIndex: 0,
              }}
            />
          </>
        ) : null}
        {shortDrama && integratedControls && autoPlay && !isHls && isLocalDramaFile(mediaUrl) ? (
          <LocalDramaSurface url={mediaUrl} videoRef={videoRef} title={title} style={videoStyle} poster={shortDrama && (deferFeedback || hasFirstFrame) ? undefined : posterUrl} />
        ) : (
          <video
            ref={videoRef}
            controls={!integratedControls}
            tabIndex={0}
            playsInline
            preload={autoPlay ? 'auto' : 'metadata'}
            poster={shortDrama && (deferFeedback || hasFirstFrame) ? undefined : posterUrl || undefined}
            crossOrigin={useAnonymousCors ? 'anonymous' : undefined}
            aria-label={title}
            style={videoStyle}
          />
        )}

        {introToastText ? (
          <View pointerEvents="none" style={styles.introToast}>
            <Text style={styles.introToastText}>{introToastText}</Text>
          </View>
        ) : null}

        {outroCountdownActive ? (
          <View style={styles.outroCard}>
            <Text style={styles.outroText}>
              {`即将跳过片尾 · ${outroCountdownSec}s 后播下一集`}
            </Text>
            <View style={styles.outroActions}>
              <Pressable
                hitSlop={resolveTouchHitSlop(36)}
                accessibilityRole="button"
                accessibilityLabel="立即下一集"
                onPress={triggerOutroAdvance}
                style={styles.outroPrimaryBtn}
              >
                <Text style={styles.outroPrimaryText}>立即下一集</Text>
              </Pressable>
              <Pressable
                hitSlop={resolveTouchHitSlop(36)}
                accessibilityRole="button"
                accessibilityLabel="取消跳过片尾"
                onPress={handleCancelOutro}
                style={styles.outroCancelBtn}
              >
                <Text style={styles.outroCancelText}>取消</Text>
              </Pressable>
            </View>
          </View>
        ) : null}

        {!deferFeedback && <VideoLoadingOverlay
          {...resolveVideoLoadingPresentation({
            isError: status === 'error',
            isLoading: status === 'loading',
            hasFirstFrame,
            autoPlay,
            buffering,
            useProxy,
            isLive,
            isLocal: localBlob,
          })}
        />}

        {status === 'error' && (
          <View style={[StyleSheet.absoluteFill, styles.errorOverlay]}>
            <Text accessibilityRole="alert" style={styles.errorTitle}>
              {errorMessage || '视频暂时无法播放。请重试或切换线路。'}
            </Text>
            <View style={styles.errorActions}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="重试播放"
                onPress={handleRetry}
                style={styles.retryButton}
              >
                <Text style={styles.retryText}>重试播放</Text>
              </Pressable>
              {hasAlternateLines && onSwitchLine ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="切换其他线路"
                  onPress={onSwitchLine}
                  style={styles.switchLineButton}
                >
                  <Text style={styles.switchLineText}>切换其他线路</Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        )}
      </View>

      {showToolbar && !integratedControls && <View style={styles.toolbar}>
        <View style={styles.toolbarLeft}>
          {isLive ? (
            <View style={styles.liveBadge}>
              <View style={styles.liveDot} />
              <Text style={styles.liveText}>LIVE</Text>
            </View>
          ) : (
            <View style={styles.formatBadge}>
              <Text style={styles.formatText}>{isHls ? 'HLS' : 'MP4'}</Text>
            </View>
          )}
          <Text numberOfLines={1} style={styles.toolbarTitle}>
            {title}
          </Text>
          {useProxy ? (
            <View style={styles.proxyBadge}>
              <Text style={styles.proxyText}>代理播放</Text>
            </View>
          ) : null}
        </View>

        <View style={styles.toolbarRight}>
          {hasPrevEpisode && onPrevEpisode ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="上一集"
              onPress={onPrevEpisode}
              style={styles.toolPill}
            >
              <Text style={styles.toolPillText}>上一集</Text>
            </Pressable>
          ) : null}
          {hasNextEpisode && onNextEpisode ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="下一集"
              onPress={onNextEpisode}
              style={styles.toolPill}
            >
              <Text style={styles.toolPillText}>下一集</Text>
            </Pressable>
          ) : null}
          {!isLive ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`切换倍速，当前 ${formatRateLabel(localRate)}`}
              onPress={handleCycleRate}
              style={styles.toolPill}
            >
              <Text style={styles.toolPillText}>{formatRateLabel(localRate)}</Text>
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`切换画面比例，当前${localAspectMode === 'contain' ? '适应' : '铺满'}`}
            onPress={handleToggleAspect}
            style={styles.toolPill}
          >
            <Text style={styles.toolPillText}>
              {localAspectMode === 'contain' ? '适应' : '铺满'}
            </Text>
          </Pressable>
          {availableDisplayModes.pip ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={pipActive ? '退出画中画' : '开启画中画'}
              onPress={() => { void handleTogglePip().catch(() => {}); }}
              style={[styles.toolPill, pipActive && styles.toolPillActive]}
            >
              <Text style={styles.toolPillText}>{pipActive ? '退出PiP' : '画中画'}</Text>
            </Pressable>
          ) : null}
        </View>
      </View>}
    </View>
  );
}

const styles = StyleSheet.create({
  integratedFrame: {
    width: '100%',
    height: '100%',
    backgroundColor: '#0B0D10',
    overflow: 'hidden',
    position: 'relative',
  },
  shell: {
    width: '100%',
    backgroundColor: '#0B0D10',
    borderRadius: radius.control,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
  },
  stage: {
    width: '100%',
    aspectRatio: 16 / 9,
    backgroundColor: '#0B0D10',
    position: 'relative',
    overflow: 'hidden',
  },
  introToast: {
    position: 'absolute',
    top: spacing.md,
    left: spacing.md,
    zIndex: 8,
    backgroundColor: 'rgba(15, 18, 24, 0.84)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.16)',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs + 2,
    borderRadius: radius.pill,
  },
  introToastText: {
    color: colors.bg.surface,
    fontSize: typography.size.xs,
    fontWeight: '600',
  },
  outroCard: {
    position: 'absolute',
    right: spacing.md,
    bottom: 58,
    zIndex: 8,
    backgroundColor: 'rgba(15, 18, 24, 0.92)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.18)',
    borderRadius: radius.control,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    gap: spacing.xs + 2,
    maxWidth: 320,
  },
  outroText: {
    color: colors.bg.surface,
    fontSize: typography.size.xs,
    fontWeight: '600',
  },
  outroActions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: spacing.sm,
  },
  outroPrimaryBtn: {
    backgroundColor: colors.brand.primary,
    paddingHorizontal: spacing.md,
    minHeight: 36,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: radius.pill,
  },
  outroPrimaryText: {
    color: colors.bg.surface,
    fontSize: typography.size.xs,
    fontWeight: '600',
  },
  outroCancelBtn: {
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    paddingHorizontal: spacing.md,
    minHeight: 36,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: radius.pill,
  },
  outroCancelText: {
    color: 'rgba(255, 255, 255, 0.86)',
    fontSize: typography.size.xs,
    fontWeight: '600',
  },
  errorOverlay: {
    zIndex: 12,
    backgroundColor: 'rgba(11, 13, 16, 0.9)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.lg,
    gap: spacing.md,
  },
  errorTitle: {
    color: colors.bg.surface,
    fontSize: typography.size.sm,
    lineHeight: 20,
    textAlign: 'center',
    maxWidth: 360,
  },
  errorActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  retryButton: {
    backgroundColor: colors.bg.surface,
    paddingHorizontal: spacing.lg,
    minHeight: 40,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: radius.pill,
  },
  retryText: {
    color: colors.text.primary,
    fontSize: typography.size.sm,
    fontWeight: '600',
  },
  switchLineButton: {
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.28)',
    paddingHorizontal: spacing.lg,
    minHeight: 40,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: radius.pill,
  },
  switchLineText: {
    color: colors.bg.surface,
    fontSize: typography.size.sm,
    fontWeight: '600',
  },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs + 2,
    backgroundColor: '#13161B',
    borderTopWidth: 1,
    borderTopColor: 'rgba(255, 255, 255, 0.06)',
    gap: spacing.sm,
  },
  toolbarLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
  },
  toolbarRight: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    gap: spacing.xs,
  },
  liveBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.status.danger,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    borderRadius: radius.pill,
  },
  liveDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.bg.surface,
  },
  liveText: {
    color: colors.bg.surface,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.4,
  },
  formatBadge: {
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  formatText: {
    color: 'rgba(255, 255, 255, 0.78)',
    fontSize: 11,
    fontWeight: '600',
  },
  proxyBadge: {
    backgroundColor: 'rgba(78, 159, 120, 0.22)',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  proxyText: {
    color: '#8CE0B7',
    fontSize: 11,
    fontWeight: '600',
  },
  toolbarTitle: {
    flexShrink: 1,
    color: 'rgba(255, 255, 255, 0.82)',
    fontSize: typography.size.xs,
  },
  toolPill: {
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.14)',
    paddingHorizontal: spacing.md,
    minHeight: 36,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: radius.pill,
  },
  toolPillActive: {
    backgroundColor: 'rgba(232, 131, 58, 0.26)',
    borderColor: 'rgba(232, 131, 58, 0.6)',
  },
  toolPillText: {
    color: colors.bg.surface,
    fontSize: typography.size.xs,
    fontWeight: '600',
  },
});
