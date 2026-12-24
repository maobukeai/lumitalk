import React, {
  forwardRef,
  useCallback,
  useContext,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { LinearGradient } from 'expo-linear-gradient';
import {
  ActivityIndicator,
  Animated,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
} from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import Svg, { Path, Rect } from 'react-native-svg';
import { BackIcon, CheckIcon, ChevronIcon } from '../Icons';
import { DesktopFloatingTitlebar } from '../DesktopWindowControls';
import { resolveTouchHitSlop } from '../../theme/tokens';
import { getCinemaGlassStyle } from './videoFrostedTheme';
import { VideoPlayer, type VideoPlayerDisplayControls } from './VideoPlayer';
import {
  isHuangguoPlaybackPlaceholder,
  peekResolvedHuangguoPlaybackUrl,
  resolveHuangguoPlaybackUrl,
} from '../../infrastructure/video/huangguoDramaSource';
import {
  invalidateFanqiePlaybackUrl,
  isFanqiePlaybackPlaceholder,
  peekResolvedFanqiePlaybackUrl,
  resolveFanqiePlaybackUrl,
} from '../../infrastructure/video/fanqieDramaSource';
import {
  computeScrubSecondsFromDelta,
  prefetchNextEpisodeManifest,
  resolveWebPrefetchUrl,
} from './videoPlaybackTuning';
import { warmNextDramaCandidate } from './videoPlaybackWarmup';
import { formatVideoTime } from './VideoPlayerOverlay';
import { VideoPosterCover, type VideoItemLike } from './VideoPosterCard';
import { formatVideoRemarks, hasMeaningfulVideoText } from './VideoEpisodePanel';
import { indexEpisodes } from './videoEpisodeGroups';
import type {
  VideoSeriesPrefsPatch,
  VideoWatchProgressPayload,
} from './VideoDetailSheet';
import {
  cycleDramaPlaybackRate,
  formatDramaEpisodeBadge,
  formatDramaRateLabel,
  isDramaFavorite,
  isLandscapeVideoResolution,
  resolveDramaAspectMode,
  resolveDramaInitialPlayback,
  resolveDramaStageLayout,
  resolveDramaSwipeAction,
  toggleDramaFavorite,
  type DramaAspectPreference,
  type DramaWatchRecordLike,
} from './shortDramaPlayerLogic';

const ACCENT = '#FF6B3D';
const ACCENT_SOFT = 'rgba(255, 107, 61, 0.22)';
const ACCENT_BORDER = 'rgba(255, 107, 61, 0.65)';
const LONG_PRESS_DELAY_MS = 320;
const LONG_PRESS_MOVE_LIMIT = 10;
const PREFETCH_AHEAD_COUNT = 2;

type DramaDrawerMode = null | 'episodes' | 'info';

export interface ShortDramaPlayerSheetProps {
  visible: boolean;
  video: VideoItemLike | null;
  catalog?: readonly VideoItemLike[];
  sourceName?: string;
  sourceId: string;
  enforceHd?: boolean;
  watchRecord?: DramaWatchRecordLike | null;
  onClose: () => void;
  onSelectDrama?: (drama: VideoItemLike) => void;
  onSaveWatchProgress?: (record: VideoWatchProgressPayload) => void;
  onUpdateSeriesPrefs?: (prefs: VideoSeriesPrefsPatch) => void;
  testID?: string;
}

interface ScrubberHandle {
  update: (currentSec: number, durationSec: number) => void;
}

function DramaHeartGlyph({
  size = 24,
  color = '#FFFFFF',
  filled = false,
}: {
  size?: number;
  color?: string;
  filled?: boolean;
}) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M12 20.2c-.3 0-.6-.1-.8-.3l-6.6-6.2a4.6 4.6 0 0 1 6.5-6.5l.9.9.9-.9a4.6 4.6 0 0 1 6.5 6.5l-6.6 6.2c-.2.2-.5.3-.8.3Z"
        fill={filled ? color : 'none'}
        stroke={color}
        strokeWidth={1.9}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

function PlayGlyph({ size = 34, color = '#FFFFFF' }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M7.5 4.8a1.2 1.2 0 0 0-1.8 1.04v12.32a1.2 1.2 0 0 0 1.8 1.04l10.6-6.16a1.2 1.2 0 0 0 0-2.08L7.5 4.8Z"
        fill={color}
      />
    </Svg>
  );
}

function GridEpisodesGlyph({ size = 24, color = '#FFFFFF' }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Rect x={3.5} y={4} width={7} height={7} rx={1.8} stroke={color} strokeWidth={1.9} />
      <Rect x={13.5} y={4} width={7} height={7} rx={1.8} stroke={color} strokeWidth={1.9} />
      <Rect x={3.5} y={14} width={7} height={7} rx={1.8} stroke={color} strokeWidth={1.9} />
      <Rect x={13.5} y={14} width={7} height={7} rx={1.8} stroke={color} strokeWidth={1.9} />
    </Svg>
  );
}

function SpeedGlyph({ size = 23, color = '#FFFFFF' }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M4.5 16.5a8 8 0 1 1 15 0"
        stroke={color}
        strokeWidth={1.9}
        strokeLinecap="round"
      />
      <Path
        d="M12 13.5 16.2 9"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
      />
      <Path
        d="M8.5 19h7"
        stroke={color}
        strokeWidth={1.8}
        strokeLinecap="round"
      />
    </Svg>
  );
}

function InfoGlyph({ size = 23, color = '#FFFFFF' }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M6 4.5h12a1.5 1.5 0 0 1 1.5 1.5v12a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 18V6A1.5 1.5 0 0 1 6 4.5Z"
        stroke={color}
        strokeWidth={1.8}
      />
      <Path
        d="M8.2 9.2h7.6M8.2 13h7.6M8.2 16.3h4.5"
        stroke={color}
        strokeWidth={1.8}
        strokeLinecap="round"
      />
    </Svg>
  );
}

function CleanScreenGlyph({ size = 23, color = '#FFFFFF' }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15"
        stroke={color}
        strokeWidth={1.9}
        strokeLinecap="round"
      />
    </Svg>
  );
}

function VolumeGlyph({ muted, size = 18, color = '#FFFFFF' }: { muted: boolean; size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M11 5.5 6.8 9H4a1 1 0 0 0-1 1v4a1 1 0 0 0 1 1h2.8L11 18.5V5.5Z"
        stroke={color}
        strokeWidth={1.9}
        strokeLinejoin="round"
      />
      {muted ? (
        <Path
          d="m15.5 9.5 5 5m0-5-5 5"
          stroke={color}
          strokeWidth={1.9}
          strokeLinecap="round"
        />
      ) : (
        <Path
          d="M15.2 9.1a4 4 0 0 1 0 5.8M18 6.8a7.4 7.4 0 0 1 0 10.4"
          stroke={color}
          strokeWidth={1.9}
          strokeLinecap="round"
        />
      )}
    </Svg>
  );
}

function CloseXGlyph({ size = 18, color = '#FFFFFF' }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M6.5 6.5l11 11M17.5 6.5l-11 11"
        stroke={color}
        strokeWidth={2.1}
        strokeLinecap="round"
      />
    </Svg>
  );
}

function SwapOrderGlyph({ size = 13, color = '#FFFFFF' }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M7 5v14m0 0-3.5-3.5M7 19l3.5-3.5M17 19V5m0 0-3.5 3.5M17 5l3.5 3.5"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

function LandscapeToggleGlyph({
  active = false,
  size = 17,
  color = '#FFFFFF',
}: {
  active?: boolean;
  size?: number;
  color?: string;
}) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      {active ? (
        <>
          <Rect x={7} y={3} width={10} height={18} rx={2} stroke={color} strokeWidth={1.9} />
          <Path d="M10.5 18h3" stroke={color} strokeWidth={1.9} strokeLinecap="round" />
        </>
      ) : (
        <>
          <Rect x={3} y={6} width={18} height={12} rx={2} stroke={color} strokeWidth={1.9} />
          <Path
            d="M8.5 9.5H6.5v2M15.5 14.5h2v-2"
            stroke={color}
            strokeWidth={1.8}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      )}
    </Svg>
  );
}

function MiniPauseGlyph({ size = 14, color = '#FFFFFF' }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Rect x={6} y={5} width={4} height={14} rx={1.2} fill={color} />
      <Rect x={14} y={5} width={4} height={14} rx={1.2} fill={color} />
    </Svg>
  );
}

/**
 * 隔离更新的超细互动进度条（仿抖音/红果短剧：平时极细不挡画面，按下拖动时加粗并浮现时间气泡）
 */
const DramaScrubberBar = forwardRef<
  ScrubberHandle,
  {
    onSeek: (sec: number) => void;
    hidden?: boolean;
    rotated?: boolean;
  }
>(function DramaScrubberBar({ onSeek, hidden, rotated = false }, ref) {
  const [timeState, setTimeState] = useState({ currentSec: 0, durationSec: 0 });
  const [dragging, setDragging] = useState(false);
  const [dragRatio, setDragRatio] = useState(0);
  const trackWidthRef = useRef(1);
  const durationRef = useRef(0);
  const dragRatioRef = useRef(0);
  const grantLocationXRef = useRef(0);
  const rotatedRef = useRef(rotated);
  rotatedRef.current = rotated;
  const onSeekRef = useRef(onSeek);
  onSeekRef.current = onSeek;

  useImperativeHandle(ref, () => ({
    update(currentSec: number, durationSec: number) {
      if (durationSec > 0) durationRef.current = durationSec;
      setTimeState((prev) => {
        if (
          Math.abs(prev.currentSec - currentSec) < 0.25 &&
          Math.abs(prev.durationSec - durationSec) < 0.5
        ) {
          return prev;
        }
        return {
          currentSec: Math.max(0, currentSec),
          durationSec: durationSec > 0 ? durationSec : prev.durationSec,
        };
      });
    },
  }));

  const ratioFromLocation = (locationX: number) => {
    const width = Math.max(1, trackWidthRef.current);
    return Math.max(0, Math.min(1, locationX / width));
  };

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => durationRef.current > 0,
        onMoveShouldSetPanResponder: () => durationRef.current > 0,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (ev) => {
          grantLocationXRef.current = ev.nativeEvent.locationX;
          const next = ratioFromLocation(ev.nativeEvent.locationX);
          dragRatioRef.current = next;
          setDragging(true);
          setDragRatio(next);
        },
        onPanResponderMove: (_ev, gestureState) => {
          const next = computeScrubSecondsFromDelta({
            grantLocationX: grantLocationXRef.current,
            deltaX: gestureState.dx,
            deltaY: gestureState.dy,
            trackWidth: trackWidthRef.current,
            maximum: 1,
            rotated: rotatedRef.current,
          });
          dragRatioRef.current = next;
          setDragRatio(next);
        },
        onPanResponderRelease: (_ev, gestureState) => {
          const next = computeScrubSecondsFromDelta({
            grantLocationX: grantLocationXRef.current,
            deltaX: gestureState.dx,
            deltaY: gestureState.dy,
            trackWidth: trackWidthRef.current,
            maximum: 1,
            rotated: rotatedRef.current,
          });
          dragRatioRef.current = next;
          setDragging(false);
          if (durationRef.current > 0) {
            onSeekRef.current(next * durationRef.current);
          }
        },
        onPanResponderTerminate: () => {
          setDragging(false);
        },
      }),
    []
  );

  if (hidden) return null;

  const duration = timeState.durationSec > 0 ? timeState.durationSec : durationRef.current;
  const ratio = dragging
    ? dragRatio
    : duration > 0
      ? Math.max(0, Math.min(1, timeState.currentSec / duration))
      : 0;
  const previewSec = dragging ? dragRatio * duration : timeState.currentSec;

  return (
    <View style={styles.scrubberWrap}>
      {dragging && duration > 0 ? (
        <View pointerEvents="none" style={styles.scrubberTimeBubble}>
          <Text style={styles.scrubberTimeCurrent}>{formatVideoTime(previewSec)}</Text>
          <Text style={styles.scrubberTimeSep}> / </Text>
          <Text style={styles.scrubberTimeTotal}>{formatVideoTime(duration)}</Text>
        </View>
      ) : null}
      <View
        {...panResponder.panHandlers}
        onLayout={(ev: LayoutChangeEvent) => {
          trackWidthRef.current = Math.max(1, ev.nativeEvent.layout.width);
        }}
        style={styles.scrubberHitArea}
        accessibilityRole="adjustable"
        accessibilityLabel="播放进度条"
      >
        <View style={[styles.scrubberTrack, dragging && styles.scrubberTrackActive]}>
          <View
            style={[
              styles.scrubberFill,
              { width: `${(ratio * 100).toFixed(2)}%` },
              dragging && styles.scrubberFillActive,
            ]}
          />
          {duration > 0 ? (
            <View
              style={[
                styles.scrubberThumb,
                dragging ? styles.scrubberThumbActive : styles.scrubberThumbIdle,
                { left: `${(ratio * 100).toFixed(2)}%` },
              ]}
            />
          ) : null}
        </View>
      </View>
    </View>
  );
});

export function ShortDramaPlayerSheet(props: ShortDramaPlayerSheetProps): React.JSX.Element | null {
  if (!props.visible || !props.video) return null;
  return (
    <ShortDramaSession
      key={`${props.sourceId}::${props.video.id}`}
      {...props}
      video={props.video}
    />
  );
}

function ShortDramaSession({
  video,
  catalog = [],
  sourceName,
  sourceId,
  enforceHd,
  watchRecord,
  onClose,
  onSelectDrama,
  onSaveWatchProgress,
  onUpdateSeriesPrefs,
  testID,
}: ShortDramaPlayerSheetProps & { video: VideoItemLike }): React.JSX.Element {
  const insets = useContext(SafeAreaInsetsContext);
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const [landscapeMode, setLandscapeMode] = useState(false);
  const { isDesktopFrame, stageWidth, stageHeight, rotateCanvas } = resolveDramaStageLayout({
    windowWidth,
    windowHeight,
    landscapeMode,
  });

  const [initial] = useState(() => resolveDramaInitialPlayback(video, watchRecord));
  const [selectedLineId, setSelectedLineId] = useState(initial.lineId);
  const [selectedEpisodeId, setSelectedEpisodeId] = useState(initial.episodeId);
  const [resumePositionSec, setResumePositionSec] = useState(initial.positionSec);
  const [playbackRate, setPlaybackRate] = useState(() => {
    const saved = watchRecord?.playbackRate ?? 1;
    return saved >= 0.5 && saved <= 2 ? saved : 1;
  });
  const [boostRate, setBoostRate] = useState<number | null>(null);
  const [aspectPreference, setAspectPreference] = useState<DramaAspectPreference>('auto');
  const [autoNext, setAutoNext] = useState(true);
  const [cleanMode, setCleanMode] = useState(false);
  const [drawer, setDrawer] = useState<DramaDrawerMode>(null);
  const [reverseOrder, setReverseOrder] = useState(false);
  const [rangeIndex, setRangeIndex] = useState(0);
  const [favorited, setFavorited] = useState(() => isDramaFavorite(sourceId, video.id));
  const [localWatchedIds, setLocalWatchedIds] = useState<string[]>([]);
  const [toastText, setToastText] = useState<string | null>(null);
  const [swipeHint, setSwipeHint] = useState<string | null>(null);
  const [displayControls, setDisplayControls] = useState<VideoPlayerDisplayControls | null>(null);

  const scrubberRef = useRef<ScrubberHandle>(null);
  const dragY = useRef(new Animated.Value(0)).current;
  const timeSnapshotRef = useRef({ currentSec: initial.positionSec, durationSec: 0 });
  const audioRef = useRef({ muted: false, volume: 1 });
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressActiveRef = useRef(false);
  const wheelLockRef = useRef(0);
  const playbackKeyRef = useRef('');

  const availableLines = useMemo(
    () => video.lines.filter((line) => line.episodes.length > 0),
    [video]
  );
  const activeLine =
    availableLines.find((line) => line.id === selectedLineId) ?? availableLines[0] ?? null;
  const episodes = activeLine?.episodes ?? [];
  const activeEpisodeIndex = Math.max(
    0,
    episodes.findIndex((ep) => ep.id === selectedEpisodeId)
  );
  const activeEpisode = episodes[activeEpisodeIndex] ?? episodes[0];
  const needsHuangguoResolve = Boolean(
    activeEpisode && isHuangguoPlaybackPlaceholder(activeEpisode.url)
  );
  const needsFanqieResolve = Boolean(
    activeEpisode && isFanqiePlaybackPlaceholder(activeEpisode.url)
  );
  const needsDynamicResolve = needsHuangguoResolve || needsFanqieResolve;
  const [resolvedPlayState, setResolvedPlayState] = useState<{
    key: string;
    url: string | null;
    error: string | null;
  }>({ key: '', url: null, error: null });
  const [resolveAttempt, setResolveAttempt] = useState(0);
  const syncCachedUrl = activeEpisode
    ? needsFanqieResolve
      ? peekResolvedFanqiePlaybackUrl(activeEpisode.url)
      : needsHuangguoResolve
        ? peekResolvedHuangguoPlaybackUrl(activeEpisode.url)
        : null
    : null;
  useEffect(() => {
    if (!activeEpisode || !needsDynamicResolve) return;
    const reqKey = activeEpisode.url;
    if (resolveAttempt > 0) {
      if (needsFanqieResolve) invalidateFanqiePlaybackUrl(reqKey);
    } else {
      const cachedUrl = needsFanqieResolve
        ? peekResolvedFanqiePlaybackUrl(reqKey)
        : peekResolvedHuangguoPlaybackUrl(reqKey);
      if (cachedUrl) {
        setResolvedPlayState({ key: reqKey, url: cachedUrl, error: null });
        return;
      }
    }
    let cancelled = false;
    setResolvedPlayState({ key: reqKey, url: null, error: null });
    const resolver = needsFanqieResolve ? resolveFanqiePlaybackUrl : resolveHuangguoPlaybackUrl;
    void resolver(reqKey)
      .then((realUrl) => {
        if (!cancelled) setResolvedPlayState({ key: reqKey, url: realUrl, error: null });
      })
      .catch((err) => {
        if (!cancelled) {
          setResolvedPlayState({
            key: reqKey,
            url: null,
            error: err instanceof Error ? err.message : '动态播放地址解析失败。',
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeEpisode, needsDynamicResolve, needsFanqieResolve, resolveAttempt]);
  const effectiveMediaUrl = needsDynamicResolve
    ? (syncCachedUrl ?? (resolvedPlayState.key === activeEpisode?.url ? resolvedPlayState.url : null))
    : (activeEpisode?.url ?? null);
  const resolveError = needsDynamicResolve && !syncCachedUrl && resolvedPlayState.key === activeEpisode?.url
    ? resolvedPlayState.error
    : null;
  const effectiveEnforceHd = needsHuangguoResolve ? false : enforceHd;
  const currentDramaIndex = useMemo(
    () => catalog.findIndex((item) => item.id === video.id),
    [catalog, video.id]
  );
  const episodeCount = episodes.length;
  const hasPrevEpisode = episodeCount > 1 && activeEpisodeIndex > 0;
  const hasNextEpisode = episodeCount > 1 && activeEpisodeIndex < episodeCount - 1;
  const nextEpisodeRawUrl = hasNextEpisode ? (episodes[activeEpisodeIndex + 1]?.url ?? '') : '';
  const nextEpisodeUrl = nextEpisodeRawUrl
    ? isHuangguoPlaybackPlaceholder(nextEpisodeRawUrl)
      ? peekResolvedHuangguoPlaybackUrl(nextEpisodeRawUrl)
      : isFanqiePlaybackPlaceholder(nextEpisodeRawUrl)
        ? peekResolvedFanqiePlaybackUrl(nextEpisodeRawUrl)
        : nextEpisodeRawUrl
    : null;

  // 当前集就绪后在后台串行预加载后续剧集与下一部短剧元数据：
  // - 黄果短剧：仅需轻量 JSON 拿签名 m3u8，立即预解析下 2 集并预热首片；
  // - 红果短剧：单集 ~11MB MP4，等当前集真正出画就绪后再后台预热紧邻下 1 集（避免与首帧争抢带宽与 CPU）；
  // - 普通 HLS/MP4 源：当前集就绪后 350ms（或兜底 1.2s）预热下 2 集，并对齐当前代理状态保证缓存 100% 命中；
  // - 以上完成后空闲预拉列表中「下一部剧」第 1 集轻量元数据（不下载大文件），上滑切剧也提速。
  const currentEpisodeReady = Boolean(displayControls?.ready);
  const currentViaProxy = Boolean(displayControls?.viaProxy);
  const nextDramaCandidate =
    currentDramaIndex >= 0 && currentDramaIndex + 1 < catalog.length
      ? catalog[currentDramaIndex + 1]
      : null;
  useEffect(() => {
    if (!effectiveMediaUrl) return;
    const isFanqieSource = Boolean(activeEpisode && isFanqiePlaybackPlaceholder(activeEpisode.url));
    const aheadCount = isFanqieSource ? 1 : PREFETCH_AHEAD_COUNT;
    const upcoming =
      episodes.length > 1
        ? episodes.slice(activeEpisodeIndex + 1, activeEpisodeIndex + 1 + aheadCount)
        : [];
    if (upcoming.length === 0 && !nextDramaCandidate) return;

    let cancelled = false;
    const controller = new AbortController();
    const isHuangguoUpcoming = upcoming.some((ep) => isHuangguoPlaybackPlaceholder(ep.url));
    // 红果避免在首帧前抢占下行带宽；黄果仅轻量 JSON 可立即发起；普通源就绪后 350ms 启动
    const delayMs = isHuangguoUpcoming
      ? 0
      : isFanqieSource
        ? (currentEpisodeReady ? 200 : 2500)
        : (currentEpisodeReady ? 350 : 1200);

    const timer = setTimeout(() => {
      void (async () => {
        for (const ep of upcoming) {
          if (cancelled || controller.signal.aborted) break;
          const rawUrl = ep?.url ?? '';
          if (!rawUrl) continue;
          try {
            let resolvedUrl = rawUrl;
            if (isFanqiePlaybackPlaceholder(rawUrl)) {
              resolvedUrl = await resolveFanqiePlaybackUrl(rawUrl, { signal: controller.signal });
            } else if (isHuangguoPlaybackPlaceholder(rawUrl)) {
              resolvedUrl = await resolveHuangguoPlaybackUrl(rawUrl, { signal: controller.signal });
            }
            if (cancelled || controller.signal.aborted) break;
            const targetPrefetchUrl = resolveWebPrefetchUrl(resolvedUrl, currentViaProxy);
            prefetchNextEpisodeManifest(targetPrefetchUrl, { signal: controller.signal });
          } catch {
            // 后台预热失败静默跳过，不影响当前集播放，用户真正切到该集时会正常重试
          }
        }
        if (!cancelled && !controller.signal.aborted && nextDramaCandidate) {
          warmNextDramaCandidate(nextDramaCandidate, {
            signal: controller.signal,
            forceProxy: currentViaProxy,
          });
        }
      })();
    }, delayMs);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      controller.abort();
    };
  }, [
    effectiveMediaUrl,
    activeEpisode,
    activeEpisodeIndex,
    episodes,
    currentEpisodeReady,
    currentViaProxy,
    nextDramaCandidate,
  ]);
  const episodeBadge = formatDramaEpisodeBadge(activeEpisode?.title, activeEpisodeIndex, episodeCount);
  const playbackKey = `${selectedLineId}::${selectedEpisodeId}`;
  playbackKeyRef.current = playbackKey;

  const watchedSet = useMemo(() => {
    const set = new Set<string>(localWatchedIds);
    if (Array.isArray(watchRecord?.watchedEpisodeIds)) {
      for (const id of watchRecord.watchedEpisodeIds) set.add(id);
    }
    if (watchRecord?.episodeId) set.add(watchRecord.episodeId);
    if (activeEpisode?.id) set.add(activeEpisode.id);
    return set;
  }, [localWatchedIds, watchRecord?.watchedEpisodeIds, watchRecord?.episodeId, activeEpisode?.id]);

  const { groups: episodeGroups } = useMemo(() => indexEpisodes(activeLine), [activeLine]);

  useEffect(() => {
    if (episodeGroups.length === 0) {
      setRangeIndex(0);
      return;
    }
    const found = episodeGroups.findIndex((group) =>
      group.entries.some((entry) => entry.index === activeEpisodeIndex)
    );
    if (found >= 0) setRangeIndex(found);
  }, [activeEpisodeIndex, episodeGroups]);

  const showToast = useCallback((msg: string) => {
    setToastText(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      setToastText(null);
      toastTimerRef.current = null;
    }, 2000);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (initial.positionSec > 3) {
      showToast(`已从 ${formatVideoTime(initial.positionSec)} 续播`);
    }
  }, [initial.positionSec, showToast]);

  const handleDisplayControls = useCallback((controls: VideoPlayerDisplayControls | null) => {
    if (controls?.ready) {
      audioRef.current = { muted: controls.muted, volume: controls.volume };
    }
    setDisplayControls(controls);
  }, []);

  const selectEpisodeByIndex = useCallback(
    (nextIndex: number) => {
      const target = episodes[nextIndex];
      if (!target) return;
      setDrawer(null);
      setBoostRate(null);
      if (nextIndex === activeEpisodeIndex && target.id === activeEpisode?.id) return;
      setSelectedEpisodeId(target.id);
      setResumePositionSec(0);
      timeSnapshotRef.current = { currentSec: 0, durationSec: 0 };
      scrubberRef.current?.update(0, 0);
      setLocalWatchedIds((prev) => (prev.includes(target.id) ? prev : [...prev, target.id]));
    },
    [episodes, activeEpisodeIndex, activeEpisode?.id]
  );

  const handleSelectLine = useCallback(
    (lineId: string) => {
      if (lineId === activeLine?.id) return;
      const targetLine = availableLines.find((line) => line.id === lineId);
      if (!targetLine) return;
      const matchIndex = targetLine.episodes.findIndex((ep) => ep.title === activeEpisode?.title);
      const targetIndex =
        matchIndex >= 0
          ? matchIndex
          : Math.max(0, Math.min(activeEpisodeIndex, targetLine.episodes.length - 1));
      const targetEp = targetLine.episodes[targetIndex];
      if (!targetEp) return;
      const keepPos = matchIndex >= 0 ? Math.floor(timeSnapshotRef.current.currentSec) : 0;
      setSelectedLineId(targetLine.id);
      setSelectedEpisodeId(targetEp.id);
      setResumePositionSec(keepPos);
      timeSnapshotRef.current = { currentSec: keepPos, durationSec: 0 };
      showToast(`已切换至「${targetLine.label}」`);
    },
    [activeLine?.id, availableLines, activeEpisode?.title, activeEpisodeIndex, showToast]
  );

  const handleCycleLine = useCallback(() => {
    if (availableLines.length <= 1) return;
    const idx = availableLines.findIndex((line) => line.id === activeLine?.id);
    const next = availableLines[(idx + 1) % availableLines.length];
    if (next) handleSelectLine(next.id);
  }, [availableLines, activeLine?.id, handleSelectLine]);

  const handleCycleRate = useCallback(() => {
    const next = cycleDramaPlaybackRate(playbackRate);
    setBoostRate(null);
    setPlaybackRate(next);
    onUpdateSeriesPrefs?.({ playbackRate: next });
    showToast(`倍速 ${formatDramaRateLabel(next)}`);
  }, [playbackRate, onUpdateSeriesPrefs, showToast]);

  const handleToggleFavorite = useCallback(() => {
    const next = toggleDramaFavorite(sourceId, video.id);
    setFavorited(next);
    showToast(next ? '已加入追剧收藏' : '已取消追剧');
  }, [sourceId, video.id, showToast]);

  const performSwipe = useCallback(
    (direction: 'next' | 'prev') => {
      const action = resolveDramaSwipeAction({
        direction,
        activeEpisodeIndex,
        episodeCount,
        currentDramaIndex,
        catalogLength: catalog.length,
      });
      if (action.type === 'episode') {
        selectEpisodeByIndex(action.index);
        showToast(direction === 'next' ? `第 ${action.index + 1} 集` : `回到第 ${action.index + 1} 集`);
        return true;
      }
      if (action.type === 'drama' && onSelectDrama) {
        const target = catalog[action.index];
        if (target) {
          setDrawer(null);
          onSelectDrama(target);
          return true;
        }
      }
      showToast(direction === 'next' ? '已经是最后一集了' : '已经是第一集了');
      return false;
    },
    [activeEpisodeIndex, episodeCount, currentDramaIndex, catalog, selectEpisodeByIndex, onSelectDrama, showToast]
  );

  const performSwipeRef = useRef(performSwipe);
  performSwipeRef.current = performSwipe;
  const drawerRef = useRef(drawer);
  drawerRef.current = drawer;
  const cleanModeRef = useRef(cleanMode);
  cleanModeRef.current = cleanMode;
  const displayControlsRef = useRef(displayControls);
  displayControlsRef.current = displayControls;
  const activeEpisodeIndexRef = useRef(activeEpisodeIndex);
  activeEpisodeIndexRef.current = activeEpisodeIndex;
  const episodeCountRef = useRef(episodeCount);
  episodeCountRef.current = episodeCount;
  const currentDramaIndexRef = useRef(currentDramaIndex);
  currentDramaIndexRef.current = currentDramaIndex;
  const catalogLengthRef = useRef(catalog.length);
  catalogLengthRef.current = catalog.length;
  const landscapeModeRef = useRef(landscapeMode);
  landscapeModeRef.current = landscapeMode;

  const toggleLandscapeMode = useCallback(() => {
    setDrawer(null);
    setCleanMode(false);
    setLandscapeMode((prev) => !prev);
  }, []);

  const describeSwipeHint = useCallback((direction: 'next' | 'prev'): string => {
    const action = resolveDramaSwipeAction({
      direction,
      activeEpisodeIndex: activeEpisodeIndexRef.current,
      episodeCount: episodeCountRef.current,
      currentDramaIndex: currentDramaIndexRef.current,
      catalogLength: catalogLengthRef.current,
    });
    if (action.type === 'episode') {
      return direction === 'next'
        ? `松手看第 ${action.index + 1} 集`
        : `松手回到第 ${action.index + 1} 集`;
    }
    if (action.type === 'drama') {
      return direction === 'next' ? '松手刷下一部短剧' : '松手回上一部短剧';
    }
    return direction === 'next' ? '已是最新一集' : '已是第一集';
  }, []);

  const stagePanResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => drawerRef.current === null,
        onMoveShouldSetPanResponder: (_ev, gestureState) =>
          drawerRef.current === null &&
          !landscapeModeRef.current &&
          Math.abs(gestureState.dy) > 12 &&
          Math.abs(gestureState.dy) > Math.abs(gestureState.dx) * 1.2,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: () => {
          longPressActiveRef.current = false;
          if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
          longPressTimerRef.current = setTimeout(() => {
            longPressActiveRef.current = true;
            setBoostRate(2);
          }, LONG_PRESS_DELAY_MS);
        },
        onPanResponderMove: (_ev, gestureState) => {
          if (
            Math.abs(gestureState.dx) > LONG_PRESS_MOVE_LIMIT ||
            Math.abs(gestureState.dy) > LONG_PRESS_MOVE_LIMIT
          ) {
            if (longPressTimerRef.current) {
              clearTimeout(longPressTimerRef.current);
              longPressTimerRef.current = null;
            }
          }
          if (longPressActiveRef.current || landscapeModeRef.current) return;
          if (Math.abs(gestureState.dy) > 10) {
            const clamped = Math.max(-140, Math.min(140, gestureState.dy * 0.42));
            dragY.setValue(clamped);
            setSwipeHint(describeSwipeHint(gestureState.dy < 0 ? 'next' : 'prev'));
          }
        },
        onPanResponderRelease: (_ev, gestureState) => {
          if (longPressTimerRef.current) {
            clearTimeout(longPressTimerRef.current);
            longPressTimerRef.current = null;
          }
          if (longPressActiveRef.current) {
            longPressActiveRef.current = false;
            setBoostRate(null);
            return;
          }
          const dy = gestureState.dy;
          const vy = gestureState.vy;
          setSwipeHint(null);
          Animated.spring(dragY, {
            toValue: 0,
            useNativeDriver: Platform.OS !== 'web',
            friction: 7,
            tension: 90,
          }).start();

          if (Math.abs(dy) < 10 && Math.abs(gestureState.dx) < 10) {
            if (cleanModeRef.current) {
              setCleanMode(false);
            } else {
              displayControlsRef.current?.togglePlayback();
            }
            return;
          }

          if (landscapeModeRef.current) return;

          const threshold = Math.min(72, stageHeight * 0.11);
          if (dy < -threshold || vy < -0.55) {
            performSwipeRef.current('next');
          } else if (dy > threshold || vy > 0.55) {
            performSwipeRef.current('prev');
          }
        },
        onPanResponderTerminate: () => {
          if (longPressTimerRef.current) {
            clearTimeout(longPressTimerRef.current);
            longPressTimerRef.current = null;
          }
          if (longPressActiveRef.current) {
            longPressActiveRef.current = false;
            setBoostRate(null);
          }
          setSwipeHint(null);
          Animated.spring(dragY, {
            toValue: 0,
            useNativeDriver: Platform.OS !== 'web',
          }).start();
        },
      }),
    [dragY, describeSwipeHint, stageHeight]
  );

  // Web 键盘 ↑/↓/Space/Esc 与鼠标滚轮切换剧集（抽屉打开时让位给列表滚动）
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        if (drawerRef.current) setDrawer(null);
        else if (cleanModeRef.current) setCleanMode(false);
        else if (landscapeModeRef.current) setLandscapeMode(false);
        else onClose();
        return;
      }
      if (drawerRef.current) return;
      if (ev.key === 'f' || ev.key === 'F') {
        const tag = (ev.target as HTMLElement | null)?.tagName;
        if (tag !== 'INPUT' && tag !== 'TEXTAREA') {
          ev.preventDefault();
          setLandscapeMode((prev) => !prev);
        }
        return;
      }
      if (ev.key === 'ArrowDown' || ev.key === 'PageDown') {
        ev.preventDefault();
        performSwipeRef.current('next');
      } else if (ev.key === 'ArrowUp' || ev.key === 'PageUp') {
        ev.preventDefault();
        performSwipeRef.current('prev');
      } else if (ev.key === ' ') {
        const tag = (ev.target as HTMLElement | null)?.tagName;
        if (tag !== 'BUTTON' && tag !== 'INPUT') {
          ev.preventDefault();
          displayControlsRef.current?.togglePlayback();
        }
      }
    };
    const onWheel = (ev: WheelEvent) => {
      if (drawerRef.current) return;
      if (Math.abs(ev.deltaY) < 40) return;
      const now = Date.now();
      if (now - wheelLockRef.current < 550) return;
      wheelLockRef.current = now;
      performSwipeRef.current(ev.deltaY > 0 ? 'next' : 'prev');
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('wheel', onWheel, { passive: true });
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('wheel', onWheel);
    };
  }, [onClose]);

  const handleTimeSnapshot = useCallback(
    (currentSec: number, durationSec: number) => {
      if (playbackKeyRef.current !== playbackKey) return;
      timeSnapshotRef.current = { currentSec, durationSec };
      scrubberRef.current?.update(currentSec, durationSec);
    },
    [playbackKey]
  );

  const handleProgress = useCallback(
    (currentSec: number, durationSec: number) => {
      handleTimeSnapshot(currentSec, durationSec);
      if (!activeLine || !activeEpisode) return;
      if (currentSec > 2) {
        setLocalWatchedIds((prev) =>
          prev.includes(activeEpisode.id) ? prev : [...prev, activeEpisode.id]
        );
      }
      onSaveWatchProgress?.({
        sourceId,
        videoId: video.id,
        title: video.title,
        posterUrl: video.posterUrl,
        lineId: activeLine.id,
        episodeId: activeEpisode.id,
        episodeTitle: activeEpisode.title,
        episodeIndex: activeEpisodeIndex,
        positionSec: Math.max(0, Math.floor(currentSec)),
        durationSec: Math.max(0, Math.floor(durationSec)),
        rating: video.rating,
        playbackRate,
      });
    },
    [
      handleTimeSnapshot,
      activeLine,
      activeEpisode,
      activeEpisodeIndex,
      onSaveWatchProgress,
      sourceId,
      video,
      playbackRate,
    ]
  );

  const handleEnded = useCallback(() => {
    if (!autoNext) return;
    performSwipe('next');
  }, [autoNext, performSwipe]);

  const handleSeek = useCallback(
    (sec: number) => {
      displayControls?.seekTo(sec);
      scrubberRef.current?.update(sec, timeSnapshotRef.current.durationSec);
    },
    [displayControls]
  );

  const activeGroup = episodeGroups[rangeIndex] ?? episodeGroups[0];
  const displayedEntries = useMemo(() => {
    const base = activeGroup?.entries ?? [];
    return reverseOrder ? [...base].reverse() : base;
  }, [activeGroup, reverseOrder]);

  const remarks = formatVideoRemarks(video.remarks);
  const metaTags = [video.category, remarks, sourceName].filter(hasMeaningfulVideoText);
  const isPaused = Boolean(displayControls?.ready && !displayControls.playing);
  const isLandscapeVideo = isLandscapeVideoResolution(displayControls?.resolution);
  const effectiveRate = boostRate ?? playbackRate;
  const rawTopInset = Math.max(insets?.top ?? 0, Platform.OS === 'ios' ? 44 : 10);
  const rawBottomInset = Math.max(insets?.bottom ?? 0, Platform.OS === 'ios' ? 20 : 8);
  const topInset = landscapeMode ? 10 : rawTopInset;
  const bottomInset = landscapeMode ? 10 : rawBottomInset;
  const sideInset = rotateCanvas ? Math.max(rawTopInset, rawBottomInset, 16) : landscapeMode ? 18 : 0;

  const nextAction = resolveDramaSwipeAction({
    direction: 'next',
    activeEpisodeIndex,
    episodeCount,
    currentDramaIndex,
    catalogLength: catalog.length,
  });
  const prevAction = resolveDramaSwipeAction({
    direction: 'prev',
    activeEpisodeIndex,
    episodeCount,
    currentDramaIndex,
    catalogLength: catalog.length,
  });

  const canSwitchNext = nextAction.type !== 'none';
  const canSwitchPrev = prevAction.type !== 'none';
  const nextLabel = nextAction.type === 'drama' ? '下一部' : '下一集';
  const prevLabel = prevAction.type === 'drama' ? '上一部' : '上一集';
  const effectiveAspectMode = useMemo(
    () =>
      resolveDramaAspectMode({
        preference: aspectPreference,
        resolution: displayControls?.resolution,
        stageWidth,
        stageHeight,
      }),
    [aspectPreference, displayControls?.resolution, stageWidth, stageHeight]
  );

  return (
    <Modal
      visible
      animationType="fade"
      statusBarTranslucent
      onRequestClose={() => {
        if (drawer) setDrawer(null);
        else if (cleanMode) setCleanMode(false);
        else if (landscapeMode) setLandscapeMode(false);
        else onClose();
      }}
    >
      <View style={styles.backdrop} testID={testID ?? 'short-drama-player'}>
        <StatusBar barStyle="light-content" hidden={landscapeMode} />

        <View
          style={[
            styles.stage,
            { width: stageWidth, height: stageHeight },
            rotateCanvas && { transform: [{ rotate: '90deg' }] },
            isDesktopFrame && styles.stageDesktopFrame,
          ]}
        >
          {/* 1. 全屏竖屏视频层（支持上下拖拽回弹反馈） */}
          <Animated.View
            style={[
              StyleSheet.absoluteFill,
              { transform: [{ translateY: dragY }] },
            ]}
          >
            {activeEpisode ? (
              effectiveMediaUrl ? (
                <VideoPlayer
                  mediaUrl={effectiveMediaUrl}
                  type={activeEpisode.contentType}
                  title={`${video.title} ${activeEpisode.title}`}
                  enforceHd={effectiveEnforceHd}
                  posterUrl={video.posterUrl}
                  isLive={false}
                  autoPlay
                  initialPositionSec={resumePositionSec}
                  initialMuted={audioRef.current.muted}
                  initialVolume={audioRef.current.volume}
                  playbackRate={effectiveRate}
                  aspectMode={effectiveAspectMode}
                  integratedControls
                  showToolbar={false}
                  hasPrevEpisode={hasPrevEpisode}
                  hasNextEpisode={hasNextEpisode}
                  nextEpisodeUrl={nextEpisodeUrl}
                  onPrevEpisode={() => performSwipe('prev')}
                  onNextEpisode={() => performSwipe('next')}
                  onDisplayControlsChange={handleDisplayControls}
                  onTimeSnapshot={handleTimeSnapshot}
                  onProgress={handleProgress}
                  onEnded={handleEnded}
                  hasAlternateLines={availableLines.length > 1}
                  onSwitchLine={handleCycleLine}
                />
              ) : (
                <View style={styles.emptyStage}>
                  {resolveError ? (
                    <>
                      <Text style={styles.emptyStageText}>{resolveError}</Text>
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => setResolveAttempt((n) => n + 1)}
                        style={{ marginTop: 12, paddingHorizontal: 18, paddingVertical: 8, borderRadius: 999, backgroundColor: '#FFFFFF' }}
                      >
                        <Text style={{ color: '#111111', fontWeight: '600' }}>重试加载</Text>
                      </Pressable>
                    </>
                  ) : (
                    <>
                      <ActivityIndicator size="small" color="#FFFFFF" />
                      <Text style={[styles.emptyStageText, { marginTop: 10 }]}>正在加载剧集…</Text>
                    </>
                  )}
                </View>
              )
            ) : (
              <View style={styles.emptyStage}>
                <Text style={styles.emptyStageText}>暂无可播放的剧集地址</Text>
              </View>
            )}
          </Animated.View>

          {/* 2. 手势层（单击暂停/播放、长按 2.0x 倍速、上下滑动切集/切剧） */}
          <View
            {...stagePanResponder.panHandlers}
            style={StyleSheet.absoluteFill}
            accessibilityLabel={`${video.title} ${episodeBadge}，上下滑动切换剧集，单击暂停或播放`}
          />

          {/* 暂停居中半透明三角图标 */}
          {isPaused ? (
            <View pointerEvents="none" style={styles.centerPauseWrap}>
              <View style={styles.centerPauseCircle}>
                <PlayGlyph size={34} color="rgba(255,255,255,0.92)" />
              </View>
            </View>
          ) : null}

          {/* 滑动方向提示气泡 */}
          {swipeHint ? (
            <View pointerEvents="none" style={[styles.swipeHintPill, { top: topInset + 56 }]}>
              <Text style={styles.swipeHintText}>{swipeHint}</Text>
            </View>
          ) : null}

          {/* 长按倍速提示 */}
          {boostRate !== null ? (
            <View pointerEvents="none" style={[styles.boostPill, { top: topInset + 52 }]}>
              <Text style={styles.boostPillText}>正在 {boostRate.toFixed(1)}x 倍速播放</Text>
            </View>
          ) : null}

          {/* 轻提示 Toast */}
          {toastText && !swipeHint ? (
            <View pointerEvents="none" style={[styles.toastPill, { top: topInset + 54 }]}>
              <Text style={styles.toastText}>{toastText}</Text>
            </View>
          ) : null}

          {/* 3. 上下渐变暗角（保证白字清晰可读） */}
          {!cleanMode ? (
            <>
              <LinearGradient
                pointerEvents="none"
                colors={['rgba(0,0,0,0.62)', 'rgba(0,0,0,0.18)', 'rgba(0,0,0,0)']}
                style={[styles.topGradient, { height: topInset + (landscapeMode ? 64 : 72) }]}
              />
              <LinearGradient
                pointerEvents="none"
                colors={['rgba(0,0,0,0)', 'rgba(0,0,0,0.34)', 'rgba(0,0,0,0.86)']}
                style={[styles.bottomGradient, { height: bottomInset + (landscapeMode ? 116 : 228) }]}
              />
            </>
          ) : null}

          {/* 4. 顶部悬浮导航栏 */}
          {!cleanMode ? (
            <View
              style={[
                styles.topBar,
                {
                  paddingTop: topInset + 4,
                  paddingHorizontal: Math.max(12, sideInset),
                },
              ]}
            >
              <Pressable
                onPress={landscapeMode ? () => setLandscapeMode(false) : onClose}
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel={landscapeMode ? '退出横屏观看' : '返回短剧列表'}
                style={({ pressed }) => [styles.topCircleBtn, pressed && styles.pressed]}
              >
                <BackIcon size={20} color="#FFFFFF" />
              </Pressable>

              <Pressable
                onPress={() => setDrawer('episodes')}
                hitSlop={resolveTouchHitSlop(36)}
                accessibilityRole="button"
                accessibilityLabel={`打开选集，当前 ${episodeBadge}`}
                style={({ pressed }) => [
                  styles.topTitlePill,
                  stageWidth < 390 && !landscapeMode && styles.topTitlePillCompact,
                  pressed && styles.pressed,
                ]}
              >
                <Text numberOfLines={1} style={styles.topTitleText}>
                  {video.title}
                </Text>
                <View style={styles.topTitleDivider} />
                <Text numberOfLines={1} style={styles.topEpisodeText}>
                  {stageWidth < 390 && !landscapeMode && episodeCount > 0
                    ? `${activeEpisodeIndex + 1}/${episodeCount}集`
                    : episodeBadge}
                </Text>
                <ChevronIcon size={12} color="rgba(255,255,255,0.82)" />
              </Pressable>

              <View style={styles.topRightActions}>
                {landscapeMode ? (
                  <Pressable
                    onPress={handleCycleRate}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel={`切换倍速，当前 ${formatDramaRateLabel(playbackRate)}`}
                    style={({ pressed }) => [styles.topLinePill, pressed && styles.pressed]}
                  >
                    <Text style={styles.topLineText}>{formatDramaRateLabel(playbackRate)}</Text>
                  </Pressable>
                ) : null}
                {availableLines.length > 1 && (landscapeMode || stageWidth >= 390) ? (
                  <Pressable
                    onPress={handleCycleLine}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel="切换播放线路"
                    style={({ pressed }) => [styles.topLinePill, pressed && styles.pressed]}
                  >
                    <Text style={styles.topLineText}>换线</Text>
                  </Pressable>
                ) : null}
                <Pressable
                  testID="drama-action-landscape"
                  onPress={toggleLandscapeMode}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={landscapeMode ? '退出横屏模式' : '切换横屏观看'}
                  style={({ pressed }) => [
                    styles.topCircleBtn,
                    landscapeMode && styles.topCircleBtnActive,
                    pressed && styles.pressed,
                  ]}
                >
                  <LandscapeToggleGlyph active={landscapeMode} size={17} color="#FFFFFF" />
                </Pressable>
                <Pressable
                  onPress={() => displayControls?.toggleMute()}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={displayControls?.muted ? '取消静音' : '静音'}
                  style={({ pressed }) => [styles.topCircleBtn, pressed && styles.pressed]}
                >
                  <VolumeGlyph muted={Boolean(displayControls?.muted)} size={17} color="#FFFFFF" />
                </Pressable>
              </View>
            </View>
          ) : null}

          {/* 5. 右侧抖音/红果风格竖向操作栏（横屏态隐藏，避免遮挡画面） */}
          {!cleanMode ? (
            !landscapeMode ? (
            <View style={[styles.rightRail, { bottom: bottomInset + 96 }]}>
              <Pressable
                testID="drama-action-favorite"
                onPress={handleToggleFavorite}
                accessibilityRole="button"
                accessibilityLabel={favorited ? '取消追剧' : '追剧收藏'}
                style={({ pressed }) => [styles.railItem, pressed && styles.pressed]}
              >
                <View style={[styles.railIconBox, favorited && styles.railIconBoxFav]}>
                  <DramaHeartGlyph
                    size={24}
                    color={favorited ? ACCENT : '#FFFFFF'}
                    filled={favorited}
                  />
                </View>
                <Text style={[styles.railLabel, favorited && { color: '#FFB199' }]}>
                  {favorited ? '已追' : '追剧'}
                </Text>
              </Pressable>

              <Pressable
                testID="drama-action-episodes"
                onPress={() => setDrawer('episodes')}
                accessibilityRole="button"
                accessibilityLabel={`打开选集抽屉，共 ${episodeCount} 集`}
                style={({ pressed }) => [styles.railItem, pressed && styles.pressed]}
              >
                <View style={styles.railIconBox}>
                  <GridEpisodesGlyph size={23} color="#FFFFFF" />
                </View>
                <Text style={styles.railLabel}>
                  {episodeCount > 1 ? `${episodeCount}集` : '选集'}
                </Text>
              </Pressable>

              <Pressable
                testID="drama-action-speed"
                onPress={handleCycleRate}
                accessibilityRole="button"
                accessibilityLabel={`切换倍速，当前 ${formatDramaRateLabel(playbackRate)}`}
                style={({ pressed }) => [styles.railItem, pressed && styles.pressed]}
              >
                <View style={styles.railIconBox}>
                  <SpeedGlyph size={23} color="#FFFFFF" />
                </View>
                <Text style={styles.railLabel}>{formatDramaRateLabel(playbackRate)}</Text>
              </Pressable>

              <Pressable
                testID="drama-action-info"
                onPress={() => setDrawer('info')}
                accessibilityRole="button"
                accessibilityLabel="剧集简介与播放设置"
                style={({ pressed }) => [styles.railItem, pressed && styles.pressed]}
              >
                <View style={styles.railIconBox}>
                  <InfoGlyph size={22} color="#FFFFFF" />
                </View>
                <Text style={styles.railLabel}>简介</Text>
              </Pressable>

              <Pressable
                testID="drama-action-clean"
                onPress={() => setCleanMode(true)}
                accessibilityRole="button"
                accessibilityLabel="清屏沉浸观看"
                style={({ pressed }) => [styles.railItem, pressed && styles.pressed]}
              >
                <View style={styles.railIconBox}>
                  <CleanScreenGlyph size={21} color="#FFFFFF" />
                </View>
                <Text style={styles.railLabel}>清屏</Text>
              </Pressable>
            </View>
            ) : null
          ) : (
            <Pressable
              testID="drama-exit-clean-btn"
              onPress={() => setCleanMode(false)}
              accessibilityRole="button"
              accessibilityLabel="退出清屏"
              style={({ pressed }) => [
                styles.exitCleanPill,
                { bottom: bottomInset + 22 },
                pressed && styles.pressed,
              ]}
            >
              <Text style={styles.exitCleanText}>退出清屏</Text>
            </Pressable>
          )}

          {/* 6. 左下角剧名/集数/简介预览 + 超细进度条 + 底部快捷选集条 */}
          {!cleanMode ? (
            <View
              style={[
                styles.bottomOverlay,
                {
                  paddingBottom: bottomInset + 6,
                  paddingHorizontal: Math.max(12, sideInset),
                },
              ]}
            >
              {!landscapeMode && isLandscapeVideo ? (
                <View style={styles.landscapePromptRow}>
                  <Pressable
                    testID="drama-landscape-watch-pill"
                    onPress={toggleLandscapeMode}
                    accessibilityRole="button"
                    accessibilityLabel="全屏横屏观看"
                    style={({ pressed }) => [styles.landscapeWatchPill, pressed && styles.pressed]}
                  >
                    <LandscapeToggleGlyph size={14} color="#FFFFFF" />
                    <Text style={styles.landscapeWatchText}>全屏横屏观看</Text>
                  </Pressable>
                </View>
              ) : null}

              {!landscapeMode ? (
                <Pressable
                  onPress={() => setDrawer('info')}
                  accessibilityRole="button"
                  accessibilityLabel="展开剧情简介"
                  style={styles.bottomInfoBox}
                >
                  {metaTags.length > 0 ? (
                    <View style={styles.metaRow}>
                      <Text numberOfLines={1} style={styles.metaTagText}>
                        {metaTags.slice(0, 3).join(' · ')}
                      </Text>
                    </View>
                  ) : null}
                  <Text numberOfLines={1} style={styles.dramaTitle}>
                    {video.title}
                  </Text>
                  <Text numberOfLines={2} style={styles.dramaSynopsis}>
                    {hasMeaningfulVideoText(video.description)
                      ? video.description.trim()
                      : `${episodeBadge} · 上下滑动无缝切集，长按画面 2.0x 倍速`}
                  </Text>
                </Pressable>
              ) : null}

              <DramaScrubberBar ref={scrubberRef} onSeek={handleSeek} rotated={rotateCanvas} />

              <View style={styles.quickStrip}>
                {landscapeMode ? (
                  <Pressable
                    onPress={() => displayControls?.togglePlayback()}
                    accessibilityRole="button"
                    accessibilityLabel={isPaused ? '继续播放' : '暂停播放'}
                    style={({ pressed }) => [styles.landscapePlayBtn, pressed && styles.pressed]}
                  >
                    {isPaused ? (
                      <PlayGlyph size={14} color="#FFFFFF" />
                    ) : (
                      <MiniPauseGlyph size={14} color="#FFFFFF" />
                    )}
                  </Pressable>
                ) : null}

                <Pressable
                  testID="drama-bottom-episodes-btn"
                  onPress={() => setDrawer('episodes')}
                  accessibilityRole="button"
                  accessibilityLabel={`选集，当前 ${episodeBadge}`}
                  style={({ pressed }) => [styles.quickEpisodesBtn, pressed && styles.pressed]}
                >
                  <GridEpisodesGlyph size={14} color="rgba(255,255,255,0.9)" />
                  <Text numberOfLines={1} style={styles.quickEpisodesText}>
                    选集 · {episodeBadge}
                  </Text>
                  <ChevronIcon size={12} color="rgba(255,255,255,0.72)" />
                </Pressable>

                <View style={styles.quickNavRow}>
                  {landscapeMode ? (
                    <Pressable
                      onPress={() => setCleanMode(true)}
                      accessibilityRole="button"
                      accessibilityLabel="清屏沉浸观看"
                      style={({ pressed }) => [styles.quickNavPill, pressed && styles.pressed]}
                    >
                      <Text style={styles.quickNavText}>清屏</Text>
                    </Pressable>
                  ) : null}
                  <Pressable
                    onPress={() => performSwipe('prev')}
                    disabled={!canSwitchPrev}
                    accessibilityRole="button"
                    accessibilityLabel={prevLabel}
                    style={({ pressed }) => [
                      styles.quickNavPill,
                      !canSwitchPrev && styles.quickNavPillDisabled,
                      pressed && canSwitchPrev && styles.pressed,
                    ]}
                  >
                    <Text style={styles.quickNavText}>{prevLabel}</Text>
                  </Pressable>
                  <Pressable
                    testID="drama-quick-next-btn"
                    onPress={() => performSwipe('next')}
                    disabled={!canSwitchNext}
                    accessibilityRole="button"
                    accessibilityLabel={nextLabel}
                    style={({ pressed }) => [
                      styles.quickNavPill,
                      styles.quickNavPillPrimary,
                      !canSwitchNext && styles.quickNavPillDisabled,
                      pressed && canSwitchNext && styles.pressed,
                    ]}
                  >
                    <Text style={styles.quickNavPrimaryText}>{nextLabel}</Text>
                  </Pressable>
                </View>
              </View>
            </View>
          ) : null}

          {/* 7. 红果风格半屏选集抽屉 */}
          {drawer === 'episodes' ? (
            <View style={styles.drawerOverlay}>
              <Pressable
                style={StyleSheet.absoluteFill}
                accessibilityRole="button"
                accessibilityLabel="关闭选集抽屉"
                onPress={() => setDrawer(null)}
              />
              <View
                testID="drama-episode-drawer"
                style={[
                  styles.drawerSheet,
                  {
                    maxHeight: Math.round(stageHeight * (landscapeMode ? 0.84 : 0.66)),
                    paddingBottom: bottomInset + 14,
                  },
                  landscapeMode && styles.drawerSheetLandscape,
                ]}
              >
                <View style={styles.drawerHandle} />
                <View style={styles.drawerHeader}>
                  <VideoPosterCover
                    width={42}
                    height={56}
                    title={video.title}
                    posterUrl={video.posterUrl}
                    rating={video.rating}
                    borderRadius={8}
                    compact
                  />
                  <View style={styles.drawerTitleCopy}>
                    <Text numberOfLines={1} style={styles.drawerTitle}>
                      {video.title}
                    </Text>
                    <Text numberOfLines={1} style={styles.drawerSub}>
                      共 {episodeCount} 集 · 已看 {watchedSet.size}/{Math.max(1, episodeCount)}
                      {remarks ? ` · ${remarks}` : ''}
                    </Text>
                  </View>
                  <Pressable
                    onPress={() => setReverseOrder((prev) => !prev)}
                    hitSlop={resolveTouchHitSlop(36)}
                    accessibilityRole="button"
                    accessibilityLabel={reverseOrder ? '切换为正序' : '切换为倒序'}
                    style={({ pressed }) => [styles.orderBtn, pressed && styles.pressed]}
                  >
                    <SwapOrderGlyph size={12} color="#E6EEEA" />
                    <Text style={styles.orderBtnText}>{reverseOrder ? '倒序' : '正序'}</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => setDrawer(null)}
                    hitSlop={resolveTouchHitSlop(36)}
                    accessibilityRole="button"
                    accessibilityLabel="关闭"
                    style={({ pressed }) => [styles.drawerCloseBtn, pressed && styles.pressed]}
                  >
                    <CloseXGlyph size={17} color="#D8E2DE" />
                  </Pressable>
                </View>

                {availableLines.length > 1 ? (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    style={styles.lineScroll}
                    contentContainerStyle={styles.lineScrollContent}
                  >
                    {availableLines.map((line) => {
                      const active = line.id === activeLine?.id;
                      return (
                        <Pressable
                          key={line.id}
                          onPress={() => handleSelectLine(line.id)}
                          accessibilityRole="button"
                          accessibilityState={{ selected: active }}
                          style={[styles.lineChip, active && styles.lineChipActive]}
                        >
                          <Text style={[styles.lineChipText, active && styles.lineChipTextActive]}>
                            {line.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </ScrollView>
                ) : null}

                {episodeGroups.length > 1 ? (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    style={styles.rangeScroll}
                    contentContainerStyle={styles.rangeScrollContent}
                  >
                    {episodeGroups.map((group, idx) => {
                      const active = idx === rangeIndex;
                      return (
                        <Pressable
                          key={group.label}
                          onPress={() => setRangeIndex(idx)}
                          accessibilityRole="tab"
                          accessibilityState={{ selected: active }}
                          style={[styles.rangeChip, active && styles.rangeChipActive]}
                        >
                          <Text style={[styles.rangeChipText, active && styles.rangeChipTextActive]}>
                            {group.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </ScrollView>
                ) : null}

                <ScrollView
                  showsVerticalScrollIndicator={false}
                  contentContainerStyle={styles.episodeGrid}
                >
                  {displayedEntries.map((entry) => {
                    const isCurrent = entry.index === activeEpisodeIndex;
                    const isWatched = watchedSet.has(entry.id);
                    const label = entry.number ?? entry.title;
                    const isWideTile = label.length > 4;
                    return (
                      <Pressable
                        key={entry.id}
                        testID={`drama-ep-tile-${entry.index + 1}`}
                        onPress={() => selectEpisodeByIndex(entry.index)}
                        accessibilityRole="button"
                        accessibilityState={{ selected: isCurrent }}
                        accessibilityLabel={`播放 ${entry.title}`}
                        style={({ pressed }) => [
                          styles.episodeTile,
                          isWideTile && styles.episodeTileWide,
                          isCurrent && styles.episodeTileCurrent,
                          !isCurrent && isWatched && styles.episodeTileWatched,
                          pressed && styles.pressed,
                        ]}
                      >
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.episodeTileText,
                            isCurrent && styles.episodeTileTextCurrent,
                            !isCurrent && isWatched && styles.episodeTileTextWatched,
                          ]}
                        >
                          {label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              </View>
            </View>
          ) : null}

          {/* 8. 简介与播放设置半屏抽屉 */}
          {drawer === 'info' ? (
            <View style={styles.drawerOverlay}>
              <Pressable
                style={StyleSheet.absoluteFill}
                accessibilityRole="button"
                accessibilityLabel="关闭简介抽屉"
                onPress={() => setDrawer(null)}
              />
              <View
                testID="drama-info-drawer"
                style={[
                  styles.drawerSheet,
                  { maxHeight: Math.round(stageHeight * 0.62), paddingBottom: bottomInset + 16 },
                ]}
              >
                <View style={styles.drawerHandle} />
                <View style={styles.drawerHeader}>
                  <VideoPosterCover
                    width={54}
                    height={74}
                    title={video.title}
                    posterUrl={video.posterUrl}
                    rating={video.rating}
                    borderRadius={10}
                    compact
                  />
                  <View style={styles.drawerTitleCopy}>
                    <Text numberOfLines={2} style={styles.drawerTitle}>
                      {video.title}
                    </Text>
                    <Text numberOfLines={1} style={styles.drawerSub}>
                      {[video.year, video.category, video.area].filter(hasMeaningfulVideoText).join(' · ') || '竖屏短剧'}
                    </Text>
                    {remarks ? (
                      <Text numberOfLines={1} style={styles.infoRemarkText}>
                        {remarks}
                      </Text>
                    ) : null}
                  </View>
                  <Pressable
                    onPress={() => setDrawer(null)}
                    hitSlop={resolveTouchHitSlop(36)}
                    accessibilityRole="button"
                    accessibilityLabel="关闭"
                    style={({ pressed }) => [styles.drawerCloseBtn, pressed && styles.pressed]}
                  >
                    <CloseXGlyph size={17} color="#D8E2DE" />
                  </Pressable>
                </View>

                <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.infoScrollContent}>
                  {hasMeaningfulVideoText(video.description) ? (
                    <Text style={styles.infoDescription}>{video.description.trim()}</Text>
                  ) : (
                    <Text style={styles.infoDescriptionMuted}>暂无剧情简介</Text>
                  )}

                  <View style={styles.infoSettingRow}>
                    <Text style={styles.infoSettingLabel}>画面比例</Text>
                    <View style={styles.infoToggleGroup}>
                      <Pressable
                        onPress={() => setAspectPreference('auto')}
                        style={[styles.infoOptionBtn, aspectPreference === 'auto' && styles.infoOptionBtnActive]}
                      >
                        <Text style={[styles.infoOptionText, aspectPreference === 'auto' && styles.infoOptionTextActive]}>
                          智能适配
                        </Text>
                      </Pressable>
                      <Pressable
                        onPress={() => setAspectPreference('cover')}
                        style={[styles.infoOptionBtn, aspectPreference === 'cover' && styles.infoOptionBtnActive]}
                      >
                        <Text style={[styles.infoOptionText, aspectPreference === 'cover' && styles.infoOptionTextActive]}>
                          全屏铺满
                        </Text>
                      </Pressable>
                      <Pressable
                        onPress={() => setAspectPreference('contain')}
                        style={[styles.infoOptionBtn, aspectPreference === 'contain' && styles.infoOptionBtnActive]}
                      >
                        <Text style={[styles.infoOptionText, aspectPreference === 'contain' && styles.infoOptionTextActive]}>
                          完整适应
                        </Text>
                      </Pressable>
                    </View>
                  </View>

                  <View style={styles.infoSettingRow}>
                    <Text style={styles.infoSettingLabel}>自动连播</Text>
                    <Pressable
                      onPress={() => setAutoNext((prev) => !prev)}
                      accessibilityRole="switch"
                      accessibilityState={{ checked: autoNext }}
                      style={[styles.infoOptionBtn, autoNext && styles.infoOptionBtnActive]}
                    >
                      {autoNext ? <CheckIcon size={12} color="#FFFFFF" strokeWidth={2.5} /> : null}
                      <Text style={[styles.infoOptionText, autoNext && styles.infoOptionTextActive]}>
                        {autoNext ? '已开启' : '已关闭'}
                      </Text>
                    </Pressable>
                  </View>

                  {sourceName ? (
                    <Text style={styles.infoSourceHint}>来源：{sourceName}</Text>
                  ) : null}
                </ScrollView>
              </View>
            </View>
          ) : null}
        </View>
        <DesktopFloatingTitlebar dark overlay />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: '#000000',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stage: {
    position: 'relative',
    backgroundColor: '#000000',
    overflow: 'hidden',
  },
  stageDesktopFrame: {
    borderRadius: 18,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
  },
  emptyStage: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 24,
    paddingHorizontal: 72,
  },
  emptyStageText: {
    color: 'rgba(255,255,255,0.82)',
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
  },
  pressed: {
    opacity: 0.72,
    transform: [{ scale: 0.96 }],
  },
  centerPauseWrap: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerPauseCircle: {
    width: 72,
    height: 72,
    borderRadius: 36,
    ...getCinemaGlassStyle('orb'),
    alignItems: 'center',
    justifyContent: 'center',
    paddingLeft: 4,
  },
  swipeHintPill: {
    position: 'absolute',
    alignSelf: 'center',
    backgroundColor: 'rgba(0,0,0,0.68)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 999,
  },
  swipeHintText: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '600',
  },
  boostPill: {
    position: 'absolute',
    alignSelf: 'center',
    backgroundColor: 'rgba(255, 107, 61, 0.9)',
    paddingHorizontal: 14,
    paddingVertical: 5,
    borderRadius: 999,
  },
  boostPillText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  toastPill: {
    position: 'absolute',
    alignSelf: 'center',
    backgroundColor: 'rgba(18, 22, 24, 0.76)',
    borderWidth: 0.75,
    borderColor: 'rgba(255,255,255,0.16)',
    paddingHorizontal: 13,
    paddingVertical: 5,
    borderRadius: 999,
  },
  toastText: {
    color: '#F5F7F6',
    fontSize: 12,
    fontWeight: '600',
  },
  topGradient: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
  },
  bottomGradient: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
  },
  topBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
  },
  topCircleBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    ...getCinemaGlassStyle('pill'),
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  topCircleBtnActive: {
    backgroundColor: ACCENT_SOFT,
    borderColor: ACCENT_BORDER,
  },
  landscapePromptRow: {
    alignItems: 'center',
    marginBottom: 10,
  },
  landscapeWatchPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    ...getCinemaGlassStyle('pill'),
  },
  landscapeWatchText: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '600',
  },
  landscapePlayBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    ...getCinemaGlassStyle('pill'),
    alignItems: 'center',
    justifyContent: 'center',
  },
  drawerSheetLandscape: {
    width: '100%',
    maxWidth: 560,
    alignSelf: 'center',
  },
  topTitlePill: {
    flex: 1,
    minWidth: 0,
    minHeight: 36,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 18,
    ...getCinemaGlassStyle('pill'),
  },
  topTitlePillCompact: {
    gap: 5,
    paddingHorizontal: 9,
  },
  topTitleText: {
    flexShrink: 1,
    color: '#FFFFFF',
    fontSize: 13.5,
    fontWeight: '700',
  },
  topTitleDivider: {
    width: 1,
    height: 11,
    backgroundColor: 'rgba(255,255,255,0.3)',
  },
  topEpisodeText: {
    color: 'rgba(255,255,255,0.9)',
    fontSize: 12,
    fontWeight: '600',
    flexShrink: 0,
  },
  topRightActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  topLinePill: {
    minHeight: 36,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 18,
    ...getCinemaGlassStyle('pill'),
    alignItems: 'center',
    justifyContent: 'center',
  },
  topLineText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '600',
  },
  rightRail: {
    position: 'absolute',
    right: 12,
    alignItems: 'center',
    gap: 16,
  },
  railItem: {
    alignItems: 'center',
    gap: 4,
    minWidth: 48,
  },
  railIconBox: {
    width: 44,
    height: 44,
    borderRadius: 22,
    ...getCinemaGlassStyle('orb'),
    alignItems: 'center',
    justifyContent: 'center',
  },
  railIconBoxFav: {
    backgroundColor: ACCENT_SOFT,
    borderColor: ACCENT_BORDER,
  },
  railLabel: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '600',
    textShadowColor: 'rgba(0,0,0,0.75)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  exitCleanPill: {
    position: 'absolute',
    right: 14,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: 'rgba(0,0,0,0.52)',
    borderWidth: 0.75,
    borderColor: 'rgba(255,255,255,0.22)',
  },
  exitCleanText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '600',
  },
  bottomOverlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 12,
    gap: 6,
  },
  bottomInfoBox: {
    maxWidth: '78%',
    gap: 3,
    marginBottom: 2,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  metaTagText: {
    color: '#FFD2BE',
    fontSize: 11.5,
    fontWeight: '600',
    textShadowColor: 'rgba(0,0,0,0.75)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  dramaTitle: {
    color: '#FFFFFF',
    fontSize: 16.5,
    fontWeight: '800',
    textShadowColor: 'rgba(0,0,0,0.78)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
  },
  dramaSynopsis: {
    color: 'rgba(255,255,255,0.84)',
    fontSize: 12.5,
    lineHeight: 17.5,
    textShadowColor: 'rgba(0,0,0,0.78)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  scrubberWrap: {
    position: 'relative',
    paddingTop: 4,
  },
  scrubberTimeBubble: {
    position: 'absolute',
    bottom: 24,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(12, 16, 18, 0.88)',
    borderWidth: 0.75,
    borderColor: 'rgba(255,255,255,0.18)',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 999,
  },
  scrubberTimeCurrent: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  scrubberTimeSep: {
    color: 'rgba(255,255,255,0.45)',
    fontSize: 12,
  },
  scrubberTimeTotal: {
    color: 'rgba(255,255,255,0.76)',
    fontSize: 13,
    fontWeight: '500',
  },
  scrubberHitArea: {
    height: 32,
    justifyContent: 'center',
  },
  scrubberTrack: {
    height: 2.5,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.28)',
    position: 'relative',
    justifyContent: 'center',
  },
  scrubberTrackActive: {
    height: 5.5,
    backgroundColor: 'rgba(255,255,255,0.36)',
  },
  scrubberFill: {
    height: '100%',
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.92)',
  },
  scrubberFillActive: {
    backgroundColor: ACCENT,
  },
  scrubberThumb: {
    position: 'absolute',
    borderRadius: 999,
    backgroundColor: '#FFFFFF',
  },
  scrubberThumbIdle: {
    width: 8,
    height: 8,
    marginLeft: -4,
    opacity: 0.85,
  },
  scrubberThumbActive: {
    width: 14,
    height: 14,
    marginLeft: -7,
    backgroundColor: '#FFFFFF',
    borderWidth: 2,
    borderColor: ACCENT,
  },
  quickStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    ...getCinemaGlassStyle('dock'),
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  quickEpisodesBtn: {
    flex: 1,
    minWidth: 0,
    minHeight: 36,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  quickEpisodesText: {
    flexShrink: 1,
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '600',
  },
  quickNavRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  quickNavPill: {
    minHeight: 34,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.12)',
  },
  quickNavPillPrimary: {
    backgroundColor: ACCENT,
  },
  quickNavPillDisabled: {
    opacity: 0.35,
  },
  quickNavText: {
    color: '#F2F5F4',
    fontSize: 12,
    fontWeight: '600',
  },
  quickNavPrimaryText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  drawerOverlay: {
    ...StyleSheet.absoluteFill,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0,0,0,0.48)',
  },
  drawerSheet: {
    backgroundColor: 'rgba(14, 17, 23, 0.94)',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
    paddingTop: 12,
    paddingHorizontal: 16,
    ...(Platform.OS === 'web'
      ? ({
          backdropFilter: 'blur(32px) saturate(200%)',
          WebkitBackdropFilter: 'blur(32px) saturate(200%)',
          boxShadow: '0 -16px 42px rgba(0, 0, 0, 0.52), inset 0 1px 0 rgba(255, 255, 255, 0.20)',
        } as unknown as Record<string, unknown>)
      : null),
  },
  drawerHandle: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.24)',
    marginBottom: 12,
  },
  drawerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 12,
  },
  drawerTitleCopy: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  drawerTitle: {
    color: '#FFFFFF',
    fontSize: 15.5,
    fontWeight: '700',
  },
  drawerSub: {
    color: 'rgba(255,255,255,0.68)',
    fontSize: 12,
  },
  orderBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 36,
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.10)',
  },
  orderBtnText: {
    color: '#E6EEEA',
    fontSize: 12,
    fontWeight: '600',
  },
  drawerCloseBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.10)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  lineScroll: {
    maxHeight: 36,
    marginBottom: 8,
  },
  lineScrollContent: {
    gap: 6,
    alignItems: 'center',
  },
  lineChip: {
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  lineChipActive: {
    backgroundColor: ACCENT_SOFT,
    borderWidth: 1,
    borderColor: ACCENT_BORDER,
  },
  lineChipText: {
    color: 'rgba(255,255,255,0.74)',
    fontSize: 12,
    fontWeight: '600',
  },
  lineChipTextActive: {
    color: '#FFB199',
  },
  rangeScroll: {
    maxHeight: 36,
    marginBottom: 10,
  },
  rangeScrollContent: {
    gap: 8,
    alignItems: 'center',
  },
  rangeChip: {
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.06)',
  },
  rangeChipActive: {
    backgroundColor: 'rgba(255,255,255,0.18)',
  },
  rangeChipText: {
    color: 'rgba(255,255,255,0.62)',
    fontSize: 12,
    fontWeight: '600',
  },
  rangeChipTextActive: {
    color: '#FFFFFF',
  },
  episodeGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingBottom: 8,
  },
  episodeTile: {
    width: '18%',
    minWidth: 52,
    height: 44,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.09)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  episodeTileWide: {
    width: 'auto',
    minWidth: 92,
    paddingHorizontal: 12,
  },
  episodeTileCurrent: {
    backgroundColor: ACCENT_SOFT,
    borderWidth: 1.25,
    borderColor: ACCENT,
  },
  episodeTileWatched: {
    backgroundColor: 'rgba(255,255,255,0.045)',
  },
  episodeTileText: {
    color: '#F3F6F5',
    fontSize: 14,
    fontWeight: '600',
  },
  episodeTileTextCurrent: {
    color: '#FF9A78',
    fontWeight: '800',
  },
  episodeTileTextWatched: {
    color: 'rgba(255,255,255,0.52)',
  },
  infoRemarkText: {
    color: '#FFAD90',
    fontSize: 12,
    fontWeight: '600',
  },
  infoScrollContent: {
    gap: 14,
    paddingBottom: 6,
  },
  infoDescription: {
    color: 'rgba(255,255,255,0.88)',
    fontSize: 13.5,
    lineHeight: 21,
  },
  infoDescriptionMuted: {
    color: 'rgba(255,255,255,0.48)',
    fontSize: 13,
  },
  infoSettingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(255,255,255,0.12)',
  },
  infoSettingLabel: {
    color: 'rgba(255,255,255,0.85)',
    fontSize: 13.5,
    fontWeight: '600',
  },
  infoToggleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  infoOptionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.1)',
  },
  infoOptionBtnActive: {
    backgroundColor: ACCENT,
  },
  infoOptionText: {
    color: 'rgba(255,255,255,0.78)',
    fontSize: 12,
    fontWeight: '600',
  },
  infoOptionTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  infoSourceHint: {
    color: 'rgba(255,255,255,0.46)',
    fontSize: 11.5,
    paddingTop: 4,
  },
});
