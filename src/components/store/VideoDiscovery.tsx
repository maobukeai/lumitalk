import React from 'react';
import { LinearGradient } from 'expo-linear-gradient';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Text, View, type TextStyle, type ViewStyle } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';
import { buildVideoCategoryGroups, findVideoCategoryGroupId } from '../../application/videoCategoryGroups';
import type { MacCmsCategory, MacCmsVideo } from '../../infrastructure/video/macCmsClient';
import type { VideoWatchRecord } from '../../infrastructure/video/videoWatchHistory';
import { ChevronIcon, ClockIcon, SettingsIcon } from '../Icons';
import { VideoPosterCover } from '../video/VideoPosterCard';

const GREEN = '#195E47';
const GREEN_SOFT = '#E8F4EF';
const INK = '#1B2621';
const MUTED = '#5B685F';
const BORDER = '#E4E6DE';

const WEB_FADE_MASK_STYLE: ViewStyle | null =
  Platform.OS === 'web'
    ? ({
        maskImage: 'linear-gradient(90deg, #000 0%, #000 88%, transparent 100%)',
        WebkitMaskImage: 'linear-gradient(90deg, #000 0%, #000 88%, transparent 100%)',
      } as unknown as ViewStyle)
    : null;

const WEB_NO_OUTLINE_STYLE: ViewStyle | null =
  Platform.OS === 'web'
    ? ({ outlineStyle: 'none' } as unknown as ViewStyle)
    : null;

const WEB_NOWRAP_TEXT: TextStyle | null =
  Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as unknown as TextStyle) : null;

export type VideoBrowseMode = 'vod' | 'live';

export interface VideoFilterState {
  year: string;
  remarksMode: 'all' | 'hd' | 'updating';
  hasPosterOnly: boolean;
  sortBy: 'default' | 'year' | 'title';
}

export const DEFAULT_VIDEO_FILTER_STATE: VideoFilterState = {
  year: 'all',
  remarksMode: 'all',
  hasPosterOnly: false,
  sortBy: 'default',
};

function PlayGlyph({ color, size = 14 }: { color: string; size?: number }) {
  return <Svg width={size} height={size} viewBox="0 0 16 16"><Path d="M4.75 2.8a.8.8 0 0 0-1.25.66v9.08a.8.8 0 0 0 1.25.66l7-4.54a.8.8 0 0 0 0-1.32z" fill={color} /></Svg>;
}

export function VideoBrowseModes({ mode, onMode, compact }: {
  mode: VideoBrowseMode;
  onMode: (mode: VideoBrowseMode) => void;
  compact: boolean;
}) {
  return (
    <View style={styles.modeTrack} accessibilityRole="tablist">
      {(['vod', 'live'] as const).map((item) => {
        const label = item === 'vod' ? '影视点播' : '电视直播';
        return (
          <Pressable
            key={item}
            accessibilityRole="tab"
            accessibilityLabel={label}
            accessibilityState={{ selected: item === mode }}
            onPress={() => onMode(item)}
            style={({ pressed }) => [styles.modeBtn, compact && styles.compactMode, item === mode && styles.modeActive, pressed && styles.pressed]}
          >
            <Text numberOfLines={1} style={[styles.modeText, item === mode && styles.modeActiveText]}>
              {compact ? (item === 'vod' ? '点播' : '直播') : label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function VideoSpotlight({ video, drama, compact, onPlay }: { video: MacCmsVideo; drama?: boolean; compact: boolean; onPlay: () => void }) {
  const meta = [video.category, video.year, video.remarks].filter(Boolean).join('  ·  ');
  return (
    <View style={[styles.spotlight, compact && styles.spotlightCompact]}>
      <LinearGradient pointerEvents="none" colors={['#121D19', '#182A24', '#355C4A']} start={{ x: 0, y: 0.55 }} end={{ x: 1, y: 0.35 }} style={StyleSheet.absoluteFill} />
      <View style={styles.spotlightCopy}>
        <View style={styles.spotlightKicker}>
          <View style={styles.spotlightDot} />
          <Text style={styles.spotlightKickerText}>
            {drama ? (video.rating === 'adult' ? '短剧推荐 · 18+' : '短剧推荐') : video.rating === 'adult' ? '片源推荐 · 18+' : '片源推荐'}
          </Text>
        </View>
        <Text accessibilityRole="header" numberOfLines={2} style={[styles.spotlightTitle, compact && styles.spotlightTitleCompact]}>{video.title}</Text>
        {meta ? <Text numberOfLines={1} style={styles.spotlightMeta}>{meta}</Text> : null}
        {!compact && video.description ? <Text numberOfLines={2} style={styles.spotlightDescription}>{video.description}</Text> : null}
        <Pressable accessibilityRole="button" accessibilityLabel={`播放 ${video.title}`} onPress={onPlay} style={({ pressed }) => [styles.spotlightPlay, compact && styles.spotlightPlayCompact, pressed && styles.pressed]}>
          <PlayGlyph color="#17352A" size={compact ? 12 : 14} />
          <Text style={[styles.spotlightPlayText, compact && styles.spotlightPlayTextCompact]}>立即播放</Text>
        </Pressable>
      </View>
      <View pointerEvents="none" style={styles.spotlightArt}>
        <VideoPosterCover width={compact ? 74 : 154} height={compact ? 108 : 215} title={video.title} posterUrl={video.posterUrl} borderRadius={11} />
      </View>
    </View>
  );
}

export function VideoResumeStrip({ record, sourceName, busy, onPress }: {
  record: VideoWatchRecord;
  sourceName: string;
  busy: boolean;
  onPress: () => void;
}) {
  const duration = Math.max(0, record.durationSec);
  const position = Math.max(0, Math.floor(record.positionSec));
  const elapsed = `${Math.floor(position / 60)}:${String(position % 60).padStart(2, '0')}`;
  const episode = record.episodeTitle || `第 ${record.episodeIndex + 1} 集`;
  const percent = duration > 0 ? Math.min(position / duration, 1) * 100 : 0;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`继续播放 ${record.title}，${episode}`}
      accessibilityState={{ busy, disabled: busy }}
      disabled={busy}
      onPress={onPress}
      style={({ pressed }) => [styles.resumeCard, pressed && styles.pressed]}
    >
      <VideoPosterCover width={43} height={59} posterUrl={record.posterUrl} title={record.title} rating={record.rating} borderRadius={7} compact />
      <View style={styles.resumeCopy}>
        <View style={styles.resumeKicker}>
          <ClockIcon size={12} strokeWidth={2} color={GREEN} />
          <Text style={styles.resumeLabel}>继续观看</Text>
        </View>
        <Text style={styles.resumeTitle} numberOfLines={1}>{record.title}</Text>
        <Text style={styles.resumeMeta} numberOfLines={1}>{episode}{position > 5 ? ` · ${elapsed}` : ''} · {sourceName}</Text>
        {percent > 0 ? <View style={styles.resumeProgress}><View style={[styles.resumeProgressFill, { width: `${percent}%` }]} /></View> : null}
      </View>
      <View style={styles.resumePlay}>
        {busy ? <ActivityIndicator color={GREEN} size="small" /> : <PlayGlyph size={15} color={GREEN} />}
      </View>
    </Pressable>
  );
}

function Choice({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={({ pressed }) => [styles.choice, WEB_NO_OUTLINE_STYLE, active && styles.choiceActive, pressed && styles.pressed]}
    >
      <Text numberOfLines={1} style={[styles.choiceText, WEB_NOWRAP_TEXT, active && styles.choiceActiveText]}>{label}</Text>
    </Pressable>
  );
}

export function VideoCatalogTools({ live, drama, chineseAnimation, compact, categories, categoryId, onCategory, years, filters, onFilters, viewMode, onViewMode }: {
  live: boolean;
  drama?: boolean;
  chineseAnimation?: boolean;
  compact: boolean;
  categories: MacCmsCategory[];
  categoryId: string | null;
  onCategory: (id: string | null) => void;
  years: string[];
  filters: VideoFilterState;
  onFilters: (filter: VideoFilterState) => void;
  viewMode: 'grid' | 'list';
  onViewMode: (mode: 'grid' | 'list') => void;
}) {
  const [expanded, setExpanded] = React.useState(false);
  const [showCategories, setShowCategories] = React.useState(false);
  const primaryScrollRef = React.useRef<React.ComponentRef<typeof ScrollView> | null>(null);
  const subScrollRef = React.useRef<React.ComponentRef<typeof ScrollView> | null>(null);
  const primaryScrollWidthRef = React.useRef(0);
  const subScrollWidthRef = React.useRef(0);
  const primaryTabLayoutsRef = React.useRef<Record<string, { x: number; width: number }>>({});
  const subChipLayoutsRef = React.useRef<Record<string, { x: number; width: number }>>({});

  const grouping = React.useMemo(
    () => (drama ? { useGroups: false, groups: [] } : buildVideoCategoryGroups(categories, { live })),
    [categories, drama, live]
  );

  const [selectedGroupId, setSelectedGroupId] = React.useState<string | null>(() =>
    findVideoCategoryGroupId(grouping.groups, categoryId)
  );
  const [popoverGroupId, setPopoverGroupId] = React.useState<string | null>(() =>
    findVideoCategoryGroupId(grouping.groups, categoryId) ?? grouping.groups[0]?.id ?? null
  );

  React.useEffect(() => {
    if (!grouping.useGroups) {
      setSelectedGroupId(null);
      return;
    }
    if (categoryId === null) {
      setSelectedGroupId(null);
      return;
    }
    const matched = findVideoCategoryGroupId(grouping.groups, categoryId);
    if (matched) {
      setSelectedGroupId(matched);
      setPopoverGroupId(matched);
    }
  }, [categoryId, grouping]);

  React.useEffect(() => {
    if (grouping.groups.length > 0 && (!popoverGroupId || !grouping.groups.some((g) => g.id === popoverGroupId))) {
      setPopoverGroupId(grouping.groups[0]!.id);
    }
  }, [grouping.groups, popoverGroupId]);

  const activeGroup = React.useMemo(
    () => (selectedGroupId ? grouping.groups.find((g) => g.id === selectedGroupId) ?? null : null),
    [grouping.groups, selectedGroupId]
  );

  const activePopoverGroup = React.useMemo(
    () =>
      (popoverGroupId ? grouping.groups.find((g) => g.id === popoverGroupId) : null) ??
      grouping.groups[0] ??
      null,
    [grouping.groups, popoverGroupId]
  );

  const filtered = filters.hasPosterOnly || filters.year !== 'all' || filters.remarksMode !== 'all' || filters.sortBy !== 'default';
  const showExpandButton = grouping.useGroups || categories.length > (compact ? 3 : 6);
  const showLinkedSubStrip = Boolean(
    grouping.useGroups && activeGroup && activeGroup.items.length > 1 && !showCategories
  );

  const scrollChipIntoView = React.useCallback(
    (
      scrollRef: React.RefObject<React.ComponentRef<typeof ScrollView> | null>,
      containerWidth: number,
      layout?: { x: number; width: number }
    ) => {
      if (!scrollRef.current || !layout || containerWidth <= 0) return;
      const targetX = Math.max(0, layout.x - (containerWidth - layout.width) / 2);
      scrollRef.current.scrollTo({ x: targetX, animated: true });
    },
    []
  );

  const activePrimaryKey = grouping.useGroups
    ? selectedGroupId ?? '__all__'
    : categoryId ?? '__all__';

  React.useEffect(() => {
    const layout = primaryTabLayoutsRef.current[activePrimaryKey];
    if (!layout) return;
    const timer = setTimeout(() => {
      scrollChipIntoView(primaryScrollRef, primaryScrollWidthRef.current, layout);
    }, 30);
    return () => clearTimeout(timer);
  }, [activePrimaryKey, scrollChipIntoView]);

  React.useEffect(() => {
    if (!showLinkedSubStrip || !categoryId) return;
    const timer = setTimeout(() => {
      const layout = subChipLayoutsRef.current[categoryId];
      if (layout) {
        scrollChipIntoView(subScrollRef, subScrollWidthRef.current, layout);
      }
    }, 50);
    return () => clearTimeout(timer);
  }, [categoryId, selectedGroupId, showLinkedSubStrip, scrollChipIntoView]);

  return (
    <View style={styles.catalogTools}>
      <View style={styles.catalogHead}>
        <Text accessibilityRole="header" style={[styles.catalogTitle, compact && styles.catalogTitleCompact]}>{live ? '直播频道' : drama ? '热门短剧' : chineseAnimation ? '国漫片库' : '影视片库'}</Text>
        <View style={styles.catalogActions}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="筛选与排序"
            accessibilityState={{ expanded }}
            onPress={() => {
              setExpanded((prev) => {
                const next = !prev;
                if (next) setShowCategories(false);
                return next;
              });
            }}
            style={({ pressed }) => [styles.filterBtn, WEB_NO_OUTLINE_STYLE, (expanded || filtered) && styles.filterActive, pressed && styles.pressed]}
          >
            <SettingsIcon size={15} color={GREEN} strokeWidth={1.8} />
            <Text style={styles.filterButtonText}>{filtered ? '已筛选' : '筛选'}</Text>
          </Pressable>
          <View style={styles.viewToggle} accessibilityLabel="显示方式">
            <Choice label={live ? '频道卡片' : '海报'} active={viewMode === 'grid'} onPress={() => onViewMode('grid')} />
            <Choice label="列表" active={viewMode === 'list'} onPress={() => onViewMode('list')} />
          </View>
        </View>
      </View>

      {categories.length > 0 ? (
        <View style={styles.categoryWrap}>
          {/* 第 1 行：一级大类（或少量分类直排） + 右侧渐隐 + 全览切换按钮 */}
          <View style={styles.categoryBarRow}>
            <ScrollView
              ref={primaryScrollRef}
              horizontal
              showsHorizontalScrollIndicator={false}
              onLayout={(e) => {
                primaryScrollWidthRef.current = e.nativeEvent.layout.width;
              }}
              style={[styles.categoryScroll, WEB_FADE_MASK_STYLE]}
              contentContainerStyle={styles.categoryScrollContent}
            >
              <Pressable
                accessibilityRole="tab"
                accessibilityState={{ selected: categoryId === null }}
                onLayout={(e) => {
                  primaryTabLayoutsRef.current.__all__ = {
                    x: e.nativeEvent.layout.x,
                    width: e.nativeEvent.layout.width,
                  };
                }}
                onPress={() => {
                  setSelectedGroupId(null);
                  setShowCategories(false);
                  onCategory(null);
                }}
                style={({ pressed }) => [
                  styles.primaryTabPill,
                  WEB_NO_OUTLINE_STYLE,
                  categoryId === null && styles.primaryTabPillActive,
                  pressed && styles.pressed,
                ]}
              >
                <Text
                  numberOfLines={1}
                  style={[
                    styles.primaryTabText,
                    WEB_NOWRAP_TEXT,
                    categoryId === null && styles.primaryTabTextActive,
                  ]}
                >
                  全部分类
                </Text>
              </Pressable>

              {grouping.useGroups
                ? grouping.groups.map((group) => {
                    const active = selectedGroupId === group.id;
                    return (
                      <Pressable
                        key={group.id}
                        accessibilityRole="tab"
                        accessibilityState={{ selected: active }}
                        onLayout={(e) => {
                          primaryTabLayoutsRef.current[group.id] = {
                            x: e.nativeEvent.layout.x,
                            width: e.nativeEvent.layout.width,
                          };
                        }}
                        onPress={() => {
                          setSelectedGroupId(group.id);
                          setPopoverGroupId(group.id);
                          setShowCategories(false);
                          onCategory(group.primaryCategoryId);
                        }}
                        style={({ pressed }) => [
                          styles.primaryTabPill,
                          WEB_NO_OUTLINE_STYLE,
                          active && styles.primaryTabPillActive,
                          pressed && styles.pressed,
                        ]}
                      >
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.primaryTabText,
                            WEB_NOWRAP_TEXT,
                            active && styles.primaryTabTextActive,
                          ]}
                        >
                          {group.label}
                        </Text>
                      </Pressable>
                    );
                  })
                : categories.map((category) => {
                    const active = categoryId === category.id;
                    return (
                      <Pressable
                        key={category.id}
                        accessibilityRole="tab"
                        accessibilityState={{ selected: active }}
                        onLayout={(e) => {
                          primaryTabLayoutsRef.current[category.id] = {
                            x: e.nativeEvent.layout.x,
                            width: e.nativeEvent.layout.width,
                          };
                        }}
                        onPress={() => {
                          setShowCategories(false);
                          onCategory(category.id);
                        }}
                        style={({ pressed }) => [
                          styles.primaryTabPill,
                          WEB_NO_OUTLINE_STYLE,
                          active && styles.primaryTabPillActive,
                          pressed && styles.pressed,
                        ]}
                      >
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.primaryTabText,
                            WEB_NOWRAP_TEXT,
                            active && styles.primaryTabTextActive,
                          ]}
                        >
                          {category.label}
                        </Text>
                      </Pressable>
                    );
                  })}
            </ScrollView>

            {showExpandButton ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={showCategories ? '收起分类面板' : '展开全部分类'}
                accessibilityState={{ expanded: showCategories }}
                onPress={() => {
                  setShowCategories((prev) => {
                    const next = !prev;
                    if (next) {
                      setExpanded(false);
                      if (selectedGroupId) setPopoverGroupId(selectedGroupId);
                    }
                    return next;
                  });
                }}
                style={({ pressed }) => [
                  styles.categoryExpandBtn,
                  WEB_NO_OUTLINE_STYLE,
                  showCategories && styles.categoryExpandBtnActive,
                  pressed && styles.pressed,
                ]}
              >
                <Text
                  numberOfLines={1}
                  style={[
                    styles.categoryExpandBtnText,
                    WEB_NOWRAP_TEXT,
                    showCategories && styles.categoryExpandBtnTextActive,
                  ]}
                >
                  {showCategories ? '收起 ▴' : grouping.useGroups ? '全览 ▾' : `全部(${categories.length}) ▾`}
                </Text>
              </Pressable>
            ) : null}
          </View>

          {/* 第 2 行：二级联动子类横滑条（仅在选中大类时轻量展露 1 行） */}
          {showLinkedSubStrip && activeGroup ? (
            <View style={styles.subStripTray} testID="video-sub-category-strip">
              <ScrollView
                ref={subScrollRef}
                horizontal
                showsHorizontalScrollIndicator={false}
                onLayout={(e) => {
                  subScrollWidthRef.current = e.nativeEvent.layout.width;
                }}
                style={[styles.categoryScroll, WEB_FADE_MASK_STYLE]}
                contentContainerStyle={styles.subStripScrollContent}
              >
                {activeGroup.items.map((cat) => {
                  const active = categoryId === cat.id;
                  return (
                    <Pressable
                      key={cat.id}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      onLayout={(e) => {
                        subChipLayoutsRef.current[cat.id] = {
                          x: e.nativeEvent.layout.x,
                          width: e.nativeEvent.layout.width,
                        };
                        if (active && subScrollWidthRef.current > 0) {
                          scrollChipIntoView(subScrollRef, subScrollWidthRef.current, {
                            x: e.nativeEvent.layout.x,
                            width: e.nativeEvent.layout.width,
                          });
                        }
                      }}
                      onPress={() => onCategory(cat.id)}
                      style={({ pressed }) => [
                        styles.subChip,
                        WEB_NO_OUTLINE_STYLE,
                        active && styles.subChipActive,
                        pressed && styles.pressed,
                      ]}
                    >
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.subChipText,
                          WEB_NOWRAP_TEXT,
                          active && styles.subChipTextActive,
                        ]}
                      >
                        {cat.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            </View>
          ) : null}

          {/* 展开态：紧凑限高左右分栏全览浮层（绝不撑爆手机首屏） */}
          {showCategories ? (
            grouping.useGroups && activePopoverGroup ? (
              <View
                testID="video-category-split-popover"
                style={[
                  styles.splitPopover,
                  compact && styles.splitPopoverCompact,
                ]}
              >
                <ScrollView
                  nestedScrollEnabled
                  showsVerticalScrollIndicator={false}
                  style={[styles.splitLeftRail, compact && styles.splitLeftRailCompact]}
                  contentContainerStyle={styles.splitLeftContent}
                >
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ selected: categoryId === null }}
                    onPress={() => {
                      setSelectedGroupId(null);
                      setShowCategories(false);
                      onCategory(null);
                    }}
                    style={({ pressed }) => [
                      styles.splitRailItem,
                      WEB_NO_OUTLINE_STYLE,
                      categoryId === null && styles.splitRailItemAllActive,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.splitRailText,
                        categoryId === null && styles.splitRailTextActive,
                      ]}
                    >
                      全部
                    </Text>
                    <Text style={styles.splitRailCount}>{categories.length}</Text>
                  </Pressable>

                  {grouping.groups.map((group) => {
                    const active = group.id === activePopoverGroup.id;
                    const containsSelected = selectedGroupId === group.id;
                    return (
                      <Pressable
                        key={group.id}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                        onPress={() => setPopoverGroupId(group.id)}
                        style={({ pressed }) => [
                          styles.splitRailItem,
                          WEB_NO_OUTLINE_STYLE,
                          active && styles.splitRailItemActive,
                          pressed && styles.pressed,
                        ]}
                      >
                        {active ? <View style={styles.splitRailBar} /> : null}
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.splitRailText,
                            (active || containsSelected) && styles.splitRailTextActive,
                          ]}
                        >
                          {group.label}
                        </Text>
                        <Text style={[styles.splitRailCount, active && styles.splitRailCountActive]}>
                          {group.items.length}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>

                <View style={styles.splitRightPane}>
                  <View style={styles.splitRightHead}>
                    <Text style={styles.splitRightTitle} numberOfLines={1}>
                      {activePopoverGroup.label} · {activePopoverGroup.items.length} 个分类
                    </Text>
                  </View>
                  <ScrollView
                    nestedScrollEnabled
                    showsVerticalScrollIndicator={false}
                    style={styles.splitRightScroll}
                    contentContainerStyle={styles.splitRightGrid}
                  >
                    {activePopoverGroup.items.map((cat) => {
                      const active = categoryId === cat.id;
                      return (
                        <Pressable
                          key={cat.id}
                          accessibilityRole="button"
                          accessibilityState={{ selected: active }}
                          onPress={() => {
                            setSelectedGroupId(activePopoverGroup.id);
                            setShowCategories(false);
                            onCategory(cat.id);
                          }}
                          style={({ pressed }) => [
                            styles.splitTile,
                            compact ? styles.splitTileMobile : styles.splitTileWide,
                            WEB_NO_OUTLINE_STYLE,
                            active && styles.splitTileActive,
                            pressed && styles.pressed,
                          ]}
                        >
                          <Text
                            numberOfLines={1}
                            style={[
                              styles.splitTileText,
                              active && styles.splitTileTextActive,
                            ]}
                          >
                            {cat.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </ScrollView>
                </View>
              </View>
            ) : (
              <ScrollView
                nestedScrollEnabled
                showsVerticalScrollIndicator={false}
                style={styles.categoryFlatPopover}
                contentContainerStyle={styles.splitRightGrid}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected: categoryId === null }}
                  onPress={() => {
                    setShowCategories(false);
                    onCategory(null);
                  }}
                  style={({ pressed }) => [
                    styles.splitTile,
                    compact ? styles.splitTileMobile : styles.splitTileWide,
                    WEB_NO_OUTLINE_STYLE,
                    categoryId === null && styles.splitTileActive,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.splitTileText,
                      categoryId === null && styles.splitTileTextActive,
                    ]}
                  >
                    全部分类
                  </Text>
                </Pressable>
                {categories.map((category) => {
                  const active = categoryId === category.id;
                  return (
                    <Pressable
                      key={category.id}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      onPress={() => {
                        setShowCategories(false);
                        onCategory(category.id);
                      }}
                      style={({ pressed }) => [
                        styles.splitTile,
                        compact ? styles.splitTileMobile : styles.splitTileWide,
                        WEB_NO_OUTLINE_STYLE,
                        active && styles.splitTileActive,
                        pressed && styles.pressed,
                      ]}
                    >
                      <Text
                        numberOfLines={1}
                        style={[styles.splitTileText, active && styles.splitTileTextActive]}
                      >
                        {category.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            )
          ) : null}
        </View>
      ) : null}
      {expanded ? (
        <View style={styles.filterPanel}>
          <View style={styles.filterGroup}>
            <Text style={styles.filterLabel}>排序</Text>
            <Choice label="默认" active={filters.sortBy === 'default'} onPress={() => onFilters({ ...filters, sortBy: 'default' })} />
            {!live ? <Choice label="年份" active={filters.sortBy === 'year'} onPress={() => onFilters({ ...filters, sortBy: 'year' })} /> : null}
            <Choice label={live ? '频道名' : '片名'} active={filters.sortBy === 'title'} onPress={() => onFilters({ ...filters, sortBy: 'title' })} />
            <Choice label={live ? '仅有台标' : '仅有海报'} active={filters.hasPosterOnly} onPress={() => onFilters({ ...filters, hasPosterOnly: !filters.hasPosterOnly })} />
          </View>
          {!live ? (
            <View style={styles.filterGroup}>
              <Text style={styles.filterLabel}>状态</Text>
              <Choice label="全部" active={filters.remarksMode === 'all'} onPress={() => onFilters({ ...filters, remarksMode: 'all' })} />
              <Choice label="标注高清" active={filters.remarksMode === 'hd'} onPress={() => onFilters({ ...filters, remarksMode: 'hd' })} />
              <Choice label="更新中" active={filters.remarksMode === 'updating'} onPress={() => onFilters({ ...filters, remarksMode: 'updating' })} />
            </View>
          ) : null}
          {!live && years.length > 0 ? (
            <View style={styles.filterGroup}>
              <Text style={styles.filterLabel}>年份</Text>
              <Choice label="不限" active={filters.year === 'all'} onPress={() => onFilters({ ...filters, year: 'all' })} />
              {years.map((year) => <Choice key={year} label={year} active={filters.year === year} onPress={() => onFilters({ ...filters, year })} />)}
            </View>
          ) : null}
          {filtered ? <Choice label="重置筛选" active={false} onPress={() => onFilters(DEFAULT_VIDEO_FILTER_STATE)} /> : null}
        </View>
      ) : null}
    </View>
  );
}

export function VideoLiveChannelCard({ video, onPress }: { video: MacCmsVideo; onPress: () => void }) {
  const quality = video.verifiedLiveResolution;
  const category = video.rating === 'adult' ? '18+' : video.category || '直播';
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`播放直播 ${video.title}${quality ? '，' + quality : ''}`} onPress={onPress} style={({ pressed }) => [styles.channelCard, pressed && styles.pressed]}>
      {video.posterUrl ? (
        <VideoPosterCover width={39} height={39} title={video.title} posterUrl={video.posterUrl} borderRadius={8} compact resizeMode="contain" />
      ) : (
        <View style={styles.channelLogo}>
          <Svg width={21} height={21} viewBox="0 0 24 24" fill="none" stroke={GREEN} strokeWidth={1.65} strokeLinecap="round" strokeLinejoin="round">
            <Rect x={3} y={7} width={18} height={13} rx={2} />
            <Path d="m8.5 3 3.5 4 3.5-4M8 23h8" />
          </Svg>
        </View>
      )}
      <View style={styles.channelCopy}>
        <Text style={styles.channelTitle} numberOfLines={2}>{video.title}</Text>
        <View style={styles.channelMeta}>
          {quality ? <Text style={[styles.channelQuality, quality === '4K' && styles.channelUhd]}>{quality}</Text>
            : <View style={styles.liveDot} />}
          <Text style={styles.channelType} numberOfLines={1}>{category}</Text>
        </View>
      </View>
      <ChevronIcon size={13} color={GREEN} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  modeTrack: { flexShrink: 0, flexDirection: 'row', alignItems: 'center', padding: 3, borderRadius: 12, gap: 2, backgroundColor: '#EEEDE6' },
  modeBtn: { minHeight: 36, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12, borderRadius: 10 },
  compactMode: { paddingHorizontal: 9, minWidth: 44 },
  modeActive: { backgroundColor: GREEN },
  modeText: { color: MUTED, fontSize: 13, fontWeight: '700' },
  modeActiveText: { color: '#FFF' },
  liveDot: { backgroundColor: '#CC6249', width: 6, height: 6, borderRadius: 3 },
  spotlight: { flexDirection: 'row', alignItems: 'center', gap: 18, paddingHorizontal: 30, paddingVertical: 20, borderRadius: 22, backgroundColor: '#192B24', overflow: 'hidden' },
  spotlightCompact: { paddingHorizontal: 14, paddingVertical: 11, gap: 10, borderRadius: 16 },
  spotlightCopy: { flex: 1, minWidth: 0, gap: 4 },
  spotlightKicker: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  spotlightDot: { width: 5, height: 5, borderRadius: 3, backgroundColor: '#92D6B6' },
  spotlightKickerText: { color: '#A8D7C2', fontSize: 11, fontWeight: '700', letterSpacing: 0.7 },
  spotlightTitle: { fontSize: 32, lineHeight: 40, color: '#FCF9EF', fontWeight: '800' },
  spotlightTitleCompact: { fontSize: 19, lineHeight: 24 },
  spotlightMeta: { color: '#BDCEC3', fontSize: 12, lineHeight: 16 },
  spotlightDescription: { marginTop: 4, color: '#D4DED4', fontSize: 13, lineHeight: 21, maxWidth: 520 },
  spotlightPlay: { marginTop: 8, alignSelf: 'flex-start', minHeight: 38, borderRadius: 10, flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 12, backgroundColor: '#DBEFDE' },
  spotlightPlayCompact: { marginTop: 5, minHeight: 32, borderRadius: 9, paddingHorizontal: 10, gap: 5 },
  spotlightPlayText: { color: '#17352A', fontSize: 13, fontWeight: '800' },
  spotlightPlayTextCompact: { fontSize: 12 },
  spotlightArt: { flexShrink: 0 },
  resumeCard: { flexDirection: 'row', alignItems: 'center', padding: 9, paddingRight: 12, gap: 11, backgroundColor: '#FFFCF7', borderRadius: 15, borderWidth: 1, borderColor: BORDER },
  resumeCopy: { flex: 1, minWidth: 0, gap: 3 },
  resumeKicker: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  resumeLabel: { fontSize: 11, color: GREEN, fontWeight: '700' },
  resumeTitle: { color: INK, fontSize: 14, fontWeight: '800' },
  resumeMeta: { color: MUTED, fontSize: 11, lineHeight: 15 },
  resumeProgress: { height: 3, borderRadius: 2, marginTop: 2, backgroundColor: '#E8ECE4', maxWidth: 360, overflow: 'hidden' },
  resumeProgressFill: { height: 3, backgroundColor: '#4B946E', borderRadius: 2 },
  resumePlay: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: '#E8F3EB' },
  catalogTools: { gap: 8 },
  catalogHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 },
  catalogTitle: { color: INK, fontSize: 21, lineHeight: 29, fontWeight: '800' },
  catalogTitleCompact: { fontSize: 18, lineHeight: 24 },
  catalogActions: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  categoryWrap: { gap: 7 },
  categoryBarRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  categoryScroll: { flex: 1, minWidth: 0 },
  categoryScrollContent: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingRight: 16 },
  primaryTabPill: {
    minHeight: 32,
    paddingHorizontal: 12,
    borderRadius: 999,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.88)',
    borderWidth: 1,
    borderColor: BORDER,
  },
  primaryTabPillActive: {
    backgroundColor: GREEN,
    borderColor: GREEN,
  },
  primaryTabText: {
    color: '#46544B',
    fontSize: 12.5,
    fontWeight: '600',
  },
  primaryTabTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  categoryExpandBtn: {
    minHeight: 32,
    paddingHorizontal: 10,
    borderRadius: 11,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#FFFCF7',
    borderWidth: 1,
    borderColor: '#D6DFD8',
    flexShrink: 0,
  },
  categoryExpandBtnActive: {
    backgroundColor: GREEN,
    borderColor: GREEN,
  },
  categoryExpandBtnText: {
    color: GREEN,
    fontSize: 12,
    fontWeight: '700',
  },
  categoryExpandBtnTextActive: {
    color: '#FFFFFF',
  },
  subStripTray: {
    backgroundColor: '#FFFCF7',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: BORDER,
    paddingVertical: 5,
    paddingHorizontal: 8,
  },
  subStripScrollContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingRight: 14,
  },
  subChip: {
    minHeight: 28,
    paddingHorizontal: 10,
    borderRadius: 8,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'transparent',
  },
  subChipActive: {
    backgroundColor: GREEN_SOFT,
  },
  subChipText: {
    color: '#516057',
    fontSize: 12,
    fontWeight: '600',
  },
  subChipTextActive: {
    color: GREEN,
    fontWeight: '700',
  },
  splitPopover: {
    flexDirection: 'row',
    height: 268,
    borderRadius: 16,
    backgroundColor: '#FFFCF7',
    borderWidth: 1,
    borderColor: '#DCE2DA',
    overflow: 'hidden',
  },
  splitPopoverCompact: {
    height: 232,
  },
  splitLeftRail: {
    width: 108,
    flexGrow: 0,
    flexShrink: 0,
    backgroundColor: '#F3F1E9',
    borderRightWidth: 1,
    borderRightColor: '#E6E8E0',
  },
  splitLeftRailCompact: {
    width: 86,
  },
  splitLeftContent: {
    paddingVertical: 4,
    gap: 1,
  },
  splitRailItem: {
    position: 'relative',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 9,
    paddingVertical: 7,
    gap: 4,
  },
  splitRailItemActive: {
    backgroundColor: '#FFFCF7',
  },
  splitRailItemAllActive: {
    backgroundColor: GREEN_SOFT,
  },
  splitRailBar: {
    position: 'absolute',
    left: 0,
    top: 6,
    bottom: 6,
    width: 3,
    borderTopRightRadius: 3,
    borderBottomRightRadius: 3,
    backgroundColor: GREEN,
  },
  splitRailText: {
    flex: 1,
    minWidth: 0,
    fontSize: 12,
    fontWeight: '600',
    color: '#56645B',
  },
  splitRailTextActive: {
    color: GREEN,
    fontWeight: '800',
  },
  splitRailCount: {
    fontSize: 10.5,
    fontWeight: '600',
    color: '#86938B',
  },
  splitRailCountActive: {
    color: GREEN,
  },
  splitRightPane: {
    flex: 1,
    minWidth: 0,
    paddingHorizontal: 10,
    paddingTop: 9,
    paddingBottom: 6,
  },
  splitRightHead: {
    marginBottom: 8,
  },
  splitRightTitle: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#6E7C73',
  },
  splitRightScroll: {
    flex: 1,
  },
  splitRightGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    paddingBottom: 6,
  },
  splitTile: {
    height: 34,
    paddingHorizontal: 8,
    borderRadius: 9,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#F3F2EC',
  },
  splitTileMobile: {
    width: '48%',
  },
  splitTileWide: {
    width: '31.5%',
  },
  splitTileActive: {
    backgroundColor: GREEN,
  },
  splitTileText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#3A4740',
    textAlign: 'center',
  },
  splitTileTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  categoryFlatPopover: {
    maxHeight: 210,
    padding: 10,
    borderRadius: 14,
    backgroundColor: '#FFFCF7',
    borderWidth: 1,
    borderColor: '#DCE2DA',
  },
  filterBtn: { flexDirection: 'row', alignItems: 'center', minHeight: 34, borderRadius: 10, paddingHorizontal: 8, gap: 4, borderWidth: 1, borderColor: BORDER, backgroundColor: '#FFFCF7' },
  filterActive: { backgroundColor: '#E9F3EC', borderColor: '#CFE1D4' },
  filterButtonText: { color: GREEN, fontSize: 12, fontWeight: '700' },
  viewToggle: { flexDirection: 'row', gap: 2, padding: 2, borderRadius: 11, backgroundColor: '#EEEDE6' },
  choice: { minHeight: 32, paddingHorizontal: 9, borderRadius: 9, justifyContent: 'center', alignSelf: 'flex-start', backgroundColor: '#EFEEE8' },
  choiceActive: { backgroundColor: '#DEEEE3' },
  choiceText: { color: '#4C5A51', fontSize: 12, fontWeight: '600' },
  choiceActiveText: { color: GREEN, fontSize: 12, fontWeight: '800' },
  filterPanel: { gap: 8, backgroundColor: '#FFFCF7', borderWidth: 1, borderColor: BORDER, borderRadius: 14, padding: 10 },
  filterGroup: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  filterLabel: { color: MUTED, fontSize: 12, fontWeight: '700', minWidth: 30 },
  channelCard: { minHeight: 72, flex: 1, flexDirection: 'row', alignItems: 'center', minWidth: 0, gap: 8, padding: 8, borderRadius: 13, borderWidth: 1, borderColor: BORDER, backgroundColor: '#FFFCF7' },
  channelLogo: { width: 39, height: 39, borderRadius: 8, backgroundColor: '#E8F3EB', alignItems: 'center', justifyContent: 'center' },
  channelCopy: { flex: 1, minWidth: 0, gap: 4 },
  channelTitle: { color: INK, fontSize: 13, lineHeight: 17, fontWeight: '700' },
  channelMeta: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  channelType: { color: MUTED, fontSize: 10, flexShrink: 1 },
  channelQuality: { paddingHorizontal: 4, paddingVertical: 1, borderRadius: 4, backgroundColor: '#E8F4EC', color: GREEN, fontSize: 10, fontWeight: '700' },
  channelUhd: { backgroundColor: '#FAEDCF', color: '#775015' },
  pressed: { opacity: 0.77 },
});
