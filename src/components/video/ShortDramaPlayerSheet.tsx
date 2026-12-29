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
  AppState,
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
  type KeyDownEvent,
  type LayoutChangeEvent,
  type ViewStyle,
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
import { useReduceMotion, useResponsiveLayout } from '../ScreenShell';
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
  isPlayerTap,
  GESTURE_SEEK_CANCEL_UP_PX,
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
import { VideoQualityPanel } from './VideoQualityPanel';
import {
  isHuangguoPlaybackPlaceholder,
  peekResolvedHuangguoPlaybackUrl,
} from '../../infrastructure/video/huangguoDramaSource';
import {
  invalidateFanqiePlaybackUrl,
  isFanqiePlaybackPlaceholder,
  peekResolvedFanqiePlaybackUrl,
} from '../../infrastructure/video/fanqieDramaSource';
import {
  computeLongPressBoostRate,
  computeScrubSecondsFromDelta,
  isPlaybackPaused,
  resolveOverlaySafeInsets,
  sanitizeSelectablePlaybackRate,
} from './videoPlaybackTuning';
import { isLocalDramaFile } from './localVideoStandby';
import { DramaEpisodeBuffer, NativeDramaFiles, resolvePlaybackEpisode, warmEpisode } from './videoPlaybackWarmup';
import { getVideoWatchRecord } from '../../infrastructure/video/videoWatchHistory';
import { formatVideoTime } from './seekPreview';
import { useSeekPreview, VideoSeekPreview, type SeekPreviewHandle } from './VideoSeekPreview';
import { VideoLoadingOverlay } from './VideoLoadingOverlay';
import { VideoPosterCover, type VideoItemLike } from './VideoPosterCard';
import { formatVideoRemarks, hasMeaningfulVideoText } from './VideoEpisodePanel';
import { indexEpisodes } from './videoEpisodeGroups';
import { VideoSpeedMicroBadge } from './VideoSpeedMicroBadge';
import { useGestureInterruption } from '../useGestureInterruption';
import type {
  VideoSeriesPrefsPatch,
  VideoWatchProgressPayload,
} from './VideoDetailSheet';
import {
  buildDramaBottomMetaLine,
  computeLandscapeSeekTarget,
  computeLandscapeVerticalLevel,
  cycleDramaPlaybackRate,
  dramaRailBottom,
  dramaPreviewTargets,
  formatDramaCompactTopBadge,
  formatDramaEpisodeBadge,
  formatDramaRateLabel,
  isDramaFavorite,
  isLandscapeVideoResolution,
  mapDramaGestureDelta,
  resolveDramaAspectMode,
  resolveDramaInitialPlayback,
  isCompactDramaLandscape,
  resolveDramaStageLayout,
  DramaWheelGesture,
  resolveDramaReleaseDy,
  resolveDramaSwipeAction,
  resolveDramaVisualPoint,
  resolveDramaGestureAxis,
  resolveLandscapeTapZone,
  toggleMediaFavorite,
  type DramaAspectPreference,
  type DramaWatchRecordLike,
  type DramaGestureAxis,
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
const DRAWER_MAX_WIDTH = 560;
const DRAWER_PADDING = 16;
const EPISODE_GAP = 8;

type DramaDrawerMode = null | 'episodes' | 'info' | 'quality';
type LandscapeGestureHud =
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

// Rail measurements must not rerender the playback session during startup.
function DramaActionRail({
  stageHeight, stageWidth, topInset, bottomInset, landscapeVideo, style, ...props
}: React.ComponentProps<typeof Animated.View> & {
  stageHeight: number; stageWidth: number; topInset: number; bottomInset: number; landscapeVideo: boolean;
}) {
  const [height, setHeight] = useState(300);
  const measure = useCallback((event: LayoutChangeEvent) => {
    setHeight(Math.ceil(event.nativeEvent.layout.height));
  }, []);
  const bottom = landscapeVideo ? bottomInset + 52 :
    dramaRailBottom(stageHeight, stageWidth, height, topInset, bottomInset);
  return <Animated.View {...props} onLayout={measure} style={[style, { bottom }]} />;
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
 * 进度条独立刷新，拖动时与画面手势共用顶边时间提示。
 */
const DramaScrubberBar = forwardRef<
  ScrubberHandle,
  {
    onSeek: (sec: number) => void;
    rotated?: boolean;
    seekPreviewRef: React.RefObject<SeekPreviewHandle | null>;
  }
>(function DramaScrubberBar({ onSeek, rotated = false, seekPreviewRef }, ref) {
  const [timeState, setTimeState] = useState({ currentSec: 0, durationSec: 0 });
  const [dragging, setDragging] = useState(false);
  const tracking = useRef(false);
  const cancelScrub = useCallback(() => {
    if (!tracking.current) return;
    tracking.current = false;
    seekPreviewRef.current?.dismiss();
    setDragging(false);
  }, [seekPreviewRef]);
  useGestureInterruption(cancelScrub, rotated);
  const [dragRatio, setDragRatio] = useState(0);
  const trackWidthRef = useRef(1);
  const durationRef = useRef(0);
  const currentSecRef = useRef(0);
  const dragStartSecRef = useRef(0);
  const grantLocationXRef = useRef(0);
  const rotatedRef = useRef(rotated);
  rotatedRef.current = rotated;
  const onSeekRef = useRef(onSeek);
  onSeekRef.current = onSeek;

  useImperativeHandle(ref, () => ({
    update(currentSec: number, durationSec: number) {
      currentSecRef.current = currentSec;
      if (durationSec > 0 || currentSec === 0) durationRef.current = durationSec;
      setTimeState((prev) => {
        if (
          Math.abs(prev.currentSec - currentSec) < 0.25 &&
          Math.abs(prev.durationSec - durationSec) < 0.5
        ) {
          return prev;
        }
        return {
          currentSec: Math.max(0, currentSec),
          durationSec: durationRef.current,
        };
      });
    },
  }));

  const ratioFromLocation = (locationX: number) => {
    const width = Math.max(1, trackWidthRef.current);
    return Math.max(0, Math.min(1, locationX / width));
  };

  const panResponder = useMemo(() => {
    const preview = (ratio: number) => {
      const targetSec = ratio * durationRef.current;
      setDragRatio(ratio);
      seekPreviewRef.current?.show({
        targetSec, durationSec: durationRef.current, deltaSec: targetSec - dragStartSecRef.current,
      }, 'timeline');
    };
    return PanResponder.create({
      // 中断后仍可能收到最后一次 move。仅新按下可开启下一轮拖动。
      onStartShouldSetPanResponder: () => durationRef.current > 0,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (ev) => {
        tracking.current = true;
        const grantX =
          rotatedRef.current && Platform.OS === 'web'
            ? ev.nativeEvent.locationY
            : ev.nativeEvent.locationX;
        grantLocationXRef.current = grantX;
        dragStartSecRef.current = currentSecRef.current;
        setDragging(true);
        preview(ratioFromLocation(grantX));
      },
      onPanResponderStart: ev => {
        if (ev.nativeEvent.touches.length > 1) cancelScrub();
      },
      onPanResponderMove: (_ev, gestureState) => {
        if (!tracking.current) return;
        const next = computeScrubSecondsFromDelta({
          grantLocationX: grantLocationXRef.current,
          deltaX: gestureState.dx,
          deltaY: gestureState.dy,
          trackWidth: trackWidthRef.current,
          maximum: 1,
          rotated: rotatedRef.current,
        });
        preview(next);
      },
      onPanResponderRelease: (_ev, gestureState) => {
        if (!tracking.current) return;
        tracking.current = false;
        const next = computeScrubSecondsFromDelta({
          grantLocationX: grantLocationXRef.current,
          deltaX: gestureState.dx,
          deltaY: gestureState.dy,
          trackWidth: trackWidthRef.current,
          maximum: 1,
          rotated: rotatedRef.current,
        });
        preview(next);
        seekPreviewRef.current?.finish();
        setDragging(false);
        if (durationRef.current > 0) {
          onSeekRef.current(next * durationRef.current);
        }
      },
      onPanResponderTerminate: cancelScrub,
    });
  }, [seekPreviewRef, cancelScrub]);

  const duration = timeState.durationSec > 0 ? timeState.durationSec : durationRef.current;
  const ratio = dragging
    ? dragRatio
    : duration > 0
      ? Math.max(0, Math.min(1, timeState.currentSec / duration))
      : 0;
  const playhead = dragging ? ratio * duration : Math.min(timeState.currentSec, duration);

  const adjust = (seconds: number) => {
    if (dragging || duration <= 0) return;
    const targetSec = Math.min(duration, Math.max(0, seconds));
    seekPreviewRef.current?.show({
      targetSec, durationSec: duration, deltaSec: targetSec - currentSecRef.current,
    }, 'timeline', 650);
    onSeek(targetSec);
  };
  const onSliderKey = (event: KeyDownEvent) => {
    const { key, altKey, ctrlKey, metaKey, shiftKey } = event.nativeEvent;
    if (altKey || ctrlKey || metaKey) return;
    const step = shiftKey ? 30 : 5;
    const current = currentSecRef.current;
    switch (key) {
      case 'ArrowUp':
      case 'ArrowRight': adjust(current + step); break;
      case 'ArrowDown':
      case 'ArrowLeft': adjust(current - step); break;
      case 'Home': adjust(0); break;
      case 'End': adjust(duration); break;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <View style={styles.scrubberWrap}>
      <View
        {...panResponder.panHandlers}
        onPointerDown={Platform.OS === 'web' ? event => {
          if (event.nativeEvent.pointerType === 'touch') event.preventDefault();
        } : undefined}
        onKeyDown={Platform.OS === 'web' ? onSliderKey : undefined}
        tabIndex={duration > 0 ? 0 : -1}
        onLayout={(ev: LayoutChangeEvent) => {
          trackWidthRef.current = Math.max(1, ev.nativeEvent.layout.width);
        }}
        testID="drama-timeline-scrubber"
        style={styles.scrubberHitArea}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel="播放进度条"
        aria-valuemin={0}
        aria-valuemax={Math.floor(duration)}
        aria-valuenow={Math.floor(playhead)}
        aria-valuetext={formatVideoTime(playhead) + ' / ' + formatVideoTime(duration)}
        accessibilityState={{ disabled: duration <= 0 }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={({ nativeEvent }) => {
          if (nativeEvent.actionName === 'increment') adjust(currentSecRef.current + 10);
          if (nativeEvent.actionName === 'decrement') adjust(currentSecRef.current - 10);
        }}
      >
        <View pointerEvents="none" style={[styles.scrubberTrack, dragging && styles.scrubberTrackActive]}>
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
  const { width: windowWidth, height: windowHeight } = useResponsiveLayout();
  const seek = useSeekPreview();
  const seekPreviewRef = seek.ref;
  const seeking = seek.source !== null;
  const surfaceSeeking = seek.source === 'surface';
  const dramaBlurTargetRef = useRef<ComponentRef<typeof View> | null>(null);
  const [landscapeRequested, setLandscapeMode] = useState(false);
  const autoLandscape = isCompactDramaLandscape(windowWidth, windowHeight);
  const landscapeMode = autoLandscape || landscapeRequested;
  useEffect(() => {
    if (autoLandscape) setLandscapeMode(false);
  }, [autoLandscape]);
  const handleBack = useCallback(() => {
    if (landscapeRequested && !autoLandscape) setLandscapeMode(false);
    else onClose();
  }, [autoLandscape, landscapeRequested, onClose]);
  const { isDesktopFrame, stageWidth, stageHeight, rotateCanvas } = resolveDramaStageLayout({
    windowWidth,
    windowHeight,
    landscapeMode,
  });

  const [initial] = useState(() => resolveDramaInitialPlayback(video, watchRecord));
  const [selectedLineId, setSelectedLineId] = useState(initial.lineId);
  const [selectedEpisodeId, setSelectedEpisodeId] = useState(initial.episodeId);
  const [movingBack, setMovingBack] = useState(false);
  const [resumePositionSec, setResumePositionSec] = useState(initial.positionSec);
  const [playbackRate, setPlaybackRate] = useState(() =>
    sanitizeSelectablePlaybackRate(watchRecord?.playbackRate)
  );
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
  const [qualityPreference, setQualityPreference] = useState('auto');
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
      else handleBack();
      return true;
    });
    return () => sub.remove();
  }, [handleBack]);

  const scrubberRef = useRef<ScrubberHandle>(null);
  const dragY = useRef(new Animated.Value(0)).current;
  const chromeAnim = useRef(new Animated.Value(1)).current;
  const seekChromeOpacity = useMemo(
    () => Animated.multiply(chromeAnim, seek.controlsOpacity),
    [chromeAnim, seek.controlsOpacity],
  );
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
  const stageDragRef = useRef<{
    axis: DramaGestureAxis;
    cancelFile?: (() => void) | null;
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
  const contactRef = useRef(false);
  const pressedAtRef = useRef(0);
  const canTapRef = useRef(false);
  const [wheelGesture] = useState(() => new DramaWheelGesture());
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
    const cachedUrl = needsFanqieResolve
      ? peekResolvedFanqiePlaybackUrl(reqKey)
      : peekResolvedHuangguoPlaybackUrl(reqKey);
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
            error: err instanceof Error ? err.message : '动态播放地址解析失败。',
          });
        }
      });
    return () => controller.abort();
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

  const currentControls = displayControls?.mediaUrl === effectiveMediaUrl ? displayControls : null;
  // 桌面本地文件已完整落盘，不再与下一集竞争源站带宽，可在首帧前接续准备。
  const localFile = needsFanqieResolve && effectiveMediaUrl && isLocalDramaFile(effectiveMediaUrl) &&
    isFanqiePlaybackPlaceholder(nextEpisodeRawUrl);
  // 失败时由按钮的父容器接收剩余区域的手势，避免透明的全屏层截走重试和切换线路。
  const errorActionsVisible = Boolean(resolveError || currentControls?.failed);
  const canPrefetch = !errorActionsVisible && Boolean(currentControls?.canPrefetch || localFile);
  // 正在等待本集落盘时，只提前查相邻集的元数据，文件本身不与冷启动竞争。
  const canResolve = Boolean(currentControls?.canResolve || (
    Platform.OS === 'android' && needsFanqieResolve && !effectiveMediaUrl && !resolveError &&
    !enforceHd && video.rating !== 'adult' && AppState.currentState === 'active'
  ));
  const currentViaProxy = Boolean(displayControls?.viaProxy);
  const nextDramaCandidate = currentDramaIndex >= 0 ? catalog[currentDramaIndex + 1] : null;
  // 最后一集之后有可能继续下一部的观看记录，不应一律加载第一集。
  const canSelectDrama = Boolean(onSelectDrama);
  const nearSeriesEnd = activeEpisodeIndex + 2 >= episodeCount;
  const nextDramaEpisode = useMemo(() => {
    if (!nearSeriesEnd || !nextDramaCandidate || nextDramaCandidate.isLive || !canSelectDrama) return;
    const record = getVideoWatchRecord(sourceId, nextDramaCandidate.id);
    const target = resolveDramaInitialPlayback(nextDramaCandidate, record);
    return nextDramaCandidate.lines.find((line) => line.id === target.lineId)?.episodes[target.episodeIndex];
  }, [nearSeriesEnd, nextDramaCandidate, sourceId, canSelectDrama]);
  const files = useMemo(() => Platform.OS === 'android' && needsFanqieResolve && video.rating !== 'adult' && !enforceHd
    ? new NativeDramaFiles() : null, [needsFanqieResolve, enforceHd, video.rating]);
  const [fileTurn, setFileTurn] = useState<{ index: number; back: boolean }>();
  const previewBack = fileTurn?.index === activeEpisodeIndex ? fileTurn.back : movingBack;
  const cachedPrevious = previewBack && files?.canPreviewDirection(
    episodes[activeEpisodeIndex - 1]?.url, episodes[activeEpisodeIndex + 1]?.url, true,
  );
  const [standbyEpisode, followingEpisode] = dramaPreviewTargets(
    episodes, activeEpisodeIndex, nextDramaEpisode, previewBack && Platform.OS !== 'ios', cachedPrevious,
  );
  const fromBeginning = Boolean(effectiveMediaUrl && resumePositionSec === 0 && playbackRate === 1);
  const later = !movingBack && Platform.OS === 'web' ? episodes[activeEpisodeIndex + 3] : undefined;
  const laterPlaylist = later?.contentType === 'hls' ? later.url : '';
  const distant = laterPlaylist && needsHuangguoResolve ? episodes[activeEpisodeIndex + 4] : undefined;
  const distantPlaylist = distant?.contentType === 'hls' ? distant.url : '';
  const [episodeBuffer] = useState(() => new DramaEpisodeBuffer());
  const followingDrama = useMemo(() => {
    if (Platform.OS !== 'android' || !followingEpisode || isFanqiePlaybackPlaceholder(followingEpisode.url)) return;
    const show = followingEpisode === nextDramaEpisode ? nextDramaCandidate : video;
    const playlists = video?.rating !== 'adult' && !movingBack && followingEpisode.contentType === 'hls' && activeEpisodeIndex >= 0
      ? episodes.slice(activeEpisodeIndex + 3, activeEpisodeIndex + 6).map(episode => episode.contentType === 'hls' ? episode.url : '')
      : undefined;
    return { url: followingEpisode.url, type: followingEpisode.contentType, playlists,
      title: [show?.title, followingEpisode.title].filter(Boolean).join(' '), posterUrl: show?.posterUrl };
  }, [followingEpisode, nextDramaEpisode, nextDramaCandidate, video, movingBack, episodes, activeEpisodeIndex]);
  useEffect(() => {
    const clear = () => {
      files?.clear();
      episodeBuffer.clear();
    };
    const visibility = files && AppState.addEventListener('change', (state) => {
      if (state !== 'active') clear();
    });
    const pressure = files && AppState.addEventListener('memoryWarning', () => files.reduce());
    return () => {
      visibility?.remove();
      pressure?.remove();
      clear();
    };
  }, [files, episodeBuffer]);
  useEffect(() => {
    const urls = [standbyEpisode?.url ?? '', followingEpisode?.url ?? '', laterPlaylist, distantPlaylist];
    const update = () => episodeBuffer.update(urls, {
      selected: activeEpisode?.url, fromBeginning, isWeb: Platform.OS === 'web', canPrefetch, canResolve, forceProxy: currentViaProxy,
    });
    update();
    if (Platform.OS !== 'web') return;
    const connection = (navigator as Navigator & { connection?: EventTarget }).connection;
    document.addEventListener('visibilitychange', update);
    connection?.addEventListener?.('change', update);
    return () => {
      document.removeEventListener('visibilitychange', update);
      connection?.removeEventListener?.('change', update);
    };
  }, [episodeBuffer, activeEpisode?.url, standbyEpisode?.url, followingEpisode?.url, laterPlaylist, distantPlaylist, fromBeginning, canPrefetch, canResolve, currentViaProxy]);
  useEffect(() => {
    if (files && currentControls?.canResolve && fromBeginning && effectiveMediaUrl?.startsWith('file:///') &&
        activeEpisode?.url && standbyEpisode?.url && AppState.currentState === 'active') {
      files.begin(activeEpisode.url, standbyEpisode.url);
    }
  }, [files, currentControls?.canResolve, fromBeginning, effectiveMediaUrl, activeEpisode?.url, standbyEpisode?.url]);
  const episodeBadge = formatDramaEpisodeBadge(activeEpisode?.title, activeEpisodeIndex, episodeCount);
  const playbackKey = `${selectedLineId}::${selectedEpisodeId}`;
  playbackKeyRef.current = playbackKey;

  // 已预载的集数通常在几帧内开始播放，避免每次滑动都挂载加载动画和暂停按钮。
  // 首次播放和手动暂停都按本集判断，前一集的状态不能遮住新画面。
  const [feedbackFor, setFeedbackFor] = useState<string>();
  const started = Boolean(currentControls?.playing);
  useEffect(() => {
    if (started) {
      setFeedbackFor(playbackKey);
      return;
    }
    const timer = setTimeout(() => setFeedbackFor(playbackKey), 150);
    return () => clearTimeout(timer);
  }, [playbackKey, started]);
  const showFeedback = feedbackFor === playbackKey;

  useEffect(() => {
    stageDragRef.current.axis = 'none';
    stageDragRef.current.pendingSeekSec = null;
    seekPreviewRef.current?.dismiss();
  }, [playbackKey, landscapeMode, nativePipActive, seekPreviewRef]);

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

  const activeEpisodeIndexRef = useRef(activeEpisodeIndex);
  activeEpisodeIndexRef.current = activeEpisodeIndex;
  const selectEpisodeByIndex = useCallback(
    (nextIndex: number) => {
      const target = episodes[nextIndex];
      if (!target) return;
      setDrawer(null);
      setBoostRate(null);
      // 同一帧内可能送达多次独立的手势。下一次从刚刚选择的目标继续。
      if (nextIndex === activeEpisodeIndexRef.current) return;
      const previous = activeEpisodeIndexRef.current;
      setMovingBack(nextIndex === previous - 1);
      activeEpisodeIndexRef.current = nextIndex;
      warmEpisode(target.url, Platform.OS === 'web', currentViaProxy);
      if (files && nextIndex === previous + 1 && AppState.currentState === 'active') {
        files.advance(
          target.url, episodes[nextIndex + 1]?.url, episodes[nextIndex + 2]?.url,
          episodes[nextIndex + 3]?.url, episodes[nextIndex + 4]?.url,
        );
      } else {
        files?.clear();
      }
      setSelectedEpisodeId(target.id);
      setResumePositionSec(0);
      timeSnapshotRef.current = { currentSec: 0, durationSec: 0 };
      scrubberRef.current?.update(0, 0);
      setLocalWatchedIds((prev) => (prev.includes(target.id) ? prev : [...prev, target.id]));
    },
    [episodes, currentViaProxy, files]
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
      warmEpisode(targetEp.url, Platform.OS === 'web');
      files?.clear();
      setMovingBack(false);
      setSelectedLineId(targetLine.id);
      setSelectedEpisodeId(targetEp.id);
      setResumePositionSec(keepPos);
      timeSnapshotRef.current = { currentSec: keepPos, durationSec: 0 };
      showToast(`已切换至「${targetLine.label}」`);
    },
    [activeLine?.id, availableLines, activeEpisode?.title, activeEpisodeIndex, showToast, files]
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
        activeEpisodeIndex: activeEpisodeIndexRef.current,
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
    [episodeCount, currentDramaIndex, catalog, selectEpisodeByIndex, onSelectDrama, showToast]
  );

  const performSwipeRef = useRef(performSwipe);
  performSwipeRef.current = performSwipe;
  const prepareSwipeRef = useRef<(back: boolean) => (() => void) | undefined>(() => undefined);
  prepareSwipeRef.current = (back) => {
    if (!files || AppState.currentState !== 'active') return;
    const index = activeEpisodeIndexRef.current;
    const current = episodes[index];
    const next = episodes[index + 1];
    const following = episodes[index + 2];
    // 改变方向时趁松手前准备已经落盘的相邻集。手势结束或撤回后由实际选中的集决定方向。
    if (back !== movingBack && files.canPreviewDirection(episodes[index - 1]?.url, next?.url, back)) {
      const direction = { index, back };
      setFileTurn(direction);
      return () => setFileTurn(previous => previous === direction ? undefined : previous);
    }
    if (!back && current && next && following) return files.anticipate(current.url, next.url, following.url);
  };
  const drawerRef = useRef(drawer);
  drawerRef.current = drawer;
  const cleanModeRef = useRef(cleanMode);
  cleanModeRef.current = cleanMode;
  const displayControlsRef = useRef(displayControls);
  displayControlsRef.current = displayControls;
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

  const gestureStartRef = useRef({ x: NaN, y: NaN });
  const cancelStageGesture = useCallback(() => {
    const drag = stageDragRef.current;
    drag.cancelFile?.();
    drag.cancelFile = undefined;
    if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
    if (singleTapTimerRef.current) clearTimeout(singleTapTimerRef.current);
    longPressTimerRef.current = null;
    singleTapTimerRef.current = null;
    lastTapRef.current = null;
    landscapeSkipChainRef.current = null;
    contactRef.current = false;
    canTapRef.current = false;
    longPressActiveRef.current = false;
    pinchDistRef.current = 0;
    pinchAppliedRef.current = null;
    setBoostRate(null);
    drag.axis = 'none';
    drag.pendingSeekSec = null;
    seekPreviewRef.current?.dismiss();
    setLandscapeGestureHud(null);
    setSwipeHint(null);
    dragY.stopAnimation();
    dragY.setValue(0);
  }, [dragY, seekPreviewRef]);
  useGestureInterruption(cancelStageGesture);
  useEffect(() => {
    // 切集、弹出抽屉或旋转时，上一画面的手势不能落到新画面上。
    if (contactRef.current || singleTapTimerRef.current) cancelStageGesture();
  }, [playbackKey, drawer, landscapeMode, nativePipActive, cancelStageGesture]);
  const canBoost = Boolean(currentControls?.ready && currentControls.playing && !currentControls.buffering);
  const canBoostRef = useRef(canBoost);
  canBoostRef.current = canBoost;
  useEffect(() => {
    if (!canBoost && longPressActiveRef.current) cancelStageGesture();
  }, [canBoost, cancelStageGesture]);

  const stagePanResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => drawerRef.current === null,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (ev) => {
          if (singleTapTimerRef.current) clearTimeout(singleTapTimerRef.current);
          singleTapTimerRef.current = null;
          contactRef.current = true;
          pressedAtRef.current = Date.now();
          canTapRef.current = true;
          longPressActiveRef.current = false;
          pinchAppliedRef.current = null;
          const touches = ev.nativeEvent.touches;
          if (touches && touches.length >= 2) {
            pinchDistRef.current = computeTouchDistance(touches[0]!, touches[1]!);
            return;
          }
          pinchDistRef.current = 0;
          const { visualX } = resolveVisualTapPoint(ev);
          gestureStartRef.current = { x: ev.nativeEvent.pageX, y: ev.nativeEvent.pageY };
          stageDragRef.current = {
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
            longPressTimerRef.current = null;
            canTapRef.current = false;
            lastTapRef.current = null;
            landscapeSkipChainRef.current = null;
            if (!canBoostRef.current || drawerRef.current || stageDragRef.current.axis !== 'none') return;
            longPressActiveRef.current = true;
            seekPreviewRef.current?.dismiss();
            setTransientSpeedRate(null);
            setBoostRate(computeLongPressBoostRate(playbackRateRef.current));
          }, LONG_PRESS_DELAY_MS);
        },
        onPanResponderStart: (ev) => {
          if (ev.nativeEvent.touches?.length >= 2) {
            if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
            longPressTimerRef.current = null;
            canTapRef.current = false;
            if (longPressActiveRef.current) {
              longPressActiveRef.current = false;
              setBoostRate(null);
            }
          }
        },
        onPanResponderMove: (ev, gestureState) => {
          if (!contactRef.current) return;
          const touches = ev.nativeEvent.touches;
          if (touches && touches.length >= 2) {
            if (longPressTimerRef.current) {
              clearTimeout(longPressTimerRef.current);
              longPressTimerRef.current = null;
            }
            if (pinchDistRef.current <= 0) {
              stageDragRef.current.cancelFile?.();
              stageDragRef.current.cancelFile = undefined;
              stageDragRef.current.axis = 'none';
              stageDragRef.current.pendingSeekSec = null;
              seekPreviewRef.current?.dismiss();
              setLandscapeGestureHud(null);
              setSwipeHint(null);
              dragY.setValue(0);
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
            canTapRef.current = false;
            landscapeSkipChainRef.current = null;
            if (longPressTimerRef.current) {
              clearTimeout(longPressTimerRef.current);
              longPressTimerRef.current = null;
            }
          }

          const drag = stageDragRef.current;
          if (drag.axis === 'none') {
            drag.axis = resolveDramaGestureAxis({
              landscape: landscapeModeRef.current,
              visualDx,
              visualDy,
              startX: drag.startX,
              stageWidth: stageWidthRef.current,
            });
            if (drag.axis === 'none') return;
          }
          if (drag.axis === 'seek') {
            if (drag.durationSec > 0 && displayControlsRef.current?.ready) {
              const { targetSec, deltaSec } = computeLandscapeSeekTarget({
                startSec: drag.startSec,
                durationSec: drag.durationSec,
                visualDx,
                stageWidth: stageWidthRef.current,
              });
              const cancelled = visualDy <= -GESTURE_SEEK_CANCEL_UP_PX;
              drag.pendingSeekSec = cancelled ? null : targetSec;
              seekPreviewRef.current?.show({
                targetSec,
                durationSec: drag.durationSec,
                deltaSec,
                cancelled,
              }, 'surface');
            }
            return;
          }
          if (landscapeModeRef.current) {
            if (drag.axis === 'brightness') {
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

          if (drag.axis === 'episode' && Math.abs(gestureState.dy) > 10) {
            if (Platform.OS === 'android' && Math.abs(gestureState.dy) > 72 && drag.cancelFile === undefined) {
              drag.cancelFile = prepareSwipeRef.current(gestureState.dy > 0) ?? null;
            }
            const clamped = Math.max(-140, Math.min(140, gestureState.dy * 0.42));
            dragY.setValue(clamped);
            setSwipeHint(describeSwipeHint(gestureState.dy < 0 ? 'next' : 'prev'));
          }
        },
        onPanResponderRelease: (ev, gestureState) => {
          if (!contactRef.current) return;
          contactRef.current = false;
          // 在本次回调内先接管已选中的文件，再清理手势期间的临时方向或未确认的请求。
          const cancelFile = stageDragRef.current.cancelFile;
          stageDragRef.current.cancelFile = undefined;
          if (cancelFile) queueMicrotask(cancelFile);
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

          if (stageDragRef.current.axis === 'seek' ||
              (landscapeModeRef.current && stageDragRef.current.axis !== 'none')) {
            const drag = stageDragRef.current;
            if (drag.axis === 'seek' && drag.pendingSeekSec !== null) {
              timeSnapshotRef.current = {
                ...timeSnapshotRef.current,
                currentSec: drag.pendingSeekSec,
              };
              displayControlsRef.current?.seekTo(drag.pendingSeekSec);
              scrubberRef.current?.update(drag.pendingSeekSec, drag.durationSec);
            }
            if (drag.axis === 'seek') seekPreviewRef.current?.finish();
            stageDragRef.current.axis = 'none';
            stageDragRef.current.pendingSeekSec = null;
            setLandscapeGestureHud(null);
            return;
          }

          const threshold = Math.min(72, stageHeight * 0.11);
          const dy = Platform.OS !== 'web' && !landscapeModeRef.current
            ? resolveDramaReleaseDy(gestureState.dy, threshold, gestureStartRef.current, ev.nativeEvent)
            : gestureState.dy;
          const vy = gestureState.vy;
          setSwipeHint(null);
          if (stageDragRef.current.axis === 'episode') {
            if (reduceMotion) dragY.setValue(0);
            else Animated.spring(dragY, {
              toValue: 0,
              useNativeDriver: Platform.OS !== 'web',
              friction: 14,
              tension: 180,
            }).start();
          }

          if (Math.abs(dy) < 10 && Math.abs(gestureState.dx) < 10) {
            const now = Date.now();
            if (!canTapRef.current ||
                !isPlayerTap(gestureState.dx, dy, now - pressedAtRef.current, LONG_PRESS_DELAY_MS)) return;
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

          if (dy < -threshold || (dy < -18 && vy < -0.55)) {
            performSwipeRef.current('next');
          } else if (dy > threshold || (dy > 18 && vy > 0.55)) {
            performSwipeRef.current('prev');
          }
        },
        onPanResponderTerminate: cancelStageGesture,
      }),
    [dragY, describeSwipeHint, stageHeight, resolveVisualTapPoint, seekPreviewRef, reduceMotion, cancelStageGesture]
  );

  // Web 键盘 ↑/↓/Space/Esc 与鼠标滚轮切换剧集（抽屉打开时让位给列表滚动）
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.defaultPrevented || ev.ctrlKey || ev.metaKey || ev.altKey) return;
      if (ev.key === 'Escape') {
        if (drawerRef.current) setDrawer(null);
        else if (cleanModeRef.current) setCleanMode(false);
        else handleBack();
        return;
      }
      if (drawerRef.current) return;
      // When the slider has focus, arrows adjust time instead of changing the episode.
      if (ev.key.startsWith('Arrow') && ev.target instanceof Element && ev.target.getAttribute('role') === 'slider') {
        return;
      }
      if (ev.key === 'f' || ev.key === 'F') {
        const tag = (ev.target as HTMLElement | null)?.tagName;
        if (tag !== 'INPUT' && tag !== 'TEXTAREA') {
          ev.preventDefault();
          if (!autoLandscape) toggleLandscapeMode();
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
      if (ev.ctrlKey || Math.abs(ev.deltaX) > Math.abs(ev.deltaY)) return;
      ev.preventDefault();
      const direction = wheelGesture.push(ev.timeStamp, ev.deltaY, ev.deltaMode);
      if (direction) performSwipeRef.current(direction);
    };
    // 优先处理短剧手势对应的按键，避免方向键同时调节底层播放器的音量或快进两次。
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('wheel', onWheel);
    };
  }, [autoLandscape, handleBack, toggleLandscapeMode, wheelGesture]);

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
    // 在片尾手动滑走时，旧播放器可能在新一集提交前才报告结束，不能再多跳一集。
    if (!autoNext || playbackKeyRef.current !== playbackKey || activeEpisodeIndexRef.current !== activeEpisodeIndex) return;
    performSwipe('next');
  }, [autoNext, performSwipe, playbackKey, activeEpisodeIndex]);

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
  const isPaused = isPlaybackPaused(currentControls);
  const isLandscapeVideo = isLandscapeVideoResolution(currentControls?.resolution);
  const effectiveRate = boostRate ?? playbackRate;
  const isRateBoosted = boostRate !== null || Math.abs(playbackRate - 1) > 0.01;
  const rawTopInset = Math.max(insets?.top ?? 0, Platform.OS === 'ios' ? 44 : 10);
  const rawBottomInset = Math.max(insets?.bottom ?? 0, Platform.OS === 'ios' ? 20 : 8);
  const seekInsets = resolveOverlaySafeInsets({ fullScreen: true, rotated: rotateCanvas, safeInsets: insets });
  const topInset = landscapeMode ? Math.max(10, seekInsets.top) : rawTopInset;
  const bottomInset = landscapeMode ? Math.max(10, seekInsets.bottom) : rawBottomInset;
  const sideInset = Math.max(seekInsets.left, seekInsets.right,
    rotateCanvas ? Math.max(rawTopInset, rawBottomInset, 16) : landscapeMode ? 18 : 0);
  const boosting = boostRate !== null;
  const hideChrome = cleanMode || boosting;
  const showExitClean = cleanMode && !boosting && !seeking;
  const drawerWidth = landscapeMode ? Math.min(stageWidth, DRAWER_MAX_WIDTH) : stageWidth;
  const compactDrawer = drawerWidth < 360;
  // 五列等宽，先扣除抽屉边距和间隙。极窄窗口减少列数来保留 44dp 触控目标。
  const gridWidth = drawerWidth - DRAWER_PADDING * 2 - (isDesktopFrame ? 2 : 0);
  const columns = Math.max(1, Math.min(5, Math.floor((gridWidth + EPISODE_GAP) / (44 + EPISODE_GAP))));
  const tileWidth = Math.max(44, Math.floor((gridWidth + EPISODE_GAP) / columns) - EPISODE_GAP);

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
        resolution: currentControls?.resolution,
        stageWidth: effectiveStageWidth,
        stageHeight: effectiveStageHeight,
      }),
    [aspectPreference, currentControls?.resolution, effectiveStageWidth, effectiveStageHeight]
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
  }, [cleanMode]);

  useEffect(() => {
    const anim =
      !hideChrome && !reduceMotion
        ? Animated.spring(chromeAnim, {
            toValue: 1,
            tension: 205,
            friction: 22,
            useNativeDriver: Platform.OS !== 'web',
          })
        : Animated.timing(chromeAnim, {
            toValue: hideChrome ? 0 : 1,
            duration: reduceMotion ? 0 : 150,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: Platform.OS !== 'web',
          });
    anim.start();
    return () => anim.stop();
  }, [hideChrome, chromeAnim, reduceMotion]);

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
          {/* 横竖屏复用同一播放器。旋转时在下面的 Provider 中停止模糊采样。 */}
          <FrostedBlurTarget
            targetRef={dramaBlurTargetRef}
            style={StyleSheet.absoluteFill}
          >
          {/* 解析期间保留一层海报。播放器挂载后由其管理背景，避免同时解码多张全屏模糊图。 */}
          {video.posterUrl && !effectiveMediaUrl && showFeedback ? (
            <Image
              source={{ uri: video.posterUrl }}
              resizeMode="cover"
              blurRadius={Platform.OS === 'android' ? 22 : 28}
              style={[StyleSheet.absoluteFill, styles.ambientStagePoster]}
            />
          ) : null}
          <Animated.View
            {...(errorActionsVisible && !nativePipActive ? stagePanResponder.panHandlers : undefined)}
            style={[
              StyleSheet.absoluteFill,
              errorActionsVisible && styles.dragSurface,
              { transform: [{ translateY: dragY }, { scale: dragScale }] },
            ]}
          >
            {activeEpisode ? (
              effectiveMediaUrl ? (
                <VideoPlayer
                  mediaUrl={effectiveMediaUrl}
                  qualityPreference={qualityPreference}
                  onQualityFallback={setQualityPreference}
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
                  shortDrama
                  deferFeedback={!showFeedback}
                  followingDrama={followingDrama}
                  nextEpisodeUrl={Platform.OS === 'web' ? nextEpisodeUrl : standbyEpisode?.url}
                  nextEpisodeType={standbyEpisode?.contentType}
                  nextEpisodeTitle={standbyEpisode ? `${hasNextEpisode ? video.title : nextDramaCandidate?.title} ${standbyEpisode.title}` : undefined}
                  nextEpisodePosterUrl={hasNextEpisode ? video.posterUrl : nextDramaCandidate?.posterUrl}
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
                    onPress={() => {
                      if (needsFanqieResolve) invalidateFanqiePlaybackUrl(activeEpisode.url);
                      setResolveAttempt((n) => n + 1);
                    }}
                    style={{ marginTop: 12, paddingHorizontal: 18, paddingVertical: 8, borderRadius: 999, backgroundColor: '#FFFFFF' }}
                  >
                    <Text style={{ color: '#111111', fontWeight: '600' }}>重试加载</Text>
                  </Pressable>
                </View>
              ) : (
                <View style={StyleSheet.absoluteFill}>
                  <VideoLoadingOverlay
                    visible={showFeedback}
                    variant="initial"
                    title="正在解析剧集"
                    subtitle="准备播放"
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
          <FrostedBlurTargetContext.Provider
            value={Platform.OS === 'android' && effectiveRotateCanvas ? null : dramaBlurTargetRef}
          >
          <VideoSeekPreview
            {...seek.props}
            drama
            width={stageWidth}
            top={seekInsets.top}
            left={seekInsets.left}
            right={seekInsets.right}
          />
          {/* 竖屏上下滑切集，横竖屏均可左右滑调整进度。 */}
          <View
            {...stagePanResponder.panHandlers}
            onPointerDown={Platform.OS === 'web' ? event => {
              if (event.nativeEvent.pointerType === 'touch') event.preventDefault();
            } : undefined}
            pointerEvents={errorActionsVisible ? 'none' : 'auto'}
            testID="drama-stage-gesture-layer"
            style={[StyleSheet.absoluteFill, styles.dragSurface]}
            accessibilityLabel={
              landscapeMode
                ? `${video.title} ${episodeBadge}，左右滑快进快退，左滑亮度右滑音量，双击快退暂停快进，长按倍速`
                : `${video.title} ${episodeBadge}，上下滑动切换剧集，左右滑动调整进度，单击暂停或播放`
            }
          />

          {/* 横屏亮度与音量 */}
          {landscapeGestureHud && !seeking ? (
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
              </View>
            </View>
          ) : null}

          {/* 横屏左/右双击快退快进弧形冰玻提示 */}
          {landscapeSkipBadge && !seeking ? (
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
          {showFeedback && !errorActionsVisible && isPaused && !seeking ? (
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
            rate={seeking ? null : (boostRate ?? transientSpeedRate)}
            top={hideChrome ? topInset + 8 : topInset + 54}
            showTierDots={boostRate !== null}
            testID="drama-speed-micro-badge"
          />

          {/* 轻提示 Toast */}
          {toastText && !swipeHint && !landscapeGestureHud && !seeking ? (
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
            style={[StyleSheet.absoluteFill, { opacity: seekChromeOpacity }]}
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
            pointerEvents={hideChrome || seeking ? 'none' : 'box-none'}
            accessibilityElementsHidden={hideChrome || seeking}
            importantForAccessibility={hideChrome || seeking ? 'no-hide-descendants' : 'auto'}
            style={[
              styles.topBar,
              {
                paddingTop: topInset + 4,
                paddingHorizontal: Math.max(12, sideInset),
                opacity: Animated.multiply(seekChromeOpacity, enterTopAnim),
                transform: [{ translateY: Animated.add(topBarTranslateY, enterTopTranslateY) }],
              },
            ]}
          >
            <Pressable
              {...webCinemaGlassProps}
              onPress={handleBack}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel={landscapeMode && !autoLandscape ? '退出横屏观看' : '返回短剧列表'}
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
                    {currentControls?.buffering ? '正在缓冲' : episodeBadge}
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
                    {currentControls?.buffering ? '正在缓冲' : compactTopBadge}
                  </Text>
                  <View style={styles.zAbove}>
                    <ChevronIcon size={11} color="rgba(255,255,255,0.8)" />
                  </View>
                </Pressable>
                <View style={styles.topFlexSpacer} pointerEvents="none" />
              </>
            )}

            <View style={styles.topRightActions}>
              <Pressable
                {...webCinemaGlassProps}
                onPress={() => setDrawer('quality')}
                testID="drama-action-quality"
                accessibilityRole="button"
                accessibilityLabel="画质与画面比例"
                style={({ pressed }) => [
                  styles.topLinePill,
                  nativeGlassOverlayBg ? { backgroundColor: nativeGlassOverlayBg } : null,
                  pressed && styles.pressed,
                ]}
              >
                <FrostedGlassBackdrop variant="cinema" kind="pill" borderRadius={18}
                  webStyleHandled {...pillBackdropProps} />
                <Text style={[styles.topLineText, styles.zAbove]}>画质</Text>
              </Pressable>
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
              {availableLines.length > 1 && stageWidth >= 380 ? (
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
                  {!autoLandscape ? (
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
                  ) : null}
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
            <DramaActionRail
              stageHeight={stageHeight} stageWidth={stageWidth} topInset={topInset}
              bottomInset={bottomInset} landscapeVideo={isLandscapeVideo}
              pointerEvents={hideChrome || seeking ? 'none' : 'box-none'}
              accessibilityElementsHidden={hideChrome || seeking}
              importantForAccessibility={hideChrome || seeking ? 'no-hide-descendants' : 'auto'}
              style={[
                styles.rightRail,
                {
                  opacity: seekChromeOpacity,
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
            </DramaActionRail>
          ) : null}

          {showExitClean ? (
            <Animated.View
              style={[
                styles.exitCleanWrap,
                {
                  right: Math.max(14, sideInset),
                  bottom: bottomInset + 22,
                  opacity: Animated.multiply(exitCleanOpacity, seek.controlsOpacity),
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
          ) : null}

          {/* 6. 方案 B+ 极致纯净底部信息层（零冗余底部胶囊条）+ 贴底超细呼吸进度条 */}
          <Animated.View
            pointerEvents={hideChrome || surfaceSeeking ? 'none' : 'box-none'}
            accessibilityElementsHidden={hideChrome || surfaceSeeking}
            importantForAccessibility={hideChrome || surfaceSeeking ? 'no-hide-descendants' : 'auto'}
            style={[
              styles.bottomOverlay,
              {
                paddingBottom: landscapeMode ? bottomInset + 6 : bottomInset + 2,
                paddingHorizontal: Math.max(14, sideInset),
                opacity: Animated.multiply(surfaceSeeking ? seekChromeOpacity : chromeAnim, enterBottomAnim),
                transform: [{ translateY: Animated.add(bottomBarTranslateY, enterBottomTranslateY) }],
              },
            ]}
          >
            {!landscapeMode && isLandscapeVideo ? (
              <Animated.View
                pointerEvents={seeking ? 'none' : 'box-none'}
                style={[styles.landscapePromptRow, { opacity: seek.controlsOpacity }]}
              >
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
              </Animated.View>
            ) : null}

            {!landscapeMode ? (
              <Animated.View
                pointerEvents={seeking ? 'none' : 'box-none'}
                style={[styles.bottomInfoBox, { opacity: seek.controlsOpacity }]}
              >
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
              </Animated.View>
            ) : null}

            <DramaScrubberBar
              key={playbackKey}
              ref={scrubberRef}
              onSeek={handleSeek}
              rotated={rotateCanvas}
              seekPreviewRef={seekPreviewRef}
            />

            {/* 横屏模式下保留底部快捷控台（因右侧操作栏在横屏态隐藏） */}
            {landscapeMode ? (
              <Animated.View
                {...webCinemaDockProps}
                pointerEvents={seeking ? 'none' : 'box-none'}
                style={[
                  styles.quickStrip,
                  { opacity: seek.controlsOpacity },
                  nativeGlassOverlayBg ? { backgroundColor: nativeGlassOverlayBg } : null,
                ]}
              >
                <FrostedGlassBackdrop
                  variant="cinema"
                  kind="dock"
                  borderRadius={18}
                  rotated={effectiveRotateCanvas}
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
              </Animated.View>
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
                  rotated={effectiveRotateCanvas}
                  webStyleHandled
                  {...paneBackdropProps}
                />
                <View style={styles.drawerHandle} />
                <View style={styles.drawerHeader}>
                  {!compactDrawer ? (
                    <VideoPosterCover
                      width={42}
                      height={56}
                      title={video.title}
                      posterUrl={video.posterUrl}
                      rating={video.rating}
                      borderRadius={8}
                      compact
                    />
                  ) : null}
                  <View style={styles.drawerTitleCopy}>
                    <Text numberOfLines={1} style={styles.drawerTitle}>
                      {video.title}
                    </Text>
                    <Text numberOfLines={1} style={styles.drawerSub}>
                      已看 {watchedSet.size}/{episodeCount} 集
                      {remarks && !compactDrawer ? ` · ${remarks}` : ''}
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
                          aria-selected={active}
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
                    const isWideTile = columns > 1 && (label.length > 3 || !/^\d+$/.test(label));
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
                          { width: isWideTile ? tileWidth * 2 + EPISODE_GAP : tileWidth },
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
          {drawer === 'info' || drawer === 'quality' ? (
            <View style={styles.drawerOverlay}>
              <Pressable
                style={StyleSheet.absoluteFill}
                accessibilityRole="button"
                accessibilityLabel={drawer === 'quality' ? '关闭画质抽屉' : '关闭简介抽屉'}
                onPress={() => setDrawer(null)}
              />
              <Animated.View
                testID={drawer === 'quality' ? 'drama-quality-drawer' : 'drama-info-drawer'}
                style={[
                  styles.drawerSheet,
                  nativeGlassOverlayBg ? { backgroundColor: nativeGlassOverlayBg } : null,
                  {
                    maxHeight: Math.round(stageHeight * (landscapeMode ? 0.9 : 0.68)),
                    paddingBottom: bottomInset + 16,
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
                  rotated={effectiveRotateCanvas}
                  webStyleHandled
                  {...paneBackdropProps}
                />
                <View style={styles.drawerHandle} />
                <View style={styles.drawerHeader}>
                  {drawer === 'info' ? <VideoPosterCover
                    width={54}
                    height={74}
                    title={video.title}
                    posterUrl={video.posterUrl}
                    rating={video.rating}
                    borderRadius={10}
                    compact
                  /> : null}
                  <View style={styles.drawerTitleCopy}>
                    <Text numberOfLines={2} style={styles.drawerTitle}>
                      {drawer === 'quality' ? '画质与画面比例' : video.title}
                    </Text>
                    <Text numberOfLines={1} style={styles.drawerSub}>
                      {drawer === 'quality' ? video.title :
                        [video.year, video.category, video.area].filter(hasMeaningfulVideoText).join(' · ') || '竖屏短剧'}
                    </Text>
                    {remarks && drawer === 'info' ? (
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
                  {drawer === 'quality' ? (
                    <VideoQualityPanel controls={currentControls} preference={qualityPreference} onSelect={setQualityPreference} />
                  ) : hasMeaningfulVideoText(video.description) ? (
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
                      aria-checked={autoNext}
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
                        aria-checked={autoPipOnBackground}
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
    maxWidth: DRAWER_MAX_WIDTH,
    alignSelf: 'center',
  },
  topCompactBadge: {
    position: 'relative',
    overflow: 'hidden',
    flexShrink: 1,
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
  dragSurface: {
    ...(Platform.OS === 'web' ? ({ touchAction: 'none', userSelect: 'none' } as ViewStyle) : {}),
  },
  scrubberHitArea: {
    ...(Platform.OS === 'web' ? { touchAction: 'none' as const } : {}),
    height: 36,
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
    paddingHorizontal: DRAWER_PADDING,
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
    gap: EPISODE_GAP,
    paddingBottom: 8,
  },
  episodeTile: {
    height: 44,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.09)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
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
    flexWrap: 'wrap',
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
    flexWrap: 'wrap',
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
