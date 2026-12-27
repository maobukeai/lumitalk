import React, { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Platform,
  ScrollView,
  StyleSheet,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import {
  buildWebHorizontalFadeMask,
  computeHorizontalChipCenterX,
  computeHorizontalRailEdgeState,
  resolveHorizontalWheelDelta,
  type HorizontalChipLayout,
  type HorizontalRailEdgeState,
} from './horizontalChipRailLogic';

export interface HorizontalChipRailProps {
  children: (registerLayout: (key: string, layout: HorizontalChipLayout) => void) => ReactNode;
  activeKey?: string;
  accessibilityRole?: 'tablist' | 'radiogroup';
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
  contentContainerStyle?: StyleProp<ViewStyle>;
  fadeEdges?: boolean;
  fadePx?: number;
  testID?: string;
}

/**
 * 单行横向滚动胶囊条：
 * - 统一承载书城源市场「已添加」与「发现新源」全频道分类行；
 * - 支持选中项自动居中滚入可视区、Web 鼠标滚轮横滑与动态溢出边缘渐隐。
 */
export function HorizontalChipRail({
  children,
  activeKey,
  accessibilityRole,
  accessibilityLabel,
  style,
  contentContainerStyle,
  fadeEdges = true,
  fadePx = 20,
  testID,
}: HorizontalChipRailProps): React.JSX.Element {
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView> | null>(null);
  const layoutsRef = useRef<Record<string, HorizontalChipLayout>>({});
  const metricsRef = useRef({ scrollX: 0, viewportWidth: 0, contentWidth: 0 });
  const [edgeState, setEdgeState] = useState<HorizontalRailEdgeState>({
    canScrollLeft: false,
    canScrollRight: false,
  });

  const syncEdgeState = useCallback(() => {
    const next = computeHorizontalRailEdgeState(metricsRef.current);
    setEdgeState((prev) =>
      prev.canScrollLeft === next.canScrollLeft && prev.canScrollRight === next.canScrollRight
        ? prev
        : next
    );
  }, []);

  const scrollKeyIntoView = useCallback((key: string | undefined, animated: boolean) => {
    if (!key || !scrollRef.current) return;
    const { viewportWidth, contentWidth } = metricsRef.current;
    if (viewportWidth <= 0 || contentWidth <= 0) return;
    const layout = layoutsRef.current[key];
    if (!layout) {
      if (key === 'all') {
        scrollRef.current.scrollTo({ x: 0, animated });
      }
      return;
    }
    const targetX = computeHorizontalChipCenterX(layout, viewportWidth, contentWidth);
    scrollRef.current.scrollTo({ x: targetX, animated });
  }, []);

  const registerLayout = useCallback(
    (key: string, layout: HorizontalChipLayout) => {
      const prev = layoutsRef.current[key];
      if (prev && prev.x === layout.x && prev.width === layout.width) return;
      layoutsRef.current[key] = { x: layout.x, width: layout.width };
      if (key === activeKey && metricsRef.current.viewportWidth > 0 && metricsRef.current.contentWidth > 0) {
        scrollKeyIntoView(activeKey, false);
      }
    },
    [activeKey, scrollKeyIntoView]
  );

  useEffect(() => {
    if (!activeKey) return;
    const timer = setTimeout(() => {
      scrollKeyIntoView(activeKey, true);
    }, 24);
    return () => clearTimeout(timer);
  }, [activeKey, scrollKeyIntoView]);

  // Web 端支持普通鼠标滚轮直接横向滚动，同时保持原生触控板双指横滑与边界穿透体验
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const raw = scrollRef.current as unknown as { getScrollableNode?: () => unknown } | null;
    const node = (typeof raw?.getScrollableNode === 'function' ? raw.getScrollableNode() : raw) as
      | HTMLElement
      | null;
    if (!node || typeof node.addEventListener !== 'function') return;

    const handleWheel = (event: WheelEvent) => {
      const resolved = resolveHorizontalWheelDelta({
        deltaX: event.deltaX,
        deltaY: event.deltaY,
        scrollLeft: node.scrollLeft,
        scrollWidth: node.scrollWidth,
        clientWidth: node.clientWidth,
      });
      if (!resolved) return;
      if (resolved.shouldPreventDefault) {
        event.preventDefault();
      }
      node.scrollLeft = resolved.nextScrollLeft;
      metricsRef.current.scrollX = node.scrollLeft;
      metricsRef.current.viewportWidth = node.clientWidth;
      metricsRef.current.contentWidth = node.scrollWidth;
      syncEdgeState();
    };

    node.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      node.removeEventListener('wheel', handleWheel);
    };
  }, [syncEdgeState]);

  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { contentOffset, layoutMeasurement, contentSize } = event.nativeEvent;
      metricsRef.current.scrollX = contentOffset.x;
      if (layoutMeasurement.width > 0) {
        metricsRef.current.viewportWidth = layoutMeasurement.width;
      }
      if (contentSize.width > 0) {
        metricsRef.current.contentWidth = contentSize.width;
      }
      syncEdgeState();
    },
    [syncEdgeState]
  );

  const webMaskStyle = useMemo<ViewStyle | null>(() => {
    if (Platform.OS !== 'web' || !fadeEdges) return null;
    const maskImage = buildWebHorizontalFadeMask(
      edgeState.canScrollLeft,
      edgeState.canScrollRight,
      fadePx
    );
    if (!maskImage) return null;
    return {
      maskImage,
      WebkitMaskImage: maskImage,
    } as unknown as ViewStyle;
  }, [edgeState.canScrollLeft, edgeState.canScrollRight, fadeEdges, fadePx]);

  return (
    <View
      testID={testID}
      accessibilityRole={accessibilityRole}
      accessibilityLabel={accessibilityLabel}
      style={[styles.container, style]}
    >
      <ScrollView
        ref={scrollRef}
        horizontal
        nestedScrollEnabled
        keyboardShouldPersistTaps="handled"
        showsHorizontalScrollIndicator={false}
        scrollEventThrottle={16}
        onScroll={handleScroll}
        onLayout={(event) => {
          metricsRef.current.viewportWidth = event.nativeEvent.layout.width;
          syncEdgeState();
          if (activeKey && metricsRef.current.contentWidth > 0) {
            scrollKeyIntoView(activeKey, false);
          }
        }}
        onContentSizeChange={(contentWidth) => {
          metricsRef.current.contentWidth = contentWidth;
          syncEdgeState();
          if (activeKey && metricsRef.current.viewportWidth > 0) {
            scrollKeyIntoView(activeKey, false);
          }
        }}
        style={[styles.scroll, webMaskStyle]}
        contentContainerStyle={[styles.content, contentContainerStyle]}
      >
        {children(registerLayout)}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    minWidth: 0,
  },
  scroll: {
    flexGrow: 0,
    minWidth: 0,
  },
  content: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 1,
  },
});
