import React from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import type { MoodScore } from '../domain/types';
import { colors } from '../theme/tokens';
import {
  CheckIcon,
  ChevronIcon,
  MoodFaceIcon,
  WarmFlameIcon,
} from './Icons';
import { PaperCard, useResponsiveLayout } from './ScreenShell';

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
  const resolvedDays =
    weekDays && weekDays.length > 0
      ? weekDays
      : buildDefaultWeekDays(streak, referenceDate ?? new Date());

  return (
    <PaperCard style={[styles.panel, style]}>
      {/* 顶部连胜标题与成长记录入口 */}
      <View style={styles.streakHeader}>
        <View style={styles.streakTitleRow}>
          <WarmFlameIcon size={isWide ? 24 : 21} />
          <Text style={[styles.streakLabel, isWide && styles.streakLabelWide]}>
            连续打卡
          </Text>
          <Text style={[styles.streakNumber, isWide && styles.streakNumberWide]}>
            {Math.max(0, Math.floor(streak))}
          </Text>
          <Text style={[styles.streakLabel, isWide && styles.streakLabelWide]}>
            天
          </Text>
        </View>

        {onHistoryPress ? (
          <Pressable
            onPress={onHistoryPress}
            accessibilityRole="button"
            accessibilityLabel={historyLabel}
            style={({ pressed }) => [
              styles.historyLink,
              pressed && styles.historyLinkPressed,
            ]}
          >
            <Text style={styles.historyText}>{historyLabel}</Text>
            <ChevronIcon size={15} color="#766E65" />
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
                style={[styles.dayLabel, isToday && styles.dayLabelToday]}
                numberOfLines={1}
              >
                {day.label}
              </Text>
              <View
                style={[
                  styles.dayBadgeOuter,
                  isToday && styles.dayBadgeTodayRing,
                ]}
              >
                <View
                  style={[
                    styles.dayBadge,
                    day.checked ? styles.dayBadgeChecked : styles.dayBadgeIdle,
                    isToday && styles.dayBadgeToday,
                  ]}
                >
                  {day.checked ? (
                    <CheckIcon
                      size={13}
                      color={isToday ? '#FFFFFF' : '#D9752E'}
                      strokeWidth={2.5}
                    />
                  ) : (
                    <Text
                      style={[
                        styles.dayNumberText,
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
      <View style={styles.feelingSection}>
        <Text style={[styles.feelingTitle, isWide && styles.feelingTitleWide]}>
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
                    isSelected && styles.moodRingSelected,
                  ]}
                >
                  <MoodFaceIcon level={item.value} size={isWide ? 40 : 36} />
                </View>
                <Text
                  style={[
                    styles.moodLabel,
                    isWide && styles.moodLabelWide,
                    isSelected && styles.moodLabelSelected,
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
  );
}

const styles = StyleSheet.create({
  panel: {
    borderColor: '#EDE8DF',
  },
  streakHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  streakTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  streakLabel: {
    fontSize: 16,
    fontWeight: '600',
    color: colors.text.primary,
  },
  streakLabelWide: {
    fontSize: 18,
  },
  streakNumber: {
    fontSize: 21,
    fontWeight: '700',
    color: '#CC5E1A',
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
    color: '#766E65',
    fontWeight: '500',
  },
  weekGrid: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 14,
    marginBottom: 16,
  },
  dayCell: {
    flex: 1,
    alignItems: 'center',
    gap: 6,
  },
  dayLabel: {
    fontSize: 11,
    color: '#796F65',
  },
  dayLabelToday: {
    color: '#B95518',
    fontWeight: '600',
  },
  dayBadgeOuter: {
    padding: 3,
    borderRadius: 999,
  },
  dayBadgeTodayRing: {
    backgroundColor: '#FFF1DF',
  },
  dayBadge: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayBadgeChecked: {
    backgroundColor: '#FFF1DF',
  },
  dayBadgeIdle: {
    backgroundColor: colors.bg.subtle,
  },
  dayBadgeToday: {
    backgroundColor: '#ED843C',
  },
  dayNumberText: {
    fontSize: 11,
    fontWeight: '500',
    color: colors.text.secondary,
    fontVariant: ['tabular-nums'],
  },
  dayNumberToday: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  feelingSection: {
    paddingTop: 15,
    borderTopWidth: 1,
    borderTopColor: '#EFECE4',
  },
  feelingTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.text.primary,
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
    alignItems: 'center',
    gap: 5,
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
  moodRingSelected: {
    borderColor: '#F59643',
    backgroundColor: '#FFF8EF',
  },
  moodLabel: {
    fontSize: 12,
    color: '#796F65',
  },
  moodLabelWide: {
    fontSize: 13,
  },
  moodLabelSelected: {
    color: '#B55315',
    fontWeight: '600',
  },
});
