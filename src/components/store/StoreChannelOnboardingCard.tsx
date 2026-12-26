import React, { useEffect, useMemo, useRef } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import {
  formatSourceProbePill,
  type SmartRecommendedPreset,
  type SourceSpeedTone,
} from '../../application/sourceRecommendationEngine';
import type { CuratedSourcePreset } from '../../content/curatedBookSources';
import { radius, resolveTouchHitSlop } from '../../theme/tokens';
import { ChevronIcon, PlusIcon, RefreshIcon } from '../Icons';
import { useReduceMotion, useResponsiveLayout } from '../ScreenShell';
import { useAppTheme } from '../useAppTheme';
import {
  buildOnboardingPresetDisplay,
  getOnboardingChannelCopy,
  type OnboardingChannelKind,
  type OnboardingIconKind,
} from './storeOnboardingLogic';

export interface StoreChannelOnboardingCardProps {
  channel: OnboardingChannelKind;
  recommendations: readonly SmartRecommendedPreset[];
  probing?: boolean;
  probedCount?: number;
  totalCandidates?: number;
  onlineCount?: number;
  addingPresetId: string | null;
  batchProgress?: { done: number; total: number } | null;
  onReprobe?: () => void;
  onEnablePreset: (preset: CuratedSourcePreset) => void;
  onEnableAllPresets?: (presets: readonly CuratedSourcePreset[]) => void;
  onOpenMarket: () => void;
  onImportLocalCbz?: () => void;
}

const WEB_NOWRAP_STYLE: TextStyle | undefined =
  Platform.OS === 'web'
    ? ({ whiteSpace: 'nowrap', flexShrink: 0 } as unknown as TextStyle)
    : undefined;

const WEB_NO_OUTLINE_STYLE: ViewStyle | undefined =
  Platform.OS === 'web'
    ? ({ outlineStyle: 'none' } as unknown as ViewStyle)
    : undefined;

function OnboardingPresetGlyph({
  kind,
  color,
  size = 17,
}: {
  kind: OnboardingIconKind;
  color: string;
  size?: number;
}) {
  if (kind === 'film') {
    return (
      <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        <Rect
          x={2.5}
          y={4}
          width={19}
          height={16}
          rx={3}
          stroke={color}
          strokeWidth={1.9}
        />
        <Path
          d="M7 4v16M17 4v16M2.5 9.5h4.5M17 9.5h4.5M2.5 14.5h4.5M17 14.5h4.5"
          stroke={color}
          strokeWidth={1.8}
          strokeLinecap="round"
        />
      </Svg>
    );
  }
  if (kind === 'tv') {
    return (
      <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        <Rect
          x={2.5}
          y={7}
          width={19}
          height={13}
          rx={2.8}
          stroke={color}
          strokeWidth={1.9}
        />
        <Path
          d="M8 3l4 4 4-4"
          stroke={color}
          strokeWidth={1.9}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <Circle cx={17.4} cy={11.6} r={1.15} fill={color} />
      </Svg>
    );
  }
  if (kind === 'bolt') {
    return (
      <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        <Path
          d="M13 2L4.5 13.5H11L10 22L19.5 10.5H13V2Z"
          stroke={color}
          strokeWidth={1.9}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </Svg>
    );
  }
  if (kind === 'book') {
    return (
      <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        <Path
          d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16.5H6.5A2.5 2.5 0 0 0 4 22V5.5Z"
          stroke={color}
          strokeWidth={1.9}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <Path
          d="M8.5 7.5h6.5M8.5 11.5h4.5"
          stroke={color}
          strokeWidth={1.8}
          strokeLinecap="round"
        />
      </Svg>
    );
  }
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M12 3l2.1 5.4L19.5 10.5l-5.4 2.1L12 18l-2.1-5.4-5.4-2.1 5.4-2.1L12 3Z"
        stroke={color}
        strokeWidth={1.85}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

function resolveSpeedToneColors(tone: SourceSpeedTone, isDark: boolean) {
  if (tone === 'fast') {
    return {
      bg: isDark ? 'rgba(52, 211, 153, 0.16)' : 'rgba(21, 128, 61, 0.10)',
      fg: isDark ? '#5EEAD4' : '#15803D',
      dot: isDark ? '#34D399' : '#16A34A',
    };
  }
  if (tone === 'good') {
    return {
      bg: isDark ? 'rgba(56, 189, 248, 0.15)' : 'rgba(15, 118, 110, 0.10)',
      fg: isDark ? '#7DD3FC' : '#0F766E',
      dot: isDark ? '#38BDF8' : '#0D9488',
    };
  }
  if (tone === 'slow') {
    return {
      bg: isDark ? 'rgba(251, 191, 36, 0.16)' : 'rgba(180, 83, 9, 0.10)',
      fg: isDark ? '#FCD34D' : '#B45309',
      dot: isDark ? '#FBBF24' : '#D97706',
    };
  }
  if (tone === 'offline') {
    return {
      bg: isDark ? 'rgba(251, 113, 133, 0.16)' : 'rgba(190, 18, 60, 0.09)',
      fg: isDark ? '#FDA4AF' : '#BE123C',
      dot: isDark ? '#FB7185' : '#E11D48',
    };
  }
  return {
    bg: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(22, 36, 30, 0.055)',
    fg: isDark ? 'rgba(232, 242, 237, 0.72)' : 'rgba(22, 36, 30, 0.56)',
    dot: isDark ? 'rgba(232, 242, 237, 0.55)' : 'rgba(22, 36, 30, 0.42)',
  };
}

/**
 * 方案 A · 朝霞冰透轻礼宾（智能实测优选版）：
 * 并发轻测候选源速度与可用性，自动淘汰超时/离线源，动态展示实测延迟徽章与「实测最快」标识，
 * 支持一键重测与一键全开当前实测最优源。
 */
export function StoreChannelOnboardingCard({
  channel,
  recommendations,
  probing = false,
  probedCount = 0,
  totalCandidates = 0,
  onlineCount = 0,
  addingPresetId,
  batchProgress,
  onReprobe,
  onEnablePreset,
  onEnableAllPresets,
  onOpenMarket,
  onImportLocalCbz,
}: StoreChannelOnboardingCardProps): React.JSX.Element {
  const { isDark, palette } = useAppTheme();
  const { width } = useResponsiveLayout();
  const reduceMotion = useReduceMotion();
  const isWide = width >= 900;
  const copy = getOnboardingChannelCopy(channel);

  const isCoral = copy.isCoral;
  const accentColor = isCoral ? (isDark ? '#FF8C66' : '#E0532C') : palette.pine;
  const primaryBtnBg = isCoral ? (isDark ? '#E3562D' : '#E0532C') : palette.pine;
  const accentSoft = isCoral
    ? isDark
      ? 'rgba(255, 118, 72, 0.20)'
      : 'rgba(224, 83, 44, 0.11)'
    : isDark
      ? 'rgba(71, 209, 158, 0.18)'
      : 'rgba(25, 94, 71, 0.10)';
  const accentGlow = isCoral
    ? isDark
      ? 'rgba(227, 86, 45, 0.38)'
      : 'rgba(224, 83, 44, 0.28)'
    : isDark
      ? 'rgba(71, 209, 158, 0.30)'
      : 'rgba(25, 94, 71, 0.26)';
  const solidBtnText = isCoral ? '#FFFFFF' : isDark ? '#071611' : '#FFFFFF';
  const neutralTagBg = isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(22, 36, 30, 0.05)';
  const tagTextColor = isDark ? 'rgba(232, 242, 237, 0.74)' : palette.subtle;

  const items = useMemo(
    () =>
      recommendations.map((rec, index) => ({
        rec,
        preset: rec.preset,
        display: buildOnboardingPresetDisplay(rec.preset, index, channel),
        speedPill: formatSourceProbePill(rec.probe, rec.probing),
      })),
    [recommendations, channel]
  );

  const visiblePresets = useMemo(() => items.map((entry) => entry.preset), [items]);

  const eyebrowLabel = probing
    ? totalCandidates > 0
      ? `实时测速优选 ${probedCount}/${totalCandidates}`
      : '实时测速优选中…'
    : onlineCount > 0
      ? `实测优选 · ${onlineCount} 条线路畅通`
      : copy.eyebrow;

  // 强化动效：Web 端用合成层确定性 CSS 错峰弹性入场（绝不卡尾帧/不随测速刷新反复重置）；原生端用确定性 timing 错峰入场
  const cardAnim = useRef(new Animated.Value(reduceMotion || Platform.OS === 'web' ? 1 : 0)).current;
  const dotPulse = useRef(new Animated.Value(1)).current;
  const spinAnim = useRef(new Animated.Value(0)).current;
  const rowAnimPool = useRef<Animated.Value[]>(
    Array.from({ length: 6 }, () => new Animated.Value(reduceMotion || Platform.OS === 'web' ? 1 : 0))
  ).current;

  useEffect(() => {
    if (Platform.OS === 'web' || reduceMotion) {
      cardAnim.setValue(1);
      rowAnimPool.forEach((v) => v.setValue(1));
      return undefined;
    }

    cardAnim.setValue(0);
    rowAnimPool.forEach((v) => v.setValue(0));

    const anim = Animated.parallel([
      Animated.timing(cardAnim, {
        toValue: 1,
        duration: 280,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.stagger(
        60,
        rowAnimPool.map((v) =>
          Animated.timing(v, {
            toValue: 1,
            duration: 280,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          })
        )
      ),
    ]);
    anim.start();
    return () => anim.stop();
  }, [channel, reduceMotion, cardAnim, rowAnimPool]);

  useEffect(() => {
    if (reduceMotion) {
      dotPulse.setValue(1);
      return undefined;
    }
    const useNative = Platform.OS !== 'web';
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(dotPulse, {
          toValue: 0.42,
          duration: probing ? 650 : 1150,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: useNative,
        }),
        Animated.timing(dotPulse, {
          toValue: 1,
          duration: probing ? 650 : 1150,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: useNative,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [dotPulse, probing, reduceMotion]);

  useEffect(() => {
    if (!probing || reduceMotion) {
      spinAnim.setValue(0);
      return undefined;
    }
    const useNative = Platform.OS !== 'web';
    spinAnim.setValue(0);
    const loop = Animated.loop(
      Animated.timing(spinAnim, {
        toValue: 1,
        duration: 900,
        easing: Easing.linear,
        useNativeDriver: useNative,
      })
    );
    loop.start();
    return () => loop.stop();
  }, [probing, reduceMotion, spinAnim]);

  const cardTranslateY = cardAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [reduceMotion ? 0 : 14, 0],
  });
  const cardScale = cardAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [reduceMotion ? 1 : 0.975, 1],
  });
  const spinRotate = spinAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '360deg'],
  });

  const isBusy = Boolean(addingPresetId) || Boolean(batchProgress);
  const webCardGlassStyle: ViewStyle | null =
    Platform.OS === 'web'
      ? ({
          backdropFilter: 'blur(24px) saturate(165%)',
          WebkitBackdropFilter: 'blur(24px) saturate(165%)',
          backgroundImage: isDark
            ? `radial-gradient(circle at 12% 0%, ${isCoral ? 'rgba(255, 118, 72, 0.16)' : 'rgba(71, 209, 158, 0.14)'} 0%, transparent 56%)`
            : `radial-gradient(circle at 12% 0%, ${isCoral ? 'rgba(224, 83, 44, 0.10)' : 'rgba(25, 94, 71, 0.09)'} 0%, transparent 56%)`,
          boxShadow: isDark
            ? `0 14px 34px rgba(0, 0, 0, 0.36), inset 0 1px 0 ${palette.specularRim}`
            : `0 10px 28px rgba(24, 38, 32, 0.06), inset 0 1px 0 rgba(255, 255, 255, 0.94)`,
        } as unknown as ViewStyle)
      : null;

  const webRowGlassStyle: ViewStyle | null =
    Platform.OS === 'web'
      ? ({
          boxShadow: isDark
            ? 'inset 0 1px 0 rgba(255, 255, 255, 0.08)'
            : '0 2px 10px rgba(24, 38, 32, 0.032), inset 0 1px 0 rgba(255, 255, 255, 0.96)',
        } as unknown as ViewStyle)
      : null;

  const webRowAttr =
    Platform.OS === 'web'
      ? ({ dataSet: { onboardRow: '1' } } as Record<string, unknown>)
      : {};
  const webCtaAttr =
    Platform.OS === 'web'
      ? ({ dataSet: { onboardCta: '1' } } as Record<string, unknown>)
      : {};
  const webPrimaryCtaAttr =
    Platform.OS === 'web'
      ? ({ dataSet: { onboardCta: '1', onboardShimmer: '1' } } as Record<string, unknown>)
      : {};

  const webCardEnterAttr =
    Platform.OS === 'web' && !reduceMotion
      ? ({ dataSet: { onboardCardEnter: '1' } } as Record<string, unknown>)
      : {};
  const webRowEnterAttr =
    Platform.OS === 'web' && !reduceMotion
      ? ({ dataSet: { onboardRowEnter: '1' } } as Record<string, unknown>)
      : {};

  return (
    <Animated.View
      key={Platform.OS === 'web' ? `onboard-${channel}` : undefined}
      testID="store-channel-onboarding-card"
      {...webCardEnterAttr}
      style={[
        styles.card,
        isWide && styles.cardWide,
        {
          backgroundColor: isDark ? 'rgba(255, 255, 255, 0.055)' : 'rgba(255, 253, 249, 0.80)',
          borderColor: isDark ? 'rgba(255, 255, 255, 0.11)' : 'rgba(25, 45, 36, 0.08)',
          ...(Platform.OS === 'web'
            ? {}
            : {
                opacity: cardAnim,
                transform: [{ translateY: cardTranslateY }, { scale: cardScale }],
              }),
        },
        webCardGlassStyle,
      ]}
    >
      {/* 1. 轻礼宾眉标（含实测优选状态）+ 复测按钮 + 标题 */}
      <View style={styles.header}>
        <View style={styles.eyebrowRow}>
          <View
            testID="store-onboard-smart-status"
            style={[styles.eyebrowPill, { backgroundColor: accentSoft }]}
          >
            <Animated.View
              style={[
                styles.eyebrowDot,
                { backgroundColor: accentColor, opacity: dotPulse },
              ]}
            />
            <Text style={[styles.eyebrowText, { color: accentColor }]} numberOfLines={1}>
              {eyebrowLabel}
            </Text>
          </View>

          {onReprobe ? (
            <Pressable
              testID="store-onboard-reprobe-btn"
              onPress={onReprobe}
              disabled={probing || isBusy}
              hitSlop={resolveTouchHitSlop(32)}
              accessibilityRole="button"
              accessibilityLabel={probing ? '正在重新测速' : '重新测试候选源速度'}
              {...webCtaAttr}
              style={({ pressed }) => [
                styles.reprobeBtn,
                {
                  backgroundColor: neutralTagBg,
                  borderColor: isDark
                    ? 'rgba(255, 255, 255, 0.08)'
                    : 'rgba(25, 45, 36, 0.06)',
                },
                WEB_NO_OUTLINE_STYLE,
                pressed && styles.pressed,
                probing && { opacity: 0.78 },
              ]}
            >
              <Animated.View style={{ transform: [{ rotate: spinRotate }] }}>
                <RefreshIcon size={11.5} color={palette.muted} strokeWidth={2.1} />
              </Animated.View>
              <Text style={[styles.reprobeText, { color: palette.muted }, WEB_NOWRAP_STYLE]}>
                {probing ? '测速中' : '重测'}
              </Text>
            </Pressable>
          ) : null}
        </View>

        <Text
          accessibilityRole="header"
          style={[styles.title, isWide && styles.titleWide, { color: palette.ink }]}
        >
          {copy.title}
        </Text>
        <Text style={[styles.subtitle, { color: palette.muted }]}>{copy.subtitle}</Text>
      </View>

      {/* 2. 智能测速重排 + 错峰弹簧级联推荐源列表 */}
      <View style={[styles.presetList, isWide && items.length >= 2 && styles.presetGridWide]}>
        {items.map(({ rec, preset, display, speedPill }, index) => {
          const isAdding = addingPresetId === preset.id;
          const rowAnim = rowAnimPool[Math.min(index, rowAnimPool.length - 1)]!;
          const rowTranslateY = rowAnim.interpolate({
            inputRange: [0, 1],
            outputRange: [reduceMotion ? 0 : 12, 0],
          });
          const rowScale = rowAnim.interpolate({
            inputRange: [0, 1],
            outputRange: [reduceMotion ? 1 : 0.975, 1],
          });
          const wideBasisStyle: ViewStyle | null =
            isWide && items.length >= 2
              ? items.length === 3
                ? styles.presetCellThird
                : styles.presetCellHalf
              : null;

          const effectiveBadge = rec.isFastest ? '实测最快' : display.badge;
          const speedColors = speedPill ? resolveSpeedToneColors(speedPill.tone, isDark) : null;
          // 手机端或桌面三列单卡（宽约 370px）在已展示实时速度胶囊时仅保留 1 枚主能力标签，避免底部标签截断出省略号
          const singleCapTagMode = Boolean(speedPill) && (!isWide || items.length === 3);
          const visibleCapabilityTags = singleCapTagMode ? display.tags.slice(0, 1) : display.tags;

          return (
            <Animated.View
              key={preset.id}
              {...webRowEnterAttr}
              style={[
                wideBasisStyle,
                Platform.OS === 'web'
                  ? ({
                      animationDelay: `${index * 60}ms`,
                    } as unknown as ViewStyle)
                  : {
                      opacity: rowAnim,
                      transform: [{ translateY: rowTranslateY }, { scale: rowScale }],
                    },
              ]}
            >
              <Pressable
                testID={`store-onboard-preset-${preset.id}`}
                onPress={() => onEnablePreset(preset)}
                disabled={isBusy}
                accessibilityRole="button"
                accessibilityLabel={`一键启用 ${preset.name}${speedPill ? `，${speedPill.label}` : ''}`}
                {...webRowAttr}
                style={({ pressed }) => [
                  styles.presetRow,
                  !isWide && styles.presetRowStacked,
                  {
                    backgroundColor: isDark
                      ? 'rgba(255, 255, 255, 0.048)'
                      : 'rgba(255, 255, 255, 0.76)',
                    borderColor: isDark
                      ? 'rgba(255, 255, 255, 0.09)'
                      : 'rgba(25, 45, 36, 0.068)',
                  },
                  webRowGlassStyle,
                  WEB_NO_OUTLINE_STYLE,
                  pressed && styles.rowPressed,
                  isBusy && !isAdding && { opacity: 0.58 },
                ]}
              >
                {!isWide ? (
                  <>
                    {/* 手机 360dp 窄屏改两行排布：顶行「小图标 + 完整源名 + 徽章 + 启用」，底行简介与标签铺满全宽，彻底消除截断 */}
                    <View style={styles.presetTopLine}>
                      <View style={[styles.iconSquircleCompact, { backgroundColor: accentSoft }]}>
                        <OnboardingPresetGlyph kind={display.icon} color={accentColor} size={14} />
                      </View>
                      <View style={styles.presetTitleRow}>
                        <Text
                          style={[styles.presetTitle, { color: palette.ink }]}
                          numberOfLines={1}
                        >
                          {display.name}
                        </Text>
                        {effectiveBadge ? (
                          <View style={[styles.presetBadge, { backgroundColor: accentSoft }]}>
                            <Text
                              style={[styles.presetBadgeText, { color: accentColor }, WEB_NOWRAP_STYLE]}
                              numberOfLines={1}
                            >
                              {effectiveBadge}
                            </Text>
                          </View>
                        ) : null}
                      </View>
                      <View
                        {...(display.isPrimary ? webPrimaryCtaAttr : webCtaAttr)}
                        style={[
                          styles.actionPill,
                          display.isPrimary
                            ? [
                                { backgroundColor: primaryBtnBg },
                                Platform.OS === 'web'
                                  ? ({
                                      boxShadow: `0 4px 12px ${accentGlow}`,
                                    } as unknown as ViewStyle)
                                  : null,
                              ]
                            : { backgroundColor: accentSoft },
                        ]}
                      >
                        {isAdding ? (
                          <ActivityIndicator
                            size="small"
                            color={display.isPrimary ? solidBtnText : accentColor}
                          />
                        ) : (
                          <>
                            <PlusIcon
                              size={11}
                              color={display.isPrimary ? solidBtnText : accentColor}
                              strokeWidth={2.5}
                            />
                            <Text
                              style={[
                                styles.actionPillText,
                                { color: display.isPrimary ? solidBtnText : accentColor },
                                WEB_NOWRAP_STYLE,
                              ]}
                            >
                              启用
                            </Text>
                          </>
                        )}
                      </View>
                    </View>

                    <Text
                      style={[styles.presetDesc, { color: palette.muted }]}
                      numberOfLines={2}
                    >
                      {display.shortDesc}
                    </Text>

                    <View style={[styles.tagRow, styles.tagRowWrap]}>
                      {speedPill && speedColors ? (
                        <View
                          testID={`store-onboard-speed-${preset.id}`}
                          style={[styles.speedChip, { backgroundColor: speedColors.bg }]}
                        >
                          <View
                            style={[styles.speedChipDot, { backgroundColor: speedColors.dot }]}
                          />
                          <Text
                            style={[styles.speedChipText, { color: speedColors.fg }, WEB_NOWRAP_STYLE]}
                            numberOfLines={1}
                          >
                            {speedPill.label}
                          </Text>
                        </View>
                      ) : null}

                      {visibleCapabilityTags.map((tag) => (
                        <View
                          key={tag}
                          style={[styles.tagChip, { backgroundColor: neutralTagBg }]}
                        >
                          <Text
                            style={[styles.tagChipText, { color: tagTextColor }, WEB_NOWRAP_STYLE]}
                            numberOfLines={1}
                          >
                            {tag}
                          </Text>
                        </View>
                      ))}
                    </View>
                  </>
                ) : (
                  <>
                    <View style={[styles.iconSquircle, { backgroundColor: accentSoft }]}>
                      <OnboardingPresetGlyph kind={display.icon} color={accentColor} size={17} />
                    </View>

                    <View style={styles.presetCopy}>
                      <View style={styles.presetTitleRow}>
                        <Text
                          style={[styles.presetTitle, { color: palette.ink }]}
                          numberOfLines={1}
                        >
                          {display.name}
                        </Text>
                        {effectiveBadge ? (
                          <View style={[styles.presetBadge, { backgroundColor: accentSoft }]}>
                            <Text
                              style={[styles.presetBadgeText, { color: accentColor }, WEB_NOWRAP_STYLE]}
                              numberOfLines={1}
                            >
                              {effectiveBadge}
                            </Text>
                          </View>
                        ) : null}
                      </View>

                      <Text
                        style={[styles.presetDesc, { color: palette.muted }]}
                        numberOfLines={1}
                      >
                        {display.shortDesc}
                      </Text>

                      <View style={styles.tagRow}>
                        {speedPill && speedColors ? (
                          <View
                            testID={`store-onboard-speed-${preset.id}`}
                            style={[styles.speedChip, { backgroundColor: speedColors.bg }]}
                          >
                            <View
                              style={[styles.speedChipDot, { backgroundColor: speedColors.dot }]}
                            />
                            <Text
                              style={[styles.speedChipText, { color: speedColors.fg }, WEB_NOWRAP_STYLE]}
                              numberOfLines={1}
                            >
                              {speedPill.label}
                            </Text>
                          </View>
                        ) : null}

                        {visibleCapabilityTags.map((tag) => (
                          <View
                            key={tag}
                            style={[styles.tagChip, { backgroundColor: neutralTagBg }]}
                          >
                            <Text
                              style={[styles.tagChipText, { color: tagTextColor }, WEB_NOWRAP_STYLE]}
                              numberOfLines={1}
                            >
                              {tag}
                            </Text>
                          </View>
                        ))}
                      </View>
                    </View>

                    <View
                      {...(display.isPrimary ? webPrimaryCtaAttr : webCtaAttr)}
                      style={[
                        styles.actionPill,
                        display.isPrimary
                          ? [
                              { backgroundColor: primaryBtnBg },
                              Platform.OS === 'web'
                                ? ({
                                    boxShadow: `0 4px 12px ${accentGlow}`,
                                  } as unknown as ViewStyle)
                                : null,
                            ]
                          : { backgroundColor: accentSoft },
                      ]}
                    >
                      {isAdding ? (
                        <ActivityIndicator
                          size="small"
                          color={display.isPrimary ? solidBtnText : accentColor}
                        />
                      ) : (
                        <>
                          <PlusIcon
                            size={11}
                            color={display.isPrimary ? solidBtnText : accentColor}
                            strokeWidth={2.5}
                          />
                          <Text
                            style={[
                              styles.actionPillText,
                              { color: display.isPrimary ? solidBtnText : accentColor },
                              WEB_NOWRAP_STYLE,
                            ]}
                          >
                            启用
                          </Text>
                        </>
                      )}
                    </View>
                  </>
                )}
              </Pressable>
            </Animated.View>
          );
        })}
      </View>

      {/* 3. 轻礼宾底栏：一键全开实测推荐 + 浏览全部精选源 */}
      <View style={styles.footerRow}>
        {onEnableAllPresets && visiblePresets.length > 1 ? (
          <Pressable
            testID="store-onboard-enable-all-btn"
            onPress={() => onEnableAllPresets(visiblePresets)}
            disabled={isBusy}
            hitSlop={resolveTouchHitSlop(36)}
            accessibilityRole="button"
            accessibilityLabel={`一键启用全部 ${visiblePresets.length} 个实测推荐源`}
            {...webCtaAttr}
            style={({ pressed }) => [
              styles.enableAllBtn,
              { backgroundColor: accentSoft },
              WEB_NO_OUTLINE_STYLE,
              pressed && styles.pressed,
              isBusy && !batchProgress && { opacity: 0.58 },
            ]}
          >
            {batchProgress ? (
              <>
                <ActivityIndicator size="small" color={accentColor} />
                <Text style={[styles.enableAllText, { color: accentColor }, WEB_NOWRAP_STYLE]}>
                  启用中 {batchProgress.done}/{batchProgress.total}
                </Text>
              </>
            ) : (
              <Text style={[styles.enableAllText, { color: accentColor }, WEB_NOWRAP_STYLE]}>
                ✦ {copy.enableAllLabel}
              </Text>
            )}
          </Pressable>
        ) : (
          <View />
        )}

        <Pressable
          testID="store-onboard-market-btn"
          onPress={onOpenMarket}
          disabled={isBusy}
          hitSlop={resolveTouchHitSlop(36)}
          accessibilityRole="button"
          accessibilityLabel={copy.marketLabel}
          style={({ pressed }) => [
            styles.marketLinkBtn,
            WEB_NO_OUTLINE_STYLE,
            pressed && styles.pressed,
          ]}
        >
          <Text style={[styles.marketLinkText, { color: palette.muted }, WEB_NOWRAP_STYLE]}>
            {copy.marketLabel}
          </Text>
          <ChevronIcon size={13} color={palette.muted} />
        </Pressable>
      </View>

      {/* 漫画频道保留离线 CBZ 导入快捷入口 */}
      {copy.extraActionLabel && onImportLocalCbz ? (
        <View
          style={[
            styles.extraDividerRow,
            {
              borderTopColor: isDark
                ? 'rgba(255, 255, 255, 0.08)'
                : 'rgba(25, 45, 36, 0.075)',
            },
          ]}
        >
          <Pressable
            testID="store-onboard-import-cbz-btn"
            onPress={onImportLocalCbz}
            hitSlop={resolveTouchHitSlop(34)}
            accessibilityRole="button"
            accessibilityLabel={copy.extraActionLabel}
            style={({ pressed }) => [
              styles.extraActionBtn,
              WEB_NO_OUTLINE_STYLE,
              pressed && styles.pressed,
            ]}
          >
            <Text style={[styles.extraActionText, { color: palette.subtle }]}>
              {copy.extraActionLabel}（离线漫画包）
            </Text>
          </Pressable>
        </View>
      ) : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 24,
    padding: 16,
    gap: 14,
    borderWidth: 1,
    overflow: 'hidden',
  },
  cardWide: {
    padding: 22,
    gap: 16,
  },
  header: {
    gap: 6,
  },
  eyebrowRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  eyebrowPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.pill,
    flexShrink: 1,
  },
  eyebrowDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    flexShrink: 0,
  },
  eyebrowText: {
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.1,
    fontVariant: ['tabular-nums'],
  },
  reprobeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 26,
    paddingHorizontal: 9,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexShrink: 0,
  },
  reprobeText: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  title: {
    fontSize: 20,
    fontWeight: '800',
    letterSpacing: -0.3,
    lineHeight: 27,
  },
  titleWide: {
    fontSize: 22,
    lineHeight: 30,
  },
  subtitle: {
    fontSize: 13,
    lineHeight: 20,
  },
  presetList: {
    gap: 10,
  },
  presetGridWide: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  presetCellThird: {
    flexBasis: '31%',
    flexGrow: 1,
    minWidth: 280,
  },
  presetCellHalf: {
    flexBasis: '48%',
    flexGrow: 1,
    minWidth: 320,
  },
  presetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderRadius: 18,
    borderWidth: 1,
  },
  presetRowStacked: {
    flexDirection: 'column',
    alignItems: 'stretch',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
  presetTopLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  iconSquircleCompact: {
    width: 28,
    height: 28,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  tagRowWrap: {
    flexWrap: 'wrap',
    overflow: 'visible',
  },
  rowPressed: {
    opacity: 0.9,
    transform: [{ scale: 0.985 }],
  },
  iconSquircle: {
    width: 38,
    height: 38,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  presetCopy: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  presetTitleRow: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'nowrap',
  },
  presetTitle: {
    fontSize: 14,
    fontWeight: '700',
    flexShrink: 1,
  },
  presetBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radius.pill,
    flexShrink: 0,
  },
  presetBadgeText: {
    fontSize: 10.5,
    fontWeight: '700',
    lineHeight: 13,
  },
  presetDesc: {
    fontSize: 12,
    lineHeight: 17,
  },
  tagRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'nowrap',
    gap: 6,
    marginTop: 1,
    overflow: 'hidden',
  },
  speedChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    flexShrink: 0,
  },
  speedChipDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
  },
  speedChipText: {
    fontSize: 10.5,
    fontWeight: '700',
    lineHeight: 14,
    fontVariant: ['tabular-nums'],
  },
  tagChip: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    flexShrink: 1,
  },
  tagChipText: {
    fontSize: 10.5,
    fontWeight: '600',
    lineHeight: 14,
  },
  actionPill: {
    minWidth: 64,
    height: 32,
    paddingHorizontal: 12,
    borderRadius: radius.pill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    flexShrink: 0,
    overflow: 'hidden',
  },
  actionPillText: {
    fontSize: 12,
    fontWeight: '700',
  },
  footerRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingTop: 2,
  },
  enableAllBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 34,
    paddingHorizontal: 14,
    borderRadius: radius.pill,
  },
  enableAllText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  marketLinkBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    minHeight: 34,
    paddingHorizontal: 6,
  },
  marketLinkText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  extraDividerRow: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 8,
    alignItems: 'center',
  },
  extraActionBtn: {
    paddingVertical: 4,
    paddingHorizontal: 12,
  },
  extraActionText: {
    fontSize: 12,
    fontWeight: '600',
  },
  pressed: {
    opacity: 0.78,
  },
});
