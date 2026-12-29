import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import type { MacCmsPlaybackLine, MacCmsVideo } from '../../infrastructure/video/macCmsClient';
import { partKey, readableIssue, savedVideoQuality, type DownloadQuality } from '../../infrastructure/offline/model';
import { DownloadQualityBar } from '../downloads/DownloadQualityBar';
import { mediaDownloads, type MediaRequest } from '../../infrastructure/offline/queue';
import { episodeRequest } from '../../infrastructure/offline/requests';
import { CheckIcon, ChevronIcon, SearchIcon, SoundWaveIcon } from '../Icons';
import { useReduceMotion } from '../ScreenShell';
import {
  CacheActionDock,
  CachePickBounce,
  CacheStatusStrip,
  CacheTogglePill,
  type CacheMotionPalette,
} from '../downloads/CacheModeMotion';
import {
  OFFLINE_LOCATION_HINT,
  areAllVisiblePartsSelected,
  canSelectPartForDownload,
  resolveCurrentPartQuickAction,
  resolvePartDownloadVisual,
  summarizePartDownloads,
  toggleSelectVisibleParts,
  type PartDownloadVisual,
} from '../downloads/episodeDownloadModeLogic';
import { useDownloads } from '../downloads/useDownloads';
import { resolveTouchHitSlop } from '../../theme/tokens';
import { VideoPosterCover, type VideoItemLike } from './VideoPosterCard';
import {
  indexEpisodes,
  layoutEpisodes,
  matchesEpisode,
  type EpisodeEntry,
  type EpisodeGroup,
  type EpisodeLine,
} from './videoEpisodeGroups';
import { getVideoFrostedCardStyle, useVideoGlassTokens } from './videoFrostedTheme';

export interface VideoEpisodeDownloadConfig {
  readonly video: MacCmsVideo;
  readonly line: MacCmsPlaybackLine | null;
  readonly sourceId: string;
  readonly sourceName?: string;
  readonly offlineOnly?: boolean;
}

export interface VideoEpisodePanelProps {
  video: VideoItemLike;
  sourceName?: string;
  activeLine: EpisodeLine | null;
  activeEpisodeIndex: number;
  watchedSet: ReadonlySet<string>;
  onSelectEpisode: (index: number) => void;
  onSelectLine: (id: string) => void;
  /** 融合方案 A：同卡双态离线缓存配置（传入后选集卡内原地支持缓存勾选与进度展示） */
  downloadConfig?: VideoEpisodeDownloadConfig;
  /** true = 嵌入全屏/宽屏视频右侧暗色磨砂抽屉 */
  compact?: boolean;
  /** true = 嵌入移动端浅色磨砂底部抽屉内部（不套外层卡片边框，直接渲染搜索+选集网格） */
  sheetMode?: boolean;
  /** 软键盘占用屏幕时优先显示输入框和匹配的集数。 */
  searching?: boolean;
  onDismiss?: () => void;
  focusRequest?: number;
  suggestions?: React.ReactNode;
}

interface PanelPalette {
  ink: string;
  ink2: string;
  muted: string;
  cardBg: string;
  recessedBg: string;
  border: string;
  segActiveBg: string;
  segActiveInk: string;
  segActiveShadow: string;
  accent: string;
  accentBright: string;
  accentSoft: string;
  accentBorder: string;
  watchedBg: string;
  watchedInk: string;
}

export function hasMeaningfulVideoText(value?: string | null): value is string {
  return (
    !!value?.trim() &&
    !/^(暂无|未知|无|内详|內詳|不详|null|undefined)$/i.test(value.trim())
  );
}

export function formatVideoRemarks(remarks?: string | null): string | null {
  if (!hasMeaningfulVideoText(remarks)) return null;
  return remarks.trim().replace(/(\d{4})(\d{2})(\d{2})期/, '$1年$2月$3日');
}

function episodeLabel(entry: EpisodeEntry, tile: boolean): string {
  const date = entry.airDate;
  if (!date) return entry.number ?? entry.title;
  if (tile) return date.day + '日' + date.extra;
  const fullDate = date.year + '年' + date.month + '月' + date.day + '日';
  return date.extra ? fullDate + '  ' + date.extra : fullDate;
}

function EditorialDetailContent({
  video,
  sourceName,
  palette,
}: {
  video: VideoItemLike;
  sourceName?: string;
  palette: PanelPalette;
}) {
  const facts = Array.from(
    new Set([video.year, video.area, video.category, video.language].filter(hasMeaningfulVideoText))
  );
  const status = formatVideoRemarks(video.remarks);
  const credits = [
    ['导演', video.director],
    ['主演', video.actors],
    ['地区与语言', [video.area, video.language].filter(hasMeaningfulVideoText).join(' · ')],
    ['片源线路', sourceName],
    ['更新时间', video.updatedAt],
  ].filter(([, value]) => hasMeaningfulVideoText(value));

  return (
    <View style={styles.detailWrap}>
      <View style={styles.detailTopRow}>
        <VideoPosterCover
          width={72}
          height={video.isLive ? 72 : 100}
          title={video.title}
          posterUrl={video.posterUrl}
          rating={video.rating}
          borderRadius={11}
          compact
          resizeMode={video.isLive ? 'contain' : 'cover'}
        />
        <View style={styles.detailMeta}>
          <View style={styles.detailTitleRow}>
            <Text style={[styles.detailTitle, { color: palette.ink }]} numberOfLines={2}>
              {video.title}
            </Text>
            {video.rating === 'adult' ? <Text style={styles.adultBadge}>18+</Text> : null}
          </View>
          {facts.length > 0 ? (
            <Text style={[styles.detailFacts, { color: palette.muted }]} numberOfLines={2}>
              {facts.join(' · ')}
            </Text>
          ) : null}
          {status ? (
            <View style={[styles.statusPill, { backgroundColor: palette.accentSoft }]}>
              <Text style={[styles.statusPillText, { color: palette.accentBright }]} numberOfLines={1}>
                {status}
              </Text>
            </View>
          ) : null}
        </View>
      </View>

      {hasMeaningfulVideoText(video.description) ? (
        <View
          style={[
            styles.detailBox,
            { backgroundColor: palette.recessedBg, borderColor: palette.border },
          ]}
        >
          <Text style={[styles.detailSectionTitle, { color: palette.ink }]}>剧情简介</Text>
          <Text style={[styles.detailSynopsis, { color: palette.ink2 }]}>
            {video.description.trim()}
          </Text>
        </View>
      ) : null}

      {credits.length > 0 ? (
        <View
          style={[
            styles.detailBox,
            { backgroundColor: palette.cardBg, borderColor: palette.border },
          ]}
        >
          {credits.map(([label, value], idx) => (
            <View
              key={label}
              style={[
                styles.creditRow,
                idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.border },
              ]}
            >
              <Text style={[styles.creditLabel, { color: palette.muted }]}>{label}</Text>
              <Text style={[styles.creditValue, { color: palette.ink }]}>{value}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

function useVideoEpisodeCacheController(
  downloadConfig: VideoEpisodeDownloadConfig | undefined,
  activeEpisodeIndex: number
) {
  const { rows, error: storeError } = useDownloads();
  const reduceMotion = useReduceMotion();
  const [cacheMode, setCacheMode] = useState(false);
  const [quality, setQuality] = useState<DownloadQuality>('best');
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => new Set());
  const [notice, setNotice] = useState('');
  const [problem, setProblem] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const gridFlowAnim = useRef(new Animated.Value(1)).current;

  const offlineOnly = Boolean(downloadConfig?.offlineOnly);
  const video = downloadConfig?.video;
  const line = downloadConfig?.line;
  const sourceId = downloadConfig?.sourceId ?? '';
  const sourceName = downloadConfig?.sourceName;
  const enabled = Boolean(video && !video.isLive && line && line.episodes.length > 0 && !offlineOnly);

  useEffect(() => {
    setCacheMode(false);
    setSelectedKeys(new Set());
    setNotice('');
    setProblem('');
  }, [video?.id, line?.id]);

  const requests = useMemo<MediaRequest[]>(() => {
    if (!enabled || !video || !line) return [];
    return line.episodes.map((_, idx) =>
      episodeRequest({ video, line, sourceId, sourceName }, idx, { quality })
    );
  }, [enabled, video, line, sourceId, sourceName, quality]);

  const keys = useMemo(() => requests.map((req) => partKey(req.part)), [requests]);
  const keyToRequest = useMemo(() => {
    const map = new Map<string, MediaRequest>();
    requests.forEach((req, idx) => {
      const k = keys[idx];
      if (k) map.set(k, req);
    });
    return map;
  }, [requests, keys]);

  const currentKey = keys[activeEpisodeIndex] ?? null;
  const currentRow = currentKey ? rows.get(currentKey) : undefined;
  const summary = useMemo(
    () => summarizePartDownloads(keys, rows, currentKey),
    [keys, rows, currentKey]
  );

  const pulseGridFlow = useCallback(() => {
    if (reduceMotion) return;
    gridFlowAnim.setValue(0.76);
    Animated.spring(gridFlowAnim, {
      toValue: 1,
      tension: 245,
      friction: 20,
      useNativeDriver: Platform.OS !== 'web',
    }).start();
  }, [gridFlowAnim, reduceMotion]);

  const toggleCacheMode = useCallback(() => {
    setCacheMode((prev) => {
      const next = !prev;
      if (!next) setSelectedKeys(new Set());
      setProblem('');
      return next;
    });
    pulseGridFlow();
  }, [pulseGridFlow]);

  const toggleSelectKey = useCallback(
    (key: string) => {
      if (!canSelectPartForDownload(key, rows)) {
        const existing = rows.get(key);
        if (existing?.status === 'running' || existing?.status === 'waiting') {
          mediaDownloads.pause(key);
          setNotice('已暂停该集下载');
        } else if (existing?.status === 'paused') {
          mediaDownloads.resume(key);
          setNotice('已继续该集下载');
        } else if (existing?.status === 'saved') {
          const saved = savedVideoQuality(existing.saved);
          setNotice(saved ? '已下载 ' + saved : OFFLINE_LOCATION_HINT);
        }
        return;
      }
      setSelectedKeys((prev) => {
        const next = new Set(prev);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
      });
    },
    [rows]
  );

  const getSelectedCount = useMemo(() => {
    let count = 0;
    selectedKeys.forEach((k) => {
      if (canSelectPartForDownload(k, rows)) count += 1;
    });
    return count;
  }, [selectedKeys, rows]);

  const handleToggleSelectVisible = useCallback(
    (visibleEntries: readonly EpisodeEntry[]) => {
      const visibleKeys = visibleEntries
        .map((e) => keys[e.index])
        .filter((k): k is string => Boolean(k));
      const { nextSelected } = toggleSelectVisibleParts(visibleKeys, selectedKeys, rows);
      setSelectedKeys(nextSelected);
    },
    [keys, selectedKeys, rows]
  );

  const checkAllVisibleSelected = useCallback(
    (visibleEntries: readonly EpisodeEntry[]) => {
      const visibleKeys = visibleEntries
        .map((e) => keys[e.index])
        .filter((k): k is string => Boolean(k));
      return areAllVisiblePartsSelected(visibleKeys, selectedKeys, rows);
    },
    [keys, selectedKeys, rows]
  );

  const quickCurrentAction = useMemo(
    () => resolveCurrentPartQuickAction(currentRow, '集'),
    [currentRow]
  );

  const handleQuickCurrent = useCallback(async () => {
    if (!currentKey) return;
    const req = keyToRequest.get(currentKey);
    if (!req) return;
    setProblem('');
    try {
      if (quickCurrentAction.kind === 'pause') {
        mediaDownloads.pause(currentKey);
        setNotice('已暂停当前集下载');
        return;
      }
      if (quickCurrentAction.kind === 'resume') {
        mediaDownloads.resume(currentKey);
        setNotice('已继续当前集下载');
        return;
      }
      if (quickCurrentAction.kind === 'saved') {
        setNotice(OFFLINE_LOCATION_HINT);
        return;
      }
      setSubmitting(true);
      const added = await mediaDownloads.enqueue([req]);
      setNotice(added > 0 ? `已加入离线队列，${OFFLINE_LOCATION_HINT}` : OFFLINE_LOCATION_HINT);
    } catch (err) {
      setProblem(readableIssue(err));
    } finally {
      setSubmitting(false);
    }
  }, [currentKey, keyToRequest, quickCurrentAction.kind]);

  const handleConfirmSelected = useCallback(async () => {
    const chosen: MediaRequest[] = [];
    selectedKeys.forEach((k) => {
      if (!canSelectPartForDownload(k, rows)) return;
      const req = keyToRequest.get(k);
      if (req) chosen.push(req);
    });
    if (!chosen.length) return;
    setProblem('');
    setSubmitting(true);
    try {
      const count = await mediaDownloads.enqueue(chosen);
      setSelectedKeys(new Set());
      setCacheMode(false);
      pulseGridFlow();
      setNotice(
        count > 0
          ? `已添加 ${count} 集到缓存队列，${OFFLINE_LOCATION_HINT}`
          : OFFLINE_LOCATION_HINT
      );
    } catch (err) {
      setProblem(readableIssue(err));
    } finally {
      setSubmitting(false);
    }
  }, [selectedKeys, rows, keyToRequest, pulseGridFlow]);

  const handleRetryError = useCallback(async () => {
    const errKey = summary.firstErrorKey ?? currentKey;
    if (!errKey) return;
    const req = keyToRequest.get(errKey);
    if (!req) return;
    setProblem('');
    try {
      await mediaDownloads.enqueue([req]);
      setNotice('已重新提交下载任务');
    } catch (err) {
      setProblem(readableIssue(err));
    }
  }, [summary.firstErrorKey, currentKey, keyToRequest]);

  const getVisualForIndex = useCallback(
    (index: number): { key: string | null; visual: PartDownloadVisual; picked: boolean } => {
      const k = keys[index] ?? null;
      if (!k) {
        return { key: null, visual: resolvePartDownloadVisual(undefined), picked: false };
      }
      const visual = resolvePartDownloadVisual(rows.get(k));
      const picked = cacheMode && !visual.locked && selectedKeys.has(k);
      return { key: k, visual, picked };
    },
    [keys, rows, cacheMode, selectedKeys]
  );

  const errorBannerText = problem || storeError || summary.firstErrorMessage || '';

  return {
    enabled,
    offlineOnly,
    cacheMode,
    qualityChoice: cacheMode && line?.episodes.some(e => e.contentType === 'hls')
      ? { quality, onChange: setQuality } : undefined,
    toggleCacheMode,
    selectedCount: getSelectedCount,
    toggleSelectKey,
    handleToggleSelectVisible,
    checkAllVisibleSelected,
    quickCurrentAction,
    handleQuickCurrent,
    handleConfirmSelected,
    handleRetryError,
    submitting,
    summary,
    notice,
    dismissNotice: () => setNotice(''),
    errorBannerText,
    getVisualForIndex,
    gridFlowAnim,
    pulseGridFlow,
  };
}

/**
 * 手机竖屏 App 专属：外置快速选集网格卡片（融合方案 A · 同卡双态离线缓存）
 * 平时直接点选集数播放；点右上角「缓存」按钮，整张网格原地切换为多选缓存模式并滑出底部操作栏。
 */
export function VideoMobileEpisodeStrip({
  video,
  activeLine,
  activeEpisodeIndex,
  watchedSet,
  downloadConfig,
  onSelectEpisode,
  onSelectLine,
  onOpenAllEpisodes,
}: {
  video: VideoItemLike;
  activeLine: EpisodeLine | null;
  activeEpisodeIndex: number;
  watchedSet: ReadonlySet<string>;
  downloadConfig?: VideoEpisodeDownloadConfig;
  onSelectEpisode: (index: number) => void;
  onSelectLine: (id: string) => void;
  onOpenAllEpisodes: () => void;
}): React.JSX.Element | null {
  const glass = useVideoGlassTokens();
  const { entries, groups, byDate } = useMemo(() => indexEpisodes(activeLine), [activeLine]);
  const lines = useMemo(
    () => video.lines.filter((line) => line.episodes.length > 0),
    [video.lines]
  );
  const hasEpisodes = !video.isLive && entries.length > 1;
  const cache = useVideoEpisodeCacheController(downloadConfig, activeEpisodeIndex);
  const currentGroup = useMemo(
    () => groups.find((group) => group.entries.some((entry) => entry.index === activeEpisodeIndex)),
    [groups, activeEpisodeIndex]
  );
  const [selectedGroup, setSelectedGroup] = useState(currentGroup?.label ?? groups[0]?.label ?? '');
  const [descending, setDescending] = useState(false);
  const [expandedTitles, setExpandedTitles] = useState(false);
  const [gridWidth, setGridWidth] = useState(336);
  const prevLineIdRef = useRef(activeLine?.id);
  const prevEpIndexRef = useRef(activeEpisodeIndex);

  useEffect(() => {
    const lineChanged = prevLineIdRef.current !== activeLine?.id;
    const epChanged = prevEpIndexRef.current !== activeEpisodeIndex;
    prevLineIdRef.current = activeLine?.id;
    prevEpIndexRef.current = activeEpisodeIndex;
    if (lineChanged) {
      setExpandedTitles(false);
      setSelectedGroup(currentGroup?.label ?? groups[0]?.label ?? '');
      return;
    }
    if (epChanged && currentGroup) {
      setSelectedGroup(currentGroup.label);
      return;
    }
    if (!groups.some((g) => g.label === selectedGroup)) {
      setSelectedGroup(currentGroup?.label ?? groups[0]?.label ?? '');
    }
  }, [activeLine?.id, activeEpisodeIndex, currentGroup, groups, selectedGroup]);

  const watchedCount = useMemo(() => {
    let count = 0;
    for (const ep of entries) {
      if (ep.index === activeEpisodeIndex || watchedSet.has(ep.id)) count += 1;
    }
    return count;
  }, [entries, activeEpisodeIndex, watchedSet]);

  const palette: PanelPalette = useMemo(
    () => ({
      ink: glass.ink,
      ink2: glass.ink2,
      muted: glass.muted,
      cardBg: glass.cardBg,
      recessedBg: glass.recessedBg,
      border: glass.border,
      segActiveBg: glass.segActiveBg,
      segActiveInk: glass.segActiveInk,
      segActiveShadow: glass.segActiveShadow,
      accent: glass.accent,
      accentBright: glass.accentBright,
      accentSoft: glass.accentSoft,
      accentBorder: glass.accentBorder,
      watchedBg: glass.isDark ? 'rgba(255, 255, 255, 0.04)' : 'rgba(24, 52, 40, 0.045)',
      watchedInk: glass.isDark ? '#7E9088' : '#72857C',
    }),
    [glass]
  );

  const tabs = useMemo(() => (descending ? [...groups].reverse() : groups), [groups, descending]);
  const activeGroupLabel = groups.some((g) => g.label === selectedGroup)
    ? selectedGroup
    : (currentGroup?.label ?? groups[0]?.label ?? '');

  const { rows, dateColumns, numberColumns } = useMemo(() => {
    const groupEntries = groups.find((group) => group.label === activeGroupLabel)?.entries ?? entries;
    const ordered = descending ? [...groupEntries].reverse() : groupEntries;
    return layoutEpisodes(ordered, gridWidth, false);
  }, [groups, activeGroupLabel, entries, descending, gridWidth]);

  if (!hasEpisodes && lines.length <= 1) return null;

  const isTitleHeavy = rows.length > 6 && rows.every((r) => r.kind === 'title');
  const visibleRows = isTitleHeavy && !expandedTitles ? rows.slice(0, 6) : rows;
  const hiddenTitleRows = rows.length - visibleRows.length;

  const cachePalette: CacheMotionPalette = useMemo(
    () => ({
      ink: glass.ink,
      ink2: glass.ink2,
      muted: glass.muted,
      cardBg: glass.cardBg,
      subtleBg: glass.recessedBg,
      border: glass.border,
      accent: glass.accent,
      accentBright: glass.accentBright,
      accentSoft: glass.accentSoft,
      accentBorder: glass.accentBorder,
      amber: glass.amber,
      amberSoft: glass.amberSoft,
      amberBorder: glass.isDark ? 'rgba(244, 192, 120, 0.36)' : 'rgba(205, 118, 36, 0.30)',
      isDark: glass.isDark,
    }),
    [glass]
  );

  const visibleEntriesFlat = useMemo(
    () => visibleRows.flatMap((r) => r.entries),
    [visibleRows]
  );
  const visibleSelectState = cache.checkAllVisibleSelected(visibleEntriesFlat);
  const gridTranslateY = cache.gridFlowAnim.interpolate({
    inputRange: [0.76, 1],
    outputRange: [6, 0],
  });

  const toggleOrder = () => {
    const nextDesc = !descending;
    setDescending(nextDesc);
    if (tabs.length > 1) {
      setSelectedGroup(tabs[tabs.length - 1]?.label ?? activeGroupLabel);
    }
    cache.pulseGridFlow();
  };

  const webGrainProps = Platform.OS === 'web' ? ({ dataSet: { videoFrostedGrain: '1' } } as object) : {};
  const noScrollProps =
    Platform.OS === 'web' ? ({ dataSet: { videoNoScrollbar: '1' } } as object) : {};

  return (
    <View
      {...webGrainProps}
      testID="video-mobile-episode-strip"
      style={[styles.mobileStripCard, getVideoFrostedCardStyle(glass, 'popover')]}
    >
      {/* 空间不够时让整组按钮换行，保留集数和缓存状态。 */}
      {hasEpisodes ? (
        <View style={styles.mobileStripHeader}>
          <View style={styles.mobileStripTitleWrap}>
            <Text style={[styles.mobileStripTitle, { color: glass.ink }]}>
              {cache.cacheMode ? (byDate ? '选期缓存' : '选集缓存') : byDate ? '选期' : '选集'}
            </Text>
            <Text numberOfLines={1} style={[styles.mobileStripSub, { color: glass.muted }]}>
              {cache.cacheMode
                ? cache.summary.savedCount > 0
                  ? `已离线 ${cache.summary.savedCount} ${byDate ? '期' : '集'}${cache.summary.totalSizeLabel ? ` · ${cache.summary.totalSizeLabel}` : ''}`
                  : `点选下方加入离线队列`
                : `共 ${entries.length} ${byDate ? '期' : '集'}`}
            </Text>
          </View>
          <View style={styles.mobileHeaderActions}>
            {!cache.cacheMode ? (
              <>
                <Pressable
                  hitSlop={resolveTouchHitSlop(28)}
                  accessibilityRole="button"
                  accessibilityLabel={descending ? '切换正序' : '切换倒序'}
                  testID="video-mobile-order-toggle"
                  onPress={toggleOrder}
                  style={({ pressed }) => [
                    styles.mobileHeaderPill,
                    { backgroundColor: glass.cardBg, borderColor: glass.border },
                    pressed && styles.pressed,
                  ]}
                >
                  <Svg width={11} height={11} viewBox="0 0 24 24" fill="none" stroke={glass.ink2} strokeWidth={2.1}>
                    <Path
                      d={
                        descending
                          ? 'M7 20V4M3 8l4-4 4 4M17 4v16M13 16l4 4 4-4'
                          : 'M7 4v16M3 16l4 4 4-4M17 20V4M13 8l4-4 4 4'
                      }
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </Svg>
                  <Text style={[styles.mobileHeaderPillText, { color: glass.ink2 }]}>
                    {descending ? '倒序' : '正序'}
                  </Text>
                </Pressable>
                {cache.enabled ? (
                  <CacheTogglePill
                    testID="video-mobile-cache-toggle"
                    savedCount={cache.summary.savedCount}
                    activeCount={cache.summary.activeCount}
                    errorCount={cache.summary.errorCount}
                    palette={cachePalette}
                    accessibilityLabel="进入选集离线缓存模式"
                    onPress={cache.toggleCacheMode}
                  />
                ) : null}
                <Pressable
                  hitSlop={resolveTouchHitSlop(28)}
                  accessibilityRole="button"
                  accessibilityLabel={`搜索与查看全部 ${entries.length} ${byDate ? '期' : '集'}`}
                  testID="video-mobile-all-episodes-btn"
                  onPress={onOpenAllEpisodes}
                  style={({ pressed }) => [
                    styles.mobileHeaderPill,
                    { backgroundColor: glass.cardBg, borderColor: glass.border },
                    pressed && styles.pressed,
                  ]}
                >
                  <SearchIcon size={11} color={glass.ink2} />
                  <Text style={[styles.mobileHeaderPillText, { color: glass.ink2 }]}>搜索</Text>
                </Pressable>
              </>
            ) : (
              <>
                <Pressable
                  hitSlop={resolveTouchHitSlop(28)}
                  accessibilityRole="button"
                  testID="video-mobile-cache-select-all"
                  disabled={visibleSelectState.selectableCount === 0}
                  onPress={() => cache.handleToggleSelectVisible(visibleEntriesFlat)}
                  style={({ pressed }) => [
                    styles.mobileHeaderPill,
                    {
                      backgroundColor: glass.accentSoft,
                      borderColor: glass.accentBorder,
                      opacity: visibleSelectState.selectableCount === 0 ? 0.45 : pressed ? 0.72 : 1,
                    },
                  ]}
                >
                  <Text style={[styles.mobileAllText, { color: glass.accentBright }]}>
                    {visibleSelectState.allSelected
                      ? '取消全选'
                      : tabs.length > 1
                        ? '本段全选'
                        : '全选'}
                  </Text>
                </Pressable>
                <Pressable
                  hitSlop={resolveTouchHitSlop(28)}
                  accessibilityRole="button"
                  testID="video-mobile-cache-done"
                  onPress={cache.toggleCacheMode}
                  style={({ pressed }) => [
                    styles.mobileHeaderPill,
                    { backgroundColor: glass.recessedBg, borderColor: glass.border },
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={[styles.mobileHeaderPillText, { color: glass.ink }]}>完成</Text>
                </Pressable>
              </>
            )}
          </View>
        </View>
      ) : null}

      {cache.qualityChoice ? (
        <DownloadQualityBar {...cache.qualityChoice} accent={cachePalette.accentBright}
          tint={cachePalette.accentSoft} muted={cachePalette.muted} />
      ) : null}
      {/* 离线只读 / 受限报错 / 队列操作单行轻提示条 */}
      {cache.offlineOnly ? (
        <CacheStatusStrip
          tone="offline"
          message="正在离线播放 · 仅显示已下载的选集"
          palette={cachePalette}
        />
      ) : cache.errorBannerText ? (
        <CacheStatusStrip
          tone="error"
          message={cache.errorBannerText}
          retryLabel="重试"
          palette={cachePalette}
          onRetry={() => void cache.handleRetryError()}
        />
      ) : cache.notice ? (
        <CacheStatusStrip
          tone="info"
          message={cache.notice}
          palette={cachePalette}
          onDismiss={cache.dismissNotice}
        />
      ) : null}

      {/* Multi-line compact chips when available */}
      {lines.length > 1 ? (
        <ScrollView
          {...noScrollProps}
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.mobileLineRow}
        >
          {lines.map((line) => {
            const active = activeLine?.id === line.id;
            return (
              <Pressable
                key={line.id}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => onSelectLine(line.id)}
                style={({ pressed }) => [
                  styles.mobileLineChip,
                  {
                    backgroundColor: active ? glass.accentSoft : glass.cardBg,
                    borderColor: active ? glass.accentBorder : glass.border,
                    borderWidth: active ? 1.5 : 1,
                  },
                  pressed && styles.pressed,
                ]}
              >
                <Text
                  numberOfLines={1}
                  style={[
                    styles.mobileLineText,
                    { color: active ? glass.accentBright : glass.ink2 },
                    active && styles.boldText,
                  ]}
                >
                  {line.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}

      {/* Range Segment Tabs (1–30 / 31–60 / ...) exposed directly outside */}
      {hasEpisodes && tabs.length > 1 ? (
        <View style={styles.mobileRangeWrap}>
          <EpisodeTabs
            key={descending ? 'm-desc' : 'm-asc'}
            groups={tabs}
            selected={activeGroupLabel}
            onChange={(label) => {
              setSelectedGroup(label);
              setExpandedTitles(false);
              cache.pulseGridFlow();
            }}
            palette={palette}
          />
        </View>
      ) : null}

      {/* Inline Adaptive Episode Grid (30 episodes per range, 5/6 aligned columns) */}
      {hasEpisodes ? (
        <Animated.View
          testID="video-mobile-episode-grid"
          style={[
            styles.mobileGridWrap,
            { opacity: cache.gridFlowAnim, transform: [{ translateY: gridTranslateY }] },
          ]}
          onLayout={({ nativeEvent }) => {
            if (nativeEvent.layout.width > 0) setGridWidth(nativeEvent.layout.width);
          }}
        >
          {visibleRows.map((row, rowIndex) => {
            const dated = row.kind === 'date';
            const columns = dated ? dateColumns : numberColumns;
            const gap = 6;
            const cellWidth = Math.max(
              42,
              Math.floor(((dated ? gridWidth - 38 : gridWidth) - gap * (columns - 1)) / columns)
            );
            const monthLabel = dated && visibleRows[rowIndex - 1]?.month !== row.month;
            return (
              <View key={rowIndex} style={[styles.cells, { gap }]}>
                {dated ? (
                  <Text style={[styles.month, { color: palette.muted }]}>
                    {monthLabel ? row.month + '月' : ''}
                  </Text>
                ) : null}
                {row.entries.map((entry) => {
                  const dl = cache.getVisualForIndex(entry.index);
                  return (
                    <EpisodeButton
                      key={entry.id}
                      entry={entry}
                      tileWidth={row.kind === 'title' ? undefined : cellWidth}
                      current={entry.index === activeEpisodeIndex}
                      watched={entry.index !== activeEpisodeIndex && watchedSet.has(entry.id)}
                      palette={palette}
                      cacheMode={cache.cacheMode}
                      picked={dl.picked}
                      downloadVisual={dl.visual}
                      onPress={() => {
                        if (cache.cacheMode && dl.key) {
                          cache.toggleSelectKey(dl.key);
                        } else {
                          onSelectEpisode(entry.index);
                        }
                      }}
                    />
                  );
                })}
              </View>
            );
          })}
          {hiddenTitleRows > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`展开剩余 ${hiddenTitleRows} 集`}
              onPress={() => setExpandedTitles(true)}
              style={({ pressed }) => [
                styles.mobileExpandBtn,
                { backgroundColor: glass.recessedBg, borderColor: glass.border },
                pressed && styles.pressed,
              ]}
            >
              <Text style={[styles.mobileExpandText, { color: glass.accentBright }]}>
                展开剩余 {hiddenTitleRows} {byDate ? '期' : '集'}
              </Text>
              <ChevronIcon size={12} color={glass.accentBright} />
            </Pressable>
          ) : null}
        </Animated.View>
      ) : null}

      {/* 缓存态底部弹簧滑出确认栏 / 播放态底部轻统计 */}
      {hasEpisodes && cache.cacheMode ? (
        <CacheActionDock
          unit="集"
          selectedCount={cache.selectedCount}
          quickActionLabel={cache.quickCurrentAction.label}
          quickActionDisabled={cache.quickCurrentAction.disabled}
          busy={cache.submitting}
          palette={cachePalette}
          onQuickCurrent={() => void cache.handleQuickCurrent()}
          onConfirmSelected={() => void cache.handleConfirmSelected()}
        />
      ) : hasEpisodes ? (
        <View style={styles.mobileFooterMeta}>
          <Text style={[styles.mobileFooterMetaText, { color: glass.muted }]}>
            已看 {watchedCount}/{entries.length}
            {cache.summary.savedCount > 0
              ? ` · 已离线 ${cache.summary.savedCount} ${byDate ? '期' : '集'}${cache.summary.totalSizeLabel ? ` (${cache.summary.totalSizeLabel})` : ''}`
              : cache.summary.activeCount > 0
                ? ` · 正在缓存 ${cache.summary.activeCount} ${byDate ? '期' : '集'}`
                : ''}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

function EpisodeTabs({
  groups,
  selected,
  onChange,
  palette,
}: {
  groups: EpisodeGroup[];
  selected: string;
  onChange: (label: string) => void;
  palette: PanelPalette;
}) {
  const strip = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const offsets = useRef(new Map<string, number>());

  const revealSelection = useCallback(() => {
    const offset = offsets.current.get(selected);
    if (offset !== undefined) {
      strip.current?.scrollTo({ x: Math.max(0, offset - 64), animated: false });
    }
  }, [selected]);

  useEffect(() => {
    const frame = requestAnimationFrame(revealSelection);
    return () => cancelAnimationFrame(frame);
  }, [revealSelection, groups]);

  return (
    <ScrollView
      horizontal
      ref={strip}
      showsHorizontalScrollIndicator={false}
      style={styles.tabStrip}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={styles.tabs}
    >
      {groups.map(({ label }) => {
        const current = selected === label;
        return (
          <Pressable
            key={label}
            onPress={() => onChange(label)}
            accessibilityRole="tab"
            aria-selected={current}
            onLayout={(event) => {
              offsets.current.set(label, event.nativeEvent.layout.x);
              if (current) revealSelection();
            }}
            style={({ pressed }) => [
              styles.rangePill,
              {
                backgroundColor: current ? palette.accentSoft : palette.cardBg,
                borderColor: current ? palette.accentBorder : palette.border,
              },
              pressed && styles.pressed,
            ]}
          >
            <Text
              style={[
                styles.rangePillText,
                { color: current ? palette.accentBright : palette.ink2 },
                current && styles.boldText,
              ]}
            >
              {label}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

function EpisodeButton({
  entry,
  tileWidth,
  current,
  watched,
  palette,
  cacheMode = false,
  picked = false,
  downloadVisual,
  onPress,
}: {
  entry: EpisodeEntry;
  tileWidth?: number;
  current: boolean;
  watched: boolean;
  palette: PanelPalette;
  cacheMode?: boolean;
  picked?: boolean;
  downloadVisual?: PartDownloadVisual;
  onPress: () => void;
}) {
  const tile = tileWidth !== undefined;
  const dlStatus = downloadVisual?.status ?? 'none';
  const isSaved = dlStatus === 'saved';
  const isActiveDl = dlStatus === 'running' || dlStatus === 'waiting' || dlStatus === 'paused';
  const isErrorDl = dlStatus === 'error';
  const lockedInCache = cacheMode && Boolean(downloadVisual?.locked);

  const name = cacheMode
    ? `${picked ? '取消选择' : '选择缓存'} ${entry.title}${downloadVisual?.badgeText ? `，${downloadVisual.badgeText}` : ''}`
    : (current ? '当前播放 ' : '播放 ') +
      entry.title +
      (watched ? '，已看' : '') +
      (isSaved ? '，已离线缓存' : '');

  const bg = cacheMode
    ? picked
      ? palette.accentSoft
      : palette.cardBg
    : current
      ? palette.accentSoft
      : watched
        ? palette.watchedBg
        : palette.cardBg;
  const borderColor = cacheMode
    ? picked
      ? palette.accent
      : palette.border
    : current
      ? palette.accentBorder
      : palette.border;
  const textColor = cacheMode
    ? picked
      ? palette.accentBright
      : lockedInCache
        ? palette.muted
        : palette.ink
    : current
      ? palette.accentBright
      : watched
        ? palette.watchedInk
        : palette.ink;

  const buttonNode = (
    <Pressable
      accessibilityRole={cacheMode ? 'checkbox' : 'button'}
      accessibilityLabel={name}
      accessibilityState={cacheMode ? { checked: picked } : { selected: current }}
      onPress={onPress}
      style={({ pressed }) => [
        tile ? [styles.tile, { width: tileWidth }] : styles.episodeRow,
        {
          backgroundColor: bg,
          borderColor,
          borderWidth: (cacheMode ? picked : current) ? 1.5 : 1,
          opacity: lockedInCache ? 0.66 : 1,
        },
        pressed && styles.pressed,
      ]}
    >
      {/* 下载中流体进度底纹 */}
      {isActiveDl && downloadVisual && downloadVisual.progressPct > 0 ? (
        <View
          pointerEvents="none"
          style={[
            styles.tileProgressFill,
            {
              width: `${downloadVisual.progressPct}%` as `${number}%`,
              backgroundColor: palette.accentSoft,
            },
          ]}
        />
      ) : null}

      {!cacheMode && current ? (
        <SoundWaveIcon size={tile ? 11 : 15} color={palette.accentBright} />
      ) : !tile ? (
        <Text style={[styles.rowIndex, { color: palette.muted }]}>
          {String(entry.index + 1).padStart(2, '0')}
        </Text>
      ) : null}

      <Text
        style={[
          tile ? styles.tileText : styles.rowText,
          { color: textColor },
          (cacheMode ? picked : current) && styles.boldText,
        ]}
        numberOfLines={tile ? 1 : 2}
        adjustsFontSizeToFit={tile}
      >
        {episodeLabel(entry, tile)}
      </Text>

      {/* 角标区：缓存模式显示勾选圆圈/状态；播放模式显示已离线绿勾/下载进度/已看微标 */}
      {cacheMode ? (
        lockedInCache ? (
          <View style={tile ? styles.tileDlCorner : undefined}>
            <Text style={[styles.tileDlText, { color: palette.accentBright }]}>
              {downloadVisual?.badgeText}
            </Text>
          </View>
        ) : (
          <View
            style={[
              tile ? styles.tilePickCircle : styles.rowPickCircle,
              {
                backgroundColor: picked ? palette.accent : 'transparent',
                borderColor: picked ? palette.accent : palette.border,
              },
            ]}
          >
            {picked ? <CheckIcon size={8.5} color="#FFFFFF" strokeWidth={3} /> : null}
          </View>
        )
      ) : isActiveDl ? (
        <View style={tile ? styles.tileDlCorner : undefined}>
          <Text style={[styles.tileDlText, { color: palette.accentBright }]}>
            {downloadVisual?.badgeText}
          </Text>
        </View>
      ) : isSaved ? (
        <View
          style={[
            tile ? styles.tileSavedPill : styles.rowSavedPill,
            { backgroundColor: palette.accentSoft },
          ]}
        >
          <CheckIcon size={tile ? 8.5 : 11} color={palette.accentBright} strokeWidth={2.8} />
        </View>
      ) : isErrorDl ? (
        <View style={[tile ? styles.tileErrorDot : styles.rowErrorDot]} />
      ) : watched ? (
        <View style={tile ? styles.tileCheck : undefined}>
          <CheckIcon size={tile ? 9 : 14} color={palette.accent} strokeWidth={2.6} />
        </View>
      ) : null}
    </Pressable>
  );

  if (cacheMode) {
    return (
      <CachePickBounce
        picked={picked}
        style={tile ? undefined : styles.rowFlexWrap}
      >
        {buttonNode}
      </CachePickBounce>
    );
  }
  return buttonNode;
}

export function VideoEpisodePanel(props: VideoEpisodePanelProps): React.JSX.Element {
  return <EpisodePanelBody key={props.video.id + ':' + (props.activeLine?.id ?? 'none')} {...props} />;
}

function EpisodePanelBody({
  video,
  activeLine,
  activeEpisodeIndex,
  watchedSet,
  onSelectEpisode,
  onSelectLine,
  downloadConfig,
  sourceName,
  compact = false,
  sheetMode = false,
  searching = false,
  focusRequest = 0,
  onDismiss,
  suggestions,
}: VideoEpisodePanelProps) {
  const glass = useVideoGlassTokens();
  const searchInput = useRef<React.ComponentRef<typeof TextInput>>(null);
  const { entries, groups, byDate } = useMemo(() => indexEpisodes(activeLine), [activeLine]);
  const hasEpisodes = !video.isLive && entries.length > 1;
  const cache = useVideoEpisodeCacheController(compact ? undefined : downloadConfig, activeEpisodeIndex);
  const currentGroup = groups.find((group) =>
    group.entries.some((entry) => entry.index === activeEpisodeIndex)
  );
  const [dockTab, setDockTab] = useState<'episodes' | 'detail'>(hasEpisodes ? 'episodes' : 'detail');
  const [selectedGroup, setSelectedGroup] = useState(currentGroup?.label ?? groups[0]?.label ?? '');
  const [descending, setDescending] = useState(false);
  const [query, setQuery] = useState('');
  const [gridWidth, setGridWidth] = useState(300);

  const scrollView = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const rowPositions = useRef(new Map<number, number>());
  const previousFocus = useRef(focusRequest);

  const lines = useMemo(
    () => video.lines.filter((line) => line.episodes.length > 0),
    [video.lines]
  );

  const palette: PanelPalette = useMemo(() => {
    if (compact) {
      return {
        ink: '#F2F7F5',
        ink2: '#D0DDD8',
        muted: '#9AAEA7',
        cardBg: 'rgba(255, 255, 255, 0.08)',
        recessedBg: 'rgba(0, 0, 0, 0.30)',
        border: 'rgba(255, 255, 255, 0.13)',
        segActiveBg: 'rgba(46, 164, 120, 0.92)',
        segActiveInk: '#FFFFFF',
        segActiveShadow: '0 2px 10px rgba(46, 164, 120, 0.34)',
        accent: '#35C48F',
        accentBright: '#6FF0BC',
        accentSoft: 'rgba(53, 211, 148, 0.22)',
        accentBorder: 'rgba(111, 240, 188, 0.60)',
        watchedBg: 'rgba(255, 255, 255, 0.04)',
        watchedInk: '#8EA29A',
      };
    }
    return {
      ink: glass.ink,
      ink2: glass.ink2,
      muted: glass.muted,
      cardBg: glass.cardBg,
      recessedBg: glass.recessedBg,
      border: glass.border,
      segActiveBg: glass.segActiveBg,
      segActiveInk: glass.segActiveInk,
      segActiveShadow: glass.segActiveShadow,
      accent: glass.accent,
      accentBright: glass.accentBright,
      accentSoft: glass.accentSoft,
      accentBorder: glass.accentBorder,
      watchedBg: glass.isDark ? 'rgba(255, 255, 255, 0.04)' : 'rgba(24, 52, 40, 0.045)',
      watchedInk: glass.isDark ? '#7E9088' : '#72857C',
    };
  }, [compact, glass]);

  const search = query.trim().toLowerCase();
  const tabs = useMemo(() => (descending ? [...groups].reverse() : groups), [groups, descending]);
  const { rows, dateColumns, numberColumns } = useMemo(() => {
    const found = search
      ? entries.filter((entry) => matchesEpisode(entry, search))
      : groups.find((group) => group.label === selectedGroup)?.entries ?? [];
    return layoutEpisodes(descending ? [...found].reverse() : found, gridWidth, Boolean(search));
  }, [search, groups, entries, selectedGroup, descending, gridWidth]);

  const activeRow = rows.findIndex((row) =>
    row.entries.some((entry) => entry.index === activeEpisodeIndex)
  );

  const watchedCountInLine = useMemo(() => {
    let count = 0;
    for (const ep of entries) {
      if (ep.index === activeEpisodeIndex || watchedSet.has(ep.id)) count += 1;
    }
    return count;
  }, [entries, activeEpisodeIndex, watchedSet]);

  const showCurrentGroup = useCallback(() => {
    setQuery('');
    if (hasEpisodes) setDockTab('episodes');
    if (currentGroup) setSelectedGroup(currentGroup.label);
  }, [currentGroup, hasEpisodes]);

  useEffect(() => {
    if (focusRequest !== previousFocus.current) {
      previousFocus.current = focusRequest;
      showCurrentGroup();
    } else if (currentGroup) {
      setSelectedGroup(currentGroup.label);
    }
  }, [activeEpisodeIndex, focusRequest, currentGroup, showCurrentGroup]);

  const pendingLocateRef = useRef(false);

  const locateCurrent = () => {
    showCurrentGroup();
    pendingLocateRef.current = true;
    const y = rowPositions.current.get(activeRow);
    if (y !== undefined && scrollView.current) {
      pendingLocateRef.current = false;
      scrollView.current.scrollTo({ y: Math.max(0, y - 40), animated: true });
    }
  };

  useEffect(() => {
    if (!pendingLocateRef.current) return;
    const y = rowPositions.current.get(activeRow);
    if (y !== undefined && scrollView.current) {
      pendingLocateRef.current = false;
      scrollView.current.scrollTo({ y: Math.max(0, y - 40), animated: true });
    }
  }, [activeRow, selectedGroup]);

  const toggleOrder = () => {
    setDescending(!descending);
    if (!search && tabs.length > 0) {
      setSelectedGroup(tabs[tabs.length - 1]?.label ?? '');
    }
  };

  const webGrainProps =
    !compact && !sheetMode && Platform.OS === 'web'
      ? ({ dataSet: { videoFrostedGrain: '1' } } as object)
      : {};
  const webSegThumbProps =
    Platform.OS === 'web' ? ({ dataSet: { videoSegThumb: '1' } } as object) : {};

  const cachePalette: CacheMotionPalette = useMemo(
    () => ({
      ink: palette.ink,
      ink2: palette.ink2,
      muted: palette.muted,
      cardBg: palette.cardBg,
      subtleBg: palette.recessedBg,
      border: palette.border,
      accent: palette.accent,
      accentBright: palette.accentBright,
      accentSoft: palette.accentSoft,
      accentBorder: palette.accentBorder,
      amber: glass.amber,
      amberSoft: glass.amberSoft,
      amberBorder: glass.isDark ? 'rgba(244, 192, 120, 0.36)' : 'rgba(205, 118, 36, 0.30)',
      isDark: compact || glass.isDark,
    }),
    [palette, glass.amber, glass.amberSoft, glass.isDark, compact]
  );

  const visiblePanelEntries = useMemo(
    () => rows.flatMap((r) => r.entries),
    [rows]
  );
  const panelSelectState = cache.checkAllVisibleSelected(visiblePanelEntries);
  const panelGridTranslateY = cache.gridFlowAnim.interpolate({
    inputRange: [0.76, 1],
    outputRange: [6, 0],
  });

  // Web 的 mousedown 会在 click 前让输入框失焦。先保持列表位置，避免键盘收起后点空或点错集。
  const keepSearchFocus = Platform.OS === 'web' && searching
    ? { onMouseDown: (event: React.MouseEvent) => {
        if (event.target instanceof Element && event.target.closest('button, [role="button"]')) {
          event.preventDefault();
        }
      } }
    : {};

  const renderEpisodesBody = () => (
    <View {...keepSearchFocus} style={styles.epBody}>
      {compact ? (
        <View style={[styles.compactHeading, { borderBottomColor: palette.border }]}>
          <Text accessibilityRole="header" style={[styles.compactTitle, { color: palette.ink }]}>
            {byDate ? '选期' : '选集'}（共 {entries.length} {byDate ? '期' : '集'}）
          </Text>
          {onDismiss ? (
            <Pressable
              hitSlop={resolveTouchHitSlop(36)}
              accessibilityRole="button"
              accessibilityLabel="关闭选集"
              onPress={onDismiss}
              style={({ pressed }) => [styles.compactCloseBtn, pressed && styles.pressed]}
            >
              <Svg width={15} height={15} viewBox="0 0 24 24" fill="none">
                <Path
                  d="M5 5l14 14M5 19 19 5"
                  stroke="#FFFFFF"
                  strokeWidth={2.2}
                  strokeLinecap="round"
                />
              </Svg>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {!compact && lines.length > 1 ? (
        <View style={styles.linesWrap}>
          {lines.map((line) => {
            const active = activeLine?.id === line.id;
            return (
              <Pressable
                key={line.id}
                onPress={() => onSelectLine(line.id)}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                accessibilityLabel={'切换线路 ' + line.label}
                style={({ pressed }) => [
                  styles.lineChip,
                  {
                    backgroundColor: active ? palette.accentSoft : palette.cardBg,
                    borderColor: active ? palette.accentBorder : palette.border,
                    borderWidth: active ? 1.5 : 1,
                  },
                  pressed && styles.pressed,
                ]}
              >
                <View
                  style={[
                    styles.lineDot,
                    {
                      backgroundColor: active ? palette.accent : palette.muted,
                      opacity: active ? 1 : 0.45,
                    },
                  ]}
                />
                <Text
                  numberOfLines={1}
                  style={[
                    styles.lineChipText,
                    { color: active ? palette.accentBright : palette.ink2 },
                    active && styles.boldText,
                  ]}
                >
                  {line.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}

      <View style={styles.searchRow}>
        <View
          {...(Platform.OS === 'web' ? ({ dataSet: { searchShell: '1' } } as object) : null)}
          style={[
            styles.searchBox,
            { backgroundColor: palette.recessedBg, borderColor: palette.border },
          ]}
        >
          <SearchIcon size={14} color={palette.muted} />
          <TextInput
            ref={searchInput}
            value={query}
            onChangeText={setQuery}
            accessibilityLabel={byDate ? '搜索日期或期名' : '搜索集号或集名'}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder={byDate ? '日期或期名' : '集号或集名'}
            placeholderTextColor={palette.muted}
            style={[
              styles.searchInput,
              { color: palette.ink },
              Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : null,
            ]}
            returnKeyType="search"
          />
          {query.length > 0 ? (
            <Pressable
              hitSlop={resolveTouchHitSlop(28)}
              accessibilityRole="button"
              accessibilityLabel="清空搜索"
              onPress={() => setQuery('')}
              style={styles.clearSearchBtn}
            >
              <Text style={[styles.clearSearchText, { color: palette.muted }]}>×</Text>
            </Pressable>
          ) : null}
        </View>

        {searching ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="收起键盘"
            hitSlop={resolveTouchHitSlop(36)}
            onPress={() => searchInput.current?.blur()}
            style={({ pressed }) => [styles.searchDone, pressed && styles.pressed]}
          >
            <Text style={[styles.orderLabel, { color: palette.accentBright }]}>完成</Text>
          </Pressable>
        ) : (
          <View style={styles.searchActions}>
            <Pressable
              hitSlop={resolveTouchHitSlop(36)}
              accessibilityRole="button"
              accessibilityLabel="定位当前集"
              onPress={locateCurrent}
              style={({ pressed }) => [
                styles.toolPill,
                { backgroundColor: palette.cardBg, borderColor: palette.border },
                pressed && styles.pressed,
              ]}
            >
              <Svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke={palette.ink2} strokeWidth={1.9}>
                <Circle cx={12} cy={12} r={7.4} />
                <Path d="M12 1v4m11 7h-4m-7 11v-4M1 12h4" strokeLinecap="round" />
                <Circle cx={12} cy={12} r={1.6} fill={palette.ink2} />
              </Svg>
            </Pressable>

            <Pressable
              hitSlop={resolveTouchHitSlop(36)}
              accessibilityRole="button"
              accessibilityLabel={descending ? '切换正序' : '切换倒序'}
              onPress={toggleOrder}
              style={({ pressed }) => [
                styles.orderPill,
                { backgroundColor: palette.cardBg, borderColor: palette.border },
                pressed && styles.pressed,
              ]}
            >
              <Svg width={13} height={13} viewBox="0 0 24 24" fill="none" stroke={palette.ink2} strokeWidth={2}>
                <Path
                  d={
                    descending
                      ? 'M7 20V4M3 8l4-4 4 4M17 4v16M13 16l4 4 4-4'
                      : 'M7 4v16M3 16l4 4 4-4M17 20V4M13 8l4-4 4 4'
                  }
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </Svg>
              <Text style={[styles.orderLabel, { color: palette.ink2 }]}>
                {descending ? '倒序' : '正序'}
              </Text>
            </Pressable>

            {cache.enabled && !cache.cacheMode ? (
              <CacheTogglePill
                testID="video-panel-cache-toggle"
                savedCount={cache.summary.savedCount}
                activeCount={cache.summary.activeCount}
                errorCount={cache.summary.errorCount}
                palette={cachePalette}
                accessibilityLabel="进入选集离线缓存模式"
                onPress={cache.toggleCacheMode}
              />
            ) : null}
          </View>
        )}
      </View>

      {cache.cacheMode ? (
        <View style={styles.panelCacheTopBar}>
          <Text numberOfLines={1} style={[styles.panelCacheTopHint, { color: palette.muted }]}>
            {cache.summary.savedCount > 0
              ? `已离线 ${cache.summary.savedCount} ${byDate ? '期' : '集'}${cache.summary.totalSizeLabel ? ` · ${cache.summary.totalSizeLabel}` : ''}`
              : '点击下方集数加入缓存队列'}
          </Text>
          <View style={styles.mobileHeaderActions}>
            <Pressable
              hitSlop={resolveTouchHitSlop(28)}
              accessibilityRole="button"
              disabled={panelSelectState.selectableCount === 0}
              onPress={() => cache.handleToggleSelectVisible(visiblePanelEntries)}
              style={({ pressed }) => [
                styles.mobileHeaderPill,
                {
                  backgroundColor: palette.accentSoft,
                  borderColor: palette.accentBorder,
                  opacity: panelSelectState.selectableCount === 0 ? 0.45 : pressed ? 0.72 : 1,
                },
              ]}
            >
              <Text style={[styles.mobileAllText, { color: palette.accentBright }]}>
                {panelSelectState.allSelected ? '取消全选' : '本段全选'}
              </Text>
            </Pressable>
            <Pressable
              hitSlop={resolveTouchHitSlop(28)}
              accessibilityRole="button"
              onPress={cache.toggleCacheMode}
              style={({ pressed }) => [
                styles.mobileHeaderPill,
                { backgroundColor: palette.recessedBg, borderColor: palette.border },
                pressed && styles.pressed,
              ]}
            >
              <Text style={[styles.mobileHeaderPillText, { color: palette.ink }]}>完成</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {cache.offlineOnly ? (
        <CacheStatusStrip
          tone="offline"
          message="正在离线播放 · 仅显示已下载的选集"
          palette={cachePalette}
        />
      ) : cache.errorBannerText ? (
        <CacheStatusStrip
          tone="error"
          message={cache.errorBannerText}
          retryLabel="重试"
          palette={cachePalette}
          onRetry={() => void cache.handleRetryError()}
        />
      ) : cache.notice ? (
        <CacheStatusStrip
          tone="info"
          message={cache.notice}
          palette={cachePalette}
          onDismiss={cache.dismissNotice}
        />
      ) : null}

      {cache.qualityChoice ? (
        <DownloadQualityBar {...cache.qualityChoice} accent={cachePalette.accentBright}
          tint={cachePalette.accentSoft} muted={cachePalette.muted} />
      ) : null}
      <View style={[styles.rangeBar, searching && { display: 'none' }]}>
        <View style={styles.rangeLeft}>
          {!search && tabs.length > 1 ? (
            <EpisodeTabs
              key={descending ? 'desc' : 'asc'}
              groups={tabs}
              selected={selectedGroup}
              onChange={setSelectedGroup}
              palette={palette}
            />
          ) : (
            <Text style={[styles.rangeSummary, { color: palette.muted }]}>
              {search
                ? `匹配 ${rows.reduce((sum, r) => sum + r.entries.length, 0)} 项`
                : `全部 ${entries.length} ${byDate ? '期' : '集'}`}
            </Text>
          )}
        </View>
        <Text style={[styles.watchedCounter, { color: palette.muted }]}>
          已看 <Text style={{ color: palette.ink, fontWeight: '700' }}>{watchedCountInLine}</Text>/
          {entries.length}
        </Text>
      </View>

      <Animated.View
        style={[
          styles.rows,
          { opacity: cache.gridFlowAnim, transform: [{ translateY: panelGridTranslateY }] },
        ]}
        onLayout={({ nativeEvent }) => {
          if (nativeEvent.layout.width > 0) setGridWidth(nativeEvent.layout.width);
        }}
      >
        {rows.map((row, rowIndex) => {
          const dated = row.kind === 'date';
          const columns = dated ? dateColumns : numberColumns;
          const gap = 6;
          const cellWidth = Math.max(
            42,
            Math.floor(((dated ? gridWidth - 38 : gridWidth) - gap * (columns - 1)) / columns)
          );
          const monthLabel = dated && rows[rowIndex - 1]?.month !== row.month;
          return (
            <View
              key={rowIndex}
              style={[styles.cells, { gap }]}
              onLayout={(event) => {
                rowPositions.current.set(rowIndex, event.nativeEvent.layout.y);
              }}
            >
              {dated ? (
                <Text style={[styles.month, { color: palette.muted }]}>
                  {monthLabel ? row.month + '月' : ''}
                </Text>
              ) : null}
              {row.entries.map((entry) => {
                const dl = cache.getVisualForIndex(entry.index);
                return (
                  <EpisodeButton
                    key={entry.id}
                    entry={entry}
                    tileWidth={row.kind === 'title' ? undefined : cellWidth}
                    current={entry.index === activeEpisodeIndex}
                    watched={entry.index !== activeEpisodeIndex && watchedSet.has(entry.id)}
                    palette={palette}
                    cacheMode={cache.cacheMode}
                    picked={dl.picked}
                    downloadVisual={dl.visual}
                    onPress={() => {
                      if (cache.cacheMode && dl.key) {
                        cache.toggleSelectKey(dl.key);
                      } else {
                        onSelectEpisode(entry.index);
                      }
                    }}
                  />
                );
              })}
            </View>
          );
        })}
        {rows.length === 0 ? (
          <Text style={[styles.empty, { color: palette.muted }]}>没有找到匹配的剧集</Text>
        ) : null}
      </Animated.View>

      {cache.cacheMode ? (
        <CacheActionDock
          unit="集"
          selectedCount={cache.selectedCount}
          quickActionLabel={cache.quickCurrentAction.label}
          quickActionDisabled={cache.quickCurrentAction.disabled}
          busy={cache.submitting}
          palette={cachePalette}
          onQuickCurrent={() => void cache.handleQuickCurrent()}
          onConfirmSelected={() => void cache.handleConfirmSelected()}
        />
      ) : null}
    </View>
  );

  // Mobile Bottom Sheet bare episode grid mode (lives inside sheet ScrollView)
  if (sheetMode) {
    return renderEpisodesBody();
  }

  return (
    <View
      {...webGrainProps}
      style={[
        styles.dockContainer,
        !compact && [styles.frostedDockCard, getVideoFrostedCardStyle(glass, 'popover')],
      ]}
    >
      {/* Crystal Sliding Segmented Tabs pinned above ScrollView on Desktop Dock */}
      {!compact && hasEpisodes ? (
        <View style={styles.dockHeaderWrap}>
          <View
            style={[
              styles.segTrack,
              { backgroundColor: palette.recessedBg, borderColor: palette.border },
            ]}
          >
            <View
              {...webSegThumbProps}
              pointerEvents="none"
              style={[
                styles.segThumb,
                { backgroundColor: palette.segActiveBg },
                Platform.OS === 'web'
                  ? ({
                      width: 'calc(50% - 4px)',
                      transform: dockTab === 'episodes' ? 'translateX(0%)' : 'translateX(100%)',
                      boxShadow: palette.segActiveShadow,
                    } as object)
                  : {
                      width: '49%',
                      left: dockTab === 'episodes' ? 3 : undefined,
                      right: dockTab === 'detail' ? 3 : undefined,
                    },
              ]}
            />
            <Pressable
              accessibilityRole="tab"
              aria-selected={dockTab === 'episodes'}
              onPress={() => setDockTab('episodes')}
              style={styles.segTabBtn}
            >
              <Text
                numberOfLines={1}
                style={[
                  styles.segTabLabel,
                  { color: dockTab === 'episodes' ? palette.segActiveInk : palette.muted },
                  dockTab === 'episodes' && styles.boldText,
                ]}
              >
                {byDate ? `选期 (${entries.length})` : `选集 (${entries.length})`}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="tab"
              aria-selected={dockTab === 'detail'}
              onPress={() => setDockTab('detail')}
              style={styles.segTabBtn}
            >
              <Text
                numberOfLines={1}
                style={[
                  styles.segTabLabel,
                  { color: dockTab === 'detail' ? palette.segActiveInk : palette.muted },
                  dockTab === 'detail' && styles.boldText,
                ]}
              >
                详情简介
              </Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      <ScrollView
        ref={scrollView}
        style={styles.scroll}
        contentContainerStyle={[styles.scrollContent, compact && styles.scrollContentCompact]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {compact ? (
          renderEpisodesBody()
        ) : dockTab === 'episodes' && hasEpisodes ? (
          renderEpisodesBody()
        ) : (
          <EditorialDetailContent video={video} sourceName={sourceName} palette={palette} />
        )}
        {!compact && suggestions ? <View style={styles.suggSpacer}>{suggestions}</View> : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  dockContainer: {
    flex: 1,
    minHeight: 0,
    minWidth: 0,
    overflow: 'hidden',
  },
  frostedDockCard: {
    position: 'relative',
    borderRadius: 20,
    borderWidth: 1,
    overflow: 'hidden',
    width: '100%',
    maxWidth: '100%',
    minWidth: 0,
  },
  dockHeaderWrap: {
    paddingHorizontal: 13,
    paddingTop: 13,
    paddingBottom: 4,
    zIndex: 1,
  },
  scroll: { flex: 1, zIndex: 1 },
  scrollContent: { padding: 13, paddingTop: 8, gap: 11, paddingBottom: 18 },
  scrollContentCompact: { padding: 12, gap: 10, paddingBottom: 16 },
  segTrack: {
    position: 'relative',
    flexDirection: 'row',
    borderRadius: 999,
    borderWidth: 1,
    padding: 3,
    height: 36,
    alignItems: 'center',
  },
  segThumb: {
    position: 'absolute',
    top: 3,
    bottom: 3,
    left: 3,
    borderRadius: 999,
  },
  segTabBtn: {
    flex: 1,
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1,
  },
  segTabLabel: { fontSize: 12.5, fontWeight: '600', fontVariant: ['tabular-nums'] },
  boldText: { fontWeight: '700' },
  epBody: { gap: 9, minWidth: 0 },
  compactHeading: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  compactTitle: { fontSize: 14, fontWeight: '700' },
  compactCloseBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  linesWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  lineChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    minHeight: 32,
    borderRadius: 12,
    maxWidth: '100%',
  },
  lineDot: { width: 6, height: 6, borderRadius: 3, flexShrink: 0 },
  lineChipText: { fontSize: 12, fontWeight: '600', flexShrink: 1 },
  searchRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8, minWidth: 0 },
  searchActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    maxWidth: '100%',
    marginLeft: 'auto',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 8,
  },
  searchBox: {
    flexGrow: 1,
    flexBasis: 136,
    maxWidth: '100%',
    minWidth: 0,
    minHeight: 36,
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    gap: 8,
  },
  searchInput: { flex: 1, minWidth: 0, fontSize: 12.5, height: 36, paddingVertical: 0 },
  searchDone: { minWidth: 42, minHeight: 36, alignItems: 'center', justifyContent: 'center' },
  clearSearchBtn: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center' },
  clearSearchText: { fontSize: 16, fontWeight: '700', lineHeight: 18 },
  toolPill: {
    width: 36,
    height: 36,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  orderPill: {
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flexShrink: 0,
  },
  orderLabel: { fontSize: 12, fontWeight: '600' },
  rangeBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    minWidth: 0,
  },
  rangeLeft: { flex: 1, minWidth: 0 },
  rangeSummary: { fontSize: 12, fontWeight: '600' },
  watchedCounter: { fontSize: 12, fontVariant: ['tabular-nums'], flexShrink: 0 },
  tabStrip: { flexGrow: 0 },
  tabs: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  rangePill: {
    paddingHorizontal: 12,
    minHeight: 32,
    borderRadius: 999,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  rangePillText: { fontSize: 12, fontWeight: '600', fontVariant: ['tabular-nums'] },
  rows: { gap: 6, minWidth: 0 },
  cells: { flexDirection: 'row', alignItems: 'center', minWidth: 0 },
  month: { fontSize: 11.5, fontWeight: '600', width: 32 },
  tile: {
    position: 'relative',
    overflow: 'hidden',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    height: 38,
    borderRadius: 11,
    paddingHorizontal: 4,
  },
  tileProgressFill: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
  },
  tileText: { fontSize: 12.5, fontWeight: '700', fontVariant: ['tabular-nums'], flexShrink: 1, zIndex: 1 },
  tileCheck: { position: 'absolute', right: 3, top: 2, zIndex: 1 },
  tileSavedPill: {
    position: 'absolute',
    right: 2.5,
    bottom: 2.5,
    width: 13,
    height: 13,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 2,
  },
  rowSavedPill: {
    width: 18,
    height: 18,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 2,
  },
  tilePickCircle: {
    position: 'absolute',
    right: 3,
    top: 3,
    width: 13,
    height: 13,
    borderRadius: 7,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 2,
  },
  rowPickCircle: {
    width: 16,
    height: 16,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 2,
  },
  tileDlCorner: { position: 'absolute', right: 3, bottom: 1.5, zIndex: 2 },
  tileDlText: { fontSize: 9, fontWeight: '800', fontVariant: ['tabular-nums'] },
  tileErrorDot: {
    position: 'absolute',
    right: 3.5,
    top: 3.5,
    width: 5.5,
    height: 5.5,
    borderRadius: 3,
    backgroundColor: '#E58A35',
    zIndex: 2,
  },
  rowErrorDot: {
    width: 6.5,
    height: 6.5,
    borderRadius: 3.5,
    backgroundColor: '#E58A35',
    zIndex: 2,
  },
  rowFlexWrap: { flex: 1, minWidth: 0 },
  episodeRow: {
    position: 'relative',
    overflow: 'hidden',
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 12,
    paddingHorizontal: 11,
    paddingVertical: 8,
  },
  rowIndex: { fontSize: 11.5, fontWeight: '700', minWidth: 18, fontVariant: ['tabular-nums'] },
  rowText: { flex: 1, fontSize: 12.5, lineHeight: 18, fontWeight: '600' },
  detailWrap: { gap: 11, minWidth: 0 },
  detailTopRow: { flexDirection: 'row', gap: 11, alignItems: 'flex-start' },
  detailMeta: { flex: 1, minWidth: 0, gap: 5 },
  detailTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  detailTitle: { fontSize: 15, fontWeight: '800', flexShrink: 1, lineHeight: 20 },
  adultBadge: {
    color: '#FFAB9E',
    fontSize: 10.5,
    fontWeight: '700',
    paddingHorizontal: 5,
    paddingVertical: 1.5,
    borderRadius: 4,
    backgroundColor: '#412522',
  },
  detailFacts: { fontSize: 11.5, lineHeight: 17 },
  statusPill: {
    alignSelf: 'flex-start',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  statusPillText: { fontSize: 11, fontWeight: '700' },
  detailBox: { borderRadius: 14, borderWidth: 1, padding: 11, gap: 6 },
  detailSectionTitle: { fontSize: 12.5, fontWeight: '700' },
  detailSynopsis: { fontSize: 12.5, lineHeight: 20 },
  creditRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 6 },
  creditLabel: { fontSize: 12, flexShrink: 0 },
  creditValue: { fontSize: 12, fontWeight: '600', textAlign: 'right', flex: 1 },
  suggSpacer: { marginTop: 4 },
  mobileStripCard: {
    position: 'relative',
    borderRadius: 18,
    borderWidth: 1,
    padding: 13,
    gap: 10,
    overflow: 'hidden',
    width: '100%',
    maxWidth: '100%',
    minWidth: 0,
  },
  mobileStripHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    zIndex: 1,
  },
  mobileStripTitleWrap: { flexDirection: 'row', alignItems: 'center', gap: 7, maxWidth: '100%' },
  mobileStripTitle: { fontSize: 14, fontWeight: '800' },
  mobileStripSub: { fontSize: 11.5, fontVariant: ['tabular-nums'], flexShrink: 1 },
  mobileHeaderActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    maxWidth: '100%',
    marginLeft: 'auto',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  mobileHeaderPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    minHeight: 28,
    paddingHorizontal: 9,
    borderRadius: 999,
    borderWidth: 1,
  },
  mobileHeaderPillText: { fontSize: 11.5, fontWeight: '600' },
  mobileAllText: { fontSize: 11.5, fontWeight: '700' },
  mobileLineRow: { flexDirection: 'row', alignItems: 'center', gap: 8, zIndex: 1 },
  mobileLineChip: {
    minHeight: 30,
    paddingHorizontal: 11,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mobileLineText: { fontSize: 12, fontWeight: '600' },
  mobileRangeWrap: { zIndex: 1 },
  mobileGridWrap: { gap: 6, minWidth: 0, zIndex: 1 },
  mobileExpandBtn: {
    marginTop: 2,
    height: 34,
    borderRadius: 11,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  mobileExpandText: { fontSize: 12, fontWeight: '700' },
  mobileFooterMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 2,
    zIndex: 1,
  },
  mobileFooterMetaText: { fontSize: 11, fontVariant: ['tabular-nums'] },
  panelCacheTopBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  panelCacheTopHint: { flex: 1, fontSize: 11.5, fontVariant: ['tabular-nums'] },
  pressed: { opacity: 0.72 },
  empty: { fontSize: 13, lineHeight: 22, textAlign: 'center', paddingVertical: 18 },
});
