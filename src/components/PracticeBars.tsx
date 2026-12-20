import React from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Svg, {
  Defs,
  Line,
  LinearGradient,
  Path,
  Stop,
  Text as SvgText,
} from 'react-native-svg';
import { colors } from '../theme/tokens';
import { ChevronIcon } from './Icons';
import { PaperCard, useResponsiveLayout } from './ScreenShell';

export interface PracticeMetricItem {
  value: string;
  label: string;
}

export interface PracticeBarsProps {
  /** 近 7 天每日开口时长（分钟），最后一项为今天 */
  dailyMinutes: readonly number[];
  /** 可选自定义 7 天横轴标签 */
  dayLabels?: readonly string[];
  /** 可选参考星期（0=周日..6=周六），用于自动推算横轴标签 */
  todayWeekday?: number;
  /** 近 7 天累计分钟数（省略时自动累加 dailyMinutes） */
  totalMinutes?: number;
  /** 平均语速（字/分），null 时显示「待记录」 */
  avgWordsPerMin?: number | null;
  /** 平均松弛度（1..5） */
  avgRelaxationScore?: number | null;
  /** 可选自定义第三指标文案（如 '+18%'），优先于 avgRelaxationScore */
  thirdMetricValue?: string;
  thirdMetricLabel?: string;
  /** 可选完全自定义底部 3 项汇总指标 */
  metrics?: readonly [PracticeMetricItem, PracticeMetricItem, PracticeMetricItem];
  title?: string;
  actionLabel?: string;
  onActionPress?: () => void;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}

const WEEKDAY_CHARS = ['日', '一', '二', '三', '四', '五', '六'] as const;

const CHART_W = 336;
const CHART_H = 160;
const PLOT_TOP = 24;
const PLOT_BOTTOM = 132;
const PLOT_HEIGHT = PLOT_BOTTOM - PLOT_TOP;

function normalizeSevenDays(raw: readonly number[]): number[] {
  const padded = raw.slice(-7).map((n) => (Number.isFinite(n) && n > 0 ? Math.round(n) : 0));
  while (padded.length < 7) {
    padded.unshift(0);
  }
  return padded;
}

function defaultSevenLabels(todayWeekday: number): string[] {
  return Array.from({ length: 7 }, (_, index) => {
    if (index === 6) return '今天';
    const dayIdx = (todayWeekday + index + 1) % 7;
    const ch = WEEKDAY_CHARS[dayIdx] ?? '日';
    return `周${ch}`;
  });
}

/** 绘制顶部大圆角、底部微圆角的柱形路径（还原 border-radius: 9px 9px 3px 3px） */
function roundedBarPath(
  x: number,
  y: number,
  w: number,
  h: number,
  topR = 8,
  bottomR = 3,
): string {
  const safeH = Math.max(4, h);
  const tr = Math.min(topR, w / 2, safeH / 2);
  const br = Math.min(bottomR, w / 2, safeH / 2);
  const right = x + w;
  const bottom = y + safeH;

  return [
    `M ${x + tr} ${y}`,
    `L ${right - tr} ${y}`,
    `Q ${right} ${y} ${right} ${y + tr}`,
    `L ${right} ${bottom - br}`,
    `Q ${right} ${bottom} ${right - br} ${bottom}`,
    `L ${x + br} ${bottom}`,
    `Q ${x} ${bottom} ${x} ${bottom - br}`,
    `L ${x} ${y + tr}`,
    `Q ${x} ${y} ${x + tr} ${y}`,
    'Z',
  ].join(' ');
}

export function PracticeBars({
  dailyMinutes,
  dayLabels,
  todayWeekday,
  totalMinutes,
  avgWordsPerMin = null,
  avgRelaxationScore = null,
  thirdMetricValue,
  thirdMetricLabel,
  metrics,
  title = '开口时长',
  actionLabel = '去练习',
  onActionPress,
  style,
  accessibilityLabel = '近七天开口时长柱状图',
}: PracticeBarsProps): React.JSX.Element {
  const { isWide } = useResponsiveLayout();
  const values = normalizeSevenDays(dailyMinutes);
  const resolvedWeekday = todayWeekday ?? new Date().getDay();
  const labels =
    dayLabels && dayLabels.length === 7
      ? [...dayLabels]
      : defaultSevenLabels(resolvedWeekday);

  const maxMinutes = Math.max(...values, 1);
  const computedTotal =
    totalMinutes ?? values.reduce((acc, item) => acc + item, 0);

  const resolvedMetrics: readonly [
    PracticeMetricItem,
    PracticeMetricItem,
    PracticeMetricItem,
  ] = metrics ?? [
    {
      value: `${computedTotal} 分钟`,
      label: '近七天累计',
    },
    {
      value:
        avgWordsPerMin !== null && Number.isFinite(avgWordsPerMin)
          ? `${Math.round(avgWordsPerMin)} 字/分`
          : '待记录',
      label: '平均语速',
    },
    {
      value:
        thirdMetricValue ??
        (avgRelaxationScore !== null && Number.isFinite(avgRelaxationScore)
          ? `${avgRelaxationScore.toFixed(1)} / 5`
          : '待积累'),
      label: thirdMetricLabel ?? '平均松弛度',
    },
  ];

  const colWidth = CHART_W / 7;
  const barWidth = 26;
  const gridLines = [0.33, 0.66, 1] as const;

  return (
    <PaperCard variant="sage" style={[styles.cardWrap, style]}>
      <View style={styles.headerRow}>
        <Text style={[styles.headerTitle, isWide && styles.headerTitleWide]}>
          {title}
        </Text>
        {onActionPress ? (
          <Pressable
            onPress={onActionPress}
            accessibilityRole="button"
            accessibilityLabel={actionLabel}
            style={({ pressed }) => [
              styles.actionLink,
              pressed && styles.actionLinkPressed,
            ]}
          >
            <Text style={styles.actionText}>{actionLabel}</Text>
            <ChevronIcon size={15} color={colors.text.secondary} />
          </Pressable>
        ) : null}
      </View>

      <View
        style={[styles.chartWrap, { aspectRatio: CHART_W / CHART_H }]}
        accessible
        accessibilityRole="image"
        accessibilityLabel={accessibilityLabel}
      >
        <Svg
          width="100%"
          height="100%"
          viewBox={`0 0 ${CHART_W} ${CHART_H}`}
        >
          <Defs>
            <LinearGradient id="sageBarGrad" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0%" stopColor="#84C1A2" />
              <Stop offset="100%" stopColor="#D3EADD" />
            </LinearGradient>
            <LinearGradient id="sageTodayGrad" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0%" stopColor="#54A77F" />
              <Stop offset="100%" stopColor="#7EBD96" />
            </LinearGradient>
          </Defs>

          {/* 背景细水平网格线 */}
          {gridLines.map((ratio) => {
            const y = PLOT_BOTTOM - PLOT_HEIGHT * ratio;
            return (
              <Line
                key={`grid-${ratio}`}
                x1={4}
                y1={y.toFixed(1)}
                x2={CHART_W - 4}
                y2={y.toFixed(1)}
                stroke="#E3EDE6"
                strokeWidth={1}
              />
            );
          })}
          <Line
            x1={4}
            y1={PLOT_BOTTOM}
            x2={CHART_W - 4}
            y2={PLOT_BOTTOM}
            stroke="#E3EDE6"
            strokeWidth={1}
          />

          {/* 7 根鼠尾草绿渐变柱 */}
          {values.map((minutes, index) => {
            const isToday = index === 6;
            const centerX = colWidth * index + colWidth / 2;
            const x = centerX - barWidth / 2;
            const ratio = minutes > 0 ? minutes / maxMinutes : 0;
            const barHeight = minutes > 0 ? Math.max(10, Math.round(PLOT_HEIGHT * ratio)) : 4;
            const y = PLOT_BOTTOM - barHeight;
            const dayLabel = labels[index] ?? '';

            return (
              <React.Fragment key={`bar-${index}`}>
                <Path
                  d={roundedBarPath(x, y, barWidth, barHeight, minutes > 0 ? 8 : 2, 3)}
                  fill={
                    minutes === 0
                      ? '#E5EFE8'
                      : isToday
                        ? 'url(#sageTodayGrad)'
                        : 'url(#sageBarGrad)'
                  }
                />
                <SvgText
                  x={centerX.toFixed(1)}
                  y={(y - 7).toFixed(1)}
                  textAnchor="middle"
                  fill={isToday ? '#286E51' : '#3F765D'}
                  fontSize={12.5}
                  fontWeight="600"
                >
                  {minutes}
                </SvgText>
                <SvgText
                  x={centerX.toFixed(1)}
                  y={CHART_H - 6}
                  textAnchor="middle"
                  fill={isToday ? '#286E51' : colors.text.secondary}
                  fontSize={11.5}
                  fontWeight={isToday ? '600' : '400'}
                >
                  {dayLabel}
                </SvgText>
              </React.Fragment>
            );
          })}
        </Svg>
      </View>

      {/* 底部 3 指标汇总条 */}
      <View style={styles.summaryGrid}>
        {resolvedMetrics.map((metric) => (
          <View key={metric.label} style={styles.summaryCell}>
            <Text style={[styles.summaryVal, isWide && styles.summaryValWide]}>
              {metric.value}
            </Text>
            <Text style={[styles.summaryLbl, isWide && styles.summaryLblWide]}>
              {metric.label}
            </Text>
          </View>
        ))}
      </View>
    </PaperCard>
  );
}

const styles = StyleSheet.create({
  cardWrap: {
    justifyContent: 'space-between',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 6,
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: '600',
    color: colors.text.primary,
  },
  headerTitleWide: {
    fontSize: 19,
  },
  actionLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    minHeight: 32,
    paddingHorizontal: 4,
  },
  actionLinkPressed: {
    opacity: 0.72,
  },
  actionText: {
    fontSize: 12.5,
    color: colors.text.secondary,
    fontWeight: '500',
  },
  chartWrap: {
    width: '100%',
    marginVertical: 8,
  },
  summaryGrid: {
    flexDirection: 'row',
    borderTopWidth: 1,
    borderTopColor: '#E2EDE6',
    paddingTop: 12,
    marginTop: 6,
    gap: 6,
  },
  summaryCell: {
    flex: 1,
    alignItems: 'center',
  },
  summaryVal: {
    fontSize: 15,
    fontWeight: '700',
    color: '#286E51',
    fontVariant: ['tabular-nums'],
  },
  summaryValWide: {
    fontSize: 19,
  },
  summaryLbl: {
    fontSize: 11,
    color: colors.text.secondary,
    marginTop: 3,
  },
  summaryLblWide: {
    fontSize: 12.5,
  },
});
