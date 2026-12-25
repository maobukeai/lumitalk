import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Platform,
  StyleSheet,
  Text,
  View,
  type ViewStyle,
} from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { FrostedGlassBackdrop } from '../FrostedGlassBackdrop';
import { useReduceMotion } from '../ScreenShell';

export type VideoLoadingVariant = 'initial' | 'buffering';
export type VideoLoadingTone = 'emerald' | 'amber';

export interface VideoLoadingOverlayProps {
  visible: boolean;
  variant?: VideoLoadingVariant;
  tone?: VideoLoadingTone;
  title?: string;
  subtitle?: string | null;
  testID?: string;
}

const EXIT_DURATION_MS = 190;
const WEB_STYLE_ID = 'lt-video-loading-fused-css';

const MINT = '#35D394';
const MINT_BRIGHT = '#6FF0BC';
const AMBER = '#F4C078';

const WEB_LOADING_CSS = `
@keyframes ltVidLoadVeilIn {
  from { opacity: 0; }
  to { opacity: 1; }
}
@keyframes ltVidLoadVeilOut {
  from { opacity: 1; }
  to { opacity: 0; }
}
@keyframes ltVidLoadOrbIn {
  0% { opacity: 0; transform: translate3d(0, 8px, 0) scale(0.86); }
  66% { opacity: 1; transform: translate3d(0, -1.5px, 0) scale(1.03); }
  100% { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
}
@keyframes ltVidLoadOrbOut {
  from { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
  to { opacity: 0; transform: translate3d(0, -4px, 0) scale(1.06); }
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
  animation: ltVidLoadVeilIn 0.22s ease-out both;
}
[data-lt-vidload="veil-out"] {
  animation: ltVidLoadVeilOut 0.19s ease-in forwards;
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
[data-lt-vidload="orb-out"] {
  animation: ltVidLoadOrbOut 0.19s ease-in forwards;
}
[data-lt-vidload="pill-in"] {
  animation: ltVidLoadPillIn 0.30s cubic-bezier(0.22, 1.26, 0.36, 1) 0.055s both;
}
[data-lt-vidload="pill-buf-in"] {
  animation: ltVidLoadPillIn 0.26s cubic-bezier(0.22, 1.26, 0.36, 1) both;
}
[data-lt-vidload="pill-out"] {
  animation: ltVidLoadOrbOut 0.18s ease-in forwards;
}
[data-lt-vidload="ring-cw"] {
  animation: ltVidLoadSpinCw 1.06s cubic-bezier(0.42, 0.12, 0.58, 0.88) infinite;
}
[data-lt-vidload="ring-ccw"] {
  animation: ltVidLoadSpinCcw 1.85s linear infinite;
}
[data-lt-vidload="mini-ring"] {
  animation: ltVidLoadSpinCw 0.92s linear infinite;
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

/**
 * 晴语 A+B+C 融合影院级加载与缓冲动效覆盖层（Web + Android/iOS 原生全统一）：
 * - 首帧起播（variant="initial"）：斜向银幕柔和扫光 + 58px 冰玻双轨反向星环球（球心 3 柱呼吸声波）+
 *   冰玻状态短胶囊（三点律动）+ 底边 2.5px 翡翠→琥珀流光条；
 * - 播中缓冲（variant="buffering"）：自动退化为轻透单行迷你星环胶囊 + 极细底边流光，不压暗、不挡脸；
 * - 加载完成自动平滑淡出（190ms）无缝衔接首帧，杜绝生硬闪消失。
 */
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
  const [closing, setClosing] = useState(false);
  const [snap, setSnap] = useState({ variant, tone, title, subtitle });
  const exitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 原生端硬件驱动动画值（Web 端走零 JS 线程开销的 CSS Keyframes）
  const nativeFade = useRef(new Animated.Value(visible ? 1 : 0)).current;
  const nativePop = useRef(new Animated.Value(visible ? 1 : 0.9)).current;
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
    if (visible) {
      if (exitTimerRef.current) {
        clearTimeout(exitTimerRef.current);
        exitTimerRef.current = null;
      }
      setSnap({ variant, tone, title, subtitle });
      setClosing(false);
      setMounted(true);
      if (!isWeb) {
        if (reduceMotion) {
          nativeFade.setValue(1);
          nativePop.setValue(1);
        } else {
          nativeFade.setValue(0);
          nativePop.setValue(0.88);
          Animated.parallel([
            Animated.timing(nativeFade, {
              toValue: 1,
              duration: 210,
              easing: Easing.out(Easing.cubic),
              useNativeDriver: true,
            }),
            Animated.spring(nativePop, {
              toValue: 1,
              tension: 210,
              friction: 18,
              useNativeDriver: true,
            }),
          ]).start();
        }
      }
      return;
    }

    if (!mounted) return;
    if (reduceMotion) {
      setMounted(false);
      setClosing(false);
      return;
    }
    setClosing(true);
    if (!isWeb) {
      Animated.parallel([
        Animated.timing(nativeFade, {
          toValue: 0,
          duration: EXIT_DURATION_MS,
          easing: Easing.in(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(nativePop, {
          toValue: 1.05,
          duration: EXIT_DURATION_MS,
          easing: Easing.in(Easing.quad),
          useNativeDriver: true,
        }),
      ]).start(({ finished }) => {
        if (finished) {
          setMounted(false);
          setClosing(false);
        }
      });
      return;
    }
    exitTimerRef.current = setTimeout(() => {
      exitTimerRef.current = null;
      setMounted(false);
      setClosing(false);
    }, EXIT_DURATION_MS);
  }, [visible, variant, tone, title, subtitle, mounted, isWeb, reduceMotion, nativeFade, nativePop]);

  useEffect(() => {
    return () => {
      if (exitTimerRef.current) clearTimeout(exitTimerRef.current);
    };
  }, []);

  // 原生端循环动效：星环正反双轨旋转 + 三柱声波呼吸 + 底边流光
  useEffect(() => {
    if (isWeb || !mounted || reduceMotion) return;

    spinCw.setValue(0);
    spinCcw.setValue(0);
    cometProg.setValue(0);

    const cwLoop = Animated.loop(
      Animated.timing(spinCw, {
        toValue: 1,
        duration: snap.variant === 'buffering' ? 920 : 1080,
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

    cwLoop.start();
    ccwLoop.start();
    cometLoop.start();
    if (snap.variant === 'initial') {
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
  }, [isWeb, mounted, reduceMotion, snap.variant, spinCw, spinCcw, eqWave1, eqWave2, eqWave3, cometProg]);

  if (!mounted) return null;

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
    outputRange: [-140, 420],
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

  const veilBgWeb: ViewStyle = isWeb
    ? snap.variant === 'buffering'
      ? { backgroundColor: 'rgba(8, 12, 16, 0.14)' }
      : ({
          backgroundImage:
            'radial-gradient(circle at center, rgba(8, 12, 16, 0.44) 0%, rgba(8, 12, 16, 0.28) 58%, rgba(8, 12, 16, 0.50) 100%)',
        } as unknown as ViewStyle)
    : {
        backgroundColor:
          snap.variant === 'buffering' ? 'rgba(8, 12, 16, 0.16)' : 'rgba(8, 12, 16, 0.38)',
      };

  return (
    <Animated.View
      testID={testID}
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
        veilBgWeb,
        !isWeb && { opacity: nativeFade },
      ]}
    >
      {/* B 基因：首帧起播时的斜向银幕柔和扫光（播中缓冲时关闭以免干扰静止帧） */}
      {snap.variant === 'initial' && isWeb && !reduceMotion ? (
        <View
          {...({ dataSet: { ltVidload: 'sweep' } } as object)}
          style={[styles.sweepBeam, webSweepStyle]}
        />
      ) : null}

      {snap.variant === 'buffering' ? (
        /* 形态 2：播中缓冲轻态（单行迷你双轨星环冰玻胶囊，绝不遮挡画面主体） */
        <Animated.View
          {...(isWeb
            ? ({ dataSet: { ltVidload: closing ? 'pill-out' : 'pill-buf-in' } } as object)
            : null)}
          style={[
            styles.bufPill,
            { borderColor: pillBorder },
            webGlassSurface,
            !isWeb && { transform: [{ scale: nativePop }] },
          ]}
        >
          <FrostedGlassBackdrop variant="cinema" kind="pill" borderRadius={999} webStyleHandled />
          <Animated.View
            {...(isWeb ? ({ dataSet: { ltVidload: 'mini-ring' } } as object) : null)}
            style={[
              styles.miniRingWrap,
              !isWeb && !reduceMotion && { transform: [{ rotate: cwRotate }] },
            ]}
          >
            <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
              <Circle cx={12} cy={12} r={9} stroke="rgba(255,255,255,0.16)" strokeWidth={2.4} />
              <Path
                d="M12 3A9 9 0 0 1 21 12"
                stroke={primaryArc}
                strokeWidth={2.6}
                strokeLinecap="round"
              />
              <Path
                d="M12 21A9 9 0 0 1 3 12"
                stroke={secondaryArc}
                strokeWidth={2.0}
                strokeLinecap="round"
                strokeOpacity={0.82}
              />
            </Svg>
          </Animated.View>
          <Text accessibilityLiveRegion="polite" style={styles.bufText}>
            {snap.title}
          </Text>
          <View style={styles.dotsRow}>
            {[1, 2, 3].map((idx) => (
              <View
                key={idx}
                {...(isWeb ? ({ dataSet: { ltVidload: `dot-${idx}` } } as object) : null)}
                style={[styles.dot, { backgroundColor: dotColor }]}
              />
            ))}
          </View>
        </Animated.View>
      ) : (
        /* 形态 1：首帧起播 / 代理切线 / 画质确认（A+B+C 融合终极版） */
        <Animated.View
          style={[
            styles.centerStack,
            !isWeb && { transform: [{ scale: nativePop }] },
          ]}
        >
          {/* C + B 基因：58px 冰玻光环核心球 + 正反双轨星环 + 球心 3 柱呼吸声波 */}
          <View
            {...(isWeb
              ? ({
                  dataSet: {
                    ltVidload: closing
                      ? 'orb-out'
                      : isAmber
                        ? 'orb-in-amber'
                        : 'orb-in-emerald',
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

            {/* 球心 3 柱微光呼吸声波 */}
            <View
              style={[
                styles.eqRow,
                isWeb
                  ? ({ filter: 'drop-shadow(0 0 8px rgba(53, 211, 148, 0.48))' } as unknown as ViewStyle)
                  : null,
              ]}
            >
              <Animated.View
                {...(isWeb ? ({ dataSet: { ltVidload: 'eq-1' } } as object) : null)}
                style={[
                  styles.eqBar,
                  styles.eqBarSide,
                  { backgroundColor: MINT_BRIGHT },
                  !isWeb && !reduceMotion && { transform: [{ scaleY: eqWave1 }] },
                ]}
              />
              <Animated.View
                {...(isWeb ? ({ dataSet: { ltVidload: 'eq-2' } } as object) : null)}
                style={[
                  styles.eqBar,
                  styles.eqBarCenter,
                  { backgroundColor: '#FFFFFF' },
                  !isWeb && !reduceMotion && { transform: [{ scaleY: eqWave2 }] },
                ]}
              />
              <Animated.View
                {...(isWeb ? ({ dataSet: { ltVidload: 'eq-3' } } as object) : null)}
                style={[
                  styles.eqBar,
                  styles.eqBarSide,
                  { backgroundColor: AMBER },
                  !isWeb && !reduceMotion && { transform: [{ scaleY: eqWave3 }] },
                ]}
              />
            </View>
          </View>

          {/* A 基因：冰玻状态短胶囊 + 三点律动 */}
          <View
            {...(isWeb
              ? ({ dataSet: { ltVidload: closing ? 'pill-out' : 'pill-in' } } as object)
              : null)}
            style={[styles.statusPill, { borderColor: pillBorder }, webGlassSurface]}
          >
            <FrostedGlassBackdrop variant="cinema" kind="pill" borderRadius={999} webStyleHandled />
            <Text accessibilityLiveRegion="polite" numberOfLines={1} style={styles.statusTitle}>
              {snap.title}
            </Text>
            <View style={styles.dotsRow}>
              {[1, 2, 3].map((idx) => (
                <View
                  key={idx}
                  {...(isWeb ? ({ dataSet: { ltVidload: `dot-${idx}` } } as object) : null)}
                  style={[styles.dot, { backgroundColor: dotColor }]}
                />
              ))}
            </View>
            {snap.subtitle ? (
              <>
                <View style={styles.pillSep} />
                <Text numberOfLines={1} style={styles.statusSub}>
                  {snap.subtitle}
                </Text>
              </>
            ) : null}
          </View>
        </Animated.View>
      )}

      {/* A 基因：底边纤细翡翠→暖琥珀流光进度条 */}
      <View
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
    flexShrink: 0,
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
    flexShrink: 0,
    zIndex: 1,
  },
  bufPill: {
    position: 'relative',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingLeft: 10,
    paddingRight: 14,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    backgroundColor: 'rgba(14, 21, 28, 0.78)',
    overflow: 'hidden',
    zIndex: 2,
  },
  miniRingWrap: {
    width: 18,
    height: 18,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    zIndex: 1,
  },
  bufText: {
    color: 'rgba(255, 255, 255, 0.96)',
    fontSize: 12,
    fontWeight: '600',
    flexShrink: 0,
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
