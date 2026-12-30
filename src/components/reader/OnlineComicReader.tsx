import React, { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  AppState,
  Dimensions,
  Easing,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ViewStyle,
} from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import Svg, { Circle, Line, Path, Rect } from 'react-native-svg';
import type {
  BookSourceBookItem,
  BookSourceCatalog,
  BookSourceConfig,
} from '../../domain/types';
import { supportsComicDataSaverQuality } from '../../domain/comicSourceMetadata';
import { isTauriDesktop } from '../../platform/desktopRuntime';
import { getNativePrefsStorage } from '../../infrastructure/storage/nativePrefsStorage';
import {
  DesktopFloatingTitlebar,
  DesktopWindowButtons,
} from '../DesktopWindowControls';
import { decodeManwaImageAsync } from '../../infrastructure/bookSource/manwaImageDecoder';
import {
  detectComicPreviewProtocol,
  fetchComicChapterPreviewList,
  resolveOnlineComicChapterPages,
  type ComicChapterPreviewResult,
  type ComicPreviewChapter,
} from '../../infrastructure/bookSource/comicPreviewClient';
import {
  BackIcon,
  CheckIcon,
  ChevronIcon,
  PlusIcon,
  RefreshIcon,
} from '../Icons';
import {
  FrostedBlurTarget,
  FrostedBlurTargetContext,
  FrostedGlassBackdrop,
} from '../FrostedGlassBackdrop';
import { useReduceMotion, useResponsiveLayout } from '../ScreenShell';
import { useAppTheme } from '../useAppTheme';
import { ComicDownloadButton } from '../downloads/DownloadPicker';
import { useLocalMedia } from '../downloads/useDownloads';
import { mediaDownloads } from '../../infrastructure/offline/queue';
import { partKey, type SavedMedia } from '../../infrastructure/offline/model';
import { offlinePages } from '../../infrastructure/offline/playback';
import { resolveTouchHitSlop } from '../../theme/tokens';
import {
  ComicChapterBuffer, buildStripRows, comicPageAtOffset, getComicConnection, getStripOffsets,
  reflowStrip, shouldPrepareComicChapter, stripPageHeight, WEB_COMIC_DECODE_BYTES,
} from './comicBuffer';
import {
  COMIC_AUTO_NEXT_DELAY_MS,
  resolveAutoScrollEndAction,
  shouldArmComicAutoNext,
  shouldCancelComicAutoNext,
} from './comicAutoNextLogic';
import { useComicConnection, useComicPageTurn, useComicWindow } from './useComicBuffer';
import { comicCrossOrigin, comicVariant, variantLabel, type ComicVariant } from './comicClarity';
import { NativeComicImage } from './NativeComicImage';
import { useComicCanvas } from './useComicCanvas';
import { useComicClarity } from './useComicClarity';
import { useComicPageSwipe } from './useComicPageSwipe';
import { comicScrollDistance } from './comicPageGesture';
import { locateComicChapter } from './comicChapterResume';
import { useReadingProgress } from './useReadingProgress';
import { NativeComicPageSlider } from './NativeComicPageSlider';
import { AndroidComicFiles, openingSource, prepareAndroidOpening, prepareOpeningImage } from './comicOpeningImage';
import { ComicPageNavigator } from './ComicPageNavigator';
import { BrightnessPillarSheet } from './BrightnessPillarSheet';
import { ReaderSettingsBentoSheet } from './ReaderSettingsBentoSheet';
import { ComicTocFloatingSheet } from './ComicTocFloatingSheet';
import {
  buildComicSpreads,
  clampComicPageIndex,
  findSpreadIndexForPage,
  getComicImageHeaders,
  resolveComicImageUrlForWeb,
  resolveRecommendedComicPrefs,
  type ComicCanvasTheme,
  type ComicPageRef,
  type ComicReadingDirection,
  type ComicReadingMode,
} from './comicManifest';
import {
  clampComicBrightness,
  clampComicEyeCare,
  COMIC_ATMOSPHERE_PRESETS,
  computeComicDimmerOpacity,
  computeComicEyeCareOpacity,
  formatClockHHMM,
  FROSTED_GLASS_GRAIN_DATA_URI,
  FROSTED_GLASS_SHARED_CSS,
  FROSTED_GLASS_THEMES,
  getFloatingIslandGlassStyle,
  getFloatingIslandInnerChipBg,
  getFloatingIslandNativeBackdropProps,
  comicControlTint,
  getFloatingIslandRimColor,
  getFrostedSurfaceStyle,
  type ComicAtmospherePresetKey,
  type FrostedGlassTokens,
} from './frostedGlass';

const COMIC_READER_PREFS_KEY_V1 = 'lumitalk.onlineComic.prefs.v1';
const COMIC_READER_PREFS_KEY = 'lumitalk.onlineComic.prefs.v2';
const ONLINE_COMIC_CSS_ID = 'lumitalk-online-comic-frosted-css';
// 只有 Web 需要把双指缩放留给浏览器；原生 ViewStyle 没有 touchAction。
const webPagedGestureStyle: ViewStyle & Pick<React.CSSProperties, 'touchAction'> = {
  touchAction: 'pinch-zoom',
};
const VISIBLE_IMAGE_TIMEOUT_MS = 15_000;
const MANWA_DECRYPT_CACHE_LIMIT = 12;
const manwaDecodedUriCache = new Map<string, string>();

function rememberManwaDecodedUri(key: string, uri: string): void {
  const existing = manwaDecodedUriCache.get(key);
  if (existing && existing !== uri && existing.startsWith('blob:')) {
    try { URL.revokeObjectURL(existing); } catch {}
  }
  manwaDecodedUriCache.delete(key);
  manwaDecodedUriCache.set(key, uri);
  while (manwaDecodedUriCache.size > MANWA_DECRYPT_CACHE_LIMIT) {
    const oldestKey = manwaDecodedUriCache.keys().next().value;
    if (!oldestKey) break;
    const oldestUri = manwaDecodedUriCache.get(oldestKey);
    manwaDecodedUriCache.delete(oldestKey);
    if (oldestUri && oldestUri.startsWith('blob:')) {
      try { URL.revokeObjectURL(oldestUri); } catch {}
    }
  }
}
let nativeDataSaverPreference: boolean | undefined;

interface OnlineComicPrefs {
  mode: ComicReadingMode;
  direction: ComicReadingDirection;
  canvasTheme: ComicCanvasTheme;
  webtoonMaxWidth: number;
  dataSaver: boolean;
  brightness: number;
  eyeCare: number;
  autoNextChapter: boolean;
  showCornerHud: boolean;
}

interface OnlineComicTheme {
  label: string;
  bg: string;
  chromeBg: string;
  panelBg: string;
  ink: string;
  muted: string;
  border: string;
  accent: string;
  accentSoft: string;
  glass: FrostedGlassTokens;
}

function buildCanvasTheme(key: ComicCanvasTheme): OnlineComicTheme {
  const glass = FROSTED_GLASS_THEMES[key];
  return {
    label: glass.label,
    bg: glass.canvas,
    chromeBg: glass.glassBarFallback,
    panelBg: glass.glassDrawerFallback,
    ink: glass.ink,
    muted: glass.muted,
    border: glass.border,
    accent: glass.accent,
    accentSoft: glass.accentSoft,
    glass,
  };
}

const CANVAS_THEMES: Record<ComicCanvasTheme, OnlineComicTheme> = {
  paper: buildCanvasTheme('paper'),
  gray: buildCanvasTheme('gray'),
  dark: buildCanvasTheme('dark'),
};

const AUTO_SCROLL_SPEEDS = [
  { label: '慢速', mult: '0.6x', value: 0.6, ringDurationMs: 7200, pulseDurationMs: 2200, dotDurationMs: 1120 },
  { label: '适中', mult: '1.0x', value: 1.3, ringDurationMs: 4200, pulseDurationMs: 1450, dotDurationMs: 760 },
  { label: '快速', mult: '1.8x', value: 2.4, ringDurationMs: 2050, pulseDurationMs: 920, dotDurationMs: 460 },
] as const;

type AutoScrollSpeedValue = (typeof AUTO_SCROLL_SPEEDS)[number]['value'];

interface AutoScrollThumbPillProps {
  visible: boolean;
  baseBottom: number;
  chromeVisible: boolean;
  dockClearance: number;
  paused: boolean;
  speed: AutoScrollSpeedValue;
  glass: FrostedGlassTokens;
  islandRim: string;
  isWeb: boolean;
  reduceMotion: boolean;
  onTogglePause: () => void;
  onCycleSpeed: () => void;
  onClose: () => void;
}

/** 方案 1（冰透液态玻璃）× 方案 B（靠右拇指单键胶囊）：弹性进出场 / 跟随底栏平滑升降 / 闲置轻隐 / 呼吸光晕环 / 变速旋转弧 / 切速涟漪弹跳 / 三点波浪 / 高光掠过 */
function AutoScrollThumbPill({
  visible,
  baseBottom,
  chromeVisible,
  dockClearance,
  paused,
  speed,
  glass,
  islandRim,
  isWeb,
  reduceMotion,
  onTogglePause,
  onCycleSpeed,
  onClose,
}: AutoScrollThumbPillProps): React.JSX.Element | null {
  const [mounted, setMounted] = useState(visible);
  const [hovered, setHovered] = useState(false);
  const [interactionTick, setInteractionTick] = useState(0);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const mountedRef = useRef(mounted);
  mountedRef.current = mounted;
  const prevVisibleRef = useRef(visible);
  const useNativeDriver = Platform.OS !== 'web';

  const speedIdx = Math.max(
    0,
    AUTO_SCROLL_SPEEDS.findIndex((item) => item.value === speed)
  );
  const speedMeta = AUTO_SCROLL_SPEEDS[speedIdx] ?? AUTO_SCROLL_SPEEDS[1];
  const rolling = visible && !paused;

  const enterAnim = useRef(new Animated.Value(visible ? 1 : 0)).current;
  const liftAnim = useRef(new Animated.Value(chromeVisible ? -dockClearance : 0)).current;
  const ghostAnim = useRef(new Animated.Value(1)).current;
  const spinAnim = useRef(new Animated.Value(0)).current;
  const pulseAnim = useRef(new Animated.Value(0)).current;
  const dotWaveAnim = useRef(new Animated.Value(0)).current;
  const pauseBounceAnim = useRef(new Animated.Value(1)).current;
  const speedFlipAnim = useRef(new Animated.Value(1)).current;
  const speedBurstAnim = useRef(new Animated.Value(0)).current;
  const sheenAnim = useRef(new Animated.Value(0)).current;
  const prevSpeedRef = useRef(speed);

  const webCtrlProps = isWeb ? ({ dataSet: { autoscrollCtrl: '1' } } as object) : {};
  const webIslandProps = isWeb ? ({ dataSet: { liquidIsland: '1' } } as object) : {};
  const nativeBackdrop = getFloatingIslandNativeBackdropProps(glass, 'pill');

  const wakePill = useCallback(() => {
    setInteractionTick((t) => t + 1);
  }, []);

  // 1. 弹性入场 / 丝滑退场
  useEffect(() => {
    const wasVisible = prevVisibleRef.current;
    prevVisibleRef.current = visible;
    if (visible && !wasVisible) {
      setMounted(true);
      setInteractionTick((t) => t + 1);
      if (reduceMotion) {
        enterAnim.setValue(1);
        return;
      }
      enterAnim.stopAnimation();
      enterAnim.setValue(0);
      Animated.spring(enterAnim, {
        toValue: 1,
        damping: 14,
        stiffness: 290,
        mass: 0.72,
        useNativeDriver,
      }).start();
      sheenAnim.stopAnimation();
      sheenAnim.setValue(0);
      Animated.timing(sheenAnim, {
        toValue: 1,
        duration: 720,
        delay: 140,
        easing: Easing.out(Easing.cubic),
        useNativeDriver,
      }).start();
      return;
    }
    if (!visible && wasVisible && mountedRef.current) {
      if (reduceMotion) {
        setMounted(false);
        return;
      }
      enterAnim.stopAnimation();
      Animated.timing(enterAnim, {
        toValue: 0,
        duration: 190,
        easing: Easing.in(Easing.cubic),
        useNativeDriver,
      }).start(({ finished }) => {
        if (finished && !visibleRef.current) setMounted(false);
      });
    }
  }, [visible, reduceMotion, enterAnim, sheenAnim, useNativeDriver]);

  // 1.5 随悬浮底栏显隐平滑弹簧升降（绝不与底栏贴边重叠）
  useEffect(() => {
    const targetY = chromeVisible ? -dockClearance : 0;
    if (reduceMotion) {
      liftAnim.setValue(targetY);
      return;
    }
    Animated.spring(liftAnim, {
      toValue: targetY,
      damping: 19,
      stiffness: 270,
      mass: 0.78,
      useNativeDriver,
    }).start();
  }, [chromeVisible, dockClearance, reduceMotion, liftAnim, useNativeDriver]);

  // 1.8 清屏自动滚动闲置 2.6s 后自动轻隐，交互/悬停/暂停/开菜单即瞬醒
  useEffect(() => {
    if (!visible || paused || chromeVisible || hovered) {
      if (reduceMotion) {
        ghostAnim.setValue(1);
      } else {
        Animated.spring(ghostAnim, {
          toValue: 1,
          damping: 18,
          stiffness: 320,
          mass: 0.7,
          useNativeDriver,
        }).start();
      }
      return undefined;
    }
    const timer = setTimeout(() => {
      if (reduceMotion) {
        ghostAnim.setValue(0);
      } else {
        Animated.timing(ghostAnim, {
          toValue: 0,
          duration: 420,
          easing: Easing.out(Easing.quad),
          useNativeDriver,
        }).start();
      }
    }, 2600);
    return () => clearTimeout(timer);
  }, [visible, paused, chromeVisible, hovered, interactionTick, reduceMotion, ghostAnim, useNativeDriver]);

  // 2. 进度弧环旋转（转速随倍速实时联动）
  useEffect(() => {
    if (!rolling || reduceMotion) {
      spinAnim.stopAnimation();
      return;
    }
    spinAnim.setValue(0);
    const loop = Animated.loop(
      Animated.timing(spinAnim, {
        toValue: 1,
        duration: speedMeta.ringDurationMs,
        easing: Easing.linear,
        isInteraction: false,
        useNativeDriver,
      })
    );
    loop.start();
    return () => loop.stop();
  }, [rolling, reduceMotion, speedMeta.ringDurationMs, spinAnim, useNativeDriver]);

  // 3. 主按钮外圈呼吸光晕涟漪（节奏随倍速实时联动）
  useEffect(() => {
    if (!rolling || reduceMotion) {
      pulseAnim.stopAnimation();
      pulseAnim.setValue(0);
      return;
    }
    pulseAnim.setValue(0);
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, {
          toValue: 1,
          duration: speedMeta.pulseDurationMs,
          easing: Easing.out(Easing.quad),
          isInteraction: false,
          useNativeDriver,
        }),
        Animated.timing(pulseAnim, {
          toValue: 0,
          duration: 0,
          useNativeDriver,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [rolling, reduceMotion, speedMeta.pulseDurationMs, pulseAnim, useNativeDriver]);

  // 4. 三点速度波浪律动
  useEffect(() => {
    if (!rolling || reduceMotion) {
      dotWaveAnim.stopAnimation();
      dotWaveAnim.setValue(0);
      return;
    }
    dotWaveAnim.setValue(0);
    const loop = Animated.loop(
      Animated.timing(dotWaveAnim, {
        toValue: 1,
        duration: speedMeta.dotDurationMs * 1.5,
        easing: Easing.linear,
        isInteraction: false,
        useNativeDriver,
      })
    );
    loop.start();
    return () => loop.stop();
  }, [rolling, reduceMotion, speedMeta.dotDurationMs, dotWaveAnim, useNativeDriver]);

  // 5. 切速翻滚弹跳 + 切速光环扩散 + 胶囊微光掠过
  useEffect(() => {
    if (prevSpeedRef.current === speed) return;
    prevSpeedRef.current = speed;
    if (reduceMotion) {
      speedFlipAnim.setValue(1);
      return;
    }
    speedFlipAnim.setValue(0);
    Animated.spring(speedFlipAnim, {
      toValue: 1,
      damping: 12,
      stiffness: 340,
      mass: 0.6,
      useNativeDriver,
    }).start();

    speedBurstAnim.stopAnimation();
    speedBurstAnim.setValue(0);
    Animated.timing(speedBurstAnim, {
      toValue: 1,
      duration: 460,
      easing: Easing.out(Easing.cubic),
      useNativeDriver,
    }).start();

    sheenAnim.stopAnimation();
    sheenAnim.setValue(0);
    Animated.timing(sheenAnim, {
      toValue: 1,
      duration: 560,
      easing: Easing.out(Easing.cubic),
      useNativeDriver,
    }).start();
  }, [speed, reduceMotion, speedFlipAnim, speedBurstAnim, sheenAnim, useNativeDriver]);

  if (!mounted) return null;

  const statusColor = paused ? glass.amber : glass.accent;
  const statusIconColor = paused && glass.isDark ? '#1A1409' : '#FFFFFF';
  const inactiveDotColor = glass.isDark ? 'rgba(255,255,255,0.28)' : 'rgba(24,52,40,0.24)';
  const dividerColor = glass.isDark ? 'rgba(255,255,255,0.24)' : 'rgba(24,52,40,0.20)';

  const containerScale = enterAnim.interpolate({ inputRange: [0, 1], outputRange: [0.76, 1] });
  const containerY = enterAnim.interpolate({ inputRange: [0, 1], outputRange: [18, 0] });
  const ghostOpacity = ghostAnim.interpolate({ inputRange: [0, 1], outputRange: [0.56, 1] });
  const ghostScale = ghostAnim.interpolate({ inputRange: [0, 1], outputRange: [0.95, 1] });
  const ringRotate = spinAnim.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });
  const haloScale = pulseAnim.interpolate({ inputRange: [0, 1], outputRange: [0.96, 1.28] });
  const haloOpacity = pulseAnim.interpolate({ inputRange: [0, 0.25, 1], outputRange: [0.48, 0.34, 0] });
  const labelY = speedFlipAnim.interpolate({ inputRange: [0, 1], outputRange: [9, 0] });
  const labelScale = speedFlipAnim.interpolate({ inputRange: [0, 0.65, 1], outputRange: [0.84, 1.12, 1] });
  const labelOpacity = speedFlipAnim.interpolate({ inputRange: [0, 0.35, 1], outputRange: [0.2, 0.92, 1] });
  const speedBurstScale = speedBurstAnim.interpolate({ inputRange: [0, 1], outputRange: [0.65, 1.45] });
  const speedBurstOpacity = speedBurstAnim.interpolate({ inputRange: [0, 0.25, 1], outputRange: [0, 0.36, 0] });
  const sheenX = sheenAnim.interpolate({ inputRange: [0, 1], outputRange: [-90, 210] });
  const sheenOpacity = sheenAnim.interpolate({ inputRange: [0, 0.2, 0.8, 1], outputRange: [0, 0.44, 0.32, 0] });

  const handlePausePress = () => {
    wakePill();
    if (!reduceMotion) {
      pauseBounceAnim.setValue(0.8);
      Animated.spring(pauseBounceAnim, {
        toValue: 1,
        damping: 10,
        stiffness: 360,
        mass: 0.55,
        useNativeDriver,
      }).start();
    }
    onTogglePause();
  };

  const handleCyclePress = () => {
    wakePill();
    onCycleSpeed();
  };

  const webHoverProps = isWeb
    ? ({
        onMouseEnter: () => setHovered(true),
        onMouseLeave: () => setHovered(false),
      } as object)
    : {};

  return (
    <View
      style={[styles.autoScrollWrap, { bottom: baseBottom }]}
      pointerEvents="box-none"
    >
      <Animated.View style={{ transform: [{ translateY: liftAnim }] }} pointerEvents="box-none">
        <Animated.View
          style={{
            opacity: enterAnim,
            transform: [{ translateY: containerY }, { scale: containerScale }],
          }}
        >
          <Animated.View
            {...webHoverProps}
            style={{
              opacity: ghostOpacity,
              transform: [{ scale: ghostScale }],
            }}
          >
            <View
              {...webIslandProps}
              style={[
                styles.autoScrollPill,
                getFloatingIslandGlassStyle(glass, 'pill', isWeb) as object,
                {
                  borderColor: islandRim,
                  overflow: 'hidden',
                },
              ]}
            >
              <FrostedGlassBackdrop
                variant={glass.key}
                kind="pill"
                borderRadius={999}
                intensity={nativeBackdrop.intensity}
                tintColor={nativeBackdrop.tintColor}
                webStyleHandled
              />
              <FrostedGrainOverlay />

              {/* 微光扫过层（入场 / 切速触发） */}
              {!reduceMotion ? (
                <Animated.View
                  pointerEvents="none"
                  style={[
                    styles.autoScrollSheen,
                    {
                      backgroundColor: glass.isDark
                        ? 'rgba(255, 255, 255, 0.24)'
                        : 'rgba(255, 255, 255, 0.78)',
                      opacity: sheenOpacity,
                      transform: [{ translateX: sheenX }, { skewX: '-22deg' }],
                    },
                  ]}
                />
              ) : null}

              {/* 左侧：呼吸光晕环 + 转速联动旋转弧 + 实心暂停/播放键 */}
              <View style={styles.autoScrollOrbSlot}>
                {rolling && !reduceMotion ? (
                  <Animated.View
                    pointerEvents="none"
                    style={[
                      styles.autoScrollHaloRing,
                      {
                        borderColor: statusColor,
                        opacity: haloOpacity,
                        transform: [{ scale: haloScale }],
                      },
                    ]}
                  />
                ) : null}

                <Animated.View
                  pointerEvents="none"
                  style={[
                    styles.autoScrollArcWrap,
                    !reduceMotion && rolling ? { transform: [{ rotate: ringRotate }] } : null,
                  ]}
                >
                  <Svg width={44} height={44} viewBox="0 0 44 44" fill="none">
                    <Circle
                      cx="22"
                      cy="22"
                      r="20.5"
                      stroke={statusColor}
                      strokeOpacity={paused ? 0.28 : 0.18}
                      strokeWidth="1.8"
                    />
                    {!paused ? (
                      <Path
                        d="M22 1.5 A20.5 20.5 0 0 1 42.5 22"
                        stroke={statusColor}
                        strokeWidth="2.2"
                        strokeLinecap="round"
                      />
                    ) : null}
                  </Svg>
                </Animated.View>

                <Animated.View style={{ transform: [{ scale: pauseBounceAnim }] }}>
                  <Pressable
                    {...webCtrlProps}
                    onPress={handlePausePress}
                    accessibilityRole="button"
                    accessibilityLabel={paused ? '继续自动滚动' : '暂停自动滚动'}
                    hitSlop={resolveTouchHitSlop(40)}
                    style={({ pressed }) => [
                      styles.autoScrollMainOrbBtn,
                      { backgroundColor: statusColor },
                      isWeb &&
                        ({
                          boxShadow: paused
                            ? '0 4px 14px rgba(201, 125, 27, 0.34), inset 0 1px 0 rgba(255,255,255,0.28)'
                            : glass.isDark
                              ? '0 4px 16px rgba(46, 164, 120, 0.42), inset 0 1px 0 rgba(255,255,255,0.26)'
                              : '0 4px 14px rgba(27, 118, 85, 0.32), inset 0 1px 0 rgba(255,255,255,0.28)',
                          transition: 'background-color 220ms ease, transform 140ms ease',
                        } as unknown as object),
                      pressed && styles.pressed,
                    ]}
                  >
                    {paused ? (
                      <PlayGlyphIcon color={statusIconColor} />
                    ) : (
                      <PauseGlyphIcon color={statusIconColor} />
                    )}
                  </Pressable>
                </Animated.View>
              </View>

              {/* 中间：单键循环倍速（切速光环 + 弹跳数值 + 三点波浪刻度） */}
              <Pressable
                {...webCtrlProps}
                onPress={handleCyclePress}
                accessibilityRole="button"
                accessibilityLabel={`自动滚动速度：${speedMeta.label} ${speedMeta.mult}，轻点切换速度`}
                hitSlop={resolveTouchHitSlop(40)}
                style={({ pressed }) => [
                  styles.autoScrollCycleBtn,
                  pressed && { backgroundColor: glass.recessedBg, transform: [{ scale: 0.94 }] },
                ]}
              >
                {!reduceMotion ? (
                  <Animated.View
                    pointerEvents="none"
                    style={[
                      styles.autoScrollSpeedBurst,
                      {
                        borderColor: statusColor,
                        opacity: speedBurstOpacity,
                        transform: [{ scale: speedBurstScale }],
                      },
                    ]}
                  />
                ) : null}
                <Animated.Text
                  numberOfLines={1}
                  style={[
                    styles.autoScrollMultText,
                    { color: glass.ink },
                    isWeb && ({ whiteSpace: 'nowrap' } as unknown as object),
                    {
                      opacity: labelOpacity,
                      transform: [{ translateY: labelY }, { scale: labelScale }],
                    },
                  ]}
                >
                  {speedMeta.mult}
                </Animated.Text>
                <View style={styles.autoScrollWaveDots}>
                  {[0, 1, 2].map((idx) => {
                    const active = idx <= speedIdx;
                    const phase = idx * 0.16;
                    const dotY = dotWaveAnim.interpolate({
                      inputRange: [
                        0,
                        Math.min(0.99, phase + 0.18),
                        Math.min(0.995, phase + 0.36),
                        1,
                      ],
                      outputRange: [0, -2.5, 0, 0],
                      extrapolate: 'clamp',
                    });
                    const dotScale = dotWaveAnim.interpolate({
                      inputRange: [
                        0,
                        Math.min(0.99, phase + 0.18),
                        Math.min(0.995, phase + 0.36),
                        1,
                      ],
                      outputRange: [1, 1.32, 1, 1],
                      extrapolate: 'clamp',
                    });
                    return (
                      <Animated.View
                        key={idx}
                        style={[
                          styles.autoScrollWaveDot,
                          {
                            backgroundColor: active ? statusColor : inactiveDotColor,
                            transform:
                              active && rolling && !reduceMotion
                                ? [{ translateY: dotY }, { scale: dotScale }]
                                : undefined,
                          },
                        ]}
                      />
                    );
                  })}
                </View>
              </Pressable>

              {/* 极细分隔线 */}
              <View style={[styles.autoScrollHairline, { backgroundColor: dividerColor }]} />

              {/* 右侧：关闭按钮 */}
              <Pressable
                {...webCtrlProps}
                onPress={onClose}
                accessibilityRole="button"
                accessibilityLabel="关闭自动滚动"
                hitSlop={resolveTouchHitSlop(40)}
                style={({ pressed }) => [
                  styles.autoScrollCloseBtn,
                  pressed && { backgroundColor: glass.recessedBg, transform: [{ scale: 0.92 }] },
                ]}
              >
                <CloseIcon size={14} color={glass.ink2} />
              </Pressable>
            </View>
          </Animated.View>
        </Animated.View>
      </Animated.View>
    </View>
  );
}

function ensureOnlineComicCss(): void {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return;
  let tag = document.getElementById(ONLINE_COMIC_CSS_ID) as HTMLStyleElement | null;
  if (!tag) {
    tag = document.createElement('style');
    tag.id = ONLINE_COMIC_CSS_ID;
    document.head.appendChild(tag);
  }
  tag.textContent = FROSTED_GLASS_SHARED_CSS;
}

export interface OnlineComicProgressPayload {
  chapterId: string;
  chapterTitle: string;
  chapterIndex: number;
  pageIndex: number;
  totalPages: number;
}

export interface ComicOpening {
  firstPage: Promise<ComicChapterPreviewResult>;
  controller: AbortController;
  buffer: ComicChapterBuffer;
  adopted: boolean;
  requestedPage?: ComicPageRef;
  hintedPage?: ComicPageRef;
  images?: { chapter: string; index: number; cancel: () => void };
}

function comicChapterKey(protocol: string | undefined, id: string, dataSaver: boolean) {
  return JSON.stringify([protocol, id, dataSaver]);
}

function savedComicChapter(book: BookSourceBookItem, source: BookSourceConfig, chapter: ComicPreviewChapter) {
  return mediaDownloads.snapshot().rows.get(partKey({
    kind: 'comic', sourceId: source.id, workId: book.id, partId: chapter.id,
  }))?.saved;
}

export async function prepareComicOpening(
  opening: ComicOpening, book: BookSourceBookItem, source: BookSourceConfig, catalog: BookSourceCatalog | null,
  chapter: ComicPreviewChapter, pageIndex: number,
) {
  const { signal } = opening.controller;
  const canPrepare = () => !signal.aborted && !opening.adopted && getComicConnection() === 'normal' &&
    (Platform.OS === 'web' || AppState.currentState === 'active');
  if (!canPrepare()) return;
  const wide = Platform.OS === 'android' ? Dimensions.get('window').width >= 760
    : Platform.OS === 'web' && typeof window !== 'undefined' && window.innerWidth >= 760;
  const prefs = loadSavedOnlineComicPrefs(book.comicReadingHint, wide);
  if (prefs.dataSaver) return;
  const protocol = detectComicPreviewProtocol(book, source, catalog) ?? undefined;
  // 只在详情预读时等本机索引。已下载的话由阅读器直接打开，避免网络页图抢先写入共享缓存。
  if (!mediaDownloads.snapshot().loaded) await mediaDownloads.load();
  if (!canPrepare() || savedComicChapter(book, source, chapter)) return;
  const key = comicChapterKey(protocol, chapter.id, false);
  const pages = await opening.buffer.get(key,
    (signal) => resolveOnlineComicChapterPages({ book, source, chapter, protocol, dataSaver: false, signal }));
  if (!canPrepare() || !pages.length) return;
  const index = clampComicPageIndex(pageIndex, pages.length);
  if (Platform.OS === 'android') {
    // 只终止图片预取。目录和页图清单仍可交给阅读器。
    const controller = new AbortController();
    const cancel = () => controller.abort();
    opening.requestedPage = pages[index];
    opening.images = { chapter: key, index, cancel };
    signal.addEventListener('abort', cancel, { once: true });
    const visibility = AppState.addEventListener('change', state => { if (state !== 'active') cancel(); });
    const pressure = AppState.addEventListener('memoryWarning', cancel);
    try {
      return await prepareAndroidOpening(pages, index, controller.signal, canPrepare, () => {
        opening.hintedPage = pages[index];
      }, wide && prefs.mode === 'spread');
    } finally {
      signal.removeEventListener('abort', cancel);
      visibility.remove();
      pressure.remove();
      if (opening.images?.cancel === cancel) opening.images = undefined;
    }
  }
  if (Platform.OS !== 'web') return prepareOpeningImage(pages[index], signal);
  // 复用浏览器低优先级的图片请求。普通分页和条漫最多取三张，双页封面后紧跟一跨。
  let indices = [index, index + 1, index + 2];
  if (wide && prefs.mode === 'spread') {
    const spreads = buildComicSpreads(pages, { mode: 'spread', direction: prefs.direction, coverAlone: true });
    const at = findSpreadIndexForPage(spreads, index);
    const current = spreads[at]!.pageIndices;
    indices = current.length > 1 ? current : current.concat(spreads[at + 1]?.pageIndices ?? []);
  }
  const prepared = await Promise.all(indices.map((i) => prepareOpeningImage(pages[i], signal)));
  if (prepared.filter(Boolean).length >= 2) opening.hintedPage = pages[index];
}

export interface OnlineComicReaderProps {
  visible: boolean;
  book: BookSourceBookItem | null;
  source: BookSourceConfig | null;
  catalog?: BookSourceCatalog | null;
  initialChapterIndex?: number;
  initialChapterId?: string;
  initialChapterPreview?: ComicChapterPreviewResult;
  offlineParts?: SavedMedia[];
  opening?: ComicOpening;
  initialPageIndex?: number;
  followed?: boolean;
  onToggleFollow?: () => void;
  onSaveProgress?: (payload: OnlineComicProgressPayload) => void;
  onClose: () => void;
  testID?: string;
}

function TocListIcon({ size = 16, color }: { size?: number; color: string }): React.JSX.Element {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Line x1="4" y1="6.5" x2="20" y2="6.5" stroke={color} strokeWidth={1.9} strokeLinecap="round" />
      <Line x1="4" y1="12" x2="20" y2="12" stroke={color} strokeWidth={1.9} strokeLinecap="round" />
      <Line x1="4" y1="17.5" x2="14" y2="17.5" stroke={color} strokeWidth={1.9} strokeLinecap="round" />
    </Svg>
  );
}

function CloseIcon({ size = 16, color }: { size?: number; color: string }): React.JSX.Element {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M18 6 6 18M6 6l12 12" stroke={color} strokeWidth={2} strokeLinecap="round" />
    </Svg>
  );
}

function ImageBrokenIcon({ color }: { color: string }): React.JSX.Element {
  return (
    <Svg width={24} height={24} viewBox="0 0 24 24" fill="none">
      <Rect x="3" y="4" width="18" height="16" rx="2.5" stroke={color} strokeWidth={1.7} />
      <Path d="m4 17 5-5 4 4 3-3 4 4" stroke={color} strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

function AutoScrollMouseIcon({ size = 19, color }: { size?: number; color: string }): React.JSX.Element {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Rect x="7" y="3" width="10" height="14" rx="5" stroke={color} strokeWidth={1.9} />
      <Path d="M12 7v3M9 19l3 2.5L15 19" stroke={color} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

function SunGlyphIcon({ size = 18, color }: { size?: number; color: string }): React.JSX.Element {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Circle cx="12" cy="12" r="4" stroke={color} strokeWidth={1.9} />
      <Path d="M12 2.5v2M12 19.5v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2.5 12h2M19.5 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" stroke={color} strokeWidth={1.9} strokeLinecap="round" />
    </Svg>
  );
}

function SlidersGlyphIcon({ size = 19, color }: { size?: number; color: string }): React.JSX.Element {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1.5 14h5M9.5 8h5M17.5 16h5" stroke={color} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

function PauseGlyphIcon({ color }: { color: string }): React.JSX.Element {
  return (
    <Svg width={13} height={13} viewBox="0 0 24 24" fill="none">
      <Rect x="6" y="5" width="4" height="14" rx="1" fill={color} />
      <Rect x="14" y="5" width="4" height="14" rx="1" fill={color} />
    </Svg>
  );
}

function PlayGlyphIcon({ color }: { color: string }): React.JSX.Element {
  return (
    <Svg width={13} height={13} viewBox="0 0 24 24" fill="none">
      <Path d="M8 5.5v13l10.5-6.5z" fill={color} />
    </Svg>
  );
}

function FrostedGrainOverlay(): React.JSX.Element | null {
  if (Platform.OS !== 'web') return null;
  return (
    <View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        {
          opacity: 0.045,
          backgroundImage: FROSTED_GLASS_GRAIN_DATA_URI,
          borderRadius: 'inherit',
        } as unknown as object,
      ]}
    />
  );
}

function getOnlineComicPrefsStorage(): Pick<Storage, 'getItem' | 'setItem'> | null {
  try {
    const storage = (globalThis as { localStorage?: Storage }).localStorage;
    if (storage && typeof storage.getItem === 'function' && typeof storage.setItem === 'function') {
      return storage;
    }
  } catch {
    // ignore browser storage errors
  }
  return getNativePrefsStorage();
}

function loadSavedOnlineComicPrefs(
  hint: BookSourceBookItem['comicReadingHint'],
  isWide: boolean
): OnlineComicPrefs {
  const recommended = resolveRecommendedComicPrefs(hint, isWide);
  const defaults: OnlineComicPrefs = {
    mode: recommended.mode,
    direction: recommended.direction,
    canvasTheme: 'paper',
    webtoonMaxWidth: 860,
    dataSaver: nativeDataSaverPreference ?? false,
    brightness: 100,
    eyeCare: 0,
    autoNextChapter: true,
    showCornerHud: true,
  };
  try {
    const storage = getOnlineComicPrefsStorage();
    const rawV2 = storage?.getItem(COMIC_READER_PREFS_KEY);
    if (rawV2) {
      const parsed = JSON.parse(rawV2) as Partial<OnlineComicPrefs>;
      const dataSaver = typeof parsed.dataSaver === 'boolean' ? parsed.dataSaver : defaults.dataSaver;
      if (Platform.OS !== 'web') {
        nativeDataSaverPreference = dataSaver;
      }
      return {
        mode:
          parsed.mode === 'webtoon' || parsed.mode === 'single' || parsed.mode === 'spread'
            ? parsed.mode
            : defaults.mode,
        direction:
          parsed.direction === 'rtl' || parsed.direction === 'ltr'
            ? parsed.direction
            : defaults.direction,
        canvasTheme:
          parsed.canvasTheme === 'paper' ||
          parsed.canvasTheme === 'gray' ||
          parsed.canvasTheme === 'dark'
            ? parsed.canvasTheme
            : defaults.canvasTheme,
        webtoonMaxWidth:
          typeof parsed.webtoonMaxWidth === 'number' && parsed.webtoonMaxWidth >= 0
            ? parsed.webtoonMaxWidth
            : defaults.webtoonMaxWidth,
        dataSaver,
        brightness:
          typeof parsed.brightness === 'number'
            ? clampComicBrightness(parsed.brightness)
            : defaults.brightness,
        eyeCare:
          typeof parsed.eyeCare === 'number'
            ? clampComicEyeCare(parsed.eyeCare)
            : defaults.eyeCare,
        autoNextChapter:
          typeof parsed.autoNextChapter === 'boolean'
            ? parsed.autoNextChapter
            : defaults.autoNextChapter,
        showCornerHud:
          typeof parsed.showCornerHud === 'boolean'
            ? parsed.showCornerHud
            : defaults.showCornerHud,
      };
    }
    // Migrate non-theme reading prefs from v1 while adopting the new V3 default light frosted theme
    const rawV1 = storage?.getItem(COMIC_READER_PREFS_KEY_V1);
    if (!rawV1) return defaults;
    const legacy = JSON.parse(rawV1) as Partial<OnlineComicPrefs>;
    return {
      ...defaults,
      mode:
        legacy.mode === 'webtoon' || legacy.mode === 'single' || legacy.mode === 'spread'
          ? legacy.mode
          : defaults.mode,
      direction:
        legacy.direction === 'rtl' || legacy.direction === 'ltr'
          ? legacy.direction
          : defaults.direction,
      webtoonMaxWidth:
        typeof legacy.webtoonMaxWidth === 'number' && legacy.webtoonMaxWidth >= 0
          ? legacy.webtoonMaxWidth
          : defaults.webtoonMaxWidth,
      dataSaver: typeof legacy.dataSaver === 'boolean' ? legacy.dataSaver : defaults.dataSaver,
    };
  } catch {
    return defaults;
  }
}

function saveOnlineComicPrefs(prefs: OnlineComicPrefs): void {
  if (Platform.OS !== 'web') {
    nativeDataSaverPreference = prefs.dataSaver;
  }
  try {
    getOnlineComicPrefsStorage()?.setItem(
      COMIC_READER_PREFS_KEY,
      JSON.stringify(prefs)
    );
  } catch {
    // ignore storage quota errors
  }
}

function formatChapterName(chapter: ComicPreviewChapter | null): string {
  if (!chapter) return '';
  const num = chapter.chapterNumber?.trim();
  const title = chapter.title?.trim();
  if (num && title && !title.includes(num)) {
    return `第 ${num} 话 · ${title}`;
  }
  if (title) return title;
  if (num) return `第 ${num} 话`;
  return `第 ${chapter.index + 1} 话`;
}

function stripPageRatio(page: ComicPageRef): number {
  return page.width && page.height && page.height > 0 ? page.width / page.height : 0.7;
}

interface ComicStreamPageImageProps {
  page: ComicPageRef;
  pageNumber: number;
  variant: 'webtoon' | 'paged';
  theme: OnlineComicTheme;
  viewportHeight: number;
  containerWidth: number;
  current: boolean;
  clarity: boolean;
  retryPrimary?: React.RefObject<(() => void) | null>;
  fileOnly?: boolean;
  decodeAhead?: boolean;
  slotKey: string;
  onSettled: (key: string, width?: number, height?: number) => void;
  onProgress?: AndroidComicFiles['onProgress'];
  onImageMeasured?: (pageIndex: number, width: number, height: number, quality: ComicVariant) => void;
  onRetry: () => void;
  onCanvasTap?: () => void;
}

const ComicStreamPageImage = React.memo(function ComicStreamPageImageImpl({
  page,
  pageNumber,
  variant,
  theme,
  viewportHeight,
  containerWidth,
  current,
  clarity,
  retryPrimary,
  fileOnly,
  decodeAhead,
  slotKey,
  onSettled,
  onProgress,
  onImageMeasured,
  onRetry,
  onCanvasTap,
}: ComicStreamPageImageProps): React.JSX.Element {
  const [useFallbackSrc, setUseFallbackSrc] = useState(false);
  const [forceProxy, setForceProxy] = useState(false);
  const [status, setStatus] = useState<'loading' | 'loaded' | 'error'>(page.src || page.fallbackSrc || page.offlineFile ? 'loading' : 'error');
  const [decodedImageUri, setDecodedImageUri] = useState('');
  const [retried, setRetried] = useState(false);
  const failedInBackground = useRef(false);
  const [measured, setMeasured] = useState<{ width: number; height: number }>();
  const measuredRatio = measured ? measured.width / measured.height : stripPageRatio(page);

  const local = useLocalMedia(page.offlineFile);
  useEffect(() => { if (local?.error) setStatus('error'); }, [local?.error]);
  const activeRawSrc = page.offlineFile ? local?.url ?? '' :
    useFallbackSrc && page.fallbackSrc ? page.fallbackSrc : page.src ?? page.fallbackSrc ?? '';
  useLayoutEffect(() => {
    if (!retryPrimary || !useFallbackSrc || !page.src || status !== 'loaded') return;
    const reload = () => {
      setRetried(true);
      setUseFallbackSrc(false);
      setForceProxy(false);
      setStatus('loading');
    };
    retryPrimary.current = reload;
    return () => { if (retryPrimary.current === reload) retryPrimary.current = null; };
  }, [retryPrimary, useFallbackSrc, page.src, status]);

  // 节点按章节、画质与重试次数区分。命中缓存时 onLoad 可能早于首次 effect，不能再把已显示的图设回 loading。
  useEffect(() => {
    if (status !== 'error') return;
    if (!current && !retried) failedInBackground.current = true;
    if (current && failedInBackground.current && !retried && activeRawSrc) {
      // 后台一次短暂断线不应把错误卡片带到前台。只在用户真正翻到时重试一次。
      setRetried(true);
      setUseFallbackSrc(false);
      setForceProxy(false);
      setStatus('loading');
      return;
    }
    onSettled(slotKey);
  }, [status, onSettled, slotKey, current, retried, activeRawSrc]);

  useEffect(() => {
    if (page.contentTransform !== 'manwa_aes128_cbc') {
      setDecodedImageUri('');
      return;
    }
    if (!activeRawSrc) return;
    const cacheKey = `${Platform.OS}:${activeRawSrc}`;
    const cachedUri = manwaDecodedUriCache.get(cacheKey);
    if (cachedUri) {
      manwaDecodedUriCache.delete(cacheKey);
      manwaDecodedUriCache.set(cacheKey, cachedUri);
      setDecodedImageUri(cachedUri);
      return;
    }
    const controller = new AbortController();
    const requestUrl = Platform.OS === 'web'
      ? resolveComicImageUrlForWeb(activeRawSrc, { forceProxy: true })
      : activeRawSrc;
    setStatus('loading');
    setDecodedImageUri('');
    const deadline = setTimeout(() => {
      controller.abort();
      setStatus('error');
    }, VISIBLE_IMAGE_TIMEOUT_MS);
    const nativeHeaders = Platform.OS === 'web' ? undefined : getComicImageHeaders(activeRawSrc);
    void fetch(requestUrl, {
      method: 'GET',
      headers: {
        Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
        ...(nativeHeaders ?? {}),
      },
      credentials: 'omit',
      signal: controller.signal,
    }).then(async (response) => {
      if (!response.ok) throw new Error(`图片请求失败（HTTP ${response.status}）。`);
      const decoded = await decodeManwaImageAsync(new Uint8Array(await response.arrayBuffer()), {
        includeBase64: Platform.OS !== 'web',
      });
      if (controller.signal.aborted) return '';
      if (Platform.OS === 'web') {
        const buffer = decoded.bytes.buffer.slice(
          decoded.bytes.byteOffset,
          decoded.bytes.byteOffset + decoded.bytes.byteLength
        ) as ArrayBuffer;
        const objectUrl = URL.createObjectURL(new Blob([buffer], { type: decoded.mimeType }));
        rememberManwaDecodedUri(cacheKey, objectUrl);
        return objectUrl;
      }
      const dataUri = `data:${decoded.mimeType};base64,${decoded.base64}`;
      rememberManwaDecodedUri(cacheKey, dataUri);
      return dataUri;
    }).then((uri) => {
      if (!controller.signal.aborted) setDecodedImageUri(uri);
    }).catch(() => {
      if (!controller.signal.aborted) setStatus('error');
    }).finally(() => clearTimeout(deadline));
    return () => {
      clearTimeout(deadline);
      controller.abort();
    };
  }, [activeRawSrc, page.contentTransform, retried]);

  const resolvedUri = useMemo(() => {
    if (!activeRawSrc) return '';
    if (page.contentTransform === 'manwa_aes128_cbc') return decodedImageUri;
    if (Platform.OS !== 'web') return activeRawSrc;
    return resolveComicImageUrlForWeb(activeRawSrc, { forceProxy });
  }, [activeRawSrc, decodedImageUri, forceProxy, page.contentTransform]);

  const handleLoad = useCallback(
    (e: { nativeEvent?: { source?: { width?: number; height?: number } } }) => {
      setStatus('loaded');
      const w = e?.nativeEvent?.source?.width;
      const h = e?.nativeEvent?.source?.height;
      onSettled(slotKey, w, h);
      if (typeof w === 'number' && typeof h === 'number' && w > 0 && h > 0) {
        setMeasured({ width: w, height: h });
      }
    },
    [onSettled, slotKey]
  );

  // 预载下一话时没有当前话的测量回调，切话后补交尺寸，避免条漫滚过后占位高度突然变化。
  useLayoutEffect(() => {
    if (status === 'loaded' && measured) {
      onImageMeasured?.(page.index, measured.width, measured.height, comicVariant(page, useFallbackSrc || !page.src));
    }
  }, [status, page, useFallbackSrc, onImageMeasured, measured]);

  const pagedImage = useRef<HTMLImageElement>(null);
  useComicCanvas(pagedImage, resolvedUri, clarity && current && !fileOnly && status === 'loaded', 1, page.mimeType);
  useEffect(() => {
    if (decodeAhead && status === 'loaded') void pagedImage.current?.decode?.().catch(() => {});
  }, [decodeAhead, status, resolvedUri]);

  const handleWebLoad = useCallback((event: React.SyntheticEvent<HTMLImageElement>) => {
    const image = event.currentTarget;
    const { naturalWidth: w, naturalHeight: h } = image;
    handleLoad({ nativeEvent: { source: { width: w, height: h } } });
    // 首批图片可能在首图报告尺寸之前完成，大图等调度窗口确认后再处理。
    if (!current && !fileOnly && w * h * 4 <= WEB_COMIC_DECODE_BYTES) void image.decode?.().catch(() => {});
  }, [current, fileOnly, handleLoad]);

  const handleError = useCallback(() => {
    // 1. Auto-fallback to proxy once on Web if not yet proxied
    if (Platform.OS === 'web' && !forceProxy && /^https:\/\//i.test(activeRawSrc)) {
      const proxied = resolveComicImageUrlForWeb(activeRawSrc, { forceProxy: true });
      if (proxied && proxied !== resolvedUri) {
        setForceProxy(true);
        setStatus('loading');
        return;
      }
    }
    // 2. Fallback to secondary low-res URL if available
    if (!useFallbackSrc && page.fallbackSrc && page.fallbackSrc !== page.src) {
      setUseFallbackSrc(true);
      setForceProxy(false);
      setStatus('loading');
      return;
    }
    setStatus('error');
  }, [activeRawSrc, forceProxy, page.fallbackSrc, page.src, resolvedUri, useFallbackSrc]);

  useEffect(() => {
    if (status !== 'loading' || !resolvedUri) return;
    const deadline = setTimeout(handleError, VISIBLE_IMAGE_TIMEOUT_MS);
    return () => clearTimeout(deadline);
  }, [current, status, resolvedUri, handleError]);

  // 条漫成功、加载中和失败三种状态使用同一高度，避免上一页失败时把当前页推离视口。
  const computedHeight = variant === 'webtoon'
    ? stripPageHeight(containerWidth, viewportHeight, measuredRatio) : viewportHeight;
  if (status === 'error' || (!resolvedUri && status !== 'loading')) {
    const compact = variant === 'webtoon' && computedHeight < 220;
    return (
      <View
        style={[
          styles.pageErrorCard,
          { backgroundColor: theme.panelBg, borderColor: theme.border },
          variant === 'webtoon'
            ? { height: computedHeight, marginVertical: 0, paddingVertical: compact ? 0 : 24 }
            : { minHeight: Math.min(360, viewportHeight * 0.55) },
        ]}
      >
        {!compact && (
          <>
            <ImageBrokenIcon color={theme.muted} />
            <Text style={[styles.pageErrorTitle, { color: theme.ink }]}>
              第 {pageNumber} 页图片加载失败
            </Text>
            <Text style={[styles.pageErrorSub, { color: theme.muted }]}>
              可能是图床网络波动或防盗链限制
            </Text>
          </>
        )}
        <Pressable
          onPress={onRetry}
          accessibilityRole="button"
          accessibilityLabel={`重新加载第 ${pageNumber} 页`}
          style={({ pressed }) => [
            styles.pageRetryBtn,
            { backgroundColor: theme.accent },
            pressed && { opacity: 0.8 },
          ]}
        >
          <RefreshIcon size={13} color="#FFFFFF" strokeWidth={2.2} />
          <Text style={styles.pageRetryBtnText}>{compact ? `重新加载第 ${pageNumber} 页` : '重新加载页图'}</Text>
        </Pressable>
      </View>
    );
  }

  if (!resolvedUri) {
    return (
      <View style={[styles.pagedImageSlot, { height: computedHeight, width: '100%' }]}>
        {current ? <ActivityIndicator size="small" color={theme.accent} /> : null}
      </View>
    );
  }

  if (variant === 'webtoon') {
    if (Platform.OS === 'web') {
      return (
        <View style={[styles.webtoonPageBox, { minHeight: computedHeight }]}>
          {current && status === 'loading' ? (
            <View
              style={[
                StyleSheet.absoluteFill,
                styles.webtoonSkeleton,
                { backgroundColor: theme.glass.recessedBg },
              ]}
            >
              <ActivityIndicator size="small" color={theme.accent} />
              <Text style={[styles.pageNumHint, { color: theme.muted }]}>
                第 {pageNumber} 页
              </Text>
            </View>
          ) : null}
          <img
            key={resolvedUri}
            ref={pagedImage}
            crossOrigin={comicCrossOrigin(resolvedUri)}
            src={resolvedUri}
            alt={page.alt || `第 ${pageNumber} 页`}
            loading="eager"
            fetchPriority={current ? 'high' : 'auto'}
            width={Math.round(containerWidth || viewportHeight * 0.65)}
            height={computedHeight}
            decoding="async"
            onClick={onCanvasTap}
            onLoad={handleWebLoad}
            onError={handleError}
            style={{
              display: fileOnly ? 'none' : 'block',
              opacity: status === 'loaded' ? 1 : 0,
              width: '100%',
              height: computedHeight,
              objectFit: 'contain',
              userSelect: 'none',
              backgroundColor: theme.bg,
              cursor: onCanvasTap ? 'pointer' : 'default',
            }}
          />
        </View>
      );
    }

    return (
      <Pressable
        onPress={onCanvasTap}
        style={[styles.webtoonPageBox, { height: computedHeight }]}
      >
        {current && status === 'loading' ? (
          <View style={[StyleSheet.absoluteFill, styles.pageLoadingOverlay]}>
            <ActivityIndicator size="small" color={theme.accent} />
          </View>
        ) : null}
        <NativeComicImage
          key={resolvedUri}
          current={current}
          clarity={clarity}
          width={containerWidth}
          height={computedHeight}
          source={(() => {
            const headers = getComicImageHeaders(activeRawSrc);
            return headers ? { uri: resolvedUri, headers } : { uri: resolvedUri };
          })()}
          onLoad={handleLoad}
          onProgress={current && status === 'loading' ? onProgress : undefined}
          onError={handleError}
        />
      </Pressable>
    );
  }

  // Paged / Spread item
  const maxPageHeight = Math.max(1, viewportHeight);
  if (Platform.OS === 'web') {
    return (
      <View pointerEvents="none" style={[styles.pagedImageSlot, { height: maxPageHeight }]}>
        {current && status === 'loading' ? (
          <View style={[StyleSheet.absoluteFill, styles.pageLoadingOverlay]}>
            <ActivityIndicator size="small" color={theme.accent} />
            <Text style={[styles.pageNumHint, { color: theme.muted }]}>
              正在加载第 {pageNumber} 页…
            </Text>
          </View>
        ) : null}
        <img
          key={resolvedUri}
          ref={pagedImage}
          crossOrigin={comicCrossOrigin(resolvedUri)}
          src={resolvedUri}
          alt={page.alt || `第 ${pageNumber} 页`}
          loading="eager"
          fetchPriority={current ? 'high' : 'low'}
          decoding="async"
          onLoad={handleWebLoad}
          onError={handleError}
          style={{
            display: fileOnly ? 'none' : 'block',
            opacity: status === 'loaded' ? 1 : 0,
            maxWidth: '100%',
            maxHeight: maxPageHeight,
            width: 'auto',
            height: 'auto',
            objectFit: 'contain',
            userSelect: 'none',
          }}
        />
      </View>
    );
  }

  return (
    <View pointerEvents="none" style={[styles.pagedImageSlot, { height: maxPageHeight, width: '100%' }]}>
      {current && status === 'loading' ? (
        <View style={[StyleSheet.absoluteFill, styles.pageLoadingOverlay]}>
          <ActivityIndicator size="small" color={theme.accent} />
        </View>
      ) : null}
      <NativeComicImage
        key={resolvedUri}
        current={current}
        clarity={clarity}
        width={containerWidth}
        height={maxPageHeight}
        source={(() => {
          const headers = getComicImageHeaders(activeRawSrc);
          return headers ? { uri: resolvedUri, headers } : { uri: resolvedUri };
        })()}
        onLoad={handleLoad}
        onProgress={current && status === 'loading' ? onProgress : undefined}
        onError={handleError}
      />
    </View>
  );
});

export function OnlineComicReader(props: OnlineComicReaderProps): React.JSX.Element | null {
  if (!props.visible || !props.book || !props.source) return null;
  // 切书或切换同名书的来源时，先丢弃上次会话的章节与页码，再创建新会话。
  const key = JSON.stringify([props.source.id, props.source.catalogUrl, props.book.id, props.book.downloadUrl ?? props.book.path]);
  return <OnlineComicSession key={key} {...props} />;
}

function OnlineComicSession({
  visible,
  book,
  source,
  catalog,
  initialChapterIndex = 0,
  initialChapterId,
  initialChapterPreview,
  offlineParts,
  opening,
  initialPageIndex = 0,
  followed = false,
  onToggleFollow,
  onSaveProgress,
  onClose,
  testID,
}: OnlineComicReaderProps): React.JSX.Element {
  const insets = useContext(SafeAreaInsetsContext);
  const isWeb = Platform.OS === 'web';
  const topSafePad = insets?.top ?? 0;
  const stripPaddingTop = topSafePad + 64;
  const { width, height } = useResponsiveLayout();
  const reduceMotion = useReduceMotion();
  const isWide = width >= 760;
  const previewProtocol = offlineParts ? offlineParts[0]?.protocol :
    book && source ? detectComicPreviewProtocol(book, source, catalog) ?? undefined : undefined;
  const supportsQualityToggle = !offlineParts && supportsComicDataSaverQuality(previewProtocol);
  const canDownload = Boolean(previewProtocol && !offlineParts);
  useEffect(() => { if (canDownload) void mediaDownloads.load(); }, [canDownload]);
  const hasTopRightControls =
    canDownload || supportsQualityToggle || Boolean(onToggleFollow) || (Platform.OS === 'web' && isTauriDesktop());

  const [prefs, setPrefs] = useState<OnlineComicPrefs>(() =>
    loadSavedOnlineComicPrefs(book?.comicReadingHint, isWide)
  );
  const prefsRef = useRef<OnlineComicPrefs>(prefs);
  prefsRef.current = prefs;
  const effectiveDataSaver = supportsQualityToggle ? prefs.dataSaver : false;
  const [chromeVisible, setChromeVisible] = useState(true);
  const [chromeMounted, setChromeMounted] = useState(true);
  const [bottomDockHeight, setBottomDockHeight] = useState(118);
  const [bottomDockWidth, setBottomDockWidth] = useState(680);
  const chromeVisibleRef = useRef(chromeVisible);
  chromeVisibleRef.current = chromeVisible;
  const chromeAnim = useRef(new Animated.Value(1)).current;
  const chromeRightAnim = useRef(new Animated.Value(1)).current;
  const chromeSheenAnim = useRef(new Animated.Value(0)).current;
  const followBounceAnim = useRef(new Animated.Value(1)).current;
  const qualityBounceAnim = useRef(new Animated.Value(1)).current;
  const cornerAnim = useRef(new Animated.Value(0)).current;
  const [cornerMounted, setCornerMounted] = useState(false);
  const cornerVisibleRef = useRef(false);
  const useChromeNativeDriver = Platform.OS !== 'web';
  const [activePanel, setActivePanel] = useState<
    'chapters' | 'brightness' | 'settings' | 'pages' | null
  >(null);
  const [pagedAreaHeight, setPagedAreaHeight] = useState(0);
  const [autoScrollActive, setAutoScrollActive] = useState(false);
  const [autoScrollPaused, setAutoScrollPaused] = useState(false);
  const [autoScrollSpeed, setAutoScrollSpeed] = useState<AutoScrollSpeedValue>(1.3);
  const [clockLabel, setClockLabel] = useState(() => formatClockHHMM());
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollOffsetRef = useRef(0);
  const [autoNextArmed, setAutoNextArmed] = useState(false);
  const autoNextArmedRef = useRef(false);
  const autoNextTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoNextProgressAnim = useRef(new Animated.Value(0)).current;
  const chapterEnteredAtRef = useRef<number>(Date.now());
  const autoNextTriggeredKeyRef = useRef<string>('');
  const autoNextDismissedKeyRef = useRef<string>('');
  const autoScrollPendingNextRef = useRef(false);

  const flashToast = useCallback((msg: string) => {
    setToastMessage(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      setToastMessage(null);
      toastTimerRef.current = null;
    }, 1800);
  }, []);

  useEffect(() => {
    if (visible && Platform.OS === 'web') ensureOnlineComicCss();
  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    setClockLabel(formatClockHHMM());
    const timer = setInterval(() => setClockLabel(formatClockHHMM()), 30_000);
    return () => clearInterval(timer);
  }, [visible]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  // 悬浮冰透顶栏双岛 + 悬浮底栏：弹性进场 / 丝滑退场 + 入场掠光动效
  useEffect(() => {
    if (chromeVisible) {
      setChromeMounted(true);
      if (reduceMotion) {
        chromeAnim.setValue(1);
        chromeRightAnim.setValue(1);
        return;
      }
      chromeAnim.stopAnimation();
      chromeRightAnim.stopAnimation();
      chromeSheenAnim.stopAnimation();
      chromeSheenAnim.setValue(0);
      Animated.parallel([
        Animated.spring(chromeAnim, {
          toValue: 1,
          damping: 16,
          stiffness: 270,
          mass: 0.72,
          useNativeDriver: useChromeNativeDriver,
        }),
        Animated.sequence([
          Animated.delay(40),
          Animated.spring(chromeRightAnim, {
            toValue: 1,
            damping: 15,
            stiffness: 290,
            mass: 0.68,
            useNativeDriver: useChromeNativeDriver,
          }),
        ]),
        Animated.timing(chromeSheenAnim, {
          toValue: 1,
          duration: 760,
          delay: 120,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: useChromeNativeDriver,
        }),
      ]).start();
      return;
    }
    if (reduceMotion) {
      chromeAnim.setValue(0);
      chromeRightAnim.setValue(0);
      setChromeMounted(false);
      return;
    }
    chromeAnim.stopAnimation();
    chromeRightAnim.stopAnimation();
    Animated.parallel([
      Animated.timing(chromeAnim, {
        toValue: 0,
        duration: 185,
        easing: Easing.in(Easing.cubic),
        useNativeDriver: useChromeNativeDriver,
      }),
      Animated.timing(chromeRightAnim, {
        toValue: 0,
        duration: 165,
        easing: Easing.in(Easing.cubic),
        useNativeDriver: useChromeNativeDriver,
      }),
    ]).start(({ finished }) => {
      if (finished && !chromeVisibleRef.current) {
        setChromeMounted(false);
      }
    });
  }, [chromeVisible, reduceMotion, chromeAnim, chromeRightAnim, chromeSheenAnim, useChromeNativeDriver]);

  // 清屏态右下角冰透角标胶囊平滑显隐
  const cornerHudVisible = !chromeVisible && prefs.showCornerHud && !autoScrollActive;
  cornerVisibleRef.current = cornerHudVisible;
  useEffect(() => {
    if (cornerHudVisible) {
      setCornerMounted(true);
      if (reduceMotion) {
        cornerAnim.setValue(1);
        return;
      }
      cornerAnim.stopAnimation();
      Animated.spring(cornerAnim, {
        toValue: 1,
        damping: 17,
        stiffness: 280,
        mass: 0.72,
        useNativeDriver: useChromeNativeDriver,
      }).start();
      return;
    }
    if (reduceMotion) {
      cornerAnim.setValue(0);
      setCornerMounted(false);
      return;
    }
    cornerAnim.stopAnimation();
    Animated.timing(cornerAnim, {
      toValue: 0,
      duration: 150,
      easing: Easing.in(Easing.quad),
      useNativeDriver: useChromeNativeDriver,
    }).start(({ finished }) => {
      if (finished && !cornerVisibleRef.current) {
        setCornerMounted(false);
      }
    });
  }, [cornerHudVisible, reduceMotion, cornerAnim, useChromeNativeDriver]);

  // Chapter list state
  const [chapters, setChapters] = useState<ComicPreviewChapter[]>([]);
  const [hasMoreChapters, setHasMoreChapters] = useState(false);
  const [nextChapterOffset, setNextChapterOffset] = useState<number | undefined>(undefined);
  const [chaptersLoading, setChaptersLoading] = useState(false);
  const [loadingMoreChapters, setLoadingMoreChapters] = useState(false);
  const [loadMoreChaptersError, setLoadMoreChaptersError] = useState<string | null>(null);
  const chapterPageRequest = useRef<AbortController | null>(null);
  const [chaptersError, setChaptersError] = useState<{
    message: string; continuation?: ComicChapterPreviewResult;
  } | null>(null);
  const [chapterRetry, setChapterRetry] = useState<{ continuation?: ComicChapterPreviewResult } | null>(null);

  // Active chapter & page state
  const [activeChapterIdx, setActiveChapterIdx] = useState(0);
  const [loadedPages, setLoadedPages] = useState<{ key: string; pages: ComicPageRef[] } | null>(null);
  const [upcoming, setUpcoming] = useState<{ key: string; pages: ComicPageRef[] } | null>(null);
  const [chapterBuffer] = useState(() => opening?.buffer ?? new ComicChapterBuffer());
  const connection = useComicConnection(prefs.dataSaver);
  const [clarity, toggleClarity] = useComicClarity();
  const retryPrimary = useRef<(() => void) | null>(null);
  const [pagesLoading, setPagesLoading] = useState(false);
  const [pagesError, setPagesError] = useState<string | null>(null);
  const [pagesReloadTick, setPagesReloadTick] = useState(0);
  const refreshChapterPages = useRef(false);
  const [turn, recordPageTurn] = useComicPageTurn();
  const currentPageIndex = turn.index;
  const [webtoonContainerWidth, setWebtoonContainerWidth] = useState(0);

  const webtoonScrollRef = useRef<React.ComponentRef<typeof ScrollView> | null>(null);
  const webtoonContentHeightRef = useRef(0);
  const webtoonViewportHeightRef = useRef(0);
  const pagePositionsRef = useRef<number[]>([]);
  // 阅读进度用屏幕内一条参考线定位。图片窗口须覆盖整个视口，否则换页时还看得见的上一张会消失。
  const [stripRange, setStripRange] = useState({ visible: [] as number[], reverse: false });
  const { visible: visibleStrip } = stripRange;
  const stripRangeRef = useRef(stripRange);
  const updateVisibleStrip = useCallback((offset: number, viewport: number, movement = 0) => {
    const positions = pagePositionsRef.current;
    if (!positions.length || viewport <= 0) return;
    const top = Math.max(0, offset - stripPaddingTop);
    const first = comicPageAtOffset(positions, positions.length, top);
    const last = comicPageAtOffset(positions, positions.length, offset - stripPaddingTop + viewport - 1);
    const { visible: previous, reverse: wasReversing } = stripRangeRef.current;
    // 仅在用户确实回滑时调整预载，避免尺寸校正或滚动抖动让窗口反复切换。
    const reverse = Platform.OS !== 'web' && first > 0 &&
      (movement < -4 || (wasReversing && movement <= 4 && previous[0] === first));
    if (previous[0] === first && previous[previous.length - 1] === last && reverse === wasReversing) return;
    const visible = Array.from({ length: last - first + 1 }, (_, i) => first + i);
    stripRangeRef.current = { visible, reverse };
    setStripRange(stripRangeRef.current);
  }, [stripPaddingTop]);
  const restoreWebtoonPageRef = useRef<number | null>(null);
  const webtoonScrollTargetRef = useRef<{
    pageIndex: number; offset: number; withinPage: number; previousOffset?: number;
  } | null>(null);
  const readingPageRef = useRef(Math.max(0, initialPageIndex));
  const webtoonColumnWidthRef = useRef(0);
  const stripLayoutRef = useRef<{
    key: string; width: number; height: number; padding: number; offsets: number[];
  } | null>(null);
  const lastSavedKeyRef = useRef<string>('');
  const onSaveProgressRef = useRef(onSaveProgress);
  onSaveProgressRef.current = onSaveProgress;

  const theme = CANVAS_THEMES[prefs.canvasTheme];
  const effectiveMode: ComicReadingMode =
    prefs.mode === 'spread' && !isWide ? 'single' : prefs.mode;

  const setReadingPage = useCallback((index: number, forwardAt = 0, measured = 0) => {
    readingPageRef.current = index;
    recordPageTurn(index, forwardAt, measured);
  }, [recordPageTurn]);

  const scrollWebtoonToOffset = useCallback((pageIndex: number, offset: number, withinPage = 0) => {
    const scrollView = webtoonScrollRef.current;
    if (!scrollView) return;
    const y = Math.max(0, offset);
    const previous = webtoonScrollTargetRef.current;
    scrollOffsetRef.current = y;
    webtoonScrollTargetRef.current = {
      pageIndex, withinPage,
      offset: y,
      previousOffset: previous?.pageIndex === pageIndex ? previous.offset : undefined,
    };
    updateVisibleStrip(y, webtoonViewportHeightRef.current);
    scrollView.scrollTo({ y, animated: false });
  }, [updateVisibleStrip]);

  const updatePrefs = useCallback(
    (
      patchOrUpdater:
        | Partial<OnlineComicPrefs>
        | ((prev: OnlineComicPrefs) => Partial<OnlineComicPrefs>)
    ): OnlineComicPrefs => {
      const prev = prefsRef.current;
      const patch =
        typeof patchOrUpdater === 'function' ? patchOrUpdater(prev) : patchOrUpdater;
      const next: OnlineComicPrefs = { ...prev, ...patch };
      if (next.mode === 'webtoon' && prev.mode !== 'webtoon') {
        pagePositionsRef.current = [];
        webtoonColumnWidthRef.current = 0;
        webtoonScrollTargetRef.current = null;
        restoreWebtoonPageRef.current =
          readingPageRef.current > 0 ? readingPageRef.current : null;
      }
      prefsRef.current = next;
      saveOnlineComicPrefs(next);
      setPrefs(next);
      return next;
    },
    []
  );

  useEffect(() => () => {
    chapterPageRequest.current?.abort();
    chapterPageRequest.current = null;
  }, []);

  // 1. Fetch online chapter list lazily
  useEffect(() => {
    if (!visible || !book || !source) return;
    const controller = new AbortController();
    let cancelled = false;
    const forceRefresh = Boolean(chapterRetry && !chapterRetry.continuation);

    setChaptersLoading(true);
    setChaptersError(null);

    const fetchChapterPage = (offset: number) => fetchComicChapterPreviewList({
      book, source, catalog, offset, limit: 60, signal: controller.signal, forceRefresh,
    });
    const loadFirstPage = async () => {
      if (chapterRetry?.continuation) return chapterRetry.continuation;
      if (offlineParts && initialChapterPreview) return initialChapterPreview;
      return !forceRefresh && initialChapterPreview?.chapters.length
        ? initialChapterPreview
        : !forceRefresh && opening
          ? await opening.firstPage.catch((error) => {
            if (controller.signal.aborted) throw error;
            return fetchChapterPage(0);
          })
          : await fetchChapterPage(0);
    };

    void loadFirstPage()
      .then(first => locateComicChapter({
        first, chapterId: initialChapterId, chapterIndex: initialChapterIndex,
        fetchPage: fetchChapterPage, signal: controller.signal,
      }))
      .then((result) => {
        if (cancelled) return;
        const res = result.page;
        if (result.status === 'pending') {
          setChaptersError({
            message: `已加载 ${res.chapters.length} 话，尚未找到上次阅读的章节。原进度已保留。`,
            continuation: res,
          });
          setChaptersLoading(false);
          return;
        }
        setChapters(res.chapters);
        setHasMoreChapters(Boolean(res.hasMoreChapters));
        setNextChapterOffset(res.nextOffset);
        setActiveChapterIdx(result.index);
        setChaptersLoading(false);
      })
      .catch((err) => {
        if (cancelled || controller.signal.aborted) return;
        setChaptersError({
          message: err instanceof Error && err.message.trim()
            ? err.message
            : '加载漫画章节目录失败，请检查网络后重试。',
        });
        setChaptersLoading(false);
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [visible, book, source, catalog, initialChapterIndex, initialChapterId, initialChapterPreview, offlineParts, opening, chapterRetry]);

  const handleLoadMoreChapters = useCallback(async () => {
    if (!visible || !book || !source || chapterPageRequest.current || !hasMoreChapters || nextChapterOffset === undefined) return;
    const offset = nextChapterOffset;
    const controller = new AbortController();
    chapterPageRequest.current = controller;
    setLoadingMoreChapters(true);
    setLoadMoreChaptersError(null);
    try {
      const res = await fetchComicChapterPreviewList({
        book,
        source,
        catalog,
        offset,
        limit: 60,
        signal: controller.signal,
        forceRefresh: Boolean(loadMoreChaptersError),
      });
      if (controller.signal.aborted) return;
      setChapters((prev) => {
        const seen = new Set(prev.map((c) => c.id));
        const seenNumbers = new Set(
          prev
            .map((c) => c.chapterNumber?.trim())
            .filter((n): n is string => Boolean(n))
        );
        const merged = [...prev];
        for (const ch of res.chapters) {
          const chNum = ch.chapterNumber?.trim();
          if (seen.has(ch.id)) continue;
          if (chNum && seenNumbers.has(chNum)) continue;
          seen.add(ch.id);
          if (chNum) seenNumbers.add(chNum);
          merged.push(ch);
        }
        return merged;
      });
      setHasMoreChapters(Boolean(res.hasMoreChapters && res.nextOffset !== undefined && res.nextOffset > offset));
      setNextChapterOffset(res.nextOffset);
    } catch (err: unknown) {
      if (!controller.signal.aborted) setLoadMoreChaptersError(
        err instanceof Error && err.message.trim() ? err.message : '后续章节加载失败，请重试。'
      );
    } finally {
      if (chapterPageRequest.current === controller) {
        chapterPageRequest.current = null;
        setLoadingMoreChapters(false);
      }
    }
  }, [visible, book, source, catalog, hasMoreChapters, nextChapterOffset, loadMoreChaptersError]);

  const activeChapter = chaptersLoading || chaptersError ? null : chapters[activeChapterIdx] ?? null;
  const chapterKey = useCallback((chapter: ComicPreviewChapter) =>
    comicChapterKey(previewProtocol, chapter.id, effectiveDataSaver), [previewProtocol, effectiveDataSaver]);
  const activeKey = activeChapter ? chapterKey(activeChapter) : '';
  const pages = useMemo(
    () => loadedPages?.key === activeKey ? loadedPages.pages : [],
    [loadedPages, activeKey]
  );
  const mangaDexCredit = previewProtocol === 'mangadex_v5'
    ? activeChapter?.scanlationCredit
      ? `MangaDex · 译制组 ${activeChapter.scanlationCredit}`
      : 'MangaDex'
    : null;
  const hasPrevChapter = activeChapterIdx > 0;
  const hasNextChapter = activeChapterIdx >= 0 && activeChapterIdx < chapters.length - 1;
  const retryActivePages = useCallback(() => {
    refreshChapterPages.current = true;
    setPagesReloadTick((n) => n + 1);
  }, []);

  const nearEnd = shouldPrepareComicChapter(currentPageIndex, pages.length, effectiveMode === 'spread', connection);
  const upcomingChapter = visible && nearEnd ? chapters[activeChapterIdx + 1] : undefined;
  const upcomingKey = upcomingChapter ? chapterKey(upcomingChapter) : undefined;
  const requestChapter = useCallback((chapter: ComicPreviewChapter, refresh = false) => {
    if (!book || !source) return Promise.reject(new Error('漫画来源不可用'));
    return chapterBuffer.get(chapterKey(chapter), async (signal) => {
      const local = offlineParts ? offlineParts.find(p => p.partId === chapter.id) :
        savedComicChapter(book, source, chapter);
      if (local) return offlinePages(local);
      if (offlineParts) throw new Error('此话没有保存到本机。');
      return resolveOnlineComicChapterPages({
        book, source, chapter, protocol: previewProtocol, dataSaver: effectiveDataSaver, signal, forceRefresh: refresh,
      });
    }, refresh);
  }, [book, source, previewProtocol, effectiveDataSaver, chapterBuffer, chapterKey, offlineParts]);

  useEffect(() => () => chapterBuffer.clear(), [chapterBuffer]);
  useEffect(() => {
    // 下一话变为当前话时保留原来的下载。旧话的迟到结果不会覆盖新选择。
    if (activeKey) chapterBuffer.retain(activeKey, upcomingKey);
  }, [activeKey, upcomingKey, chapterBuffer]);

  useEffect(() => {
    if (!visible || !book || !source || !activeChapter) return;
    const forceRefresh = refreshChapterPages.current;
    refreshChapterPages.current = false;
    const showPages = (chapterPages: ComicPageRef[]) => {
      const previousPage = readingPageRef.current;
      const startPage = clampComicPageIndex(previousPage, chapterPages.length);
      const y = pagePositionsRef.current[startPage];
      if (startPage > 0 && typeof y !== 'number') {
        restoreWebtoonPageRef.current = startPage;
      } else {
        restoreWebtoonPageRef.current = null;
        if (startPage === 0 || startPage !== previousPage) {
          scrollWebtoonToOffset(startPage, y ?? 0);
        }
      }
      setReadingPage(startPage);
      setLoadedPages({ key: activeKey, pages: chapterPages });
      setPagesLoading(false);
    };
    const ready = !forceRefresh && chapterBuffer.peek(activeKey);
    setPagesError(null);
    if (ready) {
      showPages(ready);
      return;
    }
    let cancelled = false;
    setPagesLoading(true);
    setLoadedPages(null);
    pagePositionsRef.current = [];
    void requestChapter(activeChapter, forceRefresh).then((result) => {
      if (!cancelled) showPages(result);
    }).catch((err) => {
      if (cancelled) return;
      setPagesError(err instanceof Error && err.message.trim() ? err.message : '解析本话漫画图片失败，请点击重试。');
      setPagesLoading(false);
    });
    return () => { cancelled = true; };
  }, [visible, book, source, activeChapter, activeKey, chapterBuffer, requestChapter, pagesReloadTick, scrollWebtoonToOffset, setReadingPage]);

  useEffect(() => {
    if (!upcomingChapter || !upcomingKey) {
      setUpcoming(null);
      return;
    }
    let cancelled = false;
    void requestChapter(upcomingChapter).then((result) => {
      if (!cancelled && result.length) setUpcoming({ key: upcomingKey, pages: result });
    }).catch(() => {}); // 预取失败保持当前话，打开目标章节时可重试。
    return () => { cancelled = true; };
  }, [upcomingChapter, upcomingKey, requestChapter]);

  useEffect(() => {
    if (nearEnd && !hasNextChapter && hasMoreChapters && !loadingMoreChapters && !loadMoreChaptersError) {
      void handleLoadMoreChapters();
    }
  }, [nearEnd, hasNextChapter, hasMoreChapters, loadingMoreChapters, loadMoreChaptersError, handleLoadMoreChapters]);

  // 第一次显示立即存档。连续滚动合并写入，并在收起、切后台或退出前保存最后位置。
  const pendingProgress = useRef<OnlineComicProgressPayload | null>(null);
  const lastWriteTime = useRef(-Infinity);
  const flushProgress = useCallback(() => {
    if (!pendingProgress.current) return;
    const progress = pendingProgress.current;
    pendingProgress.current = null;
    lastWriteTime.current = Date.now();
    onSaveProgressRef.current?.(progress);
  }, []);
  useEffect(() => {
    if (Platform.OS === 'web') {
      const onHide = () => {
        if (document.hidden) {
          setAutoScrollPaused(true);
          flushProgress();
        }
      };
      document.addEventListener('visibilitychange', onHide);
      window.addEventListener('pagehide', flushProgress);
      return () => {
        document.removeEventListener('visibilitychange', onHide);
        window.removeEventListener('pagehide', flushProgress);
        flushProgress();
      };
    }
    const listener = AppState.addEventListener('change', (state) => {
      if (state !== 'active') {
        setAutoScrollPaused(true);
        flushProgress();
      }
    });
    return () => {
      listener.remove();
      flushProgress();
    };
  }, [flushProgress]);

  useEffect(() => {
    if (!visible || !activeChapter || pages.length === 0) return;
    const clampedPage = clampComicPageIndex(currentPageIndex, pages.length);
    const saveKey = `${activeChapter.id}:${clampedPage}:${pages.length}`;
    if (lastSavedKeyRef.current === saveKey) return;
    lastSavedKeyRef.current = saveKey;
    pendingProgress.current = {
      chapterId: activeChapter.id,
      chapterTitle: formatChapterName(activeChapter),
      chapterIndex: activeChapterIdx,
      pageIndex: clampedPage,
      totalPages: pages.length,
    };
    if (Date.now() - lastWriteTime.current >= 750) {
      flushProgress();
      return;
    }
    const timer = setTimeout(flushProgress, 180);
    return () => clearTimeout(timer);
  }, [visible, activeChapter, activeChapterIdx, currentPageIndex, pages.length, flushProgress]);

  const spreads = useMemo(
    () =>
      buildComicSpreads(pages, {
        mode: effectiveMode,
        direction: prefs.direction,
        coverAlone: true,
      }),
    [pages, effectiveMode, prefs.direction]
  );

  const currentSpreadIndex = useMemo(
    () => findSpreadIndexForPage(spreads, currentPageIndex),
    [spreads, currentPageIndex]
  );
  const currentSpread = spreads[currentSpreadIndex] ?? null;
  const nextPages = upcoming && upcoming.key === upcomingKey ? upcoming.pages : undefined;
  const slotPrefix = (key: string) => pagesReloadTick + ':' + key;
  const [paced, setPaced] = useState(false);
  const [fileBuffer] = useState(() => Platform.OS === 'android' ? new AndroidComicFiles(setPaced) : undefined);
  const canKeepFile = useCallback((index: number, next: boolean) =>
    Boolean(openingSource((next ? nextPages : pages)?.[index])), [pages, nextPages]);
  const { slots, onSettled, currentBytes, measuredBytes } = useComicWindow({
    canKeepFile: Platform.OS === 'web' && !offlineParts ? canKeepFile : undefined,
    paced,
    reverse: stripRange.reverse,
    rapidBytes: turn.rapid && effectiveMode === 'single' ? turn.bytes : 0,
    hinted: Boolean(opening?.hintedPage && opening.hintedPage === pages[currentPageIndex]),
    chapterKey: slotPrefix(activeKey), total: pages.length,
    displayIndices: effectiveMode === 'webtoon' && visibleStrip.includes(currentPageIndex)
      ? visibleStrip : currentSpread?.displayOrderIndices ?? [],
    nextKey: upcomingKey && slotPrefix(upcomingKey), nextCount: nextPages?.length,
    strip: effectiveMode === 'webtoon', spread: !offlineParts && effectiveMode === 'spread', connection,
  });
  // 切话由文件窗口接管同一地址的请求，重试、改阅读模式或退出才清空。
  useEffect(() => () => fileBuffer?.clear(), [fileBuffer, pagesReloadTick, effectiveMode]);
  useEffect(() => {
    if (!fileBuffer) return;
    // 详情页准备的内容只跟随开读位置，切到别的话或跳页后让带宽留给新目标。
    const images = opening?.images;
    if (images && (!visible || connection !== 'normal' || (activeKey && (
      images.chapter !== activeKey || Math.abs(currentPageIndex - images.index) > 4
    )))) images.cancel();
    if (!visible || offlineParts || connection !== 'normal') {
      fileBuffer.clear();
      return;
    }
    const strip = effectiveMode === 'webtoon';
    const edge = currentPageIndex + (strip ? 4 : 5);
    const full = slots.some(slot => !slot.upcoming && slot.index === edge);
    const extended = Boolean(opening?.hintedPage && opening.hintedPage === pages[currentPageIndex]);
    const direct = !opening?.requestedPage || opening.requestedPage !== pages[currentPageIndex];
    // 双页按阅读顺序定位跨页。右开漫画的显示顺序与页码相反，续读也可能从一跨中的第二页开始。
    const pair = effectiveMode === 'spread' ? currentSpread?.pageIndices : undefined;
    const spread = pair?.length
      ? { count: pair.length, mounted: slots.filter(slot => !slot.upcoming).map(slot => slot.index) }
      : undefined;
    const start = pair?.[0] ?? currentPageIndex;
    fileBuffer.update(pages, start, {
      full, extended, strip, direct, measuredBytes, spread, chapter: activeKey,
      upcoming: nextPages ? { pages: nextPages, mounted: slots.filter(slot => slot.upcoming).map(slot => slot.index) } : undefined,
    });
  }, [fileBuffer, visible, offlineParts, effectiveMode, connection, activeKey, pagesReloadTick, pages, currentPageIndex,
    currentSpread, slots, opening, measuredBytes, nextPages]);

  const webtoonEffectiveWidth = webtoonContainerWidth ||
    (prefs.webtoonMaxWidth > 0 ? Math.min(width, prefs.webtoonMaxWidth) : width);
  const stripOffsets = useMemo(
    () => effectiveMode === 'webtoon' ? getStripOffsets(pages, webtoonEffectiveWidth, height) : [],
    [effectiveMode, pages, webtoonEffectiveWidth, height]
  );
  const stripRows = useMemo(() => buildStripRows(slots, stripOffsets), [stripOffsets, slots]);

  useLayoutEffect(() => {
    const previous = stripLayoutRef.current;
    const layout = { key: activeKey, width: webtoonEffectiveWidth, height, padding: stripPaddingTop, offsets: stripOffsets };
    stripLayoutRef.current = stripOffsets.length ? layout : null;
    if (!stripOffsets.length) return;
    const restore = restoreWebtoonPageRef.current;
    if (restore == null && previous?.key === activeKey &&
        (previous.width !== layout.width || previous.height !== layout.height)) {
      // Web 的最后一次滚动可能尚未经过 RN 的节流回调。旋转时直接读取滚动容器的位置。
      const scroll = webtoonScrollRef.current as unknown as { getScrollableNode?: () => HTMLElement } | null;
      const actualY = isWeb ? scroll?.getScrollableNode?.()?.scrollTop : undefined;
      const anchor = reflowStrip(previous, layout, actualY ?? scrollOffsetRef.current);
      if (anchor) {
        pagePositionsRef.current = stripOffsets.slice(0, -1);
        if (readingPageRef.current !== anchor.pageIndex) setReadingPage(anchor.pageIndex);
        scrollWebtoonToOffset(anchor.pageIndex, anchor.offset, anchor.withinPage);
        return;
      }
    }
    const intent = webtoonScrollTargetRef.current;
    const target = restore ?? intent?.pageIndex ?? readingPageRef.current;
    const previousTop = pagePositionsRef.current[target];
    pagePositionsRef.current = stripOffsets.slice(0, -1);
    const top = pagePositionsRef.current[target];
    if (top === undefined) return;
    // 真实尺寸替换预估高度时，读者仍应看到同一页的同一行，包括从中间向回读。
    if (restore == null && !intent && (previousTop === undefined || previousTop === top)) {
      updateVisibleStrip(scrollOffsetRef.current, webtoonViewportHeightRef.current || height);
      return;
    }
    const within = restore != null ? 0 : intent?.withinPage ?? (scrollOffsetRef.current - (previousTop ?? top));
    const y = Math.max(0, top + within);
    restoreWebtoonPageRef.current = null;
    if (intent?.pageIndex !== target || Math.abs(intent.offset - y) >= 1) {
      scrollWebtoonToOffset(target, y, within);
    } else {
      updateVisibleStrip(y, webtoonViewportHeightRef.current || height);
    }
  }, [stripOffsets, scrollWebtoonToOffset, updateVisibleStrip, height, activeKey, webtoonEffectiveWidth,
    stripPaddingTop, isWeb, setReadingPage]);
  const isAtLastPage =
    effectiveMode === 'webtoon'
      ? pages.length > 0 && currentPageIndex >= pages.length - 1
      : spreads.length > 0 && currentSpreadIndex >= spreads.length - 1;

  const cancelAutoNextCountdown = useCallback(
    (markDismissed = false) => {
      if (autoNextTimerRef.current) {
        clearTimeout(autoNextTimerRef.current);
        autoNextTimerRef.current = null;
      }
      autoNextProgressAnim.stopAnimation();
      autoNextProgressAnim.setValue(0);
      if (autoNextArmedRef.current) {
        autoNextArmedRef.current = false;
        setAutoNextArmed(false);
      }
      if (markDismissed && activeKey) {
        autoNextDismissedKeyRef.current = activeKey;
      }
    },
    [activeKey, autoNextProgressAnim]
  );

  useEffect(() => {
    chapterEnteredAtRef.current = Date.now();
    autoNextTriggeredKeyRef.current = '';
    autoNextDismissedKeyRef.current = '';
    cancelAutoNextCountdown(false);
  }, [activeKey, visible, cancelAutoNextCountdown]);

  useEffect(() => {
    return () => {
      if (autoNextTimerRef.current) {
        clearTimeout(autoNextTimerRef.current);
        autoNextTimerRef.current = null;
      }
    };
  }, []);

  const goToChapter = useCallback(
    (nextIdx: number) => {
      if (nextIdx < 0 || nextIdx >= chapters.length) return;
      cancelAutoNextCountdown(false);
      setActivePanel(null);
      if (nextIdx === activeChapterIdx) return;
      chapterEnteredAtRef.current = Date.now();
      autoNextTriggeredKeyRef.current = '';
      autoNextDismissedKeyRef.current = '';
      pagePositionsRef.current = [];
      restoreWebtoonPageRef.current = null;
      webtoonScrollTargetRef.current = null;
      scrollOffsetRef.current = 0;
      if (Platform.OS === 'web') {
        const node = (
          webtoonScrollRef.current as unknown as { getScrollableNode?: () => HTMLElement } | null
        )?.getScrollableNode?.();
        if (node) node.scrollTop = 0;
      }
      webtoonScrollRef.current?.scrollTo({ y: 0, animated: false });
      const key = chapterKey(chapters[nextIdx]!);
      const cached = chapterBuffer.peek(key);
      // 同一次提交中替换页面和章节，保留已下载的图片节点，不经过空白的中间帧。
      if (cached) {
        setLoadedPages({ key, pages: cached });
        setPagesError(null);
        setPagesLoading(false);
      }
      setActiveChapterIdx(nextIdx);
      setReadingPage(0);
    },
    [chapters, activeChapterIdx, setReadingPage, chapterBuffer, chapterKey, cancelAutoNextCountdown]
  );

  const armAutoNextCountdown = useCallback(() => {
    if (autoNextArmedRef.current || !prefs.autoNextChapter || !hasNextChapter) return;
    const targetChapter = chapters[activeChapterIdx + 1];
    if (!targetChapter) return;
    autoNextArmedRef.current = true;
    setAutoNextArmed(true);
    autoNextProgressAnim.stopAnimation();
    if (reduceMotion) {
      autoNextProgressAnim.setValue(1);
    } else {
      autoNextProgressAnim.setValue(0);
      Animated.timing(autoNextProgressAnim, {
        toValue: 1,
        duration: COMIC_AUTO_NEXT_DELAY_MS,
        easing: Easing.linear,
        useNativeDriver: false,
      }).start();
    }
    if (autoNextTimerRef.current) clearTimeout(autoNextTimerRef.current);
    const currentKeySnapshot = activeKey;
    const nextIdxSnapshot = activeChapterIdx + 1;
    const nextLabel = formatChapterName(targetChapter);
    autoNextTimerRef.current = setTimeout(() => {
      autoNextTimerRef.current = null;
      autoNextArmedRef.current = false;
      setAutoNextArmed(false);
      autoNextTriggeredKeyRef.current = currentKeySnapshot;
      goToChapter(nextIdxSnapshot);
      flashToast(`已进入下一话：${nextLabel}`);
    }, COMIC_AUTO_NEXT_DELAY_MS);
  }, [
    prefs.autoNextChapter,
    hasNextChapter,
    chapters,
    activeChapterIdx,
    activeKey,
    reduceMotion,
    autoNextProgressAnim,
    goToChapter,
    flashToast,
  ]);

  useEffect(() => {
    if (
      !autoScrollPendingNextRef.current ||
      !visible ||
      !autoScrollActive ||
      autoScrollPaused ||
      !prefs.autoNextChapter
    ) {
      return;
    }
    if (hasNextChapter) {
      autoScrollPendingNextRef.current = false;
      const nextChapter = chapters[activeChapterIdx + 1];
      goToChapter(activeChapterIdx + 1);
      if (nextChapter) flashToast(`已进入下一话：${formatChapterName(nextChapter)}`);
    } else if (!loadingMoreChapters && !hasMoreChapters) {
      autoScrollPendingNextRef.current = false;
      setAutoScrollPaused(true);
      flashToast('已是最新一话');
    }
  }, [
    visible,
    autoScrollActive,
    autoScrollPaused,
    prefs.autoNextChapter,
    hasNextChapter,
    hasMoreChapters,
    loadingMoreChapters,
    chapters,
    activeChapterIdx,
    goToChapter,
    flashToast,
  ]);

  const goToPage = useCallback(
    (targetPage: number) => {
      if (pages.length === 0) return;
      const clamped = clampComicPageIndex(targetPage, pages.length);
      setReadingPage(clamped);
      if (effectiveMode === 'webtoon') {
        const y = pagePositionsRef.current[clamped];
        if (typeof y === 'number') {
          restoreWebtoonPageRef.current = null;
          scrollWebtoonToOffset(clamped, y);
        } else {
          restoreWebtoonPageRef.current = clamped;
        }
      }
    },
    [pages.length, effectiveMode, scrollWebtoonToOffset, setReadingPage]
  );

  const stepPage = useCallback(
    (delta: 1 | -1) => {
      if (effectiveMode === 'webtoon') {
        goToPage(currentPageIndex + delta);
        return;
      }
      if (spreads.length === 0) return;
      const nextSpreadIdx = currentSpreadIndex + delta;
      if (nextSpreadIdx < 0) {
        if (hasPrevChapter) goToChapter(activeChapterIdx - 1);
        return;
      }
      if (nextSpreadIdx >= spreads.length) {
        if (hasNextChapter) goToChapter(activeChapterIdx + 1);
        return;
      }
      const nextPage = spreads[nextSpreadIdx]?.pageIndices[0];
      if (typeof nextPage === 'number') {
        const forward = delta === 1 && effectiveMode === 'single' && connection === 'normal' &&
          (!isWeb || (currentBytes ?? 0) > WEB_COMIC_DECODE_BYTES);
        setReadingPage(nextPage, forward ? Date.now() : 0, currentBytes);
      }
    },
    [
      effectiveMode,
      goToPage,
      currentPageIndex,
      connection,
      currentBytes,
      isWeb,
      spreads,
      currentSpreadIndex,
      hasPrevChapter,
      hasNextChapter,
      goToChapter,
      activeChapterIdx,
      setReadingPage,
    ]
  );

  const swipe = useComicPageSwipe(
    visible && !activePanel && effectiveMode !== 'webtoon' && pages.length > 0,
    width, prefs.direction, delta => {
      setChromeVisible(false);
      stepPage(delta);
    },
  );

  const handleReaderBack = useCallback(() => {
    if (activePanel) setActivePanel(null);
    else if (!chromeVisible) setChromeVisible(true);
    else onClose();
  }, [activePanel, chromeVisible, onClose]);

  // Web keyboard navigation (including focused controls and panel dismissal).
  useEffect(() => {
    if (!visible || Platform.OS !== 'web') return;
    const win = globalThis as unknown as {
      addEventListener?: (t: string, fn: (e: KeyboardEvent) => void) => void;
      removeEventListener?: (t: string, fn: (e: KeyboardEvent) => void) => void;
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        handleReaderBack();
        return;
      }
      if (activePanel || event.altKey || event.ctrlKey || event.metaKey) return;
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase() ?? '';
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) return;

      if (effectiveMode !== 'webtoon') {
        if (event.key === 'ArrowRight') {
          event.preventDefault();
          stepPage(prefs.direction === 'rtl' ? -1 : 1);
        } else if (event.key === 'ArrowLeft') {
          event.preventDefault();
          stepPage(prefs.direction === 'rtl' ? 1 : -1);
        } else if (event.key === ' ' && !target?.closest('button, a, [role="button"], [role="adjustable"]')) {
          event.preventDefault();
          stepPage(1);
        }
      }
    };
    win.addEventListener?.('keydown', handleKeyDown);
    return () => {
      win.removeEventListener?.('keydown', handleKeyDown);
    };
  }, [visible, activePanel, handleReaderBack, effectiveMode, prefs.direction, stepPage]);

  const progress = useReadingProgress(currentPageIndex + 1, value => goToPage(value - 1),
    `${activeKey}:${effectiveMode}:${prefs.direction}${visible && chromeVisible ? ':open' : ''}`);
  const scrubbing = progress.preview !== null;

  const handleWebtoonScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (activePanel || pages.length === 0 || restoreWebtoonPageRef.current !== null) return;
      const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
      const offsetY = contentOffset.y;
      const movement = offsetY - scrollOffsetRef.current;
      scrollOffsetRef.current = offsetY;
      webtoonContentHeightRef.current = contentSize.height;
      webtoonViewportHeightRef.current = layoutMeasurement.height;
      const layoutH = layoutMeasurement.height;
      const maxOffset = Math.max(0, contentSize.height - layoutH);
      const scrollTarget = webtoonScrollTargetRef.current;
      if (scrollTarget !== null) {
        // 跳到最后一张短图时实际滚动位置会被限制，屏内可能还露着上一页。
        if (Math.abs(offsetY - Math.min(scrollTarget.offset, maxOffset)) < 2) {
          updateVisibleStrip(offsetY, layoutH);
          return;
        }
        if (scrollTarget.previousOffset !== undefined &&
            Math.abs(offsetY - Math.min(scrollTarget.previousOffset, maxOffset)) < 2) return;
        webtoonScrollTargetRef.current = null;
      }
      updateVisibleStrip(offsetY, layoutH, movement);
      const blocked = Boolean(activePanel) || pagesLoading || scrubbing;
      if (autoNextArmedRef.current) {
        if (
          shouldCancelComicAutoNext({
            enabled: prefs.autoNextChapter,
            hasNextChapter,
            mode: effectiveMode,
            blocked,
            offsetY,
            viewportHeight: layoutH,
            contentHeight: contentSize.height,
          })
        ) {
          cancelAutoNextCountdown(false);
        }
      } else if (
        !autoScrollActive &&
        shouldArmComicAutoNext({
          enabled: prefs.autoNextChapter,
          hasNextChapter,
          mode: effectiveMode,
          blocked,
          pageCount: pages.length,
          offsetY,
          viewportHeight: layoutH,
          contentHeight: contentSize.height,
          movementY: movement,
          elapsedSinceChapterEnterMs: Date.now() - chapterEnteredAtRef.current,
          alreadyTriggeredForChapter: autoNextTriggeredKeyRef.current === activeKey,
          dismissedForChapter: autoNextDismissedKeyRef.current === activeKey,
        })
      ) {
        armAutoNextCountdown();
      }
      if (offsetY > 0 && offsetY >= maxOffset - 2) {
        if (readingPageRef.current !== pages.length - 1) setReadingPage(pages.length - 1);
        return;
      }
      const probeY = offsetY - stripPaddingTop + layoutH * 0.35;
      const detected = comicPageAtOffset(pagePositionsRef.current, pages.length, probeY);
      if (detected !== readingPageRef.current) {
        setReadingPage(detected);
      }
    },
    [
      activePanel,
      pages.length,
      pagesLoading,
      scrubbing,
      prefs.autoNextChapter,
      hasNextChapter,
      effectiveMode,
      autoScrollActive,
      activeKey,
      setReadingPage,
      stripPaddingTop,
      updateVisibleStrip,
      cancelAutoNextCountdown,
      armAutoNextCountdown,
    ]
  );

  useEffect(() => {
    if (!autoNextArmedRef.current) return;
    if (
      !prefs.autoNextChapter ||
      !hasNextChapter ||
      effectiveMode !== 'webtoon' ||
      Boolean(activePanel) ||
      pagesLoading ||
      scrubbing
    ) {
      cancelAutoNextCountdown(false);
    }
  }, [
    prefs.autoNextChapter,
    hasNextChapter,
    effectiveMode,
    activePanel,
    pagesLoading,
    scrubbing,
    cancelAutoNextCountdown,
  ]);

  const handleWebtoonColumnLayout = useCallback((event: LayoutChangeEvent) => {
    const columnWidth = Math.round(event.nativeEvent.layout.width);
    if (columnWidth <= 0 || columnWidth === webtoonColumnWidthRef.current) return;
    webtoonColumnWidthRef.current = columnWidth;
    setWebtoonContainerWidth(columnWidth);
  }, []);

  const handlePageMeasured = useCallback((pageIdx: number, width: number, height: number, quality: ComicVariant) => {
    // Update width/height hint for wide spread detection in paged/spread modes
    setLoadedPages((prev) => {
      if (!prev || prev.key !== activeKey) return prev;
      const existing = prev.pages[pageIdx];
      if (!existing || (existing.width === width && existing.height === height && existing.displayedQuality === quality)) return prev;
      const next = [...prev.pages];
      next[pageIdx] = { ...existing, width, height, displayedQuality: quality };
      return { ...prev, pages: next };
    });
  }, [activeKey]);

  const onManualScroll = () => {
    if (chromeVisible) setChromeVisible(false);
    if (autoScrollActive && !autoScrollPaused) setAutoScrollPaused(true);
  };
  const touchOriginY = useRef<number | null>(null);
  const pausedByTouch = useRef(false);

  // Smooth Auto-Scroll loop for Webtoon mode
  useEffect(() => {
    if (
      !visible ||
      !autoScrollActive ||
      autoScrollPaused ||
      scrubbing ||
      effectiveMode !== 'webtoon' ||
      Boolean(activePanel) ||
      pagesLoading ||
      pages.length === 0
    ) {
      return undefined;
    }

    const element = Platform.OS === 'web'
      ? (webtoonScrollRef.current as unknown as { getScrollableNode?: () => HTMLElement } | null)?.getScrollableNode?.()
      : undefined;
    // 独立保留小数部分。浏览器会将 scrollTop 取整，不能把截断后的数字用作时间积分起点。
    let offset = element?.scrollTop ?? scrollOffsetRef.current;
    let lastTime: number | undefined;
    let rafId = 0;
    const step = (time: number) => {
      const elapsed = time - (lastTime ?? time);
      lastTime = time;
      const content = element?.scrollHeight ?? webtoonContentHeightRef.current;
      const viewport = element?.clientHeight ?? (webtoonViewportHeightRef.current || height);
      if (content && viewport) {
        const limit = Math.max(0, content - viewport);
        // 高度重算或目录跳转后从新的阅读位置继续。
        const actual = element?.scrollTop ?? scrollOffsetRef.current;
        if (Math.abs(actual - offset) > 32) offset = actual;
        const target = Math.min(limit, offset + comicScrollDistance(autoScrollSpeed, elapsed));
        if (target !== offset) {
          if (element) element.scrollTop = target;
          else webtoonScrollRef.current?.scrollTo({ y: target, animated: false });
          offset = target;
        }
        if (offset >= limit) {
          const endAction = resolveAutoScrollEndAction({
            enabled: prefs.autoNextChapter,
            hasNextChapter,
            hasMoreChapters,
          });
          if (endAction === 'jump_next') {
            const nextChapter = chapters[activeChapterIdx + 1];
            autoNextTriggeredKeyRef.current = activeKey;
            goToChapter(activeChapterIdx + 1);
            if (nextChapter) {
              flashToast(`已进入下一话：${formatChapterName(nextChapter)}`);
            }
            return;
          }
          if (endAction === 'load_more_and_wait') {
            autoScrollPendingNextRef.current = true;
            void handleLoadMoreChapters();
            flashToast('正在加载后续章节…');
            return;
          }
          setAutoScrollPaused(true);
          flashToast(hasNextChapter ? '已滚至本话末尾' : '已是最新一话');
          return;
        }
      }
      rafId = requestAnimationFrame(step);
    };
    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [
    visible,
    autoScrollActive,
    autoScrollPaused,
    autoScrollSpeed,
    scrubbing,
    height,
    effectiveMode,
    activePanel,
    pagesLoading,
    pages.length,
    prefs.autoNextChapter,
    hasNextChapter,
    hasMoreChapters,
    chapters,
    activeChapterIdx,
    activeKey,
    goToChapter,
    handleLoadMoreChapters,
    flashToast,
  ]);

  const toggleAutoScroll = useCallback(() => {
    if (autoScrollActive) {
      setAutoScrollActive(false);
      setAutoScrollPaused(false);
      flashToast('已关闭自动滚动');
      return;
    }
    if (effectiveMode !== 'webtoon') {
      updatePrefs({ mode: 'webtoon' });
    }
    setActivePanel(null);
    setChromeVisible(false);
    setAutoScrollActive(true);
    setAutoScrollPaused(false);
    flashToast('已开启自动滚动');
  }, [autoScrollActive, effectiveMode, updatePrefs, flashToast]);

  const applyAtmospherePreset = useCallback(
    (presetKey: ComicAtmospherePresetKey) => {
      const preset = COMIC_ATMOSPHERE_PRESETS[presetKey];
      updatePrefs({
        canvasTheme: preset.canvasTheme,
        brightness: preset.brightness,
        eyeCare: preset.eyeCare,
      });
      flashToast(`已切换为「${preset.label}」`);
    },
    [updatePrefs, flashToast]
  );

  const handleCanvasTap = useCallback(() => {
    if (activePanel) {
      setActivePanel(null);
      return;
    }
    // 触屏按下先停住画面，松手产生的 click 不再顺带打开工具栏。
    if (autoScrollActive && (pausedByTouch.current || !autoScrollPaused)) {
      pausedByTouch.current = false;
      setAutoScrollPaused(true);
      return;
    }
    setChromeVisible((prev) => !prev);
  }, [activePanel, autoScrollActive, autoScrollPaused]);

  const { isDark: appIsDark, palette: appPalette } = useAppTheme();
  const canvasGlass = theme.glass;
  const chromeDark = appIsDark || canvasGlass.isDark;
  const baseGlass = chromeDark && !canvasGlass.isDark ? FROSTED_GLASS_THEMES.dark : canvasGlass;
  const glass = useMemo(() => ({ ...baseGlass, islandBase: comicControlTint(baseGlass) }), [baseGlass]);
  const chromeRim = chromeDark ? appPalette.specularRim : appPalette.hairlineStrong;
  const islandRim = getFloatingIslandRimColor(glass);
  const islandInnerChipBg = getFloatingIslandInnerChipBg(glass);
  const islandNativeBackdrop = { ...getFloatingIslandNativeBackdropProps(glass, 'island'), tintColor: glass.islandBase };
  const dockNativeBackdrop = { ...getFloatingIslandNativeBackdropProps(glass, 'dock'), tintColor: glass.islandBase };
  const cornerNativeBackdrop = { ...getFloatingIslandNativeBackdropProps(glass, 'corner'), tintColor: glass.islandBase };
  const webIslandProps = isWeb ? ({ dataSet: { liquidIsland: '1' } } as object) : {};
  const webDockTabProps = isWeb ? ({ dataSet: { dockTab: '1' } } as object) : {};
  const webCtrlCleanProps = isWeb ? ({ dataSet: { autoscrollCtrl: '1' } } as object) : {};
  const topLeftSlideY = chromeAnim.interpolate({ inputRange: [0, 1], outputRange: [-24, 0] });
  const topLeftScale = chromeAnim.interpolate({ inputRange: [0, 1], outputRange: [0.93, 1] });
  const topRightSlideY = chromeRightAnim.interpolate({ inputRange: [0, 1], outputRange: [-24, 0] });
  const topRightSlideX = chromeRightAnim.interpolate({ inputRange: [0, 1], outputRange: [12, 0] });
  const topRightScale = chromeRightAnim.interpolate({ inputRange: [0, 1], outputRange: [0.9, 1] });
  const bottomDockSlideY = chromeAnim.interpolate({ inputRange: [0, 1], outputRange: [34, 0] });
  const bottomDockScale = chromeAnim.interpolate({ inputRange: [0, 1], outputRange: [0.94, 1] });
  const chromeSheenX = chromeSheenAnim.interpolate({ inputRange: [0, 1], outputRange: [-120, 440] });
  const chromeSheenOpacity = chromeSheenAnim.interpolate({ inputRange: [0, 0.22, 0.78, 1], outputRange: [0, 0.34, 0.22, 0] });
  const cornerSlideY = cornerAnim.interpolate({ inputRange: [0, 1], outputRange: [12, 0] });
  const cornerScale = cornerAnim.interpolate({ inputRange: [0, 1], outputRange: [0.88, 1] });
  const triggerControlBounce = (anim: Animated.Value) => {
    if (reduceMotion) return;
    anim.setValue(0.84);
    Animated.spring(anim, {
      toValue: 1,
      damping: 11,
      stiffness: 360,
      mass: 0.55,
      useNativeDriver: useChromeNativeDriver,
    }).start();
  };
  const webGlassBlur = isWeb
    ? ({
        backdropFilter: 'blur(20px) saturate(160%)',
        WebkitBackdropFilter: 'blur(20px) saturate(160%)',
      } as object)
    : undefined;
  const bottomSafePad = insets?.bottom ?? 0;

  const targetPage = progress.preview ?? currentPageIndex + 1;
  const progressRatio =
    pages.length > 1 ? Math.max(0, Math.min(1, (targetPage - 1) / (pages.length - 1))) : pages.length === 1 ? 1 : 0;
  const progressPct = Math.round(progressRatio * 100);
  const pagePosition = pages.length > 0 ? `${targetPage}/${pages.length}` : '跳页';
  const shownQuality = pages[currentPageIndex]?.displayedQuality;
  const showingSaver = shownQuality ? shownQuality === 'saver' : prefs.dataSaver;
  const qualityOverride = shownQuality && (!supportsQualityToggle || showingSaver !== prefs.dataSaver)
    ? variantLabel(shownQuality) : '';
  const dimmerOpacity = computeComicDimmerOpacity(prefs.brightness);
  const eyeCareOpacity = computeComicEyeCareOpacity(prefs.eyeCare);
  const webNowrap = isWeb ? ({ whiteSpace: 'nowrap' } as unknown as object) : undefined;
  const comicBlurTargetRef = useRef<React.ComponentRef<typeof View> | null>(null);

  const isFloatingSheetOpen =
    activePanel === 'brightness' || activePanel === 'settings' || activePanel === 'chapters';
  // 横握时宽度够双页阅读，高度却未必够在工具栏上方再叠一个面板。
  const dockOffset = Math.max(142, bottomDockHeight + bottomSafePad + 24);
  const keepDock = isWide && height - topSafePad - dockOffset >= 368;
  const sheetOffset = keepDock ? dockOffset : bottomSafePad + 12;
  const sheetMaxHeight = Math.max(0, height - topSafePad - sheetOffset - 10);

  const renderChapterEndBar = () => {
    if (!activeChapter || pages.length === 0) return null;
    const prevCh = hasPrevChapter ? chapters[activeChapterIdx - 1] : null;
    const nextCh = hasNextChapter ? chapters[activeChapterIdx + 1] : null;
    const autoNextWidth = autoNextProgressAnim.interpolate({
      inputRange: [0, 1],
      outputRange: ['0%', '100%'],
    });
    const showingAutoNext = autoNextArmed && Boolean(nextCh);
    return (
      <View
        testID="online-comic-end-bar"
        pointerEvents={isFloatingSheetOpen ? 'none' : 'auto'}
        style={[
          styles.endChapterBar,
          getFrostedSurfaceStyle(glass, 'pill', isWeb) as object,
          webGlassBlur,
          { borderColor: showingAutoNext ? glass.accentBorder : chromeRim, opacity: isFloatingSheetOpen ? 0 : 1 },
        ]}
      >
        <FrostedGrainOverlay />
        <Text
          testID={showingAutoNext ? 'online-comic-auto-next-hint' : undefined}
          style={[styles.endChapterHint, { color: showingAutoNext ? glass.accent : glass.muted }]}
          numberOfLines={1}
        >
          {showingAutoNext && nextCh
            ? `即将自动进入下一话 · ${formatChapterName(nextCh)}`
            : `已读完 · ${formatChapterName(activeChapter)}`}
        </Text>
        {showingAutoNext ? (
          <View
            testID="online-comic-auto-next-bar"
            style={[styles.endChapterAutoTrack, { backgroundColor: glass.recessedBg }]}
          >
            <Animated.View
              style={[
                styles.endChapterAutoFill,
                { width: autoNextWidth, backgroundColor: glass.accent },
              ]}
            />
          </View>
        ) : null}
        <View style={styles.endChapterBtnRow}>
          {showingAutoNext ? (
            <Pressable
              testID="online-comic-stay-btn"
              onPress={() => {
                cancelAutoNextCountdown(true);
                flashToast('已留在当前话');
              }}
              accessibilityRole="button"
              accessibilityLabel="取消自动跳转，留在当前话"
              style={({ pressed }) => [
                styles.endChapterSecondaryBtn,
                { borderColor: glass.border, backgroundColor: glass.cardBg },
                pressed && { opacity: 0.75 },
              ]}
            >
              <Text style={[styles.endChapterSecondaryText, { color: glass.ink }, webNowrap]} numberOfLines={1}>
                留在当前
              </Text>
            </Pressable>
          ) : (
            <Pressable
              onPress={() => hasPrevChapter && goToChapter(activeChapterIdx - 1)}
              disabled={!hasPrevChapter}
              accessibilityRole="button"
              accessibilityLabel={prevCh ? `上一话：${formatChapterName(prevCh)}` : '已是第一话'}
              style={({ pressed }) => [
                styles.endChapterSecondaryBtn,
                { borderColor: glass.border, backgroundColor: glass.cardBg },
                !hasPrevChapter && { opacity: 0.4 },
                pressed && hasPrevChapter && { opacity: 0.75 },
              ]}
            >
              <BackIcon size={14} color={glass.ink} strokeWidth={2.1} />
              <Text style={[styles.endChapterSecondaryText, { color: glass.ink }, webNowrap]} numberOfLines={1}>
                {prevCh ? '上一话' : '已是首话'}
              </Text>
            </Pressable>
          )}

          {nextCh ? (
            <Pressable
              testID="online-comic-next-btn"
              onPress={() => {
                cancelAutoNextCountdown(false);
                goToChapter(activeChapterIdx + 1);
              }}
              accessibilityRole="button"
              accessibilityLabel={`继续下一话：${formatChapterName(nextCh)}`}
              style={({ pressed }) => [
                styles.endChapterPrimaryBtn,
                { backgroundColor: glass.accent },
                isWeb && ({ backgroundImage: glass.followGradient } as unknown as object),
                pressed && { opacity: 0.84 },
              ]}
            >
              <Text style={styles.endChapterPrimaryText} numberOfLines={1}>
                {showingAutoNext ? '立即下一话'
                  : width < 380 ? '继续下一话' : `继续下一话：${formatChapterName(nextCh)}`}
              </Text>
              <ChevronIcon size={14} color="#FFFFFF" strokeWidth={2.2} />
            </Pressable>
          ) : hasMoreChapters ? (
            <Pressable
              onPress={() => {
                void handleLoadMoreChapters();
              }}
              disabled={loadingMoreChapters}
              accessibilityRole="button"
              accessibilityLabel="加载更多后续章节"
              style={({ pressed }) => [
                styles.endChapterPrimaryBtn,
                { backgroundColor: glass.accent },
                pressed && { opacity: 0.84 },
              ]}
            >
              <Text style={styles.endChapterPrimaryText}>
                {loadingMoreChapters ? '加载中…' : '加载更多章节'}
              </Text>
            </Pressable>
          ) : (
            <View style={[styles.endChapterDonePill, { borderColor: glass.border, backgroundColor: glass.cardBg }]}>
              <Text style={[styles.endChapterDoneText, { color: glass.muted }]}>
                已是最新一话
              </Text>
            </View>
          )}
        </View>
      </View>
    );
  };

  const renderPageSlider = () => {
    const count = pages.length;
    const max = Math.max(1, count);
    const name = '页码进度';
    const rtl = effectiveMode !== 'webtoon' && prefs.direction === 'rtl';
    const pct = progressRatio * 100;
    if (isWeb) {
      return (
        <input
          type="range"
          min={1}
          max={max}
          disabled={count <= 1}
          aria-label={name}
          aria-valuetext={pagePosition}
          className="lt-frosted-slider"
          {...progress.web}
          style={{
            flex: 1, minWidth: 0, width: '100%', direction: rtl ? 'rtl' : 'ltr',
            background: `linear-gradient(${rtl ? 270 : 90}deg, ${glass.accent} ${pct}%, ${glass.track} ${pct}%)`,
            '--lt-thumb-color': glass.accent,
          } as React.CSSProperties}
        />
      );
    }
    return <NativeComicPageSlider progress={progress} count={count} page={targetPage} rtl={rtl} glass={glass} />;
  };

  return (
    <Modal
      visible={visible && Boolean(book)}
      animationType="fade"
      onRequestClose={handleReaderBack}
      statusBarTranslucent
    >
      {book ? (
        <View style={[styles.readerBackdrop, { backgroundColor: canvasGlass.canvas }]}>
          {/* Web 弹层初始聚焦阅读区，避免为整屏的上一页触区描边。Tab 仍可聚焦各个操作。 */}
          <View
            testID={testID}
            data-reader-theme={prefs.canvasTheme}
            tabIndex={isWeb ? -1 : undefined}
            accessibilityLabel={isWeb ? book.title : undefined}
            style={[
              styles.readerRoot,
              { maxWidth: width, backgroundColor: canvasGlass.canvas },
              isWeb && ({ outlineStyle: 'none' } as object),
            ]}
          >
            {/* Full-bleed Comic Reading Stage wrapped in FrostedBlurTarget for live Android RenderEffect blur */}
            <FrostedBlurTarget targetRef={comicBlurTargetRef} style={styles.canvasFlex}>
              <View
                style={styles.canvasFlex}
                accessibilityElementsHidden={Boolean(activePanel)}
                importantForAccessibility={activePanel ? 'no-hide-descendants' : 'auto'}
              >
              {chaptersLoading ? (
                <View style={styles.centerStatus}>
                  <View
                    style={[
                      styles.centerStatusCard,
                      getFrostedSurfaceStyle(glass, 'pill', isWeb) as object,
                      webGlassBlur,
                      { borderColor: chromeRim },
                    ]}
                  >
                    <ActivityIndicator size="large" color={glass.accent} />
                    <Text style={[styles.statusTitle, { color: glass.ink }]}>{offlineParts ? '正在打开本机漫画…' : '正在连接在线漫画目录…'}</Text>
                  </View>
                </View>
              ) : chaptersError ? (
                <View style={styles.centerStatus}>
                  <View
                    style={[
                      styles.centerStatusCard,
                      getFrostedSurfaceStyle(glass, 'pill', isWeb) as object,
                      webGlassBlur,
                      { borderColor: chromeRim },
                    ]}
                  >
                    <Text style={[styles.statusTitle, { color: glass.ink }]}>
                      {chaptersError.continuation ? '继续查找阅读位置' : '章节目录加载失败'}
                    </Text>
                    <Text style={[styles.statusSub, { color: glass.muted }]}>{chaptersError.message}</Text>
                    <Pressable
                      onPress={() => setChapterRetry({ continuation: chaptersError.continuation })}
                      accessibilityRole="button"
                      style={[styles.retryBigBtn, { backgroundColor: glass.accent }]}
                    >
                      <RefreshIcon size={15} color="#FFFFFF" strokeWidth={2.2} />
                      <Text style={styles.retryBigBtnText}>{chaptersError.continuation ? '继续定位' : '重新加载目录'}</Text>
                    </Pressable>
                  </View>
                </View>
              ) : chapters.length === 0 ? (
                <View style={styles.centerStatus}>
                  <View
                    style={[
                      styles.centerStatusCard,
                      getFrostedSurfaceStyle(glass, 'pill', isWeb) as object,
                      webGlassBlur,
                      { borderColor: chromeRim },
                    ]}
                  >
                    <Text style={[styles.statusTitle, { color: glass.ink }]}>暂无可在线试读章节</Text>
                    <Text style={[styles.statusSub, { color: glass.muted }]}>
                      当前漫源未返回有效章节列表，可尝试切换其他漫源。
                    </Text>
                  </View>
                </View>
              ) : pagesLoading ? (
                <View style={styles.centerStatus}>
                  <View
                    style={[
                      styles.centerStatusCard,
                      getFrostedSurfaceStyle(glass, 'pill', isWeb) as object,
                      webGlassBlur,
                      { borderColor: chromeRim },
                    ]}
                  >
                    <ActivityIndicator size="large" color={glass.accent} />
                    <Text style={[styles.statusTitle, { color: glass.ink }]}>
                      正在加载 {formatChapterName(activeChapter)}…
                    </Text>
                  </View>
                </View>
              ) : pagesError ? (
                <View style={styles.centerStatus}>
                  <View
                    style={[
                      styles.centerStatusCard,
                      getFrostedSurfaceStyle(glass, 'pill', isWeb) as object,
                      webGlassBlur,
                      { borderColor: chromeRim },
                    ]}
                  >
                    <Text style={[styles.statusTitle, { color: glass.ink }]}>本话图片解析失败</Text>
                    <Text style={[styles.statusSub, { color: glass.muted }]}>{pagesError}</Text>
                    <Pressable
                      onPress={retryActivePages}
                      accessibilityRole="button"
                      style={[styles.retryBigBtn, { backgroundColor: glass.accent }]}
                    >
                      <RefreshIcon size={15} color="#FFFFFF" strokeWidth={2.2} />
                      <Text style={styles.retryBigBtnText}>重试本话</Text>
                    </Pressable>
                  </View>
                </View>
              ) : effectiveMode === 'webtoon' ? (
                <ScrollView
                  ref={webtoonScrollRef}
                  style={styles.canvasFlex}
                  onScrollBeginDrag={isWeb ? undefined : onManualScroll}
                  onTouchStart={({ nativeEvent }) => {
                    touchOriginY.current = nativeEvent.touches[0]?.pageY ?? nativeEvent.pageY;
                    pausedByTouch.current = autoScrollActive && !autoScrollPaused;
                    if (pausedByTouch.current) setAutoScrollPaused(true);
                  }}
                  onTouchMove={({ nativeEvent }) => {
                    const pageY = nativeEvent.touches[0]?.pageY ?? nativeEvent.pageY;
                    if (touchOriginY.current !== null && Math.abs(pageY - touchOriginY.current) >= 10) {
                      touchOriginY.current = null;
                      onManualScroll();
                    }
                  }}
                  onLayout={(ev) => {
                    webtoonViewportHeightRef.current = ev.nativeEvent.layout.height;
                    updateVisibleStrip(scrollOffsetRef.current, webtoonViewportHeightRef.current);
                  }}
                  onContentSizeChange={(_w, h) => {
                    webtoonContentHeightRef.current = h;
                  }}
                  contentContainerStyle={[
                    styles.webtoonScrollContent,
                    {
                      paddingTop: stripPaddingTop,
                      paddingBottom: bottomSafePad + Math.max(132, bottomDockHeight + 20),
                    },
                  ]}
                  onScroll={handleWebtoonScroll}
                  scrollEventThrottle={32}
                  showsVerticalScrollIndicator={false}
                >
                  <View
                    onLayout={handleWebtoonColumnLayout}
                    style={[
                      styles.webtoonStripColumn,
                      {
                        width: '100%',
                        maxWidth: prefs.webtoonMaxWidth > 0 ? prefs.webtoonMaxWidth : undefined,
                      },
                    ]}
                  >
                    {stripRows.map((row) => {
                      if ('height' in row) return <View key={row.key} style={{ height: row.height }} />;
                      const { slot, key } = row;
                      const page = (slot.upcoming ? nextPages : pages)?.[slot.index];
                      if (!page) return null;
                      return (
                        <View
                          key={key}
                          pointerEvents={slot.upcoming ? 'none' : 'auto'}
                          accessibilityElementsHidden={slot.upcoming}
                          importantForAccessibility={slot.upcoming ? 'no-hide-descendants' : 'auto'}
                          aria-hidden={slot.upcoming || undefined}
                          style={[styles.webtoonPageWrap, slot.upcoming && styles.bufferedImage]}
                        >
                          <ComicStreamPageImage
                            slotKey={key}
                            fileOnly={slot.fileOnly}
                            onSettled={onSettled}
                            onProgress={fileBuffer?.onProgress}
                            page={page}
                            pageNumber={slot.index + 1}
                            variant="webtoon"
                            theme={theme}
                            viewportHeight={height}
                            containerWidth={webtoonEffectiveWidth}
                            clarity={clarity && connection !== 'paused'}
                            retryPrimary={!slot.upcoming && slot.index === currentPageIndex ? retryPrimary : undefined}
                            current={slot.visible}
                            onImageMeasured={slot.upcoming ? undefined : handlePageMeasured}
                            onRetry={retryActivePages}
                            onCanvasTap={handleCanvasTap}
                          />
                        </View>
                      );
                    })}
                    {renderChapterEndBar()}
                  </View>
                </ScrollView>
              ) : (
                <View
                  testID="online-comic-paged"
                  {...swipe.handlers}
                  style={[
                    styles.pagedStageRoot,
                    {
                      paddingTop: topSafePad + (chromeVisible ? 66 : 0),
                      paddingBottom: bottomSafePad + (chromeVisible ? bottomDockHeight + 16 : 0),
                    },
                    isWeb && webPagedGestureStyle,
                  ]}
                >
                  <View pointerEvents="box-none" style={styles.pagedTapOverlay}>
                    <Pressable
                      onPress={() => { if (!swipe.ignoreTap()) stepPage(prefs.direction === 'rtl' ? 1 : -1); }}
                      accessibilityRole="button"
                      accessibilityLabel={prefs.direction === 'rtl' ? '下一页' : '上一页'}
                      style={styles.pagedTapEdge}
                    />
                    <Pressable
                      onPress={() => { if (!swipe.ignoreTap()) handleCanvasTap(); }}
                      accessibilityRole="button"
                      accessibilityLabel={chromeVisible ? '隐藏工具栏' : '显示工具栏'}
                      style={styles.pagedTapCenter}
                    />
                    <Pressable
                      onPress={() => { if (!swipe.ignoreTap()) stepPage(prefs.direction === 'rtl' ? -1 : 1); }}
                      accessibilityRole="button"
                      accessibilityLabel={prefs.direction === 'rtl' ? '上一页' : '下一页'}
                      style={styles.pagedTapEdge}
                    />
                  </View>

                  <Animated.View
                    pointerEvents="box-none"
                    style={[styles.pagedImagesRow, swipe.style]}
                    onLayout={(event) => setPagedAreaHeight(Math.round(event.nativeEvent.layout.height))}
                  >
                    {slots.map((slot) => {
                      const page = (slot.upcoming ? nextPages : pages)?.[slot.index];
                      if (!page) return null;
                      return (
                        <View
                          key={slot.key}
                          pointerEvents={slot.visible ? 'box-none' : 'none'}
                          accessibilityElementsHidden={!slot.visible}
                          importantForAccessibility={slot.visible ? 'auto' : 'no-hide-descendants'}
                          aria-hidden={!slot.visible || undefined}
                          style={[
                            styles.pagedSpreadCell,
                            (currentSpread?.displayOrderIndices.length ?? 0) > 1 && styles.pagedSpreadHalf,
                            !slot.visible && styles.bufferedImage,
                          ]}
                        >
                          <ComicStreamPageImage
                            slotKey={slot.key}
                            fileOnly={slot.fileOnly}
                            decodeAhead={slot.decodeAhead}
                            onSettled={onSettled}
                            onProgress={fileBuffer?.onProgress}
                            page={page}
                            pageNumber={slot.index + 1}
                            variant="paged"
                            theme={theme}
                            viewportHeight={pagedAreaHeight || Math.max(1, height - 180)}
                            containerWidth={(currentSpread?.displayOrderIndices.length ?? 0) > 1 ? width / 2 : width}
                            clarity={clarity && connection !== 'paused'}
                            retryPrimary={!slot.upcoming && slot.index === currentPageIndex ? retryPrimary : undefined}
                            current={slot.visible}
                            onImageMeasured={slot.upcoming ? undefined : handlePageMeasured}
                            onRetry={retryActivePages}
                          />
                        </View>
                      );
                    })}
                  </Animated.View>

                  {isAtLastPage && chromeVisible && height - topSafePad - bottomSafePad >= 490 ? (
                    <View style={styles.pagedEndBarFloat}>{renderChapterEndBar()}</View>
                  ) : null}
                </View>
              )}
              </View>

              {/* Live Brightness Dimmer & Warm Amber Eye-Care Overlays (inside blur target so drawers blur dimmed comic accurately) */}
              {dimmerOpacity > 0 ? (
                <View
                  pointerEvents="none"
                  style={[
                    StyleSheet.absoluteFill,
                    { zIndex: 14, backgroundColor: `rgba(0, 0, 0, ${dimmerOpacity})` },
                  ]}
                />
              ) : null}
              {eyeCareOpacity > 0 ? (
                <View
                  pointerEvents="none"
                  style={[
                    StyleSheet.absoluteFill,
                    {
                      zIndex: 15,
                      backgroundColor: `rgba(255, 174, 72, ${eyeCareOpacity})`,
                    },
                    isWeb && ({ mixBlendMode: 'multiply' } as unknown as object),
                  ]}
                />
              ) : null}
            </FrostedBlurTarget>

            {!isWeb && topSafePad > 0 && visible ? (
              <View
                pointerEvents="none"
                style={{
                  position: 'absolute', top: 0, left: 0, right: 0,
                  height: topSafePad, backgroundColor: canvasGlass.canvas, opacity: 0.94,
                }}
              >
                <StatusBar barStyle={canvasGlass.isDark ? 'light-content' : 'dark-content'} />
              </View>
            ) : null}
            <FrostedBlurTargetContext.Provider value={comicBlurTargetRef}>
            {/* 1. Scheme 1: Floating Liquid Glass Top Islands (Split Left Title + Right Actions) */}
            {chromeMounted && (!isFloatingSheetOpen || height - topSafePad - sheetOffset >= 572) ? (
              <View
                pointerEvents={chromeVisible ? 'box-none' : 'none'}
                style={[styles.topIslandsWrap, { paddingTop: topSafePad + 8 }]}
              >
                <View style={styles.topIslandsRow} pointerEvents="box-none">
                  {/* Left Island: Back + Title + Chapter Progress */}
                  <Animated.View
                    style={[
                      styles.topLeftIslandAnim,
                      {
                        opacity: chromeAnim,
                        transform: [{ translateY: topLeftSlideY }, { scale: topLeftScale }],
                      },
                    ]}
                  >
                    <View
                      {...webIslandProps}
                      style={[
                        styles.topLeftIsland,
                        getFloatingIslandGlassStyle(glass, 'island', isWeb) as object,
                        { borderColor: islandRim },
                      ]}
                    >
                      <FrostedGlassBackdrop
                        variant={glass.key}
                        kind="pill"
                        borderRadius={999}
                        intensity={islandNativeBackdrop.intensity}
                        tintColor={islandNativeBackdrop.tintColor}
                        webStyleHandled
                      />
                      <FrostedGrainOverlay />
                      {!reduceMotion ? (
                        <Animated.View
                          pointerEvents="none"
                          style={[
                            styles.islandSheenStrip,
                            {
                              backgroundColor: glass.isDark
                                ? 'rgba(255, 255, 255, 0.20)'
                                : 'rgba(255, 255, 255, 0.72)',
                              opacity: chromeSheenOpacity,
                              transform: [{ translateX: chromeSheenX }, { skewX: '-22deg' }],
                            },
                          ]}
                        />
                      ) : null}

                      <Pressable
                        {...webCtrlCleanProps}
                        onPress={onClose}
                        hitSlop={resolveTouchHitSlop(40)}
                        accessibilityRole="button"
                        accessibilityLabel="退出在线漫画阅读"
                        style={({ pressed }) => [
                          styles.topIslandBackBtn,
                          pressed && { backgroundColor: glass.recessedBg, transform: [{ scale: 0.92 }] },
                        ]}
                      >
                        <BackIcon size={18} color={glass.ink} strokeWidth={2.2} />
                      </Pressable>

                      <View style={styles.topCenterCopy}>
                        <View style={styles.topSubtitleRow}>
                          <Text style={[styles.topBookTitle, { color: glass.ink }]} numberOfLines={1}>
                            {book.title}
                          </Text>
                          {mangaDexCredit || offlineParts ? (
                            <Text style={[styles.topCredit, { color: glass.muted }]} numberOfLines={1}>
                              {offlineParts ? '离线' + (mangaDexCredit ? ' · ' + mangaDexCredit : '') : mangaDexCredit}
                            </Text>
                          ) : null}
                        </View>
                        <View style={styles.topSubtitleRow}>
                          <Text style={[styles.topChapterSub, { color: glass.muted }]} numberOfLines={1}>
                            {activeChapter ? formatChapterName(activeChapter) : '正在加载章节…'}
                          </Text>
                          {pages.length > 0 ? (
                            <Text style={[styles.topPageMini, { color: glass.muted }]} numberOfLines={1}>
                              · {pagePosition}{qualityOverride ? ' · ' + qualityOverride : ''}
                            </Text>
                          ) : null}
                        </View>
                      </View>
                    </View>
                  </Animated.View>

                  {/* Right Island: Quality (when source supports dual tiers) + Follow + Desktop Window Buttons */}
                  {hasTopRightControls ? (
                    <Animated.View
                      style={[
                        styles.topRightIslandAnim,
                        {
                          opacity: chromeRightAnim,
                          transform: [
                            { translateY: topRightSlideY },
                            { translateX: topRightSlideX },
                            { scale: topRightScale },
                          ],
                        },
                      ]}
                    >
                      <View
                        {...webIslandProps}
                        style={[
                          styles.topRightIsland,
                          getFloatingIslandGlassStyle(glass, 'island', isWeb) as object,
                          { borderColor: islandRim },
                        ]}
                      >
                        <FrostedGlassBackdrop
                          variant={glass.key}
                          kind="pill"
                          borderRadius={999}
                          intensity={islandNativeBackdrop.intensity}
                          tintColor={islandNativeBackdrop.tintColor}
                          webStyleHandled
                        />
                        <FrostedGrainOverlay />

                        {canDownload && previewProtocol && book && source && activeChapter ? (
                          <ComicDownloadButton
                            target={{ book, source, protocol: previewProtocol }} chapter={activeChapter}
                            index={activeChapterIdx} color={glass.accentBright} notify={flashToast}
                          />
                        ) : null}
                        {supportsQualityToggle ? (
                          <Animated.View style={{ transform: [{ scale: qualityBounceAnim }], zIndex: 1 }}>
                            <Pressable
                              {...webCtrlCleanProps}
                              testID="comic-topbar-quality-pill"
                              hitSlop={resolveTouchHitSlop(36)}
                              onPress={() => {
                                triggerControlBounce(qualityBounceAnim);
                                if (showingSaver !== prefs.dataSaver) {
                                  // 已在备用档，点击时应先恢复所选档位。仅清单缺失该档时重新解析本话。
                                  if (retryPrimary.current) retryPrimary.current();
                                  else retryActivePages();
                                  flashToast(showingSaver ? '重新加载高清原图' : '重新加载省流图');
                                  return;
                                }
                                const nextSaver = !prefs.dataSaver;
                                updatePrefs({ dataSaver: nextSaver });
                                flashToast(nextSaver ? '已优先加载省流图' : '已优先加载高清原图');
                              }}
                              accessibilityRole="button"
                              accessibilityLabel={showingSaver ? '当前省流图，点击加载高清原图' : '当前高清原图，点击加载省流图'}
                              style={({ pressed }) => [
                                styles.qualityPillBtn,
                                { backgroundColor: islandInnerChipBg, borderColor: glass.border },
                                pressed && styles.pressed,
                              ]}
                            >
                              <View
                                style={[
                                  styles.qualityDot,
                                  { backgroundColor: showingSaver ? glass.amber : glass.accent },
                                ]}
                              />
                              <Text style={[styles.qualityPillText, { color: glass.ink }, webNowrap]}>
                                {showingSaver ? '省流' : '高清'}
                              </Text>
                            </Pressable>
                          </Animated.View>
                        ) : null}

                        {onToggleFollow ? (
                          <Animated.View style={{ transform: [{ scale: followBounceAnim }], zIndex: 1 }}>
                            <Pressable
                              {...webCtrlCleanProps}
                              hitSlop={resolveTouchHitSlop(36)}
                              onPress={() => {
                                triggerControlBounce(followBounceAnim);
                                onToggleFollow();
                                flashToast(followed ? '已取消追漫' : '已加入「追漫」与底部书架');
                              }}
                              accessibilityRole="button"
                              accessibilityState={{ selected: followed }}
                              accessibilityLabel={followed ? '已追漫，点击取消' : '加入追漫'}
                              style={({ pressed }) => [
                                styles.followBtn,
                                followed
                                  ? {
                                      backgroundColor: islandInnerChipBg,
                                      borderColor: glass.accentBorder,
                                      borderWidth: 1,
                                    }
                                  : [
                                      { backgroundColor: glass.accent, borderWidth: 0 },
                                      isWeb &&
                                        ({
                                          backgroundImage: glass.followGradient,
                                          boxShadow:
                                            '0 4px 12px rgba(27,118,85,0.28), inset 0 1px 0 rgba(255,255,255,0.35)',
                                        } as unknown as object),
                                    ],
                                pressed && styles.pressed,
                              ]}
                            >
                              {followed ? (
                                <CheckIcon size={13} color={glass.accentBright} strokeWidth={2.4} />
                              ) : (
                                <PlusIcon size={13} color="#FFFFFF" strokeWidth={2.4} />
                              )}
                              <Text
                                style={[
                                  styles.followBtnText,
                                  { color: followed ? glass.accentBright : '#FFFFFF' },
                                  webNowrap,
                                ]}
                              >
                                {followed ? '已追漫' : '追漫'}
                              </Text>
                            </Pressable>
                          </Animated.View>
                        ) : null}
                        <DesktopWindowButtons dark={glass.isDark} />
                      </View>
                    </Animated.View>
                  ) : null}
                </View>
              </View>
            ) : null}
            {!chromeVisible ? <DesktopFloatingTitlebar dark={glass.isDark} overlay /> : null}

            {/* 2. Pure Immersive Translucent Corner HUD Pill */}
            {cornerMounted ? (
              <Animated.View
                pointerEvents={cornerHudVisible ? 'box-none' : 'none'}
                style={[
                  styles.cornerHudWrap,
                  {
                    bottom: bottomSafePad + 14,
                    opacity: cornerAnim,
                    transform: [{ translateY: cornerSlideY }, { scale: cornerScale }],
                  },
                ]}
              >
                <Pressable
                  {...webIslandProps}
                  {...webCtrlCleanProps}
                  onPress={() => setChromeVisible(true)}
                  accessibilityRole="button"
                  accessibilityLabel={`${activeChapter ? formatChapterName(activeChapter) : book.title}，${pagePosition}，呼出阅读工具栏`}
                  style={({ pressed }) => [
                    styles.cornerHudPill,
                    getFloatingIslandGlassStyle(glass, 'corner', isWeb) as object,
                    {
                      borderColor: islandRim,
                      overflow: 'hidden',
                    },
                    pressed && styles.pressed,
                  ]}
                >
                  <FrostedGlassBackdrop
                    variant={glass.key}
                    kind="corner"
                    borderRadius={999}
                    intensity={cornerNativeBackdrop.intensity}
                    tintColor={cornerNativeBackdrop.tintColor}
                    webStyleHandled
                  />
                  <Text
                    numberOfLines={1}
                    style={[styles.cornerHudText, { color: glass.cornerInk, zIndex: 1 }, webNowrap]}
                  >
                    {pages.length > 0 ? pagePosition : activeChapter ? formatChapterName(activeChapter) : book.title}
                  </Text>
                  <Text style={[styles.cornerHudSep, { color: glass.cornerInk, zIndex: 1 }]}>|</Text>
                  <Text style={[styles.cornerHudClock, { color: glass.cornerInk, zIndex: 1 }, webNowrap]}>
                    {clockLabel}
                  </Text>
                </Pressable>
              </Animated.View>
            ) : null}

            {/* 3. Scheme 1 × Scheme B: Crystal translucent right-docked thumb pill with smooth glide & ghost dim */}
            <AutoScrollThumbPill
              visible={autoScrollActive}
              baseBottom={bottomSafePad + 16}
              chromeVisible={chromeVisible}
              dockClearance={bottomDockHeight + 8}
              paused={autoScrollPaused}
              speed={autoScrollSpeed}
              glass={glass}
              islandRim={islandRim}
              isWeb={isWeb}
              reduceMotion={reduceMotion}
              onTogglePause={() => setAutoScrollPaused((p) => !p)}
              onCycleSpeed={() => {
                const idx = AUTO_SCROLL_SPEEDS.findIndex((item) => item.value === autoScrollSpeed);
                const next = AUTO_SCROLL_SPEEDS[(idx + 1) % AUTO_SCROLL_SPEEDS.length] ?? AUTO_SCROLL_SPEEDS[1];
                setAutoScrollSpeed(next.value);
                setAutoScrollPaused(false);
              }}
              onClose={() => {
                setAutoScrollActive(false);
                setAutoScrollPaused(false);
              }}
            />

            {/* Translucent Toast Pill */}
            {toastMessage ? (
              <View
                pointerEvents="none"
                style={[styles.toastWrap, { top: topSafePad + 66 }]}
              >
                <View
                  style={[
                    styles.toastPill,
                    getFloatingIslandGlassStyle(glass, 'pill', isWeb) as object,
                    { borderColor: islandRim, overflow: 'hidden' },
                  ]}
                >
                  <FrostedGlassBackdrop
                    variant={glass.key}
                    kind="pill"
                    borderRadius={999}
                    intensity={islandNativeBackdrop.intensity}
                    tintColor={islandNativeBackdrop.tintColor}
                    webStyleHandled
                  />
                  <Text style={[styles.toastText, { color: glass.ink, zIndex: 1 }, webNowrap]}>
                    {toastMessage}
                  </Text>
                </View>
              </View>
            ) : null}

            {/* 4. Scheme 1: Floating Rounded Liquid Glass Bottom Dock + Elevated Scrub Preview Card */}
            {chromeMounted && (keepDock || !isFloatingSheetOpen) ? (
              <Animated.View
                style={[
                  styles.bottomDockWrap,
                  {
                    paddingBottom: bottomSafePad + 10,
                    opacity: chromeAnim,
                    transform: [{ translateY: bottomDockSlideY }, { scale: bottomDockScale }],
                  },
                ]}
                pointerEvents={chromeVisible ? 'box-none' : 'none'}
              >
                {scrubbing && pages.length > 0 ? (
                  <View style={styles.scrubPreviewWrap} pointerEvents="none">
                    <View
                      style={[
                        styles.scrubPreviewCard,
                        getFloatingIslandGlassStyle(glass, 'pill', isWeb) as object,
                        { borderColor: islandRim, overflow: 'hidden' },
                      ]}
                    >
                      <FrostedGlassBackdrop
                        variant={glass.key}
                        kind="pill"
                        borderRadius={18}
                        intensity={islandNativeBackdrop.intensity}
                        tintColor={islandNativeBackdrop.tintColor}
                        webStyleHandled
                      />
                      <FrostedGrainOverlay />
                      <Text style={[styles.scrubPreviewTitle, { color: glass.ink }]}>
                        第 {targetPage} / {pages.length} 页
                      </Text>
                      <Text style={[styles.scrubPreviewSub, { color: glass.accentBright }]}>
                        {progressPct}%
                      </Text>
                    </View>
                  </View>
                ) : null}

                <View
                  onLayout={(ev: LayoutChangeEvent) => {
                    const nextH = Math.ceil(ev.nativeEvent.layout.height);
                    const nextW = Math.ceil(ev.nativeEvent.layout.width);
                    if (nextH > 60 && Math.abs(nextH - bottomDockHeight) > 1) {
                      setBottomDockHeight(nextH);
                    }
                    if (nextW > 200 && Math.abs(nextW - bottomDockWidth) > 2) {
                      setBottomDockWidth(nextW);
                    }
                  }}
                  style={[
                    styles.bottomFloatingDock,
                    getFloatingIslandGlassStyle(glass, 'dock', isWeb) as object,
                    {
                      borderColor: islandRim,
                      overflow: 'hidden',
                    },
                  ]}
                >
                  <FrostedGlassBackdrop
                    variant={glass.key}
                    kind="bottom"
                    borderRadius={24}
                    intensity={dockNativeBackdrop.intensity}
                    tintColor={dockNativeBackdrop.tintColor}
                    webStyleHandled
                  />
                  <FrostedGrainOverlay />
                  {!reduceMotion ? (
                    <Animated.View
                      pointerEvents="none"
                      style={[
                        styles.dockSheenStrip,
                        {
                          backgroundColor: glass.isDark
                            ? 'rgba(255, 255, 255, 0.18)'
                            : 'rgba(255, 255, 255, 0.68)',
                          opacity: chromeSheenOpacity,
                          transform: [{ translateX: chromeSheenX }, { skewX: '-22deg' }],
                        },
                      ]}
                    />
                  ) : null}

                  <View style={styles.bottomChromeInner}>
                    {/* Row 1: Chapter Skip + Precision Glass Progress Track + Page Pill */}
                    <View style={styles.progressRow}>
                      <Pressable
                        {...webCtrlCleanProps}
                        onPress={() => hasPrevChapter && goToChapter(activeChapterIdx - 1)}
                        disabled={!hasPrevChapter}
                        hitSlop={resolveTouchHitSlop(36)}
                        accessibilityRole="button"
                        accessibilityLabel="上一话"
                        style={({ pressed }) => [
                          styles.chapterSkipBtn,
                          !hasPrevChapter && styles.inactive,
                          pressed && hasPrevChapter && { backgroundColor: glass.recessedBg, transform: [{ scale: 0.94 }] },
                        ]}
                      >
                        <BackIcon size={13} color={glass.ink2} strokeWidth={2.1} />
                        <Text style={[styles.chapterSkipText, { color: glass.ink2 }, webNowrap]}>
                          上一话
                        </Text>
                      </Pressable>

                      <View style={styles.sliderCenterGroup}>
                        {renderPageSlider()}
                        <Pressable
                          {...webCtrlCleanProps}
                          onPress={() => setActivePanel('pages')}
                          disabled={pagesLoading || pages.length === 0}
                          hitSlop={resolveTouchHitSlop(36)}
                          accessibilityRole="button"
                          accessibilityLabel={
                            pages.length > 0
                              ? `打开跳页面板，当前第 ${currentPageIndex + 1} 页`
                              : '打开跳页面板'
                          }
                          style={({ pressed }) => [
                            styles.pageReadoutPill,
                            { backgroundColor: islandInnerChipBg, borderColor: glass.border },
                            pressed && styles.pressed,
                          ]}
                        >
                          <Text style={[styles.pageReadoutText, { color: glass.ink }, webNowrap]}>
                            {pagePosition}
                          </Text>
                        </Pressable>
                      </View>

                      <Pressable
                        {...webCtrlCleanProps}
                        onPress={() => hasNextChapter && goToChapter(activeChapterIdx + 1)}
                        disabled={!hasNextChapter}
                        hitSlop={resolveTouchHitSlop(36)}
                        accessibilityRole="button"
                        accessibilityLabel="下一话"
                        style={({ pressed }) => [
                          styles.chapterSkipBtn,
                          !hasNextChapter && styles.inactive,
                          pressed && hasNextChapter && { backgroundColor: glass.recessedBg, transform: [{ scale: 0.94 }] },
                        ]}
                      >
                        <Text style={[styles.chapterSkipText, { color: glass.ink2 }, webNowrap]}>
                          下一话
                        </Text>
                        <ChevronIcon size={13} color={glass.ink2} strokeWidth={2.1} />
                      </Pressable>
                    </View>

                    {/* Row 2: 4 Balanced Translucent Action Tabs */}
                    <View style={styles.readingDock}>
                      {[
                        {
                          key: 'toc',
                          label: '目录',
                          accessibilityLabel: '打开漫画章节目录',
                          selected: activePanel === 'chapters',
                          icon: (color: string) => <TocListIcon size={19} color={color} />,
                          onPress: () =>
                            setActivePanel((p) => (p === 'chapters' ? null : 'chapters')),
                        },
                        {
                          key: 'autoscroll',
                          label: '自动滚',
                          accessibilityLabel: autoScrollActive ? '关闭自动滚动' : '开启自动滚动',
                          selected: autoScrollActive,
                          icon: (color: string) => <AutoScrollMouseIcon size={19} color={color} />,
                          onPress: toggleAutoScroll,
                        },
                        {
                          key: 'brightness',
                          label: '亮度',
                          accessibilityLabel: '打开亮度与磨砂画布面板',
                          selected: activePanel === 'brightness',
                          icon: (color: string) => <SunGlyphIcon size={19} color={color} />,
                          onPress: () =>
                            setActivePanel((p) => (p === 'brightness' ? null : 'brightness')),
                        },
                        {
                          key: 'settings',
                          label: '设置',
                          accessibilityLabel: '打开阅读模式与偏好设置',
                          selected: activePanel === 'settings',
                          icon: (color: string) => <SlidersGlyphIcon size={19} color={color} />,
                          onPress: () =>
                            setActivePanel((p) => (p === 'settings' ? null : 'settings')),
                        },
                      ].map((tab) => {
                        const fg = tab.selected ? glass.accentBright : glass.ink2;
                        return (
                          <Pressable
                            key={tab.key}
                            {...webDockTabProps}
                            {...webCtrlCleanProps}
                            onPress={tab.onPress}
                            accessibilityRole="button"
                            accessibilityState={{ selected: tab.selected }}
                            accessibilityLabel={tab.accessibilityLabel}
                            style={({ pressed }) => [
                              styles.dockTab,
                              tab.selected && {
                                backgroundColor: glass.accentSoft,
                                borderColor: glass.accentBorder,
                                borderWidth: StyleSheet.hairlineWidth,
                              },
                              pressed && !tab.selected && { backgroundColor: glass.recessedBg },
                              pressed && { transform: [{ scale: 0.93 }] },
                            ]}
                          >
                            {tab.icon(fg)}
                            <Text
                              numberOfLines={1}
                              style={[
                                styles.dockTabLabel,
                                { color: fg, fontWeight: tab.selected ? '700' : '500' },
                                webNowrap,
                              ]}
                            >
                              {tab.label}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>
                </View>
              </Animated.View>
            ) : null}

            {/* 5. Scheme A · Ice-Translucent Dual-Column Floating TOC Island */}
            <ComicTocFloatingSheet
              visible={activePanel === 'chapters'}
              isWide={isWide}
              viewportHeight={height}
              glass={glass}
              bookTitle={book.title}
              offline={Boolean(offlineParts)}
              bookCoverUrl={offlineParts && /^https?:/i.test(book.coverUrl ?? '') ? undefined : book.coverUrl}
              chapters={chapters}
              activeChapterIdx={activeChapterIdx}
              chaptersLoading={chaptersLoading}
              hasMoreChapters={hasMoreChapters}
              loadingMoreChapters={loadingMoreChapters}
              loadMoreChaptersError={loadMoreChaptersError}
              topSafePad={topSafePad}
              bottomSafePad={bottomSafePad}
              desktopBottomOffset={sheetOffset}
              desktopLeftOffset={Math.max(18, Math.round((width - bottomDockWidth) / 2))}
              onSelectChapter={goToChapter}
              onLoadMoreChapters={() => {
                void handleLoadMoreChapters();
              }}
              onLocateToast={(label) => flashToast(`已定位至 ${label}`)}
              onClose={() => setActivePanel(null)}
            />

            {/* 6. Scheme B · Vertical Dual Light Pillar Ice-Glass Floating Sheet */}
            <BrightnessPillarSheet
              visible={activePanel === 'brightness'}
              isWide={isWide}
              glass={glass}
              brightness={prefs.brightness}
              eyeCare={prefs.eyeCare}
              canvasTheme={prefs.canvasTheme}
              bottomSafePad={bottomSafePad}
              desktopBottomOffset={sheetOffset}
              compact={width < 386}
              desktopRightOffset={Math.max(18, Math.round((width - bottomDockWidth) / 2))}
              onChangeBrightness={(val) => updatePrefs({ brightness: val })}
              onChangeEyeCare={(val) => updatePrefs({ eyeCare: val })}
              onChangeCanvasTheme={(theme) => updatePrefs({ canvasTheme: theme })}
              onApplyPreset={applyAtmospherePreset}
              onClose={() => setActivePanel(null)}
            />

            {/* 7. Scheme A · Control Center Bento Ice-Glass Floating Settings Sheet */}
            <ReaderSettingsBentoSheet
              visible={activePanel === 'settings'}
              isWide={isWide}
              glass={glass}
              mode={prefs.mode}
              effectiveMode={effectiveMode}
              direction={prefs.direction}
              webtoonMaxWidth={prefs.webtoonMaxWidth}
              dataSaver={prefs.dataSaver}
              supportsDataSaverQuality={supportsQualityToggle}
              clarity={clarity}
              onToggleClarity={toggleClarity}
              qualityOverride={qualityOverride}
              autoNextChapter={prefs.autoNextChapter}
              showCornerHud={prefs.showCornerHud}
              bottomSafePad={bottomSafePad}
              desktopBottomOffset={sheetOffset}
              maxHeight={sheetMaxHeight}
              desktopRightOffset={Math.max(18, Math.round((width - bottomDockWidth) / 2))}
              onSelectMode={(patch) => updatePrefs(patch)}
              onSelectWebtoonWidth={(val) => updatePrefs({ webtoonMaxWidth: val })}
              onToggleDataSaver={() => {
                if (!supportsQualityToggle) return;
                const next = updatePrefs((prev) => ({ dataSaver: !prev.dataSaver }));
                flashToast(next.dataSaver ? '已优先加载省流图' : '已优先加载高清原图');
              }}
              onToggleAutoNextChapter={() => {
                const next = updatePrefs((prev) => ({ autoNextChapter: !prev.autoNextChapter }));
                flashToast(next.autoNextChapter ? '已开启滑到底自动下一话' : '已关闭自动下一话');
              }}
              onToggleShowCornerHud={() =>
                updatePrefs((prev) => ({ showCornerHud: !prev.showCornerHud }))
              }
              onSpreadNarrowHint={() => flashToast('宽屏或横屏时自动展开双页对开')}
              onClose={() => setActivePanel(null)}
            />

            {/* 8. Frosted Page Thumbnail Navigator */}
            {activePanel === 'pages' && pages.length > 0 ? (
              <ComicPageNavigator
                pages={pages}
                currentPageIndex={currentPageIndex}
                theme={{ ...theme, glass }}
                wide={isWide}
                topInset={topSafePad}
                bottomInset={bottomSafePad}
                onSelectPage={(pageIndex) => {
                  goToPage(pageIndex);
                  setActivePanel(null);
                }}
                onClose={() => setActivePanel(null)}
              />
            ) : null}
            </FrostedBlurTargetContext.Provider>
          </View>
        </View>
      ) : null}
    </Modal>
  );
}

const styles = StyleSheet.create({
  readerBackdrop: {
    flex: 1,
    alignItems: 'center',
  },
  readerRoot: {
    flex: 1,
    width: '100%',
    position: 'relative',
    overflow: 'hidden',
  },
  canvasFlex: {
    flex: 1,
    minHeight: 0,
  },
  centerStatus: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 28,
    gap: 10,
  },
  centerStatusCard: {
    borderRadius: 20,
    borderWidth: 1,
    paddingHorizontal: 24,
    paddingVertical: 22,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    maxWidth: 380,
    width: '100%',
  },
  statusTitle: {
    fontSize: 15.5,
    fontWeight: '700',
    textAlign: 'center',
  },
  statusSub: {
    fontSize: 12.5,
    textAlign: 'center',
    lineHeight: 19,
    maxWidth: 340,
  },
  retryBigBtn: {
    marginTop: 8,
    minHeight: 44,
    minWidth: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: 999,
    paddingHorizontal: 18,
    paddingVertical: 10,
  },
  retryBigBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },

  // Webtoon Vertical Strip
  webtoonScrollContent: {
    ...(Platform.OS === 'web' ? { overflowAnchor: 'none' } : {}),
    alignItems: 'center',
    flexGrow: 1,
  },
  webtoonStripColumn: {
    alignItems: 'stretch',
  },
  webtoonPageWrap: {
    width: '100%',
  },
  webtoonPageBox: {
    width: '100%',
    position: 'relative',
  },
  webtoonSkeleton: {
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },

  // Paged / Spread Stage
  pagedStageRoot: {
    flex: 1,
    width: '100%',
    overflow: 'hidden',
    justifyContent: 'center',
    alignItems: 'center',
    position: 'relative',
  },
  pagedImagesRow: {
    flex: 1,
    minHeight: 0,
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    zIndex: 8,
  },
  bufferedImage: { position: 'absolute', top: 0, left: 0, width: '100%', opacity: 0 },
  pagedSpreadCell: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 0,
  },
  pagedSpreadHalf: {
    maxWidth: '50%',
  },
  pagedImageSlot: {
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
    position: 'relative',
  },
  pagedTapOverlay: {
    ...StyleSheet.absoluteFill,
    flexDirection: 'row',
    zIndex: 5,
  },
  pagedTapEdge: {
    flex: 28,
  },
  pagedTapCenter: {
    flex: 44,
  },
  pagedEndBarFloat: {
    width: '100%',
    maxWidth: 680,
    zIndex: 10,
    marginTop: 8,
  },

  // Page loading & error
  pageLoadingOverlay: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    padding: 20,
  },
  pageNumHint: {
    fontSize: 12,
    fontWeight: '600',
  },
  pageErrorCard: {
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    padding: 24,
    borderWidth: 1,
    borderRadius: 14,
    marginVertical: 6,
    zIndex: 12,
  },
  pageErrorTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  pageErrorSub: {
    fontSize: 12,
    textAlign: 'center',
  },
  pageRetryBtn: {
    marginTop: 4,
    minHeight: 44,
    minWidth: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: 999,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  pageRetryBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },

  // End-of-chapter Frosted Banner
  endChapterBar: {
    marginHorizontal: 14,
    marginTop: 22,
    marginBottom: 12,
    borderRadius: 18,
    borderWidth: 1,
    padding: 15,
    gap: 11,
    overflow: 'hidden',
  },
  endChapterHint: {
    fontSize: 12,
    fontWeight: '600',
  },
  endChapterAutoTrack: {
    height: 4,
    borderRadius: 999,
    overflow: 'hidden',
    width: '100%',
  },
  endChapterAutoFill: {
    height: '100%',
    borderRadius: 999,
  },
  endChapterBtnRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  endChapterSecondaryBtn: {
    minHeight: 44,
    minWidth: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 10,
    flexShrink: 0,
  },
  endChapterSecondaryText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  endChapterPrimaryBtn: {
    flex: 1,
    minWidth: 44,
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    borderRadius: 999,
    paddingHorizontal: 15,
    paddingVertical: 10,
  },
  endChapterPrimaryText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
    flexShrink: 1,
  },
  endChapterDonePill: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 999,
    borderWidth: 1,
    paddingVertical: 9,
  },
  endChapterDoneText: {
    fontSize: 12.5,
    fontWeight: '600',
  },

  // 1. Scheme 1: Floating Liquid Glass Top Islands
  topIslandsWrap: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 30,
    alignItems: 'center',
    paddingHorizontal: 10,
  },
  topIslandsRow: {
    width: '100%',
    maxWidth: 1120,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  topLeftIslandAnim: {
    flex: 1,
    minWidth: 0,
  },
  topLeftIsland: {
    position: 'relative',
    minHeight: 50,
    borderRadius: 999,
    borderWidth: 1,
    paddingLeft: 4,
    paddingRight: 14,
    paddingVertical: 4,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    overflow: 'hidden',
  },
  topIslandBackBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    zIndex: 1,
  },
  topRightIslandAnim: {
    flexShrink: 0,
  },
  topRightIsland: {
    position: 'relative',
    minHeight: 50,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 5,
    paddingVertical: 5,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    overflow: 'hidden',
  },
  islandSheenStrip: {
    position: 'absolute',
    top: -8,
    bottom: -8,
    left: 0,
    width: 46,
    zIndex: 0,
  },
  dockSheenStrip: {
    position: 'absolute',
    top: -12,
    bottom: -12,
    left: 0,
    width: 64,
    zIndex: 0,
  },
  topCenterCopy: {
    flex: 1,
    minWidth: 0,
    gap: 1,
    zIndex: 1,
  },
  topBookTitle: {
    flexShrink: 1,
    minWidth: 0,
    fontSize: 14,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  topSubtitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  topChapterSub: {
    fontSize: 11.5,
    fontWeight: '500',
    flexShrink: 1,
  },
  topPageMini: {
    fontSize: 11.5,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
    flexShrink: 0,
  },
  topCredit: {
    maxWidth: '43%',
    fontSize: 11,
    lineHeight: 14,
  },
  qualityPillBtn: {
    minHeight: 38,
    minWidth: 44,
    paddingHorizontal: 9,
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  qualityDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  qualityPillText: {
    fontSize: 12,
    fontWeight: '600',
  },
  followBtn: {
    minHeight: 38,
    minWidth: 44,
    paddingHorizontal: 11,
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  followBtnText: {
    fontSize: 12,
    fontWeight: '700',
  },

  // 2. Immersive Translucent Corner HUD Pill
  cornerHudWrap: {
    position: 'absolute',
    right: 12,
    zIndex: 25,
    maxWidth: '78%',
  },
  cornerHudPill: {
    minHeight: 40,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 13,
    paddingVertical: 7,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  cornerHudText: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
  },
  cornerHudSep: {
    fontSize: 12,
    opacity: 0.35,
  },
  cornerHudClock: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    opacity: 0.78,
    flexShrink: 0,
  },

  // 3. Scheme B: Ultra-compact right-docked Auto-Scroll Thumb Pill
  autoScrollWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    zIndex: 34,
    alignItems: 'flex-end',
    paddingHorizontal: 14,
  },
  autoScrollPill: {
    position: 'relative',
    height: 52,
    borderRadius: 999,
    borderWidth: 1,
    padding: 4,
    paddingRight: 5,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    overflow: 'hidden',
  },
  autoScrollSheen: {
    position: 'absolute',
    top: -6,
    bottom: -6,
    left: 0,
    width: 34,
    zIndex: 0,
  },
  autoScrollOrbSlot: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    flexShrink: 0,
    zIndex: 1,
  },
  autoScrollHaloRing: {
    position: 'absolute',
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1.5,
  },
  autoScrollArcWrap: {
    position: 'absolute',
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  autoScrollMainOrbBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  autoScrollCycleBtn: {
    position: 'relative',
    minWidth: 50,
    height: 40,
    paddingHorizontal: 10,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    flexShrink: 0,
    zIndex: 1,
  },
  autoScrollSpeedBurst: {
    position: 'absolute',
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1.5,
  },
  autoScrollMultText: {
    fontSize: 12.5,
    lineHeight: 14,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  autoScrollWaveDots: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3.5,
    height: 6,
  },
  autoScrollWaveDot: {
    width: 4,
    height: 4,
    borderRadius: 2,
  },
  autoScrollHairline: {
    width: 1,
    height: 16,
    marginHorizontal: 1,
    flexShrink: 0,
    zIndex: 1,
  },
  autoScrollCloseBtn: {
    width: 34,
    height: 38,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    zIndex: 1,
  },

  // Frosted Toast Pill
  toastWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    zIndex: 52,
    alignItems: 'center',
  },
  toastPill: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  toastText: {
    fontSize: 12,
    fontWeight: '600',
  },

  // 4. Scheme 1: Floating Rounded Liquid Glass Bottom Dock + Scrub Preview
  bottomDockWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 10,
    alignItems: 'center',
    zIndex: 30,
  },
  scrubPreviewWrap: {
    alignItems: 'center',
    paddingBottom: 10,
  },
  scrubPreviewCard: {
    borderRadius: 18,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    maxWidth: 280,
    overflow: 'hidden',
  },
  scrubPreviewTitle: {
    fontSize: 12.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  scrubPreviewSub: {
    fontSize: 12,
    lineHeight: 16,
    fontVariant: ['tabular-nums'],
  },
  bottomFloatingDock: {
    position: 'relative',
    width: '100%',
    maxWidth: 680,
    borderRadius: 24,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingTop: 8,
    paddingBottom: 8,
    overflow: 'hidden',
  },
  bottomChromeInner: {
    width: '100%',
    gap: 6,
    zIndex: 1,
  },
  progressRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  chapterSkipBtn: {
    minHeight: 38,
    minWidth: 44,
    paddingHorizontal: 7,
    borderRadius: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    flexShrink: 0,
  },
  chapterSkipText: {
    fontSize: 12,
    fontWeight: '600',
  },
  sliderCenterGroup: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 2,
  },
  pageReadoutPill: {
    minHeight: 34,
    minWidth: 38,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  pageReadoutText: {
    fontSize: 12,
    lineHeight: 15,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },

  readingDock: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  dockTab: {
    flex: 1,
    minWidth: 44,
    minHeight: 46,
    paddingVertical: 5,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
  },
  dockTabLabel: {
    fontSize: 12,
    lineHeight: 16,
  },
  pressed: {
    opacity: 0.72,
  },
  inactive: {
    opacity: 0.35,
  },

  // Shared Frosted Drawers (Non-blurring backdrop)
  drawerBackdropWrap: {
    ...StyleSheet.absoluteFill,
    zIndex: 42,
    justifyContent: 'flex-end',
  },
  drawerBackdropSide: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
  frostedDrawerSheet: {
    position: 'relative',
    overflow: 'hidden',
    paddingHorizontal: 16,
    gap: 14,
  },
  settingsDrawerOuter: {
    paddingHorizontal: 0,
    gap: 0,
  },
  settingsScrollFlex: {
    flexGrow: 0,
    flexShrink: 1,
    paddingHorizontal: 16,
    zIndex: 1,
  },
  frostedDrawerBottom: {
    width: '100%',
    height: '76%',
    borderTopWidth: 1,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
  },
  frostedDrawerBottomAuto: {
    width: '100%',
    maxHeight: '82%',
    borderTopWidth: 1,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
  },
  frostedDrawerSide: {
    width: 392,
    maxWidth: '92%',
    height: '100%',
    borderLeftWidth: 1,
    borderTopLeftRadius: 24,
    borderBottomLeftRadius: 24,
  },
  frostedDrawerSideCompact: {
    width: 384,
    maxWidth: '92%',
    height: '100%',
    borderLeftWidth: 1,
    borderTopLeftRadius: 24,
    borderBottomLeftRadius: 24,
  },
  drawerHandle: {
    width: 36,
    height: 4,
    borderRadius: 999,
    alignSelf: 'center',
    opacity: 0.22,
    marginBottom: -2,
  },
  drawerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  drawerHeaderCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  drawerTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  drawerSub: {
    fontSize: 12,
  },
  drawerCloseCircle: {
    minWidth: 44,
    minHeight: 44,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  drawerSection: {
    gap: 8,
  },
  sectionEyebrow: {
    fontSize: 12,
    fontWeight: '600',
  },

  // TOC Drawer specifics
  tocHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  tocHeaderLead: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  tocCoverThumb: {
    width: 40,
    height: 50,
    borderRadius: 8,
    borderWidth: 1,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  tocTitleWrap: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  tocTitleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  tocTitle: {
    fontSize: 15,
    fontWeight: '700',
    flexShrink: 1,
  },
  tocStatusPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    flexShrink: 0,
  },
  tocStatusPillText: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
  },
  tocSubline: {
    fontSize: 12,
    lineHeight: 16,
  },
  tocControlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  tocSearchBox: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 10,
  },
  tocSearchInput: {
    flex: 1,
    minWidth: 0,
    fontSize: 13,
    padding: 0,
  },
  tocClearText: {
    fontSize: 12,
    fontWeight: '600',
  },
  tocToolBtn: {
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    flexShrink: 0,
  },
  tocToolBtnText: {
    fontSize: 12,
    fontWeight: '600',
  },
  tocIconSquareBtn: {
    width: 44,
    height: 44,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  tocRangeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  tocRangeFlex: {
    flex: 1,
    minWidth: 0,
  },
  tocRangeScroll: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  tocRangeChip: {
    minHeight: 38,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
    justifyContent: 'center',
  },
  tocRangeChipText: {
    fontSize: 12,
    lineHeight: 16,
  },
  locateBtn: {
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: 8,
    paddingVertical: 8,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  locateBtnText: {
    fontSize: 12,
    fontWeight: '700',
  },
  tocList: {
    flex: 1,
  },
  tocListContent: {
    paddingBottom: 16,
    gap: 8,
  },
  tocGridWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  tocGridCell: {
    width: '31.3%',
    minHeight: 44,
    borderRadius: 12,
    paddingHorizontal: 8,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tocGridCellText: {
    fontSize: 12,
    textAlign: 'center',
  },
  tocRow: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderRadius: 12,
  },
  tocRowTitle: {
    flex: 1,
    minWidth: 0,
    fontSize: 13,
  },
  loadMoreChaptersBtn: {
    width: '100%',
    minHeight: 44,
    marginTop: 6,
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadMoreChaptersText: {
    fontSize: 12.5,
    fontWeight: '700',
  },

  // Brightness & Eye-Care Drawer
  presetGrid3: {
    flexDirection: 'row',
    gap: 8,
  },
  atmosphereBtn: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 8,
  },
  atmosphereBtnText: {
    fontSize: 12,
  },
  frostedWellCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    gap: 12,
  },
  wellDivider: {
    height: StyleSheet.hairlineWidth,
    width: '100%',
  },
  sliderSection: {
    gap: 8,
  },
  sliderLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sliderLabel: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  sliderVal: {
    fontSize: 12.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  sliderInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  themeSwatchCard: {
    flex: 1,
    borderRadius: 16,
    padding: 9,
    alignItems: 'center',
    gap: 7,
  },
  themeSwatchPreview: {
    width: '100%',
    height: 44,
    borderRadius: 10,
    borderWidth: 1,
    padding: 8,
    justifyContent: 'space-between',
  },
  swatchBarLong: {
    width: '75%',
    height: 5,
    borderRadius: 999,
  },
  swatchBarShort: {
    width: '50%',
    height: 5,
    borderRadius: 999,
  },
  themeSwatchLabel: {
    fontSize: 12,
  },

  // Settings Drawer
  settingsScrollContent: {
    gap: 15,
  },
  modeGrid4: {
    flexDirection: 'row',
    gap: 6,
  },
  modeCard: {
    flex: 1,
    minWidth: 0,
    minHeight: 48,
    borderRadius: 16,
    paddingVertical: 10,
    paddingHorizontal: 3,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  modeCardLabel: {
    fontSize: 12,
    lineHeight: 16,
  },
  segTrack3: {
    flexDirection: 'row',
    borderRadius: 12,
    borderWidth: 1,
    padding: 3,
    gap: 4,
  },
  segBtn3: {
    flex: 1,
    minHeight: 40,
    borderRadius: 9,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  segBtnText: {
    fontSize: 12,
  },
  widthSchematicBox: {
    height: 13,
    borderRadius: 2,
    borderWidth: 1.5,
    opacity: 0.78,
  },
  prefRow: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  prefCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  prefTitle: {
    fontSize: 13,
    fontWeight: '600',
  },
  prefSub: {
    fontSize: 12,
    lineHeight: 16,
  },
  miniSegTrack: {
    flexDirection: 'row',
    borderRadius: 999,
    borderWidth: 1,
    padding: 2,
    flexShrink: 0,
  },
  miniSegBtn: {
    minHeight: 36,
    minWidth: 44,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniSegText: {
    fontSize: 12,
  },
  frostedSwitch: {
    width: 42,
    height: 24,
    borderRadius: 999,
    padding: 2,
    justifyContent: 'center',
    flexShrink: 0,
  },
  frostedSwitchKnob: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
  },
  frostedSwitchKnobOn: {
    alignSelf: 'flex-end',
  },
});
