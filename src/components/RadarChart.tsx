import React from 'react';
import {
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Svg, {
  Circle,
  Line,
  Polygon,
  Text as SvgText,
} from 'react-native-svg';
import {
  DIMENSIONS,
  DIMENSION_META,
  type Dimension,
  type RadarScores,
} from '../domain/types';
import { colors } from '../theme/tokens';
import { Badge, PaperCard } from './ScreenShell';

export interface RadarStatItem {
  value: string;
  label: string;
}

export interface RadarChartProps {
  scores: RadarScores;
  /** SVG 渲染宽度上限（默认 352，随容器自适应） */
  maxWidth?: number;
  /** 是否显示外圈刻度数值（33 / 66 / 100） */
  showScaleTicks?: boolean;
  /** 可选：若提供标题/XP/底部统计则包裹为完整卡片 */
  title?: string;
  totalXp?: number;
  stats?: readonly RadarStatItem[];
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}

const VIEWBOX_WIDTH = 360;
const VIEWBOX_HEIGHT = 256;
const CX = 180;
const CY = 128;
const MAX_R = 74;
const RINGS = [0.33, 0.66, 1] as const;

function polarPoint(index: number, radius: number): readonly [number, number] {
  const angle = -Math.PI / 2 + (index * 2 * Math.PI) / DIMENSIONS.length;
  return [CX + radius * Math.cos(angle), CY + radius * Math.sin(angle)] as const;
}

function clampScore(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function getLabelPlacement(index: number): {
  anchor: 'start' | 'middle' | 'end';
  dx: number;
  dy: number;
} {
  if (index === 0) return { anchor: 'middle', dx: 0, dy: -6 };
  if (index === 3) return { anchor: 'middle', dx: 0, dy: 12 };
  if (index === 1 || index === 2) return { anchor: 'start', dx: 5, dy: 4 };
  return { anchor: 'end', dx: -5, dy: 4 };
}

export function RadarChart({
  scores,
  maxWidth = 356,
  showScaleTicks = true,
  title,
  totalXp,
  stats,
  style,
  accessibilityLabel = '6 维能力成长雷达图',
}: RadarChartProps): React.JSX.Element {
  const normalizedScores: Record<Dimension, number> = {
    sunshine: clampScore(scores.sunshine),
    expression: clampScore(scores.expression),
    empathy: clampScore(scores.empathy),
    cognition: clampScore(scores.cognition),
    charm: clampScore(scores.charm),
    care: clampScore(scores.care),
  };

  const dataPoints = DIMENSIONS.map((dim, idx) => {
    const score = normalizedScores[dim];
    const radius = Math.max(10, (score / 100) * MAX_R);
    return polarPoint(idx, radius);
  });

  const dataPolygon = dataPoints
    .map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`)
    .join(' ');

  const svgContent = (
    <View
      style={[
        styles.svgWrap,
        { maxWidth, aspectRatio: VIEWBOX_WIDTH / VIEWBOX_HEIGHT },
      ]}
      accessible
      accessibilityRole="image"
      accessibilityLabel={accessibilityLabel}
    >
      <Svg
        width="100%"
        height="100%"
        viewBox={`0 0 ${VIEWBOX_WIDTH} ${VIEWBOX_HEIGHT}`}
      >
        {/* 3 层六边形刻度圈 */}
        {RINGS.map((scale) => {
          const pts = DIMENSIONS.map((_, idx) => {
            const [x, y] = polarPoint(idx, MAX_R * scale);
            return `${x.toFixed(1)},${y.toFixed(1)}`;
          }).join(' ');
          return (
            <Polygon
              key={`ring-${scale}`}
              points={pts}
              fill="none"
              stroke={colors.border.subtle}
              strokeWidth={1}
            />
          );
        })}

        {/* 6 条维度坐标轴 */}
        {DIMENSIONS.map((dim, idx) => {
          const [x, y] = polarPoint(idx, MAX_R);
          return (
            <Line
              key={`axis-${dim}`}
              x1={CX}
              y1={CY}
              x2={x.toFixed(1)}
              y2={y.toFixed(1)}
              stroke={colors.border.subtle}
              strokeWidth={1}
            />
          );
        })}

        {/* 外圈刻度提示（沿中轴微距标注，不遮挡数据面） */}
        {showScaleTicks
          ? RINGS.map((scale) => {
              const tickVal = Math.round(scale * 100);
              const y = CY - MAX_R * scale + 3;
              return (
                <SvgText
                  key={`tick-${tickVal}`}
                  x={CX + 4}
                  y={y.toFixed(1)}
                  textAnchor="start"
                  fill={colors.text.muted}
                  fontSize={8.5}
                >
                  {tickVal}
                </SvgText>
              );
            })
          : null}

        {/* 暖阳橙能力覆盖多边形 */}
        <Polygon
          points={dataPolygon}
          fill={colors.brand.primary}
          fillOpacity={0.22}
          stroke={colors.brand.primary}
          strokeWidth={2}
          strokeLinejoin="round"
        />

        {/* 顶点圆点 */}
        {dataPoints.map(([x, y], idx) => (
          <Circle
            key={`dot-${DIMENSIONS[idx] ?? idx}`}
            cx={x.toFixed(1)}
            cy={y.toFixed(1)}
            r={3.6}
            fill={colors.brand.primary}
            stroke={colors.bg.surface}
            strokeWidth={1.5}
          />
        ))}

        {/* 6 维中文标签 + 数值（精确 textAnchor 防截断） */}
        {DIMENSIONS.map((dim, idx) => {
          const [x, y] = polarPoint(idx, MAX_R + 18);
          const { anchor, dx, dy } = getLabelPlacement(idx);
          const labelX = (x + dx).toFixed(1);
          const labelY = (y + dy).toFixed(1);
          const scoreY = (y + dy + 13.5).toFixed(1);
          return (
            <React.Fragment key={`lbl-${dim}`}>
              <SvgText
                x={labelX}
                y={labelY}
                textAnchor={anchor}
                fill={colors.text.primary}
                fontSize={11.5}
                fontWeight="500"
              >
                {DIMENSION_META[dim].label}
              </SvgText>
              <SvgText
                x={labelX}
                y={scoreY}
                textAnchor={anchor}
                fill={colors.text.secondary}
                fontSize={10.5}
                fontWeight="500"
              >
                {normalizedScores[dim]}
              </SvgText>
            </React.Fragment>
          );
        })}
      </Svg>
    </View>
  );

  const hasCardChrome = Boolean(title || totalXp !== undefined || (stats && stats.length > 0));
  if (!hasCardChrome) {
    return <View style={[styles.standaloneWrap, style]}>{svgContent}</View>;
  }

  return (
    <PaperCard style={[styles.cardWrap, style]}>
      <View style={styles.headerRow}>
        <Text style={styles.headerTitle}>{title ?? '能力成长'}</Text>
        {totalXp !== undefined ? (
          <Badge label={`累计 ${totalXp} XP`} tone="warm" />
        ) : null}
      </View>

      <View style={styles.svgCenter}>{svgContent}</View>

      {stats && stats.length > 0 ? (
        <View style={styles.statsStrip}>
          {stats.map((item) => (
            <View key={item.label} style={styles.statCell}>
              <Text style={styles.statVal}>{item.value}</Text>
              <Text style={styles.statLbl}>{item.label}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </PaperCard>
  );
}

const styles = StyleSheet.create({
  standaloneWrap: {
    width: '100%',
    alignItems: 'center',
  },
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
  svgCenter: {
    width: '100%',
    alignItems: 'center',
    marginVertical: 4,
  },
  svgWrap: {
    width: '100%',
    alignSelf: 'center',
  },
  statsStrip: {
    flexDirection: 'row',
    borderTopWidth: 1,
    borderTopColor: colors.border.subtle,
    paddingTop: 12,
    marginTop: 8,
    gap: 8,
  },
  statCell: {
    flex: 1,
    alignItems: 'center',
  },
  statVal: {
    fontSize: 17,
    fontWeight: '700',
    color: colors.text.primary,
    fontVariant: ['tabular-nums'],
  },
  statLbl: {
    fontSize: 11,
    color: colors.text.secondary,
    marginTop: 2,
  },
});
