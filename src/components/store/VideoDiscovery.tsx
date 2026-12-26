import React from 'react';
import { LinearGradient } from 'expo-linear-gradient';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Text, View, type TextStyle, type ViewStyle } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';
import { buildVideoCategoryGroups, findVideoCategoryGroupId } from '../../application/videoCategoryGroups';
import type { MacCmsCategory, MacCmsVideo, VideoCatalogSortMode } from '../../infrastructure/video/macCmsClient';
import type { VideoWatchRecord } from '../../infrastructure/video/videoWatchHistory';
import { ChevronIcon, ClockIcon, SettingsIcon } from '../Icons';
import { useAppTheme } from '../useAppTheme';
import { resolveTouchHitSlop } from '../../theme/tokens';
import { VideoPosterCover } from '../video/VideoPosterCard';

const GREEN = '#195E47';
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
  const { isDark, palette } = useAppTheme();
  const activeTextColor = isDark ? '#081611' : '#FFFFFF';
  return (
    <View
      style={[
        styles.modeTrack,
        {
          backgroundColor: isDark ? 'rgba(255, 255, 255, 0.06)' : 'rgba(25, 42, 35, 0.045)',
        },
      ]}
      accessibilityRole="tablist"
    >
      {(['vod', 'live'] as const).map((item) => {
        const label = item === 'vod' ? '影视点播' : '电视直播';
        const active = item === mode;
        return (
          <Pressable
            key={item}
            accessibilityRole="tab"
            accessibilityLabel={label}
            accessibilityState={{ selected: active }}
            hitSlop={resolveTouchHitSlop(36)}
            onPress={() => onMode(item)}
            style={({ pressed }) => [
              styles.modeBtn,
              compact && styles.compactMode,
              active && { backgroundColor: palette.pine },
              pressed && styles.pressed,
            ]}
          >
            <Text
              numberOfLines={1}
              style={[
                styles.modeText,
                { color: active ? activeTextColor : palette.muted },
              ]}
            >
              {compact ? (item === 'vod' ? '点播' : '直播') : label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function VideoSpotlight({ video, drama, compact, onPlay }: { video: MacCmsVideo; drama?: boolean; compact: boolean; onPlay: () => void }) {
  const { isDark } = useAppTheme();
  const meta = [video.category, video.year, video.remarks].filter(Boolean).join('  ·  ');
  const webLiftAttr = Platform.OS === 'web' ? ({ dataSet: { cardLift: '1' } } as Record<string, unknown>) : {};
  return (
    <View
      {...webLiftAttr}
      style={[
        styles.spotlight,
        compact && styles.spotlightCompact,
        {
          borderColor: isDark ? 'rgba(255, 255, 255, 0.16)' : 'rgba(25, 94, 71, 0.20)',
        },
        Platform.OS === 'web'
          ? ({
              boxShadow: isDark
                ? '0 18px 40px rgba(0, 0, 0, 0.48), inset 0 1px 0 rgba(255, 255, 255, 0.18)'
                : '0 14px 32px rgba(18, 29, 25, 0.16), inset 0 1px 0 rgba(255, 255, 255, 0.16)',
            } as unknown as ViewStyle)
          : null,
      ]}
    >
      <LinearGradient
        pointerEvents="none"
        colors={isDark ? ['#0F171A', '#152522', '#214539'] : ['#121D19', '#182A24', '#355C4A']}
        start={{ x: 0, y: 0.55 }}
        end={{ x: 1, y: 0.35 }}
        style={StyleSheet.absoluteFill}
      />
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
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`播放 ${video.title}`}
          hitSlop={resolveTouchHitSlop(compact ? 36 : 40)}
          onPress={onPlay}
          style={({ pressed }) => [styles.spotlightPlay, compact && styles.spotlightPlayCompact, pressed && styles.pressed]}
        >
          <PlayGlyph color="#17352A" size={compact ? 12 : 14} />
          <Text style={[styles.spotlightPlayText, compact && styles.spotlightPlayTextCompact]}>立即播放</Text>
        </Pressable>
      </View>
      <View pointerEvents="none" style={styles.spotlightArt}>
        <VideoPosterCover width={compact ? 74 : 154} height={compact ? 108 : 215} title={video.title} posterUrl={video.posterUrl} borderRadius={12} />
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
  const { isDark, palette } = useAppTheme();
  const duration = Math.max(0, record.durationSec);
  const position = Math.max(0, Math.floor(record.positionSec));
  const elapsed = `${Math.floor(position / 60)}:${String(position % 60).padStart(2, '0')}`;
  const episode = record.episodeTitle || `第 ${record.episodeIndex + 1} 集`;
  const percent = duration > 0 ? Math.min(position / duration, 1) * 100 : 0;
  const webLiftAttr = Platform.OS === 'web' ? ({ dataSet: { cardLift: '1' } } as Record<string, unknown>) : {};
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`继续播放 ${record.title}，${episode}`}
      accessibilityState={{ busy, disabled: busy }}
      disabled={busy}
      onPress={onPress}
      {...webLiftAttr}
      style={({ pressed }) => [
        styles.resumeCard,
        {
          backgroundColor: palette.surfaceTranslucent,
          borderColor: palette.hairline,
        },
        Platform.OS === 'web'
          ? ({
              boxShadow: isDark
                ? `0 10px 26px rgba(0, 0, 0, 0.36), inset 0 1px 0 ${palette.specularRim}`
                : `0 6px 18px rgba(24, 38, 32, 0.05), inset 0 1px 0 ${palette.specularRim}`,
            } as unknown as ViewStyle)
          : null,
        pressed && styles.pressed,
      ]}
    >
      <VideoPosterCover width={44} height={60} posterUrl={record.posterUrl} title={record.title} rating={record.rating} borderRadius={8} compact />
      <View style={styles.resumeCopy}>
        <View style={styles.resumeKicker}>
          <ClockIcon size={12} strokeWidth={2} color={palette.pine} />
          <Text style={[styles.resumeLabel, { color: palette.pine }]}>继续观看</Text>
        </View>
        <Text style={[styles.resumeTitle, { color: palette.ink }]} numberOfLines={1}>{record.title}</Text>
        <Text style={[styles.resumeMeta, { color: palette.muted }]} numberOfLines={1}>{episode}{position > 5 ? ` · ${elapsed}` : ''} · {sourceName}</Text>
        {percent > 0 ? (
          <View style={[styles.resumeProgress, { backgroundColor: palette.hairline }]}>
            <View style={[styles.resumeProgressFill, { width: `${percent}%`, backgroundColor: palette.pine }]} />
          </View>
        ) : null}
      </View>
      <View style={[styles.resumePlay, { backgroundColor: palette.pineSoft }]}>
        {busy ? <ActivityIndicator color={palette.pine} size="small" /> : <PlayGlyph size={15} color={palette.pine} />}
      </View>
    </Pressable>
  );
}

function Choice({
  label,
  active,
  onPress,
  accentColor,
  accentSoft,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
  accentColor?: string;
  accentSoft?: string;
}) {
  const { palette } = useAppTheme();
  const activeColor = accentColor ?? palette.pine;
  const activeBg = accentSoft ?? palette.pineSoft;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      hitSlop={resolveTouchHitSlop(32)}
      onPress={onPress}
      style={({ pressed }) => [
        styles.choice,
        {
          backgroundColor: active ? activeBg : 'transparent',
          borderColor: 'transparent',
        },
        WEB_NO_OUTLINE_STYLE,
        pressed && styles.pressed,
      ]}
    >
      <Text
        numberOfLines={1}
        style={[
          styles.choiceText,
          { color: active ? activeColor : palette.muted },
          WEB_NOWRAP_TEXT,
          active && styles.choiceActiveTextWeight,
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

export function VideoCatalogTools({ live, drama, compact, browseMode, onBrowseMode, showBrowseModes, categories, categoryId, onCategory, sortMode, onSortMode, updatedHint, years, filters, onFilters, viewMode, onViewMode }: {
  live: boolean;
  drama?: boolean;
  chineseAnimation?: boolean;
  compact: boolean;
  browseMode?: VideoBrowseMode;
  onBrowseMode?: (mode: VideoBrowseMode) => void;
  showBrowseModes?: boolean;
  categories: MacCmsCategory[];
  categoryId: string | null;
  onCategory: (id: string | null) => void;
  sortMode?: VideoCatalogSortMode;
  onSortMode?: (mode: VideoCatalogSortMode) => void;
  updatedHint?: string | null;
  years: string[];
  filters: VideoFilterState;
  onFilters: (filter: VideoFilterState) => void;
  viewMode: 'grid' | 'list';
  onViewMode: (mode: 'grid' | 'list') => void;
}) {
  const { isDark, palette } = useAppTheme();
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

  const activePrimaryTextColor = drama ? '#FFFFFF' : isDark ? '#081611' : '#FFFFFF';
  const catAccent = drama ? (isDark ? '#FF8C66' : '#E0532C') : palette.pine;
  const catAccentSoft = drama
    ? isDark
      ? 'rgba(255, 107, 61, 0.20)'
      : 'rgba(255, 107, 61, 0.12)'
    : palette.pineSoft;
  const catAccentBorder = drama
    ? isDark
      ? 'rgba(255, 134, 96, 0.42)'
      : 'rgba(255, 107, 61, 0.28)'
    : palette.pineBorder;
  const glassSurfaceShadow =
    Platform.OS === 'web'
      ? ({
          boxShadow: isDark
            ? `0 12px 30px rgba(0, 0, 0, 0.38), inset 0 1px 0 ${palette.specularRim}`
            : `0 6px 18px rgba(24, 38, 32, 0.06), inset 0 1px 0 ${palette.specularRim}`,
        } as unknown as ViewStyle)
      : null;

  const activeSortMode: VideoCatalogSortMode = sortMode ?? 'hot';
  const hasLeadingMode = Boolean((showBrowseModes && browseMode && onBrowseMode) || onSortMode);
  const filterTrigger = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="筛选与排序"
      accessibilityState={{ expanded }}
      hitSlop={resolveTouchHitSlop(36)}
      onPress={() => {
        setExpanded((prev) => {
          const next = !prev;
          if (next) setShowCategories(false);
          return next;
        });
      }}
      style={({ pressed }) => [
        styles.filterBtn,
        {
          backgroundColor: expanded || filtered ? catAccentSoft : palette.surfaceSubtle,
          borderColor: expanded || filtered ? catAccentBorder : 'transparent',
        },
        WEB_NO_OUTLINE_STYLE,
        pressed && styles.pressed,
      ]}
    >
      <SettingsIcon size={13} color={expanded || filtered ? catAccent : palette.muted} strokeWidth={1.9} />
      <Text style={[styles.filterButtonText, { color: expanded || filtered ? catAccent : palette.muted }]}>
        {filtered ? '已筛选' : '筛选'}
      </Text>
    </Pressable>
  );

  return (
    <View style={styles.catalogTools}>
      {/* AC-2 第 1 行：无边框极简分类横滑流 + 全览（与图书/漫画 100% 视觉同构） */}
      {categories.length > 0 ? (
        <View style={styles.categoryWrap}>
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
                hitSlop={resolveTouchHitSlop(34)}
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
                  {
                    backgroundColor: categoryId === null ? catAccentSoft : 'transparent',
                    borderWidth: 0,
                  },
                  WEB_NO_OUTLINE_STYLE,
                  pressed && styles.pressed,
                ]}
              >
                <Text
                  numberOfLines={1}
                  style={[
                    styles.primaryTabText,
                    { color: categoryId === null ? catAccent : palette.muted },
                    WEB_NOWRAP_TEXT,
                    categoryId === null && styles.primaryTabTextActiveWeight,
                  ]}
                >
                  全部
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
                        hitSlop={resolveTouchHitSlop(34)}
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
                          {
                            backgroundColor: active ? catAccentSoft : 'transparent',
                            borderWidth: 0,
                          },
                          WEB_NO_OUTLINE_STYLE,
                          pressed && styles.pressed,
                        ]}
                      >
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.primaryTabText,
                            { color: active ? catAccent : palette.muted },
                            WEB_NOWRAP_TEXT,
                            active && styles.primaryTabTextActiveWeight,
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
                        hitSlop={resolveTouchHitSlop(34)}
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
                          {
                            backgroundColor: active ? catAccentSoft : 'transparent',
                            borderWidth: 0,
                          },
                          WEB_NO_OUTLINE_STYLE,
                          pressed && styles.pressed,
                        ]}
                      >
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.primaryTabText,
                            { color: active ? catAccent : palette.muted },
                            WEB_NOWRAP_TEXT,
                            active && styles.primaryTabTextActiveWeight,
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
                hitSlop={resolveTouchHitSlop(34)}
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
                  {
                    backgroundColor: showCategories ? catAccentSoft : palette.surfaceSubtle,
                    borderWidth: 0,
                  },
                  WEB_NO_OUTLINE_STYLE,
                  pressed && styles.pressed,
                ]}
              >
                <Text
                  numberOfLines={1}
                  style={[
                    styles.categoryExpandBtnText,
                    { color: showCategories ? catAccent : palette.muted },
                    WEB_NOWRAP_TEXT,
                  ]}
                >
                  {showCategories ? '收起 ▴' : '全览 ▾'}
                </Text>
              </Pressable>
            ) : null}
          </View>

          {/* 第 2 行：二级联动子类横滑条（仅在选中大类时轻量展露 1 行） */}
          {showLinkedSubStrip && activeGroup ? (
            <View
              style={[
                styles.subStripTray,
                {
                  backgroundColor: palette.surfaceTranslucent,
                  borderColor: palette.hairline,
                },
              ]}
              testID="video-sub-category-strip"
            >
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
                      hitSlop={resolveTouchHitSlop(30)}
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
                        active && { backgroundColor: catAccentSoft },
                        pressed && styles.pressed,
                      ]}
                    >
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.subChipText,
                          { color: active ? catAccent : palette.muted },
                          WEB_NOWRAP_TEXT,
                          active && styles.primaryTabTextActiveWeight,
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
                  {
                    backgroundColor: palette.surfaceElevated,
                    borderColor: palette.hairlineStrong,
                  },
                  glassSurfaceShadow,
                ]}
              >
                <ScrollView
                  nestedScrollEnabled
                  showsVerticalScrollIndicator={false}
                  style={[
                    styles.splitLeftRail,
                    compact && styles.splitLeftRailCompact,
                    {
                      backgroundColor: palette.surfaceSubtle,
                      borderRightColor: palette.hairline,
                    },
                  ]}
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
                      categoryId === null && { backgroundColor: catAccentSoft },
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.splitRailText,
                        { color: categoryId === null ? catAccent : palette.muted },
                        categoryId === null && styles.splitRailTextActiveWeight,
                      ]}
                    >
                      全部
                    </Text>
                    <Text style={[styles.splitRailCount, { color: categoryId === null ? catAccent : palette.subtle }]}>{categories.length}</Text>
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
                          active && { backgroundColor: palette.surfaceElevated },
                          pressed && styles.pressed,
                        ]}
                      >
                        {active ? <View style={[styles.splitRailBar, { backgroundColor: catAccent }]} /> : null}
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.splitRailText,
                            { color: active || containsSelected ? catAccent : palette.muted },
                            (active || containsSelected) && styles.splitRailTextActiveWeight,
                          ]}
                        >
                          {group.label}
                        </Text>
                        <Text style={[styles.splitRailCount, { color: active ? catAccent : palette.subtle }]}>
                          {group.items.length}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>

                <View style={styles.splitRightPane}>
                  <View style={styles.splitRightHead}>
                    <Text style={[styles.splitRightTitle, { color: palette.subtle }]} numberOfLines={1}>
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
                            {
                              backgroundColor: active
                                ? catAccent
                                : isDark
                                  ? 'rgba(255, 255, 255, 0.06)'
                                  : palette.surfaceSubtle,
                              borderColor: active ? catAccent : palette.hairline,
                            },
                            WEB_NO_OUTLINE_STYLE,
                            pressed && styles.pressed,
                          ]}
                        >
                          <Text
                            numberOfLines={1}
                            style={[
                              styles.splitTileText,
                              { color: active ? activePrimaryTextColor : palette.ink },
                              active && styles.primaryTabTextActiveWeight,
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
                style={[
                  styles.categoryFlatPopover,
                  {
                    backgroundColor: palette.surfaceElevated,
                    borderColor: palette.hairlineStrong,
                  },
                  glassSurfaceShadow,
                ]}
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
                    {
                      backgroundColor: categoryId === null
                        ? catAccent
                        : isDark
                          ? 'rgba(255, 255, 255, 0.06)'
                          : palette.surfaceSubtle,
                      borderColor: categoryId === null ? catAccent : palette.hairline,
                    },
                    WEB_NO_OUTLINE_STYLE,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.splitTileText,
                      { color: categoryId === null ? activePrimaryTextColor : palette.ink },
                      categoryId === null && styles.primaryTabTextActiveWeight,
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
                        {
                          backgroundColor: active
                            ? catAccent
                            : isDark
                              ? 'rgba(255, 255, 255, 0.06)'
                              : palette.surfaceSubtle,
                          borderColor: active ? catAccent : palette.hairline,
                        },
                        WEB_NO_OUTLINE_STYLE,
                        pressed && styles.pressed,
                      ]}
                    >
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.splitTileText,
                          { color: active ? activePrimaryTextColor : palette.ink },
                          active && styles.primaryTabTextActiveWeight,
                        ]}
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

      {/* AC-2 精简工具行：左放点播/直播或短剧排序（无排序源时直接轻放筛选钮，零冗余大标题占位），右放视图切换 */}
      <View style={styles.catalogHead}>
        {showBrowseModes && browseMode && onBrowseMode ? (
          <VideoBrowseModes mode={browseMode} onMode={onBrowseMode} compact={compact} />
        ) : onSortMode ? (
          <View
            testID="video-sort-mode-bar"
            accessibilityRole="tablist"
            accessibilityLabel="短剧排序方式"
            style={[
              styles.sortTrack,
              {
                backgroundColor: isDark ? 'rgba(255, 255, 255, 0.06)' : 'rgba(25, 42, 35, 0.045)',
              },
            ]}
          >
            {(
              [
                { id: 'hot' as const, label: '最热' },
                { id: 'new_rank' as const, label: '新剧榜' },
                { id: 'latest' as const, label: '最新' },
              ] as const
            ).map((opt) => {
              const active = activeSortMode === opt.id;
              return (
                <Pressable
                  key={opt.id}
                  testID={`video-sort-mode-${opt.id}`}
                  accessibilityRole="tab"
                  accessibilityLabel={opt.label}
                  accessibilityState={{ selected: active }}
                  hitSlop={resolveTouchHitSlop(34)}
                  onPress={() => onSortMode(opt.id)}
                  style={({ pressed }) => [
                    styles.sortPill,
                    compact && styles.sortPillCompact,
                    active && { backgroundColor: catAccent },
                    WEB_NO_OUTLINE_STYLE,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.sortPillText,
                      compact && styles.sortPillTextCompact,
                      WEB_NOWRAP_TEXT,
                      { color: active ? activePrimaryTextColor : palette.muted },
                      active && styles.primaryTabTextActiveWeight,
                    ]}
                  >
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        ) : (
          filterTrigger
        )}

        <View style={styles.catalogActions}>
          {hasLeadingMode ? filterTrigger : null}
          <View
            style={[
              styles.viewToggle,
              {
                backgroundColor: isDark ? 'rgba(255, 255, 255, 0.06)' : 'rgba(25, 42, 35, 0.045)',
              },
            ]}
            accessibilityLabel="显示方式"
          >
            <Choice
              label={live ? '频道' : '海报'}
              active={viewMode === 'grid'}
              onPress={() => onViewMode('grid')}
              accentColor={catAccent}
              accentSoft={catAccentSoft}
            />
            <Choice
              label="列表"
              active={viewMode === 'list'}
              onPress={() => onViewMode('list')}
              accentColor={catAccent}
              accentSoft={catAccentSoft}
            />
          </View>
        </View>
      </View>

      {onSortMode && updatedHint && !compact ? (
        <View style={styles.updatedHintRow} testID="video-sort-updated-hint">
          <View style={[styles.updatedLiveDot, { backgroundColor: catAccent }]} />
          <Text
            numberOfLines={1}
            style={[styles.updatedHintText, { color: palette.subtle }]}
          >
            {updatedHint}
          </Text>
        </View>
      ) : null}

      {expanded ? (
        <View
          style={[
            styles.filterPanel,
            {
              backgroundColor: palette.surfaceTranslucent,
              borderColor: palette.hairline,
            },
            glassSurfaceShadow,
          ]}
        >
          <View style={styles.filterGroup}>
            <Text style={[styles.filterLabel, { color: palette.muted }]}>排序</Text>
            <Choice label="默认" active={filters.sortBy === 'default'} onPress={() => onFilters({ ...filters, sortBy: 'default' })} accentColor={catAccent} accentSoft={catAccentSoft} />
            {!live ? <Choice label="年份" active={filters.sortBy === 'year'} onPress={() => onFilters({ ...filters, sortBy: 'year' })} accentColor={catAccent} accentSoft={catAccentSoft} /> : null}
            <Choice label={live ? '频道名' : '片名'} active={filters.sortBy === 'title'} onPress={() => onFilters({ ...filters, sortBy: 'title' })} accentColor={catAccent} accentSoft={catAccentSoft} />
            <Choice label={live ? '仅有台标' : '仅有海报'} active={filters.hasPosterOnly} onPress={() => onFilters({ ...filters, hasPosterOnly: !filters.hasPosterOnly })} accentColor={catAccent} accentSoft={catAccentSoft} />
          </View>
          {!live ? (
            <View style={styles.filterGroup}>
              <Text style={[styles.filterLabel, { color: palette.muted }]}>状态</Text>
              <Choice label="全部" active={filters.remarksMode === 'all'} onPress={() => onFilters({ ...filters, remarksMode: 'all' })} accentColor={catAccent} accentSoft={catAccentSoft} />
              <Choice label="标注高清" active={filters.remarksMode === 'hd'} onPress={() => onFilters({ ...filters, remarksMode: 'hd' })} accentColor={catAccent} accentSoft={catAccentSoft} />
              <Choice label="更新中" active={filters.remarksMode === 'updating'} onPress={() => onFilters({ ...filters, remarksMode: 'updating' })} accentColor={catAccent} accentSoft={catAccentSoft} />
            </View>
          ) : null}
          {!live && years.length > 0 ? (
            <View style={styles.filterGroup}>
              <Text style={[styles.filterLabel, { color: palette.muted }]}>年份</Text>
              <Choice label="不限" active={filters.year === 'all'} onPress={() => onFilters({ ...filters, year: 'all' })} accentColor={catAccent} accentSoft={catAccentSoft} />
              {years.map((year) => <Choice key={year} label={year} active={filters.year === year} onPress={() => onFilters({ ...filters, year })} accentColor={catAccent} accentSoft={catAccentSoft} />)}
            </View>
          ) : null}
          {filtered ? <Choice label="重置筛选" active={false} onPress={() => onFilters(DEFAULT_VIDEO_FILTER_STATE)} accentColor={catAccent} accentSoft={catAccentSoft} /> : null}
        </View>
      ) : null}
    </View>
  );
}

export function VideoLiveChannelCard({ video, onPress }: { video: MacCmsVideo; onPress: () => void }) {
  const { isDark, palette } = useAppTheme();
  const quality = video.verifiedLiveResolution;
  const category = video.rating === 'adult' ? '18+' : video.category || '直播';
  const webLiftAttr = Platform.OS === 'web' ? ({ dataSet: { cardLift: '1' } } as Record<string, unknown>) : {};
  const isUhd = quality === '4K';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`播放直播 ${video.title}${quality ? '，' + quality : ''}`}
      onPress={onPress}
      {...webLiftAttr}
      style={({ pressed }) => [
        styles.channelCard,
        {
          backgroundColor: palette.surfaceTranslucent,
          borderColor: palette.hairline,
        },
        Platform.OS === 'web'
          ? ({
              boxShadow: isDark
                ? `0 10px 26px rgba(0, 0, 0, 0.34), inset 0 1px 0 ${palette.specularRim}`
                : `0 6px 18px rgba(24, 38, 32, 0.05), inset 0 1px 0 ${palette.specularRim}`,
            } as unknown as ViewStyle)
          : null,
        pressed && styles.pressed,
      ]}
    >
      {video.posterUrl ? (
        <VideoPosterCover width={40} height={40} title={video.title} posterUrl={video.posterUrl} borderRadius={8} compact resizeMode="contain" />
      ) : (
        <View style={[styles.channelLogo, { backgroundColor: palette.pineSoft }]}>
          <Svg width={21} height={21} viewBox="0 0 24 24" fill="none" stroke={palette.pine} strokeWidth={1.65} strokeLinecap="round" strokeLinejoin="round">
            <Rect x={3} y={7} width={18} height={13} rx={2} />
            <Path d="m8.5 3 3.5 4 3.5-4M8 23h8" />
          </Svg>
        </View>
      )}
      <View style={styles.channelCopy}>
        <Text style={[styles.channelTitle, { color: palette.ink }]} numberOfLines={2}>{video.title}</Text>
        <View style={styles.channelMeta}>
          {quality ? (
            <Text
              style={[
                styles.channelQuality,
                {
                  backgroundColor: isUhd
                    ? isDark
                      ? 'rgba(255, 196, 92, 0.18)'
                      : '#FAEDCF'
                    : palette.pineSoft,
                  color: isUhd ? (isDark ? '#FFD584' : '#775015') : palette.pine,
                },
              ]}
            >
              {quality}
            </Text>
          ) : (
            <View style={styles.liveDot} />
          )}
          <Text style={[styles.channelType, { color: palette.muted }]} numberOfLines={1}>{category}</Text>
        </View>
      </View>
      <ChevronIcon size={14} color={palette.pine} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  modeTrack: {
    flexShrink: 0,
    flexDirection: 'row',
    alignItems: 'center',
    padding: 3,
    borderRadius: 999,
    gap: 2,
    backgroundColor: 'rgba(25, 42, 35, 0.045)',
  },
  modeBtn: { minHeight: 28, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 11, borderRadius: 999 },
  compactMode: { paddingHorizontal: 10, minWidth: 42 },
  modeText: { color: MUTED, fontSize: 12.5, fontWeight: '700' },
  liveDot: { backgroundColor: '#E8683C', width: 6, height: 6, borderRadius: 3 },
  spotlight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 20,
    paddingHorizontal: 28,
    paddingVertical: 20,
    borderRadius: 22,
    borderWidth: 1,
    backgroundColor: '#192B24',
    overflow: 'hidden',
  },
  spotlightCompact: { paddingHorizontal: 16, paddingVertical: 12, gap: 12, borderRadius: 16 },
  spotlightCopy: { flex: 1, minWidth: 0, gap: 6 },
  spotlightKicker: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  spotlightDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#92D6B6' },
  spotlightKickerText: { color: '#A8D7C2', fontSize: 12, lineHeight: 16, fontWeight: '700', letterSpacing: 0.5 },
  spotlightTitle: { fontSize: 30, lineHeight: 38, color: '#FCF9EF', fontWeight: '800' },
  spotlightTitleCompact: { fontSize: 19, lineHeight: 24 },
  spotlightMeta: { color: '#BDCEC3', fontSize: 12, lineHeight: 16 },
  spotlightDescription: { marginTop: 4, color: '#D4DED4', fontSize: 13, lineHeight: 20, maxWidth: 520 },
  spotlightPlay: {
    marginTop: 8,
    alignSelf: 'flex-start',
    minHeight: 40,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    backgroundColor: '#DBEFDE',
  },
  spotlightPlayCompact: { marginTop: 6, minHeight: 36, borderRadius: 10, paddingHorizontal: 12, gap: 6 },
  spotlightPlayText: { color: '#17352A', fontSize: 13, fontWeight: '800' },
  spotlightPlayTextCompact: { fontSize: 12 },
  spotlightArt: { flexShrink: 0 },
  resumeCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    gap: 12,
    backgroundColor: '#FFFCF7',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: BORDER,
  },
  resumeCopy: { flex: 1, minWidth: 0, gap: 4 },
  resumeKicker: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  resumeLabel: { fontSize: 12, lineHeight: 16, color: GREEN, fontWeight: '700' },
  resumeTitle: { color: INK, fontSize: 14, fontWeight: '800' },
  resumeMeta: { color: MUTED, fontSize: 12, lineHeight: 16 },
  resumeProgress: { height: 4, borderRadius: 2, marginTop: 2, backgroundColor: '#E8ECE4', maxWidth: 360, overflow: 'hidden' },
  resumeProgressFill: { height: 4, backgroundColor: '#4B946E', borderRadius: 2 },
  resumePlay: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: '#E8F3EB' },
  catalogTools: { gap: 7 },
  catalogHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 },
  catalogTitle: { color: INK, fontSize: 20, lineHeight: 28, fontWeight: '800' },
  catalogTitleCompact: { fontSize: 18, lineHeight: 24 },
  catalogTitleSubtle: { fontSize: 12.5, fontWeight: '700', letterSpacing: 0.2 },
  catalogActions: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  sortModeBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  sortTrack: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 3,
    borderRadius: 999,
    gap: 2,
    flexShrink: 0,
  },
  sortPill: {
    minHeight: 28,
    paddingHorizontal: 11,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sortPillCompact: {
    minHeight: 26,
    paddingHorizontal: 7.5,
  },
  sortPillText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  sortPillTextCompact: {
    fontSize: 12,
  },
  updatedHintRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
    minWidth: 0,
  },
  updatedLiveDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    opacity: 0.85,
  },
  updatedHintText: {
    fontSize: 11.5,
    lineHeight: 16,
    flexShrink: 1,
  },
  categoryWrap: { gap: 6 },
  categoryBarRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  categoryScroll: { flex: 1, minWidth: 0 },
  categoryScrollContent: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingRight: 16 },
  primaryTabPill: {
    minHeight: 30,
    paddingHorizontal: 10,
    borderRadius: 999,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'transparent',
  },
  primaryTabText: {
    color: '#46544B',
    fontSize: 13,
    fontWeight: '600',
  },
  primaryTabTextActiveWeight: {
    fontWeight: '800',
  },
  categoryExpandBtn: {
    minHeight: 28,
    paddingHorizontal: 10,
    borderRadius: 999,
    justifyContent: 'center',
    alignItems: 'center',
    flexShrink: 0,
  },
  categoryExpandBtnText: {
    color: GREEN,
    fontSize: 12,
    fontWeight: '700',
  },
  subStripTray: {
    backgroundColor: '#FFFCF7',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: BORDER,
    paddingVertical: 6,
    paddingHorizontal: 8,
  },
  subStripScrollContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingRight: 16,
  },
  subChip: {
    minHeight: 30,
    paddingHorizontal: 10,
    borderRadius: 8,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'transparent',
  },
  subChipText: {
    color: '#516057',
    fontSize: 12,
    fontWeight: '600',
  },
  splitPopover: {
    flexDirection: 'row',
    height: 272,
    borderRadius: 16,
    backgroundColor: '#FFFCF7',
    borderWidth: 1,
    borderColor: '#DCE2DA',
    overflow: 'hidden',
  },
  splitPopoverCompact: {
    height: 236,
  },
  splitLeftRail: {
    width: 112,
    flexGrow: 0,
    flexShrink: 0,
    backgroundColor: '#F3F1E9',
    borderRightWidth: 1,
    borderRightColor: '#E6E8E0',
  },
  splitLeftRailCompact: {
    width: 92,
  },
  splitLeftContent: {
    paddingVertical: 4,
    gap: 2,
  },
  splitRailItem: {
    position: 'relative',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    paddingVertical: 8,
    minHeight: 36,
    gap: 4,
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
  splitRailTextActiveWeight: {
    fontWeight: '800',
  },
  splitRailCount: {
    fontSize: 12,
    fontWeight: '600',
    color: '#86938B',
    fontVariant: ['tabular-nums'],
  },
  splitRightPane: {
    flex: 1,
    minWidth: 0,
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 8,
  },
  splitRightHead: {
    marginBottom: 8,
  },
  splitRightTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#6E7C73',
  },
  splitRightScroll: {
    flex: 1,
  },
  splitRightGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingBottom: 8,
  },
  splitTile: {
    minHeight: 36,
    paddingHorizontal: 8,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#F3F2EC',
  },
  splitTileMobile: {
    width: '48%',
  },
  splitTileWide: {
    width: '31%',
  },
  splitTileText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#3A4740',
    textAlign: 'center',
  },
  categoryFlatPopover: {
    maxHeight: 216,
    padding: 12,
    borderRadius: 16,
    backgroundColor: '#FFFCF7',
    borderWidth: 1,
    borderColor: '#DCE2DA',
  },
  filterBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 30,
    borderRadius: 999,
    paddingHorizontal: 8,
    gap: 4,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'transparent',
    backgroundColor: 'rgba(25, 42, 35, 0.045)',
  },
  filterButtonText: { color: GREEN, fontSize: 12, fontWeight: '700' },
  viewToggle: {
    flexDirection: 'row',
    gap: 2,
    padding: 2.5,
    borderRadius: 999,
    backgroundColor: 'rgba(25, 42, 35, 0.045)',
  },
  choice: {
    minHeight: 26,
    paddingHorizontal: 8,
    borderRadius: 999,
    borderWidth: 0,
    justifyContent: 'center',
    alignSelf: 'flex-start',
    backgroundColor: 'transparent',
  },
  choiceText: { color: '#4C5A51', fontSize: 12, fontWeight: '600' },
  choiceActiveTextWeight: { fontWeight: '800' },
  filterPanel: {
    gap: 10,
    backgroundColor: '#FFFCF7',
    borderWidth: 1,
    borderColor: BORDER,
    borderRadius: 16,
    padding: 12,
  },
  filterGroup: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  filterLabel: { color: MUTED, fontSize: 12, fontWeight: '700', minWidth: 32 },
  channelCard: {
    minHeight: 72,
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    minWidth: 0,
    gap: 10,
    padding: 12,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: BORDER,
    backgroundColor: '#FFFCF7',
  },
  channelLogo: { width: 40, height: 40, borderRadius: 8, backgroundColor: '#E8F3EB', alignItems: 'center', justifyContent: 'center' },
  channelCopy: { flex: 1, minWidth: 0, gap: 4 },
  channelTitle: { color: INK, fontSize: 13.5, lineHeight: 18, fontWeight: '700' },
  channelMeta: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  channelType: { color: MUTED, fontSize: 12, lineHeight: 16, flexShrink: 1 },
  channelQuality: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6, backgroundColor: '#E8F4EC', color: GREEN, fontSize: 12, lineHeight: 16, fontWeight: '700' },
  pressed: { opacity: 0.77 },
});
