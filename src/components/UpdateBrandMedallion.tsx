import React, { memo, useEffect, useMemo, useRef } from 'react';
import { Animated, Easing, Platform, StyleSheet, View, type ViewStyle } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import type { UiPreset } from '../domain/types';
import * as irisLayers from './launch/markLayers.generated';
import { alternateLayers } from './launch/alternateLayers.generated';
import {
  resolveUpdateBrandStyle,
  type UpdateMedallionMode,
} from './appUpdateModalLogic';

const UPDATE_MEDALLION_CSS_ID = 'lt-update-brand-medallion-css-v1';

function ensureUpdateMedallionWebCss(): void {
  if (Platform.OS !== 'web') return;
  const doc = (globalThis as { document?: Document }).document;
  if (!doc?.head || doc.getElementById(UPDATE_MEDALLION_CSS_ID)) return;
  const el = doc.createElement('style');
  el.id = UPDATE_MEDALLION_CSS_ID;
  el.textContent = `
@keyframes ltUpdFloatIdle {
  0%, 100% { transform: translate3d(0, 0, 0) scale(1); }
  50% { transform: translate3d(0, -2.6px, 0) scale(1.028); }
}
@keyframes ltUpdFloatBusy {
  0%, 100% { transform: translate3d(0, 0.5px, 0) scale(0.99); }
  50% { transform: translate3d(0, -3.5px, 0) scale(1.045); }
}
@keyframes ltUpdRaysPulse {
  0%, 100% { opacity: 0.72; transform: translate3d(0, 0.6px, 0) scale(0.96); }
  50% { opacity: 1; transform: translate3d(0, -0.8px, 0) scale(1.05); }
}
@keyframes ltUpdSparkTwinkle {
  0%, 100% { opacity: 0.72; transform: scale(0.86) rotate(-8deg); }
  50% { opacity: 1; transform: scale(1.12) rotate(10deg); }
}
@keyframes ltUpdEyeBlink {
  0%, 84%, 92%, 100% { transform: scaleY(1); }
  88% { transform: scaleY(0.14); }
}
@keyframes ltUpdPageLeft {
  0%, 100% { transform: rotate(0deg); }
  50% { transform: rotate(2.6deg); }
}
@keyframes ltUpdPageRight {
  0%, 100% { transform: rotate(0deg); }
  50% { transform: rotate(-2.6deg); }
}
@keyframes ltUpdRingPulse {
  0% { transform: scale(0.9); opacity: 0.56; }
  70% { opacity: 0.16; }
  100% { transform: scale(1.36); opacity: 0; }
}
@keyframes ltUpdMedallionSheen {
  0%, 60% { transform: translateX(-165%) skewX(-20deg); opacity: 0; }
  74% { opacity: 0.54; }
  100% { transform: translateX(215%) skewX(-20deg); opacity: 0; }
}
@keyframes ltUpdReadyPop {
  0% { transform: scale(0.84); }
  58% { transform: scale(1.09); }
  100% { transform: scale(1); }
}
@keyframes ltUpdSpinBadge {
  0% { transform: rotate(0deg); }
  100% { transform: rotate(360deg); }
}

[data-upd-float="idle"] {
  animation: ltUpdFloatIdle 3.2s ease-in-out infinite;
  will-change: transform;
}
[data-upd-float="downloading"] {
  animation: ltUpdFloatBusy 1.35s ease-in-out infinite;
  will-change: transform;
}
[data-upd-float="ready"] {
  animation: ltUpdReadyPop 0.42s cubic-bezier(0.22, 1.38, 0.36, 1) both;
}
[data-upd-rays="idle"] {
  transform-origin: center;
  animation: ltUpdRaysPulse 2.8s ease-in-out infinite;
}
[data-upd-rays="downloading"] {
  transform-origin: center;
  animation: ltUpdRaysPulse 1.15s ease-in-out infinite;
}
[data-upd-spark="idle"] {
  transform-origin: 77% 17%;
  animation: ltUpdSparkTwinkle 2.6s ease-in-out infinite;
}
[data-upd-spark="downloading"] {
  transform-origin: 77% 17%;
  animation: ltUpdSparkTwinkle 1.05s ease-in-out infinite;
}
[data-upd-eyes="1"] {
  animation: ltUpdEyeBlink 4.6s ease-in-out infinite;
}
[data-upd-page="left-idle"] {
  transform-origin: 50% 78%;
  animation: ltUpdPageLeft 3.4s ease-in-out infinite;
}
[data-upd-page="right-idle"] {
  transform-origin: 50% 78%;
  animation: ltUpdPageRight 3.4s ease-in-out infinite;
}
[data-upd-page="left-downloading"] {
  transform-origin: 50% 78%;
  animation: ltUpdPageLeft 1.25s ease-in-out infinite;
}
[data-upd-page="right-downloading"] {
  transform-origin: 50% 78%;
  animation: ltUpdPageRight 1.25s ease-in-out infinite;
}
[data-upd-ring="idle"] {
  animation: ltUpdRingPulse 2.6s cubic-bezier(0.22, 0.72, 0.28, 1) infinite;
  will-change: transform, opacity;
}
[data-upd-ring="downloading-1"] {
  animation: ltUpdRingPulse 1.35s cubic-bezier(0.22, 0.72, 0.28, 1) infinite;
  will-change: transform, opacity;
}
[data-upd-ring="downloading-2"] {
  animation: ltUpdRingPulse 1.35s cubic-bezier(0.22, 0.72, 0.28, 1) 0.68s infinite;
  will-change: transform, opacity;
}
[data-upd-ring="ready"] {
  animation: ltUpdRingPulse 2.1s cubic-bezier(0.22, 0.72, 0.28, 1) infinite;
  will-change: transform, opacity;
}
[data-upd-sheen="1"] {
  animation: ltUpdMedallionSheen 5.2s ease-in-out infinite;
  will-change: transform, opacity;
}
[data-upd-badge-pop="1"] {
  animation: ltUpdReadyPop 0.34s cubic-bezier(0.22, 1.36, 0.36, 1) both;
}
[data-upd-spin="1"] {
  animation: ltUpdSpinBadge 0.9s linear infinite;
}

@media (prefers-reduced-motion: reduce) {
  [data-upd-float],
  [data-upd-rays],
  [data-upd-spark],
  [data-upd-eyes],
  [data-upd-page],
  [data-upd-ring],
  [data-upd-sheen],
  [data-upd-badge-pop],
  [data-upd-spin] {
    animation: none !important;
  }
}
`;
  doc.head.appendChild(el);
}

export interface UpdateBrandMedallionProps {
  /** 当前生效的内置品牌图标（由 useAppTheme().icon 实时提供，支持全部 6 套图标） */
  icon: UiPreset;
  isDark: boolean;
  mode: UpdateMedallionMode;
  reduceMotion: boolean;
  size?: number;
  testID?: string;
}

/**
 * 更新弹窗专属「活体品牌图标勋章」：
 * - 实时读取用户设置的 6 套内置图标（星光翻页 / 书页朝阳 / 薄荷新叶 / 晴空书页 / 晚霞流光 / 星夜之书）；
 * - 直接驱动分层矢量图层实现太阳浮动、射线呼吸、星芒闪烁、灵动眨眼、书页微摇与外圈脉冲光环；
 * - Web 走 GPU CSS 关键帧，Android / iOS 走原生驱动 Animated，零卡顿并尊重系统减少动态效果。
 */
export const UpdateBrandMedallion = memo(function UpdateBrandMedallion({
  icon,
  isDark,
  mode,
  reduceMotion,
  size = 54,
  testID,
}: UpdateBrandMedallionProps): React.JSX.Element {
  useEffect(() => {
    ensureUpdateMedallionWebCss();
  }, []);

  const brandStyle = useMemo(
    () => resolveUpdateBrandStyle(icon, isDark),
    [icon, isDark]
  );

  const layers =
    brandStyle.icon === 'iris'
      ? irisLayers
      : alternateLayers[brandStyle.icon];
  const { SunRays, Spark, Sun, Eyes, LeftPage, RightPage } = layers;

  const isWeb = Platform.OS === 'web';
  const animate = !reduceMotion;
  const corner = Math.round(size * 0.31);
  const artSize = Math.round(size * 0.72);
  const eyesOriginY = `${((brandStyle.eyeY * 100) / 256).toFixed(2)}%`;

  // 原生端驱动（iOS / Android）
  const nativeFloat = useRef(new Animated.Value(0)).current;
  const nativeRing = useRef(new Animated.Value(0)).current;
  const nativeBlink = useRef(new Animated.Value(1)).current;
  const nativeReadyScale = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (isWeb || !animate) {
      nativeFloat.stopAnimation();
      nativeRing.stopAnimation();
      nativeBlink.stopAnimation();
      nativeFloat.setValue(0);
      nativeRing.setValue(0);
      nativeBlink.setValue(1);
      return;
    }

    const floatDur = mode === 'downloading' ? 680 : 1550;
    const ringDur = mode === 'downloading' ? 1350 : 2500;

    const floatLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(nativeFloat, {
          toValue: 1,
          duration: floatDur,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
        Animated.timing(nativeFloat, {
          toValue: 0,
          duration: floatDur,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
      ])
    );

    const ringLoop = Animated.loop(
      Animated.timing(nativeRing, {
        toValue: 1,
        duration: ringDur,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      })
    );

    const blinkLoop = Animated.loop(
      Animated.sequence([
        Animated.delay(3800),
        Animated.timing(nativeBlink, {
          toValue: 0.14,
          duration: 110,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(nativeBlink, {
          toValue: 1,
          duration: 130,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.delay(500),
      ])
    );

    floatLoop.start();
    ringLoop.start();
    blinkLoop.start();
    return () => {
      floatLoop.stop();
      ringLoop.stop();
      blinkLoop.stop();
    };
  }, [animate, isWeb, mode, nativeBlink, nativeFloat, nativeRing]);

  useEffect(() => {
    if (isWeb || !animate || mode !== 'ready') {
      nativeReadyScale.setValue(1);
      return;
    }
    nativeReadyScale.setValue(0.84);
    Animated.spring(nativeReadyScale, {
      toValue: 1,
      damping: 12,
      stiffness: 340,
      mass: 0.65,
      useNativeDriver: true,
    }).start();
  }, [animate, isWeb, mode, nativeReadyScale]);

  const activeRingBorder =
    mode === 'ready'
      ? brandStyle.readyColor
      : mode === 'error'
        ? isDark
          ? '#FF9A85'
          : '#C84B31'
        : brandStyle.ringColor;

  const isBusy = mode === 'downloading';
  const floatKey = !animate
    ? undefined
    : mode === 'ready'
      ? 'ready'
      : isBusy
        ? 'downloading'
        : 'idle';
  const raysKey = !animate ? undefined : isBusy ? 'downloading' : 'idle';
  const pageLeftKey = !animate ? undefined : isBusy ? 'left-downloading' : 'left-idle';
  const pageRightKey = !animate ? undefined : isBusy ? 'right-downloading' : 'right-idle';

  const webGlassShadow: ViewStyle | null = isWeb
    ? ({
        boxShadow: isDark
          ? `0 8px 22px ${brandStyle.glowColor}, inset 0 1px 0 rgba(255, 255, 255, 0.20)`
          : `0 8px 20px ${brandStyle.glowColor}, inset 0 1px 0 rgba(255, 255, 255, 0.88)`,
      } as unknown as ViewStyle)
    : null;

  return (
    <View
      testID={testID}
      accessibilityRole="image"
      accessibilityLabel={`晴语图标：${brandStyle.iconName}`}
      {...(isWeb
        ? ({ dataSet: { updateIcon: brandStyle.icon, updateMode: mode } } as Record<string, unknown>)
        : {})}
      style={[styles.frame, { width: size, height: size }]}
    >
      {/* 外圈同心呼吸 / 脉冲光环 */}
      {animate ? (
        isWeb ? (
          <>
            <View
              pointerEvents="none"
              {...({
                dataSet: {
                  updRing:
                    isBusy ? 'downloading-1' : mode === 'ready' ? 'ready' : 'idle',
                },
              } as Record<string, unknown>)}
              style={[
                styles.ring,
                {
                  borderRadius: corner + 3,
                  borderColor: activeRingBorder,
                },
              ]}
            />
            {isBusy ? (
              <View
                pointerEvents="none"
                {...({ dataSet: { updRing: 'downloading-2' } } as Record<string, unknown>)}
                style={[
                  styles.ring,
                  {
                    borderRadius: corner + 3,
                    borderColor: brandStyle.primaryAccent,
                  },
                ]}
              />
            ) : null}
          </>
        ) : (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.ring,
              {
                borderRadius: corner + 3,
                borderColor: activeRingBorder,
                opacity: nativeRing.interpolate({
                  inputRange: [0, 0.7, 1],
                  outputRange: [0.55, 0.16, 0],
                }),
                transform: [
                  {
                    scale: nativeRing.interpolate({
                      inputRange: [0, 1],
                      outputRange: [0.9, 1.34],
                    }),
                  },
                ],
              },
            ]}
          />
        )
      ) : null}

      {/* 冰玻圆角勋章主体 */}
      <View
        style={[
          styles.body,
          {
            width: size,
            height: size,
            borderRadius: corner,
            backgroundColor: brandStyle.medallionBg,
            borderColor:
              mode === 'ready' ? brandStyle.readyColor : brandStyle.medallionBorder,
          },
          webGlassShadow,
        ]}
      >
        {/* 定时斜向镜面流光 */}
        {isWeb && animate ? (
          <View
            pointerEvents="none"
            {...({ dataSet: { updSheen: '1' } } as Record<string, unknown>)}
            style={[
              styles.sheen,
              {
                backgroundImage: isDark
                  ? 'linear-gradient(90deg, transparent, rgba(255,255,255,0.18), transparent)'
                  : 'linear-gradient(90deg, transparent, rgba(255,255,255,0.72), transparent)',
              } as unknown as ViewStyle,
            ]}
          />
        ) : null}

        {/* 6 套内置真实品牌图标分层矢量舞台 */}
        {isWeb ? (
          <View
            pointerEvents="none"
            {...(floatKey
              ? ({ dataSet: { updFloat: floatKey } } as Record<string, unknown>)
              : {})}
            style={{ width: artSize, height: artSize, position: 'relative' }}
          >
            <View
              style={StyleSheet.absoluteFill}
              {...(raysKey ? ({ dataSet: { updRays: raysKey } } as Record<string, unknown>) : {})}
            >
              <SunRays />
            </View>
            {brandStyle.hasSpark ? (
              <View
                style={StyleSheet.absoluteFill}
                {...(raysKey ? ({ dataSet: { updSpark: raysKey } } as Record<string, unknown>) : {})}
              >
                <Spark />
              </View>
            ) : null}
            <View style={StyleSheet.absoluteFill}>
              <Sun />
            </View>
            <View
              {...(animate ? ({ dataSet: { updEyes: '1' } } as Record<string, unknown>) : {})}
              style={[
                StyleSheet.absoluteFill,
                { transformOrigin: `50% ${eyesOriginY}` } as unknown as ViewStyle,
              ]}
            >
              <Eyes />
            </View>
            <View
              style={StyleSheet.absoluteFill}
              {...(pageRightKey
                ? ({ dataSet: { updPage: pageRightKey } } as Record<string, unknown>)
                : {})}
            >
              <RightPage />
            </View>
            <View
              style={StyleSheet.absoluteFill}
              {...(pageLeftKey
                ? ({ dataSet: { updPage: pageLeftKey } } as Record<string, unknown>)
                : {})}
            >
              <LeftPage />
            </View>
          </View>
        ) : (
          <Animated.View
            pointerEvents="none"
            style={{
              width: artSize,
              height: artSize,
              position: 'relative',
              transform: [
                {
                  translateY: nativeFloat.interpolate({
                    inputRange: [0, 1],
                    outputRange: [0, isBusy ? -3.2 : -2.2],
                  }),
                },
                { scale: mode === 'ready' ? nativeReadyScale : 1 },
              ],
            }}
          >
            <Animated.View
              style={[
                StyleSheet.absoluteFill,
                {
                  opacity: nativeFloat.interpolate({
                    inputRange: [0, 1],
                    outputRange: [0.74, 1],
                  }),
                },
              ]}
            >
              <SunRays />
            </Animated.View>
            {brandStyle.hasSpark ? (
              <Animated.View
                style={[
                  StyleSheet.absoluteFill,
                  {
                    opacity: nativeFloat.interpolate({
                      inputRange: [0, 1],
                      outputRange: [0.72, 1],
                    }),
                    transform: [
                      {
                        scale: nativeFloat.interpolate({
                          inputRange: [0, 1],
                          outputRange: [0.92, 1.08],
                        }),
                      },
                    ],
                  },
                ]}
              >
                <Spark />
              </Animated.View>
            ) : null}
            <View style={StyleSheet.absoluteFill}>
              <Sun />
            </View>
            <Animated.View
              style={[
                StyleSheet.absoluteFill,
                { transform: [{ scaleY: nativeBlink }] },
              ]}
            >
              <Eyes />
            </Animated.View>
            <Animated.View
              style={[
                StyleSheet.absoluteFill,
                {
                  transform: [
                    {
                      rotate: nativeFloat.interpolate({
                        inputRange: [0, 1],
                        outputRange: ['0deg', '-2.4deg'],
                      }),
                    },
                  ],
                },
              ]}
            >
              <RightPage />
            </Animated.View>
            <Animated.View
              style={[
                StyleSheet.absoluteFill,
                {
                  transform: [
                    {
                      rotate: nativeFloat.interpolate({
                        inputRange: [0, 1],
                        outputRange: ['0deg', '2.4deg'],
                      }),
                    },
                  ],
                },
              ]}
            >
              <LeftPage />
            </Animated.View>
          </Animated.View>
        )}
      </View>

      {/* 右下角状态微角标（校验通过 / 下载中 / 警示） */}
      {mode === 'ready' ? (
        <View
          testID="update-medallion-ready-badge"
          pointerEvents="none"
          {...(isWeb && animate
            ? ({ dataSet: { updBadgePop: '1' } } as Record<string, unknown>)
            : {})}
          style={[
            styles.cornerBadge,
            {
              backgroundColor: brandStyle.primaryAccent,
              borderColor: isDark ? '#14171F' : '#FFFFFF',
            },
          ]}
        >
          <Svg width={10} height={10} viewBox="0 0 24 24" fill="none">
            <Path
              d="M5 12.5 10 17.5 19.5 7.5"
              stroke={isDark ? '#081510' : '#FFFFFF'}
              strokeWidth={3.2}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </Svg>
        </View>
      ) : mode === 'error' ? (
        <View
          pointerEvents="none"
          style={[
            styles.cornerBadge,
            {
              backgroundColor: isDark ? '#FF8A4C' : '#C84B31',
              borderColor: isDark ? '#14171F' : '#FFFFFF',
            },
          ]}
        >
          <Svg width={10} height={10} viewBox="0 0 24 24" fill="none">
            <Path
              d="M12 7v6m0 4h.01"
              stroke="#FFFFFF"
              strokeWidth={3}
              strokeLinecap="round"
            />
          </Svg>
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  frame: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  ring: {
    position: 'absolute',
    top: -1,
    right: -1,
    bottom: -1,
    left: -1,
    borderWidth: 1.5,
  },
  body: {
    position: 'relative',
    overflow: 'hidden',
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheen: {
    position: 'absolute',
    top: -8,
    bottom: -8,
    left: 0,
    width: '54%',
  },
  cornerBadge: {
    position: 'absolute',
    right: -3,
    bottom: -3,
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
