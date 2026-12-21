import React, { useMemo, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { RefreshIcon } from '../Icons';
import { VideoPosterCover, type VideoItemLike } from './VideoPosterCard';
import { getVideoFrostedCardStyle, useVideoGlassTokens } from './videoFrostedTheme';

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
  const [page, setPage] = useState(0);
  const [containerWidth, setContainerWidth] = useState(340);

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

  const isWide = containerWidth >= 520;
  const columns = containerWidth >= 880 ? 5 : isWide ? 4 : 2;
  const batchCount = columns === 5 ? 5 : 4;
  const start = (page * batchCount) % items.length;
  const batch = items.slice(start, start + batchCount);
  if (items.length > batchCount && batch.length < batchCount) {
    batch.push(...items.slice(0, batchCount - batch.length));
  }

  const gap = isWide ? 10 : 8;
  const innerWidth = Math.max(200, containerWidth - 28);
  const cardWidth = Math.floor((innerWidth - gap * (columns - 1)) / columns);
  const posterWidth = Math.max(60, cardWidth - 12);
  const posterHeight = Math.round(posterWidth * 1.34);

  const webGrainProps = Platform.OS === 'web' ? ({ dataSet: { videoFrostedGrain: '1' } } as object) : {};

  return (
    <View
      {...webGrainProps}
      style={[styles.card, getVideoFrostedCardStyle(glass, 'popover')]}
      onLayout={({ nativeEvent }) => {
        if (nativeEvent.layout.width > 0) setContainerWidth(nativeEvent.layout.width);
      }}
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
            style={({ pressed }) => [styles.refresh, pressed && styles.pressed]}
            onPress={() => setPage((previous) => previous + 1)}
          >
            <RefreshIcon size={13} color={glass.accentBright} />
            <Text style={[styles.action, { color: glass.accentBright }]}>换一批</Text>
          </Pressable>
        ) : null}
      </View>

      <View style={[styles.grid, { gap }]}>
        {batch.map((item) => (
          <Pressable
            key={item.id}
            onPress={() => onOpen(item)}
            accessibilityRole="button"
            accessibilityLabel={
              '播放推荐影片 ' + item.title + (item.rating === 'adult' ? '，18+' : '')
            }
            style={({ pressed }) => [
              styles.itemCard,
              {
                width: cardWidth,
                backgroundColor: glass.cardBg,
                borderColor: glass.border,
              },
              pressed && styles.pressed,
            ]}
          >
            <VideoPosterCover
              title={item.title}
              posterUrl={item.posterUrl}
              rating={item.rating}
              remarks={item.remarks}
              width={posterWidth}
              height={posterHeight}
              borderRadius={11}
              compact
            />
            <Text style={[styles.name, { color: glass.ink }]} numberOfLines={1}>
              {item.title}
            </Text>
            <Text style={[styles.meta, { color: glass.muted }]} numberOfLines={1}>
              {[item.remarks || item.category, item.year].filter(Boolean).join(' · ') || '高清热播'}
            </Text>
          </Pressable>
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
    padding: 14,
    gap: 12,
    overflow: 'hidden',
    width: '100%',
    minWidth: 0,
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
  title: { fontSize: 14.5, fontWeight: '800', flexShrink: 0 },
  subtitle: { fontSize: 12, flexShrink: 1 },
  refresh: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 30,
    paddingHorizontal: 6,
    flexShrink: 0,
  },
  action: { fontSize: 12, fontWeight: '700' },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    zIndex: 1,
  },
  itemCard: {
    borderRadius: 15,
    borderWidth: 1,
    padding: 6,
    overflow: 'hidden',
  },
  name: { marginTop: 7, paddingHorizontal: 2, fontSize: 12.5, fontWeight: '700' },
  meta: { marginTop: 2, paddingHorizontal: 2, paddingBottom: 2, fontSize: 11 },
  pressed: { opacity: 0.72 },
});
