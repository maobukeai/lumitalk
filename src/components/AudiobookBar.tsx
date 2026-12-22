import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Svg, { Line, Path, Polygon, Rect } from 'react-native-svg';
import { radius } from '../theme/tokens';
import { SoundWaveIcon } from './Icons';
import { FrostedGlassBackdrop, useNativeGlassContainerBg } from './FrostedGlassBackdrop';
import { useReduceMotion, useResponsiveLayout } from './ScreenShell';
import { FROSTED_GLASS_THEMES, getFrostedSurfaceStyle } from './reader/frostedGlass';

export type AudiobookPlaybackState = 'idle' | 'playing' | 'paused';
export type AudiobookRate = import('../platform/bookReaderTts').BookReaderTtsRate;
export type AudiobookSleepOption = null | 15 | 30 | 'chapter_end';

export interface AudiobookBarProps {
  visible: boolean;
  nightMode?: boolean;
  playbackState: AudiobookPlaybackState;
  chapterTitle: string;
  currentParagraphIndex: number;
  totalParagraphs: number;
  /** 可选自定义进度文案（例如整章连读模式显示「整章 · 第 1-19 段」） */
  progressLabel?: string;
  /** 正在连接语音模型或缓冲首包音频时显示加载态 */
  buffering?: boolean;
  /** 当前节已播完，显示「读下一节」快捷入口 */
  sectionCompleted?: boolean;
  onNextSection?: () => void;
  rate: AudiobookRate;
  sleepOption: AudiobookSleepOption;
  remainingSleepMinutes?: number | null;
  onLocate?: () => void;
  freeScroll?: boolean;
  onTogglePlay: () => void;
  onCycleRate: () => void;
  onCycleSleep: () => void;
  onPrevParagraph: () => void;
  onNextParagraph: () => void;
  onClose: () => void;
}

const ENTER_MS = 200;
const EXIT_MS = 140;
const ENTER_TRANSLATE_Y = 14;

interface BarPalette {
  readonly containerBg: string;
  readonly containerBorder: string;
  readonly textPrimary: string;
  readonly textSecondary: string;
  readonly textMuted: string;
  readonly accent: string;
  readonly accentSolid: string;
  readonly accentSolidPressed: string;
  readonly accentSoft: string;
  readonly accentBorder: string;
  readonly orange: string;
  readonly trackBg: string;
  readonly pillBg: string;
  readonly pillBorder: string;
  readonly pillPressed: string;
  readonly transportBg: string;
  readonly transportPressed: string;
  readonly closeBg: string;
  readonly closePressed: string;
}

const DAY_PALETTE: BarPalette = {
  containerBg: 'rgba(253, 251, 247, 0.82)',
  containerBorder: 'rgba(24, 52, 40, 0.12)',
  textPrimary: '#172720',
  textSecondary: '#4B5E55',
  textMuted: '#667A71',
  accent: '#1B7655',
  accentSolid: '#1B7655',
  accentSolidPressed: '#145C42',
  accentSoft: 'rgba(27, 118, 85, 0.12)',
  accentBorder: 'rgba(27, 118, 85, 0.35)',
  orange: '#DB570E',
  trackBg: 'rgba(24, 52, 40, 0.11)',
  pillBg: 'rgba(255, 255, 255, 0.68)',
  pillBorder: 'rgba(24, 52, 40, 0.11)',
  pillPressed: 'rgba(255, 255, 255, 0.90)',
  transportBg: 'rgba(255, 255, 255, 0.64)',
  transportPressed: 'rgba(255, 255, 255, 0.88)',
  closeBg: 'rgba(255, 255, 255, 0.64)',
  closePressed: 'rgba(255, 255, 255, 0.88)',
};

const NIGHT_PALETTE: BarPalette = {
  containerBg: 'rgba(20, 26, 32, 0.84)',
  containerBorder: 'rgba(255, 255, 255, 0.13)',
  textPrimary: '#F2F7F5',
  textSecondary: '#C6D3CD',
  textMuted: '#8FA098',
  accent: '#5CE0AE',
  accentSolid: '#2EA478',
  accentSolidPressed: '#22835F',
  accentSoft: 'rgba(46, 164, 120, 0.20)',
  accentBorder: 'rgba(92, 224, 174, 0.42)',
  orange: '#F09658',
  trackBg: 'rgba(255, 255, 255, 0.14)',
  pillBg: 'rgba(255, 255, 255, 0.08)',
  pillBorder: 'rgba(255, 255, 255, 0.12)',
  pillPressed: 'rgba(255, 255, 255, 0.16)',
  transportBg: 'rgba(255, 255, 255, 0.08)',
  transportPressed: 'rgba(255, 255, 255, 0.16)',
  closeBg: 'rgba(255, 255, 255, 0.08)',
  closePressed: 'rgba(255, 255, 255, 0.16)',
};

function PlayIcon({
  size = 17,
  color = '#FFFFFF',
}: {
  size?: number;
  color?: string;
}): React.JSX.Element {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Polygon points="7,4.5 19.5,12 7,19.5" fill={color} />
    </Svg>
  );
}

function PauseIcon({
  size = 17,
  color = '#FFFFFF',
}: {
  size?: number;
  color?: string;
}): React.JSX.Element {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Rect x="6" y="4.5" width="4.2" height="15" rx="1.4" fill={color} />
      <Rect x="13.8" y="4.5" width="4.2" height="15" rx="1.4" fill={color} />
    </Svg>
  );
}

function SkipPrevIcon({
  size = 16,
  color,
}: {
  size?: number;
  color: string;
}): React.JSX.Element {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Line
        x1="6"
        y1="6"
        x2="6"
        y2="18"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
      />
      <Polygon
        points="18,6.5 9.5,12 18,17.5"
        fill={color}
        stroke={color}
        strokeWidth={1.2}
        strokeLinejoin="round"
      />
    </Svg>
  );
}

function SkipNextIcon({
  size = 16,
  color,
}: {
  size?: number;
  color: string;
}): React.JSX.Element {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Polygon
        points="6,6.5 14.5,12 6,17.5"
        fill={color}
        stroke={color}
        strokeWidth={1.2}
        strokeLinejoin="round"
      />
      <Line
        x1="18"
        y1="6"
        x2="18"
        y2="18"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
      />
    </Svg>
  );
}

function CloseIcon({
  size = 14,
  color,
}: {
  size?: number;
  color: string;
}): React.JSX.Element {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M6 6l12 12M18 6L6 18"
        stroke={color}
        strokeWidth={2.1}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

function formatRateLabel(rate: AudiobookRate): string {
  return rate === 1 ? '1.0x' : `${rate}x`;
}

function formatSleepLabel(
  sleepOption: AudiobookSleepOption,
  remainingSleepMinutes?: number | null,
): string {
  if (sleepOption === null) {
    return '关闭定时';
  }
  if (sleepOption === 'chapter_end') {
    return '读完本章';
  }
  if (
    typeof remainingSleepMinutes === 'number' &&
    Number.isFinite(remainingSleepMinutes) &&
    remainingSleepMinutes > 0
  ) {
    return `剩${Math.ceil(remainingSleepMinutes)}分`;
  }
  return `${sleepOption}分`;
}

function formatSleepAccessibilityLabel(
  sleepOption: AudiobookSleepOption,
  remainingSleepMinutes?: number | null,
): string {
  if (sleepOption === null) {
    return '定时关闭：已关闭，点击切换定时';
  }
  if (sleepOption === 'chapter_end') {
    return '定时关闭：读完本章后停止，点击切换定时';
  }
  if (
    typeof remainingSleepMinutes === 'number' &&
    Number.isFinite(remainingSleepMinutes) &&
    remainingSleepMinutes > 0
  ) {
    return `定时关闭：${sleepOption}分钟，剩余约${Math.ceil(remainingSleepMinutes)}分钟，点击切换定时`;
  }
  return `定时关闭：${sleepOption}分钟，点击切换定时`;
}

export function AudiobookBar({
  visible,
  nightMode = false,
  playbackState,
  chapterTitle,
  currentParagraphIndex,
  totalParagraphs,
  progressLabel,
  buffering = false,
  sectionCompleted = false,
  onNextSection,
  rate,
  sleepOption,
  remainingSleepMinutes,
  onLocate,
  freeScroll,
  onTogglePlay,
  onCycleRate,
  onCycleSleep,
  onPrevParagraph,
  onNextParagraph,
  onClose,
}: AudiobookBarProps): React.JSX.Element | null {
  const { isWide, isCompact } = useResponsiveLayout();
  const reduceMotion = useReduceMotion();
  const useNativeDriver = Platform.OS !== 'web';
  const palette = nightMode ? NIGHT_PALETTE : DAY_PALETTE;
  const frostedTokens = nightMode ? FROSTED_GLASS_THEMES.dark : FROSTED_GLASS_THEMES.paper;
  const nativeCapsuleBg = useNativeGlassContainerBg(frostedTokens.glassPillFallback);

  const [mounted, setMounted] = useState<boolean>(visible);
  const visibleRef = useRef<boolean>(visible);
  visibleRef.current = visible;

  const opacity = useRef(new Animated.Value(visible ? 1 : 0)).current;
  const translateY = useRef(
    new Animated.Value(visible || reduceMotion ? 0 : ENTER_TRANSLATE_Y),
  ).current;

  useEffect(() => {
    opacity.stopAnimation();
    translateY.stopAnimation();

    if (visible) {
      setMounted(true);

      if (reduceMotion) {
        opacity.setValue(1);
        translateY.setValue(0);
        return;
      }

      opacity.setValue(0);
      translateY.setValue(ENTER_TRANSLATE_Y);

      const enterAnim = Animated.parallel([
        Animated.timing(opacity, {
          toValue: 1,
          duration: ENTER_MS,
          easing: Easing.out(Easing.cubic),
          useNativeDriver,
        }),
        Animated.timing(translateY, {
          toValue: 0,
          duration: ENTER_MS,
          easing: Easing.out(Easing.cubic),
          useNativeDriver,
        }),
      ]);
      enterAnim.start();
      return () => {
        enterAnim.stop();
      };
    }

    if (!mounted) {
      return;
    }

    if (reduceMotion) {
      opacity.setValue(0);
      translateY.setValue(0);
      setMounted(false);
      return;
    }

    const exitAnim = Animated.parallel([
      Animated.timing(opacity, {
        toValue: 0,
        duration: EXIT_MS,
        easing: Easing.in(Easing.quad),
        useNativeDriver,
      }),
      Animated.timing(translateY, {
        toValue: ENTER_TRANSLATE_Y,
        duration: EXIT_MS,
        easing: Easing.in(Easing.quad),
        useNativeDriver,
      }),
    ]);
    exitAnim.start(({ finished }) => {
      if (finished && !visibleRef.current) {
        setMounted(false);
      }
    });
    return () => {
      exitAnim.stop();
    };
  }, [mounted, opacity, reduceMotion, translateY, useNativeDriver, visible]);

  if (!mounted) {
    return null;
  }

  const safeTotal = Math.max(0, Math.floor(totalParagraphs));
  const clampedIndex =
    safeTotal > 0
      ? Math.min(safeTotal - 1, Math.max(0, Math.floor(currentParagraphIndex)))
      : 0;
  const displayIndex = safeTotal > 0 ? clampedIndex + 1 : 0;
  const progressRatio =
    safeTotal > 0 ? Math.min(1, Math.max(0, displayIndex / safeTotal)) : 0;
  const progressPercent = `${Math.round(progressRatio * 100)}%` as `${number}%`;

  const isPlaying = playbackState === 'playing';
  const canPrev = safeTotal > 0 && clampedIndex > 0;
  const canNext = safeTotal > 0 && clampedIndex < safeTotal - 1;
  const rateLabel = formatRateLabel(rate);
  const sleepLabel = formatSleepLabel(sleepOption, remainingSleepMinutes);
  const sleepActive = sleepOption !== null;
  const paragraphLabel =
    progressLabel?.trim() ||
    (safeTotal > 0 ? `第 ${displayIndex} / ${safeTotal} 段` : '准备朗读');

  return (
    <Animated.View
      accessibilityRole="toolbar"
      accessibilityLabel={`听书控制条，${chapterTitle || '当前章节'}，${paragraphLabel}`}
      style={[
        styles.capsule,
        isWide && styles.capsuleWide,
        isCompact && styles.capsuleCompact,
        getFrostedSurfaceStyle(
          frostedTokens,
          'pill',
          Platform.OS === 'web'
        ) as object,
        Platform.OS !== 'web' && { backgroundColor: nativeCapsuleBg },
        {
          borderColor: palette.containerBorder,
          opacity,
          transform: [{ translateY }],
          ...(Platform.OS === 'web' ? ({ userSelect: 'none' } as object) : null),
        },
      ]}
    >
      <FrostedGlassBackdrop
        variant={nightMode ? 'dark' : 'paper'}
        kind="pill"
        borderRadius={22}
        webStyleHandled
      />
      {/* 顶部细进度条 */}
      <View
        style={[styles.progressTrack, { backgroundColor: palette.trackBg, zIndex: 1 }]}
        accessibilityRole="progressbar"
        accessibilityValue={{
          min: 0,
          max: Math.max(1, safeTotal),
          now: displayIndex,
        }}
      >
        <View
          style={[
            styles.progressFill,
            {
              width: progressPercent,
              backgroundColor: palette.orange,
            },
          ]}
        />
      </View>

      {/* 上行：章节名 + 段落进度 + 关闭按钮 */}
      <View style={[styles.infoRow, styles.zAbove]}>
        <Pressable
          style={styles.chapterWrap}
          onPress={onLocate}
          accessibilityRole={onLocate ? 'button' : undefined}
          accessibilityLabel={onLocate ? '回到当前朗读段落并跟随朗读' : chapterTitle}
          hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
          disabled={!onLocate}
        >
          <View
            style={[
              styles.waveBadge,
              {
                backgroundColor: isPlaying
                  ? palette.accentSoft
                  : palette.pillBg,
              },
            ]}
          >
            <SoundWaveIcon
              size={14}
              color={isPlaying ? palette.orange : palette.textMuted}
              strokeWidth={2.4}
            />
          </View>
          <Text
            selectable={false}
            style={[
              styles.chapterTitle,
              isCompact && styles.chapterTitleCompact,
              { color: freeScroll ? palette.accent : palette.textPrimary },
            ]}
            numberOfLines={1}
            ellipsizeMode="tail"
          >
            {freeScroll && onLocate
              ? '回到朗读处'
              : sectionCompleted && !isPlaying
                ? `本节已读完 · ${chapterTitle.trim() || '当前章节'}`
                : chapterTitle.trim() || '当前章节'}
          </Text>
        </Pressable>

        <View style={styles.metaRight}>
          {sectionCompleted && !isPlaying && onNextSection ? (
            <Pressable
              onPress={onNextSection}
              accessibilityRole="button"
              accessibilityLabel="继续朗读下一节"
              style={({ pressed }) => [
                styles.nextSectionChip,
                {
                  backgroundColor: pressed ? palette.accentSolidPressed : palette.accentSoft,
                  borderColor: palette.accentBorder,
                },
              ]}
            >
              <Text
                selectable={false}
                style={[styles.nextSectionChipText, { color: palette.accent }]}
                numberOfLines={1}
              >
                读下一节
              </Text>
            </Pressable>
          ) : (
            <Text
              selectable={false}
              style={[
                styles.paragraphCounter,
                isCompact && styles.paragraphCounterCompact,
                { color: palette.textSecondary },
              ]}
              numberOfLines={1}
            >
              {paragraphLabel}
            </Text>
          )}
          <Pressable
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel="关闭听书控制条"
            hitSlop={8}
            style={({ pressed }) => [
              styles.closeBtn,
              {
                backgroundColor: pressed
                  ? palette.closePressed
                  : palette.closeBg,
              },
            ]}
          >
            <CloseIcon size={13} color={palette.textSecondary} />
          </Pressable>
        </View>
      </View>

      {/* 下行：倍速 + 上一段/播放暂停/下一段 + 定时关闭 */}
      <View style={[styles.controlsRow, isCompact && styles.controlsRowCompact, styles.zAbove]}>
        {/* 倍速循环 */}
        <Pressable
          onPress={onCycleRate}
          accessibilityRole="button"
          accessibilityLabel={`朗读语速 ${rateLabel}，点击切换倍速`}
          style={({ pressed }) => [
            styles.pillBtn,
            isCompact && styles.pillBtnCompact,
            {
              backgroundColor: pressed ? palette.pillPressed : palette.pillBg,
              borderColor: palette.pillBorder,
            },
          ]}
        >
          <Text
            selectable={false}
            style={[
              styles.pillBtnText,
              isCompact && styles.pillBtnTextCompact,
              { color: palette.textPrimary },
            ]}
            numberOfLines={1}
          >
            {rateLabel}
          </Text>
        </Pressable>

        {/* 中央主控：上一段 / 播放暂停 / 下一段 */}
        <View style={styles.transportGroup}>
          <Pressable
            onPress={onPrevParagraph}
            disabled={!canPrev}
            accessibilityRole="button"
            accessibilityLabel="上一段"
            accessibilityState={{ disabled: !canPrev }}
            hitSlop={4}
            style={({ pressed }) => [
              styles.stepBtn,
              isCompact && styles.stepBtnCompact,
              {
                backgroundColor: pressed
                  ? palette.transportPressed
                  : palette.transportBg,
                opacity: canPrev ? 1 : 0.38,
              },
            ]}
          >
            <SkipPrevIcon size={15} color={palette.textPrimary} />
          </Pressable>

          <Pressable
            onPress={onTogglePlay}
            accessibilityRole="button"
            accessibilityLabel={isPlaying ? '暂停朗读' : '开始朗读'}
            style={({ pressed }) => [
              styles.playBtn,
              isCompact && styles.playBtnCompact,
              {
                backgroundColor: pressed
                  ? palette.accentSolidPressed
                  : palette.accentSolid,
              },
            ]}
          >
            {buffering && isPlaying ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : isPlaying ? (
              <PauseIcon size={17} color="#FFFFFF" />
            ) : (
              <PlayIcon size={17} color="#FFFFFF" />
            )}
          </Pressable>

          <Pressable
            onPress={onNextParagraph}
            disabled={!canNext}
            accessibilityRole="button"
            accessibilityLabel="下一段"
            accessibilityState={{ disabled: !canNext }}
            hitSlop={4}
            style={({ pressed }) => [
              styles.stepBtn,
              isCompact && styles.stepBtnCompact,
              {
                backgroundColor: pressed
                  ? palette.transportPressed
                  : palette.transportBg,
                opacity: canNext ? 1 : 0.38,
              },
            ]}
          >
            <SkipNextIcon size={15} color={palette.textPrimary} />
          </Pressable>
        </View>

        {/* 定时关闭循环 */}
        <Pressable
          onPress={onCycleSleep}
          accessibilityRole="button"
          accessibilityLabel={formatSleepAccessibilityLabel(
            sleepOption,
            remainingSleepMinutes,
          )}
          style={({ pressed }) => [
            styles.pillBtn,
            styles.sleepPillBtn,
            isCompact && styles.pillBtnCompact,
            {
              backgroundColor: sleepActive
                ? palette.accentSoft
                : pressed
                  ? palette.pillPressed
                  : palette.pillBg,
              borderColor: sleepActive
                ? palette.accentBorder
                : palette.pillBorder,
            },
          ]}
        >
          <Text
            selectable={false}
            style={[
              styles.pillBtnText,
              isCompact && styles.pillBtnTextCompact,
              { color: sleepActive ? palette.accent : palette.textSecondary },
            ]}
            numberOfLines={1}
          >
            {sleepLabel}
          </Text>
        </Pressable>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  capsule: {
    position: 'relative',
    width: '100%',
    borderRadius: 22,
    borderWidth: 1,
    overflow: 'hidden',
    paddingHorizontal: 14,
    paddingTop: 11,
    paddingBottom: 11,
    gap: 9,
    shadowColor: '#1E1A16',
    shadowOpacity: 0.12,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 6 },
    elevation: 8,
  },
  zAbove: { zIndex: 1 },
  capsuleWide: {
    maxWidth: 680,
    alignSelf: 'center',
    paddingHorizontal: 18,
  },
  capsuleCompact: {
    paddingHorizontal: 11,
    paddingTop: 10,
    paddingBottom: 10,
    gap: 8,
  },
  progressTrack: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 3,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderTopRightRadius: 2,
    borderBottomRightRadius: 2,
  },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  chapterWrap: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  waveBadge: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  chapterTitle: {
    flex: 1,
    minWidth: 0,
    fontSize: 13.5,
    lineHeight: 18,
    fontWeight: '600',
  },
  chapterTitleCompact: {
    fontSize: 12.5,
  },
  metaRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  paragraphCounter: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500',
  },
  paragraphCounterCompact: {
    fontSize: 11,
  },
  nextSectionChip: {
    borderWidth: 1,
    borderRadius: radius.pill,
    paddingHorizontal: 10,
    paddingVertical: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  nextSectionChipText: {
    fontSize: 11.5,
    lineHeight: 15,
    fontWeight: '700',
  },
  closeBtn: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  controlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  controlsRowCompact: {
    gap: 5,
  },
  pillBtn: {
    minHeight: 34,
    minWidth: 54,
    borderWidth: 1,
    borderRadius: radius.pill,
    paddingHorizontal: 11,
    paddingVertical: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sleepPillBtn: {
    minWidth: 74,
  },
  pillBtnCompact: {
    minHeight: 32,
    minWidth: 46,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  pillBtnText: {
    fontSize: 12.5,
    lineHeight: 16,
    fontWeight: '600',
  },
  pillBtnTextCompact: {
    fontSize: 11.5,
  },
  transportGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  stepBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepBtnCompact: {
    width: 32,
    height: 32,
    borderRadius: 16,
  },
  playBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playBtnCompact: {
    width: 38,
    height: 38,
    borderRadius: 19,
  },
});
