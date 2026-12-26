import { useEvent, useEventListener, useReleasingSharedObject } from 'expo';
import { createVideoPlayer, isPictureInPictureSupported, VideoView, type VideoTrack } from 'expo-video';
import { hasPlaybackHeadroom, PlaybackStandby } from './playbackStandby';
import { resolvePlaybackEpisode } from './videoPlaybackWarmup';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Image, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { classifyVideoDimensions, HD_QUALITY_ERROR } from '../../infrastructure/video/videoResolution';
import { colors, radius, resolveTouchHitSlop, spacing, typography } from '../../theme/tokens';
import type { VideoFrameResolution, VideoPlayerProps } from './videoPlayerTypes';
import { VideoLoadingOverlay } from './VideoLoadingOverlay';
import {
  buildNativeBufferOptions,
  buildNativeSeekTolerance,
  resolveVideoLoadingPresentation,
  shouldShowAmbientPoster,
  VIDEO_BUFFERING_DEBOUNCE_MS,
} from './videoPlaybackTuning';

export type { VideoPlayerDisplayControls, VideoPlayerProps } from './videoPlayerTypes';

const standby = new PlaybackStandby<ReturnType<typeof createVideoPlayer>>();
const INITIAL_SEEK_THRESHOLD_SEC = 3;
const PROGRESS_THROTTLE_MS = 3000;
const OUTRO_MIN_DURATION_SEC = 90;
const OUTRO_COUNTDOWN_START_SEC = 3;
const HD_TRACK_DISCOVERY_TIMEOUT_MS = 18_000;
const HD_TRACK_POLL_INTERVAL_MS = 80;

type HdGate = 'checking' | 'verified' | 'belowHd' | 'unknown';

function classifyTrack(track: VideoTrack | null | undefined) {
  return track ? classifyVideoDimensions(track.size.width, track.size.height) : 'unknown';
}

function resolveContentType(mediaUrl: string, type: 'hls' | 'progressive'): 'hls' | 'progressive' {
  if (type === 'hls' || /\.m3u8(?:\?|$)/i.test(mediaUrl)) {
    return 'hls';
  }
  return 'progressive';
}

function normalizeRate(rate?: number): number {
  if (typeof rate === 'number' && Number.isFinite(rate) && rate >= 0.5 && rate <= 4) {
    return rate;
  }
  return 1;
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
  const playbackKey = `${props.type}:${props.mediaUrl}:${props.enforceHd === true}`;
  const [retry, setRetry] = useState<{ playbackKey: string; count: number; positionSec?: number } | null>(null);
  const currentRetry = retry?.playbackKey === playbackKey ? retry : null;
  return (
    <PlaybackAttempt
      key={`${playbackKey}:${currentRetry?.count ?? 0}`}
      {...props}
      initialPositionSec={currentRetry?.positionSec ?? props.initialPositionSec}
      onRetry={(positionSec) => setRetry({
        playbackKey,
        count: (currentRetry?.count ?? 0) + 1,
        positionSec: positionSec ?? currentRetry?.positionSec,
      })}
    />
  );
}

function PlaybackAttempt({
  mediaUrl,
  type,
  title,
  enforceHd = false,
  posterUrl,
  isLive = false,
  autoPlay = true,
  initialPositionSec,
  initialMuted = false,
  initialVolume = 1,
  playbackRate,
  skipIntroSec = 0,
  skipOutroSec = 0,
  aspectMode = 'contain',
  autoPipOnBackground = false,
  integratedControls = false,
  hasNextEpisode = false,
  nextEpisodeUrl,
  nextEpisodeType,
  nextEpisodeTitle,
  nextEpisodePosterUrl,
  onNextEpisode,
  onPlaybackRateChange,
  onDisplayControlsChange,
  onTimeSnapshot,
  onProgress,
  onEnded,
  onSwitchLine,
  hasAlternateLines = false,
  onRetry,
}: VideoPlayerProps & { onRetry: (positionSec?: number) => void }) {
  const contentType = resolveContentType(mediaUrl, type);
  const initialRate = normalizeRate(playbackRate);
  const viewRef = useRef<VideoView>(null);
  const [supportsPip] = useState(() => integratedControls && isPictureInPictureSupported());
  const [pipActive, setPipActive] = useState(false);

  const [introToastText, setIntroToastText] = useState<string | null>(null);
  const [outroCountdownSec, setOutroCountdownSec] = useState<number | null>(null);
  const [outroCancelled, setOutroCancelled] = useState(false);
  const [hdGate, setHdGate] = useState<HdGate>(enforceHd ? 'checking' : 'verified');
  const [resolution, setResolution] = useState<VideoFrameResolution>();
  const hdGateRef = useRef(hdGate);
  const hadVideoFrameRef = useRef(false);
  const wasMutedRef = useRef(initialMuted);

  const onProgressRef = useRef(onProgress);
  const onTimeSnapshotRef = useRef(onTimeSnapshot);
  const onEndedRef = useRef(onEnded);
  const onNextEpisodeRef = useRef(onNextEpisode);
  const onPlaybackRateChangeRef = useRef(onPlaybackRateChange);
  const initialPositionRef = useRef(initialPositionSec);
  const skipIntroSecRef = useRef(skipIntroSec);
  const skipOutroSecRef = useRef(skipOutroSec);
  const hasNextEpisodeRef = useRef(hasNextEpisode);
  const outroCancelledRef = useRef(outroCancelled);

  const hasSeekedInitialRef = useRef(false);
  const hasAutoSkippedOutroRef = useRef(false);
  const outroCountdownActiveRef = useRef(false);
  const lastProgressSentAtRef = useRef(0);
  const lastPositionRef = useRef(0);
  const lastDurationRef = useRef(0);

  onProgressRef.current = onProgress;
  onTimeSnapshotRef.current = onTimeSnapshot;
  onEndedRef.current = onEnded;
  onNextEpisodeRef.current = onNextEpisode;
  onPlaybackRateChangeRef.current = onPlaybackRateChange;
  initialPositionRef.current = initialPositionSec;
  skipIntroSecRef.current = skipIntroSec;
  skipOutroSecRef.current = skipOutroSec;
  hasNextEpisodeRef.current = hasNextEpisode;
  outroCancelledRef.current = outroCancelled;

  const player = useReleasingSharedObject(() => {
    const instance = standby.take(mediaUrl) ?? createVideoPlayer({
      uri: mediaUrl, contentType, metadata: { title, artwork: posterUrl || undefined },
    });
    instance.timeUpdateEventInterval = 1;
    instance.preservesPitch = true;
    try {
      instance.bufferOptions = buildNativeBufferOptions(isLive, mediaUrl);
      instance.seekTolerance = buildNativeSeekTolerance();
    } catch {
      // Older runtimes may lack buffer options.
    }
    if (!isLive) instance.playbackRate = initialRate;
    instance.muted = enforceHd || initialMuted;
    if (Number.isFinite(initialVolume)) instance.volume = Math.min(1, Math.max(0, initialVolume));
    return instance;
  }, [mediaUrl, contentType]);

  useEffect(() => {
    if (enforceHd || autoPlay) player.play();
    return () => player.pause();
  }, [player, enforceHd, autoPlay]);

  const { status } = useEvent(player, 'statusChange', { status: player.status });
  const { isPlaying } = useEvent(player, 'playingChange', { isPlaying: player.playing });
  const { muted } = useEvent(player, 'mutedChange', { muted: player.muted });
  const { volume } = useEvent(player, 'volumeChange', { volume: player.volume });
  const [hasBeenReady, setHasBeenReady] = useState(false);
  const [hadFirstFrame, setHadFirstFrame] = useState(false);
  const [hasHeadroom, setHasHeadroom] = useState(false);
  const [foreground, setForeground] = useState(() => AppState.currentState !== 'background');
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => setForeground(state === 'active'));
    return () => subscription.remove();
  }, []);
  const [buffering, setBuffering] = useState(false);
  useEffect(() => {
    setHasBeenReady(false);
    setHadFirstFrame(false);
    setBuffering(false);
  }, [mediaUrl]);
  useEffect(() => {
    if (status === 'readyToPlay') setHasBeenReady(true);
  }, [status]);
  useEffect(() => {
    if (!hasBeenReady || status !== 'loading') {
      setBuffering(false);
      return;
    }
    const timer = setTimeout(() => setBuffering(true), VIDEO_BUFFERING_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [hasBeenReady, status]);
  const playbackError = status === 'error';
  const canPrefetch = foreground && hadFirstFrame && hasHeadroom && !buffering && !playbackError;
  const candidateRef = useRef<{ uri: string; discard(): void } | null>(null);
  const releaseCandidate = useCallback(() => {
    candidateRef.current?.discard();
    candidateRef.current = null;
  }, []);
  // 清理跟随播放目标的生命周期。拖动或缓冲时已准备好的四秒数据无需再下载。
  useEffect(() => releaseCandidate, [releaseCandidate, mediaUrl, nextEpisodeUrl, nextEpisodeType, type]);
  useEffect(() => {
    if (!foreground || playbackError || isLive || !nextEpisodeUrl || nextEpisodeUrl === mediaUrl) {
      releaseCandidate();
      return;
    }
    const pending = candidateRef.current;
    if (pending) {
      if (canPrefetch || standby.isReady(pending.uri)) return;
      if (!hasHeadroom) {
        releaseCandidate();
        return;
      }
      // 已缓存区间内跳转时 ExoPlayer 也可能短暂进入 loading。
      // 给已发出的首片一次完成的机会，持续卡顿时仍然中止未完成的下载。
      const timer = setTimeout(() => {
        if (candidateRef.current === pending && !standby.isReady(pending.uri)) releaseCandidate();
      }, 350);
      return () => clearTimeout(timer);
    }
    if (!canPrefetch) return;
    const controller = new AbortController();
    void resolvePlaybackEpisode(nextEpisodeUrl, controller.signal).then((uri) => {
      if (controller.signal.aborted || uri === mediaUrl) return;
      const discard = standby.prepare(uri, () => {
        const candidate = createVideoPlayer({
          uri,
          contentType: resolveContentType(uri, nextEpisodeType ?? type),
          metadata: { title: nextEpisodeTitle, artwork: (nextEpisodePosterUrl ?? posterUrl) || undefined },
        });
        try {
          candidate.muted = true;
          candidate.bufferOptions = {
            ...buildNativeBufferOptions(false, uri),
            preferredForwardBufferDuration: 4,
            maxBufferBytes: 6 * 1024 * 1024,
            prioritizeTimeOverSizeThreshold: false,
          };
        } catch (error) {
          candidate.release();
          throw error;
        }
        return candidate;
      });
      candidateRef.current = { uri, discard };
    }).catch(() => {}); // 资源不足、解析失败时仍可正常冷启动。
    return () => controller.abort();
  }, [canPrefetch, hasHeadroom, foreground, playbackError, isLive, nextEpisodeUrl, nextEpisodeType, nextEpisodeTitle,
    mediaUrl, type, posterUrl, nextEpisodePosterUrl, releaseCandidate]);
  const ready =
    hdGate === 'verified' &&
    (status === 'readyToPlay' || (hasBeenReady && status === 'loading'));
  const outroCountdownActive = outroCountdownSec !== null && outroCountdownSec > 0;

  const enterFullscreen = useCallback(async () => {
    if (!viewRef.current) throw new Error('The video view is unavailable.');
    await viewRef.current.enterFullscreen();
  }, []);

  const togglePictureInPicture = useCallback(async () => {
    const view = viewRef.current;
    if (!view || hdGateRef.current !== 'verified') return;
    if (pipActive) {
      // Android 端 expo-video 暂不支持以编程方式退出 PiP，仅由系统浮窗关闭
      if (Platform.OS === 'android') return;
      try {
        await view.stopPictureInPicture();
      } catch {
        // ignore unsupported platform stopPiP
      }
    } else {
      await view.startPictureInPicture();
    }
  }, [pipActive]);

  const togglePlayback = useCallback(() => {
    if (!ready || hdGateRef.current !== 'verified') return;
    if (player.playing) {
      player.pause();
    } else {
      if (!isLive && player.duration > 0 && player.currentTime >= player.duration) player.replay();
      player.play();
    }
  }, [ready, player, isLive]);

  const setVolume = useCallback((level: number) => {
    if (!ready || hdGateRef.current !== 'verified' || !Number.isFinite(level)) return;
    player.volume = Math.max(0, Math.min(level, 1));
    player.muted = false;
  }, [ready, player]);

  const toggleMute = useCallback(() => {
    if (!ready || hdGateRef.current !== 'verified') return;
    if (player.volume === 0) setVolume(1);
    else player.muted = !player.muted;
  }, [ready, player, setVolume]);

  const updateSnapshot = useCallback((position: number, duration: number) => {
    if (!Number.isFinite(position) || position < 0) return;
    const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : 0;
    lastPositionRef.current = position;
    if (safeDuration > 0) lastDurationRef.current = safeDuration;
    onTimeSnapshotRef.current?.(position, safeDuration);
  }, []);

  const seekTo = useCallback((seconds: number) => {
    if (!ready || hdGateRef.current !== 'verified' || isLive || !Number.isFinite(seconds)) return;
    const rawDuration = player.duration;
    const duration =
      Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : lastDurationRef.current;
    if (!Number.isFinite(duration) || duration <= 0) return;
    const target = Math.max(0, Math.min(seconds, duration));
    try {
      player.currentTime = target;
    } catch {
      return;
    }
    updateSnapshot(target, duration);
    if (!player.playing) onProgressRef.current?.(target, duration);
  }, [ready, player, updateSnapshot, isLive]);

  useEffect(() => {
    onDisplayControlsChange?.({
      ready,
      canPrefetch,
      playing: ready && isPlaying,
      muted: muted || volume === 0,
      volume,
      togglePlayback,
      seekTo,
      setVolume,
      toggleMute,
      outroCountdownActive,
      mediaFormat: contentType,
      resolution: ready ? resolution : undefined,
      enterFullscreen: ready && !integratedControls ? enterFullscreen : undefined,
      togglePictureInPicture: ready && supportsPip ? togglePictureInPicture : undefined,
      pictureInPictureActive: pipActive,
      viaProxy: false,
    });
  }, [
    contentType, ready, canPrefetch, resolution, integratedControls, enterFullscreen, onDisplayControlsChange,
    supportsPip, pipActive, togglePictureInPicture,
    isPlaying, muted, volume, togglePlayback, seekTo, setVolume, toggleMute, outroCountdownActive,
  ]);

  useEffect(() => () => onDisplayControlsChange?.(null), [onDisplayControlsChange]);

  const updateHdGate = useCallback((next: HdGate) => {
    const previous = hdGateRef.current;
    if (previous === next || previous === 'belowHd' || previous === 'unknown') return;
    if (previous === 'verified') wasMutedRef.current = player.muted;
    hdGateRef.current = next;
    player.muted = next === 'verified' ? wasMutedRef.current : true;
    if (next === 'belowHd' || next === 'unknown') player.pause();
    setHdGate(next);
  }, [player]);

  const verifyHdTrack = useCallback((track: VideoTrack | null, tracks: VideoTrack[]) => {
    const supportedTracks = tracks.filter((candidate) => candidate.isSupported !== false);
    // A single iOS asset track without a rendition URL has native asset dimensions.
    // A list of advertised adaptive renditions cannot identify the track in use.
    const measuredTrack = track ?? (
      Platform.OS === 'ios' && hadVideoFrameRef.current &&
      supportedTracks.length === 1 && !supportedTracks[0]?.url ? supportedTracks[0] : null
    );
    const quality = classifyTrack(measuredTrack);
    const displayTrack = measuredTrack ?? (supportedTracks.length === 1 ? supportedTracks[0] : null);
    if (displayTrack && displayTrack.size.width > 0 && displayTrack.size.height > 0) {
      const { width, height } = displayTrack.size;
      setResolution((current) => current?.width === width && current.height === height ? current : { width, height });
    }
    if (!enforceHd || hdGateRef.current === 'belowHd' || hdGateRef.current === 'unknown') return;
    if (quality === 'hd') {
      updateHdGate('verified');
      return;
    }
    if ((quality === 'sd' && hdGateRef.current === 'verified') ||
      (supportedTracks.length > 0 && supportedTracks.every((candidate) => classifyTrack(candidate) === 'sd'))) {
      updateHdGate('belowHd');
      return;
    }
    updateHdGate('checking');
  }, [enforceHd, updateHdGate]);

  useEventListener(player, 'videoTrackChange', ({ videoTrack }) => {
    verifyHdTrack(videoTrack, player.availableVideoTracks);
  });

  useEventListener(player, 'sourceLoad', ({ availableVideoTracks }) => {
    verifyHdTrack(player.videoTrack, availableVideoTracks);
  });

  useEffect(() => {
    if (!enforceHd || hdGate !== 'checking' || playbackError) return;
    const verify = () => verifyHdTrack(player.videoTrack, player.availableVideoTracks);
    verify();
    const poll = setInterval(verify, HD_TRACK_POLL_INTERVAL_MS);
    const deadline = setTimeout(() => {
      verify();
      if (hdGateRef.current === 'checking') {
        updateHdGate(classifyTrack(player.videoTrack) === 'sd' ? 'belowHd' : 'unknown');
      }
    }, HD_TRACK_DISCOVERY_TIMEOUT_MS);
    return () => {
      clearInterval(poll);
      clearTimeout(deadline);
    };
  }, [enforceHd, hdGate, playbackError, player, updateHdGate, verifyHdTrack]);

  useEffect(() => {
    if (isLive) return;
    const nextRate = normalizeRate(playbackRate);
    try {
      player.playbackRate = nextRate;
    } catch {
      // ignore if player is not ready for rate change
    }
  }, [player, playbackRate, isLive]);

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

    if (lastDurationRef.current > 0) {
      lastPositionRef.current = lastDurationRef.current;
      onProgressRef.current?.(lastDurationRef.current, lastDurationRef.current);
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

  useEffect(() => {
    if (status !== 'readyToPlay' || hdGate !== 'verified' || hasSeekedInitialRef.current) return;
    hasSeekedInitialRef.current = true;
    if (enforceHd && !autoPlay) player.pause();
    if (isLive) return;

    const duration = player.duration;
    updateSnapshot(player.currentTime, duration);
    const initPos =
      typeof initialPositionRef.current === 'number' &&
      Number.isFinite(initialPositionRef.current)
        ? Math.max(0, initialPositionRef.current)
        : 0;
    const introSec =
      typeof skipIntroSecRef.current === 'number' && Number.isFinite(skipIntroSecRef.current)
        ? Math.max(0, skipIntroSecRef.current)
        : 0;

    if (introSec > 0 && initPos < introSec) {
      const target =
        Number.isFinite(duration) && duration > 10
          ? Math.min(introSec, Math.max(0, duration - 5))
          : introSec;
      if (target > 1) {
        try {
          player.currentTime = target;
          updateSnapshot(target, duration);
          setIntroToastText(`已自动跳过片头 ${formatClock(target)}`);
        } catch {
          // ignore unseekable stream error
        }
      }
      return;
    }

    if (initPos > INITIAL_SEEK_THRESHOLD_SEC) {
      const clamped =
        Number.isFinite(duration) && duration > 0
          ? Math.min(initPos, Math.max(0, duration - 2))
          : initPos;
      if (clamped > INITIAL_SEEK_THRESHOLD_SEC) {
        try {
          player.currentTime = clamped;
          updateSnapshot(clamped, duration);
        } catch {
          // ignore unseekable stream error
        }
      }
    } else if (enforceHd && player.currentTime > 1) {
      try {
        player.currentTime = initPos;
        updateSnapshot(initPos, duration);
      } catch {
        // Some streams do not support seeking after validation.
      }
    }
  }, [status, hdGate, isLive, player, enforceHd, autoPlay, updateSnapshot]);

  useEventListener(player, 'playbackRateChange', ({ playbackRate: nextRate }) => {
    if (!isLive && Number.isFinite(nextRate) && nextRate > 0) {
      onPlaybackRateChangeRef.current?.(nextRate);
    }
  });

  useEventListener(player, 'timeUpdate', ({ currentTime, bufferedPosition }) => {
    if (hdGateRef.current !== 'verified' || hasAutoSkippedOutroRef.current || !Number.isFinite(currentTime) || currentTime < 0) return;
    const duration =
      Number.isFinite(player.duration) && player.duration > 0 ? player.duration : 0;
    updateSnapshot(currentTime, duration);
    if (!isLive) {
      setHasHeadroom((started) =>
        hasPlaybackHeadroom(currentTime, bufferedPosition, duration, initialRate, started)
      );
    }

    const now = Date.now();
    if (now - lastProgressSentAtRef.current >= PROGRESS_THROTTLE_MS) {
      lastProgressSentAtRef.current = now;
      onProgressRef.current?.(currentTime, duration);
    }

    const outroSec = skipOutroSecRef.current;
    if (
      !isLive &&
      player.playing &&
      outroSec > 0 &&
      hasNextEpisodeRef.current &&
      !outroCancelledRef.current &&
      duration > OUTRO_MIN_DURATION_SEC
    ) {
      const remaining = duration - currentTime;
      if (remaining <= outroSec && remaining > 0.8) {
        if (!outroCountdownActiveRef.current) {
          outroCountdownActiveRef.current = true;
          setOutroCountdownSec(OUTRO_COUNTDOWN_START_SEC);
        }
      } else if (outroCountdownActiveRef.current && remaining > outroSec + 2) {
        outroCountdownActiveRef.current = false;
        setOutroCountdownSec(null);
      }
    }
  });

  useEventListener(player, 'playingChange', ({ isPlaying }) => {
    if (isPlaying) return;
    if (outroCountdownActiveRef.current) {
      outroCountdownActiveRef.current = false;
      setOutroCountdownSec(null);
    }
    if (lastPositionRef.current > 0) {
      onProgressRef.current?.(lastPositionRef.current, lastDurationRef.current);
    }
  });

  useEventListener(player, 'playToEnd', () => {
    if (hdGateRef.current !== 'verified' || hasAutoSkippedOutroRef.current) return;
    outroCountdownActiveRef.current = false;
    setOutroCountdownSec(null);
    if (lastDurationRef.current > 0) {
      lastPositionRef.current = lastDurationRef.current;
      onProgressRef.current?.(lastDurationRef.current, lastDurationRef.current);
    } else if (lastPositionRef.current > 0) {
      onProgressRef.current?.(lastPositionRef.current, lastDurationRef.current);
    }
    onEndedRef.current?.();
  });

  useEffect(() => {
    return () => {
      if (lastPositionRef.current > 0) {
        onProgressRef.current?.(lastPositionRef.current, lastDurationRef.current);
      }
    };
  }, []);

  const handleCancelOutro = useCallback(() => {
    outroCountdownActiveRef.current = false;
    setOutroCancelled(true);
    setOutroCountdownSec(null);
  }, []);

  const blockedByHd = hdGate === 'belowHd' || hdGate === 'unknown';
  const frameStyle = integratedControls ? styles.integratedFrame : styles.frame;
  if (playbackError || blockedByHd) {
    const errorText = hdGate === 'belowHd'
      ? HD_QUALITY_ERROR
      : hdGate === 'unknown'
        ? '暂时无法确认这条线路的画质，请重试或切换线路。'
        : '视频暂时无法播放。请重试或切换线路。';
    return (
      <View style={[frameStyle, styles.statusPanel]}>
        <Text accessibilityRole="alert" style={styles.statusText}>
          {errorText}
        </Text>
        <View style={styles.errorActions}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="重试播放"
            onPress={() => onRetry(lastPositionRef.current > 0 || lastDurationRef.current > 0 ? lastPositionRef.current : undefined)}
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
    );
  }

  const checkingHd = hdGate === 'checking';
  const showAmbientPoster = shouldShowAmbientPoster({ posterUrl, ready, resolution });
  return (
    <View style={frameStyle}>
      {showAmbientPoster && posterUrl ? (
        <Image
          source={{ uri: posterUrl }}
          resizeMode="cover"
          blurRadius={Platform.OS === 'android' ? 18 : 24}
          style={[StyleSheet.absoluteFill, styles.ambientPosterBackdrop]}
        />
      ) : null}
      <VideoView
        ref={viewRef}
        player={player}
        nativeControls={!integratedControls && !checkingHd}
        allowsPictureInPicture={supportsPip && !checkingHd}
        startsPictureInPictureAutomatically={Boolean(
          autoPipOnBackground && supportsPip && !checkingHd && !isLive
        )}
        onPictureInPictureStart={() => setPipActive(true)}
        onPictureInPictureStop={() => setPipActive(false)}
        fullscreenOptions={{ enable: !integratedControls && !checkingHd }}
        contentFit={aspectMode}
        accessibilityLabel={title}
        accessibilityElementsHidden={checkingHd}
        importantForAccessibility={checkingHd ? 'no-hide-descendants' : 'auto'}
        surfaceType={(integratedControls || enforceHd) && Platform.OS === 'android' ? 'textureView' : undefined}
        onFirstFrameRender={() => {
          hadVideoFrameRef.current = true;
          setHadFirstFrame(true);
          verifyHdTrack(player.videoTrack, player.availableVideoTracks);
        }}
        style={[styles.video, checkingHd && styles.hiddenVideo]}
      />

      {isLive && !integratedControls ? (
        <View pointerEvents="none" style={styles.liveBadge}>
          <View style={styles.liveDot} />
          <Text style={styles.liveText}>LIVE</Text>
        </View>
      ) : null}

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

      <VideoLoadingOverlay
        {...resolveVideoLoadingPresentation({
          isError: playbackError || blockedByHd,
          isLoading: !hasBeenReady && (status === 'idle' || status === 'loading'),
          hasFirstFrame: hadFirstFrame || (hasBeenReady && status === 'readyToPlay'),
          autoPlay,
          buffering,
          checkingHd,
          isLive,
        })}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  integratedFrame: {
    width: '100%',
    height: '100%',
    backgroundColor: '#0B0D10',
    overflow: 'hidden',
  },
  frame: {
    width: '100%',
    aspectRatio: 16 / 9,
    backgroundColor: '#0B0D10',
    overflow: 'hidden',
    borderRadius: radius.control,
    position: 'relative',
  },
  video: {
    width: '100%',
    height: '100%',
  },
  hiddenVideo: {
    opacity: 0,
  },
  ambientPosterBackdrop: {
    opacity: 0.42,
    transform: [{ scale: 1.12 }],
  },
  statusPanel: {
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
    minHeight: 44,
    justifyContent: 'center',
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
    minHeight: 44,
    justifyContent: 'center',
    borderRadius: radius.pill,
  },
  switchLineText: {
    color: colors.bg.surface,
    fontSize: typography.size.sm,
    fontWeight: '600',
  },
  liveBadge: {
    position: 'absolute',
    top: spacing.sm,
    left: spacing.sm,
    zIndex: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.status.danger,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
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
    bottom: 54,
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
});
