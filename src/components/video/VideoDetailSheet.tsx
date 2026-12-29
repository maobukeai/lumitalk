import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  BackHandler,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { BackIcon, CheckIcon, ChevronIcon } from '../Icons';
import {
  DesktopDragSpacer,
  DesktopFloatingTitlebar,
  DesktopWindowButtons,
} from '../DesktopWindowControls';
import {
  FrostedBlurTarget,
  FrostedBlurTargetContext,
  FrostedGlassBackdrop,
} from '../FrostedGlassBackdrop';
import { RootOverlayPortal } from '../RootOverlayPortal';
import { useModalViewport, useSoftKeyboardVisible } from '../useSoftKeyboardVisible';
import { useAppStore } from '../../state/useAppStore';
import { useReduceMotion, useResponsiveLayout } from '../ScreenShell';
import { useAppTheme } from '../useAppTheme';
import { isTauriDesktop } from '../../platform/desktopRuntime';
import {
  getPlayerWindowBrightness,
  hasNativeWindowBrightnessSupport,
  resetPlayerWindowBrightness,
  setPlayerWindowBrightness,
  shouldApplySoftwareBrightnessDimmer,
} from '../../platform/windowBrightness';
import { resolveTouchHitSlop } from '../../theme/tokens';
import { isMediaFavorite, toggleMediaFavorite } from '../../infrastructure/video/dramaFavorites';
import { VideoPlayer, type VideoPlayerDisplayControls } from './VideoPlayer';
import { VideoQualityPanel } from './VideoQualityPanel';
import { EpisodeDownloads } from '../downloads/DownloadPicker';
import { useLocalMedia } from '../downloads/useDownloads';
import { mediaDownloads } from '../../infrastructure/offline/queue';
import { partKey, savedVideoQuality, type SavedMedia } from '../../infrastructure/offline/model';
import { VideoLoadingOverlay } from './VideoLoadingOverlay';
import {
  isHuangguoPlaybackPlaceholder,
  peekResolvedHuangguoPlaybackUrl,
} from '../../infrastructure/video/huangguoDramaSource';
import {
  VideoPlayerOverlay,
  formatVideoTime,
  type PlayerPane,
  type VideoTimeline,
} from './VideoPlayerOverlay';
import {
  computeLongPressBoostRate,
  resolveRotatedCanvasDimensions,
  resolveVideoLayoutMode,
  sanitizeSelectablePlaybackRate,
  VIDEO_PLAYBACK_RATES,
} from './videoPlaybackTuning';
import { resolvePlaybackEpisode, schedulePlaybackWarmup, warmEpisode } from './videoPlaybackWarmup';
import { VideoPlaybackOptions } from './VideoPlaybackOptions';
import {
  VideoEpisodePanel,
  VideoMobileEpisodeStrip,
  formatVideoRemarks,
  hasMeaningfulVideoText,
} from './VideoEpisodePanel';
import { VideoPosterCover, type VideoItemLike, type VideoWatchHintLike } from './VideoPosterCard';
import {
  VideoGlassThemeContext,
  ensureVideoFrostedWebCss,
  formatPlaybackRateLabel,
  getVideoCanvasAmbientStyle,
  getVideoFrostedCardStyle,
  loadSavedVideoGlassTheme,
  persistVideoGlassTheme,
  resolveVideoGlassTokens,
  type VideoGlassThemeKey,
} from './videoFrostedTheme';

type SleepTimerOption = 'off' | 'end_of_episode' | '30m' | '60m';

const MOBILE_SPEED_RATES = VIDEO_PLAYBACK_RATES;

export interface VideoSeriesPrefsPatch {
  skipIntroSec?: number;
  skipOutroSec?: number;
  playbackRate?: number;
}

export interface VideoWatchProgressPayload {
  sourceId: string;
  videoId: string;
  title: string;
  posterUrl: string | null;
  lineId: string;
  episodeId: string;
  episodeTitle: string;
  episodeIndex: number;
  positionSec: number;
  durationSec: number;
  rating: 'adult' | 'general' | 'unknown';
  skipIntroSec?: number;
  skipOutroSec?: number;
  playbackRate?: number;
}

export interface VideoDetailSheetProps {
  visible: boolean;
  video: VideoItemLike | null;
  offlineParts?: SavedMedia[];
  sourceName?: string;
  sourceId: string;
  enforceHd?: boolean;
  suggestions?: React.ReactNode;
  watchRecord?: (VideoWatchHintLike & {
    lineId?: string;
    episodeId?: string;
    skipIntroSec?: number;
    skipOutroSec?: number;
    playbackRate?: number;
    watchedEpisodeIds?: string[];
  }) | null;
  onClose: () => void;
  onSaveWatchProgress?: (record: VideoWatchProgressPayload) => void;
  onUpdateSeriesPrefs?: (prefs: VideoSeriesPrefsPatch) => void;
  onOpenFullScreen?: (video: VideoItemLike, lineId: string, episodeId: string) => void;
  onFavoriteChange?: (favorited: boolean) => void;
  testID?: string;
}

type ViewingSessionProps = VideoDetailSheetProps & { video: VideoItemLike };

export function VideoDetailSheet(props: VideoDetailSheetProps): React.JSX.Element | null {
  if (!props.visible || !props.video) return null;
  return (
    <ViewingSession
      key={JSON.stringify([props.sourceId, props.video.id])}
      {...props}
      video={props.video}
    />
  );
}

function initialEpisode(video: VideoItemLike, record: ViewingSessionProps['watchRecord']) {
  const lines = video.lines.filter((line) => line.episodes.length > 0);
  const line = lines.find((entry) => entry.id === record?.lineId) ?? lines[0];
  const byId = line?.episodes.find((ep) => ep.id === record?.episodeId);
  const byTitle =
    record?.episodeTitle && byId?.title !== record.episodeTitle
      ? line?.episodes.find((ep) => ep.title === record.episodeTitle)
      : undefined;
  const episode = byTitle ?? byId ?? line?.episodes[record?.episodeIndex ?? 0] ?? line?.episodes[0];
  const resume =
    record &&
    !video.isLive &&
    record.positionSec > 3 &&
    (!record.episodeTitle || episode?.title === record.episodeTitle) &&
    (record.durationSec <= 0 || record.positionSec < record.durationSec - 2);
  return {
    lineId: line?.id ?? '',
    episodeId: episode?.id ?? '',
    position: resume ? Math.floor(record.positionSec) : 0,
  };
}

function ThemeModeIcon({ isDark, color }: { isDark: boolean; color: string }) {
  return (
    <Svg width={13} height={13} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2}>
      {isDark ? (
        <Path
          d="M12 3v2m0 14v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M3 12h2m14 0h2M4.93 19.07l1.41-1.41m11.32-11.32 1.41-1.41M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z"
          strokeLinecap="round"
        />
      ) : (
        <Path
          d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79Z"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
    </Svg>
  );
}

function VideoFavoriteHeartIcon({
  filled,
  color,
  size = 14,
}: {
  filled: boolean;
  color: string;
  size?: number;
}) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M12 20.2c-.3 0-.6-.1-.8-.3l-6.6-6.2a4.6 4.6 0 0 1 6.5-6.5l.9.9.9-.9a4.6 4.6 0 0 1 6.5 6.5l-6.6 6.2c-.2.2-.5.3-.8.3Z"
        fill={filled ? color : 'none'}
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

function ViewingSession({
  video,
  offlineParts,
  sourceName,
  sourceId,
  enforceHd,
  suggestions,
  watchRecord,
  onClose,
  onSaveWatchProgress,
  onUpdateSeriesPrefs,
  onOpenFullScreen,
  onFavoriteChange,
  testID,
}: ViewingSessionProps) {
  const insets = useContext(SafeAreaInsetsContext);
  const reduceMotion = useReduceMotion();
  const { width, height } = useResponsiveLayout();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const isFramed = width < windowWidth;
  // RN Web 用 visualViewport 测量窗口。键盘可以把竖屏压成宽大于高，方向仍按布局视口判断。
  const layoutHeight = Platform.OS === 'web' && !isFramed && typeof window !== 'undefined'
    ? Math.max(height, window.innerHeight)
    : height;
  const { isDesktopWide, isPhoneLandscape } = resolveVideoLayoutMode(width, layoutHeight);
  const isWide = isDesktopWide;
  const { theme: globalUiTheme, setTheme: setGlobalUiTheme } = useAppTheme();

  const [glassTheme, setGlassTheme] = useState<VideoGlassThemeKey>(() =>
    globalUiTheme === 'obsidian' ? 'dark' : loadSavedVideoGlassTheme()
  );

  // 跟随全站「朝霞宣纸 ↔ 暗夜琉璃」主题同步，避免全局暗夜下打开视频页闪白
  useEffect(() => {
    const mapped: VideoGlassThemeKey = globalUiTheme === 'obsidian' ? 'dark' : 'paper';
    setGlassTheme(mapped);
  }, [globalUiTheme]);

  const glass = useMemo(() => resolveVideoGlassTokens(glassTheme), [glassTheme]);

  useEffect(() => {
    ensureVideoFrostedWebCss();
  }, []);

  const brightnessUserAdjustedRef = useRef<boolean>(false);

  // 仅预读当前系统亮度作为手势起手基准，不主动覆盖手机自动亮度；仅当用户手动调光过才在退出时还原
  useEffect(() => {
    let active = true;
    void getPlayerWindowBrightness().then((val) => {
      if (active && !brightnessUserAdjustedRef.current) {
        setBrightness(val);
      }
    });
    return () => {
      active = false;
      if (brightnessUserAdjustedRef.current) {
        void resetPlayerWindowBrightness();
      }
    };
  }, []);

  const handleBrightnessChange = useCallback((nextLevel: number) => {
    if (!brightnessUserAdjustedRef.current) {
      brightnessUserAdjustedRef.current = true;
      setBrightnessUserAdjusted(true);
    }
    setBrightness(nextLevel);
    if (Platform.OS !== 'web') {
      void setPlayerWindowBrightness(nextLevel).then((applied) => {
        setUsingNativeBrightness(applied);
      });
    }
  }, []);

  const toggleGlassTheme = useCallback(() => {
    setGlassTheme((prev) => {
      const next: VideoGlassThemeKey = prev === 'paper' ? 'dark' : 'paper';
      persistVideoGlassTheme(next);
      void setGlobalUiTheme(next === 'dark' ? 'obsidian' : 'dawn');
      return next;
    });
  }, [setGlobalUiTheme]);

  const [initial] = useState(() => initialEpisode(video, watchRecord));
  const [selectedLineId, setSelectedLineId] = useState(initial.lineId);
  const [selectedEpisodeId, setSelectedEpisodeId] = useState(initial.episodeId);
  const [resumePositionSec, setResumePositionSec] = useState(initial.position);
  const [qualityPreference, setQualityPreference] = useState('auto');
  const [preferOnline, setPreferOnline] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(() =>
    sanitizeSelectablePlaybackRate(watchRecord?.playbackRate)
  );
  const [boostPlaybackRate, setBoostPlaybackRate] = useState<number | null>(null);
  const boostPlaybackRateRef = useRef<number | null>(null);
  boostPlaybackRateRef.current = boostPlaybackRate;
  const [skipIntroSec, setSkipIntroSec] = useState(watchRecord?.skipIntroSec ?? 0);
  const [skipOutroSec, setSkipOutroSec] = useState(watchRecord?.skipOutroSec ?? 0);
  const [aspectMode, setAspectMode] = useState<'contain' | 'cover'>('contain');
  const [autoNext, setAutoNext] = useState<boolean>(true);
  const [autoPipOnBackground, setAutoPipOnBackground] = useState<boolean>(false);
  const [brightness, setBrightness] = useState<number>(1);
  const [usingNativeBrightness, setUsingNativeBrightness] = useState<boolean>(() =>
    hasNativeWindowBrightnessSupport()
  );
  const [brightnessUserAdjusted, setBrightnessUserAdjusted] = useState<boolean>(false);
  const [sleepTimer, setSleepTimer] = useState<SleepTimerOption>('off');
  const [sleepDeadlineMs, setSleepDeadlineMs] = useState<number | null>(null);
  const [sleepRemainingMin, setSleepRemainingMin] = useState<number | null>(null);
  const [pane, setPane] = useState<PlayerPane>(null);
  const [fullScreen, setFullScreen] = useState(false);
  const [wideTheater, setWideTheater] = useState(false);
  const [focusRequest, setFocusRequest] = useState(0);
  const [displayControls, setDisplayControls] = useState<VideoPlayerDisplayControls | null>(null);
  const [stageLayout, setStageLayout] = useState<{ width: number; height: number } | null>(null);
  const portraitInsetsRef = useRef({ top: 0, bottom: 0 });
  const audioRef = useRef({ muted: false, volume: 1 });
  const stageRef = useRef<React.ComponentRef<typeof View>>(null);
  const stageBlurTargetRef = useRef<React.ComponentRef<typeof View> | null>(null);
  const workspaceBlurTargetRef = useRef<React.ComponentRef<typeof View> | null>(null);
  const timelineRef = useRef<VideoTimeline>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [favorited, setFavorited] = useState(() => isMediaFavorite(sourceId, video.id));
  const favScale = useRef(new Animated.Value(1)).current;
  const [localWatchedIds, setLocalWatchedIds] = useState<string[]>([]);
  const timeSnapshotRef = useRef({ currentSec: initial.position, durationSec: 0 });
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const playbackKeyRef = useRef('');

  const handleDisplay = useCallback((controls: VideoPlayerDisplayControls | null) => {
    if (controls?.ready) audioRef.current = { muted: controls.muted, volume: controls.volume };
    setDisplayControls(controls);
  }, []);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      setToastMessage(null);
      toastTimerRef.current = null;
    }, 2400);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (initial.position > 0) showToast('从 ' + formatVideoTime(initial.position) + ' 续播');
  }, [initial, showToast]);

  const handleToggleFavorite = useCallback(() => {
    const { favorited: next } = toggleMediaFavorite({
      sourceId,
      kind: 'video',
      video,
      sourceName,
    });
    setFavorited(next);
    if (!reduceMotion) {
      favScale.setValue(0.82);
      Animated.sequence([
        Animated.spring(favScale, {
          toValue: next ? 1.2 : 1.06,
          tension: 310,
          friction: 11,
          useNativeDriver: Platform.OS !== 'web',
        }),
        Animated.spring(favScale, {
          toValue: 1,
          tension: 240,
          friction: 15,
          useNativeDriver: Platform.OS !== 'web',
        }),
      ]).start();
    }
    onFavoriteChange?.(next);
    showToast(next ? '已收藏 · 已同步至书架' : '已取消影视收藏');
  }, [sourceId, video, sourceName, reduceMotion, favScale, onFavoriteChange, showToast]);

  const watchedSet = useMemo(() => {
    const set = new Set<string>(localWatchedIds);
    if (Array.isArray(watchRecord?.watchedEpisodeIds)) {
      for (const id of watchRecord.watchedEpisodeIds) set.add(id);
    }
    if (watchRecord?.episodeId) set.add(watchRecord.episodeId);
    return set;
  }, [localWatchedIds, watchRecord?.watchedEpisodeIds, watchRecord?.episodeId]);

  useEffect(() => {
    if (!sleepDeadlineMs) {
      setSleepRemainingMin(null);
      return;
    }
    const tick = () => {
      const diffMs = sleepDeadlineMs - Date.now();
      if (diffMs <= 0) {
        setSleepTimer('off');
        setSleepDeadlineMs(null);
        setSleepRemainingMin(null);
        onClose();
        return;
      }
      setSleepRemainingMin(Math.max(1, Math.ceil(diffMs / 60_000)));
    };
    tick();
    const timer = setInterval(tick, 15_000);
    return () => clearInterval(timer);
  }, [sleepDeadlineMs, onClose]);

  const availableLines = useMemo(
    () => video.lines.filter((line) => line.episodes.length > 0),
    [video]
  );
  const activeLine =
    availableLines.find((line) => line.id === selectedLineId) ?? availableLines[0] ?? null;
  const isLive = Boolean(video.isLive);
  const episodes = activeLine?.episodes ?? [];
  const activeEpisodeIndex = episodes.findIndex((ep) => ep.id === selectedEpisodeId);
  const activeEpisode = episodes[activeEpisodeIndex];
  // 仅在打开或切集时选取本地文件，当前集下载完成不会打断正在播放的网络视频。
  const downloadedEpisode = useMemo(() => {
    if (!activeEpisode || !activeLine || isLive) return undefined;
    if (offlineParts) return offlineParts.find(p => p.lineId === activeLine.id && p.partId === activeEpisode.id);
    return mediaDownloads.snapshot().rows.get(partKey({
      kind: 'video', sourceId, workId: video.id, lineId: activeLine.id, partId: activeEpisode.id,
    }))?.saved;
  }, [activeEpisode, activeLine, isLive, sourceId, video.id, offlineParts]);
  const localEpisode = preferOnline && !offlineParts ? undefined : downloadedEpisode;
  const needsDynamicResolve = Boolean(
    !offlineParts && !localEpisode && activeEpisode && isHuangguoPlaybackPlaceholder(activeEpisode.url)
  );
  const [resolvedPlayState, setResolvedPlayState] = useState<{ key: string; url: string | null; error: string | null }>({
    key: '',
    url: null,
    error: null,
  });
  const [resolveAttempt, setResolveAttempt] = useState(0);
  const syncCachedUrl = activeEpisode && needsDynamicResolve
    ? peekResolvedHuangguoPlaybackUrl(activeEpisode.url)
    : null;
  useEffect(() => {
    if (!activeEpisode || !needsDynamicResolve) return;
    const reqKey = activeEpisode.url;
    const cachedUrl = peekResolvedHuangguoPlaybackUrl(reqKey);
    if (cachedUrl) {
      setResolvedPlayState({ key: reqKey, url: cachedUrl, error: null });
      return;
    }
    const controller = new AbortController();
    setResolvedPlayState({ key: reqKey, url: null, error: null });
    void resolvePlaybackEpisode(reqKey, controller.signal)
      .then((realUrl) => {
        if (!controller.signal.aborted) setResolvedPlayState({ key: reqKey, url: realUrl, error: null });
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setResolvedPlayState({
            key: reqKey,
            url: null,
            error: err instanceof Error ? err.message : '黄果短剧播放地址解析失败。',
          });
        }
      });
    return () => controller.abort();
  }, [activeEpisode, needsDynamicResolve, resolveAttempt]);
  const localMedia = useLocalMedia(localEpisode, resolveAttempt);
  const effectiveMediaUrl = localEpisode ? localMedia?.url : needsDynamicResolve
    ? (syncCachedUrl ?? (resolvedPlayState.key === activeEpisode?.url ? resolvedPlayState.url : null))
    : (activeEpisode?.url ?? null);
  const resolveError = localEpisode ? localMedia?.error :
    offlineParts ? '本集尚未下载。' :
      needsDynamicResolve && !syncCachedUrl && resolvedPlayState.key === activeEpisode?.url
        ? resolvedPlayState.error : null;

  const canPrefetch = Boolean(displayControls?.canPrefetch);
  const currentVideoViaProxy = Boolean(displayControls?.viaProxy);
  useEffect(() => {
    if (!effectiveMediaUrl || localEpisode || isLive || !canPrefetch || activeEpisodeIndex < 0) return;
    return schedulePlaybackWarmup({
      episodes, currentIndex: activeEpisodeIndex, isWeb: Platform.OS === 'web', forceProxy: currentVideoViaProxy,
    });
  }, [effectiveMediaUrl, localEpisode, isLive, activeEpisodeIndex, episodes, canPrefetch, currentVideoViaProxy]);
  const playbackKey = JSON.stringify([selectedLineId, selectedEpisodeId, localEpisode?.id]);
  playbackKeyRef.current = playbackKey;
  const hasEpisodes = !isLive && episodes.length > 1;
  const hasPrevEpisode = hasEpisodes && activeEpisodeIndex > 0;
  const hasNextEpisode =
    hasEpisodes && activeEpisodeIndex >= 0 && activeEpisodeIndex < episodes.length - 1;

  const markEpisodeWatchedLocally = useCallback((epId: string) => {
    setLocalWatchedIds((prev) => (prev.includes(epId) ? prev : [...prev, epId]));
  }, []);

  const selectEpisodeByIndex = useCallback(
    (nextIndex: number) => {
      setPane(null);
      setBoostPlaybackRate(null);
      const ep = episodes[nextIndex];
      if (!ep || nextIndex === activeEpisodeIndex) return;
      if (ep.url) warmEpisode(ep.url, Platform.OS === 'web');
      setSelectedEpisodeId(ep.id);
      setPreferOnline(false);
      setResumePositionSec(0);
      timeSnapshotRef.current = { currentSec: 0, durationSec: 0 };
    },
    [episodes, activeEpisodeIndex]
  );

  const handleSelectLine = useCallback(
    (lineId: string) => {
      setPane(null);
      setBoostPlaybackRate(null);
      if (lineId === activeLine?.id) return;
      const targetLine = video.lines.find((l) => l.id === lineId);
      if (!targetLine || targetLine.episodes.length === 0) return;
      const clampedIndex = Math.max(
        0,
        Math.min(Math.max(0, activeEpisodeIndex), targetLine.episodes.length - 1)
      );
      const matchIndex = targetLine.episodes.findIndex((ep) => ep.title === activeEpisode?.title);
      const targetIndex = matchIndex >= 0 ? matchIndex : clampedIndex;
      const matchedEp = targetLine.episodes[targetIndex];
      if (!matchedEp) return;
      const isSameEpisode =
        matchIndex >= 0 ||
        (Boolean(matchedEp.url) && targetLine.episodes.length === episodes.length && targetIndex === activeEpisodeIndex);
      const position = isSameEpisode && !video.isLive ? timeSnapshotRef.current.currentSec : 0;
      if (!video.isLive && matchedEp.url) warmEpisode(matchedEp.url, Platform.OS === 'web');
      setSelectedLineId(targetLine.id);
      setPreferOnline(false);
      setSelectedEpisodeId(matchedEp.id);
      setResumePositionSec(Math.floor(position));
      timeSnapshotRef.current = { currentSec: position, durationSec: 0 };
      showToast(`已切换至「${targetLine.label}」无缝续播`);
    },
    [
      video,
      activeLine?.id,
      activeEpisode?.title,
      activeEpisodeIndex,
      episodes.length,
      showToast,
    ]
  );

  const handleCycleLine = useCallback(() => {
    if (availableLines.length <= 1) return;
    const currentIdx = availableLines.findIndex((line) => line.id === activeLine?.id);
    const nextLine = availableLines[(currentIdx + 1) % availableLines.length];
    if (nextLine) handleSelectLine(nextLine.id);
  }, [availableLines, activeLine, handleSelectLine]);

  const applyRate = useCallback(
    (rate: number) => {
      setBoostPlaybackRate(null);
      setPlaybackRate(rate);
      onUpdateSeriesPrefs?.({ playbackRate: rate });
    },
    [onUpdateSeriesPrefs]
  );

  const handleBoostRateChange = useCallback(
    (nextRate: number | null) => {
      if (isLive) return;
      setBoostPlaybackRate(nextRate);
    },
    [isLive]
  );

  const handleLongPressBoostChange = useCallback(
    (active: boolean) => {
      if (isLive) return;
      setBoostPlaybackRate(active ? computeLongPressBoostRate(playbackRate) : null);
    },
    [isLive, playbackRate]
  );

  const handlePlayerRateChange = useCallback(
    (rate: number) => {
      if (boostPlaybackRateRef.current !== null) return;
      applyRate(rate);
    },
    [applyRate]
  );

  const effectivePlaybackRate = boostPlaybackRate ?? playbackRate;
  const nextEpisodeRawUrl = hasNextEpisode && !localEpisode ? (episodes[activeEpisodeIndex + 1]?.url ?? '') : '';
  const nextEpisodeUrl = nextEpisodeRawUrl
    ? isHuangguoPlaybackPlaceholder(nextEpisodeRawUrl)
      ? peekResolvedHuangguoPlaybackUrl(nextEpisodeRawUrl)
      : nextEpisodeRawUrl
    : null;

  const applySkipIntro = useCallback(
    (sec: number) => {
      const clean = Math.max(0, Math.min(600, Math.floor(sec)));
      setSkipIntroSec(clean);
      onUpdateSeriesPrefs?.({ skipIntroSec: clean });
      showToast(clean > 0 ? `已设为自动跳过片头 ${formatVideoTime(clean)}` : '已关闭自动跳过片头');
    },
    [onUpdateSeriesPrefs, showToast]
  );

  const applySkipOutro = useCallback(
    (sec: number) => {
      const clean = Math.max(0, Math.min(600, Math.floor(sec)));
      setSkipOutroSec(clean);
      onUpdateSeriesPrefs?.({ skipOutroSec: clean });
      showToast(clean > 0 ? `已设为自动跳过片尾 ${formatVideoTime(clean)}` : '已关闭自动跳过片尾');
    },
    [onUpdateSeriesPrefs, showToast]
  );

  const applySleepTimer = useCallback(
    (opt: SleepTimerOption) => {
      setSleepTimer(opt);
      if (opt === 'off') {
        setSleepDeadlineMs(null);
        setSleepRemainingMin(null);
        showToast('已关闭定时关闭');
      } else if (opt === 'end_of_episode') {
        setSleepDeadlineMs(null);
        setSleepRemainingMin(null);
        showToast('播完本集后将自动停止');
      } else if (opt === '30m') {
        setSleepDeadlineMs(Date.now() + 30 * 60_000);
        showToast('已设 30 分钟后自动关闭');
      } else if (opt === '60m') {
        setSleepDeadlineMs(Date.now() + 60 * 60_000);
        showToast('已设 60 分钟后自动关闭');
      }
    },
    [showToast]
  );

  const handleTimeSnapshot = useCallback(
    (currentSec: number, durationSec: number) => {
      if (playbackKeyRef.current !== playbackKey) return;
      timeSnapshotRef.current = { currentSec, durationSec };
      timelineRef.current?.update(currentSec, durationSec);
    },
    [playbackKey]
  );

  const handleProgress = useCallback(
    (currentSec: number, durationSec: number) => {
      handleTimeSnapshot(currentSec, durationSec);
      if (!activeLine || !activeEpisode || video.isLive) return;
      if (currentSec > 3) markEpisodeWatchedLocally(activeEpisode.id);
      if (!onSaveWatchProgress) return;
      onSaveWatchProgress({
        sourceId,
        videoId: video.id,
        title: video.title,
        posterUrl: video.posterUrl,
        lineId: activeLine.id,
        episodeId: activeEpisode.id,
        episodeTitle: activeEpisode.title,
        episodeIndex: localEpisode?.index ?? Math.max(0, activeEpisodeIndex),
        positionSec: Math.max(0, Math.floor(currentSec)),
        durationSec: Math.max(0, Math.floor(durationSec)),
        rating: video.rating,
        skipIntroSec,
        skipOutroSec,
        playbackRate,
      });
    },
    [
      video,
      localEpisode,
      activeLine,
      activeEpisode,
      activeEpisodeIndex,
      sourceId,
      onSaveWatchProgress,
      markEpisodeWatchedLocally,
      handleTimeSnapshot,
      skipIntroSec,
      skipOutroSec,
      playbackRate,
    ]
  );

  const handleEnded = useCallback(() => {
    if (sleepTimer === 'end_of_episode') {
      setSleepTimer('off');
      useAppStore.getState().showToast('本集已播完，定时关闭已生效', 'info');
      onClose();
      return;
    }
    if (autoNext && hasNextEpisode) {
      selectEpisodeByIndex(activeEpisodeIndex + 1);
    }
  }, [
    sleepTimer,
    autoNext,
    hasNextEpisode,
    activeEpisodeIndex,
    selectEpisodeByIndex,
    onClose,
    showToast,
  ]);

  const toggleFullscreen = useCallback(async () => {
    setPane(null);
    if (Platform.OS === 'web') {
      const stage = stageRef.current as unknown as HTMLElement | null;
      if (document.fullscreenElement && document.fullscreenElement === stage) {
        await document.exitFullscreen().catch(() => showToast('请按 Esc 退出全屏'));
        return;
      }
      if (!fullScreen && document.fullscreenEnabled && stage?.requestFullscreen) {
        try {
          await stage.requestFullscreen();
          return;
        } catch {
          // Embedded browsers may only permit expanding within the app.
        }
      }
    }
    setFullScreen((expanded) => !expanded);
  }, [fullScreen, showToast]);

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const onFullScreen = () => {
      const stage = stageRef.current as unknown as HTMLElement | null;
      setFullScreen(Boolean(stage && document.fullscreenElement === stage));
      setPane(null);
    };
    const onKey = (event: KeyboardEvent) => {
      if (
        event.key.toLowerCase() !== 'f' ||
        event.repeat ||
        event.metaKey ||
        event.altKey ||
        event.ctrlKey
      ) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (target?.isContentEditable || target?.closest('input, textarea, select')) return;
      event.preventDefault();
      void toggleFullscreen();
    };
    document.addEventListener('fullscreenchange', onFullScreen);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('fullscreenchange', onFullScreen);
      window.removeEventListener('keydown', onKey);
    };
  }, [toggleFullscreen]);

  const handleBack = useCallback(() => {
    if (pane) setPane(null);
    else if (fullScreen) void toggleFullscreen();
    else onClose();
  }, [pane, fullScreen, toggleFullscreen, onClose]);

  // 脱离 Modal 迁入主窗口根覆层后，接管 Android 硬件返回键
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      handleBack();
      return true;
    });
    return () => sub.remove();
  }, [handleBack]);

  const nativePipActive =
    Platform.OS !== 'web' && Boolean(displayControls?.pictureInPictureActive);
  const effectiveFullScreen = nativePipActive || fullScreen || isPhoneLandscape;
  const isMobilePortrait = !isWide && !effectiveFullScreen;
  const showDesktopTopbar = isWide && !effectiveFullScreen;
  const useBottomSheet = Boolean(!nativePipActive && pane && (pane === 'detail' || isMobilePortrait));

  const { visibleHeight, onLayout: measureViewport, keyboardPadding } = useModalViewport(height, isFramed);
  const keyboardVisible = useSoftKeyboardVisible();
  const searchingEpisodes = isMobilePortrait && pane === 'episodes' && keyboardVisible;
  const stageTopInset = Platform.OS === 'web' ? 0 : insets?.top ?? 0;
  // 选集抽屉从视频下沿开始。键盘弹出时先收紧抽屉，再按需让出输入框和首行结果的高度。
  const stageSpacing = stageTopInset + 14;
  const narrowHeight = Math.min(
    Math.round((width * 9) / 16),
    Math.floor(layoutHeight * 0.44),
    searchingEpisodes ? Math.max(78, visibleHeight - stageSpacing - 150) : Infinity,
  );
  const sidebarWidth = Math.max(320, Math.min(368, Math.round(width * 0.29)));
  const desktopBodyWidth = Math.max(360, Math.min(1360, width) - 32);
  const desktopStageWidth = wideTheater
    ? desktopBodyWidth
    : Math.max(360, desktopBodyWidth - sidebarWidth - 14);
  const desktopStageHeight = Math.min(
    Math.round((desktopStageWidth * 9) / 16),
    Math.max(260, Math.round((height - 64) * 0.68)),
  );
  const rotateCanvas =
    !nativePipActive && fullScreen && !isPhoneLandscape && Platform.OS !== 'web' && height > width;

  const togglePip = displayControls?.togglePictureInPicture;
  const handlePip = togglePip
    ? () => {
        setPane(null);
        // 若正处于竖握 90° 旋转伪横屏，先归零旋转再拉起系统 PiP，杜绝 Android 小窗画面横躺裁切
        if (rotateCanvas) {
          setFullScreen(false);
          setTimeout(() => {
            void togglePip().catch(() => showToast('当前环境无法切换画中画'));
          }, 70);
          return;
        }
        void togglePip().catch(() => showToast('当前环境无法切换画中画'));
      }
    : undefined;

  if (!effectiveFullScreen && height > width && insets) {
    if (insets.top > 0) portraitInsetsRef.current.top = insets.top;
    if (insets.bottom > 0) portraitInsetsRef.current.bottom = insets.bottom;
  }

  const overlaySafeInsets = useMemo(() => {
    const baseTop = insets?.top ?? 0;
    const baseBottom = insets?.bottom ?? 0;
    const baseLeft = insets?.left ?? 0;
    const baseRight = insets?.right ?? 0;
    if (!rotateCanvas) {
      return insets ? { top: baseTop, bottom: baseBottom, left: baseLeft, right: baseRight } : undefined;
    }
    return {
      top: Math.max(baseTop, portraitInsetsRef.current.top),
      bottom: Math.max(baseBottom, portraitInsetsRef.current.bottom),
      left: baseLeft,
      right: baseRight,
    };
  }, [insets, rotateCanvas]);

  const episodeTitle = activeEpisode?.title.replace(/^第?(\d{4})(\d{2})(\d{2})期/, '$1.$2.$3');
  const downloadBar = activeLine && activeEpisode ? (
    <EpisodeDownloads key={activeLine.id} target={{ video, line: activeLine, sourceId, sourceName }}
      current={activeEpisodeIndex} dark={glassTheme === 'dark'} local={Boolean(localEpisode)}
      offlineOnly={Boolean(offlineParts)} />
  ) : null;
  const caption = hasEpisodes && episodeTitle ? `${video.title} · ${episodeTitle}` : video.title;
  const remarksLabel = formatVideoRemarks(video.remarks);
  const factsText = Array.from(
    new Set([video.year, video.area, video.category, video.language].filter(hasMeaningfulVideoText))
  ).join(' · ');
  const topbarSub = [sourceName, activeLine?.label].filter(Boolean).join(' · ');

  const episodeDownloadConfig =
    activeLine && !isLive
      ? {
          video,
          line: activeLine,
          sourceId,
          sourceName,
          offlineOnly: Boolean(offlineParts),
        }
      : undefined;

  const episodeProps = {
    video,
    sourceName,
    activeLine,
    activeEpisodeIndex,
    watchedSet,
    downloadConfig: episodeDownloadConfig,
    onSelectEpisode: selectEpisodeByIndex,
    onSelectLine: handleSelectLine,
  };

  const switchPlaybackSource = downloadedEpisode && activeEpisode?.url && !offlineParts ? () => {
    setPane(null);
    setBoostPlaybackRate(null);
    setResumePositionSec(timeSnapshotRef.current.currentSec);
    // A released blob URL must not be reused after switching back to the downloaded file.
    setResolveAttempt(attempt => attempt + 1);
    setPreferOnline(Boolean(localEpisode));
  } : undefined;
  const qualityPanel = pane === 'lines' ? (
    <VideoQualityPanel
      controls={displayControls?.mediaUrl === effectiveMediaUrl ? displayControls : null}
      preference={qualityPreference}
      onSelect={setQualityPreference}
      dark={!useBottomSheet || glass.isDark}
      savedLabel={savedVideoQuality(downloadedEpisode)}
      local={Boolean(localEpisode)}
      onSwitchSource={switchPlaybackSource}
    />
  ) : null;
  const renderOverlayPaneContent = () => {
    if (pane === 'episodes') {
      return <VideoEpisodePanel {...episodeProps} compact onDismiss={() => setPane(null)} />;
    }
    if (pane === 'lines') {
      return (
        <ScrollView
          style={styles.popLinesScroll}
          contentContainerStyle={styles.popLinesList}
          showsVerticalScrollIndicator={false}
          nestedScrollEnabled
        >
          {qualityPanel}
          {availableLines.map((line) => {
            const active = activeLine?.id === line.id;
            return (
              <Pressable
                key={line.id}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => handleSelectLine(line.id)}
                style={({ pressed }) => [
                  styles.popLineRow,
                  active && styles.popLineRowActive,
                  pressed && styles.pressed,
                ]}
              >
                <View style={styles.popLineCopy}>
                  <Text
                    numberOfLines={1}
                    style={[styles.popLineTitle, active && styles.popLineTitleActive]}
                  >
                    {line.label}
                  </Text>
                  <Text style={styles.popLineSub}>共 {line.episodes.length} 项</Text>
                </View>
                {active ? <CheckIcon size={14} color="#6FF0BC" /> : null}
              </Pressable>
            );
          })}
        </ScrollView>
      );
    }
    if (pane === 'settings') {
      return (
        <VideoPlaybackOptions
          isLive={isLive}
          showEpisodeControls={hasEpisodes}
          autoNext={autoNext}
          onAutoNext={setAutoNext}
          aspectMode={aspectMode}
          onAspectMode={setAspectMode}
          onTogglePip={handlePip}
          pipActive={displayControls?.pictureInPictureActive}
          autoPipOnBackground={autoPipOnBackground}
          onAutoPipOnBackground={(enabled) => {
            setAutoPipOnBackground(enabled);
            showToast(enabled ? '已开启：切后台自动画中画' : '已关闭切后台自动画中画');
          }}
          skipIntroSec={skipIntroSec}
          onSkipIntro={applySkipIntro}
          skipOutroSec={skipOutroSec}
          onSkipOutro={applySkipOutro}
          sleepTimer={sleepTimer}
          onSleepTimer={applySleepTimer}
          sleepRemainingMin={sleepRemainingMin}
          getTime={() => timeSnapshotRef.current}
          surfaceTone="popover"
        />
      );
    }
    return null;
  };

  const renderBottomSheetBody = () => {
    if (pane === 'episodes') {
      return <VideoEpisodePanel {...episodeProps} sheetMode searching={searchingEpisodes} />;
    }

    if (pane === 'speed') {
      return (
        <View style={styles.sheetRateGrid}>
          {MOBILE_SPEED_RATES.map((rate) => {
            const active = Math.abs(rate - playbackRate) < 0.01;
            const isTurbo = rate >= 2.99;
            return (
              <Pressable
                key={rate}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => {
                  applyRate(rate);
                  setPane(null);
                }}
                style={({ pressed }) => [
                  styles.sheetRateCell,
                  {
                    backgroundColor: active ? glass.accentSoft : glass.cardBg,
                    borderColor: active ? glass.accentBorder : glass.border,
                    borderWidth: active ? 1.5 : 1,
                  },
                  pressed && styles.pressed,
                ]}
              >
                <Text
                  style={[
                    styles.sheetRateLabel,
                    { color: active ? glass.accentBright : glass.ink },
                  ]}
                >
                  {formatPlaybackRateLabel(rate)}
                </Text>
                {rate === 1 || isTurbo ? (
                  <Text style={[styles.sheetRateSub, { color: glass.muted }]}>
                    {rate === 1 ? '正常' : '极速'}
                  </Text>
                ) : null}
              </Pressable>
            );
          })}
        </View>
      );
    }

    if (pane === 'lines') {
      return (
        <View style={styles.sheetLinesList}>
          {qualityPanel}
          {availableLines.map((line) => {
            const active = activeLine?.id === line.id;
            return (
              <Pressable
                key={line.id}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => handleSelectLine(line.id)}
                style={({ pressed }) => [
                  styles.sheetLineRow,
                  {
                    backgroundColor: active ? glass.accentSoft : glass.cardBg,
                    borderColor: active ? glass.accentBorder : glass.border,
                    borderWidth: active ? 1.5 : 1,
                  },
                  pressed && styles.pressed,
                ]}
              >
                <View style={styles.sheetLineCopy}>
                  <Text
                    style={[
                      styles.sheetLineTitle,
                      { color: active ? glass.accentBright : glass.ink },
                    ]}
                  >
                    {line.label}
                  </Text>
                  <Text style={[styles.sheetLineSub, { color: glass.muted }]}>
                    共 {line.episodes.length} 项 · 切换自动续播当前进度
                  </Text>
                </View>
                <Text
                  style={[
                    styles.sheetLineTag,
                    { color: active ? glass.accentBright : glass.muted },
                  ]}
                >
                  {active ? '✓ 当前' : '切换'}
                </Text>
              </Pressable>
            );
          })}
        </View>
      );
    }

    if (pane === 'settings') {
      return (
        <VideoPlaybackOptions
          isLive={isLive}
          showEpisodeControls={hasEpisodes}
          autoNext={autoNext}
          onAutoNext={setAutoNext}
          aspectMode={aspectMode}
          onAspectMode={setAspectMode}
          onTogglePip={handlePip}
          pipActive={displayControls?.pictureInPictureActive}
          autoPipOnBackground={autoPipOnBackground}
          onAutoPipOnBackground={(enabled) => {
            setAutoPipOnBackground(enabled);
            showToast(enabled ? '已开启：切后台自动画中画' : '已关闭切后台自动画中画');
          }}
          skipIntroSec={skipIntroSec}
          onSkipIntro={applySkipIntro}
          skipOutroSec={skipOutroSec}
          onSkipOutro={applySkipOutro}
          sleepTimer={sleepTimer}
          onSleepTimer={applySleepTimer}
          sleepRemainingMin={sleepRemainingMin}
          getTime={() => timeSnapshotRef.current}
          surfaceTone="sheet"
        />
      );
    }

    if (pane === 'detail') {
      const credits = [
        ['导演', video.director],
        ['主演阵容', video.actors],
        ['语言与地区', [video.language, video.area].filter(hasMeaningfulVideoText).join(' · ')],
        ['片源线路', sourceName],
        ['更新时间', video.updatedAt],
      ].filter(([, v]) => hasMeaningfulVideoText(v));

      return (
        <View style={styles.sheetDetailWrap}>
          <View style={styles.sheetDetailTop}>
            <VideoPosterCover
              width={76}
              height={video.isLive ? 76 : 106}
              title={video.title}
              posterUrl={video.posterUrl}
              rating={video.rating}
              borderRadius={13}
              compact
              resizeMode={video.isLive ? 'contain' : 'cover'}
            />
            <View style={styles.sheetDetailMeta}>
              <Text style={[styles.sheetDetailTitle, { color: glass.ink }]}>{video.title}</Text>
              {factsText ? (
                <Text style={[styles.sheetDetailSub, { color: glass.muted }]}>{factsText}</Text>
              ) : null}
              {remarksLabel ? (
                <Text style={[styles.sheetDetailStatus, { color: glass.accentBright }]}>
                  {remarksLabel}
                </Text>
              ) : null}
            </View>
          </View>

          {hasMeaningfulVideoText(video.description) ? (
            <View
              style={[
                styles.sheetDetailBox,
                { backgroundColor: glass.recessedBg, borderColor: glass.border },
              ]}
            >
              <Text style={[styles.sheetDetailHeading, { color: glass.ink }]}>剧情梗概</Text>
              <Text style={[styles.sheetDetailSynopsis, { color: glass.ink2 }]}>
                {video.description.trim()}
              </Text>
            </View>
          ) : null}

          {credits.length > 0 ? (
            <View
              style={[
                styles.sheetDetailBox,
                { backgroundColor: glass.cardBg, borderColor: glass.border },
              ]}
            >
              {credits.map(([label, val], idx) => (
                <View
                  key={label}
                  style={[
                    styles.sheetCreditRow,
                    idx > 0 && {
                      borderTopWidth: StyleSheet.hairlineWidth,
                      borderTopColor: glass.border,
                    },
                  ]}
                >
                  <Text style={[styles.sheetCreditLabel, { color: glass.muted }]}>{label}</Text>
                  <Text style={[styles.sheetCreditVal, { color: glass.ink }]}>{val}</Text>
                </View>
              ))}
            </View>
          ) : null}
        </View>
      );
    }

    return null;
  };

  const bottomSheetMeta =
    pane === 'episodes'
      ? { title: `全部选集（共 ${episodes.length} 集）`, sub: '点击集数即可切换' }
      : pane === 'speed'
        ? { title: '倍速播放', sub: '上方视频保持播放，点选倍速立即生效' }
        : pane === 'lines'
          ? { title: '清晰度与播放线路', sub: '切源自动保留当前进度' }
          : pane === 'settings'
            ? { title: '播放设置 · 片头尾与定时', sub: '按剧集独立记忆跳过片头片尾' }
            : {
                title: '影片详情与演职员表',
                sub: [video.title, video.year, video.category]
                  .filter(hasMeaningfulVideoText)
                  .join(' · '),
              };

  const webGrainProps = Platform.OS === 'web' ? ({ dataSet: { videoFrostedGrain: '1' } } as object) : {};
  const webFrameRimProps = Platform.OS === 'web' ? ({ dataSet: { videoFrameRim: '1' } } as object) : {};
  const rotatedStageDims = resolveRotatedCanvasDimensions({
    rotateCanvas,
    windowWidth: width,
    windowHeight: height,
    stageWidth: stageLayout?.width,
    stageHeight: stageLayout?.height,
  });
  const expandedCanvas = rotateCanvas
    ? {
        width: rotatedStageDims.width,
        height: rotatedStageDims.height,
        transform: [{ rotate: '90deg' }],
      }
    : styles.expanded;

  return (
    <RootOverlayPortal zIndex={62}>
      <VideoGlassThemeContext.Provider value={glass}>
        {Platform.OS !== 'web' ? (
          <StatusBar
            hidden={effectiveFullScreen}
            barStyle={effectiveFullScreen || glass.isDark ? 'light-content' : 'dark-content'}
          />
        ) : null}

        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          enabled={Platform.OS === 'ios' && isMobilePortrait}
          style={[
            styles.modal,
            isMobilePortrait && keyboardPadding,
            { backgroundColor: effectiveFullScreen ? '#06090B' : glass.canvas },
          ]}
        >
          <View
            testID={testID}
            collapsable={false}
            onLayout={measureViewport}
            style={[
              styles.workspace,
              effectiveFullScreen ? styles.fullscreenWorkspace : getVideoCanvasAmbientStyle(glass),
              isFramed &&
                !effectiveFullScreen && {
                  maxWidth: width,
                  maxHeight: Math.min(height, windowHeight),
                },
              !effectiveFullScreen &&
                Platform.OS !== 'web' && {
                  paddingTop: insets?.top,
                  paddingBottom: insets?.bottom,
                },
            ]}
          >
            {/* 底层内容全部包在 FrostedBlurTarget 内，使展开抽屉在 Android 上获得实时 RenderEffect 高斯模糊 */}
            <FrostedBlurTarget targetRef={workspaceBlurTargetRef} style={styles.workspaceFill}>
              {/* 1. Desktop Slim Sticky Frosted Topbar */}
              {showDesktopTopbar ? (
                <View
                  key="video-desktop-topbar"
                  {...webGrainProps}
                  testID="video-desktop-topbar"
                  style={[
                    styles.desktopTopBar,
                    getVideoFrostedCardStyle(glass, 'bar'),
                    { borderBottomColor: glass.border },
                  ]}
                >
                  <View style={styles.topbarLeft}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="返回影视频道"
                      onPress={onClose}
                      hitSlop={resolveTouchHitSlop(36)}
                      style={({ pressed }) => [
                        styles.topbarBackBtn,
                        { backgroundColor: glass.cardBg, borderColor: glass.border },
                        pressed && styles.pressed,
                      ]}
                    >
                      <BackIcon size={17} color={glass.ink} strokeWidth={2.2} />
                    </Pressable>
                    <Text numberOfLines={1} style={[styles.topbarTitle, { color: glass.ink }]}>
                      {video.title}
                    </Text>
                    {hasEpisodes && episodeTitle ? (
                      <View style={[styles.topbarEpPill, { backgroundColor: glass.accentSoft }]}>
                        <Text
                          numberOfLines={1}
                          style={[styles.topbarEpText, { color: glass.accentBright }]}
                        >
                          {episodeTitle}
                        </Text>
                      </View>
                    ) : null}
                    {topbarSub ? (
                      <Text numberOfLines={1} style={[styles.topbarSub, { color: glass.muted }]}>
                        {topbarSub}
                      </Text>
                    ) : null}
                  </View>

                  <DesktopDragSpacer flex={1} />

                  <View style={styles.topbarRight}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={glass.isDark ? '切换朝霞浅白磨砂' : '切换暗夜影院磨砂'}
                      onPress={toggleGlassTheme}
                      hitSlop={resolveTouchHitSlop(36)}
                      testID="video-theme-toggle"
                      style={({ pressed }) => [
                        styles.topbarPillBtn,
                        { backgroundColor: glass.cardBg, borderColor: glass.border },
                        pressed && styles.pressed,
                      ]}
                    >
                      <ThemeModeIcon isDark={glass.isDark} color={glass.ink2} />
                      <Text style={[styles.topbarPillText, { color: glass.ink2 }]}>
                        {glass.isDark ? '朝霞浅白' : '暗夜影院'}
                      </Text>
                    </Pressable>
                    {Platform.OS === 'web' && isTauriDesktop() ? (
                      <View
                        style={[
                          styles.topbarWindowDivider,
                          { backgroundColor: glass.border },
                        ]}
                      />
                    ) : null}
                    <DesktopWindowButtons dark={glass.isDark} />
                  </View>
                </View>
              ) : null}

              {/* 裁剪和旋转会改变 Fabric 折叠布局的方式。保留视频画布及外层裁剪节点，
                  避免 Android 切换全屏时将 TextureView 移到另一父节点，丢失暂停帧。 */}
              <View
                key="video-unified-body"
                collapsable={false}
                style={
                  effectiveFullScreen
                    ? styles.unifiedBodyFullscreen
                    : isWide
                      ? styles.unifiedBodyDesktop
                      : styles.mobileBody
                }
              >
                <View
                  key="video-primary-column"
                  collapsable={false}
                  style={
                    effectiveFullScreen
                      ? styles.primaryColFullscreen
                      : isWide
                        ? styles.primaryColDesktop
                        : styles.primaryColMobile
                  }
                >
                  {/* INVARIANT Video Stage Shell */}
                  <View
                    key="video-stage-shell"
                    collapsable={false}
                    testID={isWide && !effectiveFullScreen ? 'video-theater-card' : undefined}
                    style={
                      effectiveFullScreen
                        ? styles.stageShellFullscreen
                        : isWide
                          ? styles.desktopStageShell
                          : styles.mobileStageShell
                    }
                  >
                    <View
                      {...(!effectiveFullScreen ? webFrameRimProps : {})}
                      ref={stageRef}
                      collapsable={false}
                      testID="video-stage-frame"
                      onLayout={({ nativeEvent }) => {
                        const { width: lw, height: lh } = nativeEvent.layout;
                        if (lw > 0 && lh > 0) {
                          setStageLayout((prev) =>
                            prev &&
                            Math.abs(prev.width - lw) < 1 &&
                            Math.abs(prev.height - lh) < 1
                              ? prev
                              : { width: lw, height: lh }
                          );
                        }
                      }}
                      style={[
                        styles.stage,
                        effectiveFullScreen
                          ? styles.expanded
                          : isWide
                            ? [styles.desktopStageInner, { height: desktopStageHeight }]
                            : [styles.mobileStage, { height: narrowHeight }],
                      ]}
                    >
                      <View collapsable={false} style={[styles.canvas, expandedCanvas]}>
                        {activeEpisode && activeLine ? (
                          effectiveMediaUrl ? (
                          <>
                            <FrostedBlurTarget
                              targetRef={stageBlurTargetRef}
                              style={StyleSheet.absoluteFill}
                            >
                              <VideoPlayer
                                key={playbackKey}
                                integratedControls
                                qualityPreference={qualityPreference}
                                onQualityFallback={setQualityPreference}
                                mediaUrl={effectiveMediaUrl}
                                enforceHd={needsDynamicResolve ? false : enforceHd}
                                type={activeEpisode.contentType}
                                title={caption}
                                posterUrl={video.posterUrl}
                                isLive={isLive}
                                autoPlay
                                showToolbar={false}
                                onDisplayControlsChange={handleDisplay}
                                initialPositionSec={resumePositionSec}
                                initialVolume={audioRef.current.volume}
                                initialMuted={audioRef.current.muted}
                                playbackRate={effectivePlaybackRate}
                                skipIntroSec={skipIntroSec}
                                skipOutroSec={
                                  autoNext && sleepTimer !== 'end_of_episode' ? skipOutroSec : 0
                                }
                                aspectMode={aspectMode}
                                autoPipOnBackground={autoPipOnBackground}
                                hasPrevEpisode={hasPrevEpisode}
                                hasNextEpisode={hasNextEpisode}
                                nextEpisodeUrl={Platform.OS === 'web' ? nextEpisodeUrl : nextEpisodeRawUrl}
                                nextEpisodeType={episodes[activeEpisodeIndex + 1]?.contentType}
                                nextEpisodeTitle={hasNextEpisode ? `${video.title} ${episodes[activeEpisodeIndex + 1]?.title}` : undefined}
                                onPrevEpisode={
                                  hasPrevEpisode
                                    ? () => selectEpisodeByIndex(activeEpisodeIndex - 1)
                                    : undefined
                                }
                                onNextEpisode={
                                  hasNextEpisode
                                    ? () => selectEpisodeByIndex(activeEpisodeIndex + 1)
                                    : undefined
                                }
                                onPlaybackRateChange={handlePlayerRateChange}
                                onTimeSnapshot={handleTimeSnapshot}
                                onProgress={handleProgress}
                                onEnded={handleEnded}
                                onSwitchLine={
                                  availableLines.length > 1 ? handleCycleLine : undefined
                                }
                                hasAlternateLines={availableLines.length > 1}
                              />
                            </FrostedBlurTarget>
                            <FrostedBlurTargetContext.Provider
                              value={Platform.OS === 'android' && rotateCanvas ? null : stageBlurTargetRef}
                            >
                              <VideoPlayerOverlay
                                key={'overlay-' + playbackKey}
                                controls={displayControls}
                                title={caption}
                                isLive={isLive}
                                hasEpisodes={hasEpisodes}
                                hasLines={availableLines.length > 1}
                                activeLineLabel={activeLine.label}
                                fullScreen={effectiveFullScreen}
                                rotated={rotateCanvas}
                                safeInsets={overlaySafeInsets}
                                wideTheater={wideTheater}
                                onToggleWideTheater={
                                  isWide && !effectiveFullScreen
                                    ? () => setWideTheater((prev) => !prev)
                                    : undefined
                                }
                                showBackButton={!isWide || effectiveFullScreen}
                                useExternalPane={isMobilePortrait}
                                playbackRate={playbackRate}
                                boostPlaybackRate={boostPlaybackRate}
                                onLongPressBoostChange={handleLongPressBoostChange}
                                onBoostRateChange={handleBoostRateChange}
                                brightness={brightness}
                                useSoftwareBrightnessDimmer={shouldApplySoftwareBrightnessDimmer({
                                  isWeb: Platform.OS === 'web',
                                  usingNativeBrightness,
                                  userAdjustedBrightness: brightnessUserAdjusted,
                                  brightness,
                                })}
                                onBrightnessChange={handleBrightnessChange}
                                aspectMode={aspectMode}
                                onAspectModeChange={(nextMode) => setAspectMode(nextMode)}
                                hideControls={nativePipActive || (searchingEpisodes && narrowHeight < 144)}
                                skipIntroSec={skipIntroSec}
                                skipOutroSec={skipOutroSec}
                                hasActiveTimer={sleepTimer !== 'off'}
                                pane={pane}
                                onPane={setPane}
                                onBack={handleBack}
                                onFullScreen={toggleFullscreen}
                                onSelectRate={applyRate}
                                onEpisodes={() =>
                                  effectiveFullScreen || wideTheater
                                    ? setPane(pane === 'episodes' ? null : 'episodes')
                                    : setFocusRequest((request) => request + 1)
                                }
                                onPrevious={
                                  hasPrevEpisode
                                    ? () => selectEpisodeByIndex(activeEpisodeIndex - 1)
                                    : undefined
                                }
                                onNext={
                                  hasNextEpisode
                                    ? () => selectEpisodeByIndex(activeEpisodeIndex + 1)
                                    : undefined
                                }
                                onExternal={
                                  onOpenFullScreen
                                    ? () => onOpenFullScreen(video, activeLine.id, activeEpisode.id)
                                    : undefined
                                }
                                onPip={handlePip}
                                toast={toastMessage}
                                timelineRef={timelineRef}
                                initialPosition={resumePositionSec}
                              >
                                {renderOverlayPaneContent()}
                              </VideoPlayerOverlay>
                            </FrostedBlurTargetContext.Provider>
                          </>
                          ) : resolveError ? (
                            <View style={[styles.emptyStage, { flexDirection: 'column', justifyContent: 'center', paddingHorizontal: 28 }]}>
                              <Text style={[styles.emptyStageText, { textAlign: 'center', lineHeight: 20 }]}>
                                {resolveError}
                              </Text>
                              <Pressable
                                accessibilityRole="button"
                                onPress={() => setResolveAttempt((n) => n + 1)}
                                style={{ marginTop: 10, paddingHorizontal: 18, paddingVertical: 7, borderRadius: 999, backgroundColor: '#FFFFFF' }}
                              >
                                <Text style={{ color: '#111111', fontSize: 13, fontWeight: '600' }}>重试加载</Text>
                              </Pressable>
                              {switchPlaybackSource ? (
                                <Pressable accessibilityRole="button" onPress={switchPlaybackSource} style={{ padding: 9 }}>
                                  <Text style={styles.emptyStageText}>{localEpisode ? '切到在线' : '切到本机'}</Text>
                                </Pressable>
                              ) : null}
                            </View>
                          ) : (
                            <View style={StyleSheet.absoluteFill}>
                              {video.posterUrl ? (
                                <Image
                                  source={{ uri: video.posterUrl }}
                                  resizeMode="cover"
                                  blurRadius={Platform.OS === 'android' ? 18 : 24}
                                  style={[StyleSheet.absoluteFill, { opacity: 0.42 }]}
                                />
                              ) : null}
                              <VideoLoadingOverlay
                                visible
                                variant="initial"
                                title={localEpisode ? '正在打开离线视频' : '正在解析片源'}
                                subtitle={localEpisode ? '读取本机文件' : '准备播放'}
                              />
                            </View>
                          )
                        ) : (
                          <Pressable
                            accessibilityRole="button"
                            onPress={onClose}
                            style={styles.emptyStage}
                          >
                            <BackIcon size={19} color="#fff" />
                            <Text style={styles.emptyStageText}>暂无播放线路，返回影视</Text>
                          </Pressable>
                        )}
                      </View>
                    </View>
                  </View>

                  {/* Below-Video Scroll Content (Desktop Footer + Suggestions OR Mobile Hero + Strip + Suggestions) */}
                  {!effectiveFullScreen ? (
                    <ScrollView
                      key="video-below-scroll"
                      testID={isWide ? 'video-desktop-below-scroll' : 'video-mobile-scroll'}
                      style={styles.mobileScroll}
                      contentContainerStyle={
                        isWide ? styles.desktopBelowScrollContent : styles.mobileScrollContent
                      }
                      showsVerticalScrollIndicator={false}
                      keyboardShouldPersistTaps="handled"
                    >
                      {isWide ? (
                        <>
                          <View
                            {...webGrainProps}
                            testID="video-hero-card"
                            style={[
                              styles.desktopFooterCard,
                              getVideoFrostedCardStyle(glass, 'popover'),
                            ]}
                          >
                            <View style={styles.footerLeft}>
                              <Text
                                accessibilityRole="header"
                                numberOfLines={1}
                                style={[styles.footerTitle, { color: glass.ink }]}
                              >
                                {video.title}
                              </Text>
                              {video.rating === 'adult' ? (
                                <Text style={styles.adultTag}>18+</Text>
                              ) : null}
                              {remarksLabel ? (
                                <View
                                  style={[styles.statusPill, { backgroundColor: glass.accentSoft }]}
                                >
                                  <Text
                                    numberOfLines={1}
                                    style={[styles.statusPillText, { color: glass.accentBright }]}
                                  >
                                    {remarksLabel}
                                  </Text>
                                </View>
                              ) : null}
                              {factsText ? (
                                <Text
                                  numberOfLines={1}
                                  style={[styles.footerFacts, { color: glass.muted }]}
                                >
                                  {factsText}
                                </Text>
                              ) : null}
                            </View>

                            <View style={styles.heroTopActions}>
                              <Pressable
                                testID="video-action-favorite"
                                accessibilityRole="button"
                                accessibilityState={{ selected: favorited }}
                                accessibilityLabel={favorited ? '取消收藏该影片' : '收藏该影片'}
                                onPress={handleToggleFavorite}
                                hitSlop={resolveTouchHitSlop(36)}
                                style={({ pressed }) => [
                                  styles.heroDetailPill,
                                  {
                                    backgroundColor: favorited
                                      ? glass.isDark
                                        ? 'rgba(255, 107, 92, 0.20)'
                                        : 'rgba(232, 82, 68, 0.11)'
                                      : glass.cardBg,
                                    borderColor: favorited
                                      ? glass.isDark
                                        ? 'rgba(255, 130, 114, 0.56)'
                                        : 'rgba(220, 74, 62, 0.36)'
                                      : glass.border,
                                  },
                                  pressed && styles.pressed,
                                ]}
                              >
                                <Animated.View style={{ transform: [{ scale: favScale }] }}>
                                  <VideoFavoriteHeartIcon
                                    filled={favorited}
                                    color={favorited ? '#E85244' : glass.ink2}
                                    size={13.5}
                                  />
                                </Animated.View>
                                <Text
                                  style={[
                                    styles.actionBtnText,
                                    {
                                      color: favorited
                                        ? glass.isDark
                                          ? '#FFB4A8'
                                          : '#C93D30'
                                        : glass.ink,
                                    },
                                  ]}
                                >
                                  {favorited ? '已藏' : '收藏'}
                                </Text>
                              </Pressable>

                              <Pressable
                                accessibilityRole="button"
                                accessibilityLabel="查看影片完整简介与演职员"
                                onPress={() => setPane('detail')}
                                hitSlop={resolveTouchHitSlop(36)}
                                style={({ pressed }) => [
                                  styles.heroDetailPill,
                                  { backgroundColor: glass.cardBg, borderColor: glass.border },
                                  pressed && styles.pressed,
                                ]}
                              >
                                <Text style={[styles.actionBtnText, { color: glass.ink }]}>简介</Text>
                                <ChevronIcon size={12} color={glass.muted} />
                              </Pressable>
                            </View>
                          </View>

                          {!hasEpisodes || wideTheater ? downloadBar : null}
                          {suggestions ? (
                            <View style={styles.belowTheater}>{suggestions}</View>
                          ) : null}
                        </>
                      ) : (
                        <>
                          {/* Card 1: Ultra-Clean Compact Title + Theme Icon + 简介 > + 2-Line Synopsis */}
                          <View
                            {...webGrainProps}
                            testID="video-hero-card"
                            style={[
                              styles.mobileHeroCard,
                              getVideoFrostedCardStyle(glass, 'popover'),
                            ]}
                          >
                            <View style={styles.mobileHeroTitleRow}>
                              <Text
                                accessibilityRole="header"
                                numberOfLines={2}
                                textBreakStrategy="balanced"
                                style={[
                                  styles.mobileHeroTitle,
                                  { color: glass.ink },
                                  Platform.OS === 'web' && ({ textWrap: 'balance' } as object),
                                ]}
                              >
                                {video.title}
                              </Text>
                              {video.rating === 'adult' ? (
                                <Text style={styles.adultTag}>18+</Text>
                              ) : null}
                              {remarksLabel ? (
                                <View
                                  style={[
                                    styles.statusPill,
                                    styles.mobileStatusPill,
                                    { backgroundColor: glass.accentSoft },
                                  ]}
                                >
                                  <Text
                                    numberOfLines={1}
                                    style={[
                                      styles.statusPillText,
                                      { color: glass.accentBright },
                                    ]}
                                  >
                                    {remarksLabel}
                                  </Text>
                                </View>
                              ) : null}
                            </View>
                            <View style={styles.mobileHeroMeta}>
                              {factsText ? (
                                <Text
                                  numberOfLines={1}
                                  style={[styles.mobileHeroFacts, { color: glass.muted }]}
                                >
                                  {factsText}
                                </Text>
                              ) : null}
                              <View style={[styles.heroTopActions, styles.mobileHeroActions]}>
                                <Pressable
                                  testID="video-action-favorite"
                                  accessibilityRole="button"
                                  accessibilityState={{ selected: favorited }}
                                  accessibilityLabel={favorited ? '取消收藏该影片' : '收藏该影片'}
                                  onPress={handleToggleFavorite}
                                  hitSlop={resolveTouchHitSlop(36)}
                                  style={({ pressed }) => [
                                    styles.heroFavPillMobile,
                                    {
                                      backgroundColor: favorited
                                        ? glass.isDark
                                          ? 'rgba(255, 107, 92, 0.22)'
                                          : 'rgba(232, 82, 68, 0.12)'
                                        : glass.cardBg,
                                      borderColor: favorited
                                        ? glass.isDark
                                          ? 'rgba(255, 130, 114, 0.56)'
                                          : 'rgba(220, 74, 62, 0.36)'
                                        : glass.border,
                                    },
                                    pressed && styles.pressed,
                                  ]}
                                >
                                  <Animated.View style={{ transform: [{ scale: favScale }] }}>
                                    <VideoFavoriteHeartIcon
                                      filled={favorited}
                                      color={favorited ? '#E85244' : glass.ink2}
                                      size={13}
                                    />
                                  </Animated.View>
                                  <Text
                                    style={[
                                      styles.actionBtnText,
                                      {
                                        color: favorited
                                          ? glass.isDark
                                            ? '#FFB4A8'
                                            : '#C93D30'
                                          : glass.ink,
                                      },
                                    ]}
                                  >
                                    {favorited ? '已藏' : '收藏'}
                                  </Text>
                                </Pressable>
                                <Pressable
                                  accessibilityRole="button"
                                  accessibilityLabel={
                                    glass.isDark ? '切换朝霞浅白模式' : '切换暗夜影院模式'
                                  }
                                  onPress={toggleGlassTheme}
                                  hitSlop={resolveTouchHitSlop(36)}
                                  testID="video-mobile-theme-toggle"
                                  style={({ pressed }) => [
                                    styles.heroThemeIconBtn,
                                    { backgroundColor: glass.cardBg, borderColor: glass.border },
                                    pressed && styles.pressed,
                                  ]}
                                >
                                  <ThemeModeIcon isDark={glass.isDark} color={glass.ink2} />
                                </Pressable>
                                <Pressable
                                  accessibilityRole="button"
                                  accessibilityLabel="查看影片完整简介与演职员"
                                  onPress={() => setPane('detail')}
                                  hitSlop={resolveTouchHitSlop(36)}
                                  style={({ pressed }) => [
                                    styles.heroDetailPill,
                                    { backgroundColor: glass.cardBg, borderColor: glass.border },
                                    pressed && styles.pressed,
                                  ]}
                                >
                                  <Text style={[styles.actionBtnText, { color: glass.ink }]}>
                                    简介
                                  </Text>
                                  <ChevronIcon size={12} color={glass.muted} />
                                </Pressable>
                              </View>
                            </View>

                            {hasMeaningfulVideoText(video.description) ? (
                              <Text
                                numberOfLines={2}
                                style={[styles.mobileSynopsis, { color: glass.ink2 }]}
                              >
                                {video.description.trim()}
                              </Text>
                            ) : null}
                          </View>

                          {!hasEpisodes ? downloadBar : null}
                          {/* Card 2: 外置多行快速选集 + 同卡双态离线缓存（方案 A） */}
                          <VideoMobileEpisodeStrip
                            video={video}
                            activeLine={activeLine}
                            activeEpisodeIndex={activeEpisodeIndex}
                            watchedSet={watchedSet}
                            downloadConfig={episodeDownloadConfig}
                            onSelectEpisode={selectEpisodeByIndex}
                            onSelectLine={handleSelectLine}
                            onOpenAllEpisodes={() => setPane('episodes')}
                          />

                          {/* Card 3: Suggestions immediately visible above the fold */}
                          {suggestions}
                        </>
                      )}
                    </ScrollView>
                  ) : null}
                </View>

                {/* Desktop Right Aligned Frosted Playlist Dock (hidden in wideTheater / fullscreen) */}
                {isWide && !effectiveFullScreen && !wideTheater ? (
                  <View
                    key="video-desktop-dock"
                    testID="video-desktop-dock"
                    style={[styles.desktopDockWrap, { width: sidebarWidth }]}
                  >
                    <VideoEpisodePanel {...episodeProps} focusRequest={focusRequest} />
                  </View>
                ) : null}
              </View>
            </FrostedBlurTarget>

            {/* 3. Unified V3 Frosted Bottom Sheet (Real Gaussian Blur on Android/iOS/Web!) */}
            {useBottomSheet && pane ? (
              <FrostedBlurTargetContext.Provider value={workspaceBlurTargetRef}>
                <View
                  style={[
                    styles.sheetLayer,
                    isMobilePortrait ? { top: narrowHeight + stageSpacing } : StyleSheet.absoluteFill,
                  ]}
                  accessibilityViewIsModal
                >
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="关闭底部抽屉"
                    onPress={() => setPane(null)}
                    style={[StyleSheet.absoluteFill, { backgroundColor: glass.backdrop }]}
                  />
                  <View
                    {...webGrainProps}
                    testID="video-frosted-bottom-sheet"
                    style={[
                      styles.bottomSheet,
                      getVideoFrostedCardStyle(glass, 'drawer'),
                      Platform.OS !== 'web' && { backgroundColor: 'transparent' },
                      {
                        borderTopColor: glass.border,
                        paddingBottom: Math.max(16, (insets?.bottom ?? 0) + 12),
                      },
                      searchingEpisodes && styles.searchingSheet,
                    ]}
                  >
                    <FrostedGlassBackdrop
                      variant={glass.key}
                      kind="drawer"
                      tintColor={Platform.OS === 'android'
                        ? glass.isDark ? 'rgba(19,25,31,0.82)' : 'rgba(253,251,247,0.82)'
                        : undefined}
                      borderTopLeftRadius={26}
                      borderTopRightRadius={26}
                      webStyleHandled
                    />
                    {!searchingEpisodes ? <View style={[styles.sheetHandle, { backgroundColor: glass.ink }]} /> : null}
                    <View style={[styles.sheetHeader, searchingEpisodes && { display: 'none' }]}>
                      <View style={styles.sheetHeaderCopy}>
                        <Text style={[styles.sheetTitle, { color: glass.ink }]}>
                          {bottomSheetMeta.title}
                        </Text>
                        {bottomSheetMeta.sub ? (
                          <Text numberOfLines={1} style={[styles.sheetSub, { color: glass.muted }]}>
                            {bottomSheetMeta.sub}
                          </Text>
                        ) : null}
                      </View>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="关闭抽屉"
                        onPress={() => setPane(null)}
                        hitSlop={resolveTouchHitSlop(36)}
                        style={({ pressed }) => [
                          styles.sheetCloseBtn,
                          { backgroundColor: glass.cardBg, borderColor: glass.border },
                          pressed && styles.pressed,
                        ]}
                      >
                        <Svg width={15} height={15} viewBox="0 0 24 24" fill="none">
                          <Path
                            d="M18 6L6 18M6 6l12 12"
                            stroke={glass.ink}
                            strokeWidth={2.2}
                            strokeLinecap="round"
                          />
                        </Svg>
                      </Pressable>
                    </View>
                    <ScrollView
                      style={styles.sheetBodyScroll}
                      contentContainerStyle={styles.sheetBodyContent}
                      showsVerticalScrollIndicator={false}
                      keyboardShouldPersistTaps="handled"
                    >
                      {renderBottomSheetBody()}
                    </ScrollView>
                  </View>
                </View>
              </FrostedBlurTargetContext.Provider>
            ) : null}
          </View>
          {!showDesktopTopbar && !nativePipActive ? (
            <DesktopFloatingTitlebar dark={effectiveFullScreen || glass.isDark} overlay />
          ) : null}
        </KeyboardAvoidingView>
      </VideoGlassThemeContext.Provider>
    </RootOverlayPortal>
  );
}

const styles = StyleSheet.create({
  modal: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  workspace: { position: 'relative', width: '100%', height: '100%', overflow: 'hidden' },
  workspaceFill: { flex: 1, width: '100%', height: '100%' },
  fullscreenWorkspace: { backgroundColor: '#050709' },
  unifiedBodyFullscreen: { flex: 1, width: '100%', height: '100%' },
  unifiedBodyDesktop: {
    flex: 1,
    minHeight: 0,
    flexDirection: 'row',
    width: '100%',
    maxWidth: 1360,
    alignSelf: 'center',
    padding: 16,
    gap: 16,
  },
  primaryColFullscreen: { flex: 1, width: '100%', height: '100%' },
  primaryColDesktop: { flex: 1, minWidth: 0, minHeight: 0, gap: 12 },
  primaryColMobile: { flex: 1, minHeight: 0, width: '100%' },
  stageShellFullscreen: { flex: 1, width: '100%', height: '100%' },
  desktopStageShell: {
    width: '100%',
    flexShrink: 0,
    borderRadius: 24,
    overflow: 'hidden',
    ...(Platform.OS === 'web'
      ? ({
          boxShadow: '0 22px 52px rgba(14, 28, 22, 0.16), 0 6px 18px rgba(14, 28, 22, 0.08)',
        } as object)
      : null),
  },
  desktopBelowScrollContent: {
    paddingBottom: 24,
    gap: 12,
    width: '100%',
  },
  desktopFooterCard: {
    position: 'relative',
    borderRadius: 20,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    overflow: 'hidden',
  },
  desktopTopBar: {
    position: 'relative',
    height: 48,
    paddingHorizontal: 18,
    borderBottomWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    zIndex: 20,
  },
  topbarLeft: { flexDirection: 'row', alignItems: 'center', gap: 12, flex: 1, minWidth: 0, zIndex: 1 },
  topbarBackBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  topbarTitle: { fontSize: 15, fontWeight: '800', flexShrink: 1 },
  topbarEpPill: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 999, flexShrink: 0 },
  topbarEpText: { fontSize: 12, fontWeight: '700' },
  topbarSub: { fontSize: 12, flexShrink: 1 },
  topbarRight: { flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 0, zIndex: 1 },
  topbarWindowDivider: { width: 1, height: 18, marginLeft: 2, marginRight: 2 },
  topbarPillBtn: {
    minHeight: 36,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  topbarPillText: { fontSize: 12, fontWeight: '600' },
  desktopScroll: { flex: 1, minHeight: 0 },
  desktopScrollContent: {
    padding: 16,
    paddingBottom: 32,
    gap: 14,
    maxWidth: 1360,
    width: '100%',
    alignSelf: 'center',
  },
  theaterRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 14,
    width: '100%',
  },
  theaterCard: {
    flex: 1,
    minWidth: 0,
    position: 'relative',
    borderRadius: 24,
    borderWidth: 1,
    overflow: 'hidden',
    ...(Platform.OS === 'web'
      ? ({
          boxShadow: '0 22px 52px rgba(14, 28, 22, 0.16), 0 6px 18px rgba(14, 28, 22, 0.08)',
        } as object)
      : null),
  },
  desktopDockWrap: { flexShrink: 0, height: '100%', minHeight: 320 },
  belowTheater: { width: '100%', minWidth: 0 },
  stage: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#0B1014',
    overflow: 'hidden',
  },
  desktopStageInner: {
    width: '100%',
    borderRadius: 24,
  },
  mobileStageShell: {
    paddingHorizontal: 10,
    paddingTop: 10,
    paddingBottom: 2,
    flexShrink: 0,
    width: '100%',
  },
  mobileStage: {
    width: '100%',
    flexShrink: 0,
    borderRadius: 20,
    ...(Platform.OS === 'web'
      ? ({
          boxShadow: '0 14px 34px rgba(14, 28, 22, 0.18), 0 3px 10px rgba(14, 28, 22, 0.10)',
        } as object)
      : null),
  },
  canvas: { flexShrink: 0, backgroundColor: '#000' },
  expanded: { width: '100%', height: '100%' },
  emptyStage: {
    flex: 1,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    padding: 16,
    gap: 10,
  },
  emptyStageText: { fontSize: 14, color: '#F1F6F3', fontWeight: '600' },
  footerStrip: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderTopWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    zIndex: 1,
  },
  footerLeft: { flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1, minWidth: 0 },
  footerTitle: { fontSize: 16, fontWeight: '800', flexShrink: 0 },
  footerFacts: { fontSize: 12, flexShrink: 1 },
  adultTag: {
    color: '#FFAB9E',
    fontSize: 10.5,
    fontWeight: '700',
    paddingHorizontal: 5,
    paddingVertical: 1.5,
    borderRadius: 4,
    backgroundColor: '#412522',
  },
  statusPill: { paddingHorizontal: 8, paddingVertical: 2.5, borderRadius: 999, flexShrink: 0 },
  statusPillText: { fontSize: 11, fontWeight: '700' },
  mobileBody: {
    flex: 1,
    minHeight: 0,
    width: '100%',
    maxWidth: '100%',
    overflow: 'hidden',
  },
  mobileScroll: { flex: 1, minHeight: 0, width: '100%' },
  mobileScrollContent: {
    padding: 10,
    paddingBottom: 28,
    gap: 10,
    width: '100%',
    maxWidth: '100%',
  },
  mobileHeroCard: {
    position: 'relative',
    borderRadius: 18,
    borderWidth: 1,
    padding: 13,
    gap: 8,
    overflow: 'hidden',
    width: '100%',
    maxWidth: '100%',
    minWidth: 0,
  },
  mobileHeroMeta: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 6,
    zIndex: 1,
  },
  mobileHeroTitleRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 6, zIndex: 1 },
  mobileHeroTitle: { flex: 1, minWidth: 0, fontSize: 16, fontWeight: '800', lineHeight: 22 },
  mobileStatusPill: { maxWidth: '38%' },
  mobileHeroFacts: { maxWidth: '100%', marginRight: 'auto', fontSize: 12, lineHeight: 17 },
  mobileHeroActions: { maxWidth: '100%', flexWrap: 'wrap', justifyContent: 'flex-end' },
  mobileSynopsis: { fontSize: 12, lineHeight: 18.5, zIndex: 1 },
  heroTopActions: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0 },
  heroFavPillMobile: {
    minHeight: 36,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flexShrink: 0,
  },
  heroThemeIconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroDetailPill: {
    minHeight: 36,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flexShrink: 0,
  },
  actionBtnText: { fontSize: 12, fontWeight: '600' },
  popLinesScroll: { flexGrow: 0, flexShrink: 1, minHeight: 0 },
  popLinesList: { gap: 3 },
  popLineRow: {
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 9,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  popLineRowActive: { backgroundColor: 'rgba(53, 211, 148, 0.22)' },
  popLineCopy: { flex: 1, minWidth: 0, gap: 1 },
  popLineTitle: { fontSize: 12, fontWeight: '600', color: 'rgba(255,255,255,0.92)' },
  popLineTitleActive: { color: '#6FF0BC', fontWeight: '700' },
  popLineSub: { fontSize: 10, color: 'rgba(255,255,255,0.52)' },
  sheetLayer: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    justifyContent: 'flex-end',
    zIndex: 40,
  },
  bottomSheet: {
    position: 'relative',
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    borderTopWidth: 1,
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 20,
    maxHeight: '88%',
    overflow: 'hidden',
    gap: 12,
  },
  searchingSheet: { maxHeight: '100%', paddingTop: 8, paddingBottom: 8, gap: 6 },
  sheetHandle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    alignSelf: 'center',
    opacity: 0.22,
    zIndex: 1,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    zIndex: 1,
  },
  sheetHeaderCopy: { flex: 1, minWidth: 0, gap: 2 },
  sheetTitle: { fontSize: 15, fontWeight: '800' },
  sheetSub: { fontSize: 12 },
  sheetCloseBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  sheetBodyScroll: { flexGrow: 0, zIndex: 1 },
  sheetBodyContent: { paddingBottom: 6 },
  sheetRateGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  sheetRateCell: {
    width: '23.2%',
    height: 42,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetRateLabel: { fontSize: 13, fontWeight: '700', fontVariant: ['tabular-nums'] },
  sheetRateSub: { fontSize: 10, marginTop: 1 },
  sheetLinesList: { gap: 8 },
  sheetLineRow: {
    padding: 12,
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  sheetLineCopy: { flex: 1, minWidth: 0, gap: 2 },
  sheetLineTitle: { fontSize: 13, fontWeight: '700' },
  sheetLineSub: { fontSize: 11 },
  sheetLineTag: { fontSize: 12, fontWeight: '700', flexShrink: 0 },
  sheetDetailWrap: { gap: 11 },
  sheetDetailTop: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
  sheetDetailMeta: { flex: 1, minWidth: 0, gap: 4 },
  sheetDetailTitle: { fontSize: 16, fontWeight: '800', lineHeight: 22 },
  sheetDetailSub: { fontSize: 12, lineHeight: 18 },
  sheetDetailStatus: { fontSize: 12, fontWeight: '700' },
  sheetDetailBox: { borderRadius: 14, borderWidth: 1, padding: 12, gap: 6 },
  sheetDetailHeading: { fontSize: 13, fontWeight: '700' },
  sheetDetailSynopsis: { fontSize: 12.5, lineHeight: 20 },
  sheetCreditRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 6 },
  sheetCreditLabel: { fontSize: 12, flexShrink: 0 },
  sheetCreditVal: { fontSize: 12, fontWeight: '600', textAlign: 'right', flex: 1 },
  pressed: { opacity: 0.72 },
});
