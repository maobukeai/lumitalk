import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
  type ViewStyle,
} from 'react-native';
import Svg, { Path } from 'react-native-svg';
import {
  formatBytes,
  savedVideoQuality,
  partKey,
  rowFraction,
  type DownloadRow,
  type SavedMedia,
} from '../../infrastructure/offline/model';
import { resolveTouchHitSlop, type AppSurfacePalette } from '../../theme/tokens';
import { CheckIcon, ChevronIcon, DownloadIcon, RefreshIcon } from '../Icons';
import { useReduceMotion } from '../ScreenShell';
import {
  formatTaskStatusLabel,
  type DownloadsFilter,
  type DownloadWorkGroup,
} from './downloadsScreenLogic';

const USE_NATIVE_DRIVER = Platform.OS !== 'web';
const IS_WEB = Platform.OS === 'web';
const INDICATOR_WIDTH = 18;

const FILTER_TABS: readonly { value: DownloadsFilter; label: string }[] = [
  { value: 'all', label: '全部' },
  { value: 'comic', label: '漫画' },
  { value: 'video', label: '影视' },
];

/** 圆形复选框（带果冻 Q 弹切换反馈） */
function JellyCheckCircle({
  checked,
  partial = false,
  palette,
}: {
  checked: boolean;
  partial?: boolean;
  palette: AppSurfacePalette;
}) {
  const reduceMotion = useReduceMotion();
  const scale = useRef(new Animated.Value(1)).current;
  const prevRef = useRef({ checked, partial });

  useEffect(() => {
    const prev = prevRef.current;
    prevRef.current = { checked, partial };
    if (reduceMotion) return;
    if (prev.checked === checked && prev.partial === partial) return;
    scale.setValue(checked ? 0.78 : 0.9);
    Animated.spring(scale, {
      toValue: 1,
      tension: 340,
      friction: 14,
      useNativeDriver: USE_NATIVE_DRIVER,
    }).start();
  }, [checked, partial, reduceMotion, scale]);

  const active = checked || partial;
  return (
    <Animated.View
      style={[
        styles.checkCircle,
        {
          borderColor: active ? palette.pine : palette.hairlineStrong,
          backgroundColor: checked ? palette.primarySolid : 'transparent',
          transform: [{ scale }],
        },
      ]}
    >
      {checked ? (
        <CheckIcon size={12} color="#FFFFFF" strokeWidth={2.8} />
      ) : partial ? (
        <View style={[styles.partialBar, { backgroundColor: palette.pine }]} />
      ) : null}
    </Animated.View>
  );
}

/** B1 极简纯文字筛选栏 + 跟手弹簧短圆指示点 + 右侧等宽体积 */
export function DownloadsTabBar({
  filter,
  counts,
  totalSizeLabel,
  palette,
  onChangeFilter,
}: {
  filter: DownloadsFilter;
  counts: { readonly all: number; readonly comic: number; readonly video: number };
  totalSizeLabel: string;
  palette: AppSurfacePalette;
  onChangeFilter: (next: DownloadsFilter) => void;
}): React.JSX.Element {
  const reduceMotion = useReduceMotion();
  const [metrics, setMetrics] = useState<Partial<Record<DownloadsFilter, { x: number; width: number }>>>({});
  const indicatorX = useRef(new Animated.Value(0)).current;
  const indicatorStretch = useRef(new Animated.Value(1)).current;
  const positionedRef = useRef(false);

  const activeMetric = metrics[filter];

  useEffect(() => {
    if (!activeMetric) return;
    const targetX = activeMetric.x + (activeMetric.width - INDICATOR_WIDTH) / 2;
    if (!positionedRef.current || reduceMotion) {
      positionedRef.current = true;
      indicatorX.setValue(targetX);
      indicatorStretch.setValue(1);
      return;
    }
    indicatorStretch.setValue(1.42);
    const slide = Animated.parallel([
      Animated.spring(indicatorX, {
        toValue: targetX,
        tension: 290,
        friction: 24,
        useNativeDriver: USE_NATIVE_DRIVER,
      }),
      Animated.spring(indicatorStretch, {
        toValue: 1,
        tension: 220,
        friction: 16,
        useNativeDriver: USE_NATIVE_DRIVER,
      }),
    ]);
    slide.start();
    return () => slide.stop();
  }, [activeMetric, reduceMotion, indicatorX, indicatorStretch]);

  const handleTabLayout = (tab: DownloadsFilter) => (event: LayoutChangeEvent) => {
    const { x, width } = event.nativeEvent.layout;
    setMetrics((prev) => {
      const existing = prev[tab];
      if (existing && Math.abs(existing.x - x) < 0.5 && Math.abs(existing.width - width) < 0.5) {
        return prev;
      }
      return { ...prev, [tab]: { x, width } };
    });
  };

  return (
    <View style={styles.tabBarRow} accessibilityRole="tablist">
      <View style={styles.tabGroup}>
        {FILTER_TABS.map(({ value, label }) => {
          const selected = value === filter;
          const count = counts[value];
          return (
            <Pressable
              key={value}
              testID={`downloads-${value}`}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              hitSlop={resolveTouchHitSlop(32)}
              onLayout={handleTabLayout(value)}
              onPress={() => onChangeFilter(value)}
              style={({ pressed }) => [styles.tabButton, pressed && styles.pressedSoft]}
            >
              <Text
                style={[
                  styles.tabLabel,
                  {
                    color: selected ? palette.ink : palette.muted,
                    fontWeight: selected ? '700' : '500',
                  },
                ]}
              >
                {label}
              </Text>
              {count > 0 ? (
                <Text
                  style={[
                    styles.tabCount,
                    {
                      color: selected ? palette.pine : palette.muted,
                      opacity: selected ? 1 : 0.72,
                    },
                  ]}
                >
                  {count}
                </Text>
              ) : null}
            </Pressable>
          );
        })}

        {activeMetric ? (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.tabIndicator,
              {
                backgroundColor: palette.pine,
                transform: [{ translateX: indicatorX }, { scaleX: indicatorStretch }],
              },
            ]}
          />
        ) : null}
      </View>

      {totalSizeLabel ? (
        <Text
          testID="downloads-total-size"
          numberOfLines={1}
          style={[styles.totalSizeText, { color: palette.muted }]}
        >
          {totalSizeLabel}
        </Text>
      ) : null}
    </View>
  );
}

/** 极简紧凑单行下载队列条（柔色流体进度底色 + 呼吸状态光点） */
export function AnimatedSlimTaskRow({
  row,
  palette,
  onTogglePause,
  onCancel,
}: {
  row: DownloadRow;
  palette: AppSurfacePalette;
  onTogglePause: () => void;
  onCancel: () => void;
}): React.JSX.Element {
  const reduceMotion = useReduceMotion();
  const { part, status } = row;
  const failed = status === 'error';
  const active = status === 'running' || status === 'waiting';
  const paused = status === 'paused';
  const actionLabel = failed ? '重试' : active ? '暂停' : '继续';
  const statusText = formatTaskStatusLabel(row);
  const fraction = failed ? 0 : Math.max(active ? 0.06 : 0, rowFraction(row));

  const progressAnim = useRef(new Animated.Value(fraction)).current;
  const pulseAnim = useRef(new Animated.Value(0)).current;
  const spinAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (reduceMotion) {
      progressAnim.setValue(fraction);
      return;
    }
    Animated.timing(progressAnim, {
      toValue: fraction,
      duration: 280,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    }).start();
  }, [fraction, reduceMotion, progressAnim]);

  useEffect(() => {
    if (reduceMotion || !active) {
      pulseAnim.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, {
          toValue: 1,
          duration: 860,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        Animated.timing(pulseAnim, {
          toValue: 0,
          duration: 860,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [active, reduceMotion, pulseAnim]);

  const handleActionPress = () => {
    if (failed && !reduceMotion) {
      spinAnim.setValue(0);
      Animated.timing(spinAnim, {
        toValue: 1,
        duration: 420,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: USE_NATIVE_DRIVER,
      }).start();
    }
    onTogglePause();
  };

  const progressWidth = progressAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['0%', '100%'],
  });
  const dotScale = pulseAnim.interpolate({ inputRange: [0, 1], outputRange: [0.85, 1.4] });
  const dotOpacity = pulseAnim.interpolate({ inputRange: [0, 1], outputRange: [0.95, 0.35] });
  const retryRotate = spinAnim.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });

  const dangerBg = palette.isDark ? 'rgba(242, 104, 129, 0.14)' : 'rgba(201, 55, 82, 0.08)';
  const dangerInk = palette.isDark ? '#FF8A9E' : '#BA2E49';

  return (
    <View
      style={[
        styles.taskStrip,
        {
          backgroundColor: failed ? dangerBg : palette.pineSoftTint,
        },
      ]}
    >
      {!failed ? (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.taskProgressFill,
            {
              width: progressWidth,
              backgroundColor: palette.pine,
              opacity: paused ? 0.06 : palette.isDark ? 0.16 : 0.11,
            },
          ]}
        />
      ) : null}

      <Animated.View
        style={[
          styles.taskDot,
          {
            backgroundColor: failed ? dangerInk : palette.pine,
            opacity: active ? dotOpacity : paused ? 0.35 : 0.9,
            transform: [{ scale: active ? dotScale : 1 }],
          },
        ]}
      />

      <View style={styles.taskTextWrap}>
        <Text numberOfLines={1} style={[styles.taskTitle, { color: palette.ink }]}>
          {part.title}
          <Text style={[styles.taskSubInline, { color: palette.muted }]}>
            {' · '}
            {part.partTitle}
          </Text>
        </Text>
        {failed ? (
          <Text style={[styles.taskFailure, { color: dangerInk }]}>{statusText}</Text>
        ) : null}
      </View>

      {!failed ? (
        <Text numberOfLines={1} style={[styles.taskStatusText, { color: palette.pine }]}>
          {statusText}
        </Text>
      ) : null}

      <Pressable
        testID={`task-${status}`}
        accessibilityRole="button"
        accessibilityLabel={`${actionLabel}${part.partTitle}`}
        disabled={status === 'removing'}
        hitSlop={resolveTouchHitSlop(28)}
        onPress={handleActionPress}
        style={({ pressed }) => [styles.taskActionBtn, pressed && styles.pressedSoft]}
      >
        {failed ? (
          <Animated.View style={{ transform: [{ rotate: retryRotate }] }}>
            <RefreshIcon size={13} color={dangerInk} />
          </Animated.View>
        ) : null}
        <Text style={[styles.taskActionText, { color: failed ? dangerInk : palette.ink }]}>
          {actionLabel}
        </Text>
      </Pressable>

      <Pressable
        testID="task-cancel"
        accessibilityRole="button"
        disabled={status === 'removing'}
        accessibilityLabel={`取消下载${part.partTitle}`}
        hitSlop={resolveTouchHitSlop(28)}
        onPress={onCancel}
        style={({ pressed }) => [styles.taskCancelBtn, pressed && styles.pressedSoft]}
      >
        <Svg width={14} height={14} viewBox="0 0 20 20" fill="none">
          <Path
            d="M5.5 5.5L14.5 14.5M14.5 5.5L5.5 14.5"
            stroke={palette.muted}
            strokeWidth={1.7}
            strokeLinecap="round"
          />
        </Svg>
      </Pressable>
    </View>
  );
}

/** 多话展开时的紧凑子行（严格与主标题左轴对齐） */
export function ExpandedPartsList({
  items,
  first,
  last,
  editing,
  selected,
  palette,
  showBottomDivider,
  onSelectPart,
  onOpenPart,
}: {
  items: readonly SavedMedia[];
  first: boolean;
  last: boolean;
  editing: boolean;
  selected: ReadonlySet<string>;
  palette: AppSurfacePalette;
  showBottomDivider: boolean;
  onSelectPart: (key: string) => void;
  onOpenPart: (part: SavedMedia) => void;
}) {
  const reduceMotion = useReduceMotion();
  const animate = first && !reduceMotion;
  const enterAnim = useRef(new Animated.Value(animate ? 0 : 1)).current;

  useEffect(() => {
    if (!animate) {
      enterAnim.setValue(1);
      return;
    }
    enterAnim.setValue(0);
    const spring = Animated.spring(enterAnim, {
      toValue: 1,
      tension: 270,
      friction: 24,
      useNativeDriver: USE_NATIVE_DRIVER,
    });
    spring.start();
    return () => spring.stop();
  }, [animate, enterAnim]);

  const translateY = enterAnim.interpolate({ inputRange: [0, 1], outputRange: [-6, 0] });

  return (
    <Animated.View
      style={[
        styles.partsWrap,
        !last && styles.partsContinued,
        last && showBottomDivider
          ? { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.hairline }
          : null,
        { opacity: enterAnim, transform: [{ translateY }] },
      ]}
    >
      {items.map((part) => {
        const key = partKey(part);
        const quality = savedVideoQuality(part);
        const checked = selected.has(key);
        return (
          <Pressable
            key={part.id}
            testID="offline-part"
            accessibilityRole={editing ? 'checkbox' : 'button'}
            aria-checked={editing ? checked : undefined}
            accessibilityLabel={[part.partTitle, quality, part.lineName].filter(Boolean).join('，')}
            onPress={() => (editing ? onSelectPart(key) : onOpenPart(part))}
            style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
              styles.partRow,
              hovered && IS_WEB ? { backgroundColor: palette.pineSoftTint } : null,
              pressed ? { backgroundColor: palette.pineSoftTint, opacity: 0.84 } : null,
            ]}
          >
            {editing ? (
              <JellyCheckCircle checked={checked} palette={palette} />
            ) : (
              <View style={[styles.partDot, { backgroundColor: palette.pine }]} />
            )}
            <Text numberOfLines={1} style={[styles.partTitle, { color: palette.ink }]}>
              {part.partTitle}
              {quality ? ' · ' + quality : ''}
              {part.lineName ? ` · ${part.lineName}` : ''}
            </Text>
            <Text style={[styles.partSize, { color: palette.muted }]}>
              {formatBytes(part.bytes)}
            </Text>
          </Pressable>
        );
      })}
    </Animated.View>
  );
}

/** B1 原生通透流作品行（28x38 微缩精装封片 + 内缩发丝底线 + 错落弹簧入场 + 手风琴展开） */
export function AnimatedWorkRow({
  group,
  index,
  isLast,
  editing,
  expanded,
  selected,
  palette,
  onPressWork,
  onLongPressWork,
  onToggleExpand,
}: {
  group: DownloadWorkGroup;
  index: number;
  isLast: boolean;
  editing: boolean;
  expanded: boolean;
  selected: ReadonlySet<string>;
  palette: AppSurfacePalette;
  onPressWork: () => void;
  onLongPressWork: () => void;
  onToggleExpand: () => void;
}): React.JSX.Element {
  const reduceMotion = useReduceMotion();
  const isComic = group.first.kind === 'comic';
  const hasMulti = group.items.length > 1;
  const allChecked = group.keys.every((k) => selected.has(k));
  const someChecked = group.keys.some((k) => selected.has(k));

  const enterAnim = useRef(new Animated.Value(reduceMotion ? 1 : 0)).current;
  const pressScale = useRef(new Animated.Value(1)).current;
  const chevronAnim = useRef(new Animated.Value(expanded ? 1 : 0)).current;
  const modePopAnim = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (reduceMotion) {
      enterAnim.setValue(1);
      return;
    }
    const delay = Math.min(index, 10) * 26;
    const anim = Animated.sequence([
      Animated.delay(delay),
      Animated.spring(enterAnim, {
        toValue: 1,
        tension: 250,
        friction: 24,
        useNativeDriver: USE_NATIVE_DRIVER,
      }),
    ]);
    anim.start();
    return () => anim.stop();
  }, [index, reduceMotion, enterAnim]);

  useEffect(() => {
    if (reduceMotion) {
      chevronAnim.setValue(expanded ? 1 : 0);
      return;
    }
    Animated.spring(chevronAnim, {
      toValue: expanded ? 1 : 0,
      tension: 280,
      friction: 22,
      useNativeDriver: USE_NATIVE_DRIVER,
    }).start();
  }, [expanded, reduceMotion, chevronAnim]);

  useEffect(() => {
    if (reduceMotion) return;
    modePopAnim.setValue(0.76);
    Animated.spring(modePopAnim, {
      toValue: 1,
      tension: 300,
      friction: 18,
      useNativeDriver: USE_NATIVE_DRIVER,
    }).start();
  }, [editing, reduceMotion, modePopAnim]);

  const handlePressIn = () => {
    if (reduceMotion) return;
    Animated.spring(pressScale, {
      toValue: 0.985,
      tension: 380,
      friction: 24,
      useNativeDriver: USE_NATIVE_DRIVER,
    }).start();
  };

  const handlePressOut = () => {
    if (reduceMotion) return;
    Animated.spring(pressScale, {
      toValue: 1,
      tension: 300,
      friction: 20,
      useNativeDriver: USE_NATIVE_DRIVER,
    }).start();
  };

  const enterY = enterAnim.interpolate({ inputRange: [0, 1], outputRange: [8, 0] });
  const chevronRotate = chevronAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['90deg', '270deg'],
  });

  const spineBg = isComic ? palette.pineSoft : palette.warmSoft;
  const spineInk = isComic ? palette.pine : palette.warmDeep;
  const showRowDivider = !isLast && !(hasMulti && expanded);

  return (
    <Animated.View
      style={{
        opacity: enterAnim,
        transform: [{ translateY: enterY }, { scale: pressScale }],
      }}
    >
      <View style={styles.workRowOuter}>
        <View style={styles.workRowContainer}>
          <Pressable
            testID="offline-work"
            accessibilityRole={editing ? 'checkbox' : 'button'}
            aria-checked={editing ? allChecked : undefined}
            accessibilityLabel={
              editing
                ? group.first.title
                : `${isComic ? '离线阅读' : '离线播放'}${group.first.title}`
            }
            onPress={onPressWork}
            onLongPress={onLongPressWork}
            onPressIn={handlePressIn}
            onPressOut={handlePressOut}
            style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
              styles.workRowMain,
              hovered && IS_WEB ? { backgroundColor: palette.pineSoftTint } : null,
              pressed ? { backgroundColor: palette.pineSoftTint } : null,
            ]}
          >
            {/* 左侧：管理态复选圆环 ↔ 日常态 28x38 精雕微缩书封薄片 */}
            <Animated.View
              style={[
                styles.leadingSlot,
                { transform: [{ scale: modePopAnim }] },
              ]}
            >
              {editing ? (
                <JellyCheckCircle
                  checked={allChecked}
                  partial={someChecked && !allChecked}
                  palette={palette}
                />
              ) : (
                <View style={[styles.miniSpine, { backgroundColor: spineBg }]}>
                  <View style={[styles.miniSpineCrease, { backgroundColor: spineInk }]} />
                  <Text style={[styles.miniSpineGlyph, { color: spineInk }]}>
                    {group.monogram}
                  </Text>
                </View>
              )}
            </Animated.View>

            {/* 中间主信息 + 等宽体积 */}
            <View style={styles.workRowBody}>
              <View style={styles.workMeta}>
                <Text numberOfLines={1} style={[styles.workTitle, { color: palette.ink }]}>
                  {group.first.title}
                </Text>
                <Text numberOfLines={1} style={[styles.workSub, { color: palette.muted }]}>
                  {group.subtitle}
                </Text>
              </View>

              <Text style={[styles.workSize, { color: palette.muted }]}>{group.sizeLabel}</Text>

              {!hasMulti ? (
                !editing ? (
                  <View style={styles.arrowSlot}>
                    <ChevronIcon size={14} color={palette.muted} />
                  </View>
                ) : (
                  <View style={styles.arrowSlot} />
                )
              ) : null}
            </View>
          </Pressable>

          {/* 多话展开按钮独立于主 Pressable 之外，彻底避免 Web/原生点击事件冒泡 */}
          {hasMulti ? (
            <Pressable
              testID="offline-expand"
              accessibilityRole="button"
              accessibilityState={{ expanded }}
              accessibilityLabel={isComic ? '展开或收起已下载章节' : '展开或收起已下载选集'}
              hitSlop={resolveTouchHitSlop(32)}
              onPress={onToggleExpand}
              style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
                styles.expandBtn,
                hovered && IS_WEB ? { backgroundColor: palette.pineSoftTint } : null,
                pressed && styles.pressedSoft,
              ]}
            >
              <Animated.View style={{ transform: [{ rotate: chevronRotate }] }}>
                <ChevronIcon size={15} color={palette.muted} />
              </Animated.View>
            </Pressable>
          ) : null}
        </View>

        {/* iOS 内缩发丝底线：严格从文字左轴 (62px) 延伸至右侧安全边距 */}
        {showRowDivider ? (
          <View
            pointerEvents="none"
            style={[styles.insetDivider, { backgroundColor: palette.hairline }]}
          />
        ) : null}
      </View>

    </Animated.View>
  );
}

/** 管理态毛玻璃悬浮药丸清理条（弹簧上浮 + 计数微弹跳） */
export function FloatingManagePillDock({
  allSelected,
  selectedCount,
  selectedSizeLabel,
  removing,
  palette,
  onToggleSelectAll,
  onDeleteSelected,
}: {
  allSelected: boolean;
  selectedCount: number;
  selectedSizeLabel: string;
  removing: boolean;
  palette: AppSurfacePalette;
  onToggleSelectAll: () => void;
  onDeleteSelected: () => void;
}): React.JSX.Element {
  const reduceMotion = useReduceMotion();
  const enterAnim = useRef(new Animated.Value(reduceMotion ? 1 : 0)).current;
  const countPop = useRef(new Animated.Value(1)).current;
  const prevCountRef = useRef(selectedCount);

  useEffect(() => {
    if (reduceMotion) {
      enterAnim.setValue(1);
      return;
    }
    enterAnim.setValue(0);
    const spring = Animated.spring(enterAnim, {
      toValue: 1,
      tension: 250,
      friction: 22,
      useNativeDriver: USE_NATIVE_DRIVER,
    });
    spring.start();
    return () => spring.stop();
  }, [reduceMotion, enterAnim]);

  useEffect(() => {
    if (prevCountRef.current === selectedCount) return;
    prevCountRef.current = selectedCount;
    if (reduceMotion) return;
    countPop.setValue(0.92);
    Animated.spring(countPop, {
      toValue: 1,
      tension: 340,
      friction: 15,
      useNativeDriver: USE_NATIVE_DRIVER,
    }).start();
  }, [selectedCount, reduceMotion, countPop]);

  const translateY = enterAnim.interpolate({ inputRange: [0, 1], outputRange: [28, 0] });
  const dangerSolid = palette.isDark ? '#D94B67' : '#C43652';

  const glassStyle: ViewStyle = IS_WEB
    ? ({
        backdropFilter: 'blur(18px) saturate(160%)',
        WebkitBackdropFilter: 'blur(18px) saturate(160%)',
        boxShadow: palette.isDark
          ? '0 12px 30px rgba(0, 0, 0, 0.44)'
          : '0 10px 28px rgba(28, 22, 50, 0.10)',
      } as unknown as ViewStyle)
    : {
        elevation: 8,
        shadowColor: '#000000',
        shadowOpacity: palette.isDark ? 0.36 : 0.11,
        shadowRadius: 16,
        shadowOffset: { width: 0, height: 6 },
      };

  const deleteLabel =
    selectedCount > 0
      ? selectedSizeLabel
        ? `移除 ${selectedCount} 项 · ${selectedSizeLabel}`
        : `移除 ${selectedCount} 项`
      : '请选择要移除的项';

  return (
    <Animated.View
      testID="downloads-manage-dock"
      style={[
        styles.dockOverlay,
        { opacity: enterAnim, transform: [{ translateY }] },
      ]}
      pointerEvents="box-none"
    >
      <View
        style={[
          styles.dockPill,
          glassStyle,
          {
            backgroundColor: palette.surfaceElevated,
            borderColor: palette.hairlineStrong,
          },
        ]}
      >
        <Pressable
          testID="downloads-select-all"
          accessibilityRole="button"
          hitSlop={resolveTouchHitSlop(36)}
          onPress={onToggleSelectAll}
          style={({ pressed }) => [styles.dockSelectAllBtn, pressed && styles.pressedSoft]}
        >
          <Text style={[styles.dockSelectAllText, { color: palette.pine }]}>
            {allSelected ? '取消全选' : '全选'}
          </Text>
        </Pressable>

        <Animated.View style={{ transform: [{ scale: countPop }] }}>
          <Pressable
            testID="downloads-delete"
            accessibilityRole="button"
            disabled={selectedCount === 0 || removing}
            onPress={onDeleteSelected}
            style={({ pressed }) => [
              styles.dockDeleteBtn,
              {
                backgroundColor: selectedCount > 0 ? dangerSolid : palette.muted,
                opacity: selectedCount > 0 ? (pressed ? 0.82 : 1) : 0.38,
              },
            ]}
          >
            <Text style={styles.dockDeleteText}>{deleteLabel}</Text>
          </Pressable>
        </Animated.View>
      </View>
    </Animated.View>
  );
}

/** 极简呼吸感空状态 */
export function AnimatedEmptyVault({
  title,
  description,
  ctaLabel,
  isError,
  palette,
  onPressCta,
}: {
  title: string;
  description: string;
  ctaLabel: string;
  isError: boolean;
  palette: AppSurfacePalette;
  onPressCta: () => void;
}): React.JSX.Element {
  const reduceMotion = useReduceMotion();
  const floatAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (reduceMotion) {
      floatAnim.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(floatAnim, {
          toValue: 1,
          duration: 1800,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        Animated.timing(floatAnim, {
          toValue: 0,
          duration: 1800,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [reduceMotion, floatAnim]);

  const floatY = floatAnim.interpolate({ inputRange: [0, 1], outputRange: [0, -4] });

  return (
    <View style={styles.emptyWrap}>
      <Animated.View
        style={[
          styles.emptyIconCircle,
          {
            backgroundColor: palette.pineSoft,
            transform: [{ translateY: floatY }],
          },
        ]}
      >
        <DownloadIcon size={28} color={palette.pine} />
      </Animated.View>
      <Text style={[styles.emptyTitle, { color: palette.ink }]}>{title}</Text>
      <Text style={[styles.emptyDesc, { color: palette.muted }]}>{description}</Text>
      <Pressable
        accessibilityRole="button"
        onPress={onPressCta}
        style={({ pressed }) => [
          styles.emptyCta,
          { backgroundColor: palette.primarySolid },
          pressed && styles.pressedSoft,
        ]}
      >
        {isError ? <RefreshIcon color="#FFFFFF" size={14} /> : null}
        <Text style={styles.emptyCtaText}>{ctaLabel}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  pressedSoft: { opacity: 0.65 },

  // Tab bar
  tabBarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 4,
    paddingBottom: 10,
    gap: 12,
  },
  tabGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 20,
    position: 'relative',
    paddingBottom: 6,
  },
  tabButton: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 4,
    paddingVertical: 4,
  },
  tabLabel: {
    fontSize: 14.5,
    letterSpacing: -0.2,
  },
  tabCount: {
    fontSize: 11.5,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  tabIndicator: {
    position: 'absolute',
    left: 0,
    bottom: 0,
    width: INDICATOR_WIDTH,
    height: 2.5,
    borderRadius: 999,
  },
  totalSizeText: {
    fontSize: 12,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
    paddingBottom: 6,
  },

  // Slim task row
  taskStrip: {
    marginHorizontal: 20,
    marginBottom: 8,
    minHeight: 42,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    overflow: 'hidden',
    position: 'relative',
  },
  taskProgressFill: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
  },
  taskDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    flexShrink: 0,
  },
  taskTextWrap: {
    flex: 1,
    minWidth: 0,
  },
  taskTitle: {
    fontSize: 13,
    fontWeight: '600',
  },
  taskSubInline: {
    fontWeight: '400',
    fontSize: 12,
  },
  taskStatusText: {
    fontSize: 11.5,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    flexShrink: 0,
  },
  taskFailure: {
    fontSize: 12,
    lineHeight: 17,
    marginTop: 3,
  },
  taskActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 4,
    flexShrink: 0,
  },
  taskActionText: {
    fontSize: 12,
    fontWeight: '600',
  },
  taskCancelBtn: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },

  // Work row (B1 Apple Music / Readwise feel)
  workRowOuter: {
    width: '100%',
    position: 'relative',
  },
  workRowContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 60,
  },
  workRowMain: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 20,
    paddingRight: 14,
    minHeight: 60,
    gap: 14,
  },
  insetDivider: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 62,
    marginRight: 20,
  },
  leadingSlot: {
    width: 28,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  miniSpine: {
    width: 28,
    height: 38,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    position: 'relative',
  },
  miniSpineCrease: {
    position: 'absolute',
    left: 4,
    top: 0,
    bottom: 0,
    width: 1,
    opacity: 0.18,
  },
  miniSpineGlyph: {
    fontSize: 13,
    fontWeight: '700',
    paddingLeft: 2,
  },
  workRowBody: {
    flex: 1,
    minWidth: 0,
    minHeight: 60,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
  },
  workMeta: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  workTitle: {
    fontSize: 15,
    fontWeight: '600',
    letterSpacing: -0.2,
    lineHeight: 20,
  },
  workSub: {
    fontSize: 12,
    lineHeight: 16,
  },
  workSize: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
    flexShrink: 0,
  },
  expandBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
    flexShrink: 0,
  },
  arrowSlot: {
    width: 18,
    alignItems: 'flex-end',
    justifyContent: 'center',
    opacity: 0.45,
    flexShrink: 0,
  },

  // Expanded sub-parts aligned strictly with title text axis (20 + 28 + 14 = 62)
  partsWrap: {
    paddingLeft: 62,
    paddingRight: 20,
    paddingBottom: 10,
    gap: 2,
  },
  partsContinued: { paddingBottom: 2 },
  partRow: {
    minHeight: 40,
    paddingHorizontal: 8,
    marginHorizontal: -8,
    borderRadius: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  partDot: {
    width: 4.5,
    height: 4.5,
    borderRadius: 3,
    opacity: 0.52,
    flexShrink: 0,
  },
  partTitle: {
    flex: 1,
    minWidth: 0,
    fontSize: 13,
    fontWeight: '500',
    lineHeight: 18,
  },
  partSize: {
    fontSize: 11.5,
    fontVariant: ['tabular-nums'],
    flexShrink: 0,
  },

  // Check circle
  checkCircle: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1.6,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  partialBar: {
    width: 8,
    height: 2,
    borderRadius: 1,
  },

  // Floating pill dock
  dockOverlay: {
    position: 'absolute',
    left: 16,
    right: 16,
    bottom: 16,
    zIndex: 20,
  },
  dockPill: {
    minHeight: 54,
    borderRadius: 999,
    borderWidth: 1,
    paddingLeft: 18,
    paddingRight: 8,
    paddingVertical: 7,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  dockSelectAllBtn: {
    minHeight: 36,
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  dockSelectAllText: {
    fontSize: 13.5,
    fontWeight: '600',
  },
  dockDeleteBtn: {
    minHeight: 38,
    borderRadius: 999,
    paddingHorizontal: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dockDeleteText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },

  // Empty vault
  emptyWrap: {
    alignSelf: 'center',
    maxWidth: 300,
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 20,
    paddingBottom: 48,
  },
  emptyIconCircle: {
    width: 68,
    height: 68,
    borderRadius: 34,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  emptyTitle: {
    fontSize: 17,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  emptyDesc: {
    fontSize: 13.5,
    lineHeight: 21,
    textAlign: 'center',
    marginBottom: 6,
  },
  emptyCta: {
    minHeight: 42,
    borderRadius: 999,
    paddingHorizontal: 24,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  emptyCtaText: {
    color: '#FFFFFF',
    fontSize: 13.5,
    fontWeight: '600',
  },
});
