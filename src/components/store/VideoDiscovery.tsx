import React from 'react';
import { LinearGradient } from 'expo-linear-gradient';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';
import type { MacCmsCategory, MacCmsVideo } from '../../infrastructure/video/macCmsClient';
import type { VideoWatchRecord } from '../../infrastructure/video/videoWatchHistory';
import { ChevronIcon, ClockIcon, SettingsIcon } from '../Icons';
import { VideoPosterCover } from '../video/VideoPosterCard';

const GREEN = '#195E47';
const INK = '#1B2621';
const MUTED = '#5B685F';
const BORDER = '#E4E6DE';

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

export function VideoSpotlight({ video, compact, onPlay }: { video: MacCmsVideo; compact: boolean; onPlay: () => void }) {
  const meta = [video.category, video.year, video.remarks].filter(Boolean).join('  ·  ');
  return (
    <View style={[styles.spotlight, compact && styles.spotlightCompact]}>
      <LinearGradient pointerEvents="none" colors={['#121D19', '#182A24', '#355C4A']} start={{ x: 0, y: 0.55 }} end={{ x: 1, y: 0.35 }} style={StyleSheet.absoluteFill} />
      <View style={styles.spotlightCopy}>
        <View style={styles.spotlightKicker}>
          <View style={styles.spotlightDot} />
          <Text style={styles.spotlightKickerText}>{video.rating === 'adult' ? '片源推荐 · 18+' : '片源推荐'}</Text>
        </View>
        <Text accessibilityRole="header" numberOfLines={2} style={[styles.spotlightTitle, compact && styles.spotlightTitleCompact]}>{video.title}</Text>
        {meta ? <Text numberOfLines={1} style={styles.spotlightMeta}>{meta}</Text> : null}
        {!compact && video.description ? <Text numberOfLines={2} style={styles.spotlightDescription}>{video.description}</Text> : null}
        <Pressable accessibilityRole="button" accessibilityLabel={`播放 ${video.title}`} onPress={onPlay} style={({ pressed }) => [styles.spotlightPlay, pressed && styles.pressed]}>
          <PlayGlyph color="#17352A" />
          <Text style={styles.spotlightPlayText}>立即播放</Text>
        </Pressable>
      </View>
      <View pointerEvents="none" style={styles.spotlightArt}>
        <VideoPosterCover width={compact ? 91 : 154} height={compact ? 132 : 215} title={video.title} posterUrl={video.posterUrl} borderRadius={11} />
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
    <Pressable accessibilityRole="button" accessibilityState={{ selected: active }} onPress={onPress} style={({ pressed }) => [styles.choice, active && styles.choiceActive, pressed && styles.pressed]}>
      <Text numberOfLines={1} style={[styles.choiceText, active && styles.choiceActiveText]}>{label}</Text>
    </Pressable>
  );
}

export function VideoCatalogTools({ live, chineseAnimation, compact, categories, categoryId, onCategory, years, filters, onFilters, viewMode, onViewMode }: {
  live: boolean;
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
  const filtered = filters.hasPosterOnly || filters.year !== 'all' || filters.remarksMode !== 'all' || filters.sortBy !== 'default';
  const categoryPreviewLimit = compact ? 3 : 7;
  const topCategories = categories.filter((category) => !category.parentId);
  const preview = (topCategories.length >= categoryPreviewLimit ? topCategories : categories).slice(0, categoryPreviewLimit);
  const selectedCategory = categories.find((category) => category.id === categoryId);
  const visibleCategories = showCategories ? categories : preview;
  if (!showCategories && selectedCategory && !preview.includes(selectedCategory)) {
    visibleCategories.push(selectedCategory);
  }
  return (
    <View style={styles.catalogTools}>
      <View style={styles.catalogHead}>
        <Text accessibilityRole="header" style={styles.catalogTitle}>{live ? '直播频道' : chineseAnimation ? '国漫片库' : '影视片库'}</Text>
        <View style={styles.catalogActions}>
          <Pressable accessibilityRole="button" accessibilityLabel="筛选与排序" accessibilityState={{ expanded }} onPress={() => setExpanded(!expanded)} style={({ pressed }) => [styles.filterBtn, (expanded || filtered) && styles.filterActive, pressed && styles.pressed]}>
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
        <View style={styles.categoryRow}>
          <Choice label="全部分类" active={categoryId === null} onPress={() => onCategory(null)} />
          {visibleCategories.map((category) => (
            <Choice key={category.id} label={category.label} active={categoryId === category.id} onPress={() => onCategory(category.id)} />
          ))}
          {categories.length > categoryPreviewLimit ? (
            <Pressable accessibilityRole="button" accessibilityState={{ expanded: showCategories }} onPress={() => setShowCategories(!showCategories)} style={({ pressed }) => [styles.choice, pressed && styles.pressed]}>
              <Text style={styles.choiceActiveText}>{showCategories ? '收起分类' : '更多分类'}</Text>
            </Pressable>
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
  spotlightCompact: { paddingHorizontal: 14, paddingVertical: 14, gap: 10, borderRadius: 17 },
  spotlightCopy: { flex: 1, minWidth: 0, gap: 5 },
  spotlightKicker: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  spotlightDot: { width: 5, height: 5, borderRadius: 3, backgroundColor: '#92D6B6' },
  spotlightKickerText: { color: '#A8D7C2', fontSize: 11, fontWeight: '700', letterSpacing: 0.7 },
  spotlightTitle: { fontSize: 32, lineHeight: 40, color: '#FCF9EF', fontWeight: '800' },
  spotlightTitleCompact: { fontSize: 22, lineHeight: 28 },
  spotlightMeta: { color: '#BDCEC3', fontSize: 12, lineHeight: 17 },
  spotlightDescription: { marginTop: 4, color: '#D4DED4', fontSize: 13, lineHeight: 21, maxWidth: 520 },
  spotlightPlay: { marginTop: 8, alignSelf: 'flex-start', minHeight: 38, borderRadius: 10, flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 12, backgroundColor: '#DBEFDE' },
  spotlightPlayText: { color: '#17352A', fontSize: 13, fontWeight: '800' },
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
  catalogTools: { gap: 10 },
  catalogHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 },
  catalogTitle: { color: INK, fontSize: 21, lineHeight: 29, fontWeight: '800' },
  catalogActions: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  categoryRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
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
