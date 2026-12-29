import { useEvent, useEventListener, useReleasingSharedObjectWithLifecycle } from 'expo';
import { createVideoPlayer, isPictureInPictureSupported, VideoView, type BufferOptions, type VideoTrack } from 'expo-video';
import { hasPlaybackHeadroom, PlaybackStandby } from './playbackStandby';
import { NativeVideoProgress } from './nativeVideoProgress';
import { AndroidDramaStage, PlaybackSurface } from './AndroidDramaStage';
import { useNativeDetail } from '../../platform/nativeDetail';
import { useVideoEnhancement } from './useVideoEnhancement';
import {
  createMutedStandby, createPlaybackPlayer, dramaSessionArtwork, monitorDramaOpening, nativeDramaQueue,
  releasePlaybackPlayer, takeNativeDrama,
} from './dramaOpening';
import { canReuseDramaPlayer, type DramaTarget } from './nativeDramaQueue';
import { updateNativePlaybackStatus } from './nativePlaybackStatus';
import { canPrepareNativeFile, resolvePlaybackEpisode } from './videoPlaybackWarmup';
import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { AppState, Image, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { classifyVideoDimensions, HD_QUALITY_ERROR } from '../../infrastructure/video/videoResolution';
import { colors, radius, resolveTouchHitSlop, spacing, typography } from '../../theme/tokens';
import type { VideoFrameResolution, VideoPlayerProps } from './videoPlayerTypes';
import { declaredBitrate, nativeQualityChoices, selectedQualityChoice, type VideoQualityInfo } from './videoQuality';
import { VideoLoadingOverlay } from './VideoLoadingOverlay';
import {
  buildNativeBufferOptions,
  buildNativeSeekTolerance,
  dramaStartBufferSeconds,
  hasPlaybackTimeline,
  isLocalVideoFile,
  resolveVideoLoadingPresentation,
  shouldShowAmbientPoster,
  shouldLimitVideoPrefetch,
  VIDEO_BUFFERING_DEBOUNCE_MS,
} from './videoPlaybackTuning';

export type { VideoPlayerDisplayControls, VideoPlayerProps } from './videoPlayerTypes';

const standby = new PlaybackStandby<ReturnType<typeof createVideoPlayer>>();
const INITIAL_SEEK_THRESHOLD_SEC = 3;
const DRAMA_BUFFER_RESTORE_MS = 720;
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
  const attempt = (
    <PlaybackAttempt
      key={`${playbackKey}:${currentRetry?.count ?? 0}`}
      {...props}
      retried={Boolean(currentRetry)}
      initialPositionSec={currentRetry?.positionSec ?? props.initialPositionSec}
      onRetry={(positionSec) => setRetry({
        playbackKey,
        count: (currentRetry?.count ?? 0) + 1,
        positionSec: positionSec ?? currentRetry?.positionSec,
      })}
    />
  );
  return Platform.OS === 'android' && props.shortDrama && props.integratedControls && !props.isLive
    ? <AndroidDramaStage>{attempt}</AndroidDramaStage>
    : attempt;
}

function PlaybackAttempt({
  mediaUrl,
  qualityPreference = 'auto',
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
  shortDrama = false,
  deferFeedback = false,
  nextEpisodeUrl,
  nextEpisodeType,
  nextEpisodeTitle,
  nextEpisodePosterUrl,
  followingDrama,
  onNextEpisode,
  onPlaybackRateChange,
  onDisplayControlsChange,
  onTimeSnapshot,
  onProgress,
  onEnded,
  onSwitchLine,
  hasAlternateLines = false,
  onRetry,
  retried,
}: VideoPlayerProps & { onRetry: (positionSec?: number) => void; retried: boolean }) {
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
  const [enhance] = useVideoEnhancement();
  const [sdr, setSdr] = useState(false);
  const [qualityInfo, setQualityInfo] = useState<VideoQualityInfo>();
  const appliedLimit = useRef<string | null>(null);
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
  const [progress] = useState(() => new NativeVideoProgress());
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

  const owner = useRef({}).current;
  const onlineVod = !isLive && !shortDrama && !isLocalVideoFile(mediaUrl);
  const androidVod = Platform.OS === 'android' && onlineVod;
  const androidDrama = Platform.OS === 'android' && shortDrama && !isLive && !enforceHd;
  const fileQueue = androidDrama && canPrepareNativeFile(mediaUrl, nextEpisodeUrl);
  // 已有候播接管且旧集清空后，可以把下一份完整文件装入同一纹理，省去重新挂载和等布局。
  const stagedFile = fileQueue && integratedControls;
  const reusable = androidDrama && canReuseDramaPlayer(contentType, mediaUrl, stagedFile);
  const sampleOnStart = androidDrama && Boolean(nextEpisodeUrl);
  const sampling = useRef(sampleOnStart);
  const tookStandby = useRef(false);
  const playFromStart = autoPlay && (initialPositionSec ?? 0) < INITIAL_SEEK_THRESHOLD_SEC && skipIntroSec <= 0;
  const restoreBuffer = useRef<BufferOptions | null>(null);
  const makePlayer = () => {
    const waiting = shortDrama
      ? takeNativeDrama(owner, mediaUrl, nextEpisodeUrl, androidDrama && playFromStart && contentType === 'hls')
      : standby.take(mediaUrl);
    const instance = waiting ?? createPlaybackPlayer(createVideoPlayer, {
      uri: mediaUrl, contentType,
      metadata: { title, artwork: shortDrama ? dramaSessionArtwork(posterUrl) : posterUrl || undefined },
    });
    if (reusable) nativeDramaQueue.attach(owner, instance);
    tookStandby.current = sampleOnStart && Boolean(waiting);
    instance.timeUpdateEventInterval = sampleOnStart ? 0 : 1;
    instance.preservesPitch = true;
    try {
      if (!onlineVod) {
        const normal = buildNativeBufferOptions(isLive, mediaUrl, { shortDrama });
        // 连滑时不要为很快会跳过的一集下载几十秒。冷开、续播、跳片头沿用完整缓冲。
        restoreBuffer.current = tookStandby.current && contentType === 'hls' && playFromStart ? normal : null;
        instance.bufferOptions = restoreBuffer.current
          ? { ...normal, preferredForwardBufferDuration: dramaStartBufferSeconds(initialRate) }
          : normal;
      }
      instance.seekTolerance = buildNativeSeekTolerance();
    } catch {
      // Older runtimes may lack buffer options.
    }
    if (!isLive) instance.playbackRate = initialRate;
    instance.muted = enforceHd || initialMuted;
    if (Number.isFinite(initialVolume)) instance.volume = Math.min(1, Math.max(0, initialVolume));
    return instance;
  };
  const player = useReleasingSharedObjectWithLifecycle({
    factory: makePlayer,
    release: (previous) => {
      if (!reusable) return releasePlaybackPlayer(previous);
      nativeDramaQueue.retire(owner, previous, pipActive ? undefined : (retired) => {
        retired.pause();
        // This player may be assigned to a different episode or even a new series.
        if (appliedLimit.current) retired.maxResolution = null;
        retired.muted = true;
        retired.timeUpdateEventInterval = 0;
        return retired.replaceAsync(null);
      });
    },
  }, [mediaUrl, contentType]);

  // 连滑时原生首帧通知可能比视图卸载更晚到，不能再读取已交还或释放的播放器。
  const mountedPlayer = useRef<typeof player | null>(null);
  useLayoutEffect(() => {
    mountedPlayer.current = player;
    return () => { mountedPlayer.current = null; };
  }, [player]);

  const limit = selectedQualityChoice(qualityInfo?.choices, qualityPreference);
  useEffect(() => {
    if (contentType !== 'hls' || mountedPlayer.current !== player) return;
    const key = limit ? `${limit.width}x${limit.height}` : null;
    if (appliedLimit.current === key) return;
    try {
      player.maxResolution = limit ? { width: limit.width, height: limit.height } : null;
      appliedLimit.current = key;
    } catch {
      // Older native builds can still play using the system's adaptive selection.
      setQualityInfo(prev => prev && { ...prev, choices: [] });
      appliedLimit.current = null;
    }
  }, [player, contentType, limit]);

  useEffect(() => {
    const normal = restoreBuffer.current;
    if (!normal) return;
    const timer = setTimeout(() => {
      restoreBuffer.current = null;
      try {
        player.bufferOptions = normal;
      } catch {
        // 兼容不支持动态调整缓冲的旧运行环境。
      }
    }, DRAMA_BUFFER_RESTORE_MS);
    return () => clearTimeout(timer);
  }, [player]);

  // 只在订阅时读取初值，避免每次进度和手势更新都跨到原生读取属性。
  const initialEvents = useMemo(() => ({
    playing: { isPlaying: player.playing },
    muted: { muted: player.muted },
    volume: { volume: player.volume },
  }), [player]);
  const [{ status, seeking }, updateStatus] = useReducer(updateNativePlaybackStatus, player,
    (current) => ({ status: current.status, seeking: false }));
  useEventListener(player, 'statusChange', (event) => updateStatus(event.status));
  const { isPlaying } = useEvent(player, 'playingChange', initialEvents.playing);
  const { muted } = useEvent(player, 'mutedChange', initialEvents.muted);
  const { volume } = useEvent(player, 'volumeChange', initialEvents.volume);
  useEffect(() => {
    // 首片或候播可能在渲染与订阅之间就绪。补读一次，避免漏掉首次 ready 后无法识别卡顿。
    if (onlineVod) updateStatus(player.status);
  }, [player, onlineVod]);
  useEffect(() => {
    if (enforceHd || autoPlay) player.play();
    return () => player.pause();
  }, [player, enforceHd, autoPlay]);
  const [hasBeenReady, setHasBeenReady] = useState(false);
  const [hadFirstFrame, setHadFirstFrame] = useState(false);
  const [hasHeadroom, setHasHeadroom] = useState(false);
  const [foreground, setForeground] = useState(() => AppState.currentState !== 'background');
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => setForeground(state === 'active'));
    return () => subscription.remove();
  }, []);
  const [buffering, setBuffering] = useState(false);
  const [lowMemory, setLowMemory] = useState(false);
  useEffect(() => {
    if (!onlineVod) return;
    const subscription = AppState.addEventListener('memoryWarning', () => setLowMemory(true));
    return () => subscription.remove();
  }, [onlineVod]);
  // 在 play() 前更新当前播放器。倍速变化时原地扩充前向缓冲，不重新装载片源。
  // ExoPlayer 跳转和卡顿恢复共用起播门槛。拖动、续播、跳片头仍按 0.5 秒拉起。
  const recovering = androidVod && hadFirstFrame && buffering && status === 'loading' && !seeking;
  useLayoutEffect(() => {
    if (!onlineVod) return;
    try {
      player.bufferOptions = buildNativeBufferOptions(false, mediaUrl, { rate: initialRate, recovering, lowMemory });
    } catch {
      // 旧运行环境不支持动态调整时保留播放器默认值。
    }
  }, [player, onlineVod, mediaUrl, initialRate, recovering, lowMemory]);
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
  const [bindingFailed, setBindingFailed] = useState(false);
  const playbackError = bindingFailed || status === 'error';
  // Android 快速切集时，旧纹理可能在解码器初始化期间被撤下。
  // 仅为选中后首帧前失败的本地文件重新挂载一次。沿用已下载文件，不重新取地址。
  const recoverLocal = androidDrama && integratedControls && foreground && playFromStart && playbackError &&
    !retried && !hadFirstFrame && mediaUrl.startsWith('file:///');
  const blockedByHd = hdGate === 'belowHd' || hdGate === 'unknown';
  const failed = !recoverLocal && (playbackError || blockedByHd);
  const retryRef = useRef(onRetry);
  retryRef.current = onRetry;
  useEffect(() => {
    if (!androidDrama || !foreground || hadFirstFrame || !playFromStart) return;
    if (recoverLocal) return retryRef.current();
    return monitorDramaOpening(player, playbackError, () => retryRef.current());
  }, [androidDrama, foreground, hadFirstFrame, playFromStart, player, playbackError, recoverLocal]);
  // 候播位已解好前几秒时，切到前台即可继续准备后一集。
  // 有续播/跳片头时先定位，避免把片头的缓冲误当成当前进度的余量。
  const canChain = shortDrama && playFromStart && !isLive && hdGate === 'verified' && status === 'readyToPlay';
  const localFile = fileQueue && playFromStart;
  const canPrefetch = foreground && !lowMemory && !buffering && !playbackError &&
    (!onlineVod || (status === 'readyToPlay' && !seeking)) &&
    (localFile || ((hadFirstFrame || canChain) && hasHeadroom));
  useEffect(() => {
    if (androidDrama || !shortDrama || !foreground || !(hadFirstFrame || canChain) || !nextEpisodeUrl || isLive || hasHeadroom ||
        buffering || status !== 'readyToPlay' || hdGate !== 'verified') return;
    const check = () => hasPlaybackHeadroom(player.currentTime, player.bufferedPosition, player.duration,
      initialRate, false, true);
    if (check()) {
      setHasHeadroom(true);
      return;
    }
    let attempts = 0;
    const timer = setInterval(() => {
      if (check()) {
        setHasHeadroom(true);
        clearInterval(timer);
      } else if (++attempts >= 8) clearInterval(timer);
    }, 110);
    return () => clearInterval(timer);
  }, [androidDrama, shortDrama, foreground, hadFirstFrame, canChain, nextEpisodeUrl, isLive, hasHeadroom, buffering, status, hdGate, player, initialRate]);

  useEffect(() => {
    if (!shortDrama) return;
    const subscription = AppState.addEventListener('memoryWarning', () => nativeDramaQueue.reduce());
    return () => {
      subscription.remove();
      nativeDramaQueue.close(owner);
    };
  }, [owner, shortDrama]);
  useEffect(() => {
    if (!shortDrama) return;
    const next = nextEpisodeUrl ? {
      url: nextEpisodeUrl, type: nextEpisodeType ?? type, title: nextEpisodeTitle, stagedFile,
      posterUrl: nextEpisodePosterUrl ?? posterUrl,
    } : undefined;
    const targets: DramaTarget[] = next ? [next] : [];
    if (next && followingDrama && Platform.OS === 'android' && followingDrama.url !== next.url) {
      targets.push(followingDrama);
      if (androidDrama && playFromStart && contentType === 'hls' && followingDrama.playlists) {
        for (const url of followingDrama.playlists) {
          if (!url) break;
          targets.push({ url, type: 'hls' });
        }
      }
    }
    const stop = !foreground || playbackError || isLive || !next || next.url === mediaUrl || shouldLimitVideoPrefetch();
    // 快速连滑可能赶在候播启动前到达相邻集。队列自行校验方向、间隔及最近的缓冲。
    const arriving = androidDrama && playFromStart && (tookStandby.current || contentType === 'hls') &&
      !hasBeenReady && !hadFirstFrame;
    nativeDramaQueue.update(owner, targets, stop ? 'stop' : canPrefetch ? 'ready' : arriving ? 'arriving' : 'hold');
  }, [owner, shortDrama, followingDrama, nextEpisodeUrl, nextEpisodeType, nextEpisodeTitle, nextEpisodePosterUrl,
    type, posterUrl, foreground, playbackError, isLive, mediaUrl, canPrefetch, androidDrama, contentType, playFromStart, hasBeenReady, hadFirstFrame, stagedFile]);

  const candidateRef = useRef<{ uri: string; discard(): void } | null>(null);
  const releaseCandidate = useCallback(() => {
    candidateRef.current?.discard();
    candidateRef.current = null;
  }, []);
  // 清理跟随播放目标的生命周期。拖动或缓冲时已准备好的四秒数据无需再下载。
  useEffect(() => releaseCandidate, [releaseCandidate, mediaUrl, nextEpisodeUrl, nextEpisodeType, type]);
  useEffect(() => {
    if (shortDrama || !foreground || lowMemory || playbackError || isLive || !nextEpisodeUrl || nextEpisodeUrl === mediaUrl) {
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
      // 普通影视的后台候播没有渲染表面，本地文件直接等选中再打开。
      if (controller.signal.aborted || uri === mediaUrl || (Platform.OS === 'android' && isLocalVideoFile(uri))) return;
      const discard = standby.prepare(uri, () => createMutedStandby({
        url: nextEpisodeUrl, type: nextEpisodeType ?? type, title: nextEpisodeTitle,
        posterUrl: nextEpisodePosterUrl ?? posterUrl,
      }, uri, 6));
      candidateRef.current = { uri, discard };
    }).catch(() => {}); // 资源不足、解析失败时仍可正常冷启动。
    return () => controller.abort();
  }, [shortDrama, canPrefetch, hasHeadroom, foreground, lowMemory, playbackError, isLive, nextEpisodeUrl, nextEpisodeType, nextEpisodeTitle,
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
      if (!isLive && player.duration > 0 && player.currentTime >= player.duration) {
        player.replay();
        if (androidVod) updateStatus('seek');
      }
      player.play();
    }
  }, [ready, player, isLive, androidVod]);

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

  const seekPlayer = useCallback((seconds: number) => {
    player.currentTime = seconds;
    if (androidVod) updateStatus('seek');
  }, [player, androidVod]);

  const seekTo = useCallback((seconds: number) => {
    if (!ready || hdGateRef.current !== 'verified' || isLive || !Number.isFinite(seconds)) return;
    const rawDuration = player.duration;
    const duration =
      Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : lastDurationRef.current;
    if (!Number.isFinite(duration) || duration <= 0) return;
    const target = Math.max(0, Math.min(seconds, duration));
    try {
      seekPlayer(target);
    } catch {
      return;
    }
    progress.userSeek();
    updateSnapshot(target, duration);
    if (target === 0 || !player.playing) onProgressRef.current?.(target, duration);
  }, [ready, player, updateSnapshot, isLive, seekPlayer, progress]);

  useEffect(() => {
    onDisplayControlsChange?.({
      mediaUrl,
      ready,
      failed,
      waitingForData: status === 'loading',
      buffering: hadFirstFrame && buffering,
      canPrefetch,
      canResolve: shortDrama && foreground && hadFirstFrame && !buffering && !playbackError,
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
      quality: ready ? qualityInfo : undefined,
      enterFullscreen: ready && !integratedControls ? enterFullscreen : undefined,
      togglePictureInPicture: ready && supportsPip ? togglePictureInPicture : undefined,
      pictureInPictureActive: pipActive,
      viaProxy: false,
    });
  }, [
    shortDrama, foreground, hadFirstFrame, status, buffering, playbackError, failed,
    mediaUrl, contentType, ready, canPrefetch, resolution, qualityInfo, integratedControls, enterFullscreen, onDisplayControlsChange,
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
    setSdr(track?.videoRange === 'sdr' && (track.frameRate ?? 0) <= 40);
    const supportedTracks = tracks.filter((candidate) => candidate.isSupported !== false);
    // A single iOS asset track without a rendition URL has native asset dimensions.
    // A list of advertised adaptive renditions cannot identify the track in use.
    const measuredTrack = track ?? (
      Platform.OS === 'ios' && hadVideoFrameRef.current &&
      supportedTracks.length === 1 && !supportedTracks[0]?.url ? supportedTracks[0] : null
    );
    const quality = classifyTrack(measuredTrack);
    const displayTrack = measuredTrack ?? (supportedTracks.length === 1 ? supportedTracks[0] : null);
    const bitrate = declaredBitrate(displayTrack?.averageBitrate, displayTrack?.peakBitrate);
    const choices = contentType === 'hls' && tracks.length ? nativeQualityChoices(supportedTracks, enforceHd) : null;
    const sourceSizeOnly = Boolean(displayTrack && !measuredTrack);
    setQualityInfo(prev => {
      // videoTrackChange may carry just the current track. Keep the full sourceLoad list.
      const next = choices ?? prev?.choices ?? [];
      if (prev && prev.bitrate === bitrate && prev.sourceSizeOnly === sourceSizeOnly &&
          prev.choices.length === next.length && next.every((item, index) =>
            prev.choices[index]?.width === item.width && prev.choices[index]?.height === item.height)) return prev;
      return { mode: 'limit', choices: next, bitrate, sourceSizeOnly };
    });
    if (displayTrack && displayTrack.size.width > 0 && displayTrack.size.height > 0) {
      const { width, height } = displayTrack.size;
      setResolution((current) => current?.width === width && current.height === height ? current : { width, height });
    } else setResolution(undefined);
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
  }, [enforceHd, updateHdGate, contentType]);

  useEventListener(player, 'videoTrackChange', ({ videoTrack }) => {
    verifyHdTrack(videoTrack, videoTrack && !enforceHd ? [] : player.availableVideoTracks);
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
    progress.begin(0);
    updateSnapshot(androidDrama ? lastPositionRef.current : player.currentTime, duration);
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
        progress.begin(target);
        try {
          seekPlayer(target);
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
        progress.begin(clamped);
        try {
          seekPlayer(clamped);
          updateSnapshot(clamped, duration);
        } catch {
          // ignore unseekable stream error
        }
      }
    } else if (enforceHd && player.currentTime > 1) {
      try {
        seekPlayer(initPos);
        updateSnapshot(initPos, duration);
      } catch {
        // Some streams do not support seeking after validation.
      }
    }
  }, [status, hdGate, isLive, player, enforceHd, autoPlay, updateSnapshot, androidDrama, seekPlayer, progress]);

  useEventListener(player, 'playbackRateChange', ({ playbackRate: nextRate }) => {
    if (!isLive && Number.isFinite(nextRate) && nextRate > 0) {
      onPlaybackRateChangeRef.current?.(nextRate);
    }
  });

  useEventListener(player, 'timeUpdate', ({ currentTime, bufferedPosition }) => {
    if (seeking && bufferedPosition > currentTime) updateStatus('buffered');
    if (hdGateRef.current !== 'verified' || hasAutoSkippedOutroRef.current || !Number.isFinite(currentTime) || currentTime < 0) return;
    const startupSample = sampleOnStart && (currentTime === 0 || !hasSeekedInitialRef.current);
    if (startupSample && !canChain) return;
    const rawDuration = player.duration;
    const duration = Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : 0;
    if (!isLive) {
      const continuing = canChain && currentTime < 0.5 && (tookStandby.current || nativeDramaQueue.hasOpening(owner));
      setHasHeadroom((started) =>
        hasPlaybackHeadroom(currentTime, bufferedPosition, duration, initialRate, started || continuing, shortDrama)
      );
    }
    // 普通点播与候播共用保护。首帧前和异步定位期间的采样只用于判断缓冲。
    if (!isLive && !progress.acceptSample(currentTime, isPlaying, hadVideoFrameRef.current)) return;
    updateSnapshot(currentTime, duration);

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

  // Android 启用时立即推送一次进度，必须在订阅之后再启动，避免错过已准备好的缓冲。
  // currentTime / bufferedPosition 的同步读取会阻塞 JS。达标或一秒后恢复常规频率。
  useEffect(() => {
    if (!sampling.current) return;
    const restore = () => {
      sampling.current = false;
      player.timeUpdateEventInterval = 1;
    };
    if (!sampleOnStart || hasHeadroom || !foreground || playbackError) return restore();
    // 首次启用会立刻收到一次采样。在途的候播刚就绪时开始，避免白等一个采样周期。
    if (playFromStart && !canChain && !hasBeenReady) return;
    player.timeUpdateEventInterval = 0.12;
    const timeout = setTimeout(restore, 1000);
    return () => clearTimeout(timeout);
  }, [sampleOnStart, player, hasHeadroom, foreground, playbackError, playFromStart, canChain, hasBeenReady]);

  useEventListener(player, 'playingChange', ({ isPlaying }) => {
    if (isPlaying) return;
    if (outroCountdownActiveRef.current) {
      outroCountdownActiveRef.current = false;
      setOutroCountdownSec(null);
    }
    if (progress.canSave && lastPositionRef.current > 0) {
      onProgressRef.current?.(lastPositionRef.current, lastDurationRef.current);
    }
  });

  useEventListener(player, 'playToEnd', () => {
    if (!isLive && !progress.canFinish(hadVideoFrameRef.current)) return;
    if (Platform.OS === 'android' &&
        !hasPlaybackTimeline(hasBeenReady, hadVideoFrameRef.current, lastDurationRef.current)) return;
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
      if (progress.canSave && lastPositionRef.current > 0) {
        onProgressRef.current?.(lastPositionRef.current, lastDurationRef.current);
      }
    };
  }, [progress]);

  const handleCancelOutro = useCallback(() => {
    outroCountdownActiveRef.current = false;
    setOutroCancelled(true);
    setOutroCountdownSec(null);
  }, []);

  const checkingHd = hdGate === 'checking';
  const showAmbientPoster = !deferFeedback && !(shortDrama && ready && aspectMode === 'cover') &&
    shouldShowAmbientPoster({ posterUrl, ready, resolution });
  // 进度、暂停和手势提示的更新无需向原生层重新提交播放器视图。
  const frameReady = !androidDrama || status === 'readyToPlay';
  useNativeDetail(viewRef, Boolean(enhance && sdr && foreground && integratedControls &&
    !isLive && !pipActive && !lowMemory && !buffering && initialRate <= 1.25 &&
    hadFirstFrame && status === 'readyToPlay' && resolution &&
    Math.max(resolution.width, resolution.height) <= 1920), 'video', mediaUrl);
  const surface = useMemo(() => (
    <PlaybackSurface
      owner={owner}
      frameReady={frameReady}
      onBindingError={() => setBindingFailed(true)}
      viewRef={viewRef}
      backdrop={showAmbientPoster && posterUrl ? (
        <Image
          source={{ uri: posterUrl }}
          resizeMode="cover"
          blurRadius={Platform.OS === 'android' ? 18 : 24}
          style={[StyleSheet.absoluteFill, styles.ambientPosterBackdrop]}
        />
      ) : null}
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
        if (mountedPlayer.current !== player) return;
        hadVideoFrameRef.current = true;
        setHadFirstFrame(true);
        verifyHdTrack(player.videoTrack, player.availableVideoTracks);
      }}
      style={[styles.video, checkingHd && styles.hiddenVideo]}
    />
  ), [owner, frameReady, showAmbientPoster, posterUrl, player, integratedControls, checkingHd, supportsPip,
    autoPipOnBackground, isLive, aspectMode, title, enforceHd, verifyHdTrack]);

  const frameStyle = integratedControls ? styles.integratedFrame : styles.frame;
  if (recoverLocal) return null;
  if (failed) {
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
            onPress={() => onRetry(progress.canSave ? lastPositionRef.current : undefined)}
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

  return (
    <View style={Platform.OS === 'android' && shortDrama && integratedControls && !isLive ? styles.overlay : frameStyle}>
      {surface}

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

      {!deferFeedback && <VideoLoadingOverlay
        {...resolveVideoLoadingPresentation({
          isError: failed,
          isLoading: !hasBeenReady && (status === 'idle' || status === 'loading'),
          hasFirstFrame: hadFirstFrame || (hasBeenReady && status === 'readyToPlay'),
          autoPlay,
          buffering,
          checkingHd,
          isLive,
          isLocal: isLocalVideoFile(mediaUrl),
        })}
      />}
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: { width: '100%', height: '100%' },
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
