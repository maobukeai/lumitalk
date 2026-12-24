import React from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import type { MoodScore } from '../domain/types';
import { resolveTouchHitSlop } from '../theme/tokens';
import {
  CheckIcon,
  ChevronIcon,
  MoodFaceIcon,
  WarmFlameIcon,
} from './Icons';
import { PaperCard, useResponsiveLayout } from './ScreenShell';
import { useAppTheme } from './useAppTheme';

export interface MoodPickerDay {
  /** 如 '周一' 或 '今天' */
  label: string;
  /** 日期数字（未打卡时显示） */
  dayNumber: number;
  /** 是否已打卡 */
  checked: boolean;
  /** 是否为今天 */
  isToday?: boolean;
}

export interface MoodPickerProps {
  /** 连续打卡天数 */
  streak: number;
  /** 当前已选心情（1..5 或 null） */
  selectedMood: MoodScore | null;
  /** 选择心情回调 */
  onSelectMood: (mood: MoodScore) => void;
  /** 可选自定义近 7 天打卡明细；未传时根据 streak 与 referenceDate 自动生成 */
  weekDays?: readonly MoodPickerDay[];
  /** 可选参考日期，默认当前日期 */
  referenceDate?: Date;
  /** 右上角「成长记录」跳转 */
  onHistoryPress?: () => void;
  historyLabel?: string;
  promptTitle?: string;
  style?: StyleProp<ViewStyle>;
}

interface MoodOptionMeta {
  readonly value: MoodScore;
  readonly label: string;
}

const MOOD_OPTIONS: readonly MoodOptionMeta[] = [
  { value: 1, label: '低落' },
  { value: 2, label: '紧绷' },
  { value: 3, label: '平稳' },
  { value: 4, label: '轻快' },
  { value: 5, label: '晴朗' },
];

const WEEKDAY_CHARS = ['日', '一', '二', '三', '四', '五', '六'] as const;

function buildDefaultWeekDays(
  streak: number,
  referenceDate: Date,
): MoodPickerDay[] {
  const safeStreak = Math.max(0, Math.min(7, Math.floor(streak)));
  return Array.from({ length: 7 }, (_, index) => {
    const d = new Date(referenceDate);
    d.setDate(d.getDate() - 6 + index);
    const isToday = index === 6;
    const weekdayChar = WEEKDAY_CHARS[d.getDay()] ?? '日';
    return {
      label: isToday ? '今天' : `周${weekdayChar}`,
      dayNumber: d.getDate(),
      checked: index >= 7 - safeStreak,
      isToday,
    };
  });
}

export function MoodPicker({
  streak,
  selectedMood,
  onSelectMood,
  weekDays,
  referenceDate,
  onHistoryPress,
  historyLabel = '成长记录',
  promptTitle = '此刻心情如何？',
  style,
}: MoodPickerProps): React.JSX.Element {
  const { isWide } = useResponsiveLayout();
  const { palette, isDark } = useAppTheme();
  const webCardLiftAttr =
    Platform.OS === 'web' ? ({ dataSet: { cardLift: '1' } } as Record<string, unknown>) : {};
  const resolvedDays =
    weekDays && weekDays.length > 0
      ? weekDays
      : buildDefaultWeekDays(streak, referenceDate ?? new Date());

  return (
    <View {...webCardLiftAttr}>
      <PaperCard
        style={[
          styles.panel,
          { borderColor: isDark ? palette.hairlineStrong : '#EDE8DF' },
          style,
        ]}
      >
        {/* 顶部连胜标题与成长记录入口 */}
        <View style={styles.streakHeader}>
          <View style={styles.streakTitleRow}>
            <WarmFlameIcon size={isWide ? 24 : 21} />
            <Text style={[styles.streakLabel, isWide && styles.streakLabelWide, { color: palette.ink }]}>
              连续打卡
            </Text>
            <Text style={[styles.streakNumber, isWide && styles.streakNumberWide, { color: isDark ? palette.warm : '#CC5E1A' }]}>
              {Math.max(0, Math.floor(streak))}
            </Text>
            <Text style={[styles.streakLabel, isWide && styles.streakLabelWide, { color: palette.ink }]}>
              天
            </Text>
          </View>

          {onHistoryPress ? (
            <Pressable
              onPress={onHistoryPress}
              hitSlop={resolveTouchHitSlop(32)}
              accessibilityRole="button"
              accessibilityLabel={historyLabel}
              style={({ pressed }) => [
                styles.historyLink,
                pressed && styles.historyLinkPressed,
              ]}
            >
              <Text style={[styles.historyText, { color: palette.muted }]}>{historyLabel}</Text>
              <ChevronIcon size={15} color={palette.muted} />
            </Pressable>
          ) : null}
        </View>

        {/* 7 天打卡节奏条 */}
        <View style={styles.weekGrid} accessibilityLabel="最近七天打卡">
          {resolvedDays.map((day, idx) => {
            const isToday = Boolean(day.isToday);
            return (
              <View key={`${day.label}-${idx}`} style={styles.dayCell}>
                <Text
                  style={[
                    styles.dayLabel,
                    { color: palette.muted },
                    isToday && { color: isDark ? palette.warm : '#B95518', fontWeight: '600' },
                  ]}
                  numberOfLines={1}
                >
                  {day.label}
                </Text>
                <View
                  style={[
                    styles.dayBadgeOuter,
                    isToday && { backgroundColor: isDark ? palette.warmSoft : '#FFF1DF' },
                  ]}
                >
                  <View
                    style={[
                      styles.dayBadge,
                      day.checked
                        ? { backgroundColor: isDark ? palette.warmSoft : '#FFF1DF' }
                        : { backgroundColor: palette.surfaceSubtle },
                      isToday && { backgroundColor: isDark ? palette.warm : '#ED843C' },
                    ]}
                  >
                    {day.checked ? (
                      <CheckIcon
                        size={13}
                        color={isToday ? '#FFFFFF' : isDark ? palette.warm : '#D9752E'}
                        strokeWidth={2.5}
                      />
                    ) : (
                      <Text
                        style={[
                          styles.dayNumberText,
                          { color: palette.muted },
                          isToday && styles.dayNumberToday,
                        ]}
                      >
                        {day.dayNumber}
                      </Text>
                    )}
                  </View>
                </View>
              </View>
            );
          })}
        </View>

        {/* 5 档柔彩手绘情绪选择器 */}
        <View style={[styles.feelingSection, { borderTopColor: isDark ? palette.hairline : '#EFECE4' }]}>
          <Text style={[styles.feelingTitle, isWide && styles.feelingTitleWide, { color: palette.ink }]}>
            {promptTitle}
          </Text>
          <View style={styles.moodsRow} accessibilityLabel="记录心情">
            {MOOD_OPTIONS.map((item) => {
              const isSelected = selectedMood === item.value;
              return (
                <Pressable
                  key={item.value}
                  onPress={() => onSelectMood(item.value)}
                  accessibilityRole="button"
                  accessibilityLabel={`心情：${item.label}`}
                  accessibilityState={{ selected: isSelected }}
                  style={({ pressed }) => [
                    styles.moodItem,
                    pressed && styles.moodItemPressed,
                  ]}
                >
                  <View
                    style={[
                      styles.moodRing,
                      isWide && styles.moodRingWide,
                      isSelected && {
                        borderColor: isDark ? palette.warm : '#F59643',
                        backgroundColor: isDark ? palette.warmSoft : '#FFF8EF',
                      },
                    ]}
                  >
                    <MoodFaceIcon level={item.value} size={isWide ? 40 : 36} />
                  </View>
                  <Text
                    style={[
                      styles.moodLabel,
                      isWide && styles.moodLabelWide,
                      { color: palette.muted },
                      isSelected && {
                        color: isDark ? palette.warm : '#B55315',
                        fontWeight: '600',
                      },
                    ]}
                  >
                    {item.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      </PaperCard>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {},
  streakHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  streakTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  streakLabel: {
    fontSize: 16,
    fontWeight: '600',
  },
  streakLabelWide: {
    fontSize: 18,
  },
  streakNumber: {
    fontSize: 21,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    marginHorizontal: 1,
  },
  streakNumberWide: {
    fontSize: 24,
  },
  historyLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    minHeight: 32,
    paddingHorizontal: 4,
  },
  historyLinkPressed: {
    opacity: 0.72,
  },
  historyText: {
    fontSize: 12.5,
    fontWeight: '500',
  },
  weekGrid: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 16,
    marginBottom: 16,
  },
  dayCell: {
    flex: 1,
    alignItems: 'center',
    gap: 6,
  },
  dayLabel: {
    fontSize: 12,
  },
  dayBadgeOuter: {
    padding: 3,
    borderRadius: 999,
  },
  dayBadge: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayNumberText: {
    fontSize: 12,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
  dayNumberToday: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  feelingSection: {
    paddingTop: 16,
    borderTopWidth: 1,
  },
  feelingTitle: {
    fontSize: 14,
    fontWeight: '600',
  },
  feelingTitleWide: {
    fontSize: 15.5,
  },
  moodsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 12,
  },
  moodItem: {
    flex: 1,
    minHeight: 44,
    alignItems: 'center',
    gap: 6,
  },
  moodItemPressed: {
    transform: [{ scale: 0.94 }],
  },
  moodRing: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 2,
    borderColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  moodRingWide: {
    width: 48,
    height: 48,
    borderRadius: 24,
  },
  moodLabel: {
    fontSize: 12,
  },
  moodLabelWide: {
    fontSize: 13,
  },
});
