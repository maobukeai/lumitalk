import {
  forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState,
} from 'react';
import {
  Animated,
  Easing,
  Platform,
  StyleSheet,
  Text,
  View,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Path } from 'react-native-svg';
import { useReduceMotion } from '../ScreenShell';
import {
  buildSeekRulerWindow,
  resolveSeekRulerWidth,
  resolveSeekSemanticPalette,
  seekReadout,
  type SeekInput,
  type SeekPreview,
} from './seekPreview';

const native = Platform.OS !== 'web';

export interface SeekPreviewHandle {
  show: (preview: SeekPreview, source: SeekInput, holdMs?: number) => void;
  finish: (keepControlsHidden?: boolean) => void;
  dismiss: () => void;
}

/** Only the beginning and end of a gesture need to re-render the player. */
export function useSeekPreview() {
  const ref = useRef<SeekPreviewHandle>(null);
  const [source, setSource] = useState<SeekInput | null>(null);
  const [visibility] = useState(() => new Animated.Value(0));
  const controlsOpacity = useMemo(() => visibility.interpolate({
    inputRange: [0, 0.4, 1], outputRange: [1, 0, 0], extrapolate: 'clamp',
  }), [visibility]);
  return { ref, source, controlsOpacity, props: { ref, visibility, onSourceChange: setSource } };
}

interface Props {
  width: number;
  top?: number;
  left?: number;
  right?: number;
  drama?: boolean;
  visibility: Animated.Value;
  onSourceChange: (source: SeekInput | null) => void;
}

const CRISP_TEXT_SHADOW: TextStyle =
  Platform.OS === 'web'
    ? ({
        textShadow: '0 1px 6px rgba(0, 0, 0, 0.92), 0 0 2px rgba(0, 0, 0, 0.85)',
      } as unknown as TextStyle)
    : {
        textShadowColor: 'rgba(0, 0, 0, 0.88)',
        textShadowOffset: { width: 0, height: 1 },
        textShadowRadius: 5,
      };

const RULER_WEB_MASK: ViewStyle | null =
  Platform.OS === 'web'
    ? ({
        maskImage:
          'linear-gradient(90deg, transparent 0%, rgba(0,0,0,0.85) 20%, #000 50%, rgba(0,0,0,0.85) 80%, transparent 100%)',
        WebkitMaskImage:
          'linear-gradient(90deg, transparent 0%, rgba(0,0,0,0.85) 20%, #000 50%, rgba(0,0,0,0.85) 80%, transparent 100%)',
      } as unknown as ViewStyle)
    : null;

/**
 * B1 · 极薄双层光学游标尺（Ultra-Thin Dual-Layer Optical Vernier Ruler）
 * - 零实体黑框、零大面积遮罩：仅 52px 顶部极轻空气柔影 + 42px 光学双层（无框时间行 + 17px 精密卷动标尺）；
 * - O(1) 虚拟窗口化微距刻度：每 2s 细格 / 每 10s 主格 + 中心微距聚焦增亮 + 起点记忆白点 + 底缘 1.5px 语义位移光丝；
 * - 6 层纯 GPU 物理动效：空气弹簧入场、中心光学扫辉、速度感知准星辉光、双箭头接力流光、方向翻转/取消微震、松手锁定确认回弹。
 */
export const VideoSeekPreview = forwardRef<SeekPreviewHandle, Props>(function VideoSeekPreview(
  { width, top = 0, left = 0, right = 0, drama = false, visibility, onSourceChange },
  ref,
) {
  const reduceMotion = useReduceMotion();
  const [value, setValue] = useState<SeekPreview | null>(null);
  const [released, setReleased] = useState(false);

  // 6 组独立 GPU 动效通道（严格仅操作 transform / opacity）
  const [popAnim] = useState(() => new Animated.Value(0));
  const [scanAnim] = useState(() => new Animated.Value(0));
  const [settleScale] = useState(() => new Animated.Value(1));
  const [badgePop] = useState(() => new Animated.Value(1));
  const [tipBounce] = useState(() => new Animated.Value(1));
  const [cancelShake] = useState(() => new Animated.Value(0));
  const [kineticGlow] = useState(() => new Animated.Value(0));
  const [flow] = useState(() => new Animated.Value(0));

  const latest = useRef<SeekPreview | null>(null);
  const sourceRef = useRef<SeekInput | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const kineticDecayTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTargetSampleRef = useRef<{ sec: number; at: number } | null>(null);
  const exiting = useRef(false);
  const keepControlsHiddenRef = useRef(false);
  const prevSemanticKeyRef = useRef<string>('');
  const prevCancelledRef = useRef<boolean>(false);

  const clearTimer = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }, []);

  const clearKineticDecay = useCallback(() => {
    if (kineticDecayTimer.current !== null) clearTimeout(kineticDecayTimer.current);
    kineticDecayTimer.current = null;
  }, []);

  const triggerKineticPulse = useCallback((nextTargetSec: number) => {
    if (reduceMotion) return;
    const now = Date.now();
    const prev = lastTargetSampleRef.current;
    lastTargetSampleRef.current = { sec: nextTargetSec, at: now };
    if (!prev) return;
    const dt = Math.max(16, now - prev.at);
    const speedSecPerSec = Math.abs(nextTargetSec - prev.sec) / (dt / 1000);
    // 慢速精调轻柔贴合（0.15~0.4），高速甩动时荧光瞬时扩张增亮（最高 1.0）
    const intensity = Math.max(0.15, Math.min(1, speedSecPerSec / 45));
    Animated.timing(kineticGlow, {
      toValue: intensity,
      duration: 90,
      easing: Easing.out(Easing.quad),
      useNativeDriver: native,
      isInteraction: false,
    }).start();

    clearKineticDecay();
    kineticDecayTimer.current = setTimeout(() => {
      kineticDecayTimer.current = null;
      Animated.timing(kineticGlow, {
        toValue: 0,
        duration: 240,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: native,
        isInteraction: false,
      }).start();
    }, 150);
  }, [clearKineticDecay, kineticGlow, reduceMotion]);

  const dismiss = useCallback(() => {
    clearTimer();
    clearKineticDecay();
    if (!sourceRef.current) return;
    visibility.stopAnimation();
    visibility.setValue(0);
    popAnim.stopAnimation();
    popAnim.setValue(0);
    scanAnim.stopAnimation();
    scanAnim.setValue(0);
    settleScale.stopAnimation();
    settleScale.setValue(1);
    tipBounce.stopAnimation();
    tipBounce.setValue(1);
    cancelShake.stopAnimation();
    cancelShake.setValue(0);
    kineticGlow.stopAnimation();
    kineticGlow.setValue(0);
    latest.current = null;
    sourceRef.current = null;
    lastTargetSampleRef.current = null;
    exiting.current = false;
    keepControlsHiddenRef.current = false;
    prevSemanticKeyRef.current = '';
    prevCancelledRef.current = false;
    setValue(null);
    onSourceChange(null);
  }, [
    cancelShake,
    clearKineticDecay,
    clearTimer,
    kineticGlow,
    onSourceChange,
    popAnim,
    scanAnim,
    settleScale,
    tipBounce,
    visibility,
  ]);

  const finish = useCallback((keepControlsHidden = false) => {
    if (!latest.current || exiting.current) return;
    clearTimer();
    clearKineticDecay();
    exiting.current = true;
    keepControlsHiddenRef.current = keepControlsHidden;
    setReleased(true);
    const wasCancelled = Boolean(latest.current.cancelled);
    const delay = wasCancelled ? 340 : sourceRef.current === 'shortcut' ? 0 : 120;

    // 松手落定清脆确认微弹（表冠落槽锁定感）
    if (!reduceMotion && !wasCancelled && sourceRef.current !== 'shortcut') {
      settleScale.stopAnimation();
      tipBounce.stopAnimation();
      Animated.parallel([
        Animated.sequence([
          Animated.timing(settleScale, {
            toValue: 1.045,
            duration: 80,
            easing: Easing.out(Easing.quad),
            useNativeDriver: native,
            isInteraction: false,
          }),
          Animated.spring(settleScale, {
            toValue: 1,
            stiffness: 400,
            damping: 20,
            useNativeDriver: native,
            isInteraction: false,
          }),
        ]),
        Animated.sequence([
          Animated.timing(tipBounce, {
            toValue: 1.38,
            duration: 75,
            easing: Easing.out(Easing.quad),
            useNativeDriver: native,
            isInteraction: false,
          }),
          Animated.spring(tipBounce, {
            toValue: 1,
            stiffness: 360,
            damping: 18,
            useNativeDriver: native,
            isInteraction: false,
          }),
        ]),
      ]).start();
    }

    timer.current = setTimeout(() => {
      timer.current = null;
      if (reduceMotion && !keepControlsHiddenRef.current) return dismiss();
      const duration = reduceMotion ? 130 : 185;
      const animations: Animated.CompositeAnimation[] = [
        Animated.timing(popAnim, {
          toValue: 0,
          duration,
          easing: Easing.in(Easing.cubic),
          useNativeDriver: native,
          isInteraction: false,
        }),
      ];
      if (!keepControlsHiddenRef.current) {
        animations.unshift(
          Animated.timing(visibility, {
            toValue: 0,
            duration,
            easing: Easing.inOut(Easing.quad),
            useNativeDriver: native,
            isInteraction: false,
          })
        );
      }
      Animated.parallel(animations).start(({ finished }) => {
        if (finished && exiting.current) dismiss();
      });
    }, delay);
  }, [clearKineticDecay, clearTimer, dismiss, popAnim, reduceMotion, settleScale, tipBounce, visibility]);

  useImperativeHandle(ref, () => ({
    show(preview, source, holdMs = 0) {
      if (!Number.isFinite(preview.durationSec) || preview.durationSec <= 0) return;
      clearTimer();
      keepControlsHiddenRef.current = false;
      const entering = !sourceRef.current || exiting.current;
      if (entering) {
        exiting.current = false;
        setReleased(false);
        lastTargetSampleRef.current = { sec: preview.targetSec, at: Date.now() };
        visibility.stopAnimation();
        popAnim.stopAnimation();
        settleScale.stopAnimation();
        settleScale.setValue(1);
        tipBounce.stopAnimation();
        tipBounce.setValue(1);
        kineticGlow.stopAnimation();
        kineticGlow.setValue(0);
        if (reduceMotion) {
          visibility.setValue(1);
          popAnim.setValue(1);
        } else {
          Animated.parallel([
            Animated.timing(visibility, {
              toValue: 1,
              duration: 145,
              easing: Easing.out(Easing.cubic),
              useNativeDriver: native,
              isInteraction: false,
            }),
            Animated.spring(popAnim, {
              toValue: 1,
              stiffness: 340,
              damping: 24,
              mass: 0.68,
              useNativeDriver: native,
              isInteraction: false,
            }),
          ]).start();

          // 入场中心光学扫辉向两侧荡开
          scanAnim.stopAnimation();
          scanAnim.setValue(0);
          Animated.sequence([
            Animated.delay(45),
            Animated.timing(scanAnim, {
              toValue: 1,
              duration: 440,
              easing: Easing.out(Easing.cubic),
              useNativeDriver: native,
              isInteraction: false,
            }),
          ]).start();
        }
      } else {
        triggerKineticPulse(preview.targetSec);
      }
      if (sourceRef.current !== source) {
        sourceRef.current = source;
        onSourceChange(source);
      }
      latest.current = preview;
      setValue(preview);
      if (holdMs > 0) timer.current = setTimeout(() => finish(), holdMs);
    },
    finish,
    dismiss,
  }), [
    clearTimer,
    dismiss,
    finish,
    kineticGlow,
    onSourceChange,
    popAnim,
    reduceMotion,
    scanAnim,
    settleScale,
    tipBounce,
    triggerKineticPulse,
    visibility,
  ]);

  useEffect(() => () => {
    clearTimer();
    clearKineticDecay();
    visibility.stopAnimation();
    popAnim.stopAnimation();
    if (sourceRef.current) {
      visibility.setValue(0);
      onSourceChange(null);
    }
  }, [clearKineticDecay, clearTimer, onSourceChange, popAnim, visibility]);

  const readout = value ? seekReadout(value, released) : null;
  const semanticKey = readout
    ? `${value?.cancelled ? 'cancel' : readout.direction < 0 ? 'rew' : readout.direction > 0 ? 'fwd' : 'zero'}`
    : '';
  const isCancelled = Boolean(value?.cancelled);

  // 快进 ⇄ 快退 / 取消态切换时，增量文字与准星菱形尖端同步清脆微弹
  useEffect(() => {
    if (!semanticKey) return;
    const prevKey = prevSemanticKeyRef.current;
    prevSemanticKeyRef.current = semanticKey;
    if (prevKey && prevKey !== semanticKey && !reduceMotion) {
      badgePop.stopAnimation();
      badgePop.setValue(0.82);
      tipBounce.stopAnimation();
      tipBounce.setValue(1.36);
      Animated.parallel([
        Animated.spring(badgePop, {
          toValue: 1,
          stiffness: 420,
          damping: 16,
          mass: 0.62,
          useNativeDriver: native,
          isInteraction: false,
        }),
        Animated.spring(tipBounce, {
          toValue: 1,
          stiffness: 360,
          damping: 15,
          mass: 0.62,
          useNativeDriver: native,
          isInteraction: false,
        }),
      ]).start();
    }
  }, [badgePop, reduceMotion, semanticKey, tipBounce]);

  // 进入上滑取消态：精致四拍轻柔横震提醒
  useEffect(() => {
    const prev = prevCancelledRef.current;
    prevCancelledRef.current = isCancelled;
    if (!prev && isCancelled && !reduceMotion) {
      cancelShake.stopAnimation();
      cancelShake.setValue(0);
      Animated.sequence([
        Animated.timing(cancelShake, { toValue: -4.5, duration: 46, useNativeDriver: native, isInteraction: false }),
        Animated.timing(cancelShake, { toValue: 4.5, duration: 54, useNativeDriver: native, isInteraction: false }),
        Animated.timing(cancelShake, { toValue: -2.2, duration: 50, useNativeDriver: native, isInteraction: false }),
        Animated.timing(cancelShake, { toValue: 0, duration: 54, useNativeDriver: native, isInteraction: false }),
      ]).start();
    }
  }, [cancelShake, isCancelled, reduceMotion]);

  const motion = useMemo(() => {
    const phase = (a: number, b: number) => flow.interpolate({
      inputRange: [0, 0.5, 1],
      outputRange: [a, b, a],
    });
    return {
      liftY: popAnim.interpolate({ inputRange: [0, 1], outputRange: [-10, 0] }),
      entryScale: popAnim.interpolate({ inputRange: [0, 1], outputRange: [0.94, 1] }),
      opacity: visibility.interpolate({ inputRange: [0, 1], outputRange: [0, 1], extrapolate: 'clamp' }),
      scanScaleX: scanAnim.interpolate({ inputRange: [0, 1], outputRange: [0.06, 1] }),
      scanOpacity: scanAnim.interpolate({ inputRange: [0, 0.22, 0.72, 1], outputRange: [0, 0.58, 0.22, 0] }),
      haloOpacity: Animated.add(
        phase(0.22, 0.42),
        kineticGlow.interpolate({ inputRange: [0, 1], outputRange: [0, 0.30] }),
      ),
      haloScale: Animated.add(
        phase(0.92, 1.18),
        kineticGlow.interpolate({ inputRange: [0, 1], outputRange: [0, 0.36] }),
      ),
      arrowAOpacity: phase(1, 0.42),
      arrowBOpacity: phase(0.42, 1),
      arrowDrift: phase(-0.8, 1.4),
    };
  }, [flow, kineticGlow, popAnim, scanAnim, visibility]);

  const moving = Boolean(value && !value.cancelled && !released && !reduceMotion);
  useEffect(() => {
    if (!moving) {
      flow.setValue(0);
      return;
    }
    const animation = Animated.loop(Animated.timing(flow, {
      toValue: 1,
      duration: 800,
      easing: Easing.linear,
      useNativeDriver: native,
      isInteraction: false,
    }));
    animation.start();
    return () => animation.stop();
  }, [flow, moving]);

  if (!value || !readout) return null;

  const palette = resolveSeekSemanticPalette({
    drama,
    direction: readout.direction,
    cancelled: value.cancelled,
  });
  const reverse = readout.direction < 0;
  const available = Math.max(0, width - left - right);
  const rulerWidth = resolveSeekRulerWidth(available);
  const compact = available < 300;
  const long = readout.duration.length > 5;
  const showDuration = available >= (long ? 248 : 200);
  const timeText = long && readout.time.length === 5 ? '0:' + readout.time : readout.time;
  const hudTopPad = top + (available < 480 ? 7 : 9);
  const scrimHeight = hudTopPad + 47;

  const ruler = buildSeekRulerWindow({
    targetSec: readout.shownSec,
    originSec: readout.originSec,
    durationSec: readout.durationSec,
    widthPx: rulerWidth,
  });

  const deltaTextShadow: TextStyle =
    Platform.OS === 'web'
      ? ({
          textShadow: `0 1px 6px rgba(0, 0, 0, 0.92), 0 0 10px ${palette.glow}`,
        } as unknown as TextStyle)
      : CRISP_TEXT_SHADOW;

  const needleShadow: ViewStyle | null =
    Platform.OS === 'web'
      ? ({ boxShadow: `0 0 10px ${palette.fill}, 0 0 4px ${palette.accent}` } as unknown as ViewStyle)
      : null;

  const originDotShadow: ViewStyle | null =
    Platform.OS === 'web'
      ? ({ boxShadow: '0 0 8px rgba(255, 255, 255, 0.95), 0 1px 3px rgba(0, 0, 0, 0.7)' } as unknown as ViewStyle)
      : null;

  const tickShadow: ViewStyle | null =
    Platform.OS === 'web'
      ? ({ boxShadow: '0 0 2px rgba(0, 0, 0, 0.65)' } as unknown as ViewStyle)
      : null;

  const haloBlurStyle: ViewStyle | null =
    Platform.OS === 'web'
      ? ({ filter: 'blur(4.5px)' } as unknown as ViewStyle)
      : null;

  return (
    <Animated.View
      pointerEvents="none"
      testID={drama ? 'drama-osd-seek' : 'video-osd-seek'}
      style={[
        styles.stageHost,
        {
          height: scrimHeight,
          opacity: motion.opacity,
        },
      ]}
    >
      {/* 极薄顶部空气柔影（仅 ~56px，无黑盒无压迫，亮白天空与暗场画面刻度与文字均清晰锐利） */}
      <LinearGradient
        pointerEvents="none"
        colors={['rgba(4, 8, 12, 0.58)', 'rgba(4, 8, 12, 0.22)', 'rgba(4, 8, 12, 0)']}
        locations={[0, 0.64, 1]}
        style={StyleSheet.absoluteFill}
      />

      {/* B1 极薄双层光学主体（总内容高 ~41px） */}
      <Animated.View
        style={[
          styles.content,
          {
            paddingTop: hudTopPad,
            paddingLeft: left + 12,
            paddingRight: right + 12,
          },
          !reduceMotion && {
            transform: [
              { translateY: motion.liftY },
              { translateX: cancelShake },
              { scale: Animated.multiply(motion.entryScale, settleScale) },
            ],
          },
        ]}
      >
        {/* 上层：无框高反差时间 + 语义发光增量（居中同轴，零多余胶囊框） */}
        <View style={styles.infoRow}>
          <View style={styles.clockGroup}>
            <Text
              maxFontSizeMultiplier={1.1}
              numberOfLines={1}
              style={[styles.time, compact && styles.compactTime, CRISP_TEXT_SHADOW]}
            >
              {timeText}
            </Text>
            {showDuration ? (
              <>
                <Text
                  maxFontSizeMultiplier={1.08}
                  numberOfLines={1}
                  style={[styles.slash, compact && styles.compactDuration, CRISP_TEXT_SHADOW]}
                >
                  /
                </Text>
                <Text
                  maxFontSizeMultiplier={1.08}
                  numberOfLines={1}
                  style={[styles.duration, compact && styles.compactDuration, CRISP_TEXT_SHADOW]}
                >
                  {readout.duration}
                </Text>
              </>
            ) : null}
          </View>

          <Text style={[styles.midDot, CRISP_TEXT_SHADOW]}>·</Text>

          <Animated.View
            style={[
              styles.deltaGroup,
              !reduceMotion && { transform: [{ scale: badgePop }] },
            ]}
          >
            {!value.cancelled && readout.direction !== 0 ? (
              <View style={[styles.arrows, reverse && styles.reverse]}>
                {[0, 1].map((index) => (
                  <Animated.View
                    key={index}
                    style={{
                      opacity: moving
                        ? index
                          ? motion.arrowBOpacity
                          : motion.arrowAOpacity
                        : 0.94,
                      transform: [{ translateX: moving ? motion.arrowDrift : 0 }],
                    }}
                  >
                    <Svg width={5} height={9} viewBox="0 0 5 10" fill="none">
                      <Path
                        d="M1 1.75 4 5 1 8.25"
                        stroke={palette.accent}
                        strokeWidth={1.8}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </Svg>
                  </Animated.View>
                ))}
              </View>
            ) : null}
            <Text
              numberOfLines={1}
              maxFontSizeMultiplier={1.08}
              style={[styles.delta, { color: palette.accent }, deltaTextShadow]}
            >
              {readout.label}
            </Text>
          </Animated.View>
        </View>

        {/* 下层：17px 超薄精密卷动光学游标尺 */}
        <View style={[styles.rulerWrap, { width: rulerWidth }]}>
          <View style={[styles.rulerViewport, RULER_WEB_MASK]}>
            {/* 入场一次性光学扫辉 */}
            {!reduceMotion ? (
              <Animated.View
                pointerEvents="none"
                style={[
                  styles.scanWave,
                  {
                    opacity: motion.scanOpacity,
                    transform: [{ scaleX: motion.scanScaleX }],
                  },
                ]}
              >
                <LinearGradient
                  start={{ x: 0, y: 0.5 }}
                  end={{ x: 1, y: 0.5 }}
                  colors={[`${palette.accent}00`, palette.accent, `${palette.accent}00`]}
                  style={StyleSheet.absoluteFill}
                />
              </Animated.View>
            ) : null}

            {/* 底缘极细 1.5px 语义位移光丝（连接起点与准星，直观感知快进/快退跨度） */}
            {!value.cancelled && ruler.spanWidthPx > 0.5 ? (
              <View
                pointerEvents="none"
                style={[
                  styles.spanRail,
                  {
                    left: ruler.spanLeftPx,
                    width: ruler.spanWidthPx,
                  },
                ]}
              >
                <LinearGradient
                  start={{ x: reverse ? 1 : 0, y: 0.5 }}
                  end={{ x: reverse ? 0 : 1, y: 0.5 }}
                  colors={[`${palette.fill}28`, palette.accent]}
                  style={StyleSheet.absoluteFill}
                />
              </View>
            ) : null}

            {/* 虚拟窗口内高精度卷动刻度（每 2s 细格 / 每 10s 主格，中心微距聚焦加亮） */}
            {ruler.ticks.map((tick) => {
              const baseHeight = tick.isMajor ? 9.5 : 5;
              const tickHeight = baseHeight + tick.focusBoost * (tick.isMajor ? 1.5 : 1.2);
              const baseAlpha = tick.isMajor ? 0.74 : 0.34;
              const tickAlpha = Math.min(0.98, baseAlpha + tick.focusBoost * 0.24);
              const tickWidth = tick.isMajor ? 1.5 : 1;
              return (
                <View
                  key={tick.sec}
                  style={[
                    styles.tick,
                    {
                      left: tick.leftPx - tickWidth / 2,
                      width: tickWidth,
                      height: tickHeight,
                      opacity: tick.edgeOpacity,
                      backgroundColor: `rgba(255, 255, 255, ${tickAlpha.toFixed(2)})`,
                    },
                    tickShadow,
                  ]}
                />
              );
            })}

            {/* 起始位置记忆发光白点（窗口内随标尺滚动） */}
            {ruler.originVisible ? (
              <View
                testID="seek-ruler-origin"
                style={[
                  styles.originDot,
                  { left: ruler.originLeftPx - 2.25 },
                  originDotShadow,
                ]}
              />
            ) : null}
          </View>

          {/* 大跨度拖动起点滑出窗口时，在对应边缘点亮柔和回归提示微点 */}
          {ruler.originEdgeHint ? (
            <View
              pointerEvents="none"
              style={[
                styles.originEdgeDot,
                ruler.originEdgeHint === 'left' ? styles.originEdgeLeft : styles.originEdgeRight,
                { backgroundColor: palette.accent },
              ]}
            />
          ) : null}

          {/* 中央固定发光光学准星（竖针 + 菱形准星尖端 + 柔和光学晕影） */}
          <View testID="seek-preview-head" style={styles.needleHost}>
            <Animated.View
              style={[
                styles.needleHalo,
                haloBlurStyle,
                {
                  backgroundColor: palette.fill,
                  opacity: moving ? motion.haloOpacity : 0.18,
                  transform: [{ scale: moving ? motion.haloScale : 0.9 }],
                },
              ]}
            />
            <View
              style={[
                styles.needleBar,
                { backgroundColor: palette.accent },
                needleShadow,
              ]}
            />
            <Animated.View
              style={[
                styles.needleDiamond,
                { backgroundColor: palette.accent },
                needleShadow,
                !reduceMotion && {
                  transform: [{ rotate: '45deg' }, { scale: tipBounce }],
                },
                reduceMotion && {
                  transform: [{ rotate: '45deg' }],
                },
              ]}
            />
          </View>
        </View>
      </Animated.View>
    </Animated.View>
  );
});

const digits = {
  fontVariant: ['tabular-nums'] as ['tabular-nums'],
};

const styles = StyleSheet.create({
  stageHost: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 32,
  },
  content: {
    alignItems: 'center',
  },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  clockGroup: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 3.5,
  },
  time: {
    ...digits,
    color: '#FFFFFF',
    fontWeight: '800',
    fontSize: 16,
    lineHeight: 19,
    letterSpacing: -0.25,
  },
  compactTime: {
    fontSize: 14.5,
    lineHeight: 18,
  },
  slash: {
    color: 'rgba(255, 255, 255, 0.44)',
    fontWeight: '500',
    fontSize: 11.5,
    lineHeight: 15,
  },
  duration: {
    ...digits,
    color: 'rgba(255, 255, 255, 0.66)',
    fontWeight: '500',
    fontSize: 11.5,
    lineHeight: 15,
  },
  compactDuration: {
    fontSize: 11,
  },
  midDot: {
    color: 'rgba(255, 255, 255, 0.36)',
    fontSize: 12,
    fontWeight: '700',
    lineHeight: 16,
    marginHorizontal: 1,
  },
  deltaGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  arrows: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  reverse: {
    transform: [{ rotate: '180deg' }],
  },
  delta: {
    ...digits,
    fontSize: 12.5,
    fontWeight: '700',
    lineHeight: 16,
  },
  rulerWrap: {
    position: 'relative',
    height: 17,
    marginTop: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rulerViewport: {
    position: 'relative',
    width: '100%',
    height: '100%',
    overflow: 'hidden',
  },
  scanWave: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 1,
    height: 2,
    borderRadius: 999,
    overflow: 'hidden',
  },
  spanRail: {
    position: 'absolute',
    bottom: 1,
    height: 1.5,
    borderRadius: 999,
    overflow: 'hidden',
  },
  tick: {
    position: 'absolute',
    bottom: 1.5,
    borderRadius: 1,
  },
  originDot: {
    position: 'absolute',
    bottom: 11.5,
    width: 4.5,
    height: 4.5,
    borderRadius: 999,
    backgroundColor: '#FFFFFF',
  },
  originEdgeDot: {
    position: 'absolute',
    bottom: 5.5,
    width: 3.5,
    height: 3.5,
    borderRadius: 999,
    opacity: 0.72,
  },
  originEdgeLeft: {
    left: 2,
  },
  originEdgeRight: {
    right: 2,
  },
  needleHost: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: '50%',
    width: 18,
    marginLeft: -9,
    alignItems: 'center',
  },
  needleHalo: {
    position: 'absolute',
    top: 2,
    width: 8,
    height: 14,
    borderRadius: 999,
  },
  needleBar: {
    position: 'absolute',
    top: 3,
    bottom: 0,
    width: 2,
    borderRadius: 999,
  },
  needleDiamond: {
    position: 'absolute',
    top: 0.5,
    width: 5,
    height: 5,
    borderRadius: 1,
  },
});
