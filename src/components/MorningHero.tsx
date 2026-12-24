import React from 'react';
import {
  Image,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type ImageSourcePropType,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { radius } from '../theme/tokens';
import { ChevronIcon, MicIcon, SoundWaveIcon } from './Icons';
import { useResponsiveLayout } from './ScreenShell';
import { useAppTheme } from './useAppTheme';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const MORNING_ART: ImageSourcePropType = require('../../assets/art/morning.png');

/** `morning.png` 原始宽高比（2022 × 778），用于窄屏等比完整呈现插画人物 */
const MORNING_ART_ASPECT_RATIO = 2022 / 778;
const NARROW_HERO_BREAKPOINT = 420;

export interface MorningHeroProps {
  /** 今日推荐练习标题 */
  title: string;
  /** 今日推荐简短引导语 */
  description: string;
  /** 顶部小标（默认「今日开口」） */
  kicker?: string;
  /** 时长标注（默认「3 分钟」） */
  durationLabel?: string;
  /** 主按钮文案（默认「开始练习」） */
  primaryLabel?: string;
  /** 次按钮文案（默认「看知识卡」） */
  secondaryLabel?: string;
  onStartPractice: () => void;
  onViewCard?: () => void;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

export function MorningHero({
  title,
  description,
  kicker = '今日开口',
  durationLabel = '3 分钟',
  primaryLabel = '开始练习',
  secondaryLabel = '看知识卡',
  onStartPractice,
  onViewCard,
  style,
  testID,
}: MorningHeroProps): React.JSX.Element {
  const { isWide, isCompact } = useResponsiveLayout();
  const { palette, isDark } = useAppTheme();
  const { width } = useWindowDimensions();
  const isNarrow = width <= NARROW_HERO_BREAKPOINT;
  const webCardLiftAttr =
    Platform.OS === 'web' ? ({ dataSet: { cardLift: '1' } } as Record<string, unknown>) : {};
  const fadeStopColor = isDark ? '#141821' : '#FFE9CD';
  const narrowFadeColor = isDark ? '#141821' : '#FFE8CA';

  return (
    <View
      {...webCardLiftAttr}
      style={[
        styles.heroCard,
        isWide && styles.heroCardWide,
        isCompact && styles.heroCardCompact,
        isNarrow && styles.heroCardNarrow,
        {
          backgroundColor: isDark ? '#141821' : '#FFE8CA',
          borderWidth: 1,
          borderColor: isDark ? palette.hairlineStrong : 'rgba(255, 255, 255, 0.72)',
        },
        isDark && Platform.OS === 'web'
          ? ({
              boxShadow:
                '0 14px 36px rgba(0, 0, 0, 0.42), inset 0 1px 0 rgba(255, 255, 255, 0.16)',
            } as unknown as ViewStyle)
          : null,
        style,
      ]}
      testID={testID}
    >
      {/* 宽屏 / 中屏：保持杂志手账全幅右侧构图 */}
      {!isNarrow ? (
        <>
          <Image
            source={MORNING_ART}
            resizeMode="cover"
            accessibilityIgnoresInvertColors
            style={[styles.heroImage, isDark && { opacity: 0.42 }]}
          />

          {/* 暖杏/暮夜渐变叠层，保证左侧文字清晰易读同时保留右侧插画质感 */}
          <View pointerEvents="none" style={StyleSheet.absoluteFill}>
            <Svg
              width="100%"
              height="100%"
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
            >
              <Defs>
                <LinearGradient id="morningWarmFade" x1="0" y1="0" x2="1" y2="0">
                  <Stop offset="0%" stopColor={fadeStopColor} stopOpacity={isDark ? 0.98 : 0.94} />
                  <Stop offset="44%" stopColor={fadeStopColor} stopOpacity={isDark ? 0.86 : 0.72} />
                  <Stop offset="76%" stopColor={fadeStopColor} stopOpacity={isDark ? 0.42 : 0.08} />
                  <Stop offset="100%" stopColor={fadeStopColor} stopOpacity={isDark ? 0.22 : 0} />
                </LinearGradient>
              </Defs>
              <Rect
                x="0"
                y="0"
                width="100"
                height="100"
                fill="url(#morningWarmFade)"
              />
            </Svg>
          </View>
        </>
      ) : null}

      {/* 前景文案与双操作按钮 */}
      <View
        style={[
          styles.content,
          isWide && styles.contentWide,
          isNarrow && styles.contentNarrow,
        ]}
      >
        <View style={styles.kickerRow}>
          <SoundWaveIcon size={isWide ? 20 : 17} color={isDark ? palette.warm : '#DE661D'} />
          <Text
            style={[
              styles.kickerText,
              isWide && styles.kickerTextWide,
              { color: isDark ? palette.warm : '#9C491A' },
            ]}
          >
            {kicker}
          </Text>
          <View style={[styles.kickerDot, { backgroundColor: isDark ? palette.warm : '#9C491A' }]} />
          <Text
            style={[
              styles.kickerText,
              isWide && styles.kickerTextWide,
              { color: isDark ? palette.warm : '#9C491A' },
            ]}
          >
            {durationLabel}
          </Text>
        </View>

        <Text
          style={[
            styles.title,
            isWide && styles.titleWide,
            isCompact && styles.titleCompact,
            isNarrow && styles.titleNarrow,
            { color: isDark ? palette.ink : '#382716' },
          ]}
          numberOfLines={2}
        >
          {title}
        </Text>

        <Text
          style={[
            styles.description,
            isWide && styles.descriptionWide,
            isNarrow && styles.descriptionNarrow,
            { color: isDark ? palette.muted : '#6C5039' },
          ]}
          numberOfLines={2}
        >
          {description}
        </Text>

        <View
          style={[
            styles.actionsRow,
            isWide && styles.actionsRowWide,
            isNarrow && styles.actionsRowNarrow,
          ]}
        >
          <Pressable
            onPress={onStartPractice}
            accessibilityRole="button"
            accessibilityLabel={primaryLabel}
            style={({ pressed }) => [
              styles.startBtn,
              isWide && styles.startBtnWide,
              isDark && { backgroundColor: palette.warm },
              pressed && styles.startBtnPressed,
            ]}
          >
            <MicIcon size={isWide ? 19 : 17} color="#FFFFFF" strokeWidth={2} />
            <Text style={[styles.startBtnText, isWide && styles.startBtnTextWide]}>
              {primaryLabel}
            </Text>
          </Pressable>

          {onViewCard ? (
            <Pressable
              onPress={onViewCard}
              accessibilityRole="button"
              accessibilityLabel={secondaryLabel}
              style={({ pressed }) => [
                styles.readBtn,
                isWide && styles.readBtnWide,
                isDark && {
                  backgroundColor: 'rgba(255, 255, 255, 0.10)',
                  borderWidth: 1,
                  borderColor: palette.hairlineStrong,
                },
                pressed && (isDark ? { backgroundColor: 'rgba(255, 255, 255, 0.16)' } : styles.readBtnPressed),
              ]}
            >
              <Text
                style={[
                  styles.readBtnText,
                  isWide && styles.readBtnTextWide,
                  { color: isDark ? palette.ink : '#533921' },
                ]}
              >
                {secondaryLabel}
              </Text>
              <ChevronIcon size={isWide ? 16 : 15} color={isDark ? palette.ink : '#533921'} />
            </Pressable>
          ) : null}
        </View>
      </View>

      {/* <= 420px 移动端窄屏：独立等比插画带 + 顶缘暖色过渡，确保 320px 下人物主体清晰完整不被裁切 */}
      {isNarrow ? (
        <View style={[styles.narrowArtContainer, { backgroundColor: narrowFadeColor }]}>
          <Image
            source={MORNING_ART}
            resizeMode="contain"
            accessibilityIgnoresInvertColors
            style={[styles.narrowHeroImage, isDark && { opacity: 0.72 }]}
          />
          <View pointerEvents="none" style={styles.narrowArtTopFade}>
            <Svg
              width="100%"
              height="100%"
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
            >
              <Defs>
                <LinearGradient
                  id="morningNarrowFade"
                  x1="0"
                  y1="0"
                  x2="0"
                  y2="1"
                >
                  <Stop offset="0%" stopColor={narrowFadeColor} stopOpacity={0.96} />
                  <Stop offset="45%" stopColor={narrowFadeColor} stopOpacity={0.35} />
                  <Stop offset="100%" stopColor={narrowFadeColor} stopOpacity={0} />
                </LinearGradient>
              </Defs>
              <Rect
                x="0"
                y="0"
                width="100"
                height="100"
                fill="url(#morningNarrowFade)"
              />
            </Svg>
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  heroCard: {
    position: 'relative',
    overflow: 'hidden',
    borderRadius: radius.cardLarge,
    backgroundColor: '#FFE8CA',
    minHeight: 219,
    justifyContent: 'center',
    marginBottom: 16,
  },
  heroCardWide: {
    minHeight: 286,
    borderRadius: 26,
  },
  heroCardCompact: {
    minHeight: 204,
  },
  heroCardNarrow: {
    minHeight: 0,
    justifyContent: 'flex-start',
  },
  heroImage: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    width: '100%',
    height: '100%',
  },
  narrowArtContainer: {
    position: 'relative',
    width: '100%',
    aspectRatio: MORNING_ART_ASPECT_RATIO,
    backgroundColor: '#FFE8CA',
    overflow: 'hidden',
  },
  narrowHeroImage: {
    width: '100%',
    height: '100%',
  },
  narrowArtTopFade: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 22,
  },
  content: {
    paddingVertical: 24,
    paddingHorizontal: 18,
    alignItems: 'flex-start',
  },
  contentWide: {
    paddingVertical: 30,
    paddingHorizontal: 34,
  },
  contentNarrow: {
    paddingTop: 18,
    paddingBottom: 10,
    paddingHorizontal: 16,
  },
  kickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  kickerDot: {
    width: 3,
    height: 3,
    borderRadius: 1.5,
    backgroundColor: '#9C491A',
  },
  kickerText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#9C491A',
  },
  kickerTextWide: {
    fontSize: 14.5,
  },
  title: {
    width: '66%',
    maxWidth: 420,
    fontSize: 22,
    fontWeight: '700',
    lineHeight: 30,
    color: '#382716',
    marginTop: 12,
    marginBottom: 7,
  },
  titleWide: {
    fontSize: 29,
    lineHeight: 39,
    marginTop: 18,
    marginBottom: 9,
  },
  titleCompact: {
    width: '72%',
    fontSize: 19,
    lineHeight: 26,
  },
  titleNarrow: {
    width: '100%',
    maxWidth: '100%',
    marginTop: 10,
    marginBottom: 6,
  },
  description: {
    width: '60%',
    maxWidth: 380,
    fontSize: 13,
    lineHeight: 21,
    color: '#6C5039',
  },
  descriptionWide: {
    fontSize: 15,
    lineHeight: 24,
  },
  descriptionNarrow: {
    width: '100%',
    maxWidth: '100%',
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 10,
    marginTop: 20,
  },
  actionsRowWide: {
    gap: 16,
    marginTop: 28,
  },
  actionsRowNarrow: {
    marginTop: 14,
  },
  startBtn: {
    minHeight: 44,
    paddingHorizontal: 18,
    borderRadius: radius.pill,
    backgroundColor: '#E86C25',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    shadowColor: '#C96326',
    shadowOpacity: 0.24,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 5 },
    elevation: 4,
  },
  startBtnWide: {
    minHeight: 48,
    paddingHorizontal: 24,
  },
  startBtnPressed: {
    backgroundColor: '#D45A18',
    transform: [{ scale: 0.98 }],
  },
  startBtnText: {
    color: '#FFFFFF',
    fontSize: 13.5,
    fontWeight: '600',
  },
  startBtnTextWide: {
    fontSize: 15,
  },
  readBtn: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(255, 244, 222, 0.84)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  readBtnWide: {
    minHeight: 48,
    paddingHorizontal: 14,
  },
  readBtnPressed: {
    backgroundColor: 'rgba(255, 248, 232, 0.96)',
  },
  readBtnText: {
    color: '#533921',
    fontSize: 13,
    fontWeight: '600',
  },
  readBtnTextWide: {
    fontSize: 14.5,
  },
});
