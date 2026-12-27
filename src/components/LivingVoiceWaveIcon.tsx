import React, { useEffect, useMemo, useRef } from 'react';
import {
  Animated,
  Easing,
  Platform,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import {
  hexToRgbaSafe,
  mixHexColor,
  resolveVoiceWaveBars,
  resolveVoiceWaveGeometry,
  type VoiceWaveMode,
  type VoiceWaveSize,
} from './livingVoiceWaveLogic';

const LIVING_WAVE_CSS_ID = 'lt-living-voice-wave-css-v1';

function ensureLivingVoiceWaveWebCss(): void {
  if (Platform.OS !== 'web') return;
  const doc = (globalThis as { document?: Document }).document;
  if (!doc?.head || doc.getElementById(LIVING_WAVE_CSS_ID)) return;
  const el = doc.createElement('style');
  el.id = LIVING_WAVE_CSS_ID;
  el.textContent = `
@keyframes ltLivingWaveAmb0 {
  0%, 100% { transform: scaleY(0.38); opacity: 0.68; }
  36% { transform: scaleY(1.14); opacity: 1; }
  68% { transform: scaleY(0.58); opacity: 0.84; }
}
@keyframes ltLivingWaveAmb1 {
  0%, 100% { transform: scaleY(0.52); opacity: 0.78; }
  42% { transform: scaleY(1.16); opacity: 1; }
  76% { transform: scaleY(0.36); opacity: 0.68; }
}
@keyframes ltLivingWaveAmb2 {
  0%, 100% { transform: scaleY(0.62); opacity: 0.84; }
  30% { transform: scaleY(1.14); opacity: 1; }
  60% { transform: scaleY(0.42); opacity: 0.74; }
  84% { transform: scaleY(0.96); opacity: 0.96; }
}
@keyframes ltLivingWavePlay0 {
  0%, 100% { transform: scaleY(0.3); opacity: 0.78; }
  28% { transform: scaleY(1.14); opacity: 1; }
  54% { transform: scaleY(0.46); opacity: 0.88; }
  78% { transform: scaleY(0.94); opacity: 0.98; }
}
@keyframes ltLivingWavePlay1 {
  0%, 100% { transform: scaleY(0.42); opacity: 0.84; }
  34% { transform: scaleY(1.18); opacity: 1; }
  62% { transform: scaleY(0.28); opacity: 0.76; }
  84% { transform: scaleY(0.88); opacity: 0.95; }
}
@keyframes ltLivingWavePlay2 {
  0%, 100% { transform: scaleY(0.52); opacity: 0.9; }
  24% { transform: scaleY(1.12); opacity: 1; }
  52% { transform: scaleY(0.36); opacity: 0.82; }
  74% { transform: scaleY(1.06); opacity: 1; }
}
@keyframes ltLivingHaloBreath {
  0%, 100% { transform: scale(0.86); opacity: 0.24; }
  50% { transform: scale(1.16); opacity: 0.52; }
}
@keyframes ltLivingRippleRing {
  0% { transform: scale(0.84); opacity: 0.56; }
  70% { opacity: 0.16; }
  100% { transform: scale(1.44); opacity: 0; }
}
@keyframes ltLivingAmbientRing {
  0% { transform: scale(0.95); opacity: 0.34; }
  68% { opacity: 0.12; }
  100% { transform: scale(1.24); opacity: 0; }
}
@keyframes ltLivingMedallionSheen {
  0%, 66% { transform: translateX(-160%) skewX(-20deg); opacity: 0; }
  78% { opacity: 0.5; }
  100% { transform: translateX(210%) skewX(-20deg); opacity: 0; }
}

[data-living-wave-bar="ambient-0"] {
  transform-origin: center;
  animation-name: ltLivingWaveAmb0;
  animation-timing-function: cubic-bezier(0.42, 0, 0.28, 1);
  animation-iteration-count: infinite;
  will-change: transform, opacity;
}
[data-living-wave-bar="ambient-1"] {
  transform-origin: center;
  animation-name: ltLivingWaveAmb1;
  animation-timing-function: cubic-bezier(0.42, 0, 0.28, 1);
  animation-iteration-count: infinite;
  will-change: transform, opacity;
}
[data-living-wave-bar="ambient-2"] {
  transform-origin: center;
  animation-name: ltLivingWaveAmb2;
  animation-timing-function: cubic-bezier(0.42, 0, 0.28, 1);
  animation-iteration-count: infinite;
  will-change: transform, opacity;
}
[data-living-wave-bar="playing-0"] {
  transform-origin: center;
  animation-name: ltLivingWavePlay0;
  animation-timing-function: cubic-bezier(0.36, 0.04, 0.26, 1);
  animation-iteration-count: infinite;
  will-change: transform, opacity;
}
[data-living-wave-bar="playing-1"] {
  transform-origin: center;
  animation-name: ltLivingWavePlay1;
  animation-timing-function: cubic-bezier(0.36, 0.04, 0.26, 1);
  animation-iteration-count: infinite;
  will-change: transform, opacity;
}
[data-living-wave-bar="playing-2"] {
  transform-origin: center;
  animation-name: ltLivingWavePlay2;
  animation-timing-function: cubic-bezier(0.36, 0.04, 0.26, 1);
  animation-iteration-count: infinite;
  will-change: transform, opacity;
}

/* 悬停胶囊、主卡或音色行时，声纹即时唤醒并加速共振 */
[data-living-wave-trigger="1"] {
  transition: transform 0.22s cubic-bezier(0.22, 1.32, 0.36, 1), box-shadow 0.22s ease, border-color 0.22s ease, background-color 0.22s ease;
}
[data-living-wave-trigger="1"]:hover {
  transform: translateY(-1.5px) scale(1.02);
}
[data-living-wave-trigger="1"]:active {
  transform: scale(0.955);
}
[data-living-wave-trigger="1"]:hover [data-living-wave-bar^="ambient-"] {
  animation-duration: 0.78s !important;
}
[data-living-wave-trigger="1"]:hover [data-living-wave-bar="idle-0"],
[data-living-wave-trigger="1"]:hover [data-living-wave-bar="idle-1"],
[data-living-wave-trigger="1"]:hover [data-living-wave-bar="idle-2"] {
  transform-origin: center;
  animation-name: ltLivingWaveAmb1;
  animation-duration: 0.92s;
  animation-timing-function: cubic-bezier(0.42, 0, 0.28, 1);
  animation-iteration-count: infinite;
}
[data-living-wave-halo="1"] {
  animation: ltLivingHaloBreath 2.8s ease-in-out infinite;
  will-change: transform, opacity;
}
[data-living-wave-ripple="1"] {
  animation: ltLivingRippleRing 1.55s cubic-bezier(0.2, 0.72, 0.28, 1) infinite;
  will-change: transform, opacity;
}
[data-living-wave-ripple="2"] {
  animation: ltLivingRippleRing 1.55s cubic-bezier(0.2, 0.72, 0.28, 1) 0.76s infinite;
  will-change: transform, opacity;
}
[data-living-wave-ambient-ring="1"] {
  animation: ltLivingAmbientRing 3.1s cubic-bezier(0.22, 0.68, 0.3, 1) infinite;
  will-change: transform, opacity;
}
[data-living-wave-sheen="1"] {
  animation: ltLivingMedallionSheen 5.8s ease-in-out infinite;
  will-change: transform, opacity;
}

@media (prefers-reduced-motion: reduce) {
  [data-living-wave-bar],
  [data-living-wave-halo="1"],
  [data-living-wave-ripple="1"],
  [data-living-wave-ripple="2"],
  [data-living-wave-ambient-ring="1"],
  [data-living-wave-sheen="1"] {
    animation: none !important;
  }
  [data-living-wave-trigger="1"] {
    transition: none !important;
  }
}
`;
  doc.head.appendChild(el);
}

export interface LivingVoiceWaveIconProps {
  /** 音色 ID（用于匹配音色专属声纹轮廓与律动节奏，如 Sulafat / Zephyr / Orus） */
  voiceId?: string | null;
  /** 可选自定义 5 柱高度比例 */
  customBars?: readonly number[];
  /** 主色（自动推导亮部高光与柔和呼吸晕） */
  color: string;
  /** 动效模式：idle 静止雕塑轮廓（Web 悬停唤醒）| ambient 常驻有机轻呼吸 | playing 活跃声浪共振 */
  mode?: VoiceWaveMode;
  /** 尺寸规格：mini | pill | row | hero */
  size?: VoiceWaveSize;
  /** 是否在核心背后叠一层柔和空气呼吸晕（胶囊/主徽章推荐开启） */
  showAmbientGlow?: boolean;
  /** 尊重系统减少动态效果 */
  reduceMotion?: boolean;
  /** 是否处于深色主题（用于调优高光渐变方向） */
  isDark?: boolean;
  testID?: string;
}

/**
 * 晴语新一代「活体有机声纹图标」：
 * - 5 根雕塑感非等宽圆润声纹柱 + 顶部高光色调渐变 + 中心核心辉光；
 * - 支持常驻柔和波浪呼吸（ambient）与试听/播放活跃声浪（playing），零布局抖动；
 * - Web 走纯 GPU CSS 动画（含悬停加速唤醒），Android / iOS 走原生驱动错峰呼吸。
 */
export function LivingVoiceWaveIcon({
  voiceId,
  customBars,
  color,
  mode = 'ambient',
  size = 'pill',
  showAmbientGlow = false,
  reduceMotion = false,
  isDark = false,
  testID,
}: LivingVoiceWaveIconProps): React.JSX.Element {
  useEffect(() => {
    ensureLivingVoiceWaveWebCss();
  }, []);

  const geometry = useMemo(() => resolveVoiceWaveGeometry(size), [size]);
  const bars = useMemo(
    () => resolveVoiceWaveBars({ voiceId, customBars, size, mode }),
    [voiceId, customBars, size, mode]
  );

  const shouldAnimate = !reduceMotion && mode !== 'idle';
  const barAnims = useRef([
    new Animated.Value(0.85),
    new Animated.Value(0.95),
    new Animated.Value(1),
    new Animated.Value(0.9),
    new Animated.Value(0.8),
  ]).current;

  useEffect(() => {
    if (Platform.OS === 'web' || !shouldAnimate) {
      barAnims.forEach((a) => {
        a.stopAnimation();
        a.setValue(1);
      });
      return;
    }

    const loops = bars.map((bar, idx) => {
      const anim = barAnims[idx]!;
      const half = Math.max(240, Math.round(bar.durationMs / 2));
      anim.setValue(bar.minScaleY);
      return Animated.loop(
        Animated.sequence([
          Animated.delay(bar.delayMs),
          Animated.timing(anim, {
            toValue: bar.maxScaleY,
            duration: half,
            easing: Easing.inOut(Easing.sin),
            useNativeDriver: true,
          }),
          Animated.timing(anim, {
            toValue: bar.minScaleY,
            duration: half,
            easing: Easing.inOut(Easing.sin),
            useNativeDriver: true,
          }),
        ])
      );
    });
    loops.forEach((l) => l.start());
    return () => loops.forEach((l) => l.stop());
  }, [barAnims, bars, shouldAnimate]);

  const highlightHex = useMemo(
    () => mixHexColor(color, '#FFFFFF', isDark ? 0.34 : 0.24),
    [color, isDark]
  );
  const deepHex = useMemo(
    () => mixHexColor(color, isDark ? '#0B1210' : '#4A1C08', isDark ? 0.14 : 0.1),
    [color, isDark]
  );

  return (
    <View
      testID={testID}
      pointerEvents="none"
      style={[
        styles.waveBox,
        {
          width: geometry.boxWidth,
          height: geometry.boxHeight,
          gap: geometry.gap,
        },
      ]}
    >
      {showAmbientGlow && shouldAnimate ? (
        <View
          pointerEvents="none"
          {...(Platform.OS === 'web'
            ? ({ dataSet: { livingWaveHalo: '1' } } as Record<string, unknown>)
            : {})}
          style={[
            styles.ambientGlowDot,
            {
              width: geometry.boxWidth * 0.92,
              height: geometry.boxHeight * 0.92,
              borderRadius: geometry.boxWidth,
              backgroundColor: hexToRgbaSafe(
                color,
                mode === 'playing' ? (isDark ? 0.34 : 0.22) : isDark ? 0.2 : 0.14
              ),
              ...(Platform.OS === 'web'
                ? ({ filter: 'blur(5px)' } as unknown as ViewStyle)
                : {}),
            },
          ]}
        />
      ) : null}

      {bars.map((bar, idx) => {
        const radius = Math.ceil(bar.widthPx);
        const webBarGradient: ViewStyle | null =
          Platform.OS === 'web'
            ? ({
                backgroundImage: bar.isCore
                  ? `linear-gradient(180deg, ${highlightHex} 0%, ${color} 55%, ${deepHex} 100%)`
                  : `linear-gradient(180deg, ${highlightHex} 0%, ${color} 100%)`,
                boxShadow:
                  bar.isCore && mode !== 'idle'
                    ? `0 0 ${mode === 'playing' ? 8 : 5}px ${hexToRgbaSafe(
                        color,
                        mode === 'playing' ? 0.45 : 0.24
                      )}`
                    : undefined,
              } as unknown as ViewStyle)
            : null;

        if (Platform.OS === 'web') {
          const animAttr =
            reduceMotion
              ? undefined
              : mode === 'idle'
                ? `idle-${bar.curveIndex}`
                : `${mode}-${bar.curveIndex}`;
          return (
            <View
              key={idx}
              {...(animAttr
                ? ({ dataSet: { livingWaveBar: animAttr } } as Record<string, unknown>)
                : {})}
              style={[
                {
                  width: bar.widthPx,
                  height: bar.heightPx,
                  borderRadius: radius,
                  backgroundColor: color,
                  opacity: bar.opacity,
                },
                webBarGradient,
                shouldAnimate
                  ? ({
                      animationDuration: `${bar.durationMs}ms`,
                      animationDelay: `${bar.delayMs}ms`,
                    } as unknown as ViewStyle)
                  : null,
              ]}
            />
          );
        }

        return (
          <Animated.View
            key={idx}
            style={{
              width: bar.widthPx,
              height: bar.heightPx,
              borderRadius: radius,
              backgroundColor: color,
              opacity: bar.opacity,
              transform: [{ scaleY: shouldAnimate ? barAnims[idx]! : 1 }],
            }}
          />
        );
      })}
    </View>
  );
}

export interface VoiceWaveMedallionProps {
  voiceId?: string | null;
  customBars?: readonly number[];
  /** 主声纹色（如温暖珊瑚 #D96D3B、清亮翠绿 #1E8B63） */
  color: string;
  /** 可选覆盖底色（如在线音色库选中态实心松绿） */
  backgroundColor?: string;
  /** 可选覆盖边框色 */
  borderColor?: string;
  mode?: VoiceWaveMode;
  /** hero: 46×46 主音色勋章 | row: 38×38 音色行微勋章 */
  variant?: 'hero' | 'row';
  isDark?: boolean;
  reduceMotion?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

/**
 * 音色玻璃声纹勋章（用于「声音与朗读」主音色卡、音色列表行与在线音色库）：
 * - 柔和冰玻质感 + 顶部高光切边 + 定时微流光；
 * - 常驻轻呼吸（ambient）时自带柔光晕；试听中（playing）扩散双层同心声波涟漪。
 */
export function VoiceWaveMedallion({
  voiceId,
  customBars,
  color,
  backgroundColor,
  borderColor,
  mode = 'ambient',
  variant = 'hero',
  isDark = false,
  reduceMotion = false,
  style,
  testID,
}: VoiceWaveMedallionProps): React.JSX.Element {
  useEffect(() => {
    ensureLivingVoiceWaveWebCss();
  }, []);

  const isHero = variant === 'hero';
  const dim = isHero ? 48 : 38;
  const corner = isHero ? 16 : 12;
  const isPlaying = mode === 'playing';
  const showRipples = isPlaying && !reduceMotion;
  const showAmbientRing = isHero && mode === 'ambient' && !reduceMotion;
  const showSheen = isHero && !reduceMotion && Platform.OS === 'web';

  // 原生端播放态同心声波扩散动画 & 主勋章常驻微呼吸环
  const nativeRipple1 = useRef(new Animated.Value(0)).current;
  const nativeRipple2 = useRef(new Animated.Value(0)).current;
  const nativeAmbientRing = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (Platform.OS === 'web' || !showAmbientRing) {
      nativeAmbientRing.stopAnimation();
      nativeAmbientRing.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.timing(nativeAmbientRing, {
        toValue: 1,
        duration: 3000,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      })
    );
    loop.start();
    return () => loop.stop();
  }, [nativeAmbientRing, showAmbientRing]);

  useEffect(() => {
    if (Platform.OS === 'web' || !showRipples) {
      nativeRipple1.stopAnimation();
      nativeRipple2.stopAnimation();
      nativeRipple1.setValue(0);
      nativeRipple2.setValue(0);
      return;
    }
    const loop1 = Animated.loop(
      Animated.timing(nativeRipple1, {
        toValue: 1,
        duration: 1500,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      })
    );
    const loop2 = Animated.loop(
      Animated.sequence([
        Animated.delay(750),
        Animated.timing(nativeRipple2, {
          toValue: 1,
          duration: 1500,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
      ])
    );
    loop1.start();
    loop2.start();
    return () => {
      loop1.stop();
      loop2.stop();
    };
  }, [nativeRipple1, nativeRipple2, showRipples]);

  const resolvedBg =
    backgroundColor ??
    hexToRgbaSafe(color, isPlaying ? (isDark ? 0.28 : 0.18) : isDark ? 0.2 : 0.12);
  const resolvedBorder =
    borderColor ??
    hexToRgbaSafe(color, isPlaying ? (isDark ? 0.56 : 0.42) : isDark ? 0.34 : 0.24);
  const lightWashHex = useMemo(
    () => mixHexColor(color, '#FFFFFF', isDark ? 0.22 : 0.65),
    [color, isDark]
  );

  const webGlassSurface: ViewStyle | null =
    Platform.OS === 'web'
      ? ({
          backgroundImage: backgroundColor
            ? undefined
            : `radial-gradient(circle at 30% 20%, ${hexToRgbaSafe(
                lightWashHex,
                isDark ? 0.24 : 0.62
              )} 0%, ${resolvedBg} 74%)`,
          boxShadow: isHero
            ? `0 6px 16px ${hexToRgbaSafe(
                color,
                isPlaying ? (isDark ? 0.36 : 0.24) : isDark ? 0.2 : 0.12
              )}, inset 0 1px 0 ${
                isDark ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.82)'
              }`
            : `inset 0 1px 0 ${
                isDark ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.72)'
              }`,
        } as unknown as ViewStyle)
      : null;

  return (
    <View
      testID={testID}
      style={[
        styles.medallionFrame,
        { width: dim, height: dim },
        style,
      ]}
    >
      {/* 主勋章常驻态柔和呼吸外晕环（静息也一眼可见流动呼吸感） */}
      {showAmbientRing
        ? Platform.OS === 'web'
          ? (
              <View
                pointerEvents="none"
                {...({ dataSet: { livingWaveAmbientRing: '1' } } as Record<string, unknown>)}
                style={[
                  styles.rippleRing,
                  {
                    borderRadius: corner + 2,
                    borderColor: hexToRgbaSafe(color, isDark ? 0.36 : 0.3),
                  },
                ]}
              />
            )
          : (
              <Animated.View
                pointerEvents="none"
                style={[
                  styles.rippleRing,
                  {
                    borderRadius: corner + 2,
                    borderColor: hexToRgbaSafe(color, 0.32),
                    opacity: nativeAmbientRing.interpolate({
                      inputRange: [0, 0.68, 1],
                      outputRange: [0.34, 0.12, 0],
                    }),
                    transform: [
                      {
                        scale: nativeAmbientRing.interpolate({
                          inputRange: [0, 1],
                          outputRange: [0.95, 1.24],
                        }),
                      },
                    ],
                  },
                ]}
              />
            )
        : null}

      {/* 试听 / 播放中扩散双层同心声波涟漪 */}
      {showRipples
        ? Platform.OS === 'web'
          ? (
              <>
                <View
                  pointerEvents="none"
                  {...({ dataSet: { livingWaveRipple: '1' } } as Record<string, unknown>)}
                  style={[
                    styles.rippleRing,
                    {
                      borderRadius: corner + 2,
                      borderColor: hexToRgbaSafe(color, isDark ? 0.52 : 0.44),
                    },
                  ]}
                />
                <View
                  pointerEvents="none"
                  {...({ dataSet: { livingWaveRipple: '2' } } as Record<string, unknown>)}
                  style={[
                    styles.rippleRing,
                    {
                      borderRadius: corner + 2,
                      borderColor: hexToRgbaSafe(color, isDark ? 0.36 : 0.3),
                    },
                  ]}
                />
              </>
            )
          : (
              <>
                {[nativeRipple1, nativeRipple2].map((anim, rIdx) => (
                  <Animated.View
                    key={rIdx}
                    pointerEvents="none"
                    style={[
                      styles.rippleRing,
                      {
                        borderRadius: corner + 2,
                        borderColor: hexToRgbaSafe(color, 0.46),
                        opacity: anim.interpolate({
                          inputRange: [0, 0.7, 1],
                          outputRange: [0.55, 0.16, 0],
                        }),
                        transform: [
                          {
                            scale: anim.interpolate({
                              inputRange: [0, 1],
                              outputRange: [0.88, 1.42],
                            }),
                          },
                        ],
                      },
                    ]}
                  />
                ))}
              </>
            )
        : null}

      {/* 玻璃声纹核心盒 */}
      <View
        style={[
          styles.medallionBody,
          {
            width: dim,
            height: dim,
            borderRadius: corner,
            backgroundColor: resolvedBg,
            borderColor: resolvedBorder,
          },
          webGlassSurface,
        ]}
      >
        {showSheen ? (
          <View
            pointerEvents="none"
            {...({ dataSet: { livingWaveSheen: '1' } } as Record<string, unknown>)}
            style={[
              styles.medallionSheen,
              {
                backgroundImage: isDark
                  ? 'linear-gradient(90deg, transparent, rgba(255,255,255,0.16), transparent)'
                  : 'linear-gradient(90deg, transparent, rgba(255,255,255,0.68), transparent)',
              } as unknown as ViewStyle,
            ]}
          />
        ) : null}

        <LivingVoiceWaveIcon
          voiceId={voiceId}
          customBars={customBars}
          color={color}
          mode={mode}
          size={isHero ? 'hero' : 'row'}
          showAmbientGlow={isHero || mode !== 'idle'}
          reduceMotion={reduceMotion}
          isDark={isDark}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  waveBox: {
    position: 'relative',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  ambientGlowDot: {
    position: 'absolute',
  },
  medallionFrame: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  medallionBody: {
    position: 'relative',
    overflow: 'hidden',
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  medallionSheen: {
    position: 'absolute',
    top: -6,
    bottom: -6,
    width: '52%',
    left: 0,
  },
  rippleRing: {
    position: 'absolute',
    top: -1,
    right: -1,
    bottom: -1,
    left: -1,
    borderWidth: 1.5,
  },
});
