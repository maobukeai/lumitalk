import React, { useEffect, useRef } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { CheckIcon, RefreshIcon } from '../Icons';
import type { SourceLatencyBadgeDisplay } from './sourceSwitcherLogic';

export function BoltIcon({ size = 13, color = '#FFFFFF' }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M13 2 4 14h7l-1 8 9-12h-7l1-8Z" fill={color} />
    </Svg>
  );
}

/**
 * 阶梯瀑布弹性入场包装器（前 8 张卡片错峰 34ms 丝滑滑入，长列表后续卡片零等待）
 */
export function StaggerRevealCard({
  index,
  revealKey,
  reduceMotion,
  children,
}: {
  index: number;
  revealKey: string;
  reduceMotion: boolean;
  children: React.ReactNode;
}) {
  const indexRef = useRef(index);
  indexRef.current = index;
  const initialAnimate = !reduceMotion && index < 8;
  const opacity = useRef(new Animated.Value(initialAnimate ? 0 : 1)).current;
  const translateY = useRef(new Animated.Value(initialAnimate ? 11 : 0)).current;
  const scale = useRef(new Animated.Value(initialAnimate ? 0.984 : 1)).current;
  const useNativeDriver = Platform.OS !== 'web';

  // 仅在切换频道/页签（revealKey 变化）或首次挂载时播一次瀑布入场；列表重排时绝不把已可见卡片闪回透明
  useEffect(() => {
    const slot = indexRef.current;
    if (reduceMotion || slot >= 8) {
      opacity.setValue(1);
      translateY.setValue(0);
      scale.setValue(1);
      return;
    }
    opacity.stopAnimation();
    translateY.stopAnimation();
    scale.stopAnimation();
    opacity.setValue(0);
    translateY.setValue(11);
    scale.setValue(0.984);

    const delay = slot * 32;
    const anim = Animated.sequence([
      Animated.delay(delay),
      Animated.parallel([
        Animated.timing(opacity, {
          toValue: 1,
          duration: 195,
          easing: Easing.out(Easing.cubic),
          useNativeDriver,
        }),
        Animated.spring(translateY, {
          toValue: 0,
          damping: 22,
          stiffness: 290,
          mass: 0.72,
          useNativeDriver,
        }),
        Animated.spring(scale, {
          toValue: 1,
          damping: 22,
          stiffness: 300,
          mass: 0.72,
          useNativeDriver,
        }),
      ]),
    ]);
    anim.start();
    return () => anim.stop();
  }, [opacity, reduceMotion, revealKey, scale, translateY, useNativeDriver]);

  return (
    <Animated.View
      style={{
        opacity,
        transform: [{ translateY }, { scale }],
      }}
    >
      {children}
    </Animated.View>
  );
}

/**
 * 左侧 3.5px 翡翠/珊瑚书脊竖标：点选激活时从中央沿 Y 轴弹性展开
 */
export function AnimatedSpineBar({
  color,
  reduceMotion,
}: {
  color: string;
  reduceMotion: boolean;
}) {
  const scaleY = useRef(new Animated.Value(reduceMotion ? 1 : 0.15)).current;
  const opacity = useRef(new Animated.Value(reduceMotion ? 1 : 0)).current;
  const useNativeDriver = Platform.OS !== 'web';

  useEffect(() => {
    if (reduceMotion) {
      scaleY.setValue(1);
      opacity.setValue(1);
      return;
    }
    const anim = Animated.parallel([
      Animated.spring(scaleY, {
        toValue: 1,
        damping: 18,
        stiffness: 320,
        mass: 0.65,
        useNativeDriver,
      }),
      Animated.timing(opacity, {
        toValue: 1,
        duration: 140,
        easing: Easing.out(Easing.cubic),
        useNativeDriver,
      }),
    ]);
    anim.start();
    return () => anim.stop();
  }, [opacity, reduceMotion, scaleY, useNativeDriver]);

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        motionStyles.activeSpineBar,
        {
          backgroundColor: color,
          opacity,
          transform: [{ scaleY }],
        },
      ]}
    />
  );
}

/**
 * 36×36 首字印章徽标：切换成「使用中」时触发弹性回弹微动效
 */
export function AnimatedMonogramBadge({
  monogram,
  active,
  accentColor,
  solidTextColor,
  inactiveBg,
  inactiveTextColor,
  reduceMotion,
}: {
  monogram: string;
  active: boolean;
  accentColor: string;
  solidTextColor: string;
  inactiveBg: string;
  inactiveTextColor: string;
  reduceMotion: boolean;
}) {
  const popScale = useRef(new Animated.Value(1)).current;
  const prevActiveRef = useRef(active);
  const useNativeDriver = Platform.OS !== 'web';

  useEffect(() => {
    const justActivated = active && !prevActiveRef.current;
    prevActiveRef.current = active;
    if (!justActivated || reduceMotion) return;

    popScale.stopAnimation();
    popScale.setValue(0.84);
    const anim = Animated.spring(popScale, {
      toValue: 1,
      damping: 13,
      stiffness: 360,
      mass: 0.65,
      useNativeDriver,
    });
    anim.start();
    return () => anim.stop();
  }, [active, popScale, reduceMotion, useNativeDriver]);

  return (
    <Animated.View
      style={[
        motionStyles.monogramBadge,
        {
          backgroundColor: active ? accentColor : inactiveBg,
          transform: [{ scale: popScale }],
          ...(Platform.OS === 'web' && !reduceMotion
            ? ({
                transition: 'background-color 200ms ease, box-shadow 220ms ease',
              } as unknown as ViewStyle)
            : null),
        },
      ]}
    >
      <Text
        numberOfLines={1}
        style={[
          motionStyles.monogramText,
          { color: active ? solidTextColor : inactiveTextColor },
        ]}
      >
        {monogram}
      </Text>
    </Animated.View>
  );
}

/**
 * 实测延迟胶囊：结果落位果冻弹入 + 极速源双层雷达微扩散呼吸波纹
 */
export function LiveLatencyPill({
  badge,
  isDark,
  reduceMotion,
}: {
  badge: SourceLatencyBadgeDisplay;
  isDark: boolean;
  reduceMotion: boolean;
}) {
  const useNativeDriver = Platform.OS !== 'web';
  const entryScale = useRef(new Animated.Value(reduceMotion ? 1 : 0.78)).current;
  const entryOpacity = useRef(new Animated.Value(reduceMotion ? 1 : 0)).current;
  const pulseAnim = useRef(new Animated.Value(1)).current;
  const rippleScale = useRef(new Animated.Value(1)).current;
  const rippleOpacity = useRef(new Animated.Value(0)).current;

  // 每次延迟结果文字或档位更新时，触发轻快果冻弹入
  useEffect(() => {
    if (reduceMotion) {
      entryScale.setValue(1);
      entryOpacity.setValue(1);
      return;
    }
    entryScale.stopAnimation();
    entryOpacity.stopAnimation();
    entryScale.setValue(0.78);
    entryOpacity.setValue(0);
    const anim = Animated.parallel([
      Animated.spring(entryScale, {
        toValue: 1,
        damping: 15,
        stiffness: 340,
        mass: 0.65,
        useNativeDriver,
      }),
      Animated.timing(entryOpacity, {
        toValue: 1,
        duration: 160,
        easing: Easing.out(Easing.cubic),
        useNativeDriver,
      }),
    ]);
    anim.start();
    return () => anim.stop();
  }, [badge.label, badge.tone, entryOpacity, entryScale, reduceMotion, useNativeDriver]);

  // 极速源（<500ms）：中心点温和呼吸 + 外环雷达波纹柔和扩散
  useEffect(() => {
    if (!badge.pulse || reduceMotion) {
      pulseAnim.setValue(1);
      rippleScale.setValue(1);
      rippleOpacity.setValue(0);
      return;
    }
    const dotLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, {
          toValue: 0.56,
          duration: 1100,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver,
        }),
        Animated.timing(pulseAnim, {
          toValue: 1,
          duration: 1100,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver,
        }),
      ])
    );
    const haloLoop = Animated.loop(
      Animated.sequence([
        Animated.parallel([
          Animated.timing(rippleScale, {
            toValue: 2.45,
            duration: 1450,
            easing: Easing.out(Easing.cubic),
            useNativeDriver,
          }),
          Animated.sequence([
            Animated.timing(rippleOpacity, {
              toValue: 0.48,
              duration: 240,
              useNativeDriver,
            }),
            Animated.timing(rippleOpacity, {
              toValue: 0,
              duration: 1210,
              easing: Easing.out(Easing.quad),
              useNativeDriver,
            }),
          ]),
        ]),
        Animated.delay(750),
        Animated.parallel([
          Animated.timing(rippleScale, { toValue: 1, duration: 0, useNativeDriver }),
          Animated.timing(rippleOpacity, { toValue: 0, duration: 0, useNativeDriver }),
        ]),
      ])
    );
    dotLoop.start();
    haloLoop.start();
    return () => {
      dotLoop.stop();
      haloLoop.stop();
    };
  }, [badge.pulse, pulseAnim, reduceMotion, rippleOpacity, rippleScale, useNativeDriver]);

  const toneColor =
    badge.tone === 'fast'
      ? isDark
        ? '#4CE0A8'
        : '#178F64'
      : badge.tone === 'good'
        ? isDark
          ? '#6AD0A6'
          : '#257B5D'
        : badge.tone === 'slow'
          ? isDark
            ? '#F5B85B'
            : '#C97B1C'
          : badge.tone === 'offline'
            ? isDark
              ? '#FF8A7A'
              : '#B83C2E'
            : isDark
              ? '#9AA8A2'
              : '#6A7771';

  const pillBg =
    badge.tone === 'offline'
      ? isDark
        ? 'rgba(255, 118, 102, 0.14)'
        : 'rgba(184, 60, 46, 0.09)'
      : isDark
        ? 'rgba(255, 255, 255, 0.07)'
        : 'rgba(25, 74, 59, 0.06)';

  return (
    <Animated.View
      style={[
        motionStyles.latencyPill,
        {
          backgroundColor: pillBg,
          opacity: entryOpacity,
          transform: [{ scale: entryScale }],
        },
      ]}
    >
      {badge.tone === 'probing' ? (
        <ActivityIndicator size={10} color={toneColor} />
      ) : (
        <View style={motionStyles.latencyDotWrap}>
          {badge.pulse && !reduceMotion ? (
            <Animated.View
              pointerEvents="none"
              style={[
                motionStyles.latencyRipple,
                {
                  backgroundColor: toneColor,
                  opacity: rippleOpacity,
                  transform: [{ scale: rippleScale }],
                },
              ]}
            />
          ) : null}
          <Animated.View
            style={[
              motionStyles.latencyDot,
              { backgroundColor: toneColor, opacity: pulseAnim },
            ]}
          />
        </View>
      )}
      <Text
        style={[
          motionStyles.latencyPillText,
          { color: toneColor },
          Platform.OS === 'web'
            ? ({ fontVariantNumeric: 'tabular-nums' } as unknown as ViewStyle)
            : null,
        ]}
        numberOfLines={1}
      >
        {badge.label}
      </Text>
    </Animated.View>
  );
}

/**
 * 测速汇总条弹性展开容器
 */
export function AnimatedSummaryBanner({
  reduceMotion,
  style,
  children,
}: {
  reduceMotion: boolean;
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}) {
  const opacity = useRef(new Animated.Value(reduceMotion ? 1 : 0)).current;
  const translateY = useRef(new Animated.Value(reduceMotion ? 0 : -8)).current;
  const scale = useRef(new Animated.Value(reduceMotion ? 1 : 0.96)).current;
  const useNativeDriver = Platform.OS !== 'web';

  useEffect(() => {
    if (reduceMotion) return;
    const anim = Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration: 190,
        easing: Easing.out(Easing.cubic),
        useNativeDriver,
      }),
      Animated.spring(translateY, {
        toValue: 0,
        damping: 20,
        stiffness: 300,
        mass: 0.7,
        useNativeDriver,
      }),
      Animated.spring(scale, {
        toValue: 1,
        damping: 20,
        stiffness: 300,
        mass: 0.7,
        useNativeDriver,
      }),
    ]);
    anim.start();
    return () => anim.stop();
  }, [opacity, reduceMotion, scale, translateY, useNativeDriver]);

  return (
    <Animated.View
      style={[
        style,
        {
          opacity,
          transform: [{ translateY }, { scale }],
        },
      ]}
    >
      {children}
    </Animated.View>
  );
}

/**
 * 底部「一键测速优选」剧场级交互主按钮：
 * - 测速中：内部实时进度条平滑推进 + 柔和流光扫过 + 旋转图标 + 等宽计数（零抖动）
 * - 测速完成：短态弹性 ✓ 确认反馈（0.95s）再自然切回「重新测速」
 */
export function ProbeActionButton({
  probing,
  justCompleted,
  hasRunOnce,
  probedCount,
  totalCount,
  disabled,
  accentColor,
  solidTextColor,
  shadowStyle,
  reduceMotion,
  accessibilityLabel,
  onPress,
}: {
  probing: boolean;
  justCompleted: boolean;
  hasRunOnce: boolean;
  probedCount: number;
  totalCount: number;
  disabled: boolean;
  accentColor: string;
  solidTextColor: string;
  shadowStyle?: StyleProp<ViewStyle>;
  reduceMotion: boolean;
  accessibilityLabel: string;
  onPress: () => void;
}) {
  const useNativeDriver = Platform.OS !== 'web';
  const [btnWidth, setBtnWidth] = React.useState(0);
  const spinAnim = useRef(new Animated.Value(0)).current;
  const shimmerAnim = useRef(new Animated.Value(0)).current;
  const progressAnim = useRef(new Animated.Value(0)).current;
  const checkPopAnim = useRef(new Animated.Value(1)).current;

  // 旋转刷新图标
  useEffect(() => {
    if (!probing || reduceMotion) {
      spinAnim.stopAnimation();
      spinAnim.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.timing(spinAnim, {
        toValue: 1,
        duration: 820,
        easing: Easing.linear,
        useNativeDriver,
      })
    );
    loop.start();
    return () => loop.stop();
  }, [probing, reduceMotion, spinAnim, useNativeDriver]);

  // 测速中扫光高光条
  useEffect(() => {
    if (!probing || reduceMotion || btnWidth <= 0) {
      shimmerAnim.stopAnimation();
      shimmerAnim.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.timing(shimmerAnim, {
        toValue: 1,
        duration: 1350,
        easing: Easing.inOut(Easing.cubic),
        useNativeDriver,
      })
    );
    loop.start();
    return () => loop.stop();
  }, [btnWidth, probing, reduceMotion, shimmerAnim, useNativeDriver]);

  // 测速进度条推进（使用 scaleX 保持 GPU 合成零重排）
  useEffect(() => {
    if (!probing) {
      progressAnim.stopAnimation();
      progressAnim.setValue(0);
      return;
    }
    const ratio = totalCount > 0 ? Math.max(0.14, Math.min(1, probedCount / totalCount)) : 0.25;
    if (reduceMotion) {
      progressAnim.setValue(ratio);
      return;
    }
    Animated.timing(progressAnim, {
      toValue: ratio,
      duration: 240,
      easing: Easing.out(Easing.cubic),
      useNativeDriver,
    }).start();
  }, [probedCount, probing, progressAnim, reduceMotion, totalCount, useNativeDriver]);

  // 测速完成瞬间 ✓ 弹性确认
  useEffect(() => {
    if (!justCompleted || reduceMotion) {
      checkPopAnim.setValue(1);
      return;
    }
    checkPopAnim.setValue(0.65);
    Animated.spring(checkPopAnim, {
      toValue: 1,
      damping: 12,
      stiffness: 380,
      mass: 0.6,
      useNativeDriver,
    }).start();
  }, [checkPopAnim, justCompleted, reduceMotion, useNativeDriver]);

  const spinDeg = spinAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '360deg'],
  });
  const shimmerX = shimmerAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [-72, Math.max(180, btnWidth + 72)],
  });
  const progressTranslateX =
    btnWidth > 0
      ? progressAnim.interpolate({
          inputRange: [0, 1],
          outputRange: [-btnWidth, 0],
        })
      : 0;

  const label = probing
    ? totalCount > 1
      ? `实测线路 ${Math.min(probedCount, totalCount)}/${totalCount}`
      : '正在实测线路…'
    : justCompleted
      ? '测速完成'
      : hasRunOnce
        ? '重新测速优选'
        : '一键测速优选';

  return (
    <Pressable
      testID="source-switcher-probe-btn"
      onPress={onPress}
      disabled={disabled || probing}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onLayout={(e) => {
        const w = e.nativeEvent.layout.width;
        if (w > 0 && Math.abs(w - btnWidth) > 0.5) setBtnWidth(w);
      }}
      style={({ pressed }) => [
        motionStyles.primaryProbeBtn,
        { backgroundColor: accentColor },
        shadowStyle,
        disabled && !probing && { opacity: 0.55 },
        pressed && !probing && !disabled && { transform: [{ scale: 0.968 }], opacity: 0.92 },
      ]}
    >
      {/* 测速轨道底蒙版：让未完成区偏柔、已完成区从左向右灌满饱和主色 */}
      {probing ? <View pointerEvents="none" style={motionStyles.probeTrackDim} /> : null}

      {/* 实时测速主色进度填充层（从左向右平滑推进） */}
      {probing && btnWidth > 0 ? (
        <Animated.View
          pointerEvents="none"
          style={[
            motionStyles.probeFillLayer,
            {
              width: btnWidth,
              backgroundColor: accentColor,
              transform: [{ translateX: progressTranslateX }],
            },
          ]}
        />
      ) : null}

      {/* 流光扫掠层 */}
      {probing && !reduceMotion && btnWidth > 0 ? (
        <Animated.View
          pointerEvents="none"
          style={[
            motionStyles.probeShimmer,
            Platform.OS === 'web'
              ? ({
                  backgroundImage:
                    'linear-gradient(90deg, rgba(255,255,255,0) 0%, rgba(255,255,255,0.28) 50%, rgba(255,255,255,0) 100%)',
                } as unknown as ViewStyle)
              : { backgroundColor: 'rgba(255, 255, 255, 0.20)' },
            {
              transform: [{ translateX: shimmerX }, { skewX: '-20deg' }],
            },
          ]}
        />
      ) : null}

      <View style={motionStyles.probeContentRow}>
        {probing ? (
          <Animated.View style={{ transform: [{ rotate: spinDeg }] }}>
            <RefreshIcon size={14} color={solidTextColor} strokeWidth={2.2} />
          </Animated.View>
        ) : justCompleted ? (
          <Animated.View style={{ transform: [{ scale: checkPopAnim }] }}>
            <CheckIcon size={14} color={solidTextColor} strokeWidth={2.8} />
          </Animated.View>
        ) : (
          <BoltIcon size={13} color={solidTextColor} />
        )}
        <Text
          numberOfLines={1}
          style={[
            motionStyles.primaryProbeBtnText,
            { color: solidTextColor },
            Platform.OS === 'web'
              ? ({ fontVariantNumeric: 'tabular-nums' } as unknown as ViewStyle)
              : null,
          ]}
        >
          {label}
        </Text>
      </View>
    </Pressable>
  );
}

const motionStyles = StyleSheet.create({
  activeSpineBar: {
    position: 'absolute',
    left: 0,
    top: 11,
    bottom: 11,
    width: 3.5,
    borderTopRightRadius: 999,
    borderBottomRightRadius: 999,
  },
  monogramBadge: {
    width: 36,
    height: 36,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  monogramText: {
    fontSize: 14,
    fontWeight: '800',
  },
  latencyPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  latencyDotWrap: {
    width: 8,
    height: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  latencyRipple: {
    position: 'absolute',
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  latencyDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  latencyPillText: {
    fontSize: 10.5,
    fontWeight: '700',
    lineHeight: 14,
  },
  primaryProbeBtn: {
    flex: 3,
    minHeight: 44,
    borderRadius: 999,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
  },
  probeTrackDim: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    backgroundColor: 'rgba(255, 255, 255, 0.28)',
  },
  probeFillLayer: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
  },
  probeShimmer: {
    position: 'absolute',
    left: 0,
    top: -6,
    bottom: -6,
    width: 64,
  },
  probeContentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    zIndex: 1,
  },
  primaryProbeBtnText: {
    fontSize: 13.5,
    fontWeight: '700',
  },
});
