import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type ScrollView,
} from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import {
  CURATED_DRAMA_SOURCE_PRESETS,
  CURATED_VIDEO_SOURCE_PRESETS,
  getComicQuickStartPresets,
  getCuratedPresetsByMediaKind,
  getSourceCatalogKey,
  getSourceDisplayName,
  groupCuratedPresets,
  isAdultCuratedSource,
  isUnavailableCuratedSource,
  matchesCuratedSourceQuery,
  resolveSourceMediaKind,
  type CuratedSourcePreset,
  type VideoSourceResolution,
} from '../../content/curatedBookSources';
import { getCuratedVideoQuality, getCuratedVideoResolutions, getVideoSourceAccess } from '../../application/videoSourceAccess';
import {
  getChineseAnimationMarketShortcuts,
  getJapaneseAnimationMarketShortcuts,
  getSavedShortcutDestination,
} from '../../application/videoMarketShortcuts';
import { VIDEO_SECTION_LABELS, type VideoSourceSection } from '../../application/videoSourceSections';
import type { MacCmsCategory } from '../../infrastructure/video/macCmsClient';
import type { BookSourceConfig } from '../../domain/types';
import { CheckIcon, ChevronIcon, PlusIcon, SettingsIcon } from '../Icons';
import { SheetModal, useReduceMotion } from '../ScreenShell';
import { useAppTheme } from '../useAppTheme';
import { resolveTouchHitSlop } from '../../theme/tokens';
import type { ViewStyle } from 'react-native';
import { PremiumSourceBadge, usePremiumSourcePulse } from './PremiumSourceBadge';
import { SourceMarketFilters, type SourceMarketFilter, type SourceMarketResolution } from './SourceMarketFilters';
import { useVideoSourceSections } from './useVideoSourceSections';

const INK_GREEN = '#195E47';
const INK_GREEN_SOFT = '#E8F4EF';
const COMIC_SLATE = '#1C262B';
const ADULT_RED = '#A83227';
const CARD_BORDER = 'rgba(25, 74, 59, 0.09)';
const DAWN_INK = '#1B211E';
const DAWN_MUTED = '#5C6661';
const DAWN_SUBTLE = '#6E7873';

type StoreMarketChannel = 'book' | 'comic' | 'video' | 'drama';
type SwitchFilter = 'all' | VideoSourceSection;
const VIDEO_TABS: SwitchFilter[] = ['all', 'vod', 'anime', 'variety', 'live', 'adult'];
const RESOLUTIONS: readonly VideoSourceResolution[] = ['4K', '1080p', '720p'];
const curatedVideoSourceKeys = new Set(
  [...CURATED_VIDEO_SOURCE_PRESETS, ...CURATED_DRAMA_SOURCE_PRESETS].map(getSourceCatalogKey)
);

function ResolutionBadge({ resolutions }: { resolutions: readonly VideoSourceResolution[] }) {
  const { palette } = useAppTheme();
  const value = RESOLUTIONS.filter((resolution) => resolutions.includes(resolution)).join(' / ');
  return (
    <View style={[styles.resolutionBadge, { backgroundColor: palette.pineSoft }]}>
      <Text style={[styles.resolutionText, { color: palette.pine }]} numberOfLines={1}>{value}</Text>
    </View>
  );
}

export interface SourceMarketBatchResult {
  added: number;
  skipped: number;
  failed: number;
}

export interface SourceMarketSheetProps {
  visible: boolean;
  onClose: () => void;
  mode?: 'discover' | 'switch';
  initialFilter?: SourceMarketFilter;
  /** Preferred 4-channel prop (`'book' | 'comic' | 'video' | 'drama'`) */
  channel?: StoreMarketChannel;
  /** Legacy alias kept for full backward compatibility */
  mediaKind?: StoreMarketChannel;
  existingSources: readonly BookSourceConfig[];
  switchableSources?: readonly BookSourceConfig[];
  activeSourceId?: string | null;
  videoCategories?: ReadonlyMap<string, readonly MacCmsCategory[]>;
  activeVideoCategoryId?: string | null;
  onSelectSource: (sourceId: string, categoryId?: string | null) => void;
  onAddPreset: (preset: CuratedSourcePreset, categoryId?: string) => void | Promise<void>;
  onAddPresets?: (
    presets: readonly CuratedSourcePreset[],
    onProgress?: (done: number, total: number) => void
  ) => Promise<SourceMarketBatchResult>;
  onDiscover?: () => void;
  onOpenSourceManager?: () => void;
  addingPresetId?: string | null;
  testID?: string;
}

/**
 * In-store modal sheet for discovering, switching, and one-tap enabling curated
 * book, comic, or video sources without leaving `/store`.
 */
export function SourceMarketSheet(
  props: SourceMarketSheetProps
): React.JSX.Element | null {
  if (!props.visible) return null;
  return <SourceMarketSheetContent {...props} />;
}

function SourceMarketSheetContent({
  visible,
  onClose,
  mode = 'discover',
  initialFilter,
  channel,
  mediaKind,
  existingSources,
  switchableSources,
  activeSourceId,
  videoCategories,
  activeVideoCategoryId,
  onSelectSource,
  onAddPreset,
  onAddPresets,
  onDiscover,
  onOpenSourceManager,
  addingPresetId,
  testID,
}: SourceMarketSheetProps): React.JSX.Element {
  const { isDark, palette } = useAppTheme();
  const activeChannel: StoreMarketChannel = channel ?? mediaKind ?? 'book';
  const isComic = activeChannel === 'comic';
  const isVideo = activeChannel === 'video';
  const isDrama = activeChannel === 'drama';
  const isStreamMedia = isVideo || isDrama;
  const isDarkAccent = isComic || isStreamMedia;
  const isSwitchMode = mode === 'switch';
  const videoSwitch = isVideo && isSwitchMode;
  const videoDiscovery = isVideo && !isSwitchMode;
  const streamDiscovery = isStreamMedia && !isSwitchMode;

  const [query, setQuery] = useState('');
  const [filterTab, setFilterTab] = useState<SourceMarketFilter>('all');
  const [resolution, setResolution] = useState<SourceMarketResolution>('all');
  const [section, setSection] = useState<SwitchFilter>('all');
  const [localAddingId, setLocalAddingId] = useState<string | null>(null);
  const [batchProgress, setBatchProgress] = useState<{ done: number; total: number } | null>(null);
  const [batchNotice, setBatchNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<{ message: string; presetId: string } | null>(null);
  const resultsScroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const reduceMotion = useReduceMotion();

  useEffect(() => {
    setFilterTab('all');
    setResolution('all');
    setSection('all');
    setQuery('');
    setActionError(null);
    setBatchNotice(null);
  }, [activeChannel, mode]);
  useEffect(() => {
    if (visible && !isSwitchMode && initialFilter) {
      setFilterTab(initialFilter);
      setResolution('all');
      setQuery('');
    }
  }, [initialFilter, isSwitchMode, visible]);
  useEffect(() => {
    if (!visible) {
      setActionError(null);
      setBatchNotice(null);
      setResolution('all');
      setSection('all');
      if (isSwitchMode) setQuery('');
    }
  }, [visible, isSwitchMode]);
  useEffect(() => {
    resultsScroll.current?.scrollTo({ y: 0, animated: false });
    setBatchNotice(null);
  }, [query, filterTab, resolution, section, activeChannel, mode]);

  const channelExistingSources = useMemo(
    () => existingSources.filter((src) =>
      src.enabled &&
      resolveSourceMediaKind(src) === activeChannel &&
      !isUnavailableCuratedSource(src) &&
      (!isStreamMedia || getVideoSourceAccess(src).canBrowse)),
    [existingSources, activeChannel, isStreamMedia]
  );

  const existingByUrl = useMemo(() => {
    const map = new Map<string, BookSourceConfig>();
    for (const src of channelExistingSources) {
      map.set(getSourceCatalogKey(src), src);
    }
    return map;
  }, [channelExistingSources]);

  const comicQuickStart = useMemo(() => isComic ? getComicQuickStartPresets() : [], [isComic]);
  const rawPresets = useMemo(() => getCuratedPresetsByMediaKind(activeChannel), [activeChannel]);
  const animationShortcuts = useMemo(
    () => videoDiscovery
      ? [...getChineseAnimationMarketShortcuts(rawPresets), ...getJapaneseAnimationMarketShortcuts(rawPresets)]
      : [],
    [rawPresets, videoDiscovery],
  );
  const animationPresets = useMemo(() => animationShortcuts.map((item) => item.displayPreset), [animationShortcuts]);
  const shortcutsById = useMemo(
    () => new Map(animationShortcuts.map((item) => [item.displayPreset.id, item])),
    [animationShortcuts],
  );
  const groups = useMemo(() => groupCuratedPresets([...rawPresets, ...animationPresets]), [rawPresets, animationPresets]);
  const presetsByUrl = useMemo(() => new Map(rawPresets.map((preset) => [getSourceCatalogKey(preset), preset])), [rawPresets]);
  const resolutionChoices = useMemo(
    () => RESOLUTIONS.filter((item) => [...rawPresets, ...animationPresets].some((preset) => preset.videoResolutions?.includes(item))),
    [rawPresets, animationPresets],
  );
  const normalizedQuery = query.trim().normalize('NFKC').toLowerCase();
  const queryTerms = normalizedQuery.split(/\s+/);
  const candidateSources = useMemo(() => {
    const raw = isSwitchMode && switchableSources ? switchableSources : channelExistingSources;
    // 同源去重：优先保留当前使用项，其次优先保留不带历史误拼 /catalog.json 的干净地址
    const byKey = new Map<string, BookSourceConfig>();
    for (const src of raw) {
      const key = getSourceCatalogKey(src);
      const prev = byKey.get(key);
      if (!prev) {
        byKey.set(key, src);
        continue;
      }
      const prevActive = prev.id === activeSourceId;
      const curActive = src.id === activeSourceId;
      const prevDirty = /\/catalog\.json$/i.test(prev.catalogUrl);
      const curDirty = /\/catalog\.json$/i.test(src.catalogUrl);
      if ((curActive && !prevActive) || (prevActive === curActive && prevDirty && !curDirty)) {
        byKey.set(key, src);
      }
    }
    return [...byKey.values()];
  }, [isSwitchMode, switchableSources, channelExistingSources, activeSourceId]);
  const { sections, loading, partial } = useVideoSourceSections(visible && videoSwitch, candidateSources, videoCategories);
  const hasAdult = videoSwitch && [...sections.values()].some((targets) => targets.some((entry) => entry.section === 'adult'));
  const checkingGenre = videoSwitch && (section === 'anime' || section === 'variety');
  const shownExistingSources = candidateSources.filter((source) => {
    if (isUnavailableCuratedSource(source)) return false;
    const sourceKey = getSourceCatalogKey(source);
    const preset = presetsByUrl.get(sourceKey);
    if (streamDiscovery && resolution !== 'all' && !getCuratedVideoResolutions(source)?.includes(resolution)) return false;
    if (!isSwitchMode && filterTab !== 'added') {
      return filterTab === 'all' && !normalizedQuery && source.id === activeSourceId &&
        !preset && !(isStreamMedia && curatedVideoSourceKeys.has(sourceKey));
    }
    const targets = sections.get(source.id);
    if (videoSwitch && section !== 'all' && !targets?.some((target) => target.section === section)) return false;
    const tags = targets?.map((target) => [VIDEO_SECTION_LABELS[target.section], target.label].join(' ')).join(' ') ?? '';
    const resolutions = isStreamMedia ? getCuratedVideoResolutions(source)?.join(' ') ?? '' : '';
    const searchable = `${getSourceDisplayName(source)} ${source.name} ${source.catalogUrl} ${tags} ${resolutions}`.normalize('NFKC').toLowerCase();
    return queryTerms.every((term) => searchable.includes(term)) ||
      (!isSwitchMode && Boolean(preset && matchesCuratedSourceQuery(preset, query)));
  });
  if (isSwitchMode) {
    shownExistingSources.sort((left, right) =>
      Number(right.id === activeSourceId) - Number(left.id === activeSourceId));
  }

  const filteredGroups = useMemo(() => {
    if (isSwitchMode || filterTab === 'added') return [];
    const presets = filterTab === 'video_cn_animation' || filterTab === 'video_jp_animation'
      ? [...rawPresets, ...animationPresets]
      : rawPresets;
    const matched = presets.filter((preset) =>
      (filterTab === 'all' || preset.categoryId === filterTab) &&
      (!streamDiscovery || resolution === 'all' || preset.videoResolutions?.includes(resolution)) &&
      matchesCuratedSourceQuery(preset, query)
    );
    return groupCuratedPresets(matched);
  }, [rawPresets, animationPresets, filterTab, resolution, query, isSwitchMode, streamDiscovery]);

  const firstPremiumId = filteredGroups.flatMap((group) => group.items)
    .find((preset) => preset.bookQuality === 'premium' || preset.videoQuality === 'premium')?.id;
  const { sparkle, sparkleId } = usePremiumSourcePulse(
    firstPremiumId,
    visible && !isSwitchMode && (activeChannel === 'book' || isStreamMedia),
    reduceMotion,
    `${activeChannel}:${filterTab}`,
  );

  const effectiveAddingId = addingPresetId ?? localAddingId;
  const isBusyAny = Boolean(effectiveAddingId || batchProgress);
  const pendingCategoryPresets = useMemo(() => {
    if (isSwitchMode || filterTab === 'added') return [];
    const seen = new Set<string>();
    const list: CuratedSourcePreset[] = [];
    for (const group of filteredGroups) {
      for (const preset of group.items) {
        const targetPreset = shortcutsById.get(preset.id)?.sourcePreset ?? preset;
        if (targetPreset.requireAgeConfirmation || targetPreset.adapterStatus !== 'ready' ||
            isUnavailableCuratedSource(targetPreset)) continue;
        const key = getSourceCatalogKey(targetPreset);
        if (seen.has(key) || existingByUrl.has(key)) continue;
        seen.add(key);
        list.push(targetPreset);
      }
    }
    return list;
  }, [isSwitchMode, filterTab, filteredGroups, shortcutsById, existingByUrl]);

  const selectedCategoryLabel = useMemo(() => {
    if (filterTab === 'all') return query.trim() ? '当前筛选' : '全部';
    return groups.find((g) => g.categoryId === filterTab)?.categoryLabel ?? '当前分类';
  }, [filterTab, query, groups]);

  const failedPreset = actionError
    ? shortcutsById.get(actionError.presetId)?.displayPreset ?? rawPresets.find((preset) => preset.id === actionError.presetId)
    : undefined;
  const alternative = failedPreset && !failedPreset.adult
    ? comicQuickStart.find((preset) =>
      preset.id !== failedPreset.id &&
      (activeSourceId == null || existingByUrl.get(getSourceCatalogKey(preset))?.id !== activeSourceId))
    : undefined;

  const handleAddPreset = async (preset: CuratedSourcePreset) => {
    if (isBusyAny) return;
    setActionError(null);
    setBatchNotice(null);
    setLocalAddingId(preset.id);
    try {
      const shortcut = shortcutsById.get(preset.id);
      await onAddPreset(shortcut?.sourcePreset ?? preset, shortcut?.categoryId);
    } catch (err) {
      const message =
        err instanceof Error && err.message.trim()
          ? err.message
          : '添加源失败，请稍后重试或前往书源管理手动配置。';
      setActionError({ message, presetId: preset.id });
    } finally {
      setLocalAddingId(null);
    }
  };

  const handleOpenOfficialReader = (preset: CuratedSourcePreset) => {
    const rawUrl = preset.externalReaderUrl;
    if (!rawUrl) return;
    let officialUrl: string;
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
        throw new Error('官网地址无效。');
      }
      officialUrl = parsed.toString();
    } catch {
      Alert.alert('无法打开', '这个官方阅读入口地址无效。');
      return;
    }

    const open = async () => {
      try {
        if (Platform.OS === 'web') {
          window.open(officialUrl, '_blank', 'noopener,noreferrer');
        } else {
          await WebBrowser.openBrowserAsync(officialUrl, {
            toolbarColor: '#FBF8F3',
            controlsColor: INK_GREEN,
            showTitle: true,
          });
        }
      } catch {
        Alert.alert('无法打开', '请检查网络后重试，或复制官网地址到浏览器打开。');
      }
    };

    if (Platform.OS === 'web') {
      if (window.confirm('此入口包含成人分级漫画，仅限年满 18 岁的读者。继续打开官方站点？')) {
        void open();
      }
      return;
    }
    Alert.alert(
      '成人分级内容',
      '此入口包含成人分级漫画，仅限年满 18 岁的读者。漫画将在官方站点阅读，完整章节可能需要登录或付费。',
      [
        { text: '取消', style: 'cancel' },
        { text: '我已满 18 岁，继续', onPress: () => void open() },
      ],
    );
  };

  const handleBatchAddCategory = async () => {
    if (!onAddPresets || isBusyAny || pendingCategoryPresets.length === 0) return;
    setActionError(null);
    setBatchNotice(null);
    const total = pendingCategoryPresets.length;
    setBatchProgress({ done: 0, total });
    try {
      const result = await onAddPresets(pendingCategoryPresets, (done, sum) => {
        setBatchProgress({ done, total: sum });
      });
      const parts: string[] = [];
      if (result.added > 0) parts.push(`已一键加入 ${result.added} 个${sourceNoun}`);
      if (result.skipped > 0) parts.push(`跳过 ${result.skipped} 个已存在`);
      if (result.failed > 0) parts.push(`${result.failed} 个保存失败`);
      setBatchNotice(parts.join('，') || `本分类${sourceNoun}已全部添加`);
    } catch (err) {
      setBatchNotice(
        err instanceof Error && err.message.trim()
          ? err.message
          : `批量加入${sourceNoun}失败，请稍后重试。`
      );
    } finally {
      setBatchProgress(null);
    }
  };

  const sourceNoun = isDrama ? '剧源' : isVideo ? '片源' : isComic ? '漫源' : '书源';
  const countUnit = isDrama ? '部短剧' : isVideo ? '条影片' : '本书';

  const solidTextColor = isDark ? '#081611' : '#FFFFFF';
  const webLiftAttr = Platform.OS === 'web' ? ({ dataSet: { cardLift: '1' } } as Record<string, unknown>) : {};
  const glassCardShadow =
    Platform.OS === 'web'
      ? ({
          boxShadow: isDark
            ? `0 10px 24px rgba(0, 0, 0, 0.34), inset 0 1px 0 ${palette.specularRim}`
            : `0 4px 14px rgba(24, 38, 32, 0.045), inset 0 1px 0 ${palette.specularRim}`,
        } as unknown as ViewStyle)
      : null;
  const errorBg = isDark ? 'rgba(220, 76, 62, 0.16)' : '#FCECE8';
  const errorBorder = isDark ? 'rgba(255, 118, 102, 0.32)' : 'rgba(200, 75, 49, 0.22)';
  const errorTextColor = isDark ? '#FF9A8B' : '#9F3721';

  const discoverFooter = onDiscover ? (
    <Pressable
      onPress={onDiscover}
      accessibilityRole="button"
      style={({ pressed }) => [
        styles.footerBtn,
        {
          backgroundColor: palette.pineSoft,
          borderColor: palette.pineBorder,
        },
        pressed && { opacity: 0.78 },
      ]}
    >
      <PlusIcon size={15} color={palette.pine} strokeWidth={1.9} />
      <Text style={[styles.footerBtnText, { color: palette.pine }]}>{`发现新${sourceNoun}`}</Text>
    </Pressable>
  ) : undefined;
  const managementFooter = onOpenSourceManager ? (
    <Pressable
      onPress={() => {
        onClose();
        onOpenSourceManager();
      }}
      accessibilityRole="button"
      accessibilityLabel={`前往管理全部${sourceNoun}`}
      style={({ pressed }) => [
        styles.footerBtn,
        {
          backgroundColor: palette.pineSoft,
          borderColor: palette.pineBorder,
        },
        pressed && { opacity: 0.78 },
      ]}
    >
      <SettingsIcon size={15} color={palette.pine} strokeWidth={1.9} />
      <Text style={[styles.footerBtnText, { color: palette.pine }]}>
        {`管理全部${sourceNoun} / 添加自定义源`}
      </Text>
    </Pressable>
  ) : undefined;

  const modalTitle = `${isSwitchMode ? '切换' : '发现'}${sourceNoun}`;
  const discoverSubtitle = isDrama
    ? '精选实测竖屏微短剧源，画质标记来自抽测'
    : isVideo
    ? '画质标记来自抽测，实际以播放线路为准'
    : isComic
    ? '精选可直接阅读的简体中文漫画源'
    : '一键启用已适配的 OPDS / 精选书库源，或快速切换当前书城目录';

  return (
    <SheetModal
      visible={visible}
      onClose={onClose}
      title={modalTitle}
      subtitle={isSwitchMode ? undefined : discoverSubtitle}
      footer={isSwitchMode ? discoverFooter : managementFooter}
      maxHeightRatio={0.86}
      keepHeightOnFilter={isStreamMedia}
      scrollRef={resultsScroll}
      testID={testID}
      toolbar={
        <View style={styles.marketToolbar}>
          <SourceMarketFilters
            query={query}
            onChangeQuery={setQuery}
            searchLabel={isSwitchMode ? `搜索已添加的${sourceNoun}` : streamDiscovery ? `搜索${sourceNoun}名或画质` : `搜索${sourceNoun}`}
            filter={filterTab}
            onChangeFilter={setFilterTab}
            groups={groups}
            addedCount={channelExistingSources.length}
            showCounts={!isComic && !isStreamMedia}
            showCategories={!isSwitchMode}
            trailingAction={
              !isSwitchMode && filterTab !== 'added' && onAddPresets && pendingCategoryPresets.length > 0 ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`一键加入${selectedCategoryLabel}的 ${pendingCategoryPresets.length} 个${sourceNoun}`}
                  hitSlop={resolveTouchHitSlop(36)}
                  disabled={isBusyAny}
                  onPress={() => void handleBatchAddCategory()}
                  style={({ pressed }) => [
                    styles.batchPillBtn,
                    {
                      backgroundColor: palette.pineSoft,
                      borderColor: palette.pineBorder,
                    },
                    isBusyAny && !batchProgress && { opacity: 0.5 },
                    pressed && !isBusyAny && { opacity: 0.78 },
                  ]}
                >
                  {batchProgress ? (
                    <ActivityIndicator size="small" color={palette.pine} />
                  ) : (
                    <PlusIcon size={12} color={palette.pine} strokeWidth={2.4} />
                  )}
                  <Text style={[styles.batchPillBtnText, { color: palette.pine }]}>
                    {batchProgress
                      ? `${batchProgress.done}/${batchProgress.total}`
                      : `一键加入 (${pendingCategoryPresets.length})`}
                  </Text>
                </Pressable>
              ) : null
            }
            resolutionFilter={streamDiscovery ? {
              value: resolution,
              choices: resolutionChoices,
              onChange: setResolution,
            } : undefined}
          />
          {videoSwitch && (
            <View style={styles.videoTabs} accessibilityRole="tablist" accessibilityLabel="片源分类">
              {VIDEO_TABS.map((key) => {
                if (key === 'adult' && !hasAdult) return null;
                const selected = section === key;
                const label = key === 'all' ? '全部' : VIDEO_SECTION_LABELS[key];
                return (
                  <Pressable
                    key={key}
                    accessibilityRole="tab"
                    accessibilityLabel={label}
                    accessibilityState={{ selected }}
                    hitSlop={resolveTouchHitSlop(38)}
                    onPress={() => setSection(key)}
                    style={({ pressed }) => [
                      styles.videoTab,
                      {
                        backgroundColor: selected
                          ? palette.pine
                          : isDark
                            ? 'rgba(255, 255, 255, 0.06)'
                            : palette.surfaceSubtle,
                        borderColor: selected ? palette.pine : palette.hairline,
                      },
                      pressed && { opacity: 0.75 },
                    ]}
                  >
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.videoTabText,
                        { color: selected ? solidTextColor : palette.muted },
                        selected && { fontWeight: '700' },
                      ]}
                    >
                      {label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          )}
          {!isSwitchMode && batchNotice ? (
            <View
              style={[
                styles.batchNoticeBanner,
                {
                  backgroundColor: palette.pineSoft,
                  borderColor: palette.pineBorder,
                },
              ]}
            >
              <CheckIcon size={13} color={palette.pine} strokeWidth={2.4} />
              <Text accessibilityLiveRegion="polite" style={[styles.batchNoticeText, { color: palette.pine }]} numberOfLines={2}>
                {batchNotice}
              </Text>
            </View>
          ) : null}
          {!isSwitchMode && actionError && failedPreset ? (
            <View style={[styles.errorBanner, { backgroundColor: errorBg, borderColor: errorBorder }]}>
              <Text accessibilityRole="alert" style={[styles.errorBannerText, { color: errorTextColor }]} numberOfLines={3}>
                {failedPreset.name} · {actionError.message}
              </Text>
              <View style={styles.errorActions}>
                <Pressable
                  accessibilityRole="button"
                  hitSlop={resolveTouchHitSlop(32)}
                  disabled={Boolean(effectiveAddingId)}
                  onPress={() => void handleAddPreset(failedPreset)}
                >
                  <Text style={[styles.alternativeLink, { color: palette.pine }]}>重试连接</Text>
                </Pressable>
                {alternative ? (
                  <Pressable
                    accessibilityRole="button"
                    hitSlop={resolveTouchHitSlop(32)}
                    disabled={Boolean(effectiveAddingId)}
                    onPress={() => {
                      const existing = existingByUrl.get(getSourceCatalogKey(alternative));
                      if (existing) {
                        onSelectSource(existing.id);
                        onClose();
                      } else void handleAddPreset(alternative);
                    }}
                  >
                    <Text style={[styles.alternativeLink, { color: palette.pine }]}>改用{alternative.name}</Text>
                  </Pressable>
                ) : null}
              </View>
            </View>
          ) : null}
        </View>
      }
    >
      <View style={styles.body}>
        {/* Existing sources quick switcher */}
        {shownExistingSources.length > 0 ? (
          <View style={styles.sectionBlock}>
            {!isSwitchMode ? (
              <Text style={[styles.groupHeading, { color: palette.muted }]}>{filterTab === 'added' ? `已添加的${sourceNoun}` : `当前${sourceNoun}`}</Text>
            ) : null}
            <View style={styles.existingList}>
              {shownExistingSources.map((src) => {
                const isActive = src.id === activeSourceId;
                const sourceName = getSourceDisplayName(src);
                const quality = isStreamMedia ? getCuratedVideoQuality(src) : undefined;
                const isPremium = quality === 'premium' ||
                  presetsByUrl.get(getSourceCatalogKey(src))?.bookQuality === 'premium';
                const resolutions = isStreamMedia ? getCuratedVideoResolutions(src) : undefined;
                const targets = sections.get(src.id);
                const isAdult = isStreamMedia
                  ? getVideoSourceAccess(src).adult || targets?.some((item) => item.section === 'adult')
                  : isAdultCuratedSource(src);
                const target = targets?.find((entry) => entry.section === section);
                const current = isActive && (!target || target.categoryId === (activeVideoCategoryId ?? null));
                const labels = targets?.map(({ section }) => VIDEO_SECTION_LABELS[section]).join(' · ');
                const sourceHint = [
                  labels,
                  isPremium ? `优质${sourceNoun}` : undefined,
                  resolutions?.length ? `抽测画质 ${resolutions.join('、')}` : undefined,
                ].filter(Boolean).join('，') || undefined;
                const selectSource = () => {
                  onSelectSource(src.id, target?.categoryId);
                  onClose();
                };
                const hasExistingBadges =
                  isAdult ||
                  isPremium ||
                  Boolean(quality && !resolutions?.length) ||
                  Boolean(resolutions?.length);
                const titleRow = (
                  <View style={styles.existingHeaderBlock}>
                    <Text
                      style={[styles.existingName, { color: palette.ink }]}
                      numberOfLines={2}
                    >
                      {sourceName}
                    </Text>
                    {hasExistingBadges ? (
                      <View style={styles.existingBadgesRow}>
                        {isAdult ? (
                          <View style={styles.adultPill}>
                            <Text style={styles.adultPillText}>18+</Text>
                          </View>
                        ) : null}
                        {isPremium ? (
                          <PremiumSourceBadge />
                        ) : quality && !resolutions?.length ? (
                          <View style={[styles.tagPill, { backgroundColor: palette.surfaceSubtle }]}>
                            <Text style={[styles.tagPillText, { color: palette.muted }]}>高清</Text>
                          </View>
                        ) : null}
                        {resolutions?.length ? <ResolutionBadge resolutions={resolutions} /> : null}
                      </View>
                    ) : null}
                  </View>
                );
                if (isSwitchMode) {
                  return (
                    <Pressable
                      key={src.id}
                      onPress={selectSource}
                      disabled={current}
                      accessibilityRole="button"
                      accessibilityState={{ disabled: current, selected: current }}
                      accessibilityLabel={`${current ? '当前使用' : '切换到'} ${sourceName}${isAdult ? '，18+' : ''}${target && !isAdult ? '，' + VIDEO_SECTION_LABELS[target.section] : ''}`}
                      accessibilityHint={sourceHint}
                      {...webLiftAttr}
                      style={({ pressed }) => [
                        styles.existingCard,
                        styles.switchOptionCard,
                        {
                          backgroundColor: current ? palette.pineSoft : palette.surfaceTranslucent,
                          borderColor: current ? palette.pineBorder : palette.hairline,
                        },
                        glassCardShadow,
                        pressed && !current && { opacity: 0.78 },
                      ]}
                    >
                      <View style={styles.existingInfo}>
                        {titleRow}
                        {labels && !isAdult && (
                          <Text numberOfLines={1} style={[styles.sectionLabels, { color: palette.muted }]}>{target?.label ?? labels}</Text>
                        )}
                      </View>
                      {current ? (
                        <View style={styles.switchStatus}>
                          <CheckIcon size={13} color={palette.pine} strokeWidth={2.5} />
                          <Text style={[styles.switchBtnText, { color: palette.pine }]}>当前使用</Text>
                        </View>
                      ) : <ChevronIcon size={14} color={palette.subtle} />}
                    </Pressable>
                  );
                }
                return (
                  <View
                    key={src.id}
                    {...webLiftAttr}
                    style={[
                      styles.existingCard,
                      {
                        backgroundColor: isActive ? palette.pineSoft : palette.surfaceTranslucent,
                        borderColor: isActive ? palette.pineBorder : palette.hairline,
                      },
                      glassCardShadow,
                    ]}
                  >
                    <View style={styles.existingInfo}>
                      {titleRow}
                      <Text style={[styles.existingMeta, { color: palette.subtle }]} numberOfLines={1}>
                        {!isComic && typeof src.lastBookCount === 'number'
                          ? `${src.lastBookCount} ${countUnit} · `
                          : ''}
                        {src.catalogUrl}
                      </Text>
                    </View>
                    <Pressable
                      onPress={selectSource}
                      disabled={isActive}
                      hitSlop={resolveTouchHitSlop(34)}
                      accessibilityRole="button"
                      accessibilityLabel={isActive ? `${sourceName} 当前使用中` : `切换到 ${sourceName}`}
                      style={({ pressed }) => [
                        styles.switchBtn,
                        isActive
                          ? { backgroundColor: isDark ? 'rgba(76, 224, 168, 0.22)' : 'rgba(255, 255, 255, 0.85)' }
                          : { backgroundColor: palette.surfaceElevated, borderWidth: 1, borderColor: palette.pineBorder },
                        pressed && !isActive && { opacity: 0.78 },
                      ]}
                    >
                      {isActive ? (
                        <CheckIcon size={12} color={palette.pine} strokeWidth={2.5} />
                      ) : null}
                      <Text
                        style={[
                          styles.switchBtnText,
                          { color: palette.pine },
                        ]}
                      >
                        {isActive ? '当前' : '切换'}
                      </Text>
                    </Pressable>
                  </View>
                );
              })}
            </View>
          </View>
        ) : null}

        {checkingGenre && loading ? (
          <View style={styles.sectionCheck}>
            <ActivityIndicator size="small" color={palette.pine} />
            <Text style={[styles.emptyText, { color: palette.subtle }]}>正在读取片源分类…</Text>
          </View>
        ) : checkingGenre && partial && shownExistingSources.length > 0 ? (
          <Text style={[styles.emptyText, { color: palette.subtle }]}>部分片源暂未返回分类，可在“全部”中查看</Text>
        ) : null}
        {/* Curated Preset Groups */}
        {filteredGroups.length === 0 && shownExistingSources.length === 0 && !(checkingGenre && loading) ? (
          <View style={styles.emptyBox}>
            <Text style={[styles.emptyText, { color: palette.subtle }]}>{
              isSwitchMode && candidateSources.length === 0 ? `还没有可切换的${sourceNoun}`
                : checkingGenre && partial && !query ? '部分片源暂未返回分类，可在“全部”中查看'
                : videoSwitch && section !== 'all' && !query ? `已添加的片源里还没有${VIDEO_SECTION_LABELS[section]}分类`
                : resolution !== 'all' && !query ? `暂无匹配的 ${resolution} ${sourceNoun}`
                : isSwitchMode || filterTab === 'added' ? `未找到匹配的已添加${sourceNoun}`
                  : `未找到匹配的精选${sourceNoun}`
            }</Text>
            {query || filterTab !== 'all' || section !== 'all' || resolution !== 'all' ? (
              <Pressable
                accessibilityRole="button"
                hitSlop={resolveTouchHitSlop(32)}
                onPress={() => { setQuery(''); setFilterTab('all'); setSection('all'); setResolution('all'); }}
              >
                <Text style={[styles.alternativeLink, { color: palette.pine }]}>查看全部</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
        {filteredGroups.map((group) => (
            <View key={group.categoryId} style={styles.sectionBlock}>
              <Text style={[styles.groupHeading, { color: palette.muted }]}>{group.categoryLabel}</Text>
              <View style={styles.presetList}>
                {group.items.map((preset) => {
                  const shortcut = shortcutsById.get(preset.id);
                  const destination = shortcut ? getSavedShortcutDestination(shortcut, existingByUrl) : null;
                  const matchedExisting = shortcut
                    ? destination?.source
                    : existingByUrl.get(getSourceCatalogKey(preset));
                  const isActive = Boolean(matchedExisting && matchedExisting.id === activeSourceId &&
                    (!destination || destination.categoryId === activeVideoCategoryId));
                  const isBusy = effectiveAddingId === preset.id || effectiveAddingId === shortcut?.sourcePreset.id;
                  const isAdult = preset.adult === true;
                  const addBtnBg = isDark ? palette.pine : isDarkAccent ? COMIC_SLATE : palette.pine;
                  const addBtnTextColor = isDark ? '#081611' : '#FFFFFF';

                  const dedupedTags = (() => {
                    if (isVideo) return [];
                    const resolutionSet = new Set(
                      (preset.videoResolutions ?? []).map((r) => r.trim().toLowerCase())
                    );
                    const protocolNorm = (preset.protocolLabel ?? '').trim().toLowerCase();
                    const seen = new Set<string>();
                    const hasPremium =
                      preset.officialBadge ||
                      preset.bookQuality === 'premium' ||
                      preset.videoQuality === 'premium';
                    const out: string[] = [];
                    for (const rawTag of preset.tags) {
                      const tag = rawTag.trim();
                      if (!tag) continue;
                      const norm = tag.toLowerCase();
                      if (seen.has(norm)) continue;
                      if (preset.officialBadge && tag === '优质官方') continue;
                      if (hasPremium && tag === '优质') continue;
                      if (isAdult && (tag === '18+' || norm === 'adult')) continue;
                      if (resolutionSet.has(norm)) continue;
                      if (protocolNorm && norm === protocolNorm) continue;
                      seen.add(norm);
                      out.push(tag);
                      if (out.length >= 2) break;
                    }
                    return out;
                  })();
                  const scaleSummary = [preset.scaleLabel, preset.dailyUpdateLabel]
                    .filter(Boolean)
                    .join(' · ');

                  return (
                    <View
                      key={preset.id}
                      {...webLiftAttr}
                      style={[
                        styles.presetCard,
                        {
                          backgroundColor: palette.surfaceTranslucent,
                          borderColor: palette.hairline,
                        },
                        glassCardShadow,
                      ]}
                    >
                      <View style={styles.presetTopRow}>
                        <View style={styles.presetCopy}>
                          <Text
                            style={[styles.presetName, { color: palette.ink }]}
                            numberOfLines={2}
                          >
                            {preset.name}
                          </Text>
                        </View>

                        {matchedExisting ? (
                          <Pressable
                            onPress={() => {
                              onSelectSource(matchedExisting.id, destination?.categoryId);
                              onClose();
                            }}
                            disabled={isActive}
                            hitSlop={resolveTouchHitSlop(36)}
                            accessibilityRole="button"
                            accessibilityLabel={
                              isActive
                                ? `${preset.name} 当前使用中`
                                : shortcut ? `进入${preset.name}` : `切换到已添加的 ${preset.name}`
                            }
                            style={({ pressed }) => [
                              styles.actionBtn,
                              isActive
                                ? { backgroundColor: palette.pineSoft }
                                : { backgroundColor: palette.surfaceElevated, borderWidth: 1, borderColor: palette.pineBorder },
                              pressed && !isActive && { opacity: 0.78 },
                            ]}
                          >
                            {isActive ? (
                              <CheckIcon size={12} color={palette.pine} strokeWidth={2.6} />
                            ) : null}
                            <Text
                              style={[
                                styles.actionBtnText,
                                { color: palette.pine },
                              ]}
                            >
                              {isActive
                                ? '当前使用'
                                : shortcut
                                  ? preset.categoryId === 'video_jp_animation' ? '进入日漫' : '进入国漫'
                                  : '切换'}
                            </Text>
                          </Pressable>
                        ) : (
                          <Pressable
                            onPress={() => {
                              if (preset.externalReaderUrl) handleOpenOfficialReader(preset);
                              else void handleAddPreset(preset);
                            }}
                            disabled={isBusyAny}
                            hitSlop={resolveTouchHitSlop(36)}
                            accessibilityRole="button"
                            accessibilityLabel={`${preset.externalReaderUrl ? '我已满 18 岁，打开官方站'
                              : preset.requireAgeConfirmation ? '我已满 18 岁，添加并启用'
                              : shortcut ? '添加并进入' : '添加并启用'} ${preset.name}`}
                            style={({ pressed }) => [
                              styles.actionBtn,
                              { backgroundColor: addBtnBg },
                              isBusyAny && !isBusy && { opacity: 0.5 },
                              pressed && { opacity: 0.82 },
                            ]}
                          >
                            {isBusy ? (
                              <ActivityIndicator size="small" color={addBtnTextColor} />
                            ) : (
                              <>
                                <PlusIcon size={12} color={addBtnTextColor} strokeWidth={2.5} />
                                <Text style={[styles.actionBtnTextAdd, { color: addBtnTextColor }]}>{preset.externalReaderUrl ? '已满 18 岁，打开官网'
                                  : preset.requireAgeConfirmation ? '已满 18 岁，启用'
                                  : shortcut ? '添加并进入' : '添加并启用'}</Text>
                              </>
                            )}
                          </Pressable>
                        )}
                      </View>
                      {scaleSummary ? (
                        <Text
                          style={[styles.presetScaleText, { color: palette.pine }]}
                          numberOfLines={2}
                        >
                          {scaleSummary}
                        </Text>
                      ) : null}
                      <View style={styles.presetMetaRow}>
                        {preset.officialBadge ? (
                          <PremiumSourceBadge variant="official" label="优质官方" />
                        ) : preset.bookQuality === 'premium' || preset.videoQuality === 'premium' ? (
                          <PremiumSourceBadge sparkle={sparkleId &&
                            (preset.id === sparkleId || filterTab === 'book_adult' || filterTab === 'zh_book_sources') ? sparkle : undefined} />
                        ) : preset.videoQuality && !preset.videoResolutions?.length ? (
                          <View style={[styles.tagPill, { backgroundColor: palette.surfaceSubtle }]}>
                            <Text style={[styles.tagPillText, { color: palette.muted }]}>高清</Text>
                          </View>
                        ) : null}
                        {preset.videoResolutions?.length ? (
                          <ResolutionBadge resolutions={preset.videoResolutions} />
                        ) : null}
                        {isAdult ? (
                          <View style={styles.adultPill}>
                            <Text style={styles.adultPillText}>18+</Text>
                          </View>
                        ) : null}
                        <View style={[styles.protocolPill, { backgroundColor: palette.pineSoft }]}>
                          <Text style={[styles.protocolPillText, { color: palette.pine }]} numberOfLines={1}>
                            {preset.protocolLabel}
                          </Text>
                        </View>
                        {dedupedTags.map((tag) => (
                          <View key={tag} style={[styles.tagPill, { backgroundColor: palette.surfaceSubtle }]}>
                            <Text style={[styles.tagPillText, { color: palette.muted }]} numberOfLines={1}>
                              {tag}
                            </Text>
                          </View>
                        ))}
                      </View>
                      <Text style={[styles.presetDesc, { color: palette.muted }]} numberOfLines={2}>
                        {preset.description}
                      </Text>
                      {!isSwitchMode && actionError?.presetId === preset.id ? (
                        <Text accessibilityRole="alert" style={[styles.errorBannerText, { color: errorTextColor, marginTop: 6 }]} numberOfLines={3}>
                          添加失败：{actionError.message}
                        </Text>
                      ) : null}
                    </View>
                  );
                })}
              </View>
            </View>
          ))}
      </View>
    </SheetModal>
  );
}

const styles = StyleSheet.create({
  body: {
    gap: 16,
    paddingBottom: 12,
  },
  marketToolbar: {
    gap: 8,
  },
  batchPillBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    borderRadius: 999,
    minHeight: 34,
    paddingHorizontal: 10,
    backgroundColor: INK_GREEN_SOFT,
    borderWidth: 1,
    borderColor: 'rgba(25, 94, 71, 0.28)',
  },
  batchPillBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: INK_GREEN,
  },
  batchNoticeBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: INK_GREEN_SOFT,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: 'rgba(25, 94, 71, 0.18)',
  },
  batchNoticeText: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: '600',
    color: INK_GREEN,
    lineHeight: 18,
  },
  videoTabs: { flexDirection: 'row', gap: 6 },
  videoTab: {
    flex: 1,
    minWidth: 0,
    minHeight: 38,
    paddingHorizontal: 4,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#F3F0E9',
  },
  videoTabText: { fontSize: 13, fontWeight: '600', color: DAWN_MUTED },
  sectionLabels: { color: DAWN_MUTED, marginTop: 2, fontSize: 12, lineHeight: 17 },
  sectionCheck: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 12 },
  errorBanner: {
    backgroundColor: '#FCECE8',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: 'rgba(200, 75, 49, 0.22)',
  },
  errorBannerText: {
    fontSize: 12.5,
    color: '#9F3721',
    lineHeight: 18,
  },
  errorActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  alternativeLink: {
    color: INK_GREEN,
    fontSize: 13,
    fontWeight: '700',
    paddingVertical: 6,
  },
  sectionBlock: {
    gap: 8,
  },
  groupHeading: {
    fontSize: 13,
    fontWeight: '700',
    color: DAWN_MUTED,
    letterSpacing: 0.3,
  },
  existingList: {
    gap: 8,
  },
  existingCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    backgroundColor: '#FAF8F4',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: CARD_BORDER,
    paddingHorizontal: 12,
    paddingVertical: 12,
  },
  switchOptionCard: {
    minHeight: 52,
  },
  switchStatus: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flexShrink: 0,
  },
  existingInfo: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  existingHeaderBlock: {
    gap: 4,
    minWidth: 0,
  },
  existingBadgesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  existingName: {
    fontSize: 14,
    fontWeight: '700',
    lineHeight: 20,
    color: DAWN_INK,
  },
  existingMeta: {
    fontSize: 12,
    lineHeight: 16,
    color: DAWN_SUBTLE,
  },
  switchBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 999,
    minHeight: 34,
    paddingHorizontal: 12,
    flexShrink: 0,
  },
  switchBtnText: {
    fontSize: 12,
    fontWeight: '700',
  },
  presetList: {
    gap: 10,
  },
  presetCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: CARD_BORDER,
    padding: 14,
    gap: 8,
  },
  presetTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  presetCopy: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  presetName: {
    fontSize: 14.5,
    lineHeight: 20,
    fontWeight: '700',
    color: DAWN_INK,
  },
  presetScaleText: {
    fontSize: 11.5,
    lineHeight: 16,
    fontWeight: '600',
    color: '#2F6F58',
    flexShrink: 1,
  },
  presetMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  adultPill: {
    backgroundColor: ADULT_RED,
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  adultPillText: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  protocolPill: {
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 2,
    backgroundColor: INK_GREEN_SOFT,
  },
  protocolPillText: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
    color: INK_GREEN,
  },
  resolutionBadge: {
    flexShrink: 0,
    borderRadius: 6,
    backgroundColor: '#E8F3ED',
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  resolutionText: { fontSize: 12, lineHeight: 16, fontWeight: '700', color: INK_GREEN },
  tagPill: {
    backgroundColor: '#F5F3EE',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  tagPillText: {
    fontSize: 12,
    lineHeight: 16,
    color: DAWN_MUTED,
    fontWeight: '500',
  },
  presetDesc: {
    fontSize: 12.5,
    color: DAWN_MUTED,
    lineHeight: 18,
  },
  actionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    borderRadius: 999,
    paddingHorizontal: 12,
    minHeight: 36,
    minWidth: 76,
    flexShrink: 0,
  },
  actionBtnTextAdd: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  actionBtnText: {
    fontSize: 12,
    fontWeight: '700',
  },
  emptyBox: {
    paddingVertical: 28,
    alignItems: 'center',
    gap: 8,
  },
  emptyText: {
    fontSize: 13,
    color: DAWN_SUBTLE,
  },
  footerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(25, 94, 71, 0.20)',
    backgroundColor: '#F6FAF8',
    minHeight: 44,
    paddingVertical: 10,
    paddingHorizontal: 16,
  },
  footerBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: INK_GREEN,
  },
});
