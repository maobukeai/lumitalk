import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Platform,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { useReduceMotion } from '../ScreenShell';
import {
  SPEED_BOOST_TIERS,
  formatSpeedMicroLabel,
  resolveSpeedVisualProfile,
  type SpeedVisualProfile,
  type SpeedVisualTier,
} from './videoPlaybackTuning';

export {
  SPEED_BOOST_TIERS,
  formatSpeedMicroLabel,
  resolveSpeedVisualProfile,
  type SpeedVisualProfile,
  type SpeedVisualTier,
};

const SPEED_BADGE_STYLE_ID = 'lt-video-speed-micro-badge-css';

const SPEED_BADGE_WEB_CSS = `
@keyframes ltSpeedChevWave {
  0%, 100% { opacity: 0.24; transform: translate3d(-1.5px, 0, 0); }
  48% { opacity: 1; transform: translate3d(2px, 0, 0); }
}
@keyframes ltSpeedNumPop {
  0% { transform: scale(0.78); }
  58% { transform: scale(1.16); }
  100% { transform: scale(1); }
}
@keyframes ltSpeedSheen {
  0% { transform: translateX(-140%) skewX(-20deg); opacity: 0; }
  42% { opacity: 0.36; }
  100% { transform: translateX(260%) skewX(-20deg); opacity: 0; }
}
@keyframes ltSpeedDotGrow {
  0% { transform: scaleX(0.65); opacity: 0.72; }
  100% { transform: scaleX(1); opacity: 1; }
}
[data-lt-speed-chev] {
  animation-name: ltSpeedChevWave;
  animation-timing-function: ease-in-out;
  animation-iteration-count: infinite;
}
[data-lt-speed-num="pop"] {
  animation: ltSpeedNumPop 0.24s cubic-bezier(0.22, 1.38, 0.36, 1) both;
}
[data-lt-speed-sheen="1"] {
  animation-name: ltSpeedSheen;
  animation-timing-function: ease-in-out;
  animation-iteration-count: infinite;
}
[data-lt-speed-dot="active"] {
  animation: ltSpeedDotGrow 0.20s cubic-bezier(0.22, 1.28, 0.36, 1) both;
}
@media (prefers-reduced-motion: reduce) {
  [data-lt-speed-chev],
  [data-lt-speed-num="pop"],
  [data-lt-speed-sheen="1"],
  [data-lt-speed-dot="active"] {
    animation: none !important;
  }
}
`;

function ensureSpeedBadgeWebCss(): void {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return;
  let el = document.getElementById(SPEED_BADGE_STYLE_ID) as HTMLStyleElement | null;
  if (!el) {
    el = document.createElement('style');
    el.id = SPEED_BADGE_STYLE_ID;
    document.head.appendChild(el);
  }
  if (el.textContent !== SPEED_BADGE_WEB_CSS) {
    el.textContent = SPEED_BADGE_WEB_CSS;
  }
}

export interface VideoSpeedMicroBadgeProps {
  /** 当前展示的倍速值，传 null 时退场 */
  rate: number | null;
  /** 距离画面顶部的安全偏移（px） */
  top?: number;
  /** 长按左右滑切档模式时展示超紧凑 3 颗微档点（1.5× / 2.0× / 3.0×） */
  showTierDots?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

function FlowingSpeedChevrons({
  color,
  cycleMs,
  reduceMotion,
}: {
  color: string;
  cycleMs: number;
  reduceMotion: boolean;
}): React.JSX.Element {
  const chevAnims = useRef([
    new Animated.Value(0.35),
    new Animated.Value(0.65),
    new Animated.Value(0.95),
  ]).current;

  useEffect(() => {
    if (Platform.OS === 'web' || reduceMotion || cycleMs <= 0) {
      chevAnims.forEach((v, idx) => v.setValue(0.55 + idx * 0.2));
      return;
    }
    const half = Math.max(180, Math.round(cycleMs / 2));
    const stepDelay = Math.round(cycleMs * 0.16);
    const loops = chevAnims.map((anim, idx) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(idx * stepDelay),
          Animated.timing(anim, {
            toValue: 1,
            duration: half,
            easing: Easing.inOut(Easing.sin),
            useNativeDriver: true,
          }),
          Animated.timing(anim, {
            toValue: 0.24,
            duration: half,
            easing: Easing.inOut(Easing.sin),
            useNativeDriver: true,
          }),
        ])
      )
    );
    loops.forEach((loop) => loop.start());
    return () => loops.forEach((loop) => loop.stop());
  }, [chevAnims, cycleMs, reduceMotion]);

  const stepDelayMs = Math.round(cycleMs * 0.16);

  return (
    <View style={styles.chevRow}>
      {[0, 1, 2].map((idx) => {
        const glyph = (
          <Svg width={9} height={11} viewBox="0 0 10 12" fill="none">
            <Path
              d="M3 2L7.5 6L3 10"
              stroke={color}
              strokeWidth={2.2}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </Svg>
        );
        if (Platform.OS === 'web') {
          return (
            <View
              key={idx}
              style={[
                idx > 0 && styles.chevOverlap,
                !reduceMotion && cycleMs > 0
                  ? ({
                      animationDuration: `${cycleMs}ms`,
                      animationDelay: `${idx * stepDelayMs}ms`,
                    } as unknown as ViewStyle)
                  : null,
              ]}
              {...(!reduceMotion && cycleMs > 0
                ? ({ dataSet: { ltSpeedChev: String(idx + 1) } } as Record<string, unknown>)
                : {})}
            >
              {glyph}
            </View>
          );
        }
        return (
          <Animated.View
            key={idx}
            style={[
              idx > 0 && styles.chevOverlap,
              {
                opacity: chevAnims[idx],
                transform: [
                  {
                    translateX: chevAnims[idx]!.interpolate({
                      inputRange: [0.24, 1],
                      outputRange: [-1.2, 1.6],
                    }),
                  },
                ],
              },
            ]}
          >
            {glyph}
          </Animated.View>
        );
      })}
    </View>
  );
}

/**
 * 方案 A · 极简烟透流动倍速微标（全播放器统一使用：短剧 + 影视长按/点选/键盘切速）
 *
 * 特点：
 * - 超薄半透明深烟磨砂胶囊，体积仅为旧版实心橘底提示的 1/3，贴顶边几乎零遮挡；
 * - 3 枚快进箭头流速随倍速动态加快（1.5× / 2.0× / 3.0×），切档瞬间数字弹跳并微亮边框；
 * - 全端兼容（Web GPU CSS + 原生 Animated.loop），完整遵守降低动态效果设置。
 */
export function VideoSpeedMicroBadge({
  rate,
  top = 12,
  showTierDots = false,
  style,
  testID,
}: VideoSpeedMicroBadgeProps): React.JSX.Element | null {
  const reduceMotion = useReduceMotion();
  const entryOpacity = useRef(new Animated.Value(0)).current;
  const entryScale = useRef(new Animated.Value(0.88)).current;
  const numPopScale = useRef(new Animated.Value(1)).current;
  const prevRateRef = useRef<number | null>(null);

  const [last, setLast] = useState<{ rate: number; top: number; showTierDots: boolean } | null>(null);
  const visible = rate !== null;

  useEffect(() => {
    ensureSpeedBadgeWebCss();
  }, []);

  // 退场时沿用松手前的位置与档位，避免从长按样式跳回普通倍速提示。
  useEffect(() => {
    if (rate !== null) setLast({ rate, top, showTierDots });
  }, [rate, top, showTierDots]);

  useEffect(() => {
    if (reduceMotion) {
      entryOpacity.setValue(visible ? 1 : 0);
      entryScale.setValue(1);
      if (!visible) setLast(null);
      return;
    }
    if (!visible && prevRateRef.current === null) return;
    const config = { useNativeDriver: Platform.OS !== 'web', isInteraction: false };
    const anim = Animated.parallel([
      Animated.timing(entryOpacity, {
        ...config, toValue: visible ? 1 : 0, duration: visible ? 125 : 105,
        easing: Easing.out(Easing.cubic),
      }),
      visible
        ? Animated.spring(entryScale, { ...config, toValue: 1, tension: 320, friction: 18 })
        : Animated.timing(entryScale, {
            ...config, toValue: 0.9, duration: 105, easing: Easing.in(Easing.quad),
          }),
    ]);
    anim.start(({ finished }) => {
      if (finished && !visible) setLast(null);
    });
    return () => anim.stop();
  }, [visible, reduceMotion, entryOpacity, entryScale]);

  useEffect(() => {
    const prev = prevRateRef.current;
    prevRateRef.current = rate;
    if (Platform.OS === 'web') return;
    numPopScale.setValue(1);
    if (reduceMotion || prev === null || rate === null || Math.abs(prev - rate) < 0.01) return;
    numPopScale.setValue(0.86);
    const pop = Animated.spring(numPopScale, {
      toValue: 1, tension: 340, friction: 14, useNativeDriver: true, isInteraction: false,
    });
    pop.start();
    return () => pop.stop();
  }, [rate, reduceMotion, numPopScale]);

  const displayed = visible ? { rate, top, showTierDots } : reduceMotion ? null : last;
  const shownRate = displayed?.rate;
  const profile = useMemo(() => resolveSpeedVisualProfile(shownRate ?? 1), [shownRate]);

  if (!displayed) return null;

  const rateLabel = formatSpeedMicroLabel(displayed.rate);
  const sheenDurationMs = profile.cycleMs > 0 ? Math.round(profile.cycleMs * 2.4) : 0;

  return (
    <Animated.View
      pointerEvents="none"
      testID={visible ? testID : undefined}
      accessibilityElementsHidden={!visible}
      importantForAccessibility={visible ? 'auto' : 'no-hide-descendants'}
      accessibilityLiveRegion="polite"
      accessibilityLabel={`当前倍速 ${rateLabel}`}
      style={[
        styles.pill,
        {
          top: displayed.top,
          borderColor: profile.rimGlow,
          opacity: entryOpacity,
          transform: [{ scale: entryScale }],
        },
        Platform.OS === 'web'
          ? ({
              backdropFilter: 'blur(14px) saturate(145%)',
              WebkitBackdropFilter: 'blur(14px) saturate(145%)',
              boxShadow: `0 4px 16px rgba(0, 0, 0, 0.24), inset 0 0.5px 0 rgba(255, 255, 255, 0.18)`,
            } as unknown as ViewStyle)
          : null,
        style,
      ]}
      {...(Platform.OS === 'web'
        ? ({
            dataSet: {
              ltSpeedMicro: '1',
              ltSpeedTier: profile.tier,
            },
          } as Record<string, unknown>)
        : {})}
    >
      {/* 极轻速度流光扫过层 */}
      {Platform.OS === 'web' && !reduceMotion && profile.showChevrons ? (
        <View
          pointerEvents="none"
          style={[
            styles.sheen,
            {
              animationDuration: `${sheenDurationMs}ms`,
              backgroundImage:
                'linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.26), transparent)',
            } as unknown as ViewStyle,
          ]}
          {...({ dataSet: { ltSpeedSheen: '1' } } as Record<string, unknown>)}
        />
      ) : null}

      <View style={styles.row}>
        {profile.showChevrons ? (
          <FlowingSpeedChevrons
            color={profile.accent}
            cycleMs={profile.cycleMs}
            reduceMotion={reduceMotion}
          />
        ) : (
          <View style={[styles.calmDot, { backgroundColor: profile.accent }]} />
        )}

        <Animated.Text
          key={`rate-${rateLabel}`}
          style={[
            styles.rateText,
            { color: '#FFFFFF' },
            Platform.OS !== 'web' ? { transform: [{ scale: numPopScale }] } : null,
          ]}
          {...(Platform.OS === 'web' && !reduceMotion
            ? ({ dataSet: { ltSpeedNum: 'pop' } } as Record<string, unknown>)
            : {})}
        >
          {rateLabel}
        </Animated.Text>

        {displayed.showTierDots ? (
          <View style={styles.tierDotsRow}>
            {SPEED_BOOST_TIERS.map((tier) => {
              const active = Math.abs(displayed.rate - tier) < 0.05;
              return (
                <View
                  key={tier}
                  style={[
                    styles.tierDot,
                    active && [styles.tierDotActive, { backgroundColor: profile.accent }],
                  ]}
                  {...(Platform.OS === 'web' && active && !reduceMotion
                    ? ({ dataSet: { ltSpeedDot: 'active' } } as Record<string, unknown>)
                    : {})}
                />
              );
            })}
          </View>
        ) : null}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  pill: {
    position: 'absolute',
    alignSelf: 'center',
    minHeight: 26,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: 'rgba(12, 16, 15, 0.44)',
    borderWidth: 0.75,
    borderColor: 'rgba(255, 255, 255, 0.16)',
    overflow: 'hidden',
    zIndex: 32,
  },
  sheen: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    width: '44%',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    zIndex: 1,
  },
  chevRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  chevOverlap: {
    marginLeft: -4.5,
  },
  calmDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
    marginRight: 1,
  },
  rateText: {
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.25,
    fontVariant: ['tabular-nums'],
    textShadowColor: 'rgba(0, 0, 0, 0.45)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  tierDotsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    marginLeft: 2,
    paddingLeft: 5,
    borderLeftWidth: 0.75,
    borderLeftColor: 'rgba(255, 255, 255, 0.16)',
  },
  tierDot: {
    width: 4,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255, 255, 255, 0.34)',
  },
  tierDotActive: {
    width: 11,
    height: 4,
    borderRadius: 2,
  },
});
