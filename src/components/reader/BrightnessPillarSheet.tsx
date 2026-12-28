import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { FrostedGlassBackdrop } from '../FrostedGlassBackdrop';
import { useReduceMotion } from '../ScreenShell';
import type { ComicCanvasTheme } from './comicManifest';
import {
  clampComicBrightness,
  clampComicEyeCare,
  FROSTED_GLASS_GRAIN_DATA_URI,
  getFloatingIslandGlassStyle,
  getFloatingIslandInnerChipBg,
  getFloatingIslandNativeBackdropProps,
  getFloatingIslandRimColor,
  type ComicAtmospherePresetKey,
  type FrostedGlassTokens,
} from './frostedGlass';
import {
  computePillarDragFromY,
  computePillarFillPercent,
  resolveActiveAtmosphereKey,
} from './brightnessPillarLogic';

export interface BrightnessPillarSheetProps {
  visible: boolean;
  isWide: boolean;
  compact: boolean;
  glass: FrostedGlassTokens;
  brightness: number;
  eyeCare: number;
  canvasTheme: ComicCanvasTheme;
  bottomSafePad: number;
  desktopBottomOffset?: number;
  desktopRightOffset?: number;
  onChangeBrightness: (next: number) => void;
  onChangeEyeCare: (next: number) => void;
  onChangeCanvasTheme: (theme: ComicCanvasTheme) => void;
  onApplyPreset: (preset: ComicAtmospherePresetKey) => void;
  onClose: () => void;
}

function SunGlyph({ size = 15, color }: { size?: number; color: string }): React.JSX.Element {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Circle cx={12} cy={12} r={4} stroke={color} strokeWidth={2} />
      <Path
        d="M12 2.5V5M12 19V21.5M4.93 4.93L6.7 6.7M17.3 17.3L19.07 19.07M2.5 12H5M19 12H21.5M4.93 19.07L6.7 17.3M17.3 6.7L19.07 4.93"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
      />
    </Svg>
  );
}

function ShieldGlyph({ size = 15, color }: { size?: number; color: string }): React.JSX.Element {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M12 3L5 6V11.5C5 16.05 7.98 19.6 12 21C16.02 19.6 19 16.05 19 11.5V6L12 3Z"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

function MoonGlyph({ size = 14, color }: { size?: number; color: string }): React.JSX.Element {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79Z"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

function CloseGlyph({ size = 14, color }: { size?: number; color: string }): React.JSX.Element {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M6 6L18 18M18 6L6 18"
        stroke={color}
        strokeWidth={2.2}
        strokeLinecap="round"
      />
    </Svg>
  );
}

interface VerticalLightPillarProps {
  kind: 'brightness' | 'eyecare';
  label: string;
  value: number;
  min: number;
  max: number;
  glass: FrostedGlassTokens;
  accentColor: string;
  fillGradientWeb: string;
  fillNativeBg: string;
  meniscusColor: string;
  trackBg: string;
  rimColor: string;
  enterAnim: Animated.Value;
  reduceMotion: boolean;
  onChange: (next: number) => void;
  onDragStateChange: (dragging: boolean) => void;
}

const PILLAR_HEIGHT = 176;
const PILLAR_TICK_LEVELS = [20, 40, 60, 80] as const;

function VerticalLightPillar({
  kind,
  label,
  value,
  min,
  max,
  glass,
  accentColor,
  fillGradientWeb,
  fillNativeBg,
  meniscusColor,
  trackBg,
  rimColor,
  enterAnim,
  reduceMotion,
  onChange,
  onDragStateChange,
}: VerticalLightPillarProps): React.JSX.Element {
  const isWeb = Platform.OS === 'web';
  const [dragging, setDragging] = useState(false);
  const draggingRef = useRef(false);
  const heightRef = useRef(PILLAR_HEIGHT);
  const lastValRef = useRef(value);

  const initialPct = computePillarFillPercent(value, min, max);
  const fillPctAnim = useRef(new Animated.Value(initialPct)).current;
  const dragScaleX = useRef(new Animated.Value(1)).current;
  const dragScaleY = useRef(new Animated.Value(1)).current;
  const rubberY = useRef(new Animated.Value(0)).current;
  const valPop = useRef(new Animated.Value(1)).current;

  // 预设切换或外部变更时，液面弹性滑移到目标高度（GPU transform translateY，零 layout 重算）；手势拖拽时直接 1:1 跟手零延迟
  useEffect(() => {
    const nextPct = computePillarFillPercent(value, min, max);
    if (draggingRef.current || reduceMotion) {
      fillPctAnim.setValue(nextPct);
    } else {
      Animated.spring(fillPctAnim, {
        toValue: nextPct,
        tension: 185,
        friction: 21,
        useNativeDriver: !isWeb,
      }).start();
    }
    // 当点击预设发生明显跳变时，顶部数值轻微弹跳反馈
    if (!draggingRef.current && Math.abs(value - lastValRef.current) >= 5 && !reduceMotion) {
      valPop.setValue(0.88);
      Animated.spring(valPop, {
        toValue: 1,
        tension: 290,
        friction: 13,
        useNativeDriver: !isWeb,
      }).start();
    }
    lastValRef.current = value;
  }, [value, min, max, fillPctAnim, valPop, reduceMotion, isWeb]);

  const setActiveDragVisual = useCallback(
    (active: boolean) => {
      draggingRef.current = active;
      setDragging(active);
      onDragStateChange(active);
      if (reduceMotion) {
        dragScaleX.setValue(1);
        dragScaleY.setValue(1);
        rubberY.setValue(0);
        return;
      }
      if (active) {
        Animated.parallel([
          Animated.spring(dragScaleX, {
            toValue: 1.045,
            tension: 260,
            friction: 18,
            useNativeDriver: !isWeb,
          }),
          Animated.spring(dragScaleY, {
            toValue: 1.015,
            tension: 260,
            friction: 18,
            useNativeDriver: !isWeb,
          }),
        ]).start();
      } else {
        Animated.parallel([
          Animated.spring(dragScaleX, {
            toValue: 1,
            tension: 240,
            friction: 17,
            useNativeDriver: !isWeb,
          }),
          Animated.spring(dragScaleY, {
            toValue: 1,
            tension: 240,
            friction: 17,
            useNativeDriver: !isWeb,
          }),
          Animated.spring(rubberY, {
            toValue: 0,
            tension: 260,
            friction: 16,
            useNativeDriver: !isWeb,
          }),
        ]).start();
      }
    },
    [dragScaleX, dragScaleY, rubberY, onDragStateChange, reduceMotion, isWeb]
  );

  const applyLocalY = useCallback(
    (localY: number) => {
      const res = computePillarDragFromY(localY, heightRef.current, min, max);
      const nextPct = computePillarFillPercent(res.value, min, max);
      fillPctAnim.setValue(nextPct);
      if (!reduceMotion) {
        rubberY.setValue(res.rubberBandY);
        dragScaleY.setValue(1.015 + res.stretchRatio);
        dragScaleX.setValue(Math.max(0.99, 1.045 - res.stretchRatio * 0.55));
      }
      if (res.value !== lastValRef.current) {
        lastValRef.current = res.value;
        onChange(res.value);
      }
    },
    [min, max, fillPctAnim, rubberY, dragScaleY, dragScaleX, onChange, reduceMotion]
  );

  // Web 指针拖拽（支持鼠标与触屏捕获 + 边界橡皮筋）
  const handleWebPointerDown = useCallback(
    (e: {
      clientY: number;
      pointerId?: number;
      currentTarget: HTMLElement;
      preventDefault?: () => void;
    }) => {
      e.preventDefault?.();
      const target = e.currentTarget;
      const rect = target.getBoundingClientRect();
      heightRef.current = Math.max(1, rect.height);
      setActiveDragVisual(true);
      applyLocalY(e.clientY - rect.top);
      try {
        if (typeof e.pointerId === 'number') target.setPointerCapture(e.pointerId);
      } catch {
        // ignore pointer capture issues
      }
      const onMove = (ev: PointerEvent) => {
        const liveRect = target.getBoundingClientRect();
        heightRef.current = Math.max(1, liveRect.height);
        applyLocalY(ev.clientY - liveRect.top);
      };
      const onUp = () => {
        setActiveDragVisual(false);
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    },
    [setActiveDragVisual, applyLocalY]
  );

  const handleNativeResponder = useCallback(
    (event: GestureResponderEvent) => {
      applyLocalY(event.nativeEvent.locationY);
    },
    [applyLocalY]
  );

  const handleLayout = useCallback((event: LayoutChangeEvent) => {
    const h = event.nativeEvent.layout.height;
    if (h > 0) heightRef.current = h;
  }, []);

  const fillTranslateY = fillPctAnim.interpolate({
    inputRange: [0, 100],
    outputRange: [PILLAR_HEIGHT, 0],
  });
  const enterTranslateY = enterAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [reduceMotion ? 0 : 18, 0],
  });
  const enterScale = enterAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [reduceMotion ? 1 : 0.92, 1],
  });
  const sunRotate = fillPctAnim.interpolate({
    inputRange: [0, 100],
    outputRange: ['0deg', '90deg'],
  });
  const iconScale = fillPctAnim.interpolate({
    inputRange: [0, 100],
    outputRange: [0.9, 1.12],
  });

  const webInteractionProps = isWeb
    ? ({
        onPointerDown: handleWebPointerDown,
        tabIndex: 0,
        role: 'slider',
        'aria-label': kind === 'brightness' ? '画面亮度光柱' : '暖黄滤蓝光光柱',
        'aria-valuemin': min,
        'aria-valuemax': max,
        'aria-valuenow': value,
        onKeyDown: (ev: { key: string; preventDefault: () => void }) => {
          const step = kind === 'brightness' ? 5 : 3;
          if (ev.key === 'ArrowUp' || ev.key === 'ArrowRight') {
            ev.preventDefault();
            onChange(Math.min(max, value + step));
          } else if (ev.key === 'ArrowDown' || ev.key === 'ArrowLeft') {
            ev.preventDefault();
            onChange(Math.max(min, value - step));
          }
        },
        dataSet: { pillarCtrl: '1' },
      } as object)
    : {
        onStartShouldSetResponder: () => true,
        onMoveShouldSetResponder: () => true,
        onResponderGrant: (ev: GestureResponderEvent) => {
          setActiveDragVisual(true);
          handleNativeResponder(ev);
        },
        onResponderMove: handleNativeResponder,
        onResponderRelease: () => setActiveDragVisual(false),
        onResponderTerminate: () => setActiveDragVisual(false),
      };

  const hasFill = value > min || (kind === 'brightness' && value >= min);
  const valColor =
    kind === 'eyecare'
      ? value > 0
        ? accentColor
        : glass.muted
      : glass.ink;

  return (
    <Animated.View
      style={{
        opacity: enterAnim,
        transform: [
          { translateY: enterTranslateY },
          { translateY: rubberY },
          { scale: enterScale },
          { scaleX: dragScaleX },
          { scaleY: dragScaleY },
        ],
      }}
    >
      <View
        testID={kind === 'brightness' ? 'comic-pillar-brightness' : 'comic-pillar-eyecare'}
        accessibilityRole="adjustable"
        accessibilityLabel={kind === 'brightness' ? '画面亮度' : '暖黄滤蓝光强度'}
        accessibilityValue={{ min, max, now: value }}
        onLayout={handleLayout}
        {...webInteractionProps}
        style={[
          styles.pillarWell,
          {
            backgroundColor: trackBg,
            borderColor: dragging ? accentColor : rimColor,
          },
          isWeb
            ? ({
                cursor: 'ns-resize',
                touchAction: 'none',
                boxShadow: dragging
                  ? `0 0 0 3px ${kind === 'brightness' ? 'rgba(27, 118, 85, 0.18)' : 'rgba(217, 136, 44, 0.22)'}, inset 0 1px 0 ${rimColor}`
                  : `inset 0 1px 2px rgba(0, 0, 0, ${glass.isDark ? '0.26' : '0.05'})`,
              } as object)
            : null,
        ]}
      >
        {/* 精密液面刻度线 */}
        <View pointerEvents="none" style={styles.tickColumn}>
          {PILLAR_TICK_LEVELS.map((lvl) => (
            <View
              key={lvl}
              style={[
                styles.tickDash,
                {
                  bottom: `${lvl}%`,
                  backgroundColor: glass.isDark
                    ? 'rgba(255, 255, 255, 0.16)'
                    : 'rgba(20, 40, 32, 0.12)',
                },
              ]}
            />
          ))}
        </View>

        {/* 液态充能上升光柱 */}
        <Animated.View
          pointerEvents="none"
          style={[
            styles.pillarFill,
            {
              height: PILLAR_HEIGHT,
              backgroundColor: isWeb ? 'transparent' : fillNativeBg,
              opacity: hasFill ? 1 : 0,
              transform: [{ translateY: fillTranslateY }],
            },
            isWeb ? ({ backgroundImage: fillGradientWeb } as object) : null,
          ]}
        >
          {/* 顶部晶亮液面高光边 */}
          <View
            style={[
              styles.pillarMeniscus,
              {
                backgroundColor: meniscusColor,
                opacity: dragging ? 0.98 : 0.78,
              },
            ]}
          />
        </Animated.View>

        {/* 顶部实时百分比（带弹跳反馈） */}
        <Animated.Text
          pointerEvents="none"
          style={[
            styles.pillarValueText,
            {
              color: valColor,
              transform: [{ scale: valPop }],
            },
          ]}
        >
          {value}%
        </Animated.Text>

        {/* 底部动态图标 + 短标签（太阳随亮度旋转缩放） */}
        <View pointerEvents="none" style={styles.pillarFooter}>
          <Animated.View
            style={{
              transform:
                kind === 'brightness'
                  ? [{ rotate: sunRotate }, { scale: iconScale }]
                  : [{ scale: iconScale }],
            }}
          >
            {kind === 'brightness' ? (
              <SunGlyph size={15} color={accentColor} />
            ) : (
              <ShieldGlyph size={15} color={accentColor} />
            )}
          </Animated.View>
          <Text style={[styles.pillarLabelText, { color: accentColor }]}>{label}</Text>
        </View>
      </View>
    </Animated.View>
  );
}

const ATMOSPHERE_ITEMS: ReadonlyArray<{
  readonly key: ComicAtmospherePresetKey;
  readonly label: string;
  readonly desc: string;
}> = [
  { key: 'day', label: '朝霞', desc: '100% 透亮' },
  { key: 'warm', label: '暖纸', desc: '柔暖防蓝光' },
  { key: 'night', label: '暗夜', desc: '低亮防眩' },
];

const THEME_DOTS: ReadonlyArray<{
  readonly key: ComicCanvasTheme;
  readonly label: string;
  readonly swatch: string;
}> = [
  { key: 'paper', label: '朝霞', swatch: '#FAF8F3' },
  { key: 'gray', label: '影灰', swatch: '#4B5565' },
  { key: 'dark', label: '暗夜', swatch: '#10161D' },
];

export function BrightnessPillarSheet({
  visible,
  isWide,
  compact,
  glass,
  brightness,
  eyeCare,
  canvasTheme,
  bottomSafePad,
  desktopBottomOffset = 142,
  desktopRightOffset = 18,
  onChangeBrightness,
  onChangeEyeCare,
  onChangeCanvasTheme,
  onApplyPreset,
  onClose,
}: BrightnessPillarSheetProps): React.JSX.Element | null {
  const isWeb = Platform.OS === 'web';
  const reduceMotion = useReduceMotion();
  const [mounted, setMounted] = useState(visible);
  const [isDraggingAny, setIsDraggingAny] = useState(false);

  const sheetAnim = useRef(new Animated.Value(visible ? 1 : 0)).current;
  const pillar1Anim = useRef(new Animated.Value(visible ? 1 : 0)).current;
  const pillar2Anim = useRef(new Animated.Value(visible ? 1 : 0)).current;
  const rightColAnim = useRef(new Animated.Value(visible ? 1 : 0)).current;
  const sheenAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (visible) {
      setMounted(true);
      if (reduceMotion) {
        sheetAnim.setValue(1);
        pillar1Anim.setValue(1);
        pillar2Anim.setValue(1);
        rightColAnim.setValue(1);
        sheenAnim.setValue(0);
        return;
      }
      sheetAnim.setValue(0);
      pillar1Anim.setValue(0);
      pillar2Anim.setValue(0);
      rightColAnim.setValue(0);
      sheenAnim.setValue(0);

      const enter = Animated.parallel([
        Animated.spring(sheetAnim, {
          toValue: 1,
          tension: 215,
          friction: 20,
          useNativeDriver: !isWeb,
        }),
        Animated.stagger(44, [
          Animated.spring(pillar1Anim, {
            toValue: 1,
            tension: 210,
            friction: 18,
            useNativeDriver: !isWeb,
          }),
          Animated.spring(pillar2Anim, {
            toValue: 1,
            tension: 210,
            friction: 18,
            useNativeDriver: !isWeb,
          }),
          Animated.spring(rightColAnim, {
            toValue: 1,
            tension: 210,
            friction: 19,
            useNativeDriver: !isWeb,
          }),
        ]),
        Animated.sequence([
          Animated.delay(140),
          Animated.timing(sheenAnim, {
            toValue: 1,
            duration: 580,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: !isWeb,
          }),
        ]),
      ]);
      enter.start();
      return () => enter.stop();
    }

    if (!mounted) return;
    const exit = Animated.timing(sheetAnim, {
      toValue: 0,
      duration: reduceMotion ? 90 : 185,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: !isWeb,
    });
    exit.start(({ finished }) => {
      if (finished) setMounted(false);
    });
    return () => exit.stop();
  }, [visible, mounted, reduceMotion, sheetAnim, pillar1Anim, pillar2Anim, rightColAnim, sheenAnim, isWeb]);

  if (!mounted) return null;

  const islandRim = getFloatingIslandRimColor(glass);
  const chipBg = getFloatingIslandInnerChipBg(glass);
  const dockGlassStyle = getFloatingIslandGlassStyle(glass, 'dock', isWeb);
  const dockBackdropProps = getFloatingIslandNativeBackdropProps(glass, 'dock');
  const activePreset = resolveActiveAtmosphereKey(canvasTheme, brightness, eyeCare);

  const trackBg = glass.isDark
    ? 'rgba(255, 255, 255, 0.10)'
    : 'rgba(22, 42, 34, 0.08)';
  const fillBrightWeb = glass.isDark
    ? 'linear-gradient(0deg, rgba(48, 186, 134, 0.56) 0%, rgba(79, 214, 164, 0.30) 100%)'
    : 'linear-gradient(0deg, rgba(27, 118, 85, 0.32) 0%, rgba(46, 164, 120, 0.18) 100%)';
  const fillWarmWeb = glass.isDark
    ? 'linear-gradient(0deg, rgba(235, 160, 68, 0.56) 0%, rgba(246, 184, 98, 0.28) 100%)'
    : 'linear-gradient(0deg, rgba(217, 136, 44, 0.34) 0%, rgba(240, 174, 86, 0.18) 100%)';
  const fillBrightNative = glass.isDark
    ? 'rgba(66, 200, 150, 0.42)'
    : 'rgba(27, 118, 85, 0.24)';
  const fillWarmNative = glass.isDark
    ? 'rgba(240, 168, 76, 0.42)'
    : 'rgba(217, 136, 44, 0.26)';
  const brightMeniscus = glass.isDark ? 'rgba(130, 245, 200, 0.85)' : 'rgba(27, 118, 85, 0.72)';
  const warmMeniscus = glass.isDark ? 'rgba(255, 210, 140, 0.88)' : 'rgba(217, 136, 44, 0.76)';

  const sheetTranslateY = sheetAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [reduceMotion ? 0 : 32, 0],
  });
  const sheetScale = sheetAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [reduceMotion ? 1 : 0.93, 1],
  });
  const rightTranslateX = rightColAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [reduceMotion ? 0 : 12, 0],
  });
  const sheenTranslateX = sheenAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [-180, 420],
  });
  const sheenOpacity = sheenAnim.interpolate({
    inputRange: [0, 0.2, 0.8, 1],
    outputRange: [0, 0.42, 0.26, 0],
  });

  const webIslandProps = isWeb ? ({ dataSet: { liquidIsland: '1' } } as object) : {};
  const webBtnProps = isWeb ? ({ dataSet: { dockTab: '1' } } as object) : {};

  return (
    <View style={styles.backdropWrap} pointerEvents="box-none">
      {/* 极轻点击外部关闭层（几乎无黑幕，确保调光时真实观察漫画明暗变化） */}
      <Animated.View
        pointerEvents={visible ? 'auto' : 'none'}
        style={[
          StyleSheet.absoluteFill,
          {
            backgroundColor: glass.isDark ? 'rgba(0, 0, 0, 0.16)' : 'rgba(15, 28, 22, 0.08)',
            opacity: sheetAnim,
          },
        ]}
      >
        <Pressable
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="关闭亮度与护眼面板"
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>

      {/* 方案 B · 竖向双光柱冰透悬浮岛 */}
      <Animated.View
        {...webIslandProps}
        testID="comic-brightness-pillar-sheet"
        accessibilityViewIsModal
        style={[
          styles.floatingIsland,
          isWide ? styles.floatingIslandWide : styles.floatingIslandMobile,
          dockGlassStyle as object,
          {
            borderColor: islandRim,
            bottom: isWide ? desktopBottomOffset : bottomSafePad + 12,
            ...(isWide ? { right: desktopRightOffset } : null),
            opacity: sheetAnim,
            transform: [{ translateY: sheetTranslateY }, { scale: sheetScale }],
          },
        ]}
      >
        <FrostedGlassBackdrop
          variant={glass.key}
          kind="bottom"
          borderRadius={28}
          webStyleHandled
          {...dockBackdropProps}
          tintColor={glass.islandBase ?? dockBackdropProps.tintColor}
        />

        {/* 微粒质感叠层 */}
        {isWeb ? (
          <View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              {
                opacity: 0.04,
                backgroundImage: FROSTED_GLASS_GRAIN_DATA_URI,
              } as object,
            ]}
          />
        ) : null}

        {/* 进场冰晶流光扫掠 */}
        {!reduceMotion ? (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.sheenBeam,
              {
                opacity: sheenOpacity,
                backgroundColor: glass.isDark
                  ? 'rgba(255, 255, 255, 0.18)'
                  : 'rgba(255, 255, 255, 0.65)',
                transform: [{ translateX: sheenTranslateX }, { rotate: '18deg' }],
              },
            ]}
          />
        ) : null}

        <View style={styles.islandRow}>
          {/* 左侧：两根 iOS 控制中心式竖向晶透光柱 */}
          <View style={styles.pillarsGroup}>
            <VerticalLightPillar
              kind="brightness"
              label="亮度"
              value={brightness}
              min={40}
              max={100}
              glass={glass}
              accentColor={glass.isDark ? '#78F0C2' : glass.accentBright}
              fillGradientWeb={fillBrightWeb}
              fillNativeBg={fillBrightNative}
              meniscusColor={brightMeniscus}
              trackBg={trackBg}
              rimColor={islandRim}
              enterAnim={pillar1Anim}
              reduceMotion={reduceMotion}
              onChange={(val) => onChangeBrightness(clampComicBrightness(val))}
              onDragStateChange={setIsDraggingAny}
            />
            <VerticalLightPillar
              kind="eyecare"
              label="暖光"
              value={eyeCare}
              min={0}
              max={45}
              glass={glass}
              accentColor={glass.isDark ? '#FFD28E' : glass.amber}
              fillGradientWeb={fillWarmWeb}
              fillNativeBg={fillWarmNative}
              meniscusColor={warmMeniscus}
              trackBg={trackBg}
              rimColor={islandRim}
              enterAnim={pillar2Anim}
              reduceMotion={reduceMotion}
              onChange={(val) => onChangeEyeCare(clampComicEyeCare(val))}
              onDragStateChange={setIsDraggingAny}
            />
          </View>

          {/* 右侧：紧凑标题 + 3 档一键氛围条 + 3 色画布圆点 */}
          <Animated.View
            style={[
              styles.rightStack,
              {
                opacity: rightColAnim,
                transform: [{ translateX: rightTranslateX }],
              },
            ]}
          >
            <View style={styles.rightHeader}>
              <View style={styles.rightHeaderCopy}>
                <Text numberOfLines={1} style={[styles.sheetTitle, { color: glass.ink }]}>
                  护眼与画布
                </Text>
                <Text numberOfLines={1} style={[styles.sheetHint, { color: glass.muted }]}>
                  {isDraggingAny ? '实时调光中' : '上下推拉光柱'}
                </Text>
              </View>
              <Pressable
                {...webBtnProps}
                onPress={onClose}
                accessibilityRole="button"
                accessibilityLabel="关闭亮度设置"
              hitSlop={6}
                style={({ pressed }) => [
                  styles.closeCircle,
                  { backgroundColor: chipBg, borderColor: islandRim },
                  pressed && styles.pressed,
                ]}
              >
                <CloseGlyph size={14} color={glass.ink} />
              </Pressable>
            </View>

            {/* 一键场景氛围（朝霞 / 暖纸 / 暗夜） */}
            <View style={styles.presetStack}>
              {ATMOSPHERE_ITEMS.map((item) => {
                const active = activePreset === item.key;
                const fg = active ? glass.accentBright : glass.ink;
                return (
                  <Pressable
                    key={item.key}
                    {...webBtnProps}
                    testID={`comic-preset-${item.key}`}
                    accessibilityLabel={`${item.label}，${item.desc}`}
                    onPress={() => onApplyPreset(item.key)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    style={({ pressed }) => [
                      styles.presetRowBtn,
                      compact && { justifyContent: 'center' },
                      active
                        ? {
                            backgroundColor: glass.accentSoft,
                            borderColor: glass.accentBorder,
                            borderWidth: 1.5,
                          }
                        : {
                            backgroundColor: chipBg,
                            borderColor: islandRim,
                            borderWidth: 1,
                          },
                      pressed && styles.pressed,
                    ]}
                  >
                    <View style={styles.presetLead}>
                      {item.key === 'day' ? (
                        <SunGlyph size={13} color={fg} />
                      ) : item.key === 'warm' ? (
                        <ShieldGlyph size={13} color={active ? glass.amber : fg} />
                      ) : (
                        <MoonGlyph size={13} color={fg} />
                      )}
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.presetLabel,
                          { color: fg, fontWeight: active ? '700' : '600' },
                        ]}
                      >
                        {item.label}
                      </Text>
                    </View>
                    {!compact && <Text
                      numberOfLines={1}
                      style={[
                        styles.presetDesc,
                        { color: active ? glass.accentBright : glass.muted },
                      ]}
                    >
                      {item.desc}
                    </Text>}
                  </Pressable>
                );
              })}
            </View>

            {/* 画布底色 3 色圆点胶囊 */}
            <View style={styles.themeDotRow}>
              {THEME_DOTS.map((dot) => {
                const active = canvasTheme === dot.key;
                return (
                  <Pressable
                    key={dot.key}
                    {...webBtnProps}
                    testID={`comic-theme-dot-${dot.key}`}
                    accessibilityLabel={`${dot.label}画布`}
                    onPress={() => onChangeCanvasTheme(dot.key)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    style={({ pressed }) => [
                      styles.themeDotPill,
                      active
                        ? {
                            backgroundColor: glass.accentSoft,
                            borderColor: glass.accentBorder,
                            borderWidth: 1.5,
                          }
                        : {
                            backgroundColor: chipBg,
                            borderColor: islandRim,
                            borderWidth: 1,
                          },
                      pressed && styles.pressed,
                    ]}
                  >
                    <View
                      style={[
                        styles.swatchDot,
                        {
                          backgroundColor: dot.swatch,
                          borderColor: active
                            ? glass.accentBright
                            : glass.isDark
                              ? 'rgba(255, 255, 255, 0.34)'
                              : 'rgba(20, 40, 32, 0.25)',
                        },
                      ]}
                    />
                    {!compact && <Text
                      numberOfLines={1}
                      style={[
                        styles.themeDotLabel,
                        {
                          color: active ? glass.accentBright : glass.ink,
                          fontWeight: active ? '700' : '600',
                        },
                      ]}
                    >
                      {dot.label}
                    </Text>}
                  </Pressable>
                );
              })}
            </View>
          </Animated.View>
        </View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  backdropWrap: {
    ...StyleSheet.absoluteFill,
    zIndex: 42,
  },
  floatingIsland: {
    position: 'absolute',
    borderRadius: 28,
    borderWidth: 1,
    padding: 14,
    overflow: 'hidden',
    zIndex: 2,
  },
  floatingIslandMobile: {
    left: 10,
    right: 10,
  },
  floatingIslandWide: {
    right: 18,
    width: 372,
  },
  sheenBeam: {
    position: 'absolute',
    top: -40,
    bottom: -40,
    width: 72,
    zIndex: 1,
  },
  islandRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: 12,
    zIndex: 2,
  },
  pillarsGroup: {
    flexDirection: 'row',
    gap: 8,
    flexShrink: 0,
  },
  pillarWell: {
    position: 'relative',
    width: 68,
    height: PILLAR_HEIGHT,
    borderRadius: 22,
    borderWidth: 1,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 9,
    paddingHorizontal: 6,
  },
  tickColumn: {
    position: 'absolute',
    top: 18,
    bottom: 18,
    right: 6,
    width: 6,
    zIndex: 1,
  },
  tickDash: {
    position: 'absolute',
    right: 0,
    width: 5,
    height: 1.5,
    borderRadius: 1,
  },
  pillarFill: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    borderTopLeftRadius: 12,
    borderTopRightRadius: 12,
    overflow: 'hidden',
  },
  pillarMeniscus: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 2,
  },
  pillarValueText: {
    zIndex: 2,
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  pillarFooter: {
    zIndex: 2,
    alignItems: 'center',
    gap: 2,
  },
  pillarLabelText: {
    fontSize: 12,
    fontWeight: '700',
  },
  rightStack: {
    flex: 1,
    minWidth: 0,
    justifyContent: 'space-between',
    gap: 8,
  },
  rightHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  rightHeaderCopy: {
    flex: 1,
    minWidth: 0,
  },
  sheetTitle: {
    fontSize: 14,
    fontWeight: '700',
    lineHeight: 18,
  },
  sheetHint: {
    fontSize: 12,
    lineHeight: 16,
  },
  closeCircle: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  presetStack: {
    gap: 6,
  },
  presetRowBtn: {
    minHeight: 34,
    borderRadius: 12,
    paddingHorizontal: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  presetLead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flexShrink: 0,
  },
  presetLabel: {
    fontSize: 12.5,
  },
  presetDesc: {
    fontSize: 12,
    flexShrink: 1,
  },
  themeDotRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  themeDotPill: {
    flex: 1,
    minWidth: 0,
    minHeight: 32,
    borderRadius: 999,
    paddingHorizontal: 6,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  swatchDot: {
    width: 11,
    height: 11,
    borderRadius: 6,
    borderWidth: 1.5,
    flexShrink: 0,
  },
  themeDotLabel: {
    fontSize: 12,
  },
  pressed: {
    opacity: 0.78,
    transform: [{ scale: 0.94 }],
  },
});
