import React, { useMemo, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, useWindowDimensions, View, type ViewStyle } from 'react-native';
import { resolveTouchHitSlop } from '../../theme/tokens';
import { RefreshIcon } from '../Icons';
import { VideoPosterCover, type VideoItemLike } from './VideoPosterCard';
import { getVideoFrostedCardStyle, useVideoGlassTokens } from './videoFrostedTheme';
import {
  computeVideoSuggestionLayout,
  type VideoSuggestionLayoutMetrics,
} from './videoPlaybackTuning';

export { computeVideoSuggestionLayout, type VideoSuggestionLayoutMetrics };

/** Reuse the current source's catalog, with no additional discovery request during playback. */
export function VideoSuggestions<T extends VideoItemLike>({
  current,
  catalog,
  onOpen,
}: {
  current: T;
  catalog: readonly T[];
  onOpen: (item: T) => void;
}): React.JSX.Element | null {
  const glass = useVideoGlassTokens();
  const { width: windowWidth } = useWindowDimensions();
  const [page, setPage] = useState(0);
  const [gridWidth, setGridWidth] = useState(() => Math.max(260, windowWidth - 48));

  const items = useMemo(() => {
    const sameCategory: T[] = [];
    const others: T[] = [];
    const seen = new Set([current.title.trim()]);
    for (const item of catalog) {
      if (item.id === current.id || item.isLive || !item.posterUrl || seen.has(item.title.trim())) {
        continue;
      }
      if ((item.rating === 'adult') !== (current.rating === 'adult')) continue;
      if (!item.lines.some((line) => line.episodes.length > 0)) continue;
      seen.add(item.title.trim());
      if (item.category && item.category === current.category) sameCategory.push(item);
      else others.push(item);
    }
    return sameCategory.concat(others);
  }, [current, catalog]);

  if (!items.length) return null;

  const { isWide, columns, batchCount, gap, posterWidth, posterHeight } =
    computeVideoSuggestionLayout(gridWidth);
  const start = (page * batchCount) % items.length;
  const batch = items.slice(start, start + batchCount);
  if (items.length > batchCount && batch.length < batchCount) {
    batch.push(...items.slice(0, batchCount - batch.length));
  }

  const rows: (T | null)[][] = [];
  for (let i = 0; i < batch.length; i += columns) {
    const row: (T | null)[] = batch.slice(i, i + columns);
    while (row.length < columns) row.push(null);
    rows.push(row);
  }

  const webGrainProps = Platform.OS === 'web' ? ({ dataSet: { videoFrostedGrain: '1' } } as object) : {};
  const webCardLiftProps = Platform.OS === 'web' ? ({ dataSet: { cardLift: '1' } } as Record<string, unknown>) : {};

  return (
    <View
      {...webGrainProps}
      testID="video-suggestions-card"
      style={[styles.card, !isWide && styles.cardCompact, getVideoFrostedCardStyle(glass, 'popover')]}
    >
      <View style={styles.bar}>
        <View style={styles.titleGroup}>
          <Text accessibilityRole="header" numberOfLines={1} style={[styles.title, { color: glass.ink }]}>
            猜你喜欢 · 同源精选
          </Text>
          {isWide && current.category ? (
            <Text numberOfLines={1} style={[styles.subtitle, { color: glass.muted }]}>
              {current.category}高分片单
            </Text>
          ) : null}
        </View>
        {items.length > batchCount ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="换一批推荐"
            hitSlop={resolveTouchHitSlop(36)}
            style={({ pressed }) => [styles.refresh, pressed && styles.pressed]}
            onPress={() => setPage((previous) => previous + 1)}
          >
            <RefreshIcon size={13} color={glass.accentBright} />
            <Text style={[styles.action, { color: glass.accentBright }]}>换一批</Text>
          </Pressable>
        ) : null}
      </View>

      <View
        testID="video-suggestions-grid"
        style={[styles.grid, { gap }]}
        onLayout={({ nativeEvent }) => {
          const next = Math.floor(nativeEvent.layout.width);
          if (next > 0 && Math.abs(next - gridWidth) >= 1) setGridWidth(next);
        }}
      >
        {rows.map((row, rowIndex) => (
          <View key={`row-${rowIndex}`} style={[styles.gridRow, { gap }]}>
            {row.map((item, colIndex) =>
              item ? (
                <Pressable
                  key={item.id}
                  testID={`video-suggestion-item-${rowIndex * columns + colIndex}`}
                  onPress={() => onOpen(item)}
                  accessibilityRole="button"
                  accessibilityLabel={
                    '播放推荐影片 ' + item.title + (item.rating === 'adult' ? '，18+' : '')
                  }
                  {...webCardLiftProps}
                  style={({ pressed }) => [
                    styles.itemCard,
                    !isWide && styles.itemCardCompact,
                    {
                      backgroundColor: glass.cardBg,
                      borderColor: glass.border,
                    },
                    Platform.OS === 'web'
                      ? ({
                          boxShadow: glass.isDark
                            ? `0 8px 20px rgba(0, 0, 0, 0.30), inset 0 1px 0 ${glass.specular}`
                            : `0 4px 14px rgba(18, 34, 27, 0.05), inset 0 1px 0 ${glass.specular}`,
                        } as unknown as ViewStyle)
                      : null,
                    pressed && styles.pressed,
                  ]}
                >
                  <View style={[styles.posterWrap, !isWide && styles.posterWrapCompact]}>
                    <VideoPosterCover
                      title={item.title}
                      posterUrl={item.posterUrl}
                      rating={item.rating}
                      remarks={item.remarks}
                      width={posterWidth}
                      height={posterHeight}
                      borderRadius={isWide ? 12 : 9}
                      compact
                    />
                  </View>
                  <Text
                    style={[styles.name, !isWide && styles.nameCompact, { color: glass.ink }]}
                    numberOfLines={1}
                  >
                    {item.title}
                  </Text>
                  <Text
                    style={[styles.meta, !isWide && styles.metaCompact, { color: glass.muted }]}
                    numberOfLines={1}
                  >
                    {[item.remarks || item.category, item.year].filter(Boolean).join(' · ') || '高清热播'}
                  </Text>
                </Pressable>
              ) : (
                <View key={`spacer-${rowIndex}-${colIndex}`} style={styles.itemSpacer} />
              )
            )}
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    position: 'relative',
    borderRadius: 20,
    borderWidth: 1,
    padding: 16,
    gap: 12,
    overflow: 'hidden',
    width: '100%',
    minWidth: 0,
  },
  cardCompact: {
    borderRadius: 18,
    padding: 12,
    gap: 10,
  },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    zIndex: 1,
  },
  titleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
    minWidth: 0,
  },
  title: { fontSize: 15, fontWeight: '800', flexShrink: 0 },
  subtitle: { fontSize: 12, flexShrink: 1 },
  refresh: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 36,
    paddingHorizontal: 8,
    borderRadius: 999,
    flexShrink: 0,
  },
  action: { fontSize: 12, fontWeight: '700' },
  grid: {
    width: '100%',
    minWidth: 0,
    zIndex: 1,
  },
  gridRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    width: '100%',
    minWidth: 0,
  },
  itemCard: {
    flex: 1,
    minWidth: 0,
    borderRadius: 16,
    borderWidth: 1,
    padding: 6,
    overflow: 'hidden',
  },
  itemCardCompact: {
    borderRadius: 13,
    padding: 4,
  },
  itemSpacer: {
    flex: 1,
    minWidth: 0,
  },
  posterWrap: {
    width: '100%',
    alignItems: 'center',
    overflow: 'hidden',
    borderRadius: 12,
  },
  posterWrapCompact: {
    borderRadius: 9,
  },
  name: { marginTop: 8, paddingHorizontal: 2, fontSize: 13, lineHeight: 18, fontWeight: '700' },
  nameCompact: { marginTop: 6, paddingHorizontal: 2, fontSize: 12, lineHeight: 16 },
  meta: { marginTop: 2, paddingHorizontal: 2, paddingBottom: 2, fontSize: 12, lineHeight: 16 },
  metaCompact: { marginTop: 1.5, paddingHorizontal: 2, paddingBottom: 1, fontSize: 10.5, lineHeight: 14 },
  pressed: { opacity: 0.72 },
});
