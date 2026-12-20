import type HlsType from 'hls.js';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, radius, spacing, typography } from '../../theme/tokens';
import { classifyVideoDimensions, HD_QUALITY_ERROR } from '../../infrastructure/video/videoResolution';

export interface VideoPlayerProps {
  mediaUrl: string;
  enforceHd?: boolean;
  type: 'hls' | 'progressive';
  title: string;
  posterUrl?: string | null;
  isLive?: boolean;
  initialPositionSec?: number;
  playbackRate?: number;
  skipIntroSec?: number;
  skipOutroSec?: number;
  aspectMode?: 'contain' | 'cover';
  hasPrevEpisode?: boolean;
  hasNextEpisode?: boolean;
  onPrevEpisode?: () => void;
  onNextEpisode?: () => void;
  onPlaybackRateChange?: (rate: number) => void;
  onTimeSnapshot?: (currentSec: number, durationSec: number) => void;
  onProgress?: (currentSec: number, durationSec: number) => void;
  onEnded?: () => void;
  onSwitchLine?: () => void;
  hasAlternateLines?: boolean;
}

const PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;
const PROGRESS_THROTTLE_MS = 3000;
const SNAPSHOT_THROTTLE_MS = 1000;
const INITIAL_SEEK_THRESHOLD_SEC = 3;
const OUTRO_MIN_DURATION_SEC = 90;
const OUTRO_COUNTDOWN_START_SEC = 3;

function isHlsStream(url: string, type: 'hls' | 'progressive'): boolean {
  return type === 'hls' || /\.m3u8(?:\?|$)/i.test(url);
}

function isLocalhostWeb(): boolean {
  if (typeof window === 'undefined' || !window.location?.origin) return false;
  return /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/i.test(window.location.origin);
}

function canProxyOnLocalhost(rawUrl: string): boolean {
  if (!isLocalhostWeb()) return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.pathname === '/__dev_opds_proxy') return false;
    return true;
  } catch {
    return false;
  }
}

function buildLocalProxyUrl(rawUrl: string, rewriteHls: boolean): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return `${origin}/__dev_opds_proxy?url=${encodeURIComponent(rawUrl)}${
    rewriteHls ? '&rewrite=hls' : ''
  }`;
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

function isEditableElement(target: EventTarget | null): boolean {
  if (!target || typeof HTMLElement === 'undefined') return false;
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  return Boolean(target.closest('[contenteditable="true"], [contenteditable=""]'));
}

export function VideoPlayer(props: VideoPlayerProps) {
  return <WebPlaybackSession key={`${props.type}:${props.mediaUrl}`} {...props} />;
}

function WebPlaybackSession({
  mediaUrl,
  enforceHd = false,
  type,
  title,
  posterUrl,
  isLive = false,
  initialPositionSec,
  playbackRate,
  skipIntroSec = 0,
  skipOutroSec = 0,
  aspectMode,
  hasPrevEpisode = false,
  hasNextEpisode = false,
  onPrevEpisode,
  onNextEpisode,
  onPlaybackRateChange,
  onTimeSnapshot,
  onProgress,
  onEnded,
  onSwitchLine,
  hasAlternateLines = false,
}: VideoPlayerProps) {
  const isHls = isHlsStream(mediaUrl, type);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const stageRef = useRef<HTMLElement | null>(null);

  const [useProxy, setUseProxy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [usingHlsJs, setUsingHlsJs] = useState(false);
  const [localRate, setLocalRate] = useState<number>(() => normalizeRate(playbackRate));
  const [localAspectMode, setLocalAspectMode] = useState<'contain' | 'cover'>(
    () => aspectMode ?? 'contain',
  );
  const [pipSupported, setPipSupported] = useState(false);
  const [pipActive, setPipActive] = useState(false);
  const [introToastText, setIntroToastText] = useState<string | null>(null);
  const [outroCountdownSec, setOutroCountdownSec] = useState<number | null>(null);
  const [outroCancelled, setOutroCancelled] = useState(false);

  const onProgressRef = useRef(onProgress);
  const onTimeSnapshotRef = useRef(onTimeSnapshot);
  const onEndedRef = useRef(onEnded);
  const onNextEpisodeRef = useRef(onNextEpisode);
  const onPrevEpisodeRef = useRef(onPrevEpisode);
  const isLiveRef = useRef(isLive);
  const initialPositionRef = useRef(initialPositionSec);
  const skipIntroSecRef = useRef(skipIntroSec);
  const skipOutroSecRef = useRef(skipOutroSec);
  const hasNextEpisodeRef = useRef(hasNextEpisode);
  const outroCancelledRef = useRef(outroCancelled);
  const rateRef = useRef(localRate);

  const hasSeekedInitialRef = useRef(false);
  const hasAutoSkippedOutroRef = useRef(false);
  const outroCountdownActiveRef = useRef(false);
  const lastProgressSentAtRef = useRef(0);
  const lastSnapshotSentAtRef = useRef(0);
  const lastKnownTimeRef = useRef(0);
  const lastKnownDurationRef = useRef(0);

  onProgressRef.current = onProgress;
  onTimeSnapshotRef.current = onTimeSnapshot;
  onEndedRef.current = onEnded;
  onNextEpisodeRef.current = onNextEpisode;
  onPrevEpisodeRef.current = onPrevEpisode;
  isLiveRef.current = isLive;
  skipIntroSecRef.current = skipIntroSec;
  skipOutroSecRef.current = skipOutroSec;
  hasNextEpisodeRef.current = hasNextEpisode;
  outroCancelledRef.current = outroCancelled;
  rateRef.current = localRate;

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
    if (typeof document !== 'undefined') {
      setPipSupported(Boolean(document.pictureInPictureEnabled));
    }
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || isLive) return;
    try {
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

  const canProxy = canProxyOnLocalhost(mediaUrl);
  const activeUrl = useProxy && canProxy ? buildLocalProxyUrl(mediaUrl, isHls) : mediaUrl;
  const useAnonymousCors = useProxy || usingHlsJs;

  const videoStyle = useMemo<CSSProperties>(
    () => ({
      width: '100%',
      height: '100%',
      display: 'block',
      visibility: enforceHd && status !== 'ready' ? 'hidden' : 'visible',
      backgroundColor: '#0B0D10',
      objectFit: localAspectMode,
    }),
    [localAspectMode, enforceHd, status],
  );

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    let cancelled = false;
    let hlsInstance: HlsType | null = null;
    let networkRecoveries = 0;
    let mediaRecoveries = 0;
    let qualityRejected = false;
    let qualityVerified = false;

    setStatus('loading');
    setErrorMessage(null);

    const confirmHd = (requireDimensions = false) => {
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
        setStatus('error');
        setErrorMessage(quality === 'sd' ? HD_QUALITY_ERROR : '暂未取得可验证的画质，请切换线路或重试。');
      }
      return false;
    };
    const qualityTimeout = enforceHd ? setTimeout(() => {
      if (!cancelled && !qualityVerified) confirmHd(true);
    }, 25_000) : null;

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
        const initPos =
          typeof initialPositionRef.current === 'number' &&
          Number.isFinite(initialPositionRef.current)
            ? Math.max(0, initialPositionRef.current)
            : 0;
        const introSec =
          typeof skipIntroSecRef.current === 'number' && Number.isFinite(skipIntroSecRef.current)
            ? Math.max(0, skipIntroSecRef.current)
            : 0;

        if (Number.isFinite(duration) && duration > 0) {
          if (introSec > 0 && initPos < introSec && duration > 10) {
            const target = Math.min(introSec, Math.max(0, duration - 5));
            if (target > 1) {
              try {
                video.currentTime = target;
                setIntroToastText(`已自动跳过片头 ${formatClock(target)}`);
              } catch {
                // ignore seek error on unseekable stream
              }
            }
            hasSeekedInitialRef.current = true;
          } else if (initPos > INITIAL_SEEK_THRESHOLD_SEC) {
            const clamped = Math.min(initPos, Math.max(0, duration - 2));
            if (clamped > INITIAL_SEEK_THRESHOLD_SEC) {
              try {
                video.currentTime = clamped;
              } catch {
                // ignore seek error on unseekable stream
              }
            }
            hasSeekedInitialRef.current = true;
          } else {
            hasSeekedInitialRef.current = true;
          }
        }
      }
      setStatus((prev) => (prev === 'error' ? prev : 'ready'));
    };

    const handleLoadedMetadata = () => {
      if (confirmHd()) applyInitialSeekAndRate();
    };

    const handleCanPlay = () => {
      if (cancelled || !confirmHd(true)) return;
      if (!hasSeekedInitialRef.current) {
        applyInitialSeekAndRate();
      } else {
        setStatus((prev) => (prev === 'error' ? prev : 'ready'));
      }
    };

    const handleResize = () => {
      if (!cancelled && enforceHd && confirmHd()) applyInitialSeekAndRate();
    };

    const handleTimeUpdate = () => {
      if (cancelled) return;
      emitProgress(false);

      const duration = video.duration;
      const current = video.currentTime;
      const outroSec = skipOutroSecRef.current;

      if (
        !isLiveRef.current &&
        outroSec > 0 &&
        hasNextEpisodeRef.current &&
        !outroCancelledRef.current &&
        !hasAutoSkippedOutroRef.current &&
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
      if (cancelled) return;
      if (video.currentTime > 0) {
        emitProgress(true);
      }
    };

    const handleEnded = () => {
      if (cancelled) return;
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
      if (cancelled || hlsInstance || qualityRejected) return;
      if (!useProxy && canProxy) {
        setUseProxy(true);
        return;
      }
      setStatus('error');
      setErrorMessage('视频暂时无法播放，请重试或切换其他线路。');
    };

    const handleEnterPip = () => {
      if (!cancelled) setPipActive(true);
    };

    const handleLeavePip = () => {
      if (!cancelled) setPipActive(false);
    };

    video.addEventListener('loadedmetadata', handleLoadedMetadata);
    video.addEventListener('canplay', handleCanPlay);
    video.addEventListener('resize', handleResize);
    video.addEventListener('timeupdate', handleTimeUpdate);
    video.addEventListener('pause', handlePause);
    video.addEventListener('ended', handleEnded);
    video.addEventListener('error', handleNativeVideoError);
    video.addEventListener('enterpictureinpicture', handleEnterPip);
    video.addEventListener('leavepictureinpicture', handleLeavePip);

    const setupPlayback = async () => {
      if (!isHls) {
        setUsingHlsJs(false);
        video.src = activeUrl;
        video.load();
        return;
      }

      const supportsNativeHls = Boolean(
        video.canPlayType('application/vnd.apple.mpegurl') ||
          video.canPlayType('application/x-mpegURL'),
      );

      if (supportsNativeHls) {
        setUsingHlsJs(false);
        video.src = activeUrl;
        video.load();
        return;
      }

      try {
        const mod = await import('hls.js');
        if (cancelled) return;
        const Hls = mod.default;
        if (!Hls || !Hls.isSupported()) {
          setUsingHlsJs(false);
          setStatus('error');
          setErrorMessage('当前浏览器不支持 HLS 流媒体播放。');
          return;
        }

        setUsingHlsJs(true);
        const hls = new Hls({
          enableWorker: true,
          lowLatencyMode: Boolean(isLive),
        });
        hlsInstance = hls;

        hls.on(Hls.Events.MEDIA_ATTACHED, () => {
          if (!cancelled) {
            hls.loadSource(activeUrl);
          }
        });

        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (cancelled || qualityRejected) return;
          if (enforceHd) {
            let bestIndex = -1;
            let bestPixels = 0;
            hls.levels.forEach(({ width, height }, index) => {
              if (classifyVideoDimensions(width, height) === 'hd' && width * height > bestPixels) {
                bestIndex = index;
                bestPixels = width * height;
              }
            });
            if (bestIndex >= 0) {
              hls.startLevel = bestIndex;
              hls.loadLevel = bestIndex;
            }
          } else {
            setStatus('ready');
          }
        });

        hls.on(Hls.Events.ERROR, (_event, data) => {
          if (cancelled || qualityRejected || !data.fatal) return;

          if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
            if (networkRecoveries < 1) {
              networkRecoveries += 1;
              hls.startLoad();
              return;
            }
            if (!useProxy && canProxy) {
              hls.destroy();
              hlsInstance = null;
              setUseProxy(true);
              return;
            }
            hls.destroy();
            hlsInstance = null;
            setStatus('error');
            setErrorMessage('视频流加载失败，可能存在网络波动或跨域限制。');
            return;
          }

          if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
            if (mediaRecoveries < 1) {
              mediaRecoveries += 1;
              hls.recoverMediaError();
              return;
            }
            hls.destroy();
            hlsInstance = null;
            setStatus('error');
            setErrorMessage('视频解码异常，请重试或切换其他线路。');
            return;
          }

          hls.destroy();
          hlsInstance = null;
          setStatus('error');
          setErrorMessage('视频暂时无法播放，请重试或切换其他线路。');
        });

        hls.attachMedia(video);
      } catch {
        if (!cancelled) {
          setUsingHlsJs(false);
          setStatus('error');
          setErrorMessage('播放器引擎初始化失败，请重试。');
        }
      }
    };

    void setupPlayback();

    return () => {
      cancelled = true;
      if (qualityTimeout !== null) clearTimeout(qualityTimeout);
      const finalPos = Number.isFinite(video.currentTime)
        ? video.currentTime
        : lastKnownTimeRef.current;
      const finalDur =
        Number.isFinite(video.duration) && video.duration > 0
          ? video.duration
          : lastKnownDurationRef.current;
      if (finalPos > 0) {
        onProgressRef.current?.(finalPos, finalDur);
      }

      video.removeEventListener('loadedmetadata', handleLoadedMetadata);
      video.removeEventListener('canplay', handleCanPlay);
      video.removeEventListener('resize', handleResize);
      video.removeEventListener('timeupdate', handleTimeUpdate);
      video.removeEventListener('pause', handlePause);
      video.removeEventListener('ended', handleEnded);
      video.removeEventListener('error', handleNativeVideoError);
      video.removeEventListener('enterpictureinpicture', handleEnterPip);
      video.removeEventListener('leavepictureinpicture', handleLeavePip);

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
  }, [activeUrl, isHls, isLive, attempt, useProxy, canProxy, emitProgress, enforceHd]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      if (isEditableElement(event.target)) return;

      const video = videoRef.current;
      if (!video) return;

      const key = event.key;
      if (key === ' ' || event.code === 'Space') {
        if (enforceHd && classifyVideoDimensions(video.videoWidth, video.videoHeight) !== 'hd') return;
        event.preventDefault();
        if (video.paused) {
          void video.play().catch(() => {});
        } else {
          video.pause();
        }
        return;
      }

      if (key === 'ArrowLeft' && !isLiveRef.current) {
        event.preventDefault();
        const next = Math.max(0, (video.currentTime || 0) - 10);
        try {
          video.currentTime = next;
        } catch {
          // ignore
        }
        return;
      }

      if (key === 'ArrowRight' && !isLiveRef.current) {
        event.preventDefault();
        const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : Infinity;
        const next = Math.min(dur, (video.currentTime || 0) + 10);
        try {
          video.currentTime = next;
        } catch {
          // ignore
        }
        return;
      }

      if (key === 'ArrowUp') {
        event.preventDefault();
        video.muted = false;
        video.volume = Math.min(1, Math.round((video.volume + 0.1) * 10) / 10);
        return;
      }

      if (key === 'ArrowDown') {
        event.preventDefault();
        video.volume = Math.max(0, Math.round((video.volume - 0.1) * 10) / 10);
        return;
      }

      if (key === 'm' || key === 'M') {
        event.preventDefault();
        video.muted = !video.muted;
        return;
      }

      if (key === 'f' || key === 'F') {
        event.preventDefault();
        if (typeof document === 'undefined') return;
        if (document.fullscreenElement) {
          void document.exitFullscreen().catch(() => {});
        } else {
          const targetEl = stageRef.current ?? video;
          if (typeof targetEl.requestFullscreen === 'function') {
            void targetEl.requestFullscreen().catch(() => {});
          } else if (typeof video.requestFullscreen === 'function') {
            void video.requestFullscreen().catch(() => {});
          }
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
  }, [enforceHd]);

  const handleRetry = useCallback(() => {
    setUseProxy(false);
    setAttempt((count) => count + 1);
  }, []);

  const handleCycleRate = useCallback(() => {
    setLocalRate((prev) => {
      const next = getNextRate(prev);
      onPlaybackRateChange?.(next);
      return next;
    });
  }, [onPlaybackRateChange]);

  const handleToggleAspect = useCallback(() => {
    setLocalAspectMode((prev) => (prev === 'contain' ? 'cover' : 'contain'));
  }, []);

  const handleTogglePip = useCallback(() => {
    const video = videoRef.current;
    if (!video || typeof document === 'undefined' || !document.pictureInPictureEnabled) return;
    if (document.pictureInPictureElement === video) {
      void document.exitPictureInPicture().catch(() => {});
    } else if (typeof video.requestPictureInPicture === 'function') {
      void video.requestPictureInPicture().catch(() => {});
    }
  }, []);

  const handleCancelOutro = useCallback(() => {
    outroCountdownActiveRef.current = false;
    setOutroCancelled(true);
    setOutroCountdownSec(null);
  }, []);

  return (
    <View style={styles.shell}>
      <View
        ref={(node) => {
          stageRef.current = node as unknown as HTMLElement | null;
        }}
        style={styles.stage}
      >
        <video
          ref={videoRef}
          controls
          playsInline
          preload="metadata"
          poster={posterUrl || undefined}
          crossOrigin={useAnonymousCors ? 'anonymous' : undefined}
          aria-label={title}
          style={videoStyle}
        />

        {introToastText ? (
          <View pointerEvents="none" style={styles.introToast}>
            <Text style={styles.introToastText}>{introToastText}</Text>
          </View>
        ) : null}

        {outroCountdownSec !== null && outroCountdownSec > 0 ? (
          <View style={styles.outroCard}>
            <Text style={styles.outroText}>
              {`即将跳过片尾 · ${outroCountdownSec}s 后播下一集`}
            </Text>
            <View style={styles.outroActions}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="立即下一集"
                onPress={triggerOutroAdvance}
                style={styles.outroPrimaryBtn}
              >
                <Text style={styles.outroPrimaryText}>立即下一集</Text>
              </Pressable>
              <Pressable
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

        {status === 'loading' && (
          <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.loadingOverlay]}>
            <ActivityIndicator color={colors.bg.surface} />
            <Text accessibilityLiveRegion="polite" style={styles.statusText}>
              {useProxy ? '正在通过本地代理重试加载' : '正在加载视频'}
            </Text>
          </View>
        )}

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

      <View style={styles.toolbar}>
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
          {pipSupported ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={pipActive ? '退出画中画' : '开启画中画'}
              onPress={handleTogglePip}
              style={[styles.toolPill, pipActive && styles.toolPillActive]}
            >
              <Text style={styles.toolPillText}>{pipActive ? '退出PiP' : '画中画'}</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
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
    gap: spacing.xs + 2,
  },
  outroPrimaryBtn: {
    backgroundColor: colors.brand.primary,
    paddingHorizontal: spacing.md,
    minHeight: 30,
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
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    paddingHorizontal: spacing.sm + 2,
    minHeight: 30,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: radius.pill,
  },
  outroCancelText: {
    color: 'rgba(255, 255, 255, 0.86)',
    fontSize: typography.size.xs,
    fontWeight: '600',
  },
  loadingOverlay: {
    backgroundColor: 'rgba(11, 13, 16, 0.62)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.lg,
    gap: spacing.sm,
  },
  errorOverlay: {
    backgroundColor: 'rgba(11, 13, 16, 0.9)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.lg,
    gap: spacing.md,
  },
  statusText: {
    color: colors.bg.surface,
    fontSize: typography.size.sm,
    textAlign: 'center',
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
    paddingHorizontal: spacing.sm + 2,
    minHeight: 28,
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
