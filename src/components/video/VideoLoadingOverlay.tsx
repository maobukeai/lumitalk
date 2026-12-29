import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Platform,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type ViewStyle,
} from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { FrostedGlassBackdrop } from '../FrostedGlassBackdrop';
import { useReduceMotion } from '../ScreenShell';
import type { VideoLoadingPresentation } from './videoPlaybackTuning';

export type VideoLoadingVariant = VideoLoadingPresentation['variant'];
export type VideoLoadingTone = 'emerald' | 'amber';

export interface VideoLoadingOverlayProps {
  visible: boolean;
  variant?: VideoLoadingVariant;
  tone?: VideoLoadingTone;
  title?: string;
  subtitle?: string | null;
  testID?: string;
}

const EXIT_DURATION_MS = 110;
const WEB_STYLE_ID = 'lt-video-loading-fused-css';

const MINT = '#35D394';
const MINT_BRIGHT = '#6FF0BC';
const AMBER = '#F4C078';

const WEB_LOADING_CSS = `
@keyframes ltVidLoadOrbIn {
  0% { opacity: 0; transform: translate3d(0, 8px, 0) scale(0.86); }
  66% { opacity: 1; transform: translate3d(0, -1.5px, 0) scale(1.03); }
  100% { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
}
@keyframes ltVidLoadPillIn {
  0% { opacity: 0; transform: translate3d(0, 10px, 0) scale(0.92); }
  70% { opacity: 1; transform: translate3d(0, -1px, 0) scale(1.015); }
  100% { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
}
@keyframes ltVidLoadSpinCw {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}
@keyframes ltVidLoadSpinCcw {
  from { transform: rotate(360deg); }
  to { transform: rotate(0deg); }
}
@keyframes ltVidLoadSweep {
  0% { transform: translateX(-145%) skewX(-22deg); opacity: 0; }
  26% { opacity: 0.88; }
  72% { opacity: 0.66; }
  100% { transform: translateX(260%) skewX(-22deg); opacity: 0; }
}
@keyframes ltVidLoadEqBar {
  0%, 100% { transform: scaleY(0.34); opacity: 0.48; }
  50% { transform: scaleY(1); opacity: 1; }
}
@keyframes ltVidLoadDotJump {
  0%, 78%, 100% { transform: translateY(0); opacity: 0.35; }
  38% { transform: translateY(-3px); opacity: 1; }
}
@keyframes ltVidLoadComet {
  0% { transform: translateX(-115%); opacity: 0.25; }
  34% { opacity: 1; }
  74% { opacity: 1; }
  100% { transform: translateX(335%); opacity: 0.25; }
}
@keyframes ltVidLoadHaloEmerald {
  0%, 100% {
    box-shadow: 0 12px 30px rgba(0, 0, 0, 0.44), 0 0 0 0 rgba(53, 211, 148, 0.34);
  }
  55% {
    box-shadow: 0 14px 36px rgba(0, 0, 0, 0.50), 0 0 0 10px rgba(53, 211, 148, 0);
  }
}
@keyframes ltVidLoadHaloAmber {
  0%, 100% {
    box-shadow: 0 12px 30px rgba(0, 0, 0, 0.44), 0 0 0 0 rgba(244, 192, 120, 0.36);
  }
  55% {
    box-shadow: 0 14px 36px rgba(0, 0, 0, 0.50), 0 0 0 10px rgba(244, 192, 120, 0);
  }
}
[data-lt-vidload="veil-in"] {
  opacity: 1;
  transition: opacity 160ms ease-out;
}
@starting-style {
  [data-lt-vidload="veil-in"] { opacity: 0; }
}
[data-lt-vidload="veil-out"] {
  opacity: 0;
  transition: opacity ${EXIT_DURATION_MS}ms cubic-bezier(0.22, 1, 0.36, 1);
}
[data-lt-vidload="orb-in-emerald"] {
  animation:
    ltVidLoadOrbIn 0.32s cubic-bezier(0.22, 1.28, 0.36, 1) both,
    ltVidLoadHaloEmerald 2.0s ease-in-out 0.16s infinite;
}
[data-lt-vidload="orb-in-amber"] {
  animation:
    ltVidLoadOrbIn 0.32s cubic-bezier(0.22, 1.28, 0.36, 1) both,
    ltVidLoadHaloAmber 1.85s ease-in-out 0.16s infinite;
}
[data-lt-vidload="pill-in"] {
  animation: ltVidLoadPillIn 0.30s cubic-bezier(0.22, 1.26, 0.36, 1) 0.055s both;
}
[data-lt-vidload="ring-cw"] {
  animation: ltVidLoadSpinCw 1.06s cubic-bezier(0.42, 0.12, 0.58, 0.88) infinite;
}
[data-lt-vidload="ring-ccw"] {
  animation: ltVidLoadSpinCcw 1.85s linear infinite;
}
[data-lt-vidload="sweep"] {
  animation: ltVidLoadSweep 2.25s cubic-bezier(0.32, 0.02, 0.68, 0.98) infinite;
}
[data-lt-vidload="eq-1"] {
  animation: ltVidLoadEqBar 1.0s cubic-bezier(0.45, 0.05, 0.55, 0.95) 0s infinite;
}
[data-lt-vidload="eq-2"] {
  animation: ltVidLoadEqBar 1.0s cubic-bezier(0.45, 0.05, 0.55, 0.95) 0.16s infinite;
}
[data-lt-vidload="eq-3"] {
  animation: ltVidLoadEqBar 1.0s cubic-bezier(0.45, 0.05, 0.55, 0.95) 0.32s infinite;
}
[data-lt-vidload="dot-1"] {
  animation: ltVidLoadDotJump 1.18s ease-in-out 0s infinite;
}
[data-lt-vidload="dot-2"] {
  animation: ltVidLoadDotJump 1.18s ease-in-out 0.18s infinite;
}
[data-lt-vidload="dot-3"] {
  animation: ltVidLoadDotJump 1.18s ease-in-out 0.36s infinite;
}
[data-lt-vidload="comet"] {
  animation: ltVidLoadComet 1.55s cubic-bezier(0.36, 0.08, 0.64, 0.92) infinite;
}
@media (prefers-reduced-motion: reduce) {
  [data-lt-vidload] {
    animation: none !important;
    transition: none !important;
  }
}
`;

function ensureWebLoadingStyles(): void {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return;
  if (document.getElementById(WEB_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = WEB_STYLE_ID;
  style.textContent = WEB_LOADING_CSS;
  document.head.appendChild(style);
}

/** 打开本地文件或播放器较矮时只显示一行，播放中的缓冲仅在底边提示。 */
export function VideoLoadingOverlay({
  visible,
  variant = 'initial',
  tone = 'emerald',
  title = '正在加载视频',
  subtitle = null,
  testID = 'video-loading-overlay',
}: VideoLoadingOverlayProps): React.JSX.Element | null {
  const isWeb = Platform.OS === 'web';
  const reduceMotion = useReduceMotion();

  const [mounted, setMounted] = useState(visible);
  const { fontScale } = useWindowDimensions();
  const [viewport, setViewport] = useState({ width: 360, height: 0 });
  const closing = !visible;
  const [snap, setSnap] = useState({ variant, tone, title, subtitle });

  // 原生端硬件驱动动画值（Web 端走零 JS 线程开销的 CSS Keyframes）
  const nativeFade = useRef(new Animated.Value(reduceMotion ? 1 : 0)).current;
  const nativePop = useRef(new Animated.Value(reduceMotion ? 1 : 0.94)).current;
  const spinCw = useRef(new Animated.Value(0)).current;
  const spinCcw = useRef(new Animated.Value(0)).current;
  const eqWave1 = useRef(new Animated.Value(0.45)).current;
  const eqWave2 = useRef(new Animated.Value(0.9)).current;
  const eqWave3 = useRef(new Animated.Value(0.45)).current;
  const cometProg = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    ensureWebLoadingStyles();
  }, []);

  useEffect(() => {
    if (!visible) return;
    setSnap({ variant, tone, title, subtitle });
    setMounted(true);
  }, [visible, variant, tone, title, subtitle]);

  // 切线、首次出帧和再次缓冲可能紧挨着到达。沿用当前透明度，避免从完全不透明重新开始。
  useEffect(() => {
    if (!mounted) return;
    if (reduceMotion) {
      nativeFade.setValue(1);
      nativePop.setValue(1);
      if (!visible) setMounted(false);
      return;
    }
    if (isWeb) {
      if (visible) return;
      const timer = setTimeout(() => setMounted(false), EXIT_DURATION_MS);
      return () => clearTimeout(timer);
    }
    const animation = Animated.parallel([
      Animated.timing(nativeFade, {
        toValue: visible ? 1 : 0,
        duration: visible ? 160 : EXIT_DURATION_MS,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(nativePop, {
        toValue: visible ? 1 : 0.96,
        duration: visible ? 210 : EXIT_DURATION_MS,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]);
    animation.start(({ finished }) => {
      if (finished && !visible) setMounted(false);
    });
    return () => animation.stop();
  }, [visible, mounted, isWeb, reduceMotion, nativeFade, nativePop]);

  const compact = snap.variant === 'local' || (viewport.height > 0 && viewport.height < 174) ||
    viewport.width < Math.max(288, 244 * fontScale);

  // 原生端循环动效：星环正反双轨旋转 + 三柱声波呼吸 + 底边流光
  useEffect(() => {
    if (isWeb || !mounted || reduceMotion) return;

    spinCw.setValue(0);
    spinCcw.setValue(0);
    cometProg.setValue(0);

    const cwLoop = Animated.loop(
      Animated.timing(spinCw, {
        toValue: 1,
        duration: 1080,
        easing: Easing.linear,
        useNativeDriver: true,
      })
    );
    const ccwLoop = Animated.loop(
      Animated.timing(spinCcw, {
        toValue: 1,
        duration: 1850,
        easing: Easing.linear,
        useNativeDriver: true,
      })
    );
    const makeBarLoop = (val: Animated.Value, delay: number) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(delay),
          Animated.timing(val, {
            toValue: 1,
            duration: 460,
            easing: Easing.inOut(Easing.sin),
            useNativeDriver: true,
          }),
          Animated.timing(val, {
            toValue: 0.36,
            duration: 460,
            easing: Easing.inOut(Easing.sin),
            useNativeDriver: true,
          }),
        ])
      );
    const cometLoop = Animated.loop(
      Animated.timing(cometProg, {
        toValue: 1,
        duration: 1550,
        easing: Easing.inOut(Easing.quad),
        useNativeDriver: true,
      })
    );

    const b1 = makeBarLoop(eqWave1, 0);
    const b2 = makeBarLoop(eqWave2, 160);
    const b3 = makeBarLoop(eqWave3, 320);

    cometLoop.start();
    if (snap.variant !== 'buffering') {
      if (!compact) {
        cwLoop.start();
        ccwLoop.start();
      }
      b1.start();
      b2.start();
      b3.start();
    }

    return () => {
      cwLoop.stop();
      ccwLoop.stop();
      cometLoop.stop();
      b1.stop();
      b2.stop();
      b3.stop();
    };
  }, [isWeb, mounted, reduceMotion, snap.variant, compact, spinCw, spinCcw, eqWave1, eqWave2, eqWave3, cometProg]);

  if (!mounted || (closing && reduceMotion)) return null;

  const isAmber = snap.tone === 'amber';
  const primaryArc = isAmber ? AMBER : MINT;
  const secondaryArc = isAmber ? MINT : AMBER;
  const dotColor = isAmber ? AMBER : MINT_BRIGHT;
  const pillBorder = isAmber
    ? 'rgba(244, 192, 120, 0.30)'
    : 'rgba(111, 240, 188, 0.24)';

  const cwRotate = spinCw.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '360deg'],
  });
  const ccwRotate = spinCcw.interpolate({
    inputRange: [0, 1],
    outputRange: ['360deg', '0deg'],
  });
  const cometTranslate = cometProg.interpolate({
    inputRange: [0, 1],
    outputRange: [-viewport.width * 0.36, viewport.width],
  });

  const webGlassSurface: ViewStyle = isWeb
    ? ({
        backdropFilter: 'blur(22px) saturate(170%)',
        WebkitBackdropFilter: 'blur(22px) saturate(170%)',
        boxShadow: '0 10px 28px rgba(0, 0, 0, 0.38), inset 0 1px 0 rgba(255, 255, 255, 0.16)',
      } as unknown as ViewStyle)
    : {};

  const webSweepStyle: ViewStyle = isWeb
    ? ({
        backgroundImage:
          'linear-gradient(90deg, transparent 0%, rgba(255, 255, 255, 0.12) 45%, rgba(111, 240, 188, 0.17) 55%, transparent 100%)',
      } as unknown as ViewStyle)
    : {};

  const webCometStyle: ViewStyle = isWeb
    ? ({
        backgroundImage: isAmber
          ? 'linear-gradient(90deg, transparent, #F4C078 55%, #35D394 88%, transparent)'
          : 'linear-gradient(90deg, transparent, #35D394 55%, #F4C078 88%, transparent)',
      } as unknown as ViewStyle)
    : { backgroundColor: primaryArc };

  const initialVeil: ViewStyle = isWeb
    ? ({
        backgroundImage:
          'radial-gradient(circle at center, rgba(8, 12, 16, 0.44) 0%, rgba(8, 12, 16, 0.28) 58%, rgba(8, 12, 16, 0.50) 100%)',
      } as unknown as ViewStyle)
    : { backgroundColor: 'rgba(8, 12, 16, 0.38)' };

  const equalizer = (
    <View style={styles.eqRow}>
      {[eqWave1, eqWave2, eqWave3].map((value, i) => (
        <Animated.View
          key={i}
          {...(isWeb ? ({ dataSet: { ltVidload: 'eq-' + (i + 1) } } as object) : null)}
          style={[
            styles.eqBar,
            i === 1 ? styles.eqBarCenter : styles.eqBarSide,
            { backgroundColor: [MINT_BRIGHT, '#FFFFFF', AMBER][i] },
            !isWeb && !reduceMotion && { transform: [{ scaleY: value }] },
          ]}
        />
      ))}
    </View>
  );

  return (
    <Animated.View
      testID={testID}
      onLayout={({ nativeEvent: { layout: { width, height } } }) => {
        setViewport(previous => previous.width === width && previous.height === height ? previous : { width, height });
      }}
      pointerEvents="none"
      {...(isWeb
        ? ({
            dataSet: {
              ltVidload: closing ? 'veil-out' : 'veil-in',
              vidloadVariant: snap.variant,
              vidloadTone: snap.tone,
            },
          } as object)
        : null)}
      style={[
        styles.root,
        snap.variant === 'initial' && !compact && initialVeil,
        !isWeb && { opacity: nativeFade },
      ]}
    >
      {/* B 基因：首帧起播时的斜向银幕柔和扫光（播中缓冲时关闭以免干扰静止帧） */}
      {snap.variant === 'initial' && !compact && isWeb && !reduceMotion ? (
        <View
          {...({ dataSet: { ltVidload: 'sweep' } } as object)}
          style={[styles.sweepBeam, webSweepStyle]}
        />
      ) : null}

      {snap.variant !== 'buffering' ? (
        <Animated.View
          style={[
            styles.centerStack,
            !isWeb && { transform: [{ scale: nativePop }] },
          ]}
        >
          {!compact && <View
            {...(isWeb
              ? ({
                  dataSet: {
                    ltVidload: isAmber ? 'orb-in-amber' : 'orb-in-emerald',
                  },
                } as object)
              : null)}
            style={[styles.orb, webGlassSurface]}
          >
            <FrostedGlassBackdrop variant="cinema" kind="orb" borderRadius={29} webStyleHandled />

            {/* 外轨主星环（顺时针旋转） */}
            <Animated.View
              {...(isWeb ? ({ dataSet: { ltVidload: 'ring-cw' } } as object) : null)}
              style={[
                styles.ringLayer,
                !isWeb && !reduceMotion && { transform: [{ rotate: cwRotate }] },
              ]}
            >
              <Svg width={58} height={58} viewBox="0 0 60 60" fill="none">
                <Circle
                  cx={30}
                  cy={30}
                  r={27.4}
                  stroke="rgba(255, 255, 255, 0.12)"
                  strokeWidth={2.2}
                />
                <Path
                  d="M30 2.6A27.4 27.4 0 0 1 57.4 30"
                  stroke={primaryArc}
                  strokeWidth={2.6}
                  strokeLinecap="round"
                />
              </Svg>
            </Animated.View>

            {/* 内轨副星环（逆时针旋转） */}
            <Animated.View
              {...(isWeb ? ({ dataSet: { ltVidload: 'ring-ccw' } } as object) : null)}
              style={[
                styles.ringLayer,
                !isWeb && !reduceMotion && { transform: [{ rotate: ccwRotate }] },
              ]}
            >
              <Svg width={58} height={58} viewBox="0 0 60 60" fill="none">
                <Path
                  d="M30 51.2A21.2 21.2 0 0 1 8.8 30"
                  stroke={secondaryArc}
                  strokeWidth={1.85}
                  strokeLinecap="round"
                  strokeOpacity={0.88}
                />
              </Svg>
            </Animated.View>

            {equalizer}
          </View>}

          <View
            {...(isWeb
              ? ({ dataSet: { ltVidload: 'pill-in' } } as object)
              : null)}
            style={[styles.statusPill, { borderColor: pillBorder }, webGlassSurface]}
          >
            <FrostedGlassBackdrop variant="cinema" kind="pill" borderRadius={999} webStyleHandled />
            {compact ? equalizer : null}
            <Text accessibilityLiveRegion="polite" numberOfLines={1} style={styles.statusTitle}>
              {snap.title}
            </Text>
            {!compact && <View style={styles.dotsRow}>
              {[1, 2, 3].map((idx) => (
                <View
                  key={idx}
                  {...(isWeb ? ({ dataSet: { ltVidload: `dot-${idx}` } } as object) : null)}
                  style={[styles.dot, { backgroundColor: dotColor }]}
                />
              ))}
            </View>}
            {!compact && snap.subtitle ? (
              <>
                <View style={styles.pillSep} />
                <Text numberOfLines={1} style={styles.statusSub}>
                  {snap.subtitle}
                </Text>
              </>
            ) : null}
          </View>
        </Animated.View>
      ) : null}

      {/* 跳转后只在底边显示流光，避免与手势提示、字幕及进度条重叠。 */}
      <View
        accessible={snap.variant === 'buffering'}
        accessibilityRole="progressbar"
        accessibilityLabel={snap.title}
        accessibilityLiveRegion="polite"
        style={[
          styles.cometRail,
          snap.variant === 'buffering' && styles.cometRailThin,
        ]}
      >
        <Animated.View
          {...(isWeb ? ({ dataSet: { ltVidload: 'comet' } } as object) : null)}
          style={[
            styles.cometBeam,
            webCometStyle,
            !isWeb && !reduceMotion && { transform: [{ translateX: cometTranslate }] },
          ]}
        />
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: {
    ...StyleSheet.absoluteFill,
    zIndex: 6,
    elevation: 6,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  sweepBeam: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    width: '52%',
  },
  centerStack: {
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    paddingHorizontal: 16,
    zIndex: 2,
  },
  orb: {
    position: 'relative',
    width: 58,
    height: 58,
    borderRadius: 29,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(14, 21, 28, 0.74)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
    overflow: 'visible',
  },
  ringLayer: {
    position: 'absolute',
    top: -1,
    left: -1,
    width: 58,
    height: 58,
    alignItems: 'center',
    justifyContent: 'center',
  },
  eqRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    zIndex: 2,
  },
  eqBar: {
    width: 3,
    borderRadius: 999,
  },
  eqBarSide: {
    height: 13,
  },
  eqBarCenter: {
    height: 20,
  },
  statusPill: {
    position: 'relative',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    backgroundColor: 'rgba(14, 21, 28, 0.76)',
    overflow: 'hidden',
    maxWidth: '92%',
  },
  statusTitle: {
    color: 'rgba(255, 255, 255, 0.96)',
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.3,
    flexShrink: 1,
    zIndex: 1,
  },
  pillSep: {
    width: 1,
    height: 11,
    backgroundColor: 'rgba(255, 255, 255, 0.22)',
    flexShrink: 0,
    zIndex: 1,
  },
  statusSub: {
    color: 'rgba(255, 255, 255, 0.68)',
    fontSize: 11,
    fontWeight: '500',
    flexShrink: 1,
    zIndex: 1,
  },
  dotsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    zIndex: 1,
  },
  dot: {
    width: 3.5,
    height: 3.5,
    borderRadius: 2,
  },
  cometRail: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 2.5,
    backgroundColor: 'rgba(255, 255, 255, 0.10)',
    overflow: 'hidden',
    zIndex: 3,
  },
  cometRailThin: {
    height: 2,
  },
  cometBeam: {
    height: '100%',
    width: '36%',
    borderRadius: 999,
  },
});
