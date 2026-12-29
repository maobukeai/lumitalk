import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type GestureResponderEvent,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { BackIcon, ExternalLinkIcon, SettingsIcon } from '../Icons';
import { FrostedGlassBackdrop } from '../FrostedGlassBackdrop';
import { useReduceMotion } from '../ScreenShell';
import { formatClockHHMM } from '../reader/frostedGlass';
import { resolveTouchHitSlop } from '../../theme/tokens';
import { computeSoftwareDimmerOpacity } from '../../platform/windowBrightness';
import type { VideoPlayerDisplayControls } from './videoPlayerTypes';
import {
  ensureVideoFrostedWebCss,
  formatPlaybackRateLabel,
  getCinemaGlassStyle,
  getCinemaNativeBackdropProps,
} from './videoFrostedTheme';
import {
  computeLongPressBoostRate,
  LONG_PRESS_BOOST_DELAY_MS,
  computeScrubSecondsFromDelta,
  resolveOverlaySafeInsets,
  VIDEO_PLAYBACK_RATES,
} from './videoPlaybackTuning';
import { useGestureInterruption } from '../useGestureInterruption';
import { useVideoOverlayControls } from './useVideoOverlayControls';
import {
  VideoGestureSurface,
  type VideoExternalOsd,
  type VideoExternalOsdPayload,
} from './VideoGestureSurface';

import { formatVideoTime } from './seekPreview';
import { useSeekPreview, VideoSeekPreview } from './VideoSeekPreview';

export { computeScrubSecondsFromDelta, formatVideoTime };

const MINT = '#35D394';
const MINT_TEXT = '#6FF0BC';
const AMBER = '#F4C078';
const RATES = VIDEO_PLAYBACK_RATES;
const SPEED_RIBBON_ESTIMATED_WIDTH = 348;

export type PlayerPane = 'speed' | 'settings' | 'episodes' | 'lines' | 'volume' | 'detail' | null;

const glyphs = {
  play: 'M7 4.6a1.1 1.1 0 0 1 1.68-.93l12 7.4a1.1 1.1 0 0 1 0 1.86l-12 7.4A1.1 1.1 0 0 1 7 19.4Z',
  pause: 'M6 4h4v16H6zM14 4h4v16h-4z',
  next: 'M5 5.3 15.8 12 5 18.7ZM17 5h2.2v14H17Z',
  expand: 'M9 4H4v5M15 4h5v5M20 15v5h-5M4 15v5h5',
  collapse: 'M4 9h5V4M15 4v5h5M20 15h-5v5M9 20v-5H4',
  mute: 'M3 9v6h4l5 4V5L7 9H3ZM16 9l6 6M22 9l-6 6',
  sound: 'M3 9v6h4l5 4V5L7 9H3ZM15.7 8.7a4.7 4.7 0 0 1 0 6.6M18.5 5.9a8.6 8.6 0 0 1 0 12.2',
  close: 'M5 5l14 14M5 19 19 5',
  pip: 'M20 11V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h5M12 13h10v7H12z',
  lockClosed: 'M8 11V7a4 4 0 0 1 8 0v4',
  lockOpen: 'M8 11V7a4 4 0 0 1 7.6-1.7',
};

function SymbolIcon({
  name,
  size = 18,
  color = '#FFFFFF',
}: {
  name: keyof typeof glyphs;
  size?: number;
  color?: string;
}) {
  const solid = name === 'play' || name === 'pause' || name === 'next';
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill={solid ? color : 'none'}>
      <Path
        d={glyphs[name]}
        stroke={solid ? 'none' : color}
        strokeWidth={1.95}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

function WideTheaterIcon({ active, size = 17 }: { active: boolean; size?: number }) {
  const stroke = active ? MINT_TEXT : '#FFFFFF';
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Rect x={3} y={5} width={18} height={14} rx={2.2} stroke={stroke} strokeWidth={1.9} />
      {!active ? <Path d="M15 5v14" stroke={stroke} strokeWidth={1.9} /> : null}
    </Svg>
  );
}

function LockIcon({ locked, size = 16 }: { locked: boolean; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Rect
        x={5}
        y={11}
        width={14}
        height={10}
        rx={2.2}
        stroke="#FFFFFF"
        strokeWidth={1.9}
      />
      <Path
        d={locked ? glyphs.lockClosed : glyphs.lockOpen}
        stroke="#FFFFFF"
        strokeWidth={1.9}
        strokeLinecap="round"
      />
    </Svg>
  );
}

function MoreDotsIcon({ size = 18 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="#FFFFFF">
      <Circle cx={5} cy={12} r={1.8} />
      <Circle cx={12} cy={12} r={1.8} />
      <Circle cx={19} cy={12} r={1.8} />
    </Svg>
  );
}

interface TimelineTrackProps {
  value: number;
  maximum: number;
  rotated?: boolean;
  onPreview: (value: number | null, cancelled?: boolean) => void;
  onCommit: (value: number) => void;
  onHoverChange?: (hover: { seconds: number; percent: number } | null) => void;
  onInteract?: () => void;
  introFraction?: number | null;
  outroFraction?: number | null;
}

function TimelineTrack({
  value,
  maximum,
  rotated = false,
  onPreview,
  onCommit,
  onHoverChange,
  onInteract,
  introFraction,
  outroFraction,
}: TimelineTrackProps) {
  const widthRef = useRef(0);
  const draft = useRef<number | null>(null);
  const pointerRef = useRef<number | null>(null);
  const grantRef = useRef<{ locationX: number; pageX: number; pageY: number } | null>(null);
  const fraction = maximum > 0 ? Math.max(0, Math.min(1, value / maximum)) : 0;
  const percent = `${fraction * 100}%` as const;

  const preview = (next: number) => {
    const clamped = maximum > 0 ? Math.min(maximum, Math.max(0, next)) : 0;
    draft.current = clamped;
    onPreview(clamped);
  };
  const end = (commit: boolean) => {
    grantRef.current = null;
    pointerRef.current = null;
    if (draft.current === null) return;
    const target = draft.current;
    draft.current = null;
    if (commit) onCommit(target);
    onPreview(null, !commit);
  };
  useGestureInterruption(() => end(false), rotated);

  const handleNativeGrant = (event: GestureResponderEvent) => {
    if (maximum <= 0 || widthRef.current <= 0) return;
    onInteract?.();
    const { locationX, pageX, pageY } = event.nativeEvent;
    grantRef.current = { locationX, pageX, pageY };
    const next = computeScrubSecondsFromDelta({
      grantLocationX: locationX,
      deltaX: 0,
      deltaY: 0,
      trackWidth: widthRef.current,
      maximum,
      rotated,
    });
    preview(next);
  };

  const handleNativeMove = (event: GestureResponderEvent) => {
    if (maximum <= 0 || widthRef.current <= 0) return;
    const { pageX, pageY, touches } = event.nativeEvent;
    const grant = grantRef.current;
    if (!grant) return;
    if (touches.length > 1) { end(false); return; }
    const next = computeScrubSecondsFromDelta({
      grantLocationX: grant.locationX,
      deltaX: pageX - grant.pageX,
      deltaY: pageY - grant.pageY,
      trackWidth: widthRef.current,
      maximum,
      rotated,
    });
    preview(next);
  };

  const computeWebRatioFromClientX = (el: HTMLElement | null, clientX: number): number | null => {
    const rect = el?.getBoundingClientRect?.();
    if (!rect || rect.width <= 0) return null;
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  };

  const webTrackProps = Platform.OS === 'web' ? ({ dataSet: { txTrack: '1' } } as object) : {};
  const webRailProps = Platform.OS === 'web' ? ({ dataSet: { txRail: '1' } } as object) : {};
  const webThumbProps = Platform.OS === 'web' ? ({ dataSet: { txThumb: '1' } } as object) : {};

  return (
    <View
      {...webTrackProps}
      testID="video-timeline-track"
      style={styles.trackHit}
      onLayout={(event) => {
        widthRef.current = event.nativeEvent.layout.width;
      }}
      onPointerMove={
        Platform.OS === 'web'
          ? (event) => {
              if (event.nativeEvent.pointerType !== 'mouse' || pointerRef.current !== null) return;
              const target = event.currentTarget as unknown as HTMLElement | null;
              const clientX = (event.nativeEvent as unknown as { clientX?: number }).clientX;
              if (typeof clientX === 'number' && maximum > 0) {
                const ratio = computeWebRatioFromClientX(target, clientX);
                if (ratio !== null) {
                  onHoverChange?.({
                    seconds: ratio * maximum,
                    percent: Math.max(7, Math.min(93, ratio * 100)),
                  });
                }
              }
            }
          : undefined
      }
      onPointerLeave={Platform.OS === 'web' ? () => onHoverChange?.(null) : undefined}
    >
      <View {...webRailProps} pointerEvents="none" style={styles.rail}>
        <View style={[styles.fill, { width: percent }]} />
        {introFraction !== null &&
        introFraction !== undefined &&
        introFraction > 0 &&
        introFraction < 0.5 ? (
          <View style={[styles.skipDot, styles.introDot, { left: `${introFraction * 100}%` }]} />
        ) : null}
        {outroFraction !== null &&
        outroFraction !== undefined &&
        outroFraction > 0.5 &&
        outroFraction < 1 ? (
          <View style={[styles.skipDot, styles.outroDot, { left: `${outroFraction * 100}%` }]} />
        ) : null}
        <View
          {...webThumbProps}
          style={[
            styles.thumb,
            { left: percent },
            Platform.OS === 'web'
              ? ({
                  boxShadow:
                    '0 0 0 3px rgba(53, 211, 148, 0.28), 0 2px 6px rgba(0, 0, 0, 0.45)',
                } as object)
              : null,
          ]}
        />
      </View>

      {Platform.OS === 'web' ? (
        <div
          role="slider"
          tabIndex={maximum > 0 ? 0 : -1}
          aria-label="播放进度"
          aria-valuemin={0}
          aria-valuemax={Math.max(0, Math.round(maximum))}
          aria-valuenow={Math.max(0, Math.round(value))}
          aria-valuetext={formatVideoTime(value)}
          aria-disabled={maximum <= 0}
          data-testid="video-timeline-scrubber"
          onPointerDown={(event) => {
            if (maximum <= 0 || event.button !== 0) return;
            if (!event.isPrimary) { end(false); return; }
            event.stopPropagation();
            event.preventDefault();
            onInteract?.();
            const el = event.currentTarget;
            try {
              el.setPointerCapture(event.pointerId);
            } catch {
              // Ignore synthetic pointer events without an active pointerId.
            }
            pointerRef.current = event.pointerId;
            const ratio = computeWebRatioFromClientX(el, event.clientX);
            if (ratio !== null) {
              onHoverChange?.(null);
              preview(ratio * maximum);
            }
          }}
          onPointerMove={(event) => {
            if (pointerRef.current !== event.pointerId || maximum <= 0) return;
            event.stopPropagation();
            const ratio = computeWebRatioFromClientX(event.currentTarget, event.clientX);
            if (ratio !== null) {
              onHoverChange?.(null);
              preview(ratio * maximum);
            }
          }}
          onPointerUp={(event) => {
            if (pointerRef.current !== event.pointerId) return;
            event.stopPropagation();
            const el = event.currentTarget;
            const ratio = computeWebRatioFromClientX(el, event.clientX);
            if (ratio !== null && maximum > 0) {
              preview(ratio * maximum);
            }
            try {
              if (el.hasPointerCapture?.(event.pointerId)) {
                el.releasePointerCapture(event.pointerId);
              }
            } catch {
              // Ignore release errors on synthetic events.
            }
            end(true);
          }}
          onPointerCancel={(event) => {
            if (pointerRef.current !== event.pointerId) return;
            event.stopPropagation();
            try {
              if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
                event.currentTarget.releasePointerCapture(event.pointerId);
              }
            } catch {
              // Ignore release errors.
            }
            end(false);
          }}
          onLostPointerCapture={(event) => {
            if (pointerRef.current === event.pointerId) end(false);
          }}
          onClick={(event) => {
            event.stopPropagation();
          }}
          onKeyDown={(event) => {
            if (maximum <= 0) return;
            const step = event.shiftKey ? 30 : 5;
            if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
              event.preventDefault();
              event.stopPropagation();
              onCommit(Math.min(maximum, value + step));
              onInteract?.();
            } else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
              event.preventDefault();
              event.stopPropagation();
              onCommit(Math.max(0, value - step));
              onInteract?.();
            } else if (event.key === 'Home') {
              event.preventDefault();
              event.stopPropagation();
              onCommit(0);
              onInteract?.();
            } else if (event.key === 'End') {
              event.preventDefault();
              event.stopPropagation();
              onCommit(maximum);
              onInteract?.();
            }
          }}
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            cursor: maximum > 0 ? 'pointer' : 'default',
            touchAction: 'none',
            userSelect: 'none',
            WebkitUserSelect: 'none',
            outline: 'none',
          }}
        />
      ) : (
        <View
          testID="video-timeline-scrubber"
          style={StyleSheet.absoluteFill}
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel="播放进度"
          accessibilityValue={{ min: 0, max: maximum, now: value, text: formatVideoTime(value) }}
          accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
          onAccessibilityAction={(event) => {
            const amount = 10 * (event.nativeEvent.actionName === 'increment' ? 1 : -1);
            onCommit(Math.min(maximum, Math.max(0, value + amount)));
          }}
          onStartShouldSetResponder={() => maximum > 0}
          onStartShouldSetResponderCapture={() => maximum > 0}
          onResponderTerminationRequest={() => false}
          onResponderGrant={handleNativeGrant}
          onResponderMove={handleNativeMove}
          onResponderRelease={() => end(true)}
          onResponderTerminate={() => end(false)}
        />
      )}
    </View>
  );
}

function VerticalVolumeTrack({
  value,
  onChange,
  onToggleMute,
  muted,
}: {
  value: number;
  onChange: (next: number) => void;
  onToggleMute: () => void;
  muted: boolean;
}) {
  const heightRef = useRef(96);
  const pct = Math.round((muted ? 0 : value) * 100);

  const handleTouch = (event: GestureResponderEvent) => {
    const h = heightRef.current || 96;
    const ratio = 1 - Math.min(1, Math.max(0, event.nativeEvent.locationY / h));
    onChange(Number(ratio.toFixed(2)));
  };

  return (
    <View style={styles.volPopInner}>
      <Text style={styles.volPctText}>{pct}</Text>
      <View
        style={styles.volTrackArea}
        onLayout={(e) => {
          if (e.nativeEvent.layout.height > 0) heightRef.current = e.nativeEvent.layout.height;
        }}
        onStartShouldSetResponder={() => true}
        onResponderGrant={handleTouch}
        onResponderMove={handleTouch}
      >
        <View pointerEvents="none" style={styles.volRail}>
          <View style={[styles.volFill, { height: `${pct}%` }]} />
        </View>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={muted ? '取消静音' : '静音'}
        onPress={onToggleMute}
        style={({ pressed }) => [styles.volMuteBtn, pressed && styles.pressed]}
      >
        <Text style={[styles.volMuteText, muted && { color: MINT_TEXT }]}>
          {muted ? '恢复' : '静音'}
        </Text>
      </Pressable>
    </View>
  );
}

interface OverlayProps {
  controls: VideoPlayerDisplayControls | null;
  title: string;
  isLive: boolean;
  hasEpisodes: boolean;
  hasLines: boolean;
  activeLineLabel?: string | null;
  fullScreen: boolean;
  rotated?: boolean;
  safeInsets?: { top: number; bottom: number; left: number; right: number };
  wideTheater?: boolean;
  onToggleWideTheater?: () => void;
  showBackButton?: boolean;
  /** 手机竖屏下由外部视频下方磨砂抽屉承接倍速/线路/设置/选集 */
  useExternalPane?: boolean;
  playbackRate: number;
  boostPlaybackRate?: number | null;
  onLongPressBoostChange?: (active: boolean) => void;
  onBoostRateChange?: (rate: number | null) => void;
  brightness?: number;
  useSoftwareBrightnessDimmer?: boolean;
  onBrightnessChange?: (level: number) => void;
  aspectMode?: 'contain' | 'cover';
  onAspectModeChange?: (mode: 'contain' | 'cover') => void;
  /** 画中画和键盘上方的小画幅只展示视频，避免上下两排控件重叠。 */
  hideControls?: boolean;
  skipIntroSec?: number;
  skipOutroSec?: number;
  hasActiveTimer?: boolean;
  pane: PlayerPane;
  onPane: (pane: PlayerPane) => void;
  onBack: () => void;
  onFullScreen: () => void;
  onSelectRate: (rate: number) => void;
  onEpisodes: () => void;
  onPrevious?: () => void;
  onNext?: () => void;
  onPip?: () => void;
  onExternal?: () => void;
  children?: React.ReactNode;
  toast: string | null;
  initialPosition: number;
  timelineRef: React.Ref<VideoTimeline>;
}

export interface VideoTimeline {
  update: (currentSec: number, durationSec: number) => void;
}

export function VideoPlayerOverlay({
  controls,
  title,
  isLive,
  hasEpisodes,
  hasLines,
  fullScreen,
  rotated = false,
  safeInsets,
  wideTheater = false,
  onToggleWideTheater,
  showBackButton = true,
  useExternalPane = false,
  playbackRate,
  boostPlaybackRate = null,
  onLongPressBoostChange,
  onBoostRateChange,
  brightness = 1,
  useSoftwareBrightnessDimmer = Platform.OS === 'web',
  onBrightnessChange,
  aspectMode = 'contain',
  onAspectModeChange,
  hideControls = false,
  skipIntroSec = 0,
  skipOutroSec = 0,
  hasActiveTimer = false,
  pane,
  onPane,
  onBack,
  onFullScreen,
  onSelectRate,
  onEpisodes,
  onNext,
  onPip,
  onExternal,
  children,
  toast,
  initialPosition,
  timelineRef,
}: OverlayProps): React.JSX.Element {
  const reduceMotion = useReduceMotion();
  const [size, setSize] = useState({ width: 640, height: 360 });
  const [clockWidth, setClockWidth] = useState(0);
  const { fontScale } = useWindowDimensions();
  const [hudMounted, setHudMounted] = useState(true);
  const [scrub, setScrub] = useState<number | null>(null);
  const scrubOrigin = useRef<number | null>(null);
  const scrubKeepHiddenRef = useRef(false);
  const seek = useSeekPreview();
  const seeking = seek.source !== null;
  const onTimelinePreview = (seconds: number | null, cancelled = false) => {
    setScrub(seconds);
    if (seconds === null) {
      scrubOrigin.current = null;
      const keepControlsHidden = scrubKeepHiddenRef.current;
      scrubKeepHiddenRef.current = false;
      if (cancelled) seek.ref.current?.dismiss();
      else seek.ref.current?.finish(keepControlsHidden);
      return;
    }
    scrubOrigin.current ??= time.currentSec;
    seek.ref.current?.show({
      targetSec: seconds,
      durationSec: time.durationSec,
      deltaSec: seconds - scrubOrigin.current,
    }, 'timeline');
  };
  const [hoverTip, setHoverTip] = useState<{ seconds: number; percent: number } | null>(null);
  const [time, setTime] = useState({ currentSec: initialPosition, durationSec: 0 });
  const [screenLocked, setScreenLocked] = useState(false);
  const [clockText, setClockText] = useState(() => formatClockHHMM());
  const [externalOsd, setExternalOsd] = useState<VideoExternalOsd | null>(null);
  const osdSeqRef = useRef(0);
  const hudAnim = useRef(new Animated.Value(1)).current;
  const popoverAnim = useRef(new Animated.Value(0)).current;
  const pausedOrbAnim = useRef(new Animated.Value(0)).current;
  const keyRightHoldTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const keyRightBoostActiveRef = useRef(false);

  const emitOsd = useCallback((payload: VideoExternalOsdPayload) => {
    osdSeqRef.current += 1;
    setExternalOsd({ ...payload, id: osdSeqRef.current });
  }, []);

  const ready = Boolean(controls?.ready);
  const playing = Boolean(controls?.playing);
  const isBoosting = boostPlaybackRate !== null;
  const small = size.width < 560 || size.height < 280;
  const fsInsets = resolveOverlaySafeInsets({ fullScreen, rotated, safeInsets });
  const shortViewport = fullScreen && size.height - fsInsets.top - fsInsets.bottom < 206;
  const scrimMode = (small && !fullScreen) || shortViewport;
  const timelineFade = seek.source === 'timeline' ? seek.controlsOpacity : 1;
  const internalPaneActive = Boolean(pane && pane !== 'detail' && !useExternalPane);
  const { visible, paused, shouldShowHud, hide, reveal, applyBoostRate } = useVideoOverlayControls({
    ready, playing, buffering: Boolean(controls?.buffering), waitingForData: controls?.waitingForData,
    dragging: scrub !== null || seeking,
    boosting: isBoosting, fullScreen, screenLocked, paneActive: internalPaneActive,
    onBoostRateChange, onLongPressBoostChange,
  });
  const suppressHoverRevealUntilRef = useRef(0);
  const lastMousePosRef = useRef<{ x: number; y: number } | null>(null);
  const suppressHoverReveal = useCallback((cooldownMs = 1600) => {
    suppressHoverRevealUntilRef.current = Math.max(
      suppressHoverRevealUntilRef.current,
      Date.now() + cooldownMs,
    );
    lastMousePosRef.current = null;
  }, []);
  const hideQuietly = useCallback((cooldownMs = 1600) => {
    suppressHoverReveal(cooldownMs);
    hide();
  }, [suppressHoverReveal, hide]);

  const prevPlaybackRateRef = useRef<number>(playbackRate);
  const playbackRateHideCtxRef = useRef({ playing, internalPaneActive, hideQuietly });
  playbackRateHideCtxRef.current = { playing, internalPaneActive, hideQuietly };
  useEffect(() => {
    if (Math.abs(prevPlaybackRateRef.current - playbackRate) < 0.01) return;
    prevPlaybackRateRef.current = playbackRate;
    if (!isLive && ready) {
      emitOsd({ kind: 'speed', rate: playbackRate });
      if (
        playbackRateHideCtxRef.current.playing &&
        !playbackRateHideCtxRef.current.internalPaneActive
      ) {
        playbackRateHideCtxRef.current.hideQuietly();
      }
    }
  }, [playbackRate, isLive, ready, emitOsd]);

  const wasBoostingRef = useRef(isBoosting);
  useEffect(() => {
    const was = wasBoostingRef.current;
    wasBoostingRef.current = isBoosting;
    if (was && !isBoosting) {
      suppressHoverReveal(1600);
    }
  }, [isBoosting, suppressHoverReveal]);
  const resolution = controls?.resolution;
  // Use the actual short edge for portrait and cropped widescreen frames.
  const quality = resolution && !controls?.quality?.sourceSizeOnly
    ? `${Math.min(resolution.width, resolution.height)}P` : null;
  const current = scrub ?? time.currentSec;
  const duration = time.durationSec;
  const muted = Boolean(controls?.muted || controls?.volume === 0);
  const settingsActive = skipIntroSec > 0 || skipOutroSec > 0 || hasActiveTimer;

  const endBoost = useCallback(() => {
    if (keyRightHoldTimerRef.current) {
      clearTimeout(keyRightHoldTimerRef.current);
      keyRightHoldTimerRef.current = null;
    }
    keyRightBoostActiveRef.current = false;
    applyBoostRate(null);
  }, [applyBoostRate]);

  useEffect(() => {
    if (!playing || screenLocked || internalPaneActive || isLive) {
      endBoost();
    }
  }, [playing, screenLocked, internalPaneActive, isLive, endBoost]);

  useEffect(() => {
    if (Platform.OS !== 'web' || !isBoosting) return;
    const handleGlobalRelease = () => endBoost();
    window.addEventListener('pointerup', handleGlobalRelease);
    window.addEventListener('pointercancel', handleGlobalRelease);
    window.addEventListener('blur', handleGlobalRelease);
    return () => {
      window.removeEventListener('pointerup', handleGlobalRelease);
      window.removeEventListener('pointercancel', handleGlobalRelease);
      window.removeEventListener('blur', handleGlobalRelease);
    };
  }, [isBoosting, endBoost]);

  useEffect(() => () => endBoost(), [endBoost]);

  // Web 端完整键盘快捷键 + 同步冰玻 OSD 视觉提示（捕获阶段优先处理并 preventDefault，避免与底层 video 重复触发）
  const kbStateRef = useRef({
    ready,
    playing,
    isLive,
    screenLocked,
    internalPaneActive,
    current,
    duration,
    muted,
    playbackRate,
    controls,
    onSelectRate,
    onNext,
    closePane: () => onPane(null),
  });
  kbStateRef.current = {
    ready,
    playing,
    isLive,
    screenLocked,
    internalPaneActive,
    current,
    duration,
    muted,
    playbackRate,
    controls,
    onSelectRate,
    onNext,
    closePane: () => onPane(null),
  };

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined' || hideControls) return;

    const isEditable = (target: EventTarget | null) => {
      const el = target as HTMLElement | null;
      return Boolean(el?.isContentEditable || el?.closest?.('input, textarea, select'));
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || isEditable(event.target)) return;
      const st = kbStateRef.current;
      if (!st.ready || !st.controls) return;
      const key = event.key;

      if (key === 'Escape' && st.internalPaneActive) {
        event.preventDefault();
        event.stopPropagation();
        st.closePane();
        return;
      }
      if (st.screenLocked) return;

      if (key === ' ' || key === 'k' || key === 'K') {
        if (event.repeat) return;
        event.preventDefault();
        event.stopPropagation();
        st.controls.togglePlayback();
        emitOsd({ kind: 'badge', label: st.playing ? '已暂停' : '继续播放' });
        return;
      }

      if (key === 'ArrowUp' || key === 'ArrowDown') {
        event.preventDefault();
        event.stopPropagation();
        const baseVol = st.muted ? 0 : st.controls.volume;
        const delta = key === 'ArrowUp' ? 0.05 : -0.05;
        const nextVol = Math.round(Math.max(0, Math.min(1, baseVol + delta)) * 100) / 100;
        st.controls.setVolume(nextVol);
        emitOsd({ kind: 'volume', value: nextVol, muted: nextVol <= 0.001 });
        return;
      }

      if (key === 'm' || key === 'M') {
        if (event.repeat) return;
        event.preventDefault();
        event.stopPropagation();
        const willMute = !st.muted;
        st.controls.toggleMute();
        emitOsd({
          kind: 'volume',
          value: willMute ? 0 : Math.max(0.1, st.controls.volume || 1),
          muted: willMute,
        });
        return;
      }

      if ((key === 'ArrowLeft' || key === 'ArrowRight') && !st.isLive && st.duration > 0) {
        event.preventDefault();
        event.stopPropagation();
        if (key === 'ArrowRight' && !event.repeat && st.playing) {
          if (keyRightHoldTimerRef.current) clearTimeout(keyRightHoldTimerRef.current);
          keyRightHoldTimerRef.current = setTimeout(() => {
            keyRightHoldTimerRef.current = null;
            keyRightBoostActiveRef.current = true;
            applyBoostRate(computeLongPressBoostRate(kbStateRef.current.playbackRate));
          }, 280);
          return;
        }
        if (key === 'ArrowRight' && (event.repeat || keyRightBoostActiveRef.current)) {
          return;
        }
        const delta = key === 'ArrowLeft' ? -5 : 5;
        const target = Math.max(0, Math.min(st.duration, st.current + delta));
        st.controls.seekTo(target);
        setTime({ currentSec: target, durationSec: st.duration });
        emitOsd({ kind: 'seek', targetSec: target, durationSec: st.duration, deltaSec: target - st.current });
        return;
      }

      if ((key === '[' || key === ']') && !st.isLive) {
        event.preventDefault();
        event.stopPropagation();
        const ascRates = [0.5, 0.75, 1, 1.25, 1.5, 2];
        const curIdx = ascRates.reduce(
          (best, r, idx) =>
            Math.abs(r - st.playbackRate) < Math.abs((ascRates[best] ?? 1) - st.playbackRate)
              ? idx
              : best,
          2
        );
        const nextIdx = Math.max(0, Math.min(ascRates.length - 1, curIdx + (key === ']' ? 1 : -1)));
        const nextRate = ascRates[nextIdx] ?? 1;
        if (Math.abs(nextRate - st.playbackRate) >= 0.01) {
          st.onSelectRate(nextRate);
        } else {
          emitOsd({ kind: 'speed', rate: nextRate });
        }
        return;
      }

      if (!st.isLive && st.duration > 0 && /^[0-9]$/.test(key)) {
        event.preventDefault();
        event.stopPropagation();
        const digit = Number(key);
        const target = Math.round((digit / 10) * st.duration);
        st.controls.seekTo(target);
        setTime({ currentSec: target, durationSec: st.duration });
        emitOsd({
          kind: 'seek',
          targetSec: target,
          durationSec: st.duration,
          deltaSec: target - st.current,
        });
        return;
      }

      if ((key === 'n' || key === 'N') && !event.repeat && st.onNext) {
        event.preventDefault();
        event.stopPropagation();
        st.onNext();
      }
    };

    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key !== 'ArrowRight') return;
      const st = kbStateRef.current;
      if (keyRightHoldTimerRef.current) {
        clearTimeout(keyRightHoldTimerRef.current);
        keyRightHoldTimerRef.current = null;
        if (st.ready && st.controls && !st.isLive && st.duration > 0 && !st.screenLocked) {
          const target = Math.max(0, Math.min(st.duration, st.current + 5));
          st.controls.seekTo(target);
          setTime({ currentSec: target, durationSec: st.duration });
          emitOsd({ kind: 'seek', targetSec: target, durationSec: st.duration, deltaSec: target - st.current });
        }
      }
      if (keyRightBoostActiveRef.current) {
        keyRightBoostActiveRef.current = false;
        applyBoostRate(null);
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
    };
  }, [hideControls, emitOsd, applyBoostRate]);

  useEffect(() => {
    if (!fullScreen) {
      setScreenLocked(false);
      return;
    }
    setClockText(formatClockHHMM());
    const id = setInterval(() => setClockText(formatClockHHMM()), 30_000);
    return () => clearInterval(id);
  }, [fullScreen]);

  React.useImperativeHandle(
    timelineRef,
    () => ({
      update(currentSec, durationSec) {
        if (isLive) return;
        setTime((previous) => {
          const nextDuration =
            Number.isFinite(durationSec) && durationSec > 0 ? durationSec : previous.durationSec;
          return previous.currentSec === currentSec && previous.durationSec === nextDuration
            ? previous
            : { currentSec, durationSec: nextDuration };
        });
      },
    }),
    [isLive]
  );

  useEffect(() => {
    if (!shouldShowHud || !ready || isLive || scrub !== null) {
      setHoverTip(null);
    }
  }, [shouldShowHud, ready, isLive, scrub]);

  useEffect(() => {
    ensureVideoFrostedWebCss();
  }, []);

  useEffect(() => {
    if (shouldShowHud) {
      setHudMounted(true);
    }
    const animation =
      shouldShowHud && !reduceMotion
        ? Animated.spring(hudAnim, {
            toValue: 1,
            tension: 210,
            friction: 22,
            useNativeDriver: Platform.OS !== 'web',
          })
        : Animated.timing(hudAnim, {
            toValue: shouldShowHud ? 1 : 0,
            duration: reduceMotion ? 90 : shouldShowHud ? 150 : 155,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: Platform.OS !== 'web',
          });
    animation.start(({ finished }) => {
      if (finished && !shouldShowHud) {
        setHudMounted(false);
      }
    });
    return () => animation.stop();
  }, [hudAnim, shouldShowHud, reduceMotion]);

  useEffect(() => {
    if (!internalPaneActive) {
      popoverAnim.setValue(0);
      return;
    }
    popoverAnim.setValue(0);
    const anim = reduceMotion
      ? Animated.timing(popoverAnim, {
          toValue: 1,
          duration: 110,
          useNativeDriver: Platform.OS !== 'web',
        })
      : Animated.spring(popoverAnim, {
          toValue: 1,
          tension: 230,
          friction: 21,
          useNativeDriver: Platform.OS !== 'web',
        });
    anim.start();
    return () => anim.stop();
  }, [internalPaneActive, pane, popoverAnim, reduceMotion]);

  const showPausedOrb = Boolean(
    paused && controls && !screenLocked &&
    !internalPaneActive && !seeking && !controls.outroCountdownActive
  );
  useEffect(() => {
    if (!showPausedOrb) {
      pausedOrbAnim.setValue(0);
      return;
    }
    pausedOrbAnim.setValue(0);
    const anim = reduceMotion
      ? Animated.timing(pausedOrbAnim, {
          toValue: 1,
          duration: 100,
          useNativeDriver: Platform.OS !== 'web',
        })
      : Animated.spring(pausedOrbAnim, {
          toValue: 1,
          tension: 220,
          friction: 17,
          useNativeDriver: Platform.OS !== 'web',
        });
    anim.start();
    return () => anim.stop();
  }, [showPausedOrb, pausedOrbAnim, reduceMotion]);

  const topHudTranslateY = hudAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [reduceMotion ? 0 : -12, 0],
  });
  const bottomHudTranslateY = hudAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [reduceMotion ? 0 : 16, 0],
  });
  const hudScale = hudAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [reduceMotion ? 1 : 0.975, 1],
  });
  const popoverTranslateY = popoverAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [reduceMotion ? 0 : 12, 0],
  });
  const popoverScale = popoverAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [reduceMotion ? 1 : 0.95, 1],
  });
  const sideDrawerTranslateX = popoverAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [reduceMotion ? 0 : 28, 0],
  });
  const pausedOrbScale = pausedOrbAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [reduceMotion ? 1 : 0.82, 1],
  });

  const togglePane = (target: PlayerPane) => {
    reveal();
    onPane(pane === target ? null : target);
  };

  const close = () => onPane(null);
  const webCtrlProps = Platform.OS === 'web' ? ({ dataSet: { txCtrl: '1' } } as object) : {};
  const webGearCtrlProps = Platform.OS === 'web' ? ({ dataSet: { txCtrl: '1', txGear: '1' } } as object) : {};
  const webExpandCtrlProps = Platform.OS === 'web' ? ({ dataSet: { txCtrl: '1', txExpand: '1' } } as object) : {};
  const webOrbProps = Platform.OS === 'web' ? ({ dataSet: { txOrb: '1' } } as object) : {};
  const webGrainProps = Platform.OS === 'web' ? ({ dataSet: { videoFrostedGrain: '1', cinemaGlass: '1' } } as object) : {};
  const webCinemaGlassProps = Platform.OS === 'web' ? ({ dataSet: { cinemaGlass: '1' } } as object) : {};
  const pillBackdropProps = getCinemaNativeBackdropProps('pill');
  const dockBackdropProps = getCinemaNativeBackdropProps('dock');
  const orbBackdropProps = getCinemaNativeBackdropProps('orb');
  const popoverBackdropProps = getCinemaNativeBackdropProps('popover');
  const paneBackdropProps = getCinemaNativeBackdropProps('pane');
  // 所有影院浮层容器内部均挂载了 FrostedGlassBackdrop，原生端父容器保持透明避免双层暗底叠加变脏黑
  const nativeTransparentBg = Platform.OS !== 'web' ? { backgroundColor: 'transparent' } : null;
  const cinemaDockStyle = [getCinemaGlassStyle('dock'), nativeTransparentBg];
  const cinemaPopoverStyle = [getCinemaGlassStyle('popover'), nativeTransparentBg];
  const cinemaPaneStyle = [getCinemaGlassStyle('pane'), nativeTransparentBg];
  const cinemaOrbStyle = [getCinemaGlassStyle('orb'), nativeTransparentBg];
  const cinemaPillStyle = [getCinemaGlassStyle('pill'), nativeTransparentBg];

  const introFraction = !isLive && duration > 0 && skipIntroSec > 0 ? skipIntroSec / duration : null;
  const outroFraction =
    !isLive && duration > 0 && skipOutroSec > 0 && duration > skipOutroSec
      ? (duration - skipOutroSec) / duration
      : null;

  const qualityLabel = quality ?? '画质';
  const rateText = Math.abs(playbackRate - 1) < 0.01 ? '倍速' : formatPlaybackRateLabel(playbackRate);
  const rateActive = Math.abs(playbackRate - 1) >= 0.01;
  const showEpisodesInBar = hasEpisodes && (fullScreen || wideTheater);
  // 线路名、倍速和字号都会改变操作栏剩余宽度。按时间区域实测宽度排版，跨小时时保持布局稳定。
  const clockChars = duration >= 36000 ? 8 : duration >= 3600 ? 7 : 5;
  const clockLineWidth = (clockChars * 2 + 2) * 7 * Math.min(1.15, fontScale);
  const stackClocks = clockWidth > 0 && clockWidth < clockLineWidth;

  const handleSurfaceSingleTap = useCallback((desktopMouse: boolean) => {
    if (internalPaneActive) {
      close();
      return;
    }
    if (screenLocked) {
      reveal();
      return;
    }
    if (desktopMouse && controls?.togglePlayback) {
      const wasPlaying = playing;
      controls.togglePlayback();
      if (wasPlaying) reveal();
      else hideQuietly();
    } else if (visible) {
      hideQuietly();
    } else {
      reveal();
    }
  }, [internalPaneActive, screenLocked, controls, playing, visible, reveal, hideQuietly]);

  const clampPopoverRight = (desiredRight: number, popWidth: number) => {
    const targetRight = desiredRight + fsInsets.right;
    if (size.width <= 0) return targetRight;
    const minRight = 12 + fsInsets.right;
    const maxRight = Math.max(minRight, size.width - popWidth - 12 - fsInsets.left);
    return Math.min(Math.max(minRight, targetRight), maxRight);
  };

  const dimmerOpacity = useSoftwareBrightnessDimmer
    ? computeSoftwareDimmerOpacity(brightness)
    : 0;

  if (hideControls) {
    return <View pointerEvents="none" style={StyleSheet.absoluteFill} />;
  }

  return (
    <View
      pointerEvents="box-none"
      style={StyleSheet.absoluteFill}
      onLayout={({ nativeEvent }) =>
        setSize({ width: nativeEvent.layout.width, height: nativeEvent.layout.height })
      }
      onPointerUpCapture={() => {
        if (Platform.OS === 'web') suppressHoverReveal(900);
      }}
      onPointerMove={(event) => {
        if (event.nativeEvent.pointerType !== 'mouse' || event.nativeEvent.buttons) return;
        if (internalPaneActive || isBoosting || seeking) return;
        if (Date.now() < suppressHoverRevealUntilRef.current) return;
        const ne = event.nativeEvent as unknown as { clientX?: number; clientY?: number };
        const x = typeof ne.clientX === 'number' ? ne.clientX : null;
        const y = typeof ne.clientY === 'number' ? ne.clientY : null;
        if (x !== null && y !== null) {
          const prev = lastMousePosRef.current;
          lastMousePosRef.current = { x, y };
          if (!visible && (!prev || Math.hypot(x - prev.x, y - prev.y) < 4)) return;
        }
        reveal();
      }}
    >
      {/* Web / 降级柔光亮度暗幕层（原生窗口亮度生效时保持 0 透明零开销） */}
      {dimmerOpacity > 0.004 ? (
        <View
          pointerEvents="none"
          testID="video-brightness-dimmer"
          style={[
            StyleSheet.absoluteFill,
            { backgroundColor: '#000000', opacity: dimmerOpacity },
          ]}
        />
      ) : null}

      {/* 全端统一手势面 + 冰玻 OSD（PC滚轮/Shift滚轮/双击全屏 + 手机横滑进度/左亮度/右音量/左右双击±10s/长按倍速切档/双指捏合缩放） */}
      {ready && !controls?.outroCountdownActive && !internalPaneActive && controls ? (
        <VideoGestureSurface
          width={size.width}
          height={size.height}
          rotated={rotated}
          isLive={isLive}
          playing={playing}
          screenLocked={screenLocked}
          compact={small}
          topSafeOffset={fsInsets.top}
          currentSec={current}
          durationSec={duration}
          volume={controls.volume}
          muted={muted}
          brightness={brightness}
          normalRate={playbackRate}
          activeBoostRate={boostPlaybackRate}
          aspectMode={aspectMode}
          desktopMouseMode={!small && Platform.OS === 'web'}
          externalOsd={externalOsd}
          seekPreviewRef={seek.ref}
          onSingleTap={handleSurfaceSingleTap}
          onTogglePlayback={() => {
            const wasPlaying = playing;
            controls.togglePlayback();
            if (wasPlaying) reveal();
            else hideQuietly();
          }}
          onDoubleTapFullscreen={onFullScreen}
          onSeekCommit={(seconds) => {
            controls.seekTo(seconds);
            setTime({ currentSec: seconds, durationSec: duration });
            if (playing) hideQuietly();
          }}
          onVolumeChange={(level) => controls.setVolume(level)}
          onBrightnessChange={(level) => onBrightnessChange?.(level)}
          onBoostRateChange={applyBoostRate}
          onAspectModeChange={onAspectModeChange}
        />
      ) : null}

      {ready && !isLive && !internalPaneActive && !controls?.outroCountdownActive && (
        <VideoSeekPreview
          {...seek.props}
          width={size.width}
          top={fsInsets.top}
          left={fsInsets.left}
          right={fsInsets.right}
        />
      )}

      {/* Fullscreen Left Lock Screen Button */}
      {fullScreen && !controls?.outroCountdownActive && !isBoosting && !seeking && visible ? (
        <Pressable
          testID="video-fullscreen-lock"
          accessibilityRole="button"
          accessibilityLabel={screenLocked ? '解锁屏幕' : '锁定全屏防误触'}
          onPress={() => setScreenLocked((prev) => !prev)}
          hitSlop={5}
          style={({ pressed }) => [
            styles.lockBtn,
            { left: 14 + fsInsets.left },
            shortViewport && { marginTop: -32 },
            cinemaPillStyle,
            pressed && styles.pressed,
          ]}
        >
          <FrostedGlassBackdrop variant="cinema" kind="pill" borderRadius={20} rotated={rotated} webStyleHandled {...pillBackdropProps} />
          <View style={styles.zAbove}>
            <LockIcon locked={screenLocked} size={16} />
          </View>
        </Pressable>
      ) : null}

      {/* CENTER PAUSED PLAY ORB: ONLY rendered when PAUSED — compact 48px on phone card so faces & bottom bar breathe! */}
      {showPausedOrb && controls ? (
        <Animated.View
          pointerEvents="box-none"
          style={[
            styles.pausedPlayOrb,
            scrimMode && styles.pausedPlayOrbCompact,
            (shortViewport || (scrimMode && size.height < 208)) && { marginTop: -36 },
            { opacity: pausedOrbAnim, transform: [{ scale: pausedOrbScale }] },
          ]}
        >
          <Pressable
            {...webOrbProps}
            testID="video-center-paused-play"
            accessibilityRole="button"
            accessibilityLabel="继续播放"
            delayLongPress={LONG_PRESS_BOOST_DELAY_MS}
            onLongPress={() => { /* 由 Pressable 消费长按，保持暂停。 */ }}
            onPress={() => {
              controls.togglePlayback();
              hideQuietly();
            }}
            style={({ pressed }) => [
              StyleSheet.absoluteFill,
              styles.pausedPlayOrbInner,
              scrimMode && styles.pausedPlayOrbInnerCompact,
              cinemaOrbStyle,
              pressed && styles.pressed,
            ]}
          >
            <FrostedGlassBackdrop
              variant="cinema"
              kind="orb"
              borderRadius={scrimMode ? 24 : 29}
              rotated={rotated}
              webStyleHandled
              {...orbBackdropProps}
            />
            <View style={[styles.playTriangleShift, styles.zAbove]}>
              <SymbolIcon name="play" size={scrimMode ? 20 : 25} />
            </View>
          </Pressable>
        </Animated.View>
      ) : null}

      {/* Main Whisper-Clean HUD (Plan A: Scrim-First borderless on compact mobile card <-> smoked frosted capsules on wide/fullscreen) */}
      {!controls?.outroCountdownActive && hudMounted ? (
        <Animated.View
          pointerEvents={shouldShowHud && seek.source !== 'surface' ? 'box-none' : 'none'}
          style={[
            StyleSheet.absoluteFill,
            { opacity: seek.source === 'surface' ? Animated.multiply(hudAnim, seek.controlsOpacity) : hudAnim },
          ]}
          accessibilityElementsHidden={!shouldShowHud || seek.source === 'surface'}
          importantForAccessibility={shouldShowHud && seek.source !== 'surface' ? 'auto' : 'no-hide-descendants'}
        >
          {/* 手机小窗柔和上下影院光幕（彻底替代厚重白边盒子与双层套娃） */}
          {scrimMode ? (
            <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { opacity: timelineFade }]}>
              <LinearGradient
                pointerEvents="none"
                colors={['rgba(6, 9, 13, 0.74)', 'rgba(6, 9, 13, 0.24)', 'rgba(6, 9, 13, 0)']}
                locations={[0, 0.62, 1]}
                style={styles.topScrim}
              />
              {ready && controls ? (
                <LinearGradient
                  pointerEvents="none"
                  colors={['rgba(6, 9, 13, 0)', 'rgba(6, 9, 13, 0.44)', 'rgba(6, 9, 13, 0.86)']}
                  locations={[0, 0.56, 1]}
                  style={styles.bottomScrim}
                />
              ) : null}
            </Animated.View>
          ) : null}

          {/* Top Bar: borderless over scrim on mobile card, soft frosted capsule on wide/fullscreen */}
          <Animated.View
            pointerEvents={seeking ? 'none' : 'box-none'}
            style={[
              styles.topBar,
              { opacity: seek.controlsOpacity },
              scrimMode ? styles.topBarScrim : styles.topBarWide,
              fullScreen && {
                top: (small ? 8 : 14) + fsInsets.top,
                left: (small ? 8 : 14) + fsInsets.left,
                right: (small ? 8 : 14) + fsInsets.right,
              },
              { transform: [{ translateY: topHudTranslateY }, { scale: hudScale }] },
            ]}
          >
            <View
              {...(!scrimMode ? webGrainProps : {})}
              testID="video-hud-top-capsule"
              style={
                scrimMode
                  ? styles.topTitleBorderless
                  : [styles.topTitleCapsule, styles.topTitleCapsuleWide, cinemaPillStyle]
              }
            >
              {!scrimMode ? (
                <FrostedGlassBackdrop
                  variant="cinema"
                  kind="pill"
                  borderRadius={999}
                  rotated={rotated}
                  webStyleHandled
                  {...pillBackdropProps}
                />
              ) : null}
              {showBackButton || fullScreen || small ? (
                <Pressable
                  {...webCtrlProps}
                  hitSlop={resolveTouchHitSlop(32)}
                  accessibilityRole="button"
                  accessibilityLabel={fullScreen ? '退出全屏' : '返回影视'}
                  onPress={onBack}
                  style={({ pressed }) => [
                    styles.topCapsuleBackBtn,
                    scrimMode && styles.topScrimIconBtn,
                    pressed && styles.pressed,
                  ]}
                >
                  <BackIcon color="#FFFFFF" size={scrimMode ? 17 : 18} strokeWidth={2.3} />
                </Pressable>
              ) : null}
              <Text
                numberOfLines={1}
                pointerEvents="none"
                style={[
                  styles.topTitle,
                  scrimMode ? styles.topTitleScrim : styles.topTitleWide,
                ]}
              >
                {controls?.buffering ? '正在缓冲' : title}
              </Text>
            </View>

            {/* 顶部右侧彻底去除重复画质胶囊：全屏仅轻显时钟，小窗仅留极简更多设置圆钮 */}
            <View pointerEvents="box-none" style={styles.topRight}>
              {fullScreen ? (
                <View {...webCinemaGlassProps} style={[styles.topQualityCapsule, cinemaPillStyle]}>
                  <FrostedGlassBackdrop
                    variant="cinema"
                    kind="pill"
                    borderRadius={999}
                    rotated={rotated}
                    webStyleHandled
                    {...pillBackdropProps}
                  />
                  <Text style={[styles.clockText, styles.zAbove]}>{clockText}</Text>
                </View>
              ) : null}
              {onExternal ? (
                <Pressable
                  {...webCtrlProps}
                  {...(!scrimMode ? webCinemaGlassProps : {})}
                  hitSlop={resolveTouchHitSlop(32)}
                  accessibilityRole="button"
                  accessibilityLabel="独立页打开"
                  onPress={onExternal}
                  style={({ pressed }) => [
                    scrimMode ? styles.topScrimIconBtn : [styles.topCircleCapsule, cinemaPillStyle],
                    pressed && styles.pressed,
                  ]}
                >
                  {!scrimMode ? (
                    <FrostedGlassBackdrop
                      variant="cinema"
                      kind="pill"
                      borderRadius={16}
                      rotated={rotated}
                      webStyleHandled
                      {...pillBackdropProps}
                    />
                  ) : null}
                  <View style={styles.zAbove}>
                    <ExternalLinkIcon size={15} color="#FFFFFF" />
                  </View>
                </Pressable>
              ) : null}
              {small && onPip ? (
                <Pressable
                  {...webCtrlProps}
                  {...(!scrimMode ? webCinemaGlassProps : {})}
                  hitSlop={resolveTouchHitSlop(32)}
                  accessibilityRole="button"
                  accessibilityLabel={controls?.pictureInPictureActive ? '退出画中画' : '画中画'}
                  onPress={() => {
                    reveal();
                    onPip();
                  }}
                  style={({ pressed }) => [
                    scrimMode ? styles.topScrimIconBtn : [styles.topCircleCapsule, cinemaPillStyle],
                    pressed && styles.pressed,
                  ]}
                >
                  {!scrimMode ? (
                    <FrostedGlassBackdrop
                      variant="cinema"
                      kind="pill"
                      borderRadius={16}
                      rotated={rotated}
                      webStyleHandled
                      {...pillBackdropProps}
                    />
                  ) : null}
                  <View style={styles.zAbove}>
                    <SymbolIcon
                      name="pip"
                      size={16}
                      color={controls?.pictureInPictureActive ? MINT_TEXT : '#FFFFFF'}
                    />
                  </View>
                </Pressable>
              ) : null}
              {small ? (
                <Pressable
                  {...webCtrlProps}
                  {...(!scrimMode ? webCinemaGlassProps : {})}
                  hitSlop={resolveTouchHitSlop(32)}
                  accessibilityRole="button"
                  accessibilityLabel="播放设置"
                  onPress={() => togglePane('settings')}
                  style={({ pressed }) => [
                    scrimMode ? styles.topScrimIconBtn : [styles.topCircleCapsule, cinemaPillStyle],
                    pressed && styles.pressed,
                  ]}
                >
                  {!scrimMode ? (
                    <FrostedGlassBackdrop
                      variant="cinema"
                      kind="pill"
                      borderRadius={16}
                      rotated={rotated}
                      webStyleHandled
                      {...pillBackdropProps}
                    />
                  ) : null}
                  <View style={styles.zAbove}>
                    <MoreDotsIcon size={16} />
                  </View>
                </Pressable>
              ) : null}
            </View>
          </Animated.View>

          {/* Mouse hover remains local to the timeline. All drags share the top edge. */}
          {ready && controls && !isLive && !seeking && scrub === null && hoverTip !== null ? (
            <View
              pointerEvents="none"
              style={[
                styles.hoverTipAnchor,
                scrimMode ? styles.hoverTipAnchorScrim : styles.hoverTipAnchorWide,
                fullScreen && {
                  bottom: (small ? 94 : 104) + fsInsets.bottom,
                  left: (small ? 18 : 28) + fsInsets.left,
                  right: (small ? 18 : 28) + fsInsets.right,
                },
              ]}
            >
              <View
                style={[
                  styles.hoverTip,
                  cinemaPillStyle,
                  { left: `${hoverTip.percent}%` as unknown as number },
                ]}
              >
                <FrostedGlassBackdrop variant="cinema" kind="pill" borderRadius={999} rotated={rotated} webStyleHandled {...pillBackdropProps} />
                <Text style={[styles.hoverTipText, styles.zAbove]}>
                  {formatVideoTime(hoverTip.seconds)}
                </Text>
              </View>
            </View>
          ) : null}

          {/* Bottom Controls: sleek borderless stack over scrim on mobile card, soft smoked frosted dock on wide/fullscreen */}
          {ready && controls ? (
            <Animated.View
              testID="video-hud-bottom-dock"
              pointerEvents="auto"
              onStartShouldSetResponder={() => true}
              style={[
                scrimMode
                  ? styles.bottomScrimDock
                  : [styles.bottomDock, styles.bottomDockWide],
                fullScreen && {
                  bottom: (small ? 8 : 14) + fsInsets.bottom,
                  left: (small ? 8 : 14) + fsInsets.left,
                  right: (small ? 8 : 14) + fsInsets.right,
                },
                { transform: [{ translateY: bottomHudTranslateY }, { scale: hudScale }] },
              ]}
            >
              {!scrimMode ? (
                <Animated.View
                  {...webGrainProps}
                  pointerEvents="none"
                  style={[StyleSheet.absoluteFill, styles.dockSurface, cinemaDockStyle, { opacity: timelineFade }]}
                >
                  <FrostedGlassBackdrop
                    variant="cinema"
                    kind="dock"
                    borderRadius={18}
                    rotated={rotated}
                    webStyleHandled
                    {...dockBackdropProps}
                  />
                </Animated.View>
              ) : null}
              <View pointerEvents="box-none" style={styles.bottomDockContent}>
                {/* Row 1: Sleek 3.5px -> 5.5px Progress Track */}
                {!isLive ? (
                  <View style={styles.timelineWrap}>
                    <TimelineTrack
                      value={current}
                      maximum={duration}
                      rotated={rotated}
                      introFraction={introFraction}
                      outroFraction={outroFraction}
                      onInteract={reveal}
                      onPreview={onTimelinePreview}
                      onHoverChange={setHoverTip}
                      onCommit={(seconds) => {
                        controls.seekTo(seconds);
                        setTime({ currentSec: seconds, durationSec: duration });
                        if (playing) {
                          scrubKeepHiddenRef.current = scrubOrigin.current !== null;
                          hideQuietly();
                        } else {
                          reveal();
                        }
                      }}
                    />
                  </View>
                ) : null}

                {/* Row 2: Crisp Rounded Glass Controls */}
                <Animated.View
                  pointerEvents={seeking && seek.source !== 'shortcut' ? 'none' : 'box-none'}
                  style={[styles.barRow, { opacity: timelineFade }]}
                >
                  {/* Left: Play/Pause | Next | 02:52 / 07:37 */}
                  <View pointerEvents="box-none" style={styles.barLeft}>
                    <Pressable
                      {...webCtrlProps}
                      hitSlop={resolveTouchHitSlop(small ? 32 : 36)}
                      accessibilityRole="button"
                      accessibilityLabel={playing ? '暂停' : '播放'}
                      onPress={() => {
                        const wasPlaying = playing;
                        controls.togglePlayback();
                        if (wasPlaying) reveal();
                        else hideQuietly();
                      }}
                      style={({ pressed }) => [
                        styles.borderlessIconBtn,
                        small && styles.borderlessIconBtnSmall,
                        pressed && styles.pressed,
                      ]}
                    >
                      <SymbolIcon name={playing ? 'pause' : 'play'} size={small ? 16 : 18} />
                    </Pressable>

                    {hasEpisodes ? (
                      <Pressable
                        {...webCtrlProps}
                        hitSlop={resolveTouchHitSlop(small ? 32 : 36)}
                        accessibilityRole="button"
                        accessibilityLabel="下一集"
                        disabled={!onNext}
                        onPress={() => {
                          reveal();
                          onNext?.();
                        }}
                        style={({ pressed }) => [
                          styles.borderlessIconBtn,
                          small && styles.borderlessIconBtnSmall,
                          !onNext && styles.disabled,
                          pressed && styles.pressed,
                        ]}
                      >
                        <SymbolIcon name="next" size={small ? 15 : 17} />
                      </Pressable>
                    ) : null}

                    {isLive ? (
                      <View style={styles.liveWrap}>
                        <View style={styles.liveDot} />
                        <Text style={styles.liveText}>直播</Text>
                      </View>
                    ) : (
                      <View
                        style={styles.timeSlot}
                        onLayout={({ nativeEvent }) => setClockWidth(Math.floor(nativeEvent.layout.width))}
                      >
                        <Text
                          numberOfLines={stackClocks ? 2 : 1}
                          maxFontSizeMultiplier={1.15}
                          adjustsFontSizeToFit
                          minimumFontScale={0.85}
                          style={[styles.timeText, stackClocks && styles.timeStack]}
                        >
                          {formatVideoTime(current)}
                          <Text style={styles.timeDim}>
                            {stackClocks ? '\n' : ' / '}
                            {duration > 0 ? formatVideoTime(duration) : '--:--'}
                          </Text>
                        </Text>
                      </View>
                    )}
                  </View>

                  {/* Right: 选集 · 1080P · 倍速 · 🔊 · ⚙ · PiP · 宽屏 · 全屏 */}
                  <View pointerEvents="box-none" style={styles.barRight}>
                    {showEpisodesInBar ? (
                      <Pressable
                        {...webCtrlProps}
                        hitSlop={resolveTouchHitSlop(36)}
                        accessibilityRole="button"
                        accessibilityLabel="选集"
                        onPress={() => {
                          reveal();
                          onEpisodes();
                        }}
                        style={({ pressed }) => [styles.txTextBtn, small && styles.txTextBtnSmall, pressed && styles.pressed]}
                      >
                        <Text style={[styles.txText, pane === 'episodes' && styles.txTextActive]}>
                          选集
                        </Text>
                      </Pressable>
                    ) : null}

                    {hasLines || controls ? (
                      <Pressable
                        {...webCtrlProps}
                        testID="video-bar-quality-btn"
                        hitSlop={resolveTouchHitSlop(36)}
                        accessibilityRole="button"
                        accessibilityLabel="清晰度与播放线路"
                        onPress={() => togglePane('lines')}
                        style={({ pressed }) => [
                          styles.txTextBtn,
                          small && styles.txTextBtnSmall,
                          pressed && styles.pressed,
                        ]}
                      >
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.txText,
                            small && styles.txTextSmall,
                            quality ? styles.txQualityTint : null,
                            pane === 'lines' && styles.txTextActive,
                          ]}
                        >
                          {qualityLabel}
                        </Text>
                      </Pressable>
                    ) : null}

                    {!isLive ? (
                      <Pressable
                        {...webCtrlProps}
                        hitSlop={resolveTouchHitSlop(36)}
                        accessibilityRole="button"
                        accessibilityLabel="播放倍速"
                        testID="video-bar-speed-btn"
                        onPress={() => togglePane('speed')}
                        style={({ pressed }) => [
                          styles.txTextBtn,
                          small && styles.txTextBtnSmall,
                          pressed && styles.pressed,
                        ]}
                      >
                        <Text
                          style={[
                            styles.txText,
                            small && styles.txTextSmall,
                            (rateActive || pane === 'speed') &&
                              (playbackRate >= 2.99 ? styles.txTextTurbo : styles.txTextActive),
                          ]}
                        >
                          {rateText}
                        </Text>
                      </Pressable>
                    ) : null}

                    {!small ? (
                      <Pressable
                        {...webCtrlProps}
                        hitSlop={resolveTouchHitSlop(36)}
                        accessibilityRole="button"
                        accessibilityLabel="调节音量"
                        testID="video-bar-volume-btn"
                        onPress={() => togglePane('volume')}
                        style={({ pressed }) => [styles.borderlessIconBtn, pressed && styles.pressed]}
                      >
                        <SymbolIcon
                          name={muted ? 'mute' : 'sound'}
                          size={18}
                          color={pane === 'volume' ? MINT_TEXT : '#FFFFFF'}
                        />
                      </Pressable>
                    ) : null}

                    {!small ? (
                      <Pressable
                        {...webGearCtrlProps}
                        hitSlop={resolveTouchHitSlop(36)}
                        accessibilityRole="button"
                        accessibilityLabel="播放设置"
                        testID="video-bar-settings-btn"
                        onPress={() => togglePane('settings')}
                        style={({ pressed }) => [styles.borderlessIconBtn, pressed && styles.pressed]}
                      >
                        <SettingsIcon
                          size={17}
                          color={pane === 'settings' ? MINT_TEXT : '#FFFFFF'}
                          strokeWidth={1.9}
                        />
                        {settingsActive ? <View style={styles.settingsDot} /> : null}
                      </Pressable>
                    ) : null}

                    {!small && onPip ? (
                      <Pressable
                        {...webCtrlProps}
                        hitSlop={resolveTouchHitSlop(36)}
                        accessibilityRole="button"
                        accessibilityLabel={controls.pictureInPictureActive ? '退出画中画' : '画中画'}
                        onPress={() => {
                          reveal();
                          onPip();
                        }}
                        style={({ pressed }) => [styles.borderlessIconBtn, pressed && styles.pressed]}
                      >
                        <SymbolIcon
                          name="pip"
                          size={17}
                          color={controls.pictureInPictureActive ? MINT_TEXT : '#FFFFFF'}
                        />
                      </Pressable>
                    ) : null}

                    {!small && !fullScreen && onToggleWideTheater ? (
                      <Pressable
                        {...webCtrlProps}
                        hitSlop={resolveTouchHitSlop(36)}
                        accessibilityRole="button"
                        accessibilityLabel={wideTheater ? '展开右侧选集栏' : '切换宽屏剧场'}
                        testID="video-bar-wide-btn"
                        onPress={() => {
                          reveal();
                          onToggleWideTheater();
                        }}
                        style={({ pressed }) => [styles.borderlessIconBtn, pressed && styles.pressed]}
                      >
                        <WideTheaterIcon active={wideTheater} size={17} />
                      </Pressable>
                    ) : null}

                    <Pressable
                      {...webExpandCtrlProps}
                      hitSlop={resolveTouchHitSlop(36)}
                      accessibilityRole="button"
                      accessibilityLabel={fullScreen ? '退出全屏' : '全屏'}
                      onPress={() => {
                        reveal();
                        onFullScreen();
                      }}
                      style={({ pressed }) => [styles.borderlessIconBtn, small && styles.borderlessIconBtnSmall, pressed && styles.pressed]}
                    >
                      <SymbolIcon name={fullScreen ? 'collapse' : 'expand'} size={small ? 16 : 17} />
                    </Pressable>
                  </View>
                </Animated.View>
              </View>
            </Animated.View>
          ) : null}
        </Animated.View>
      ) : null}

      {/* ================================================================
          ANCHORED FLOATING FROSTED POPOVERS (Tencent Video / iQIYI Standard!)
          Only 'episodes' opens a right drawer; Speed / Lines / Volume / Settings
          float compactly right above the bottom bar without walling off the video!
          ================================================================ */}
      {internalPaneActive ? (
        <View style={styles.popoverOverlay} accessibilityViewIsModal>
          <Pressable
            onPress={close}
            style={StyleSheet.absoluteFill}
            accessibilityRole="button"
            accessibilityLabel="收起浮层"
          />

          {pane === 'episodes' ? (
            <Animated.View
              testID="video-cinema-episodes-drawer"
              style={[
                styles.sideDrawer,
                cinemaPaneStyle,
                {
                  width: Math.min(340 + fsInsets.right, Math.max(240, size.width - 40 - fsInsets.left)),
                  opacity: popoverAnim,
                  transform: [{ translateX: sideDrawerTranslateX }],
                },
              ]}
            >
              <FrostedGlassBackdrop variant="cinema" kind="pane" rotated={rotated} webStyleHandled {...paneBackdropProps} />
              <View
                style={[
                  styles.sideDrawerContent,
                  fullScreen && {
                    paddingTop: fsInsets.top,
                    paddingBottom: fsInsets.bottom,
                    paddingRight: fsInsets.right,
                  },
                ]}
              >
                {children}
              </View>
            </Animated.View>
          ) : pane === 'speed' ? (
            <Animated.View
              testID="video-popover-speed"
              style={[
                styles.floatingPopover,
                styles.speedRibbonPopover,
                {
                  right: clampPopoverRight(small ? 14 : 78, SPEED_RIBBON_ESTIMATED_WIDTH),
                  bottom: (fullScreen ? (small ? 72 : 82) : 80) + fsInsets.bottom,
                  maxWidth: Math.max(240, size.width - 24 - fsInsets.left - fsInsets.right),
                  opacity: popoverAnim,
                  transform: [{ translateY: popoverTranslateY }, { scale: popoverScale }],
                },
                cinemaPopoverStyle,
              ]}
            >
              <FrostedGlassBackdrop
                variant="cinema"
                kind="popover"
                borderRadius={999}
                rotated={rotated}
                webStyleHandled
                {...popoverBackdropProps}
              />
              <ScrollView
                horizontal
                bounces={false}
                showsHorizontalScrollIndicator={false}
                style={styles.speedRibbonScroll}
                contentContainerStyle={styles.speedRibbonRow}
              >
                {RATES.map((rate) => {
                  const active = Math.abs(rate - playbackRate) < 0.01;
                  const isTurbo = rate >= 2.99;
                  return (
                    <Pressable
                      key={rate}
                      testID={`video-speed-option-${rate}`}
                      hitSlop={resolveTouchHitSlop(34)}
                      accessibilityRole="button"
                      accessibilityLabel={`切换倍速 ${formatPlaybackRateLabel(rate)}`}
                      accessibilityState={{ selected: active }}
                      onPress={() => {
                        onSelectRate(rate);
                        close();
                        if (playing) hideQuietly();
                      }}
                      style={({ pressed }) => [
                        styles.speedChip,
                        small && styles.speedChipSmall,
                        active && (isTurbo ? styles.speedChipActiveTurbo : styles.speedChipActive),
                        pressed && styles.pressed,
                      ]}
                    >
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.speedChipText,
                          isTurbo && !active && styles.speedChipTextTurboIdle,
                          active && (isTurbo ? styles.speedChipTextTurbo : styles.speedChipTextActive),
                        ]}
                      >
                        {formatPlaybackRateLabel(rate)}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            </Animated.View>
          ) : pane === 'volume' && controls ? (
            <Animated.View
              testID="video-popover-volume"
              style={[
                styles.floatingPopover,
                styles.volumePopover,
                {
                  right: clampPopoverRight(112, 52),
                  bottom: 84 + fsInsets.bottom,
                  opacity: popoverAnim,
                  transform: [{ translateY: popoverTranslateY }, { scale: popoverScale }],
                },
                cinemaPopoverStyle,
              ]}
            >
              <FrostedGlassBackdrop
                variant="cinema"
                kind="popover"
                borderRadius={18}
                rotated={rotated}
                webStyleHandled
                {...popoverBackdropProps}
              />
              <View style={styles.zAbove}>
                <VerticalVolumeTrack
                  value={controls.volume}
                  muted={muted}
                  onChange={(nextVol) => controls.setVolume(nextVol)}
                  onToggleMute={controls.toggleMute}
                />
              </View>
            </Animated.View>
          ) : pane === 'lines' ? (
            <Animated.View
              testID="video-popover-lines"
              style={[
                styles.floatingPopover,
                styles.linesPopover,
                {
                  right: clampPopoverRight(small ? 16 : 172, 310),
                  bottom: (size.height < 300 ? 12 : 84) + fsInsets.bottom,
                  maxWidth: Math.max(168, size.width - 24 - fsInsets.left - fsInsets.right),
                  maxHeight: Math.max(100, size.height - (size.height < 300 ? 24 : 98) - fsInsets.top - fsInsets.bottom),
                  opacity: popoverAnim,
                  transform: [{ translateY: popoverTranslateY }, { scale: popoverScale }],
                },
                cinemaPopoverStyle,
              ]}
            >
              <FrostedGlassBackdrop
                variant="cinema"
                kind="popover"
                borderRadius={18}
                rotated={rotated}
                webStyleHandled
                {...popoverBackdropProps}
              />
              <View style={[styles.popoverBodyGap3, styles.linesPopoverBody]}>
                <Text style={styles.popHeaderLabel}>画质与线路</Text>
                {children}
              </View>
            </Animated.View>
          ) : pane === 'settings' ? (
            <Animated.View
              testID="video-popover-settings"
              style={[
                styles.floatingPopover,
                styles.settingsPopover,
                cinemaPopoverStyle,
                {
                  right: 14 + fsInsets.right,
                  bottom: (fullScreen ? (small ? 70 : 80) : 80) + fsInsets.bottom,
                  maxWidth: Math.max(240, size.width - 24 - fsInsets.left - fsInsets.right),
                  maxHeight: Math.max(168, size.height - (fullScreen ? (small ? 78 : 92) : 92) - fsInsets.top - fsInsets.bottom),
                  opacity: popoverAnim,
                  transform: [{ translateY: popoverTranslateY }, { scale: popoverScale }],
                },
              ]}
            >
              <FrostedGlassBackdrop
                variant="cinema"
                kind="popover"
                borderRadius={18}
                rotated={rotated}
                webStyleHandled
                {...popoverBackdropProps}
              />
              <View style={styles.settingsPopoverBody}>
                <View style={styles.settingsPopHeader}>
                  <Text style={styles.settingsPopTitle}>播放设置</Text>
                  <Text style={styles.settingsPopSub}>按剧集自动记忆</Text>
                </View>
                {children}
              </View>
            </Animated.View>
          ) : null}
        </View>
      ) : null}

      {/* Transient Bottom-Left Cinema Toast (Never blocks face or corner watermarks!) */}
      {toast && !internalPaneActive && !isBoosting && !seeking ? (
        <View
          pointerEvents="none"
          style={[
            styles.toastPill,
            fullScreen && {
              left: 14 + fsInsets.left,
              bottom: 84 + fsInsets.bottom,
            },
            cinemaPillStyle,
          ]}
        >
          <FrostedGlassBackdrop variant="cinema" kind="pill" borderRadius={999} rotated={rotated} webStyleHandled {...pillBackdropProps} />
          <View style={[styles.toastDot, styles.zAbove]} />
          <Text accessibilityLiveRegion="polite" numberOfLines={1} style={[styles.toastText, styles.zAbove]}>
            {toast}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  topScrim: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 64,
  },
  bottomScrim: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    height: 82,
  },
  topBar: {
    position: 'absolute',
    top: 8,
    left: 8,
    right: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  topBarScrim: {
    top: 6,
    left: 10,
    right: 10,
  },
  topBarWide: { top: 14, left: 14, right: 14 },
  topTitleBorderless: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 1,
    minWidth: 0,
    gap: 4,
    minHeight: 34,
  },
  topTitleCapsule: {
    position: 'relative',
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 1,
    minWidth: 0,
    gap: 6,
    minHeight: 36,
    paddingLeft: 8,
    paddingRight: 12,
    borderRadius: 999,
    overflow: 'hidden',
  },
  topTitleCapsuleWide: {
    minHeight: 38,
    paddingLeft: 10,
    paddingRight: 16,
  },
  topCapsuleBackBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: -4,
    zIndex: 1,
  },
  topScrimIconBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 0,
  },
  topRight: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0 },
  topQualityCapsule: {
    position: 'relative',
    minHeight: 32,
    paddingHorizontal: 12,
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    overflow: 'hidden',
  },
  topCircleCapsule: {
    position: 'relative',
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  topTitle: { flexShrink: 1, fontSize: 12, fontWeight: '700', color: 'rgba(255,255,255,0.96)', zIndex: 1 },
  topTitleScrim: {
    fontSize: 13,
    textShadowColor: 'rgba(0, 0, 0, 0.62)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
  },
  topTitleWide: { fontSize: 13 },
  clockText: { fontSize: 11.5, fontWeight: '700', color: 'rgba(255,255,255,0.90)', fontVariant: ['tabular-nums'] },
  zAbove: { zIndex: 1 },
  lockBtn: {
    position: 'absolute',
    left: 14,
    top: '50%',
    marginTop: -20,
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    zIndex: 24,
  },
  pausedPlayOrb: {
    position: 'absolute',
    left: '50%',
    top: '50%',
    marginLeft: -29,
    marginTop: -29,
    width: 58,
    height: 58,
    borderRadius: 29,
    zIndex: 22,
  },
  pausedPlayOrbCompact: {
    marginLeft: -24,
    marginTop: -24,
    width: 48,
    height: 48,
    borderRadius: 24,
  },
  pausedPlayOrbInner: {
    borderRadius: 29,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  pausedPlayOrbInnerCompact: {
    borderRadius: 24,
  },
  playTriangleShift: { marginLeft: 2.5 },
  bottomScrimDock: {
    position: 'absolute',
    left: 10,
    right: 10,
    bottom: 6,
  },
  bottomDock: {
    position: 'absolute',
    left: 8,
    right: 8,
    bottom: 8,
    borderRadius: 16,
    paddingHorizontal: 10,
    paddingTop: 5,
    paddingBottom: 6,
    overflow: 'hidden',
  },
  bottomDockWide: {
    left: 14,
    right: 14,
    bottom: 14,
    borderRadius: 18,
    paddingHorizontal: 15,
    paddingTop: 7,
    paddingBottom: 8,
  },
  dockSurface: { borderRadius: 18, overflow: 'hidden' },
  bottomDockContent: {
    gap: 0,
    zIndex: 1,
  },
  timelineWrap: { position: 'relative' },
  trackHit: { height: 34, justifyContent: 'center', position: 'relative' },
  rail: {
    height: 3,
    borderRadius: 999,
    backgroundColor: 'rgba(255, 255, 255, 0.26)',
    position: 'relative',
  },
  fill: { height: '100%', borderRadius: 999, backgroundColor: MINT },
  skipDot: {
    position: 'absolute',
    width: 4,
    height: 4,
    borderRadius: 2,
    top: -0.5,
    marginLeft: -2,
  },
  introDot: { backgroundColor: 'rgba(255, 255, 255, 0.80)' },
  outroDot: { backgroundColor: AMBER },
  thumb: {
    position: 'absolute',
    width: 11,
    height: 11,
    borderRadius: 5.5,
    backgroundColor: '#FFFFFF',
    borderWidth: 2,
    borderColor: MINT,
    marginLeft: -5.5,
    top: -4,
    opacity: 0.96,
  },
  hoverTipAnchor: {
    position: 'absolute',
    left: 18,
    right: 18,
    bottom: 92,
    height: 24,
    zIndex: 25,
  },
  hoverTipAnchorScrim: {
    left: 16,
    right: 16,
    bottom: 66,
  },
  hoverTipAnchorWide: {
    left: 28,
    right: 28,
    bottom: 98,
  },
  hoverTip: {
    position: 'absolute',
    bottom: 0,
    marginLeft: -25,
    paddingHorizontal: 10,
    paddingVertical: 3.5,
    borderRadius: 999,
    overflow: 'hidden',
    zIndex: 25,
  },
  hoverTipText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  barRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  barLeft: { flexDirection: 'row', alignItems: 'center', gap: 2, flex: 1, minWidth: 0 },
  barRight: { flexDirection: 'row', alignItems: 'center', gap: 2, flexShrink: 0 },
  borderlessIconBtn: {
    position: 'relative',
    width: 36,
    height: 36,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  borderlessIconBtnSmall: {
    width: 32,
    height: 32,
  },
  txTextBtn: {
    minHeight: 36,
    paddingHorizontal: 10,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  txTextBtnSmall: {
    minHeight: 32,
    paddingHorizontal: 6,
    maxWidth: 68,
  },
  txText: {
    color: 'rgba(255, 255, 255, 0.94)',
    fontSize: 12.5,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  txTextSmall: { fontSize: 12 },
  txQualityTint: { color: MINT_TEXT, fontWeight: '700' },
  txTextActive: { color: MINT_TEXT, fontWeight: '700' },
  txTextTurbo: { color: '#F8CB86', fontWeight: '700' },
  settingsDot: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#3EE09F',
  },
  timeSlot: { flex: 1, minWidth: 0, marginLeft: 4 },
  timeText: {
    color: 'rgba(255, 255, 255, 0.94)',
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  timeStack: { fontSize: 11, lineHeight: 14 },
  timeDim: { color: 'rgba(255, 255, 255, 0.56)' },
  liveWrap: { flexDirection: 'row', alignItems: 'center', gap: 5, marginLeft: 5 },
  liveDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#FA7759' },
  liveText: { fontSize: 11.5, fontWeight: '700', color: '#FFFFFF' },
  popoverOverlay: {
    ...StyleSheet.absoluteFill,
    zIndex: 32,
  },
  sideDrawer: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    overflow: 'hidden',
    zIndex: 35,
  },
  sideDrawerContent: {
    flex: 1,
    zIndex: 1,
  },
  floatingPopover: {
    position: 'absolute',
    bottom: 84,
    borderRadius: 18,
    padding: 7,
    overflow: 'hidden',
    zIndex: 35,
  },
  popoverBodyGap2: { gap: 2, zIndex: 1 },
  popoverBodyGap3: { gap: 3, zIndex: 1 },
  popoverBodyGap9: { gap: 9, zIndex: 1 },
  speedRibbonPopover: {
    borderRadius: 999,
    paddingHorizontal: 5,
    paddingVertical: 4,
  },
  speedRibbonScroll: {
    zIndex: 1,
    flexGrow: 0,
  },
  speedRibbonRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flexWrap: 'nowrap',
    gap: 2,
  },
  speedChip: {
    minWidth: 44,
    height: 30,
    paddingHorizontal: 8,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  speedChipSmall: {
    minWidth: 40,
    paddingHorizontal: 6,
  },
  speedChipActive: {
    backgroundColor: 'rgba(53, 211, 148, 0.24)',
    borderWidth: 1,
    borderColor: 'rgba(111, 240, 188, 0.38)',
  },
  speedChipActiveTurbo: {
    backgroundColor: 'rgba(244, 192, 120, 0.24)',
    borderWidth: 1,
    borderColor: 'rgba(248, 203, 134, 0.44)',
  },
  speedChipText: {
    color: 'rgba(255, 255, 255, 0.88)',
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  speedChipTextActive: { color: MINT_TEXT, fontWeight: '800' },
  speedChipTextTurboIdle: { color: 'rgba(248, 203, 134, 0.92)' },
  speedChipTextTurbo: { color: '#F8CB86', fontWeight: '800' },
  volumePopover: {
    right: 112,
    width: 48,
    paddingVertical: 11,
    paddingHorizontal: 6,
  },
  linesPopover: {
    right: 174,
    width: 310,
    padding: 8,
    gap: 3,
  },
  linesPopoverBody: {
    flexShrink: 1,
    minHeight: 0,
  },
  settingsPopover: {
    right: 14,
    width: 316,
    paddingHorizontal: 11,
    paddingVertical: 10,
    borderRadius: 18,
  },
  settingsPopoverBody: {
    flexShrink: 1,
    minHeight: 0,
    gap: 7,
    zIndex: 1,
  },
  popHeaderLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: 'rgba(255, 255, 255, 0.62)',
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  popItem: {
    minHeight: 36,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  popItemActive: { backgroundColor: 'rgba(53, 211, 148, 0.24)' },
  popItemText: {
    color: 'rgba(255, 255, 255, 0.90)',
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  popItemTextActive: { color: MINT_TEXT, fontWeight: '700' },
  volPopInner: { alignItems: 'center', gap: 8 },
  volPctText: { color: '#FFFFFF', fontSize: 11, fontWeight: '700', fontVariant: ['tabular-nums'] },
  volTrackArea: { width: 28, height: 92, alignItems: 'center', justifyContent: 'center' },
  volRail: {
    width: 4.5,
    height: '100%',
    borderRadius: 999,
    backgroundColor: 'rgba(255, 255, 255, 0.26)',
    overflow: 'hidden',
    justifyContent: 'flex-end',
  },
  volFill: { width: '100%', borderRadius: 999, backgroundColor: MINT },
  volMuteBtn: { paddingVertical: 2, paddingHorizontal: 4 },
  volMuteText: { color: 'rgba(255, 255, 255, 0.70)', fontSize: 10.5, fontWeight: '600' },
  settingsPopHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 2,
  },
  settingsPopTitle: { fontSize: 12, fontWeight: '700', color: '#FFFFFF' },
  settingsPopSub: { fontSize: 10.5, color: 'rgba(255, 255, 255, 0.56)' },
  toastPill: {
    position: 'absolute',
    left: 14,
    bottom: 84,
    maxWidth: '82%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    borderRadius: 999,
    paddingHorizontal: 13,
    paddingVertical: 6,
    overflow: 'hidden',
    zIndex: 25,
  },
  toastDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#3EE09F' },
  toastText: { fontSize: 12, fontWeight: '600', color: 'rgba(255, 255, 255, 0.96)' },
  disabled: { opacity: 0.35 },
  pressed: { opacity: 0.68 },
});
