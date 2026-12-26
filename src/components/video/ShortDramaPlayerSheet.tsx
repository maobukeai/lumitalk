import React, {
  type ComponentRef,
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
  Animated,
  BackHandler,
  Easing,
  Image,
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
import {
  FrostedBlurTarget,
  FrostedBlurTargetContext,
  FrostedGlassBackdrop,
} from '../FrostedGlassBackdrop';
import { RootOverlayPortal } from '../RootOverlayPortal';
import { useReduceMotion } from '../ScreenShell';
import { resolveTouchHitSlop } from '../../theme/tokens';
import {
  computeSoftwareDimmerOpacity,
  getPlayerWindowBrightness,
  hasNativeWindowBrightnessSupport,
  resetPlayerWindowBrightness,
  setPlayerWindowBrightness,
  shouldApplySoftwareBrightnessDimmer,
} from '../../platform/windowBrightness';
import {
  computeTouchDistance,
  computeWheelVolume,
  resolveLongPressBoostRateFromSlide,
  resolvePinchAspectMode,
} from './videoGestureEngine';
import {
  ensureVideoFrostedWebCss,
  getCinemaGlassStyle,
  getCinemaNativeBackdropProps,
} from './videoFrostedTheme';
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
  computeLongPressBoostRate,
  computeScrubSecondsFromDelta,
  prefetchNextEpisodeManifest,
  resolveWebPrefetchUrl,
} from './videoPlaybackTuning';
import { warmNextDramaCandidate } from './videoPlaybackWarmup';
import { formatVideoTime } from './VideoPlayerOverlay';
import { VideoLoadingOverlay } from './VideoLoadingOverlay';
import { VideoPosterCover, type VideoItemLike } from './VideoPosterCard';
import { formatVideoRemarks, hasMeaningfulVideoText } from './VideoEpisodePanel';
import { indexEpisodes } from './videoEpisodeGroups';
import { VideoSpeedMicroBadge } from './VideoSpeedMicroBadge';
import type {
  VideoSeriesPrefsPatch,
  VideoWatchProgressPayload,
} from './VideoDetailSheet';
import {
  buildDramaBottomMetaLine,
  computeLandscapeSeekTarget,
  computeLandscapeVerticalLevel,
  cycleDramaPlaybackRate,
  formatDramaCompactTopBadge,
  formatDramaEpisodeBadge,
  formatDramaRateLabel,
  isDramaFavorite,
  isLandscapeVideoResolution,
  mapDramaGestureDelta,
  resolveDramaAspectMode,
  resolveDramaInitialPlayback,
  resolveDramaStageLayout,
  resolveDramaSwipeAction,
  resolveDramaVisualPoint,
  resolveLandscapeGestureAxis,
  resolveLandscapeTapZone,
  toggleMediaFavorite,
  type DramaAspectPreference,
  type DramaWatchRecordLike,
  type LandscapeGestureAxis,
} from './shortDramaPlayerLogic';

const ACCENT = '#FF6B3D';
const ACCENT_SOFT = 'rgba(255, 107, 61, 0.24)';
const ACCENT_BORDER = 'rgba(255, 118, 92, 0.72)';
const AMBER_SOFT = 'rgba(255, 179, 71, 0.24)';
const AMBER_BORDER = 'rgba(255, 198, 110, 0.72)';
const LONG_PRESS_DELAY_MS = 320;
const LONG_PRESS_MOVE_LIMIT = 10;
const DOUBLE_TAP_WINDOW_MS = 225;
const LANDSCAPE_SKIP_STEP_SEC = 10;
const LANDSCAPE_SKIP_CHAIN_MS = 680;
const PREFETCH_AHEAD_COUNT = 2;

type DramaDrawerMode = null | 'episodes' | 'info';
type LandscapeGestureHud =
  | { kind: 'seek'; targetSec: number; durationSec: number; deltaSec: number }
  | { kind: 'brightness'; level: number }
  | { kind: 'volume'; level: number; muted: boolean };
type LandscapeSkipBadge = {
  id: number;
  zone: 'left' | 'right';
  totalSec: number;
};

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
  onFavoriteChange?: (favorited: boolean) => void;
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

function SunBrightnessGlyph({ size = 18, color = '#FFFFFF' }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M12 3v2.2M12 18.8V21M4.93 4.93l1.56 1.56M17.51 17.51l1.56 1.56M3 12h2.2M18.8 12H21M4.93 19.07l1.56-1.56M17.51 6.49l1.56-1.56M12 8.2a3.8 3.8 0 1 0 0 7.6 3.8 3.8 0 0 0 0-7.6Z"
        stroke={color}
        strokeWidth={1.9}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

function SkipArrowsGlyph({
  direction,
  size = 18,
  color = '#FFFFFF',
}: {
  direction: 'left' | 'right';
  size?: number;
  color?: string;
}) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      {direction === 'left' ? (
        <Path
          d="M11.5 7 6 12l5.5 5M18 7l-5.5 5L18 17"
          stroke={color}
          strokeWidth={2.2}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : (
        <Path
          d="M6 7l5.5 5L6 17M12.5 7 18 12l-5.5 5"
          stroke={color}
          strokeWidth={2.2}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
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
    reduceMotion?: boolean;
  }
>(function DramaScrubberBar({ onSeek, hidden, rotated = false, reduceMotion = false }, ref) {
  const [timeState, setTimeState] = useState({ currentSec: 0, durationSec: 0 });
  const [dragging, setDragging] = useState(false);
  const [dragRatio, setDragRatio] = useState(0);
  const bubbleAnim = useRef(new Animated.Value(0)).current;
  const trackWidthRef = useRef(1);
  const durationRef = useRef(0);
  const dragRatioRef = useRef(0);
  const grantLocationXRef = useRef(0);
  const rotatedRef = useRef(rotated);
  rotatedRef.current = rotated;
  const onSeekRef = useRef(onSeek);
  onSeekRef.current = onSeek;

  useEffect(() => {
    if (!dragging) {
      bubbleAnim.setValue(0);
      return;
    }
    bubbleAnim.setValue(0);
    const anim = reduceMotion
      ? Animated.timing(bubbleAnim, {
          toValue: 1,
          duration: 90,
          useNativeDriver: Platform.OS !== 'web',
        })
      : Animated.spring(bubbleAnim, {
          toValue: 1,
          tension: 280,
          friction: 18,
          useNativeDriver: Platform.OS !== 'web',
        });
    anim.start();
    return () => anim.stop();
  }, [dragging, bubbleAnim, reduceMotion]);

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
          const grantX =
            rotatedRef.current && Platform.OS === 'web'
              ? ev.nativeEvent.locationY
              : ev.nativeEvent.locationX;
          grantLocationXRef.current = grantX;
          const next = ratioFromLocation(grantX);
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

  const bubbleScale = bubbleAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [reduceMotion ? 1 : 0.84, 1],
  });
  const bubbleTranslateY = bubbleAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [reduceMotion ? 0 : 8, 0],
  });

  return (
    <View style={styles.scrubberWrap}>
      {dragging && duration > 0 ? (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.scrubberTimeBubble,
            {
              opacity: bubbleAnim,
              transform: [{ translateY: bubbleTranslateY }, { scale: bubbleScale }],
            },
          ]}
        >
          <View style={styles.scrubberBubbleDot} />
          <Text style={styles.scrubberTimeCurrent}>{formatVideoTime(previewSec)}</Text>
          <Text style={styles.scrubberTimeSep}> / </Text>
          <Text style={styles.scrubberTimeTotal}>{formatVideoTime(duration)}</Text>
        </Animated.View>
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
  onFavoriteChange,
  testID,
}: ShortDramaPlayerSheetProps & { video: VideoItemLike }): React.JSX.Element {
  const insets = useContext(SafeAreaInsetsContext);
  const reduceMotion = useReduceMotion();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const dramaBlurTargetRef = useRef<ComponentRef<typeof View> | null>(null);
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
  const [transientSpeedRate, setTransientSpeedRate] = useState<number | null>(null);
  const transientSpeedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [screenBrightness, setScreenBrightness] = useState(1);
  const [usingNativeBrightness, setUsingNativeBrightness] = useState(() =>
    hasNativeWindowBrightnessSupport()
  );
  const [brightnessUserAdjusted, setBrightnessUserAdjusted] = useState(false);
  const brightnessUserAdjustedRef = useRef(false);
  const [autoPipOnBackground, setAutoPipOnBackground] = useState(false);
  const [landscapeGestureHud, setLandscapeGestureHud] = useState<LandscapeGestureHud | null>(null);
  const [landscapeSkipBadge, setLandscapeSkipBadge] = useState<LandscapeSkipBadge | null>(null);
  const [aspectPreference, setAspectPreference] = useState<DramaAspectPreference>('auto');
  const [autoNext, setAutoNext] = useState(true);
  const [cleanMode, setCleanMode] = useState(false);
  const [synopsisExpanded, setSynopsisExpanded] = useState(false);
  const [drawer, setDrawer] = useState<DramaDrawerMode>(null);
  const [reverseOrder, setReverseOrder] = useState(false);
  const [rangeIndex, setRangeIndex] = useState(0);
  const [favorited, setFavorited] = useState(() => isDramaFavorite(sourceId, video.id));
  const [localWatchedIds, setLocalWatchedIds] = useState<string[]>([]);
  const [toastText, setToastText] = useState<string | null>(null);
  const [swipeHint, setSwipeHint] = useState<string | null>(null);
  const [doubleTapHeart, setDoubleTapHeart] = useState<{
    id: number;
    x: number;
    y: number;
    rotate: number;
  } | null>(null);
  const [displayControls, setDisplayControls] = useState<VideoPlayerDisplayControls | null>(null);

  const pinchDistRef = useRef(0);
  const pinchAppliedRef = useRef<'cover' | 'contain' | null>(null);
  const wheelHudTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const nativePipActive =
    Platform.OS !== 'web' && Boolean(displayControls?.pictureInPictureActive);
  const effectiveRotateCanvas = nativePipActive ? false : rotateCanvas;
  const effectiveStageWidth = nativePipActive ? windowWidth : stageWidth;
  const effectiveStageHeight = nativePipActive ? windowHeight : stageHeight;

  useEffect(() => {
    let active = true;
    void getPlayerWindowBrightness().then((val) => {
      if (active && !brightnessUserAdjustedRef.current) {
        screenBrightnessRef.current = val;
        setScreenBrightness(val);
      }
    });
    return () => {
      active = false;
      if (wheelHudTimerRef.current) clearTimeout(wheelHudTimerRef.current);
      if (brightnessUserAdjustedRef.current) {
        void resetPlayerWindowBrightness();
      }
    };
  }, []);

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (drawerRef.current) setDrawer(null);
      else if (cleanModeRef.current) setCleanMode(false);
      else if (landscapeModeRef.current) setLandscapeMode(false);
      else onClose();
      return true;
    });
    return () => sub.remove();
  }, [onClose]);

  const scrubberRef = useRef<ScrubberHandle>(null);
  const dragY = useRef(new Animated.Value(0)).current;
  const chromeAnim = useRef(new Animated.Value(1)).current;
  const drawerAnim = useRef(new Animated.Value(0)).current;
  const enterTopAnim = useRef(new Animated.Value(reduceMotion ? 1 : 0)).current;
  const enterBottomAnim = useRef(new Animated.Value(reduceMotion ? 1 : 0)).current;
  const railOrbAnims = useRef([
    new Animated.Value(reduceMotion ? 1 : 0),
    new Animated.Value(reduceMotion ? 1 : 0),
    new Animated.Value(reduceMotion ? 1 : 0),
    new Animated.Value(reduceMotion ? 1 : 0),
  ]).current;
  const favScale = useRef(new Animated.Value(1)).current;
  const favRingAnim = useRef(new Animated.Value(0)).current;
  const ratePopAnim = useRef(new Animated.Value(1)).current;
  const epPopAnim = useRef(new Animated.Value(1)).current;
  const pauseAnim = useRef(new Animated.Value(1)).current;
  const toastAnim = useRef(new Animated.Value(0)).current;
  const doubleTapHeartAnim = useRef(new Animated.Value(0)).current;
  const skipBadgeAnim = useRef(new Animated.Value(0)).current;
  const timeSnapshotRef = useRef({ currentSec: initial.positionSec, durationSec: 0 });
  const audioRef = useRef({ muted: false, volume: 1 });
  const screenBrightnessRef = useRef(1);
  const playbackRateRef = useRef(playbackRate);
  playbackRateRef.current = playbackRate;
  const rotateCanvasRef = useRef(rotateCanvas);
  rotateCanvasRef.current = rotateCanvas;
  const stageWidthRef = useRef(stageWidth);
  stageWidthRef.current = stageWidth;
  const stageHeightRef = useRef(stageHeight);
  stageHeightRef.current = stageHeight;
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const singleTapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const skipBadgeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null);
  const landscapeSkipChainRef = useRef<{
    zone: 'left' | 'right';
    totalSec: number;
    expiresAt: number;
  } | null>(null);
  const landscapeDragRef = useRef<{
    axis: LandscapeGestureAxis;
    startX: number;
    startSec: number;
    durationSec: number;
    startBrightness: number;
    startVolume: number;
    pendingSeekSec: number | null;
  }>({
    axis: 'none',
    startX: 0,
    startSec: 0,
    durationSec: 0,
    startBrightness: 1,
    startVolume: 1,
    pendingSeekSec: null,
  });
  const landscapeGestureHintShownRef = useRef(false);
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
    // 严格等当前集首帧就绪后再后台预热下一集切片，避免在慢源站上与首帧抢带宽；
    // 黄果仅做轻量 JSON 占位地址解析，可立即发起
    if (!currentEpisodeReady && !isHuangguoUpcoming) return;
    const delayMs = isHuangguoUpcoming ? 0 : isFanqieSource ? 200 : 350;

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
            if (Platform.OS === 'web') {
              const targetPrefetchUrl = resolveWebPrefetchUrl(resolvedUrl, currentViaProxy);
              prefetchNextEpisodeManifest(targetPrefetchUrl, { signal: controller.signal });
            }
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

  const showToast = useCallback((msg: string, durationMs = 2000) => {
    setToastText(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      setToastText(null);
      toastTimerRef.current = null;
    }, durationMs);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (transientSpeedTimerRef.current) clearTimeout(transientSpeedTimerRef.current);
      if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
      if (singleTapTimerRef.current) clearTimeout(singleTapTimerRef.current);
      if (skipBadgeTimerRef.current) clearTimeout(skipBadgeTimerRef.current);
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

  const pulseFavoriteOrb = useCallback(
    (active: boolean) => {
      if (reduceMotion) return;
      favScale.setValue(0.8);
      Animated.sequence([
        Animated.spring(favScale, {
          toValue: active ? 1.28 : 1.08,
          tension: 320,
          friction: 10,
          useNativeDriver: Platform.OS !== 'web',
        }),
        ...(active
          ? [
              Animated.spring(favScale, {
                toValue: 0.94,
                tension: 290,
                friction: 12,
                useNativeDriver: Platform.OS !== 'web',
              }),
              Animated.spring(favScale, {
                toValue: 1.12,
                tension: 260,
                friction: 12,
                useNativeDriver: Platform.OS !== 'web',
              }),
            ]
          : []),
        Animated.spring(favScale, {
          toValue: 1,
          tension: 240,
          friction: 15,
          useNativeDriver: Platform.OS !== 'web',
        }),
      ]).start();

      if (active) {
        favRingAnim.setValue(0);
        Animated.timing(favRingAnim, {
          toValue: 1,
          duration: 460,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: Platform.OS !== 'web',
        }).start();
      }
    },
    [reduceMotion, favScale, favRingAnim]
  );

  const handleCycleRate = useCallback(() => {
    const next = cycleDramaPlaybackRate(playbackRate);
    setBoostRate(null);
    setPlaybackRate(next);
    onUpdateSeriesPrefs?.({ playbackRate: next });
    if (!reduceMotion) {
      ratePopAnim.setValue(0.82);
      Animated.sequence([
        Animated.spring(ratePopAnim, {
          toValue: 1.16,
          tension: 320,
          friction: 11,
          useNativeDriver: Platform.OS !== 'web',
        }),
        Animated.spring(ratePopAnim, {
          toValue: 1,
          tension: 240,
          friction: 15,
          useNativeDriver: Platform.OS !== 'web',
        }),
      ]).start();
    }
    setTransientSpeedRate(next);
    if (transientSpeedTimerRef.current) clearTimeout(transientSpeedTimerRef.current);
    transientSpeedTimerRef.current = setTimeout(() => {
      transientSpeedTimerRef.current = null;
      setTransientSpeedRate(null);
    }, 1050);
  }, [playbackRate, onUpdateSeriesPrefs, reduceMotion, ratePopAnim]);

  const handleOpenEpisodesDrawer = useCallback(() => {
    if (!reduceMotion) {
      epPopAnim.setValue(0.86);
      Animated.spring(epPopAnim, {
        toValue: 1,
        tension: 280,
        friction: 13,
        useNativeDriver: Platform.OS !== 'web',
      }).start();
    }
    setDrawer('episodes');
  }, [reduceMotion, epPopAnim]);

  const handleToggleFavorite = useCallback(() => {
    const { favorited: next } = toggleMediaFavorite({
      sourceId,
      kind: 'drama',
      video,
      sourceName,
    });
    setFavorited(next);
    pulseFavoriteOrb(next);
    onFavoriteChange?.(next);
    showToast(next ? '已追剧，可在「追剧」与书架查看' : '已取消追剧');
  }, [sourceId, video, sourceName, showToast, pulseFavoriteOrb, onFavoriteChange]);

  const handleDoubleTapLike = useCallback(
    (x: number, y: number) => {
      if (!favorited) {
        const { favorited: next } = toggleMediaFavorite({
          sourceId,
          kind: 'drama',
          video,
          sourceName,
        });
        setFavorited(next);
        onFavoriteChange?.(next);
        showToast('已追剧，可在「追剧」与书架查看');
      }
      pulseFavoriteOrb(true);
      if (reduceMotion) return;
      const burstId = Date.now();
      const rotate = ((burstId % 25) - 12) * 1.1;
      setDoubleTapHeart({ id: burstId, x, y, rotate });
      doubleTapHeartAnim.setValue(0);
      Animated.timing(doubleTapHeartAnim, {
        toValue: 1,
        duration: 720,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: Platform.OS !== 'web',
      }).start(({ finished }) => {
        if (finished) {
          setDoubleTapHeart((prev) => (prev?.id === burstId ? null : prev));
        }
      });
    },
    [favorited, sourceId, video, sourceName, showToast, pulseFavoriteOrb, onFavoriteChange, reduceMotion, doubleTapHeartAnim]
  );

  const handleDoubleTapLikeRef = useRef(handleDoubleTapLike);
  handleDoubleTapLikeRef.current = handleDoubleTapLike;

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
    setLandscapeGestureHud(null);
    setLandscapeMode((prev) => !prev);
  }, []);

  const enterCleanMode = useCallback(() => {
    setCleanMode(true);
    if (landscapeModeRef.current && !landscapeGestureHintShownRef.current) {
      landscapeGestureHintShownRef.current = true;
      showToast('清屏手势：左右滑快进 · 左亮度右音量 · 双击快退/暂停/快进 · 长按倍速', 3000);
    }
  }, [showToast]);

  const enterCleanModeRef = useRef(enterCleanMode);
  enterCleanModeRef.current = enterCleanMode;

  const triggerLandscapeStepSkip = useCallback(
    (deltaSec: number, zone: 'left' | 'right') => {
      const snap = timeSnapshotRef.current;
      const duration = snap.durationSec;
      const nextSec =
        duration > 0
          ? Math.max(0, Math.min(duration, snap.currentSec + deltaSec))
          : Math.max(0, snap.currentSec + deltaSec);
      timeSnapshotRef.current = { ...snap, currentSec: nextSec };
      displayControlsRef.current?.seekTo(nextSec);
      scrubberRef.current?.update(nextSec, duration);

      const now = Date.now();
      const prevChain = landscapeSkipChainRef.current;
      const stackedTotal =
        prevChain && prevChain.zone === zone && now <= prevChain.expiresAt
          ? prevChain.totalSec + Math.abs(deltaSec)
          : Math.abs(deltaSec);
      landscapeSkipChainRef.current = {
        zone,
        totalSec: stackedTotal,
        expiresAt: now + LANDSCAPE_SKIP_CHAIN_MS,
      };
      const badgeId = now;
      setLandscapeSkipBadge({ id: badgeId, zone, totalSec: stackedTotal });
      if (reduceMotion) {
        skipBadgeAnim.setValue(1);
      } else {
        skipBadgeAnim.setValue(0.65);
        Animated.spring(skipBadgeAnim, {
          toValue: 1,
          tension: 300,
          friction: 16,
          useNativeDriver: Platform.OS !== 'web',
        }).start();
      }
      if (skipBadgeTimerRef.current) clearTimeout(skipBadgeTimerRef.current);
      skipBadgeTimerRef.current = setTimeout(() => {
        setLandscapeSkipBadge(null);
        landscapeSkipChainRef.current = null;
        skipBadgeTimerRef.current = null;
      }, 780);
    },
    [reduceMotion, skipBadgeAnim]
  );

  const triggerLandscapeStepSkipRef = useRef(triggerLandscapeStepSkip);
  triggerLandscapeStepSkipRef.current = triggerLandscapeStepSkip;
  const showToastRef = useRef(showToast);
  showToastRef.current = showToast;

  const resolveVisualTapPoint = useCallback(
    (ev: {
      nativeEvent: {
        locationX?: number;
        locationY?: number;
        pageX?: number;
        pageY?: number;
      };
    }): { visualX: number; visualY: number } =>
      resolveDramaVisualPoint({
        locationX: ev.nativeEvent.locationX,
        locationY: ev.nativeEvent.locationY,
        pageX: ev.nativeEvent.pageX,
        pageY: ev.nativeEvent.pageY,
        stageWidth: stageWidthRef.current,
        stageHeight: stageHeightRef.current,
        rotated: rotateCanvasRef.current,
        isWeb: Platform.OS === 'web',
      }),
    []
  );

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
        onMoveShouldSetPanResponder: (_ev, gestureState) => {
          if (drawerRef.current !== null) return false;
          if (landscapeModeRef.current) {
            return Math.abs(gestureState.dx) > 10 || Math.abs(gestureState.dy) > 10;
          }
          return (
            Math.abs(gestureState.dy) > 12 &&
            Math.abs(gestureState.dy) > Math.abs(gestureState.dx) * 1.2
          );
        },
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (ev) => {
          longPressActiveRef.current = false;
          pinchAppliedRef.current = null;
          const touches = ev.nativeEvent.touches;
          if (touches && touches.length >= 2) {
            pinchDistRef.current = computeTouchDistance(touches[0]!, touches[1]!);
            return;
          }
          pinchDistRef.current = 0;
          const { visualX } = resolveVisualTapPoint(ev);
          landscapeDragRef.current = {
            axis: 'none',
            startX: visualX,
            startSec: timeSnapshotRef.current.currentSec,
            durationSec: timeSnapshotRef.current.durationSec,
            startBrightness: screenBrightnessRef.current,
            startVolume: audioRef.current.muted ? 0 : audioRef.current.volume,
            pendingSeekSec: null,
          };
          if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
          longPressTimerRef.current = setTimeout(() => {
            longPressActiveRef.current = true;
            setBoostRate(computeLongPressBoostRate(playbackRateRef.current));
          }, LONG_PRESS_DELAY_MS);
        },
        onPanResponderMove: (ev, gestureState) => {
          const touches = ev.nativeEvent.touches;
          if (touches && touches.length >= 2) {
            if (longPressTimerRef.current) {
              clearTimeout(longPressTimerRef.current);
              longPressTimerRef.current = null;
            }
            if (pinchDistRef.current <= 0) {
              pinchDistRef.current = computeTouchDistance(touches[0]!, touches[1]!);
              return;
            }
            const targetAspect = resolvePinchAspectMode(
              pinchDistRef.current,
              computeTouchDistance(touches[0]!, touches[1]!)
            );
            if (targetAspect && targetAspect !== pinchAppliedRef.current) {
              pinchAppliedRef.current = targetAspect;
              setAspectPreference(targetAspect);
              showToastRef.current(targetAspect === 'cover' ? '已铺满全屏' : '已恢复原始比例');
            }
            return;
          }
          if (pinchDistRef.current > 0) return;

          const { visualDx, visualDy } = mapDramaGestureDelta({
            dx: gestureState.dx,
            dy: gestureState.dy,
            rotated: rotateCanvasRef.current,
          });

          if (longPressActiveRef.current) {
            const nextTier = resolveLongPressBoostRateFromSlide({
              normalRate: playbackRateRef.current,
              logicalDx: visualDx,
            });
            setBoostRate((prev) => (prev === nextTier ? prev : nextTier));
            return;
          }

          if (
            Math.abs(gestureState.dx) > LONG_PRESS_MOVE_LIMIT ||
            Math.abs(gestureState.dy) > LONG_PRESS_MOVE_LIMIT
          ) {
            if (longPressTimerRef.current) {
              clearTimeout(longPressTimerRef.current);
              longPressTimerRef.current = null;
            }
          }

          if (landscapeModeRef.current) {
            const drag = landscapeDragRef.current;
            if (drag.axis === 'none') {
              const lockedAxis = resolveLandscapeGestureAxis({
                visualDx,
                visualDy,
                startX: drag.startX,
                stageWidth: stageWidthRef.current,
              });
              if (lockedAxis === 'none') return;
              drag.axis = lockedAxis;
            }
            if (drag.axis === 'seek') {
              if (drag.durationSec > 0) {
                const { targetSec, deltaSec } = computeLandscapeSeekTarget({
                  startSec: drag.startSec,
                  durationSec: drag.durationSec,
                  visualDx,
                  stageWidth: stageWidthRef.current,
                });
                drag.pendingSeekSec = targetSec;
                setLandscapeGestureHud({
                  kind: 'seek',
                  targetSec,
                  durationSec: drag.durationSec,
                  deltaSec,
                });
                scrubberRef.current?.update(targetSec, drag.durationSec);
              }
            } else if (drag.axis === 'brightness') {
              const nextBrightness = computeLandscapeVerticalLevel({
                startLevel: drag.startBrightness,
                visualDy,
                stageHeight: stageHeightRef.current,
                min: 0.08,
                max: 1,
              });
              if (!brightnessUserAdjustedRef.current) {
                brightnessUserAdjustedRef.current = true;
                setBrightnessUserAdjusted(true);
              }
              screenBrightnessRef.current = nextBrightness;
              setScreenBrightness(nextBrightness);
              if (Platform.OS !== 'web') {
                void setPlayerWindowBrightness(nextBrightness).then((applied) => {
                  setUsingNativeBrightness(applied);
                });
              }
              setLandscapeGestureHud({ kind: 'brightness', level: nextBrightness });
            } else if (drag.axis === 'volume') {
              const nextVol = computeLandscapeVerticalLevel({
                startLevel: drag.startVolume,
                visualDy,
                stageHeight: stageHeightRef.current,
                min: 0,
                max: 1,
              });
              const controls = displayControlsRef.current;
              if (controls) {
                if (nextVol > 0.01 && controls.muted) {
                  controls.toggleMute();
                }
                controls.setVolume(nextVol);
              }
              audioRef.current = { muted: nextVol <= 0.01, volume: nextVol };
              setLandscapeGestureHud({
                kind: 'volume',
                level: nextVol,
                muted: nextVol <= 0.01,
              });
            }
            return;
          }

          if (Math.abs(gestureState.dy) > 10) {
            const clamped = Math.max(-140, Math.min(140, gestureState.dy * 0.42));
            dragY.setValue(clamped);
            setSwipeHint(describeSwipeHint(gestureState.dy < 0 ? 'next' : 'prev'));
          }
        },
        onPanResponderRelease: (ev, gestureState) => {
          if (longPressTimerRef.current) {
            clearTimeout(longPressTimerRef.current);
            longPressTimerRef.current = null;
          }
          if (longPressActiveRef.current) {
            longPressActiveRef.current = false;
            setBoostRate(null);
            return;
          }
          if (pinchDistRef.current > 0) {
            pinchDistRef.current = 0;
            pinchAppliedRef.current = null;
            return;
          }

          if (landscapeModeRef.current && landscapeDragRef.current.axis !== 'none') {
            const drag = landscapeDragRef.current;
            if (drag.axis === 'seek' && drag.pendingSeekSec !== null) {
              timeSnapshotRef.current = {
                ...timeSnapshotRef.current,
                currentSec: drag.pendingSeekSec,
              };
              displayControlsRef.current?.seekTo(drag.pendingSeekSec);
              scrubberRef.current?.update(drag.pendingSeekSec, drag.durationSec);
            }
            landscapeDragRef.current.axis = 'none';
            landscapeDragRef.current.pendingSeekSec = null;
            setLandscapeGestureHud(null);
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
            const now = Date.now();
            const { visualX: tapX, visualY: tapY } = resolveVisualTapPoint(ev);

            // 横屏态（无论是否清屏）：支持左/右连击快退快进、双击中央暂停播放、单击切换清屏显隐
            if (landscapeModeRef.current) {
              const zone = resolveLandscapeTapZone({
                tapX,
                stageWidth: stageWidthRef.current,
              });
              const activeChain = landscapeSkipChainRef.current;
              if (
                activeChain &&
                now <= activeChain.expiresAt &&
                (zone === 'left' || zone === 'right') &&
                activeChain.zone === zone
              ) {
                lastTapRef.current = null;
                if (singleTapTimerRef.current) {
                  clearTimeout(singleTapTimerRef.current);
                  singleTapTimerRef.current = null;
                }
                triggerLandscapeStepSkipRef.current(
                  zone === 'left' ? -LANDSCAPE_SKIP_STEP_SEC : LANDSCAPE_SKIP_STEP_SEC,
                  zone
                );
                return;
              }
              const prevTap = lastTapRef.current;
              if (
                prevTap &&
                now - prevTap.time <= DOUBLE_TAP_WINDOW_MS &&
                Math.abs(tapX - prevTap.x) < 72 &&
                Math.abs(tapY - prevTap.y) < 72
              ) {
                lastTapRef.current = null;
                if (singleTapTimerRef.current) {
                  clearTimeout(singleTapTimerRef.current);
                  singleTapTimerRef.current = null;
                }
                if (zone === 'left') {
                  triggerLandscapeStepSkipRef.current(-LANDSCAPE_SKIP_STEP_SEC, 'left');
                } else if (zone === 'right') {
                  triggerLandscapeStepSkipRef.current(LANDSCAPE_SKIP_STEP_SEC, 'right');
                } else {
                  displayControlsRef.current?.togglePlayback();
                }
                return;
              }
              lastTapRef.current = { time: now, x: tapX, y: tapY };
              if (singleTapTimerRef.current) clearTimeout(singleTapTimerRef.current);
              singleTapTimerRef.current = setTimeout(() => {
                singleTapTimerRef.current = null;
                if (cleanModeRef.current) {
                  setCleanMode(false);
                } else {
                  enterCleanModeRef.current();
                }
              }, DOUBLE_TAP_WINDOW_MS);
              return;
            }

            if (cleanModeRef.current) {
              setCleanMode(false);
              return;
            }
            const prevTap = lastTapRef.current;
            if (
              prevTap &&
              now - prevTap.time <= DOUBLE_TAP_WINDOW_MS &&
              Math.abs(tapX - prevTap.x) < 56 &&
              Math.abs(tapY - prevTap.y) < 56
            ) {
              lastTapRef.current = null;
              if (singleTapTimerRef.current) {
                clearTimeout(singleTapTimerRef.current);
                singleTapTimerRef.current = null;
              }
              handleDoubleTapLikeRef.current(tapX, tapY);
              return;
            }
            lastTapRef.current = { time: now, x: tapX, y: tapY };
            if (singleTapTimerRef.current) clearTimeout(singleTapTimerRef.current);
            singleTapTimerRef.current = setTimeout(() => {
              singleTapTimerRef.current = null;
              displayControlsRef.current?.togglePlayback();
            }, DOUBLE_TAP_WINDOW_MS);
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
          landscapeDragRef.current.axis = 'none';
          landscapeDragRef.current.pendingSeekSec = null;
          setLandscapeGestureHud(null);
          setSwipeHint(null);
          Animated.spring(dragY, {
            toValue: 0,
            useNativeDriver: Platform.OS !== 'web',
          }).start();
        },
      }),
    [dragY, describeSwipeHint, stageHeight, resolveVisualTapPoint]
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
      } else if (ev.key === 'ArrowLeft') {
        const tag = (ev.target as HTMLElement | null)?.tagName;
        if (tag !== 'INPUT' && tag !== 'TEXTAREA') {
          ev.preventDefault();
          triggerLandscapeStepSkipRef.current(-LANDSCAPE_SKIP_STEP_SEC, 'left');
        }
      } else if (ev.key === 'ArrowRight') {
        const tag = (ev.target as HTMLElement | null)?.tagName;
        if (tag !== 'INPUT' && tag !== 'TEXTAREA') {
          ev.preventDefault();
          triggerLandscapeStepSkipRef.current(LANDSCAPE_SKIP_STEP_SEC, 'right');
        }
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
      // 横屏模式下滚轮用于精细调节音量；竖屏短剧保持滚轮上下切集
      if (landscapeModeRef.current) {
        if (Math.abs(ev.deltaY) < 2) return;
        ev.preventDefault();
        const baseVol = audioRef.current.muted ? 0 : audioRef.current.volume;
        const nextVol = computeWheelVolume(baseVol, ev.deltaY);
        const controls = displayControlsRef.current;
        if (controls) {
          if (nextVol > 0.01 && controls.muted) controls.toggleMute();
          controls.setVolume(nextVol);
        }
        audioRef.current = { muted: nextVol <= 0.01, volume: nextVol };
        setLandscapeGestureHud({ kind: 'volume', level: nextVol, muted: nextVol <= 0.01 });
        if (wheelHudTimerRef.current) clearTimeout(wheelHudTimerRef.current);
        wheelHudTimerRef.current = setTimeout(() => {
          wheelHudTimerRef.current = null;
          setLandscapeGestureHud(null);
        }, 850);
        return;
      }
      if (Math.abs(ev.deltaY) < 40) return;
      const now = Date.now();
      if (now - wheelLockRef.current < 550) return;
      wheelLockRef.current = now;
      performSwipeRef.current(ev.deltaY > 0 ? 'next' : 'prev');
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('wheel', onWheel, { passive: false });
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
      timeSnapshotRef.current = { ...timeSnapshotRef.current, currentSec: sec };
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
  const isPaused = Boolean(displayControls?.ready && !displayControls.playing);
  const isLandscapeVideo = isLandscapeVideoResolution(displayControls?.resolution);
  const effectiveRate = boostRate ?? playbackRate;
  const isRateBoosted = boostRate !== null || Math.abs(playbackRate - 1) > 0.01;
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
  const compactTopBadge = formatDramaCompactTopBadge({
    episodeBadge,
    remarks,
    episodeCount,
  });
  const bottomMeta = buildDramaBottomMetaLine({
    category: video.category,
    sourceName,
    hasNextAction: canSwitchNext,
    isSingleEpisode: episodeCount <= 1,
  });
  const synopsisText = hasMeaningfulVideoText(video.description)
    ? video.description.trim()
    : `${episodeBadge} · 上下滑动无缝切集，长按画面 2.0x 倍速`;
  const synopsisExpandable = synopsisText.length > 38;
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

  useEffect(() => {
    ensureVideoFrostedWebCss();
  }, []);

  // 影院级错落入场动效（顶栏下滑 + 右侧 4 颗冰玻球依次滑入 + 底部字幕浮现）
  useEffect(() => {
    if (reduceMotion) {
      enterTopAnim.setValue(1);
      enterBottomAnim.setValue(1);
      for (const orb of railOrbAnims) orb.setValue(1);
      return;
    }
    const useNative = Platform.OS !== 'web';
    const anim = Animated.parallel([
      Animated.spring(enterTopAnim, {
        toValue: 1,
        tension: 210,
        friction: 22,
        useNativeDriver: useNative,
      }),
      Animated.sequence([
        Animated.delay(55),
        Animated.spring(enterBottomAnim, {
          toValue: 1,
          tension: 195,
          friction: 22,
          useNativeDriver: useNative,
        }),
      ]),
      Animated.stagger(
        52,
        railOrbAnims.map((orb) =>
          Animated.spring(orb, {
            toValue: 1,
            tension: 230,
            friction: 20,
            useNativeDriver: useNative,
          })
        )
      ),
    ]);
    anim.start();
    return () => anim.stop();
  }, [reduceMotion, enterTopAnim, enterBottomAnim, railOrbAnims]);

  useEffect(() => {
    if (!isPaused) return;
    if (reduceMotion) {
      pauseAnim.setValue(1);
      return;
    }
    pauseAnim.setValue(0.72);
    const anim = Animated.spring(pauseAnim, {
      toValue: 1,
      tension: 260,
      friction: 17,
      useNativeDriver: Platform.OS !== 'web',
    });
    anim.start();
    return () => anim.stop();
  }, [isPaused, pauseAnim, reduceMotion]);

  useEffect(() => {
    if (!toastText) {
      toastAnim.setValue(0);
      return;
    }
    toastAnim.setValue(0);
    const anim = reduceMotion
      ? Animated.timing(toastAnim, {
          toValue: 1,
          duration: 100,
          useNativeDriver: Platform.OS !== 'web',
        })
      : Animated.spring(toastAnim, {
          toValue: 1,
          tension: 260,
          friction: 19,
          useNativeDriver: Platform.OS !== 'web',
        });
    anim.start();
    return () => anim.stop();
  }, [toastText, toastAnim, reduceMotion]);

  useEffect(() => {
    if (cleanMode) setSynopsisExpanded(false);
    const anim =
      !cleanMode && !reduceMotion
        ? Animated.spring(chromeAnim, {
            toValue: 1,
            tension: 205,
            friction: 22,
            useNativeDriver: Platform.OS !== 'web',
          })
        : Animated.timing(chromeAnim, {
            toValue: cleanMode ? 0 : 1,
            duration: reduceMotion ? 110 : 200,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: Platform.OS !== 'web',
          });
    anim.start();
    return () => anim.stop();
  }, [cleanMode, chromeAnim, reduceMotion]);

  useEffect(() => {
    if (!drawer) {
      drawerAnim.setValue(0);
      return;
    }
    drawerAnim.setValue(0);
    const anim = reduceMotion
      ? Animated.timing(drawerAnim, {
          toValue: 1,
          duration: 120,
          useNativeDriver: Platform.OS !== 'web',
        })
      : Animated.spring(drawerAnim, {
          toValue: 1,
          tension: 215,
          friction: 22,
          useNativeDriver: Platform.OS !== 'web',
        });
    anim.start();
    return () => anim.stop();
  }, [drawer, drawerAnim, reduceMotion]);

  const dragScale = dragY.interpolate({
    inputRange: [-140, 0, 140],
    outputRange: [reduceMotion ? 1 : 0.965, 1, reduceMotion ? 1 : 0.965],
    extrapolate: 'clamp',
  });
  const enterTopTranslateY = enterTopAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [reduceMotion ? 0 : -14, 0],
  });
  const enterBottomTranslateY = enterBottomAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [reduceMotion ? 0 : 18, 0],
  });
  const topBarTranslateY = chromeAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [reduceMotion ? 0 : -18, 0],
  });
  const rightRailTranslateX = chromeAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [reduceMotion ? 0 : 28, 0],
  });
  const bottomBarTranslateY = chromeAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [reduceMotion ? 0 : 24, 0],
  });
  const exitCleanOpacity = chromeAnim.interpolate({
    inputRange: [0, 0.45, 1],
    outputRange: [1, 0, 0],
  });
  const exitCleanTranslateX = chromeAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, reduceMotion ? 0 : 18],
  });
  const drawerSheetTranslateY = drawerAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [reduceMotion ? 0 : 34, 0],
  });
  const favRingScale = favRingAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0.88, 1.85],
  });
  const favRingOpacity = favRingAnim.interpolate({
    inputRange: [0, 0.2, 1],
    outputRange: [0, 0.78, 0],
  });
  const toastTranslateY = toastAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [reduceMotion ? 0 : -10, 0],
  });
  const toastScale = toastAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [reduceMotion ? 1 : 0.92, 1],
  });
  const doubleTapHeartScale = doubleTapHeartAnim.interpolate({
    inputRange: [0, 0.18, 0.36, 0.72, 1],
    outputRange: [0.32, 1.24, 0.98, 1.06, 1.38],
  });
  const doubleTapHeartTranslateY = doubleTapHeartAnim.interpolate({
    inputRange: [0, 0.35, 1],
    outputRange: [6, -10, -54],
  });
  const doubleTapHeartOpacity = doubleTapHeartAnim.interpolate({
    inputRange: [0, 0.14, 0.68, 1],
    outputRange: [0, 1, 0.95, 0],
  });

  const webCinemaGlassProps = Platform.OS === 'web' ? ({ dataSet: { cinemaGlass: '1' } } as object) : {};
  const webCinemaDockProps =
    Platform.OS === 'web' ? ({ dataSet: { videoFrostedGrain: '1', cinemaGlass: '1' } } as object) : {};
  const pillBackdropProps = getCinemaNativeBackdropProps('pill');
  const orbBackdropProps = getCinemaNativeBackdropProps('orb');
  const dockBackdropProps = getCinemaNativeBackdropProps('dock');
  const paneBackdropProps = getCinemaNativeBackdropProps('pane');
  const nativeGlassOverlayBg = Platform.OS === 'web' ? undefined : 'transparent';

  const toggleDramaPip = displayControls?.togglePictureInPicture;
  const handleToggleDramaPip = toggleDramaPip
    ? () => {
        setDrawer(null);
        if (rotateCanvas) {
          setLandscapeMode(false);
          setTimeout(() => {
            void toggleDramaPip().catch(() => showToast('当前环境无法切换画中画'));
          }, 70);
          return;
        }
        void toggleDramaPip().catch(() => showToast('当前环境无法切换画中画'));
      }
    : undefined;

  return (
    <RootOverlayPortal zIndex={64}>
      <View style={styles.backdrop} testID={testID ?? 'short-drama-player'}>
        <StatusBar barStyle="light-content" hidden={landscapeMode || nativePipActive} />

        <View
          style={[
            styles.stage,
            { width: effectiveStageWidth, height: effectiveStageHeight },
            effectiveRotateCanvas && { transform: [{ rotate: '90deg' }] },
            isDesktopFrame && !nativePipActive && styles.stageDesktopFrame,
          ]}
        >
          {/* 1. 全屏竖屏视频层（包在 FrostedBlurTarget 内以支持 Android 硬件实时冰玻模糊） */}
          <FrostedBlurTarget targetRef={dramaBlurTargetRef} style={StyleSheet.absoluteFill}>
          {/* 沉浸氛围海报底光：首帧渲染就绪后立即卸载，避免 60fps 播放期全屏 blurRadius GPU 过绘 */}
          {video.posterUrl && !currentEpisodeReady ? (
            <Image
              source={{ uri: video.posterUrl }}
              resizeMode="cover"
              blurRadius={Platform.OS === 'android' ? 22 : 28}
              style={[StyleSheet.absoluteFill, styles.ambientStagePoster]}
            />
          ) : null}
          <Animated.View
            style={[
              StyleSheet.absoluteFill,
              { transform: [{ translateY: dragY }, { scale: dragScale }] },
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
                  autoPipOnBackground={autoPipOnBackground}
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
              ) : resolveError ? (
                <View style={styles.emptyStage}>
                  <Text style={styles.emptyStageText}>{resolveError}</Text>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setResolveAttempt((n) => n + 1)}
                    style={{ marginTop: 12, paddingHorizontal: 18, paddingVertical: 8, borderRadius: 999, backgroundColor: '#FFFFFF' }}
                  >
                    <Text style={{ color: '#111111', fontWeight: '600' }}>重试加载</Text>
                  </Pressable>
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
                    title="正在解析剧集"
                    subtitle="准备高清画质"
                  />
                </View>
              )
            ) : (
              <View style={styles.emptyStage}>
                <Text style={styles.emptyStageText}>暂无可播放的剧集地址</Text>
              </View>
            )}
          </Animated.View>
          {/* 横屏左半屏上下滑动调节的柔和画面亮度滤镜（未手动调光或原生窗口亮度生效时零开销，严格跟随手机系统/自动亮度） */}
          {shouldApplySoftwareBrightnessDimmer({
            isWeb: Platform.OS === 'web',
            usingNativeBrightness,
            userAdjustedBrightness: brightnessUserAdjusted,
            brightness: screenBrightness,
          }) ? (
            <View
              pointerEvents="none"
              testID="drama-brightness-veil"
              style={[
                StyleSheet.absoluteFill,
                {
                  backgroundColor: '#000000',
                  opacity: computeSoftwareDimmerOpacity(screenBrightness),
                },
              ]}
            />
          ) : null}
          </FrostedBlurTarget>

          {!nativePipActive ? (
          <FrostedBlurTargetContext.Provider value={dramaBlurTargetRef}>
          {/* 2. 手势层（竖屏：上下滑切集、单击暂停、双击追剧；横屏/清屏：左右滑快进、左亮度右音量、双击左/中/右、长按倍速） */}
          <View
            {...stagePanResponder.panHandlers}
            testID="drama-stage-gesture-layer"
            style={StyleSheet.absoluteFill}
            accessibilityLabel={
              landscapeMode
                ? `${video.title} ${episodeBadge}，左右滑快进快退，左滑亮度右滑音量，双击快退暂停快进，长按倍速`
                : `${video.title} ${episodeBadge}，上下滑动切换剧集，单击暂停或播放`
            }
          />

          {/* 横屏手势实时冰玻反馈胶囊（进度拖拽 / 亮度 / 音量，清屏态同样清晰浮现） */}
          {landscapeGestureHud ? (
            <View
              pointerEvents="none"
              testID="drama-landscape-gesture-hud"
              style={[
                styles.landscapeHudWrap,
                { top: cleanMode ? Math.max(46, Math.round(stageHeight * 0.22)) : topInset + 56 },
              ]}
            >
              <View
                {...webCinemaGlassProps}
                style={[
                  styles.landscapeHudPill,
                  nativeGlassOverlayBg ? { backgroundColor: nativeGlassOverlayBg } : null,
                ]}
              >
                <FrostedGlassBackdrop
                  variant="cinema"
                  kind="pill"
                  borderRadius={20}
                  webStyleHandled
                  {...pillBackdropProps}
                />
                {landscapeGestureHud.kind === 'seek' ? (
                  <View style={[styles.landscapeHudSeekBox, styles.zAbove]}>
                    <View style={styles.landscapeHudSeekTop}>
                      <Text style={styles.landscapeHudDelta}>
                        {landscapeGestureHud.deltaSec >= 0
                          ? `+${landscapeGestureHud.deltaSec}s`
                          : `${landscapeGestureHud.deltaSec}s`}
                      </Text>
                      <Text style={styles.landscapeHudClock}>
                        {formatVideoTime(landscapeGestureHud.targetSec)}
                      </Text>
                      <Text style={styles.landscapeHudClockMuted}>
                        / {formatVideoTime(landscapeGestureHud.durationSec)}
                      </Text>
                    </View>
                    <View style={styles.landscapeHudBarTrack}>
                      <View
                        style={[
                          styles.landscapeHudBarFill,
                          {
                            width: `${Math.max(
                              0,
                              Math.min(
                                100,
                                (landscapeGestureHud.targetSec /
                                  Math.max(1, landscapeGestureHud.durationSec)) *
                                  100
                              )
                            ).toFixed(1)}%`,
                          },
                        ]}
                      />
                    </View>
                  </View>
                ) : (
                  <View style={[styles.landscapeHudMeterRow, styles.zAbove]}>
                    {landscapeGestureHud.kind === 'brightness' ? (
                      <SunBrightnessGlyph size={17} color="#FFD28E" />
                    ) : (
                      <VolumeGlyph
                        muted={landscapeGestureHud.muted}
                        size={17}
                        color="#FFFFFF"
                      />
                    )}
                    <View style={styles.landscapeHudMeterTrack}>
                      <View
                        style={[
                          styles.landscapeHudMeterFill,
                          landscapeGestureHud.kind === 'brightness' &&
                            styles.landscapeHudMeterFillWarm,
                          {
                            width: `${Math.round(
                              Math.max(0, Math.min(1, landscapeGestureHud.level)) * 100
                            )}%`,
                          },
                        ]}
                      />
                    </View>
                    <Text style={styles.landscapeHudPct}>
                      {Math.round(Math.max(0, Math.min(1, landscapeGestureHud.level)) * 100)}%
                    </Text>
                  </View>
                )}
              </View>
            </View>
          ) : null}

          {/* 横屏左/右双击快退快进弧形冰玻提示 */}
          {landscapeSkipBadge ? (
            <Animated.View
              pointerEvents="none"
              testID="drama-landscape-skip-badge"
              style={[
                styles.landscapeSkipWrap,
                landscapeSkipBadge.zone === 'left'
                  ? { left: Math.max(22, sideInset + 8) }
                  : { right: Math.max(22, sideInset + 8) },
                {
                  opacity: skipBadgeAnim,
                  transform: [{ scale: skipBadgeAnim }],
                },
              ]}
            >
              <View
                {...webCinemaGlassProps}
                style={[
                  styles.landscapeSkipPill,
                  nativeGlassOverlayBg ? { backgroundColor: nativeGlassOverlayBg } : null,
                ]}
              >
                <FrostedGlassBackdrop
                  variant="cinema"
                  kind="pill"
                  borderRadius={999}
                  webStyleHandled
                  {...pillBackdropProps}
                />
                <View style={[styles.landscapeSkipRow, styles.zAbove]}>
                  {landscapeSkipBadge.zone === 'left' ? (
                    <>
                      <SkipArrowsGlyph direction="left" size={16} color="#FFB199" />
                      <Text style={styles.landscapeSkipText}>
                        快退 {landscapeSkipBadge.totalSec}秒
                      </Text>
                    </>
                  ) : (
                    <>
                      <Text style={styles.landscapeSkipText}>
                        快进 {landscapeSkipBadge.totalSec}秒
                      </Text>
                      <SkipArrowsGlyph direction="right" size={16} color="#FFB199" />
                    </>
                  )}
                </View>
              </View>
            </Animated.View>
          ) : null}

          {/* 双击点赞浮现珊瑚红晶透爱心 */}
          {doubleTapHeart ? (
            <Animated.View
              pointerEvents="none"
              style={[
                styles.doubleTapHeartWrap,
                {
                  left: Math.max(44, Math.min(stageWidth - 44, doubleTapHeart.x)) - 44,
                  top: Math.max(88, Math.min(stageHeight - 88, doubleTapHeart.y)) - 44,
                  opacity: doubleTapHeartOpacity,
                  transform: [
                    { translateY: doubleTapHeartTranslateY },
                    { scale: doubleTapHeartScale },
                    { rotate: `${doubleTapHeart.rotate.toFixed(1)}deg` },
                  ],
                },
              ]}
            >
              <DramaHeartGlyph size={84} color="#FF5C58" filled />
            </Animated.View>
          ) : null}

          {/* 暂停居中晶透冰玻播放圆钮 */}
          {isPaused ? (
            <View pointerEvents="none" style={styles.centerPauseWrap}>
              <Animated.View
                {...webCinemaGlassProps}
                style={[
                  styles.centerPauseCircle,
                  nativeGlassOverlayBg ? { backgroundColor: nativeGlassOverlayBg } : null,
                  { opacity: pauseAnim, transform: [{ scale: pauseAnim }] },
                ]}
              >
                <FrostedGlassBackdrop
                  variant="cinema"
                  kind="orb"
                  borderRadius={36}
                  webStyleHandled
                  {...orbBackdropProps}
                />
                <View style={styles.zAbove}>
                  <PlayGlyph size={34} color="rgba(255,255,255,0.94)" />
                </View>
              </Animated.View>
            </View>
          ) : null}

          {/* 滑动方向提示气泡 */}
          {swipeHint ? (
            <View pointerEvents="none" style={[styles.swipeHintPill, { top: topInset + 56 }]}>
              <FrostedGlassBackdrop
                variant="cinema"
                kind="pill"
                borderRadius={999}
                webStyleHandled
                {...pillBackdropProps}
              />
              <Text style={[styles.swipeHintText, styles.zAbove]}>{swipeHint}</Text>
            </View>
          ) : null}

          {/* 方案 A · 极简烟透流动倍速微标（长按倍速 / 点选切速统一，自动避让顶栏零遮挡） */}
          <VideoSpeedMicroBadge
            rate={boostRate ?? transientSpeedRate}
            top={cleanMode ? topInset + 12 : topInset + 54}
            showTierDots={boostRate !== null}
            testID="drama-speed-micro-badge"
          />

          {/* 轻提示 Toast */}
          {toastText && !swipeHint && !landscapeGestureHud ? (
            <Animated.View
              pointerEvents="none"
              style={[
                styles.toastPill,
                {
                  top: topInset + 54,
                  opacity: toastAnim,
                  transform: [{ translateY: toastTranslateY }, { scale: toastScale }],
                },
              ]}
            >
              <FrostedGlassBackdrop
                variant="cinema"
                kind="pill"
                borderRadius={999}
                webStyleHandled
                {...pillBackdropProps}
              />
              <Text style={[styles.toastText, styles.zAbove]}>{toastText}</Text>
            </Animated.View>
          ) : null}

          {/* 3. 上下柔暗角（随清屏丝滑淡出，保证画面白字清晰可读又不压暗画面中央） */}
          <Animated.View
            pointerEvents="none"
            style={[StyleSheet.absoluteFill, { opacity: chromeAnim }]}
          >
            <LinearGradient
              pointerEvents="none"
              colors={['rgba(0,0,0,0.38)', 'rgba(0,0,0,0.10)', 'rgba(0,0,0,0)']}
              style={[styles.topGradient, { height: topInset + (landscapeMode ? 58 : 56) }]}
            />
            <LinearGradient
              pointerEvents="none"
              colors={['rgba(0,0,0,0)', 'rgba(0,0,0,0.34)', 'rgba(0,0,0,0.82)']}
              style={[
                styles.bottomGradient,
                {
                  height:
                    bottomInset + (landscapeMode ? 132 : synopsisExpanded ? 318 : 244),
                },
              ]}
            />
          </Animated.View>

          {/* 4. 顶部晶透冰玻悬浮导航栏（竖屏采用方案 B+ 极简微标 + 右上双功能胶囊；横屏保留完整剧名） */}
          <Animated.View
            pointerEvents={cleanMode ? 'none' : 'box-none'}
            accessibilityElementsHidden={cleanMode}
            importantForAccessibility={cleanMode ? 'no-hide-descendants' : 'auto'}
            style={[
              styles.topBar,
              {
                paddingTop: topInset + 4,
                paddingHorizontal: Math.max(12, sideInset),
                opacity: Animated.multiply(chromeAnim, enterTopAnim),
                transform: [{ translateY: Animated.add(topBarTranslateY, enterTopTranslateY) }],
              },
            ]}
          >
            <Pressable
              {...webCinemaGlassProps}
              onPress={landscapeMode ? () => setLandscapeMode(false) : onClose}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel={landscapeMode ? '退出横屏观看' : '返回短剧列表'}
              style={({ pressed }) => [
                styles.topCircleBtn,
                nativeGlassOverlayBg ? { backgroundColor: nativeGlassOverlayBg } : null,
                pressed && styles.pressed,
              ]}
            >
              <FrostedGlassBackdrop
                variant="cinema"
                kind="pill"
                borderRadius={18}
                webStyleHandled
                {...pillBackdropProps}
              />
              <View style={styles.zAbove}>
                <BackIcon size={20} color="#FFFFFF" />
              </View>
            </Pressable>

            {landscapeMode ? (
              <>
                <Pressable
                  {...webCinemaGlassProps}
                  onPress={handleOpenEpisodesDrawer}
                  hitSlop={resolveTouchHitSlop(36)}
                  accessibilityRole="button"
                  accessibilityLabel={`打开选集，当前 ${episodeBadge}`}
                  style={({ pressed }) => [
                    styles.topTitlePill,
                    nativeGlassOverlayBg ? { backgroundColor: nativeGlassOverlayBg } : null,
                    pressed && styles.pressed,
                  ]}
                >
                  <FrostedGlassBackdrop
                    variant="cinema"
                    kind="pill"
                    borderRadius={18}
                    webStyleHandled
                    {...pillBackdropProps}
                  />
                  <Text numberOfLines={1} style={[styles.topTitleText, styles.zAbove]}>
                    {video.title}
                  </Text>
                  <View style={[styles.topTitleDivider, styles.zAbove]} />
                  <Text numberOfLines={1} style={[styles.topEpisodeText, styles.zAbove]}>
                    {episodeBadge}
                  </Text>
                  <View style={styles.zAbove}>
                    <ChevronIcon size={12} color="rgba(255,255,255,0.86)" />
                  </View>
                </Pressable>
                <View style={styles.topFlexSpacer} pointerEvents="none" />
              </>
            ) : (
              <>
                <Pressable
                  {...webCinemaGlassProps}
                  testID="drama-top-ep-badge"
                  onPress={handleOpenEpisodesDrawer}
                  hitSlop={resolveTouchHitSlop(34)}
                  accessibilityRole="button"
                  accessibilityLabel={`打开选集，当前 ${compactTopBadge}`}
                  style={({ pressed }) => [
                    styles.topCompactBadge,
                    nativeGlassOverlayBg ? { backgroundColor: nativeGlassOverlayBg } : null,
                    pressed && styles.pressed,
                  ]}
                >
                  <FrostedGlassBackdrop
                    variant="cinema"
                    kind="pill"
                    borderRadius={17}
                    webStyleHandled
                    {...pillBackdropProps}
                  />
                  <Text numberOfLines={1} style={[styles.topCompactBadgeText, styles.zAbove]}>
                    {compactTopBadge}
                  </Text>
                  <View style={styles.zAbove}>
                    <ChevronIcon size={11} color="rgba(255,255,255,0.8)" />
                  </View>
                </Pressable>
                <View style={styles.topFlexSpacer} pointerEvents="none" />
              </>
            )}

            <View style={styles.topRightActions}>
              {landscapeMode ? (
                <Pressable
                  {...webCinemaGlassProps}
                  onPress={handleCycleRate}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={`切换倍速，当前 ${formatDramaRateLabel(playbackRate)}`}
                  style={({ pressed }) => [
                    styles.topLinePill,
                    nativeGlassOverlayBg ? { backgroundColor: nativeGlassOverlayBg } : null,
                    pressed && styles.pressed,
                  ]}
                >
                  <FrostedGlassBackdrop
                    variant="cinema"
                    kind="pill"
                    borderRadius={18}
                    webStyleHandled
                    {...pillBackdropProps}
                  />
                  <Text style={[styles.topLineText, styles.zAbove]}>
                    {formatDramaRateLabel(playbackRate)}
                  </Text>
                </Pressable>
              ) : null}
              {availableLines.length > 1 ? (
                <Pressable
                  {...webCinemaGlassProps}
                  onPress={handleCycleLine}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel="切换播放线路"
                  style={({ pressed }) => [
                    styles.topLinePill,
                    nativeGlassOverlayBg ? { backgroundColor: nativeGlassOverlayBg } : null,
                    pressed && styles.pressed,
                  ]}
                >
                  <FrostedGlassBackdrop
                    variant="cinema"
                    kind="pill"
                    borderRadius={18}
                    webStyleHandled
                    {...pillBackdropProps}
                  />
                  <Text style={[styles.topLineText, styles.zAbove]}>换线</Text>
                </Pressable>
              ) : null}

              {landscapeMode ? (
                <>
                  <Pressable
                    {...webCinemaGlassProps}
                    testID="drama-action-landscape"
                    onPress={toggleLandscapeMode}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel="退出横屏模式"
                    style={({ pressed }) => [
                      styles.topCircleBtn,
                      styles.topCircleBtnActive,
                      pressed && styles.pressed,
                    ]}
                  >
                    <View style={styles.zAbove}>
                      <LandscapeToggleGlyph active size={17} color="#FFFFFF" />
                    </View>
                  </Pressable>
                  <Pressable
                    {...webCinemaGlassProps}
                    testID="drama-action-mute"
                    onPress={() => displayControls?.toggleMute()}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel={displayControls?.muted ? '取消静音' : '静音'}
                    style={({ pressed }) => [
                      styles.topCircleBtn,
                      nativeGlassOverlayBg ? { backgroundColor: nativeGlassOverlayBg } : null,
                      pressed && styles.pressed,
                    ]}
                  >
                    <FrostedGlassBackdrop
                      variant="cinema"
                      kind="pill"
                      borderRadius={18}
                      webStyleHandled
                      {...pillBackdropProps}
                    />
                    <View style={styles.zAbove}>
                      <VolumeGlyph muted={Boolean(displayControls?.muted)} size={17} color="#FFFFFF" />
                    </View>
                  </Pressable>
                </>
              ) : (
                <View
                  {...webCinemaGlassProps}
                  style={[
                    styles.topUtilityCapsule,
                    nativeGlassOverlayBg ? { backgroundColor: nativeGlassOverlayBg } : null,
                  ]}
                >
                  <FrostedGlassBackdrop
                    variant="cinema"
                    kind="pill"
                    borderRadius={18}
                    webStyleHandled
                    {...pillBackdropProps}
                  />
                  <Pressable
                    testID="drama-action-landscape"
                    onPress={toggleLandscapeMode}
                    hitSlop={6}
                    accessibilityRole="button"
                    accessibilityLabel="切换横屏观看"
                    style={({ pressed }) => [
                      styles.topCapsuleBtn,
                      styles.zAbove,
                      pressed && styles.pressed,
                    ]}
                  >
                    <LandscapeToggleGlyph active={false} size={16} color="#FFFFFF" />
                  </Pressable>
                  <View style={[styles.topCapsuleDivider, styles.zAbove]} />
                  <Pressable
                    testID="drama-action-mute"
                    onPress={() => displayControls?.toggleMute()}
                    hitSlop={6}
                    accessibilityRole="button"
                    accessibilityLabel={displayControls?.muted ? '取消静音' : '静音'}
                    style={({ pressed }) => [
                      styles.topCapsuleBtn,
                      styles.zAbove,
                      pressed && styles.pressed,
                    ]}
                  >
                    <VolumeGlyph muted={Boolean(displayControls?.muted)} size={16} color="#FFFFFF" />
                  </Pressable>
                </View>
              )}
            </View>
          </Animated.View>

          {/* 5. 方案 B+ 右侧 4 颗晶透冰玻操作球（追剧 / 选集 / 等宽倍速 / 清屏） */}
          {!landscapeMode ? (
            <Animated.View
              pointerEvents={cleanMode ? 'none' : 'box-none'}
              accessibilityElementsHidden={cleanMode}
              importantForAccessibility={cleanMode ? 'no-hide-descendants' : 'auto'}
              style={[
                styles.rightRail,
                {
                  bottom: bottomInset + 52,
                  opacity: chromeAnim,
                  transform: [{ translateX: rightRailTranslateX }],
                },
              ]}
            >
              <Animated.View
                style={{
                  opacity: railOrbAnims[0],
                  transform: [
                    {
                      translateX: railOrbAnims[0]!.interpolate({
                        inputRange: [0, 1],
                        outputRange: [reduceMotion ? 0 : 20, 0],
                      }),
                    },
                    {
                      scale: railOrbAnims[0]!.interpolate({
                        inputRange: [0, 1],
                        outputRange: [reduceMotion ? 1 : 0.86, 1],
                      }),
                    },
                  ],
                }}
              >
                <Pressable
                  testID="drama-action-favorite"
                  onPress={handleToggleFavorite}
                  accessibilityRole="button"
                  accessibilityLabel={favorited ? '取消追剧' : '追剧收藏'}
                  style={({ pressed }) => [styles.railItem, pressed && styles.pressed]}
                >
                  <View style={styles.railOrbHaloWrap}>
                    <Animated.View
                      pointerEvents="none"
                      style={[
                        styles.favShockwaveRing,
                        {
                          opacity: favRingOpacity,
                          transform: [{ scale: favRingScale }],
                        },
                      ]}
                    />
                    <Animated.View
                      {...webCinemaGlassProps}
                      style={[
                        styles.railIconBox,
                        nativeGlassOverlayBg && !favorited ? { backgroundColor: nativeGlassOverlayBg } : null,
                        favorited && styles.railIconBoxFav,
                        { transform: [{ scale: favScale }] },
                      ]}
                    >
                      {!favorited ? (
                        <FrostedGlassBackdrop
                          variant="cinema"
                          kind="orb"
                          borderRadius={22}
                          webStyleHandled
                          {...orbBackdropProps}
                        />
                      ) : null}
                      <View style={styles.zAbove}>
                        <DramaHeartGlyph
                          size={23}
                          color={favorited ? '#FF6B6B' : '#FFFFFF'}
                          filled={favorited}
                        />
                      </View>
                    </Animated.View>
                  </View>
                  <Text style={[styles.railLabel, favorited && styles.railLabelFav]}>
                    {favorited ? '已追' : '追剧'}
                  </Text>
                </Pressable>
              </Animated.View>

              <Animated.View
                style={{
                  opacity: railOrbAnims[1],
                  transform: [
                    {
                      translateX: railOrbAnims[1]!.interpolate({
                        inputRange: [0, 1],
                        outputRange: [reduceMotion ? 0 : 20, 0],
                      }),
                    },
                    {
                      scale: railOrbAnims[1]!.interpolate({
                        inputRange: [0, 1],
                        outputRange: [reduceMotion ? 1 : 0.86, 1],
                      }),
                    },
                  ],
                }}
              >
                <Pressable
                  testID="drama-action-episodes"
                  onPress={handleOpenEpisodesDrawer}
                  accessibilityRole="button"
                  accessibilityLabel={`打开选集抽屉，共 ${episodeCount} 集`}
                  style={({ pressed }) => [styles.railItem, pressed && styles.pressed]}
                >
                  <Animated.View
                    {...webCinemaGlassProps}
                    style={[
                      styles.railIconBox,
                      nativeGlassOverlayBg ? { backgroundColor: nativeGlassOverlayBg } : null,
                      { transform: [{ scale: epPopAnim }] },
                    ]}
                  >
                    <FrostedGlassBackdrop
                      variant="cinema"
                      kind="orb"
                      borderRadius={22}
                      webStyleHandled
                      {...orbBackdropProps}
                    />
                    <View style={styles.zAbove}>
                      <GridEpisodesGlyph size={22} color="#FFFFFF" />
                    </View>
                  </Animated.View>
                  <Text style={styles.railLabel}>
                    {episodeCount > 1 ? `${episodeCount}集` : '选集'}
                  </Text>
                </Pressable>
              </Animated.View>

              <Animated.View
                style={{
                  opacity: railOrbAnims[2],
                  transform: [
                    {
                      translateX: railOrbAnims[2]!.interpolate({
                        inputRange: [0, 1],
                        outputRange: [reduceMotion ? 0 : 20, 0],
                      }),
                    },
                    {
                      scale: railOrbAnims[2]!.interpolate({
                        inputRange: [0, 1],
                        outputRange: [reduceMotion ? 1 : 0.86, 1],
                      }),
                    },
                  ],
                }}
              >
                <Pressable
                  testID="drama-action-speed"
                  onPress={handleCycleRate}
                  accessibilityRole="button"
                  accessibilityLabel={`切换倍速，当前 ${formatDramaRateLabel(effectiveRate)}`}
                  style={({ pressed }) => [styles.railItem, pressed && styles.pressed]}
                >
                  <Animated.View
                    {...webCinemaGlassProps}
                    style={[
                      styles.railIconBox,
                      nativeGlassOverlayBg && !isRateBoosted ? { backgroundColor: nativeGlassOverlayBg } : null,
                      isRateBoosted && styles.railIconBoxRateActive,
                      { transform: [{ scale: ratePopAnim }] },
                    ]}
                  >
                    {!isRateBoosted ? (
                      <FrostedGlassBackdrop
                        variant="cinema"
                        kind="orb"
                        borderRadius={22}
                        webStyleHandled
                        {...orbBackdropProps}
                      />
                    ) : null}
                    <Text
                      style={[
                        styles.railRateMonoText,
                        isRateBoosted && styles.railRateMonoTextActive,
                        styles.zAbove,
                      ]}
                    >
                      {formatDramaRateLabel(effectiveRate)}
                    </Text>
                  </Animated.View>
                  <Text style={[styles.railLabel, isRateBoosted && styles.railLabelRateActive]}>
                    倍速
                  </Text>
                </Pressable>
              </Animated.View>

              <Animated.View
                style={{
                  opacity: railOrbAnims[3],
                  transform: [
                    {
                      translateX: railOrbAnims[3]!.interpolate({
                        inputRange: [0, 1],
                        outputRange: [reduceMotion ? 0 : 20, 0],
                      }),
                    },
                    {
                      scale: railOrbAnims[3]!.interpolate({
                        inputRange: [0, 1],
                        outputRange: [reduceMotion ? 1 : 0.86, 1],
                      }),
                    },
                  ],
                }}
              >
                <Pressable
                  testID="drama-action-clean"
                  onPress={() => setCleanMode(true)}
                  accessibilityRole="button"
                  accessibilityLabel="清屏沉浸观看"
                  style={({ pressed }) => [styles.railItem, pressed && styles.pressed]}
                >
                  <View
                    {...webCinemaGlassProps}
                    style={[
                      styles.railIconBox,
                      nativeGlassOverlayBg ? { backgroundColor: nativeGlassOverlayBg } : null,
                    ]}
                  >
                    <FrostedGlassBackdrop
                      variant="cinema"
                      kind="orb"
                      borderRadius={22}
                      webStyleHandled
                      {...orbBackdropProps}
                    />
                    <View style={styles.zAbove}>
                      <CleanScreenGlyph size={20} color="#FFFFFF" />
                    </View>
                  </View>
                  <Text style={styles.railLabel}>清屏</Text>
                </Pressable>
              </Animated.View>
            </Animated.View>
          ) : null}

          <Animated.View
            pointerEvents={cleanMode ? 'auto' : 'none'}
            accessibilityElementsHidden={!cleanMode}
            importantForAccessibility={cleanMode ? 'auto' : 'no-hide-descendants'}
            style={[
              styles.exitCleanWrap,
              {
                right: Math.max(14, sideInset),
                bottom: bottomInset + 22,
                opacity: exitCleanOpacity,
                transform: [{ translateX: exitCleanTranslateX }],
              },
            ]}
          >
            <Pressable
              {...webCinemaGlassProps}
              testID="drama-exit-clean-btn"
              onPress={() => setCleanMode(false)}
              accessibilityRole="button"
              accessibilityLabel="退出清屏"
              style={({ pressed }) => [
                styles.exitCleanPill,
                nativeGlassOverlayBg ? { backgroundColor: nativeGlassOverlayBg } : null,
                pressed && styles.pressed,
              ]}
            >
              <FrostedGlassBackdrop
                variant="cinema"
                kind="pill"
                borderRadius={999}
                webStyleHandled
                {...pillBackdropProps}
              />
              <Text style={[styles.exitCleanText, styles.zAbove]}>退出清屏</Text>
            </Pressable>
          </Animated.View>

          {/* 6. 方案 B+ 极致纯净底部信息层（零冗余底部胶囊条）+ 贴底超细呼吸进度条 */}
          <Animated.View
            pointerEvents={cleanMode ? 'none' : 'box-none'}
            accessibilityElementsHidden={cleanMode}
            importantForAccessibility={cleanMode ? 'no-hide-descendants' : 'auto'}
            style={[
              styles.bottomOverlay,
              {
                paddingBottom: landscapeMode ? bottomInset + 6 : bottomInset + 2,
                paddingHorizontal: Math.max(14, sideInset),
                opacity: Animated.multiply(chromeAnim, enterBottomAnim),
                transform: [{ translateY: Animated.add(bottomBarTranslateY, enterBottomTranslateY) }],
              },
            ]}
          >
            {!landscapeMode && isLandscapeVideo ? (
              <View style={styles.landscapePromptRow}>
                <Pressable
                  {...webCinemaGlassProps}
                  testID="drama-landscape-watch-pill"
                  onPress={toggleLandscapeMode}
                  accessibilityRole="button"
                  accessibilityLabel="全屏横屏观看"
                  style={({ pressed }) => [
                    styles.landscapeWatchPill,
                    nativeGlassOverlayBg ? { backgroundColor: nativeGlassOverlayBg } : null,
                    pressed && styles.pressed,
                  ]}
                >
                  <FrostedGlassBackdrop
                    variant="cinema"
                    kind="pill"
                    borderRadius={999}
                    webStyleHandled
                    {...pillBackdropProps}
                  />
                  <View style={styles.zAbove}>
                    <LandscapeToggleGlyph size={14} color="#FFFFFF" />
                  </View>
                  <Text style={[styles.landscapeWatchText, styles.zAbove]}>全屏横屏观看</Text>
                </Pressable>
              </View>
            ) : null}

            {!landscapeMode ? (
              <View style={styles.bottomInfoBox}>
                <View style={styles.metaRow}>
                  {bottomMeta.tag ? (
                    <View style={styles.metaCategoryBadge}>
                      <Text numberOfLines={1} style={styles.metaCategoryText}>
                        {bottomMeta.tag}
                      </Text>
                    </View>
                  ) : null}
                  {bottomMeta.subline ? (
                    <Text numberOfLines={1} style={styles.metaSublineText}>
                      {bottomMeta.subline}
                    </Text>
                  ) : null}
                  <Pressable
                    testID="drama-info-pill"
                    onPress={() => setDrawer('info')}
                    hitSlop={10}
                    accessibilityRole="button"
                    accessibilityLabel="查看剧情详情与画面设置"
                    style={({ pressed }) => [styles.metaDetailTrigger, pressed && styles.pressed]}
                  >
                    <Text style={styles.metaDetailText}>详情</Text>
                    <ChevronIcon size={10} color="rgba(255,255,255,0.72)" />
                  </Pressable>
                </View>

                <Text numberOfLines={1} style={styles.dramaTitle}>
                  {video.title}
                </Text>

                <Pressable
                  testID="drama-synopsis-toggle"
                  onPress={() => {
                    if (synopsisExpandable) {
                      setSynopsisExpanded((prev) => !prev);
                    } else {
                      setDrawer('info');
                    }
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={
                    synopsisExpandable
                      ? synopsisExpanded
                        ? '收起剧情简介'
                        : '展开剧情简介'
                      : '查看剧情详情'
                  }
                  style={({ pressed }) => [styles.synopsisPressable, pressed && styles.synopsisPressed]}
                >
                  <Text
                    numberOfLines={synopsisExpanded ? 6 : 2}
                    style={styles.dramaSynopsis}
                  >
                    {synopsisText}
                  </Text>
                  {synopsisExpandable ? (
                    <Text style={styles.synopsisExpandHint}>
                      {synopsisExpanded ? '收起简介' : '轻点展开'}
                    </Text>
                  ) : null}
                </Pressable>
              </View>
            ) : null}

            <DramaScrubberBar
              ref={scrubberRef}
              onSeek={handleSeek}
              rotated={rotateCanvas}
              reduceMotion={reduceMotion}
            />

            {/* 横屏模式下保留底部快捷控台（因右侧操作栏在横屏态隐藏） */}
            {landscapeMode ? (
              <View
                {...webCinemaDockProps}
                style={[
                  styles.quickStrip,
                  nativeGlassOverlayBg ? { backgroundColor: nativeGlassOverlayBg } : null,
                ]}
              >
                <FrostedGlassBackdrop
                  variant="cinema"
                  kind="dock"
                  borderRadius={18}
                  webStyleHandled
                  {...dockBackdropProps}
                />
                <Pressable
                  {...webCinemaGlassProps}
                  onPress={() => displayControls?.togglePlayback()}
                  accessibilityRole="button"
                  accessibilityLabel={isPaused ? '继续播放' : '暂停播放'}
                  style={({ pressed }) => [
                    styles.landscapePlayBtn,
                    styles.zAbove,
                    nativeGlassOverlayBg ? { backgroundColor: nativeGlassOverlayBg } : null,
                    pressed && styles.pressed,
                  ]}
                >
                  <FrostedGlassBackdrop
                    variant="cinema"
                    kind="pill"
                    borderRadius={17}
                    webStyleHandled
                    {...pillBackdropProps}
                  />
                  <View style={styles.zAbove}>
                    {isPaused ? (
                      <PlayGlyph size={14} color="#FFFFFF" />
                    ) : (
                      <MiniPauseGlyph size={14} color="#FFFFFF" />
                    )}
                  </View>
                </Pressable>

                <Pressable
                  testID="drama-bottom-episodes-btn"
                  onPress={handleOpenEpisodesDrawer}
                  accessibilityRole="button"
                  accessibilityLabel={`选集，当前 ${episodeBadge}`}
                  style={({ pressed }) => [styles.quickEpisodesBtn, styles.zAbove, pressed && styles.pressed]}
                >
                  <GridEpisodesGlyph size={14} color="rgba(255,255,255,0.92)" />
                  <Text numberOfLines={1} style={styles.quickEpisodesText}>
                    选集 · {episodeBadge}
                  </Text>
                  <ChevronIcon size={12} color="rgba(255,255,255,0.78)" />
                </Pressable>

                <View style={[styles.quickNavRow, styles.zAbove]}>
                  <Pressable
                    testID="drama-landscape-clean-btn"
                    onPress={enterCleanMode}
                    accessibilityRole="button"
                    accessibilityLabel="清屏沉浸观看"
                    style={({ pressed }) => [styles.quickNavPill, pressed && styles.pressed]}
                  >
                    <Text style={styles.quickNavText}>清屏</Text>
                  </Pressable>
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
            ) : null}
          </Animated.View>

          {/* 7. 红果风格半屏晶透冰玻选集抽屉 */}
          {drawer === 'episodes' ? (
            <View style={styles.drawerOverlay}>
              <Pressable
                style={StyleSheet.absoluteFill}
                accessibilityRole="button"
                accessibilityLabel="关闭选集抽屉"
                onPress={() => setDrawer(null)}
              />
              <Animated.View
                testID="drama-episode-drawer"
                style={[
                  styles.drawerSheet,
                  nativeGlassOverlayBg ? { backgroundColor: nativeGlassOverlayBg } : null,
                  {
                    maxHeight: Math.round(stageHeight * (landscapeMode ? 0.84 : 0.66)),
                    paddingBottom: bottomInset + 14,
                    opacity: drawerAnim,
                    transform: [{ translateY: drawerSheetTranslateY }],
                  },
                  landscapeMode && styles.drawerSheetLandscape,
                ]}
              >
                <FrostedGlassBackdrop
                  variant="cinema"
                  kind="pane"
                  borderTopLeftRadius={24}
                  borderTopRightRadius={24}
                  webStyleHandled
                  {...paneBackdropProps}
                />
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
                    const isWideTile = label.length >= 3 || !/^\d+$/.test(label);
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
              </Animated.View>
            </View>
          ) : null}

          {/* 8. 简介与播放设置半屏晶透冰玻抽屉 */}
          {drawer === 'info' ? (
            <View style={styles.drawerOverlay}>
              <Pressable
                style={StyleSheet.absoluteFill}
                accessibilityRole="button"
                accessibilityLabel="关闭简介抽屉"
                onPress={() => setDrawer(null)}
              />
              <Animated.View
                testID="drama-info-drawer"
                style={[
                  styles.drawerSheet,
                  nativeGlassOverlayBg ? { backgroundColor: nativeGlassOverlayBg } : null,
                  {
                    maxHeight: Math.round(stageHeight * 0.62),
                    paddingBottom: bottomInset + 16,
                    opacity: drawerAnim,
                    transform: [{ translateY: drawerSheetTranslateY }],
                  },
                ]}
              >
                <FrostedGlassBackdrop
                  variant="cinema"
                  kind="pane"
                  borderTopLeftRadius={24}
                  borderTopRightRadius={24}
                  webStyleHandled
                  {...paneBackdropProps}
                />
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

                  {handleToggleDramaPip ? (
                    <View style={styles.infoSettingRow}>
                      <Text style={styles.infoSettingLabel}>画中画悬浮窗</Text>
                      <Pressable
                        onPress={handleToggleDramaPip}
                        accessibilityRole="button"
                        accessibilityLabel="开启画中画"
                        style={styles.infoOptionBtn}
                      >
                        <Text style={styles.infoOptionText}>
                          {displayControls?.pictureInPictureActive ? '退出小窗' : '开启小窗'}
                        </Text>
                      </Pressable>
                    </View>
                  ) : null}

                  {Platform.OS !== 'web' ? (
                    <View style={styles.infoSettingRow}>
                      <Text style={styles.infoSettingLabel}>切后台自动画中画</Text>
                      <Pressable
                        onPress={() => {
                          setAutoPipOnBackground((prev) => {
                            const next = !prev;
                            showToast(next ? '已开启：切后台自动画中画' : '已关闭切后台自动画中画');
                            return next;
                          });
                        }}
                        accessibilityRole="switch"
                        accessibilityState={{ checked: autoPipOnBackground }}
                        style={[styles.infoOptionBtn, autoPipOnBackground && styles.infoOptionBtnActive]}
                      >
                        {autoPipOnBackground ? (
                          <CheckIcon size={12} color="#FFFFFF" strokeWidth={2.5} />
                        ) : null}
                        <Text
                          style={[
                            styles.infoOptionText,
                            autoPipOnBackground && styles.infoOptionTextActive,
                          ]}
                        >
                          {autoPipOnBackground ? '已开启' : '已关闭'}
                        </Text>
                      </Pressable>
                    </View>
                  ) : null}

                  {sourceName ? (
                    <Text style={styles.infoSourceHint}>来源：{sourceName}</Text>
                  ) : null}
                </ScrollView>
              </Animated.View>
            </View>
          ) : null}
          </FrostedBlurTargetContext.Provider>
          ) : null}
        </View>
        {!nativePipActive ? <DesktopFloatingTitlebar dark overlay /> : null}
      </View>
    </RootOverlayPortal>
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
  ambientStagePoster: {
    opacity: 0.36,
    transform: [{ scale: 1.12 }],
    ...(Platform.OS === 'web'
      ? ({
          filter: 'blur(36px) saturate(155%) brightness(0.56)',
        } as unknown as Record<string, unknown>)
      : null),
  },
  doubleTapHeartWrap: {
    position: 'absolute',
    width: 88,
    height: 88,
    alignItems: 'center',
    justifyContent: 'center',
    ...(Platform.OS === 'web'
      ? ({
          filter: 'drop-shadow(0 8px 20px rgba(255, 76, 86, 0.55))',
        } as unknown as Record<string, unknown>)
      : null),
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
  zAbove: {
    zIndex: 1,
  },
  pressed: {
    opacity: 0.76,
    transform: [{ scale: 0.94 }],
  },
  centerPauseWrap: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerPauseCircle: {
    position: 'relative',
    overflow: 'hidden',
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
    overflow: 'hidden',
    ...getCinemaGlassStyle('pill'),
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 999,
  },
  swipeHintText: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '600',
  },
  toastPill: {
    position: 'absolute',
    alignSelf: 'center',
    maxWidth: '88%',
    overflow: 'hidden',
    ...getCinemaGlassStyle('pill'),
    paddingHorizontal: 13,
    paddingVertical: 5,
    borderRadius: 999,
  },
  toastText: {
    color: '#F5F7F6',
    fontSize: 12,
    fontWeight: '600',
    textAlign: 'center',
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
    position: 'relative',
    overflow: 'hidden',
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
    position: 'relative',
    overflow: 'hidden',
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
    position: 'relative',
    overflow: 'hidden',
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
  topCompactBadge: {
    position: 'relative',
    overflow: 'hidden',
    maxWidth: '54%',
    minHeight: 34,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 17,
    ...getCinemaGlassStyle('pill'),
  },
  topCompactBadgeText: {
    flexShrink: 1,
    color: 'rgba(255,255,255,0.94)',
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.2,
  },
  topFlexSpacer: {
    flex: 1,
  },
  topUtilityCapsule: {
    position: 'relative',
    overflow: 'hidden',
    height: 36,
    borderRadius: 18,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 3,
    ...getCinemaGlassStyle('pill'),
  },
  topCapsuleBtn: {
    width: 34,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topCapsuleDivider: {
    width: 1,
    height: 13,
    backgroundColor: 'rgba(255,255,255,0.22)',
  },
  topTitlePill: {
    position: 'relative',
    overflow: 'hidden',
    flexShrink: 1,
    maxWidth: '62%',
    minWidth: 0,
    minHeight: 36,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 13,
    paddingVertical: 6,
    borderRadius: 18,
    ...getCinemaGlassStyle('pill'),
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
    position: 'relative',
    overflow: 'hidden',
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
    gap: 15,
  },
  railItem: {
    alignItems: 'center',
    gap: 4,
    minWidth: 48,
  },
  railOrbHaloWrap: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  favShockwaveRing: {
    position: 'absolute',
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 2,
    borderColor: '#FF756B',
  },
  railIconBox: {
    position: 'relative',
    overflow: 'hidden',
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
  railIconBoxRateActive: {
    backgroundColor: AMBER_SOFT,
    borderColor: AMBER_BORDER,
  },
  railRateMonoText: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '800',
    letterSpacing: -0.2,
    fontVariant: ['tabular-nums'],
  },
  railRateMonoTextActive: {
    color: '#FFD28E',
  },
  railLabel: {
    color: 'rgba(255,255,255,0.92)',
    fontSize: 11.5,
    fontWeight: '600',
    textShadowColor: 'rgba(0,0,0,0.75)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  railLabelFav: {
    color: '#FFB3A4',
  },
  railLabelRateActive: {
    color: '#FFD28E',
  },
  exitCleanWrap: {
    position: 'absolute',
    right: 14,
  },
  exitCleanPill: {
    position: 'relative',
    overflow: 'hidden',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    ...getCinemaGlassStyle('pill'),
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
    paddingHorizontal: 14,
    gap: 4,
  },
  bottomInfoBox: {
    maxWidth: '79%',
    gap: 4,
    marginBottom: 2,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  metaCategoryBadge: {
    backgroundColor: 'rgba(255, 118, 84, 0.24)',
    borderWidth: 0.75,
    borderColor: 'rgba(255, 168, 138, 0.44)',
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
    flexShrink: 0,
  },
  metaCategoryText: {
    color: '#FFD5C2',
    fontSize: 10.5,
    fontWeight: '700',
    letterSpacing: 0.2,
  },
  metaSublineText: {
    flexShrink: 1,
    color: 'rgba(255,255,255,0.74)',
    fontSize: 11.5,
    fontWeight: '500',
    textShadowColor: 'rgba(0,0,0,0.75)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  metaDetailTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: 'rgba(0,0,0,0.34)',
    borderWidth: 0.75,
    borderColor: 'rgba(255,255,255,0.22)',
    flexShrink: 0,
  },
  metaDetailText: {
    color: 'rgba(255,255,255,0.84)',
    fontSize: 10.5,
    fontWeight: '600',
  },
  dramaTitle: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '800',
    letterSpacing: 0.1,
    textShadowColor: 'rgba(0,0,0,0.82)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 5,
  },
  synopsisPressable: {
    gap: 2,
  },
  synopsisPressed: {
    opacity: 0.82,
  },
  dramaSynopsis: {
    color: 'rgba(255,255,255,0.82)',
    fontSize: 12.5,
    lineHeight: 17.5,
    textShadowColor: 'rgba(0,0,0,0.8)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  synopsisExpandHint: {
    color: 'rgba(255, 206, 186, 0.88)',
    fontSize: 11,
    fontWeight: '600',
    textShadowColor: 'rgba(0,0,0,0.72)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 2,
  },
  scrubberWrap: {
    position: 'relative',
    paddingTop: 2,
  },
  scrubberTimeBubble: {
    position: 'absolute',
    bottom: 28,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    ...getCinemaGlassStyle('pill'),
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 999,
  },
  scrubberBubbleDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: ACCENT,
  },
  scrubberTimeCurrent: {
    color: '#FFFFFF',
    fontSize: 13.5,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  scrubberTimeSep: {
    color: 'rgba(255,255,255,0.45)',
    fontSize: 12,
  },
  scrubberTimeTotal: {
    color: 'rgba(255,255,255,0.78)',
    fontSize: 13,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  scrubberHitArea: {
    height: 24,
    justifyContent: 'center',
  },
  scrubberTrack: {
    height: 2.5,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.26)',
    position: 'relative',
    justifyContent: 'center',
  },
  scrubberTrackActive: {
    height: 6,
    borderRadius: 3,
    backgroundColor: 'rgba(255,255,255,0.34)',
  },
  scrubberFill: {
    height: '100%',
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.92)',
  },
  scrubberFillActive: {
    borderRadius: 3,
    backgroundColor: ACCENT,
  },
  scrubberThumb: {
    position: 'absolute',
    borderRadius: 999,
    backgroundColor: '#FFFFFF',
  },
  scrubberThumbIdle: {
    width: 7,
    height: 7,
    marginLeft: -3.5,
    opacity: 0.88,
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
    position: 'relative',
    overflow: 'hidden',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    ...getCinemaGlassStyle('dock'),
    borderRadius: 18,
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
    opacity: 0.48,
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
    position: 'relative',
    overflow: 'hidden',
    backgroundColor: 'rgba(14, 20, 26, 0.84)',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderColor: 'rgba(255,255,255,0.26)',
    paddingTop: 12,
    paddingHorizontal: 16,
    ...(Platform.OS === 'web'
      ? ({
          backgroundImage:
            'linear-gradient(160deg, rgba(20, 28, 36, 0.68) 0%, rgba(12, 18, 24, 0.56) 100%)',
          backgroundColor: 'transparent',
          backdropFilter: 'blur(20px) saturate(195%)',
          WebkitBackdropFilter: 'blur(20px) saturate(195%)',
          boxShadow: '0 -14px 38px rgba(0, 0, 0, 0.44), inset 0 1px 0 rgba(255, 255, 255, 0.32)',
        } as unknown as Record<string, unknown>)
      : null),
  },
  drawerHandle: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.32)',
    marginBottom: 12,
    zIndex: 1,
  },
  drawerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 12,
    zIndex: 1,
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
    backgroundColor: 'rgba(255,255,255,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.20)',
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
    backgroundColor: 'rgba(255,255,255,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.20)',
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
  landscapeHudWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  landscapeHudPill: {
    position: 'relative',
    overflow: 'hidden',
    borderRadius: 20,
    paddingHorizontal: 16,
    paddingVertical: 10,
    minWidth: 164,
    ...getCinemaGlassStyle('pill'),
  },
  landscapeHudSeekBox: {
    gap: 7,
    minWidth: 172,
  },
  landscapeHudSeekTop: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'center',
    gap: 6,
  },
  landscapeHudDelta: {
    color: '#FF9A78',
    fontSize: 14,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  landscapeHudClock: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  landscapeHudClockMuted: {
    color: 'rgba(255,255,255,0.68)',
    fontSize: 12.5,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  landscapeHudBarTrack: {
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.24)',
    overflow: 'hidden',
  },
  landscapeHudBarFill: {
    height: '100%',
    borderRadius: 2,
    backgroundColor: ACCENT,
  },
  landscapeHudMeterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minWidth: 158,
  },
  landscapeHudMeterTrack: {
    flex: 1,
    height: 4.5,
    borderRadius: 3,
    backgroundColor: 'rgba(255,255,255,0.24)',
    overflow: 'hidden',
  },
  landscapeHudMeterFill: {
    height: '100%',
    borderRadius: 3,
    backgroundColor: '#FFFFFF',
  },
  landscapeHudMeterFillWarm: {
    backgroundColor: '#FFD28E',
  },
  landscapeHudPct: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '700',
    minWidth: 36,
    textAlign: 'right',
    fontVariant: ['tabular-nums'],
  },
  landscapeSkipWrap: {
    position: 'absolute',
    top: '44%',
  },
  landscapeSkipPill: {
    position: 'relative',
    overflow: 'hidden',
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 9,
    ...getCinemaGlassStyle('pill'),
  },
  landscapeSkipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  landscapeSkipText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
});
