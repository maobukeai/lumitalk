import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  PanResponder,
  Platform,
  StyleSheet,
  Text,
  View,
  type GestureResponderEvent,
  type ViewStyle,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import Svg, { Circle, Path } from 'react-native-svg';
import { FrostedGlassBackdrop } from '../FrostedGlassBackdrop';
import { useReduceMotion } from '../ScreenShell';
import { formatPlaybackRateLabel, getCinemaGlassStyle } from './videoFrostedTheme';
import { LONG_PRESS_BOOST_DELAY_MS } from './videoPlaybackTuning';
import {
  classifyDragGesture,
  computeLevelFromVerticalDrag,
  computeSeekPreviewFromDrag,
  computeTouchDistance,
  computeWheelSeekTarget,
  computeWheelVolume,
  GESTURE_DOUBLE_TAP_BURST_MS,
  GESTURE_DOUBLE_TAP_SEEK_SEC,
  GESTURE_DOUBLE_TAP_WINDOW_MS,
  GESTURE_LONG_PRESS_MOVE_LIMIT_PX,
  isInSystemEdgeGuard,
  mapDeltaToLogical,
  resolveDoubleTapZone,
  resolveLongPressBoostRateFromSlide,
  resolvePinchAspectMode,
  type BoostSlideRate,
  type DragGestureKind,
} from './videoGestureEngine';
import { MAX_WINDOW_BRIGHTNESS, MIN_WINDOW_BRIGHTNESS } from '../../platform/windowBrightness';

const MINT = '#35D394';
const MINT_BRIGHT = '#6FF0BC';
const AMBER = '#F4C078';
const ROSE = '#FF8E82';
const WEB_GESTURE_STYLE_ID = 'lt-video-gesture-osd-css';

const WEB_GESTURE_CSS = `
@keyframes ltVidChevFlow {
  0%, 100% { opacity: 0.30; transform: translateX(-1px); }
  50% { opacity: 1; transform: translateX(2px); }
}
@keyframes ltVidRippleIn {
  0% { opacity: 0; transform: scale(0.84); }
  45% { opacity: 1; transform: scale(1.03); }
  100% { opacity: 1; transform: scale(1); }
}
@keyframes ltVidOsdPop {
  0% { opacity: 0; transform: translateY(6px) scale(0.92); }
  70% { opacity: 1; transform: translateY(-1px) scale(1.02); }
  100% { opacity: 1; transform: translateY(0) scale(1); }
}
[data-lt-vid-chev="1"] { animation: ltVidChevFlow 0.85s ease-in-out 0s infinite; }
[data-lt-vid-chev="2"] { animation: ltVidChevFlow 0.85s ease-in-out 0.14s infinite; }
[data-lt-vid-chev="3"] { animation: ltVidChevFlow 0.85s ease-in-out 0.28s infinite; }
[data-lt-vid-osd="pop"] { animation: ltVidOsdPop 0.20s cubic-bezier(0.22, 1.28, 0.36, 1) both; }
[data-lt-vid-osd="ripple"] { animation: ltVidRippleIn 0.24s cubic-bezier(0.22, 1.25, 0.36, 1) both; }
@media (prefers-reduced-motion: reduce) {
  [data-lt-vid-chev], [data-lt-vid-osd] { animation: none !important; }
}
`;

function ensureWebGestureCss(): void {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return;
  if (document.getElementById(WEB_GESTURE_STYLE_ID)) return;
  const el = document.createElement('style');
  el.id = WEB_GESTURE_STYLE_ID;
  el.textContent = WEB_GESTURE_CSS;
  document.head.appendChild(el);
}

function formatSecClock(sec: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

function formatDeltaLabel(deltaSec: number): string {
  const sign = deltaSec >= 0 ? '+' : '-';
  const abs = Math.abs(Math.round(deltaSec));
  if (abs < 60) return `${sign}${abs}s`;
  return `${sign}${formatSecClock(abs)}`;
}

export type VideoExternalOsdPayload =
  | { kind: 'volume'; value: number; muted: boolean }
  | { kind: 'brightness'; value: number }
  | { kind: 'seek'; targetSec: number; durationSec: number; deltaSec: number }
  | { kind: 'badge'; label: string };

export type VideoExternalOsd = VideoExternalOsdPayload & { id: number };

export interface VideoGestureSurfaceProps {
  width: number;
  height: number;
  rotated?: boolean;
  isLive: boolean;
  playing: boolean;
  screenLocked: boolean;
  disabled?: boolean;
  compact?: boolean;
  topSafeOffset?: number;
  currentSec: number;
  durationSec: number;
  volume: number;
  muted: boolean;
  brightness: number;
  normalRate: number;
  activeBoostRate: number | null;
  aspectMode?: 'contain' | 'cover';
  /** PC 宽屏桌面模式下双击切换全屏；手机或窄屏下左/中/右三分双击 */
  desktopMouseMode?: boolean;
  externalOsd?: VideoExternalOsd | null;
  onSingleTap: () => void;
  onTogglePlayback: () => void;
  onDoubleTapFullscreen?: () => void;
  onSeekCommit: (targetSec: number) => void;
  onVolumeChange: (level: number) => void;
  onBrightnessChange: (level: number) => void;
  onBoostRateChange: (rate: number | null) => void;
  onAspectModeChange?: (mode: 'contain' | 'cover') => void;
  onInteract?: () => void;
  testID?: string;
}

type ActiveDragMode = 'none' | 'seek' | 'brightness' | 'volume' | 'boost' | 'pinch';

function SunGlyph({ size = 16, color = AMBER }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Circle cx={12} cy={12} r={4} stroke={color} strokeWidth={2} />
      <Path
        d="M12 2.5v2.2M12 19.3v2.2M4.9 4.9l1.6 1.6M17.5 17.5l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.9 19.1l1.6-1.6M17.5 6.5l1.6-1.6"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
      />
    </Svg>
  );
}

function VolumeGlyph({
  size = 16,
  muted,
  level,
}: {
  size?: number;
  muted: boolean;
  level: number;
}) {
  const color = muted || level <= 0.01 ? ROSE : MINT_BRIGHT;
  if (muted || level <= 0.01) {
    return (
      <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        <Path
          d="M11 5.5 6.4 9H3.5v6h2.9L11 18.5Z"
          fill={color}
        />
        <Path
          d="m16 9.5 5 5m0-5-5 5"
          stroke={color}
          strokeWidth={2.1}
          strokeLinecap="round"
        />
      </Svg>
    );
  }
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M11 5.5 6.4 9H3.5v6h2.9L11 18.5Z" fill={color} />
      {level > 0.05 ? (
        <Path
          d="M15 9.2a4 4 0 0 1 0 5.6"
          stroke={color}
          strokeWidth={2}
          strokeLinecap="round"
        />
      ) : null}
      {level > 0.5 ? (
        <Path
          d="M18 6.8a7.4 7.4 0 0 1 0 10.4"
          stroke={color}
          strokeWidth={2}
          strokeLinecap="round"
        />
      ) : null}
    </Svg>
  );
}

function TripleChevrons({
  direction = 'right',
  color = MINT_BRIGHT,
  size = 12,
}: {
  direction?: 'left' | 'right';
  color?: string;
  size?: number;
}) {
  const path = direction === 'right' ? 'M9 6l6 6-6 6' : 'M15 6l-6 6 6 6';
  const order = direction === 'right' ? [1, 2, 3] : [3, 2, 1];
  return (
    <View style={styles.chevRow}>
      {order.map((idx, i) => (
        <View
          key={i}
          {...(Platform.OS === 'web'
            ? ({ dataSet: { ltVidChev: String(idx) } } as object)
            : null)}
          style={i > 0 ? styles.chevTight : undefined}
        >
          <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
            <Path
              d={path}
              stroke={color}
              strokeWidth={2.6}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </Svg>
        </View>
      ))}
    </View>
  );
}

const BOOST_TIERS: readonly BoostSlideRate[] = [1.5, 2, 3];

export function VideoGestureSurface({
  width,
  height,
  rotated = false,
  isLive,
  playing,
  screenLocked,
  disabled = false,
  compact = false,
  topSafeOffset = 0,
  currentSec,
  durationSec,
  volume,
  muted,
  brightness,
  normalRate,
  activeBoostRate,
  aspectMode = 'contain',
  desktopMouseMode = false,
  externalOsd = null,
  onSingleTap,
  onTogglePlayback,
  onDoubleTapFullscreen,
  onSeekCommit,
  onVolumeChange,
  onBrightnessChange,
  onBoostRateChange,
  onAspectModeChange,
  onInteract,
  testID = 'video-surface-gesture',
}: VideoGestureSurfaceProps): React.JSX.Element {
  const isWeb = Platform.OS === 'web';
  const reduceMotion = useReduceMotion();
  const hostRef = useRef<React.ComponentRef<typeof View> | null>(null);

  // 实时 OSD 展示状态
  const [seekOsd, setSeekOsd] = useState<{
    targetSec: number;
    durationSec: number;
    deltaSec: number;
    cancelled: boolean;
  } | null>(null);
  const [levelOsd, setLevelOsd] = useState<{
    kind: 'brightness' | 'volume';
    value: number;
    muted?: boolean;
  } | null>(null);
  const [rippleOsd, setRippleOsd] = useState<{
    side: 'left' | 'right';
    totalSec: number;
    nonce: number;
  } | null>(null);
  const [badgeOsd, setBadgeOsd] = useState<{ label: string; nonce: number } | null>(null);

  const osdFadeAnim = useRef(new Animated.Value(0)).current;
  const levelHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seekHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rippleHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const badgeHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 最新值 Refs，避免 PanResponder 闭包陈旧
  const propsRef = useRef({
    width,
    height,
    rotated,
    isLive,
    playing,
    screenLocked,
    disabled,
    currentSec,
    durationSec,
    volume,
    muted,
    brightness,
    normalRate,
    aspectMode,
    desktopMouseMode,
    onSingleTap,
    onTogglePlayback,
    onDoubleTapFullscreen,
    onSeekCommit,
    onVolumeChange,
    onBrightnessChange,
    onBoostRateChange,
    onAspectModeChange,
    onInteract,
  });
  propsRef.current = {
    width,
    height,
    rotated,
    isLive,
    playing,
    screenLocked,
    disabled,
    currentSec,
    durationSec,
    volume,
    muted,
    brightness,
    normalRate,
    aspectMode,
    desktopMouseMode,
    onSingleTap,
    onTogglePlayback,
    onDoubleTapFullscreen,
    onSeekCommit,
    onVolumeChange,
    onBrightnessChange,
    onBoostRateChange,
    onAspectModeChange,
    onInteract,
  };

  // 手势状态机 Refs
  const modeRef = useRef<ActiveDragMode>('none');
  const startLocalXRef = useRef(0);
  const startLocalYRef = useRef(0);
  const edgeGuardedRef = useRef(false);
  const dragStartSecRef = useRef(0);
  const dragStartLevelRef = useRef(0);
  const lastSeekTargetRef = useRef<{ targetSec: number; cancelled: boolean } | null>(null);
  const pinchInitialDistRef = useRef(0);
  const pinchAppliedRef = useRef<'cover' | 'contain' | null>(null);
  const lastBoostTierRef = useRef<BoostSlideRate | null>(null);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const singleTapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTapRef = useRef<{ time: number; x: number; zone: 'rewind' | 'toggle' | 'forward' } | null>(null);
  const burstAccumRef = useRef<{ side: 'left' | 'right'; totalSec: number; until: number } | null>(null);
  const isTouchPointerRef = useRef(Platform.OS !== 'web');

  useEffect(() => {
    ensureWebGestureCss();
  }, []);

  const triggerLightHaptic = useCallback(() => {
    if (Platform.OS !== 'web') {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
  }, []);

  const flashLevelOsd = useCallback(
    (kind: 'brightness' | 'volume', value: number, isMuted = false, holdMs = 880) => {
      if (levelHideTimerRef.current) clearTimeout(levelHideTimerRef.current);
      if (seekHideTimerRef.current) {
        clearTimeout(seekHideTimerRef.current);
        seekHideTimerRef.current = null;
      }
      if (badgeHideTimerRef.current) {
        clearTimeout(badgeHideTimerRef.current);
        badgeHideTimerRef.current = null;
      }
      setSeekOsd(null);
      setBadgeOsd(null);
      setLevelOsd({ kind, value, muted: isMuted });
      if (holdMs > 0) {
        levelHideTimerRef.current = setTimeout(() => {
          levelHideTimerRef.current = null;
          setLevelOsd(null);
        }, holdMs);
      }
    },
    []
  );

  const flashSeekOsd = useCallback(
    (targetSec: number, durSec: number, deltaSec: number, cancelled = false, holdMs = 0) => {
      if (seekHideTimerRef.current) clearTimeout(seekHideTimerRef.current);
      if (levelHideTimerRef.current) {
        clearTimeout(levelHideTimerRef.current);
        levelHideTimerRef.current = null;
      }
      if (badgeHideTimerRef.current) {
        clearTimeout(badgeHideTimerRef.current);
        badgeHideTimerRef.current = null;
      }
      setLevelOsd(null);
      setBadgeOsd(null);
      setSeekOsd({ targetSec, durationSec: durSec, deltaSec, cancelled });
      if (holdMs > 0) {
        seekHideTimerRef.current = setTimeout(() => {
          seekHideTimerRef.current = null;
          setSeekOsd(null);
        }, holdMs);
      }
    },
    []
  );

  const flashBadgeOsd = useCallback((label: string, holdMs = 1100) => {
    if (badgeHideTimerRef.current) clearTimeout(badgeHideTimerRef.current);
    if (levelHideTimerRef.current) {
      clearTimeout(levelHideTimerRef.current);
      levelHideTimerRef.current = null;
    }
    if (seekHideTimerRef.current) {
      clearTimeout(seekHideTimerRef.current);
      seekHideTimerRef.current = null;
    }
    setLevelOsd(null);
    setSeekOsd(null);
    setBadgeOsd({ label, nonce: Date.now() });
    badgeHideTimerRef.current = setTimeout(() => {
      badgeHideTimerRef.current = null;
      setBadgeOsd(null);
    }, holdMs);
  }, []);

  const flashRippleOsd = useCallback((side: 'left' | 'right', totalSec: number) => {
    if (rippleHideTimerRef.current) clearTimeout(rippleHideTimerRef.current);
    setRippleOsd({ side, totalSec, nonce: Date.now() });
    rippleHideTimerRef.current = setTimeout(() => {
      rippleHideTimerRef.current = null;
      setRippleOsd(null);
    }, 620);
  }, []);

  // 响应来自键盘快捷键等外部 OSD 事件
  const lastExternalOsdIdRef = useRef<number>(0);
  useEffect(() => {
    if (!externalOsd || externalOsd.id === lastExternalOsdIdRef.current) return;
    lastExternalOsdIdRef.current = externalOsd.id;
    if (externalOsd.kind === 'volume') {
      flashLevelOsd('volume', externalOsd.value, externalOsd.muted, 900);
    } else if (externalOsd.kind === 'brightness') {
      flashLevelOsd('brightness', externalOsd.value, false, 900);
    } else if (externalOsd.kind === 'seek') {
      flashSeekOsd(externalOsd.targetSec, externalOsd.durationSec, externalOsd.deltaSec, false, 820);
    } else if (externalOsd.kind === 'badge') {
      flashBadgeOsd(externalOsd.label, 1050);
    }
  }, [externalOsd, flashLevelOsd, flashSeekOsd, flashBadgeOsd]);

  const anyOsdActive = Boolean(seekOsd || levelOsd || badgeOsd);
  useEffect(() => {
    Animated.timing(osdFadeAnim, {
      toValue: anyOsdActive ? 1 : 0,
      duration: reduceMotion ? 70 : anyOsdActive ? 140 : 180,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: Platform.OS !== 'web',
    }).start();
  }, [anyOsdActive, osdFadeAnim, reduceMotion]);

  const clearLongPressTimer = useCallback(() => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  }, []);

  const resetGestureSession = useCallback(() => {
    clearLongPressTimer();
    if (modeRef.current === 'boost') {
      propsRef.current.onBoostRateChange(null);
    }
    modeRef.current = 'none';
    edgeGuardedRef.current = false;
    lastSeekTargetRef.current = null;
    pinchInitialDistRef.current = 0;
    pinchAppliedRef.current = null;
    lastBoostTierRef.current = null;
  }, [clearLongPressTimer]);

  useEffect(() => {
    return () => {
      clearLongPressTimer();
      if (singleTapTimerRef.current) clearTimeout(singleTapTimerRef.current);
      if (levelHideTimerRef.current) clearTimeout(levelHideTimerRef.current);
      if (seekHideTimerRef.current) clearTimeout(seekHideTimerRef.current);
      if (rippleHideTimerRef.current) clearTimeout(rippleHideTimerRef.current);
      if (badgeHideTimerRef.current) clearTimeout(badgeHideTimerRef.current);
    };
  }, [clearLongPressTimer]);

  // PC 端鼠标滚轮调音量（±5%）与 Shift+滚轮/横滑触控板微调进度（±5s），阻止页面误滚
  useEffect(() => {
    if (!isWeb) return;
    const el = hostRef.current as unknown as HTMLElement | null;
    if (!el || typeof el.addEventListener !== 'function') return;

    const handleWheel = (event: WheelEvent) => {
      const p = propsRef.current;
      if (p.disabled || p.screenLocked) return;
      const absX = Math.abs(event.deltaX);
      const absY = Math.abs(event.deltaY);
      if (absX < 1 && absY < 1) return;

      event.preventDefault();
      event.stopPropagation();

      const isHorizontalSeek =
        !p.isLive &&
        p.durationSec > 0 &&
        (event.shiftKey || (absX > absY * 1.4 && absX >= 4));

      if (isHorizontalSeek) {
        const delta = event.shiftKey ? event.deltaY || event.deltaX : event.deltaX;
        const targetSec = computeWheelSeekTarget({
          currentSec: p.currentSec,
          durationSec: p.durationSec,
          delta,
        });
        const deltaSec = Math.round(targetSec - p.currentSec);
        p.onSeekCommit(targetSec);
        flashSeekOsd(targetSec, p.durationSec, deltaSec, false, 850);
        return;
      }

      const baseVol = p.muted ? 0 : p.volume;
      const nextVol = computeWheelVolume(baseVol, event.deltaY);
      p.onVolumeChange(nextVol);
      flashLevelOsd('volume', nextVol, nextVol <= 0.001, 900);
    };

    const handlePointerDown = (event: PointerEvent) => {
      isTouchPointerRef.current = event.pointerType !== 'mouse';
    };

    el.addEventListener('wheel', handleWheel, { passive: false });
    el.addEventListener('pointerdown', handlePointerDown, { passive: true });
    return () => {
      el.removeEventListener('wheel', handleWheel);
      el.removeEventListener('pointerdown', handlePointerDown);
    };
  }, [isWeb, flashLevelOsd, flashSeekOsd]);

  const readLocalCoords = (ev: GestureResponderEvent) => {
    const p = propsRef.current;
    const ne = ev.nativeEvent as unknown as {
      locationX?: number;
      locationY?: number;
      offsetX?: number;
      offsetY?: number;
    };
    const lx =
      typeof ne.locationX === 'number' && Number.isFinite(ne.locationX)
        ? ne.locationX
        : typeof ne.offsetX === 'number' && Number.isFinite(ne.offsetX)
          ? ne.offsetX
          : p.width / 2;
    const ly =
      typeof ne.locationY === 'number' && Number.isFinite(ne.locationY)
        ? ne.locationY
        : typeof ne.offsetY === 'number' && Number.isFinite(ne.offsetY)
          ? ne.offsetY
          : p.height / 2;
    return { lx, ly };
  };

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => !propsRef.current.disabled,
        onMoveShouldSetPanResponder: (_ev, gs) =>
          !propsRef.current.disabled && (Math.abs(gs.dx) > 4 || Math.abs(gs.dy) > 4),
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (ev) => {
          const p = propsRef.current;
          if (p.disabled) return;
          clearLongPressTimer();
          modeRef.current = 'none';
          lastSeekTargetRef.current = null;
          pinchAppliedRef.current = null;
          lastBoostTierRef.current = null;

          const touches = ev.nativeEvent.touches;
          if (touches && touches.length >= 2 && !p.screenLocked && p.onAspectModeChange) {
            modeRef.current = 'pinch';
            pinchInitialDistRef.current = computeTouchDistance(touches[0]!, touches[1]!);
            return;
          }

          const { lx, ly } = readLocalCoords(ev);
          startLocalXRef.current = lx;
          startLocalYRef.current = ly;
          edgeGuardedRef.current =
            isTouchPointerRef.current &&
            isInSystemEdgeGuard({ x: lx, y: ly, width: p.width, height: p.height });

          // 启动长按倍速计时器（260ms，按住不放立刻加速并允许左右滑切 1.5x / 2.0x / 3.0x）
          if (!p.isLive && !p.screenLocked && p.playing) {
            longPressTimerRef.current = setTimeout(() => {
              longPressTimerRef.current = null;
              if (modeRef.current !== 'none') return;
              const cur = propsRef.current;
              if (cur.disabled || cur.screenLocked || !cur.playing || cur.isLive) return;
              modeRef.current = 'boost';
              const initialBoost = resolveLongPressBoostRateFromSlide({
                normalRate: cur.normalRate,
                logicalDx: 0,
              });
              lastBoostTierRef.current = initialBoost;
              cur.onBoostRateChange(initialBoost);
              triggerLightHaptic();
            }, LONG_PRESS_BOOST_DELAY_MS);
          }
        },
        onPanResponderMove: (ev, gs) => {
          const p = propsRef.current;
          if (p.disabled || p.screenLocked) return;

          // 双指捏合缩放画面（contain <-> cover）
          const touches = ev.nativeEvent.touches;
          if (touches && touches.length >= 2 && p.onAspectModeChange) {
            clearLongPressTimer();
            if (modeRef.current !== 'pinch') {
              if (modeRef.current === 'boost') p.onBoostRateChange(null);
              modeRef.current = 'pinch';
              pinchInitialDistRef.current = computeTouchDistance(touches[0]!, touches[1]!);
              pinchAppliedRef.current = null;
              return;
            }
            const curDist = computeTouchDistance(touches[0]!, touches[1]!);
            const targetMode = resolvePinchAspectMode(pinchInitialDistRef.current, curDist);
            if (targetMode && targetMode !== pinchAppliedRef.current) {
              pinchAppliedRef.current = targetMode;
              p.onAspectModeChange(targetMode);
              triggerLightHaptic();
              flashBadgeOsd(targetMode === 'cover' ? '已铺满全屏' : '已恢复原始比例', 1100);
            }
            return;
          }

          const { dx, dy } = mapDeltaToLogical(gs.dx, gs.dy, p.rotated);

          // 若已处于长按倍速态：支持不松手左右微滑实时切 1.5x / 2.0x / 3.0x
          if (modeRef.current === 'boost') {
            const nextTier = resolveLongPressBoostRateFromSlide({
              normalRate: p.normalRate,
              logicalDx: dx,
            });
            if (nextTier !== lastBoostTierRef.current) {
              lastBoostTierRef.current = nextTier;
              p.onBoostRateChange(nextTier);
              triggerLightHaptic();
            }
            return;
          }

          if (
            Math.abs(dx) > GESTURE_LONG_PRESS_MOVE_LIMIT_PX ||
            Math.abs(dy) > GESTURE_LONG_PRESS_MOVE_LIMIT_PX
          ) {
            clearLongPressTimer();
          }

          // 尚未锁定手势模式 -> 判定方向与分区（排除 24dp 系统边缘起手）
          if (modeRef.current === 'none') {
            if (edgeGuardedRef.current) return;
            const kind: DragGestureKind | null = classifyDragGesture({
              startX: startLocalXRef.current,
              width: p.width,
              dx,
              dy,
              isLive: p.isLive || p.durationSec <= 0,
              allowBrightness: isTouchPointerRef.current || !p.desktopMouseMode,
              allowVolume: true,
            });
            if (!kind) return;
            modeRef.current = kind;
            if (kind === 'seek') {
              dragStartSecRef.current = p.currentSec;
            } else if (kind === 'brightness') {
              dragStartLevelRef.current = p.brightness;
            } else if (kind === 'volume') {
              dragStartLevelRef.current = p.muted ? 0 : p.volume;
            }
          }

          if (modeRef.current === 'seek') {
            const preview = computeSeekPreviewFromDrag({
              startSec: dragStartSecRef.current,
              durationSec: p.durationSec,
              logicalDx: dx,
              logicalDy: dy,
              stageWidth: p.width,
            });
            lastSeekTargetRef.current = {
              targetSec: preview.targetSec,
              cancelled: preview.cancelled,
            };
            flashSeekOsd(preview.targetSec, p.durationSec, preview.deltaSec, preview.cancelled, 0);
            return;
          }

          if (modeRef.current === 'brightness') {
            const nextB = computeLevelFromVerticalDrag({
              startLevel: dragStartLevelRef.current,
              logicalDy: dy,
              stageHeight: p.height,
              min: MIN_WINDOW_BRIGHTNESS,
              max: MAX_WINDOW_BRIGHTNESS,
            });
            p.onBrightnessChange(nextB);
            flashLevelOsd('brightness', nextB, false, 0);
            return;
          }

          if (modeRef.current === 'volume') {
            const nextV = computeLevelFromVerticalDrag({
              startLevel: dragStartLevelRef.current,
              logicalDy: dy,
              stageHeight: p.height,
              min: 0,
              max: 1,
            });
            p.onVolumeChange(nextV);
            flashLevelOsd('volume', nextV, nextV <= 0.001, 0);
          }
        },
        onPanResponderRelease: (_ev, gs) => {
          const p = propsRef.current;
          clearLongPressTimer();
          const activeMode = modeRef.current;
          modeRef.current = 'none';

          if (activeMode === 'boost') {
            p.onBoostRateChange(null);
            lastBoostTierRef.current = null;
            return;
          }

          if (activeMode === 'pinch') {
            pinchInitialDistRef.current = 0;
            pinchAppliedRef.current = null;
            return;
          }

          if (activeMode === 'seek') {
            const pendingSeek = lastSeekTargetRef.current;
            lastSeekTargetRef.current = null;
            setSeekOsd(null);
            if (pendingSeek && !pendingSeek.cancelled) {
              p.onSeekCommit(pendingSeek.targetSec);
              p.onInteract?.();
            } else if (pendingSeek?.cancelled) {
              flashBadgeOsd('已取消进度跳转', 900);
            }
            return;
          }

          if (activeMode === 'brightness') {
            flashLevelOsd('brightness', p.brightness, false, 650);
            return;
          }

          if (activeMode === 'volume') {
            flashLevelOsd('volume', p.muted ? 0 : p.volume, p.muted || p.volume <= 0.001, 650);
            return;
          }

          // 未触发滑动或长按 -> 单击 / 双击 / 连续快进退判定
          const { dx, dy } = mapDeltaToLogical(gs.dx, gs.dy, p.rotated);
          if (Math.abs(dx) > 10 || Math.abs(dy) > 10) return;

          if (p.screenLocked) {
            p.onSingleTap();
            return;
          }

          const now = Date.now();
          const tapX = startLocalXRef.current;
          const isDesktopMouse = p.desktopMouseMode && !isTouchPointerRef.current;

          // 若正处于左右连点累加窗内（520ms），轻点同侧直接继续累加 ±10s，无需重新等双击！
          const activeBurst = burstAccumRef.current;
          if (
            !isDesktopMouse &&
            !p.isLive &&
            activeBurst &&
            now <= activeBurst.until &&
            p.durationSec > 0
          ) {
            const tapZone = resolveDoubleTapZone({ x: tapX, width: p.width, isLive: p.isLive });
            const side = tapZone === 'rewind' ? 'left' : tapZone === 'forward' ? 'right' : null;
            if (side && side === activeBurst.side) {
              const delta = side === 'right' ? GESTURE_DOUBLE_TAP_SEEK_SEC : -GESTURE_DOUBLE_TAP_SEEK_SEC;
              const nextSec = Math.max(0, Math.min(p.durationSec, p.currentSec + delta));
              const total = activeBurst.totalSec + GESTURE_DOUBLE_TAP_SEEK_SEC;
              burstAccumRef.current = { side, totalSec: total, until: now + GESTURE_DOUBLE_TAP_BURST_MS };
              p.onSeekCommit(nextSec);
              triggerLightHaptic();
              flashRippleOsd(side, total);
              return;
            }
          }

          const tapZone = resolveDoubleTapZone({ x: tapX, width: p.width, isLive: p.isLive });
          const prevTap = lastTapRef.current;
          if (
            prevTap &&
            now - prevTap.time <= GESTURE_DOUBLE_TAP_WINDOW_MS &&
            (isDesktopMouse || prevTap.zone === tapZone)
          ) {
            lastTapRef.current = null;
            if (singleTapTimerRef.current) {
              clearTimeout(singleTapTimerRef.current);
              singleTapTimerRef.current = null;
            }
            if (isDesktopMouse) {
              p.onDoubleTapFullscreen?.();
              return;
            }
            if (tapZone === 'toggle') {
              p.onTogglePlayback();
              p.onInteract?.();
              triggerLightHaptic();
              return;
            }
            if (p.durationSec > 0) {
              const side = tapZone === 'forward' ? 'right' : 'left';
              const delta = side === 'right' ? GESTURE_DOUBLE_TAP_SEEK_SEC : -GESTURE_DOUBLE_TAP_SEEK_SEC;
              const nextSec = Math.max(0, Math.min(p.durationSec, p.currentSec + delta));
              burstAccumRef.current = {
                side,
                totalSec: GESTURE_DOUBLE_TAP_SEEK_SEC,
                until: now + GESTURE_DOUBLE_TAP_BURST_MS,
              };
              p.onSeekCommit(nextSec);
              triggerLightHaptic();
              flashRippleOsd(side, GESTURE_DOUBLE_TAP_SEEK_SEC);
            }
            return;
          }

          // 暂存单击，等待 220ms 确认非双击后再执行
          lastTapRef.current = { time: now, x: tapX, zone: tapZone };
          if (singleTapTimerRef.current) clearTimeout(singleTapTimerRef.current);
          singleTapTimerRef.current = setTimeout(() => {
            singleTapTimerRef.current = null;
            lastTapRef.current = null;
            propsRef.current.onSingleTap();
          }, GESTURE_DOUBLE_TAP_WINDOW_MS);
        },
        onPanResponderTerminate: () => {
          setSeekOsd(null);
          setLevelOsd(null);
          resetGestureSession();
        },
      }),
    [clearLongPressTimer, flashBadgeOsd, flashLevelOsd, flashRippleOsd, flashSeekOsd, resetGestureSession, triggerLightHaptic]
  );

  const cinemaPillStyle = getCinemaGlassStyle('pill');
  const webOsdPopProps = isWeb ? ({ dataSet: { ltVidOsd: 'pop' } } as object) : {};
  const webRippleProps = isWeb ? ({ dataSet: { ltVidOsd: 'ripple' } } as object) : {};
  const levelPercent = levelOsd
    ? Math.round(
        levelOsd.kind === 'volume' && levelOsd.muted
          ? 0
          : Math.max(0, Math.min(1, levelOsd.value)) * 100
      )
    : 0;

  return (
    <View
      ref={hostRef}
      testID={testID}
      {...panResponder.panHandlers}
      style={[
        StyleSheet.absoluteFill,
        isWeb ? ({ touchAction: 'none', userSelect: 'none' } as unknown as ViewStyle) : null,
      ]}
      accessible={false}
    >
      {/* 1. 长按倍速顶部流动胶囊（支持按住不松手左右切 1.5x / 2.0x / 3.0x） */}
      {activeBoostRate !== null ? (
        <View
          pointerEvents="none"
          testID="video-speed-boost-pill"
          {...webOsdPopProps}
          style={[
            styles.boostPill,
            { top: (compact ? 48 : 20) + topSafeOffset },
            cinemaPillStyle,
          ]}
        >
          <FrostedGlassBackdrop variant="cinema" kind="pill" borderRadius={999} webStyleHandled />
          <View style={styles.boostRow}>
            <TripleChevrons direction="right" color={MINT_BRIGHT} size={12} />
            <Text style={styles.boostMainText}>
              {formatPlaybackRateLabel(activeBoostRate)} 倍速中
            </Text>
            {!compact ? (
              <View style={styles.boostTierStrip}>
                {BOOST_TIERS.map((tier) => {
                  const on = Math.abs(activeBoostRate - tier) < 0.05;
                  return (
                    <View
                      key={tier}
                      style={[styles.boostTierChip, on && styles.boostTierChipActive]}
                    >
                      <Text style={[styles.boostTierText, on && styles.boostTierTextActive]}>
                        {formatPlaybackRateLabel(tier)}
                      </Text>
                    </View>
                  );
                })}
              </View>
            ) : null}
          </View>
        </View>
      ) : null}

      {/* 2. 亮度 / 音量冰玻光柱 OSD（滚轮 / 键盘 / 手机左亮度右音量共用） */}
      {levelOsd ? (
        <Animated.View
          pointerEvents="none"
          testID={levelOsd.kind === 'brightness' ? 'video-osd-brightness' : 'video-osd-volume'}
          {...webOsdPopProps}
          style={[
            styles.levelPill,
            { top: (compact ? 50 : 58) + topSafeOffset, opacity: osdFadeAnim },
            cinemaPillStyle,
          ]}
        >
          <FrostedGlassBackdrop variant="cinema" kind="pill" borderRadius={999} webStyleHandled />
          <View style={styles.levelInner}>
            {levelOsd.kind === 'brightness' ? (
              <SunGlyph size={16} color={AMBER} />
            ) : (
              <VolumeGlyph size={16} muted={Boolean(levelOsd.muted)} level={levelOsd.value} />
            )}
            <View style={styles.levelTrack}>
              <View
                style={[
                  styles.levelFill,
                  {
                    width: `${levelPercent}%`,
                    backgroundColor:
                      levelOsd.kind === 'brightness'
                        ? AMBER
                        : levelOsd.muted || levelPercent === 0
                          ? ROSE
                          : MINT,
                  },
                ]}
              />
            </View>
            <Text style={styles.levelPct}>{levelPercent}%</Text>
          </View>
        </Animated.View>
      ) : null}

      {/* 3. 横滑 / Shift+滚轮 进度预览大卡（支持上滑取消区红晕提示） */}
      {seekOsd ? (
        <Animated.View
          pointerEvents="none"
          testID="video-osd-seek"
          {...webOsdPopProps}
          style={[
            styles.seekCard,
            seekOsd.cancelled && styles.seekCardCancel,
            cinemaPillStyle,
            { opacity: osdFadeAnim },
          ]}
        >
          <FrostedGlassBackdrop variant="cinema" kind="pill" borderRadius={18} webStyleHandled />
          <View style={styles.seekInner}>
            <View style={styles.seekTopRow}>
              <Text style={styles.seekTimePrimary}>{formatSecClock(seekOsd.targetSec)}</Text>
              <Text style={styles.seekTimeDim}> / {formatSecClock(seekOsd.durationSec)}</Text>
            </View>
            <View style={styles.seekMetaRow}>
              <Text
                style={[
                  styles.seekDelta,
                  {
                    color: seekOsd.cancelled
                      ? ROSE
                      : seekOsd.deltaSec >= 0
                        ? MINT_BRIGHT
                        : AMBER,
                  },
                ]}
              >
                {seekOsd.cancelled ? '松手取消跳转' : formatDeltaLabel(seekOsd.deltaSec)}
              </Text>
            </View>
            {seekOsd.durationSec > 0 ? (
              <View style={styles.seekMiniRail}>
                <View
                  style={[
                    styles.seekMiniFill,
                    {
                      width: `${Math.max(0, Math.min(100, (seekOsd.targetSec / seekOsd.durationSec) * 100))}%`,
                      backgroundColor: seekOsd.cancelled ? ROSE : MINT,
                    },
                  ]}
                />
              </View>
            ) : null}
          </View>
        </Animated.View>
      ) : null}

      {/* 4. 左右双击 ±10s 水波涟漪反馈 */}
      {rippleOsd ? (
        <View
          key={rippleOsd.nonce}
          pointerEvents="none"
          testID={rippleOsd.side === 'left' ? 'video-osd-rewind-ripple' : 'video-osd-forward-ripple'}
          {...webRippleProps}
          style={[
            styles.rippleArc,
            rippleOsd.side === 'left' ? styles.rippleLeft : styles.rippleRight,
          ]}
        >
          <TripleChevrons
            direction={rippleOsd.side === 'left' ? 'left' : 'right'}
            color="#FFFFFF"
            size={15}
          />
          <Text style={styles.rippleText}>
            {rippleOsd.side === 'left' ? `快退 ${rippleOsd.totalSec} 秒` : `快进 ${rippleOsd.totalSec} 秒`}
          </Text>
        </View>
      ) : null}

      {/* 5. 缩放 / 快捷键瞬态冰玻微胶囊 */}
      {badgeOsd && !seekOsd && !levelOsd ? (
        <Animated.View
          key={badgeOsd.nonce}
          pointerEvents="none"
          testID="video-osd-badge"
          {...webOsdPopProps}
          style={[
            styles.badgePill,
            { top: (compact ? 50 : 58) + topSafeOffset, opacity: osdFadeAnim },
            cinemaPillStyle,
          ]}
        >
          <FrostedGlassBackdrop variant="cinema" kind="pill" borderRadius={999} webStyleHandled />
          <Text style={styles.badgeText}>{badgeOsd.label}</Text>
        </Animated.View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  chevRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  chevTight: {
    marginLeft: -5,
  },
  boostPill: {
    position: 'absolute',
    alignSelf: 'center',
    borderRadius: 999,
    paddingHorizontal: 13,
    paddingVertical: 6,
    overflow: 'hidden',
    zIndex: 30,
  },
  boostRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    zIndex: 1,
  },
  boostMainText: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  boostTierStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingLeft: 4,
    borderLeftWidth: 1,
    borderLeftColor: 'rgba(255, 255, 255, 0.16)',
  },
  boostTierChip: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 999,
  },
  boostTierChipActive: {
    backgroundColor: 'rgba(53, 211, 148, 0.26)',
  },
  boostTierText: {
    color: 'rgba(255, 255, 255, 0.56)',
    fontSize: 11,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  boostTierTextActive: {
    color: MINT_BRIGHT,
    fontWeight: '700',
  },
  levelPill: {
    position: 'absolute',
    alignSelf: 'center',
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 8,
    overflow: 'hidden',
    zIndex: 28,
  },
  levelInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    zIndex: 1,
  },
  levelTrack: {
    width: 108,
    height: 4,
    borderRadius: 999,
    backgroundColor: 'rgba(255, 255, 255, 0.22)',
    overflow: 'hidden',
  },
  levelFill: {
    height: '100%',
    borderRadius: 999,
  },
  levelPct: {
    minWidth: 34,
    textAlign: 'right',
    color: 'rgba(255, 255, 255, 0.96)',
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  seekCard: {
    position: 'absolute',
    alignSelf: 'center',
    top: '38%',
    minWidth: 156,
    borderRadius: 18,
    paddingHorizontal: 16,
    paddingVertical: 11,
    overflow: 'hidden',
    zIndex: 29,
  },
  seekCardCancel: {
    borderColor: 'rgba(255, 142, 130, 0.42)',
  },
  seekInner: {
    alignItems: 'center',
    gap: 4,
    zIndex: 1,
  },
  seekTopRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
  },
  seekTimePrimary: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  seekTimeDim: {
    color: 'rgba(255, 255, 255, 0.56)',
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  seekMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  seekDelta: {
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  seekMiniRail: {
    marginTop: 3,
    width: 124,
    height: 3,
    borderRadius: 999,
    backgroundColor: 'rgba(255, 255, 255, 0.22)',
    overflow: 'hidden',
  },
  seekMiniFill: {
    height: '100%',
    borderRadius: 999,
  },
  rippleArc: {
    position: 'absolute',
    top: '12%',
    bottom: '12%',
    width: '36%',
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    zIndex: 26,
  },
  rippleLeft: {
    left: -24,
    paddingLeft: 26,
    paddingRight: 10,
    borderTopRightRadius: 999,
    borderBottomRightRadius: 999,
  },
  rippleRight: {
    right: -24,
    paddingRight: 26,
    paddingLeft: 10,
    borderTopLeftRadius: 999,
    borderBottomLeftRadius: 999,
  },
  rippleText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  badgePill: {
    position: 'absolute',
    alignSelf: 'center',
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 7,
    overflow: 'hidden',
    zIndex: 28,
  },
  badgeText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
    zIndex: 1,
  },
});
