import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  ActivityIndicator,
  Animated,
  Easing,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type LayoutChangeEvent,
  type TextStyle,
  type ViewStyle,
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
import {
  getCuratedVideoQuality,
  getCuratedVideoResolutions,
  getVideoSourceAccess,
} from '../../application/videoSourceAccess';
import {
  getChineseAnimationMarketShortcuts,
  getJapaneseAnimationMarketShortcuts,
  getSavedShortcutDestination,
} from '../../application/videoMarketShortcuts';
import { VIDEO_SECTION_LABELS, type VideoSourceSection } from '../../application/videoSourceSections';
import {
  loadStoreSourceSelectionPrefs,
  saveStoreSourceSelectionPrefs,
} from '../../application/storeSourcePrefs';
import {
  getPersistedAddedSourceProbe,
  hasPersistedChannelSpeedSort,
  markChannelSpeedSorted,
  probeAddedSourcesInPool,
  type SourceProbeResult,
} from '../../application/sourceRecommendationEngine';
import type { MacCmsCategory } from '../../infrastructure/video/macCmsClient';
import type { BookSourceConfig } from '../../domain/types';
import {
  CheckIcon,
  PlusIcon,
  SearchIcon,
  SettingsIcon,
  SparkIcon,
} from '../Icons';
import { SheetModal, useReduceMotion } from '../ScreenShell';
import { useAppTheme } from '../useAppTheme';
import { resolveTouchHitSlop } from '../../theme/tokens';
import { HorizontalChipRail } from './HorizontalChipRail';
import { PremiumSourceBadge, usePremiumSourcePulse } from './PremiumSourceBadge';
import {
  SourceMarketFilters,
  type SourceMarketFilter,
  type SourceMarketResolution,
} from './SourceMarketFilters';
import { useVideoSourceSections } from './useVideoSourceSections';
import {
  buildSourceCardSubtitle,
  extractSourceMonogram,
  resolveEffectiveSortProbes,
  resolveSourceLatencyBadge,
  shouldAutoSortSourcesBySpeed,
  shouldShowCompactSearchButton,
  sortSwitchableSources,
  summarizeSourceProbeBatch,
} from './sourceSwitcherLogic';
import {
  AnimatedMonogramBadge,
  AnimatedSpineBar,
  AnimatedSummaryBanner,
  BoltIcon,
  LiveLatencyPill,
  ProbeActionButton,
  StaggerRevealCard,
} from './SourceSwitcherMotion';

const INK_GREEN = '#195E47';
const INK_GREEN_SOFT = '#E8F4EF';
const COMIC_SLATE = '#1C262B';
const ADULT_RED = '#A83227';
const CARD_BORDER = 'rgba(25, 74, 59, 0.09)';
const DAWN_INK = '#1B211E';
const DAWN_MUTED = '#5C6661';
const DAWN_SUBTLE = '#6E7873';
const WEB_NOWRAP_TEXT: TextStyle | null =
  Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as unknown as TextStyle) : null;
const WEB_NO_OUTLINE_STYLE: ViewStyle | null =
  Platform.OS === 'web' ? ({ outlineStyle: 'none' } as unknown as ViewStyle) : null;

type StoreMarketChannel = 'book' | 'comic' | 'video' | 'drama';
type SwitchFilter = 'all' | VideoSourceSection;
const VIDEO_TABS: SwitchFilter[] = ['all', 'vod', 'anime', 'variety', 'live', 'adult'];
const RESOLUTIONS: readonly VideoSourceResolution[] = ['4K', '1080p', '720p'];
const curatedVideoSourceKeys = new Set(
  [...CURATED_VIDEO_SOURCE_PRESETS, ...CURATED_DRAMA_SOURCE_PRESETS].map(getSourceCatalogKey)
);

function ResolutionBadge({
  resolutions,
  accentColor,
  accentSoftBg,
}: {
  resolutions: readonly VideoSourceResolution[];
  accentColor: string;
  accentSoftBg: string;
}) {
  const value = RESOLUTIONS.filter((resolution) => resolutions.includes(resolution)).join(' / ');
  return (
    <View style={[styles.resolutionBadge, { backgroundColor: accentSoftBg }]}>
      <Text style={[styles.resolutionText, { color: accentColor }]} numberOfLines={1}>
        {value}
      </Text>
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
  onPrepareSource?: (sourceId: string) => (() => void) | undefined;
  onSelectSource: (sourceId: string, categoryId?: string | null) => void;
  onAddPreset: (preset: CuratedSourcePreset, categoryId?: string) => void | Promise<void>;
  onAddPresets?: (
    presets: readonly CuratedSourcePreset[],
    onProgress?: (done: number, total: number) => void
  ) => Promise<SourceMarketBatchResult>;
  onDiscover?: () => void;
  /** 顶部一体化双段滑块原地切换模式回调 */
  onModeChange?: (nextMode: 'discover' | 'switch') => void;
  onOpenSourceManager?: () => void;
  addingPresetId?: string | null;
  testID?: string;
}

/**
 * In-store modal sheet for discovering, switching, speed-probing, and one-tap enabling
 * curated book, comic, video, or drama sources without leaving `/store`.
 */
export function SourceMarketSheet(
  props: SourceMarketSheetProps
): React.JSX.Element | null {
  if (!props.visible) return null;
  return <SourceMarketSheetContent {...props} />;
}

const VALID_SWITCH_SECTIONS = new Set<SwitchFilter>(VIDEO_TABS);

function resolveRememberedDiscoverFilter(
  channel: StoreMarketChannel,
  allowedIds: ReadonlySet<string>,
  hasAdded: boolean,
): SourceMarketFilter {
  const saved = loadStoreSourceSelectionPrefs().marketDiscoverFilterByChannel[channel];
  if (!saved || saved === 'all') return 'all';
  if (saved === 'added') return hasAdded ? 'added' : 'all';
  return allowedIds.has(saved)
    ? (saved as SourceMarketFilter)
    : 'all';
}

function resolveRememberedDiscoverResolution(
  channel: StoreMarketChannel,
  allowedResolutions: readonly VideoSourceResolution[],
): SourceMarketResolution {
  if (channel !== 'video' && channel !== 'drama') return 'all';
  const saved = loadStoreSourceSelectionPrefs().marketDiscoverResolutionByChannel[channel];
  if (!saved || saved === 'all') return 'all';
  return allowedResolutions.includes(saved as VideoSourceResolution)
    ? (saved as SourceMarketResolution)
    : 'all';
}

function resolveRememberedSwitchSection(channel: StoreMarketChannel): SwitchFilter {
  if (channel !== 'video') return 'all';
  const saved = loadStoreSourceSelectionPrefs().marketSwitchSection;
  return VALID_SWITCH_SECTIONS.has(saved as SwitchFilter)
    ? (saved as SwitchFilter)
    : 'all';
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
  onPrepareSource,
  onSelectSource,
  onAddPreset,
  onAddPresets,
  onDiscover,
  onModeChange,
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

  const [internalMode, setInternalMode] = useState<'discover' | 'switch'>(mode);
  useEffect(() => {
    setInternalMode(mode);
  }, [mode]);
  const isSwitchMode = internalMode === 'switch';
  const videoSwitch = isVideo && isSwitchMode;
  const videoDiscovery = isVideo && !isSwitchMode;
  const streamDiscovery = isStreamMedia && !isSwitchMode;

  const [query, setQuery] = useState('');
  const [switchSearchOpen, setSwitchSearchOpen] = useState(false);
  const [filterTab, setFilterTab] = useState<SourceMarketFilter>(() => {
    const raw = getCuratedPresetsByMediaKind(activeChannel);
    const ids = new Set<string>(raw.map((p) => p.categoryId));
    if (activeChannel === 'video') {
      ids.add('video_cn_animation');
      ids.add('video_jp_animation');
    }
    const saved = loadStoreSourceSelectionPrefs().marketDiscoverFilterByChannel[activeChannel];
    if (!saved || saved === 'all') return 'all';
    if (saved === 'added') return 'added';
    return ids.has(saved) ? (saved as SourceMarketFilter) : 'all';
  });
  const [resolution, setResolution] = useState<SourceMarketResolution>(() => {
    if (activeChannel !== 'video' && activeChannel !== 'drama') return 'all';
    const raw = getCuratedPresetsByMediaKind(activeChannel);
    const choices = RESOLUTIONS.filter((r) => raw.some((p) => p.videoResolutions?.includes(r)));
    return resolveRememberedDiscoverResolution(activeChannel, choices);
  });
  const [section, setSection] = useState<SwitchFilter>(() =>
    resolveRememberedSwitchSection(activeChannel)
  );
  const [localAddingId, setLocalAddingId] = useState<string | null>(null);
  const [batchProgress, setBatchProgress] = useState<{ done: number; total: number } | null>(null);
  const [batchNotice, setBatchNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<{ message: string; presetId: string } | null>(null);
  const [liveProbesBySourceId, setLiveProbesBySourceId] = useState<Record<string, SourceProbeResult> | null>(null);
  const [probeRevision, setProbeRevision] = useState(0);
  const [isProbingSources, setIsProbingSources] = useState(false);
  const [probeProgressCount, setProbeProgressCount] = useState(0);
  const [probeJustCompleted, setProbeJustCompleted] = useState(false);
  const [selectingSourceId, setSelectingSourceId] = useState<string | null>(null);
  const [searchBarMounted, setSearchBarMounted] = useState(false);

  const resultsScroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const probeAbortRef = useRef<AbortController | null>(null);
  const probeSortBaselineRef = useRef<Record<string, SourceProbeResult>>({});
  const probeCompleteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const selectCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pressedSource = useRef<{ id: string; discard: () => void } | null>(null);
  const switchSearchInputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const reduceMotion = useReduceMotion();
  const useNativeDriver = Platform.OS !== 'web';

  // 顶部双段滑块动画（Web 走 GPU CSS 弹簧，原生走 Animated.spring）
  const [segTrackWidth, setSegTrackWidth] = useState(0);
  const [segReadyAnimateWeb, setSegReadyAnimateWeb] = useState(false);
  const segThumbX = useRef(new Animated.Value(0)).current;
  const segMeasuredRef = useRef(false);
  const activeSegIndex = isSwitchMode ? 0 : 1;
  const segSlotWidth = segTrackWidth > 0 ? segTrackWidth / 2 : 0;

  useEffect(() => {
    if (segSlotWidth <= 0) return;
    const target = activeSegIndex * segSlotWidth;
    if (Platform.OS === 'web') {
      if (!segMeasuredRef.current) {
        segMeasuredRef.current = true;
        const raf = requestAnimationFrame(() => setSegReadyAnimateWeb(true));
        return () => cancelAnimationFrame(raf);
      }
      return;
    }
    segThumbX.stopAnimation();
    if (!segMeasuredRef.current || reduceMotion) {
      segMeasuredRef.current = true;
      segThumbX.setValue(target);
      return;
    }
    const anim = Animated.spring(segThumbX, {
      toValue: target,
      damping: 20,
      stiffness: 320,
      mass: 0.72,
      useNativeDriver,
    });
    anim.start();
    return () => anim.stop();
  }, [activeSegIndex, reduceMotion, segSlotWidth, segThumbX, useNativeDriver]);

  // 选中「发现新源」时星芒图标轻盈微旋弹跳
  const sparkAnim = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (isSwitchMode || reduceMotion) {
      sparkAnim.setValue(0);
      return;
    }
    sparkAnim.stopAnimation();
    sparkAnim.setValue(0);
    const anim = Animated.sequence([
      Animated.spring(sparkAnim, {
        toValue: 1,
        damping: 12,
        stiffness: 360,
        mass: 0.6,
        useNativeDriver,
      }),
      Animated.spring(sparkAnim, {
        toValue: 0,
        damping: 16,
        stiffness: 260,
        mass: 0.7,
        useNativeDriver,
      }),
    ]);
    anim.start();
    return () => anim.stop();
  }, [isSwitchMode, reduceMotion, sparkAnim, useNativeDriver]);
  const sparkRotate = sparkAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '22deg'],
  });
  const sparkScale = sparkAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 1.18],
  });

  // 内容区左右切页微位移渐入动效
  const bodySlideX = useRef(new Animated.Value(0)).current;
  const bodyOpacity = useRef(new Animated.Value(1)).current;
  const prevModeRef = useRef(internalMode);

  useEffect(() => {
    if (prevModeRef.current === internalMode) return;
    const movingToDiscover = internalMode === 'discover';
    prevModeRef.current = internalMode;
    if (reduceMotion) {
      bodySlideX.setValue(0);
      bodyOpacity.setValue(1);
      return;
    }
    bodySlideX.stopAnimation();
    bodyOpacity.stopAnimation();
    bodySlideX.setValue(movingToDiscover ? 18 : -18);
    bodyOpacity.setValue(0.32);
    const anim = Animated.parallel([
      Animated.spring(bodySlideX, {
        toValue: 0,
        damping: 24,
        stiffness: 310,
        mass: 0.72,
        useNativeDriver,
      }),
      Animated.timing(bodyOpacity, {
        toValue: 1,
        duration: 200,
        easing: Easing.out(Easing.cubic),
        useNativeDriver,
      }),
    ]);
    anim.start();
    return () => anim.stop();
  }, [bodyOpacity, bodySlideX, internalMode, reduceMotion, useNativeDriver]);

  // 可折叠紧凑搜索栏：展开弹性滑入 + 收起平滑淡出后再卸载
  const searchBarAnim = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    searchBarAnim.stopAnimation();
    if (switchSearchOpen) {
      setSearchBarMounted(true);
      if (reduceMotion) {
        searchBarAnim.setValue(1);
        return;
      }
      Animated.spring(searchBarAnim, {
        toValue: 1,
        damping: 22,
        stiffness: 310,
        mass: 0.72,
        useNativeDriver,
      }).start();
      return;
    }
    if (!searchBarMounted) return;
    if (reduceMotion) {
      searchBarAnim.setValue(0);
      setSearchBarMounted(false);
      return;
    }
    Animated.timing(searchBarAnim, {
      toValue: 0,
      duration: 150,
      easing: Easing.in(Easing.cubic),
      useNativeDriver,
    }).start(({ finished }) => {
      if (finished) setSearchBarMounted(false);
    });
  }, [reduceMotion, searchBarAnim, searchBarMounted, switchSearchOpen, useNativeDriver]);

  // 搜索放大镜开关微旋回弹
  const searchIconRotate = searchBarAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '-14deg'],
  });
  const searchIconScale = searchBarAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 1.08],
  });

  const switchModeTo = useCallback(
    (nextMode: 'switch' | 'discover') => {
      if (nextMode === internalMode) return;
      setInternalMode(nextMode);
      setQuery('');
      setSwitchSearchOpen(false);
      if (onModeChange) {
        onModeChange(nextMode);
      } else if (nextMode === 'discover' && onDiscover) {
        onDiscover();
      }
    },
    [internalMode, onDiscover, onModeChange]
  );

  const channelExistingSources = useMemo(
    () =>
      existingSources.filter(
        (src) =>
          src.enabled &&
          resolveSourceMediaKind(src) === activeChannel &&
          !isUnavailableCuratedSource(src) &&
          (!isStreamMedia || getVideoSourceAccess(src).canBrowse)
      ),
    [existingSources, activeChannel, isStreamMedia]
  );

  const existingByUrl = useMemo(() => {
    const map = new Map<string, BookSourceConfig>();
    for (const src of channelExistingSources) {
      map.set(getSourceCatalogKey(src), src);
    }
    return map;
  }, [channelExistingSources]);

  const comicQuickStart = useMemo(() => (isComic ? getComicQuickStartPresets() : []), [isComic]);
  const rawPresets = useMemo(() => getCuratedPresetsByMediaKind(activeChannel), [activeChannel]);
  const animationShortcuts = useMemo(
    () =>
      videoDiscovery
        ? [
            ...getChineseAnimationMarketShortcuts(rawPresets),
            ...getJapaneseAnimationMarketShortcuts(rawPresets),
          ]
        : [],
    [rawPresets, videoDiscovery]
  );
  const animationPresets = useMemo(
    () => animationShortcuts.map((item) => item.displayPreset),
    [animationShortcuts]
  );
  const shortcutsById = useMemo(
    () => new Map(animationShortcuts.map((item) => [item.displayPreset.id, item])),
    [animationShortcuts]
  );
  const groups = useMemo(
    () => groupCuratedPresets([...rawPresets, ...animationPresets]),
    [rawPresets, animationPresets]
  );
  const presetsByUrl = useMemo(
    () => new Map(rawPresets.map((preset) => [getSourceCatalogKey(preset), preset])),
    [rawPresets]
  );
  const resolutionChoices = useMemo(
    () =>
      RESOLUTIONS.filter((item) =>
        [...rawPresets, ...animationPresets].some((preset) =>
          preset.videoResolutions?.includes(item)
        )
      ),
    [rawPresets, animationPresets]
  );

  const discoverCategoryIds = useMemo(() => {
    const ids = new Set<string>(groups.map((g) => g.categoryId));
    if (isVideo) {
      ids.add('video_cn_animation');
      ids.add('video_jp_animation');
    }
    return ids;
  }, [groups, isVideo]);

  const updateFilterTab = useCallback(
    (nextFilter: SourceMarketFilter) => {
      setFilterTab(nextFilter);
      saveStoreSourceSelectionPrefs({
        marketDiscoverFilterByChannel: { [activeChannel]: nextFilter },
      });
    },
    [activeChannel]
  );

  const updateResolution = useCallback(
    (nextRes: SourceMarketResolution) => {
      setResolution(nextRes);
      saveStoreSourceSelectionPrefs({
        marketDiscoverResolutionByChannel: { [activeChannel]: nextRes },
      });
    },
    [activeChannel]
  );

  const updateSwitchSection = useCallback(
    (nextSection: SwitchFilter) => {
      setSection(nextSection);
      if (isVideo) {
        saveStoreSourceSelectionPrefs({ marketSwitchSection: nextSection });
      }
    },
    [isVideo]
  );

  useEffect(() => {
    setFilterTab(
      resolveRememberedDiscoverFilter(
        activeChannel,
        discoverCategoryIds,
        channelExistingSources.length > 0
      )
    );
    setResolution(resolveRememberedDiscoverResolution(activeChannel, resolutionChoices));
    setSection(resolveRememberedSwitchSection(activeChannel));
    setQuery('');
    setSwitchSearchOpen(false);
    setActionError(null);
    setBatchNotice(null);
    setLiveProbesBySourceId(null);
    probeSortBaselineRef.current = {};
  }, [activeChannel, discoverCategoryIds, channelExistingSources.length, resolutionChoices]);

  useEffect(() => {
    if (visible && !isSwitchMode && initialFilter) {
      updateFilterTab(initialFilter);
      updateResolution('all');
      setQuery('');
    }
  }, [initialFilter, isSwitchMode, visible, updateFilterTab, updateResolution]);

  useEffect(() => {
    if (!visible) {
      probeAbortRef.current?.abort();
      probeAbortRef.current = null;
      if (probeCompleteTimerRef.current) clearTimeout(probeCompleteTimerRef.current);
      if (selectCloseTimerRef.current) clearTimeout(selectCloseTimerRef.current);
      setIsProbingSources(false);
      setProbeProgressCount(0);
      setProbeJustCompleted(false);
      setSelectingSourceId(null);
      setActionError(null);
      setBatchNotice(null);
      setSwitchSearchOpen(false);
      setSearchBarMounted(false);
      setQuery('');
    }
  }, [visible]);

  useEffect(() => {
    return () => {
      probeAbortRef.current?.abort();
      if (probeCompleteTimerRef.current) clearTimeout(probeCompleteTimerRef.current);
      if (selectCloseTimerRef.current) clearTimeout(selectCloseTimerRef.current);
      pressedSource.current?.discard();
    };
  }, []);

  useEffect(() => {
    resultsScroll.current?.scrollTo({ y: 0, animated: false });
    setBatchNotice(null);
  }, [query, filterTab, resolution, section, activeChannel, internalMode]);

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

  // 同步从持久化缓存读取最近一次测速结果（关闭重开/切源/切频道/冷启动首帧即有序，零闪烁回退默认排序）
  const persistedProbesBySourceId = useMemo(() => {
    const cachedMap: Record<string, SourceProbeResult> = {};
    for (const src of candidateSources) {
      const matched = presetsByUrl.get(getSourceCatalogKey(src));
      const hit = getPersistedAddedSourceProbe(src, matched);
      if (hit) cachedMap[src.id] = hit;
    }
    return cachedMap;
    // probeRevision 确保测速完成刷新持久化快照
  }, [candidateSources, presetsByUrl, probeRevision]);

  const probesBySourceId = liveProbesBySourceId ?? persistedProbesBySourceId;
  const channelHasSpeedHistory = useMemo(
    () =>
      shouldAutoSortSourcesBySpeed(
        probesBySourceId,
        hasPersistedChannelSpeedSort(activeChannel)
      ),
    [activeChannel, probesBySourceId, probeRevision]
  );
  const hasProbedAnySource = useMemo(
    () => Object.keys(probesBySourceId).length > 0,
    [probesBySourceId]
  );

  const checkingGenre = videoSwitch && (section === 'anime' || section === 'variety');
  const { sections, loading, partial } = useVideoSourceSections(
    visible && videoSwitch,
    candidateSources,
    videoCategories,
    checkingGenre || section === 'vod'
  );
  const hasAdult =
    videoSwitch &&
    [...sections.values()].some((targets) => targets.some((entry) => entry.section === 'adult'));

  const filteredExistingSources = candidateSources.filter((source) => {
    if (isUnavailableCuratedSource(source)) return false;
    const sourceKey = getSourceCatalogKey(source);
    const preset = presetsByUrl.get(sourceKey);
    if (
      streamDiscovery &&
      resolution !== 'all' &&
      !getCuratedVideoResolutions(source)?.includes(resolution)
    ) {
      return false;
    }
    if (!isSwitchMode && filterTab !== 'added') {
      return (
        filterTab === 'all' &&
        !normalizedQuery &&
        source.id === activeSourceId &&
        !preset &&
        !(isStreamMedia && curatedVideoSourceKeys.has(sourceKey))
      );
    }
    const targets = sections.get(source.id);
    if (videoSwitch && section !== 'all' && !targets?.some((target) => target.section === section)) {
      return false;
    }
    const tags =
      targets?.map((target) => [VIDEO_SECTION_LABELS[target.section], target.label].join(' ')).join(' ') ??
      '';
    const resolutions = isStreamMedia ? getCuratedVideoResolutions(source)?.join(' ') ?? '' : '';
    const searchable = `${getSourceDisplayName(source)} ${source.name} ${source.catalogUrl} ${tags} ${resolutions}`
      .normalize('NFKC')
      .toLowerCase();
    return (
      queryTerms.every((term) => searchable.includes(term)) ||
      (!isSwitchMode && Boolean(preset && matchesCuratedSourceQuery(preset, query)))
    );
  });

  const effectiveSortProbes = resolveEffectiveSortProbes({
    isProbing: isProbingSources,
    liveProbes: probesBySourceId,
    baselineProbes: probeSortBaselineRef.current,
  });
  const preferFastestOrder = shouldAutoSortSourcesBySpeed(
    effectiveSortProbes,
    channelHasSpeedHistory && !isProbingSources
  );

  const shownExistingSources =
    isSwitchMode || filterTab === 'added'
      ? sortSwitchableSources(
          filteredExistingSources,
          activeSourceId,
          effectiveSortProbes,
          preferFastestOrder
        )
      : filteredExistingSources;

  const probeSummary = useMemo(
    () =>
      summarizeSourceProbeBatch(
        shownExistingSources,
        getSourceDisplayName,
        activeSourceId,
        probesBySourceId
      ),
    [shownExistingSources, activeSourceId, probesBySourceId]
  );

  const handleRunSpeedProbe = useCallback(async () => {
    if (isProbingSources || candidateSources.length === 0) return;
    probeAbortRef.current?.abort();
    if (probeCompleteTimerRef.current) clearTimeout(probeCompleteTimerRef.current);
    const controller = new AbortController();
    probeAbortRef.current = controller;
    // 保留上一轮测速基线：重新测速期间不瞬间弹回默认排序，完成后再平滑切为最新速度排名
    probeSortBaselineRef.current = { ...probesBySourceId };
    setIsProbingSources(true);
    setProbeJustCompleted(false);
    setProbeProgressCount(0);
    setLiveProbesBySourceId({});

    try {
      await probeAddedSourcesInPool(
        candidateSources,
        activeChannel,
        (src) => presetsByUrl.get(getSourceCatalogKey(src)),
        {
          signal: controller.signal,
          forceRefresh: true,
          concurrency: Platform.OS === 'web' ? 4 : 6,
          timeoutMs: 5000,
          onItemResult: (src, result, completedCount) => {
            setProbeProgressCount(completedCount);
            setLiveProbesBySourceId((prev) => ({ ...(prev ?? {}), [src.id]: result }));
          },
        }
      );
    } finally {
      if (probeAbortRef.current === controller) {
        probeAbortRef.current = null;
        probeSortBaselineRef.current = {};
        if (!controller.signal.aborted) {
          markChannelSpeedSorted(activeChannel, true);
        }
        setIsProbingSources(false);
        setLiveProbesBySourceId(null);
        setProbeRevision((n) => n + 1);
        if (!controller.signal.aborted) {
          resultsScroll.current?.scrollTo({ y: 0, animated: !reduceMotion });
          setProbeJustCompleted(true);
          probeCompleteTimerRef.current = setTimeout(() => {
            setProbeJustCompleted(false);
          }, 950);
        }
      }
    }
  }, [activeChannel, candidateSources, isProbingSources, presetsByUrl, probesBySourceId, reduceMotion]);

  // 源数新增时顶部计数徽标轻弹确认
  const countPopAnim = useRef(new Animated.Value(1)).current;
  const prevSourceCountRef = useRef(candidateSources.length);
  useEffect(() => {
    const grew = candidateSources.length > prevSourceCountRef.current;
    prevSourceCountRef.current = candidateSources.length;
    if (!grew || reduceMotion) return;
    countPopAnim.stopAnimation();
    countPopAnim.setValue(1.26);
    Animated.spring(countPopAnim, {
      toValue: 1,
      damping: 12,
      stiffness: 340,
      mass: 0.6,
      useNativeDriver,
    }).start();
  }, [candidateSources.length, countPopAnim, reduceMotion, useNativeDriver]);

  const startSourcePress = (id: string) => {
    pressedSource.current?.discard();
    const discard = onPrepareSource?.(id);
    pressedSource.current = discard ? { id, discard } : null;
  };

  const endSourcePress = (id: string) => {
    const pending = pressedSource.current;
    if (pending?.id !== id) return;
    // Pressable 在确认点击之前也会触发 onPressOut。把清理留给真正滑走的手势。
    setTimeout(() => {
      if (pressedSource.current !== pending) return;
      pressedSource.current = null;
      pending.discard();
    }, 80);
  };

  // 立即切源，确认反馈与请求并行，尽快让出内容区。
  const handleSelectWithFeedback = useCallback(
    (sourceId: string, categoryId?: string | null) => {
      if (selectingSourceId) return;
      if (pressedSource.current?.id !== sourceId || categoryId) pressedSource.current?.discard();
      pressedSource.current = null;
      onSelectSource(sourceId, categoryId);
      if (reduceMotion) {
        onClose();
        return;
      }
      setSelectingSourceId(sourceId);
      if (selectCloseTimerRef.current) clearTimeout(selectCloseTimerRef.current);
      selectCloseTimerRef.current = setTimeout(() => {
        setSelectingSourceId(null);
        onClose();
      }, 80);
    },
    [onClose, onSelectSource, reduceMotion, selectingSourceId]
  );

  const filteredGroups = useMemo(() => {
    if (isSwitchMode || filterTab === 'added') return [];
    const presets =
      filterTab === 'video_cn_animation' || filterTab === 'video_jp_animation'
        ? [...rawPresets, ...animationPresets]
        : rawPresets;
    const matched = presets.filter(
      (preset) =>
        (filterTab === 'all' || preset.categoryId === filterTab) &&
        (!streamDiscovery ||
          resolution === 'all' ||
          preset.videoResolutions?.includes(resolution)) &&
        matchesCuratedSourceQuery(preset, query)
    );
    return groupCuratedPresets(matched);
  }, [rawPresets, animationPresets, filterTab, resolution, query, isSwitchMode, streamDiscovery]);

  const firstPremiumId = filteredGroups
    .flatMap((group) => group.items)
    .find((preset) => preset.bookQuality === 'premium' || preset.videoQuality === 'premium')?.id;
  const { sparkle, sparkleId } = usePremiumSourcePulse(
    firstPremiumId,
    visible && !isSwitchMode && (activeChannel === 'book' || isStreamMedia),
    reduceMotion,
    `${activeChannel}:${filterTab}`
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
        if (
          targetPreset.requireAgeConfirmation ||
          targetPreset.adapterStatus !== 'ready' ||
          isUnavailableCuratedSource(targetPreset)
        ) {
          continue;
        }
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
    ? shortcutsById.get(actionError.presetId)?.displayPreset ??
      rawPresets.find((preset) => preset.id === actionError.presetId)
    : undefined;
  const alternative =
    failedPreset && !failedPreset.adult
      ? comicQuickStart.find(
          (preset) =>
            preset.id !== failedPreset.id &&
            (activeSourceId == null ||
              existingByUrl.get(getSourceCatalogKey(preset))?.id !== activeSourceId)
        )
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
      ]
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

  // 四频道主题色（短剧使用朝霞珊瑚色，图书/漫画/影视使用晴语松绿）
  const accentColor = isDrama ? (isDark ? '#FF8A5C' : '#D95D39') : palette.pine;
  const accentSoftBg = isDrama
    ? isDark
      ? 'rgba(255, 138, 92, 0.14)'
      : '#FDF0EB'
    : palette.pineSoft;
  const accentBorderColor = isDrama
    ? isDark
      ? 'rgba(255, 138, 92, 0.34)'
      : 'rgba(217, 93, 57, 0.28)'
    : palette.pineBorder;
  const solidTextColor = isDark ? '#081611' : '#FFFFFF';

  const webLiftAttr =
    Platform.OS === 'web' ? ({ dataSet: { cardLift: '1' } } as Record<string, unknown>) : {};
  const glassCardShadow =
    Platform.OS === 'web'
      ? ({
          boxShadow: isDark
            ? `0 10px 24px rgba(0, 0, 0, 0.34), inset 0 1px 0 ${palette.specularRim}`
            : `0 4px 14px rgba(24, 38, 32, 0.045), inset 0 1px 0 ${palette.specularRim}`,
        } as unknown as ViewStyle)
      : null;
  const activeCardShadow =
    Platform.OS === 'web'
      ? ({
          boxShadow: isDark
            ? `0 8px 22px rgba(0, 0, 0, 0.36), inset 0 1px 0 ${palette.specularRim}`
            : isDrama
              ? '0 6px 18px rgba(217, 93, 57, 0.10), inset 0 1px 0 rgba(255, 255, 255, 0.85)'
              : '0 6px 18px rgba(25, 94, 71, 0.09), inset 0 1px 0 rgba(255, 255, 255, 0.85)',
        } as unknown as ViewStyle)
      : null;
  const primaryCtaShadow =
    Platform.OS === 'web'
      ? ({
          boxShadow: isDark
            ? '0 8px 20px rgba(0, 0, 0, 0.38)'
            : isDrama
              ? '0 8px 18px rgba(217, 93, 57, 0.24)'
              : '0 8px 18px rgba(25, 94, 71, 0.22)',
        } as unknown as ViewStyle)
      : {
          shadowColor: isDrama ? '#D95D39' : '#195E47',
          shadowOpacity: 0.2,
          shadowRadius: 10,
          shadowOffset: { width: 0, height: 4 },
          elevation: 3,
        };

  const errorBg = isDark ? 'rgba(220, 76, 62, 0.16)' : '#FCECE8';
  const errorBorder = isDark ? 'rgba(255, 118, 102, 0.32)' : 'rgba(200, 75, 49, 0.22)';
  const errorTextColor = isDark ? '#FF9A8B' : '#9F3721';

  const showHeaderSearchBtn = isSwitchMode && shouldShowCompactSearchButton(candidateSources.length);

  // 顶部一体化双段冰透滑块 + 按需搜索按钮
  const integratedHeader = (
    <View style={styles.fusionHeaderRow}>
      <View
        testID="source-switcher-segmented"
        accessibilityRole="tablist"
        accessibilityLabel={`${sourceNoun}切换与发现`}
        style={[
          styles.segTrack,
          {
            backgroundColor: isDark ? 'rgba(255, 255, 255, 0.075)' : '#ECE6DC',
            borderColor: palette.hairline,
          },
        ]}
      >
        <View
          style={styles.segInner}
          onLayout={(e: LayoutChangeEvent) => {
            const w = e.nativeEvent.layout.width;
            if (w > 0 && Math.abs(w - segTrackWidth) > 0.5) {
              setSegTrackWidth(w);
            }
          }}
        >
          {segSlotWidth > 0 ? (
            Platform.OS === 'web' ? (
              <View
                pointerEvents="none"
                style={[
                  styles.segThumb,
                  {
                    width: segSlotWidth,
                    backgroundColor: isDark ? 'rgba(255, 255, 255, 0.14)' : '#FFFFFF',
                    borderColor: isDark ? 'rgba(255, 255, 255, 0.16)' : palette.specularRim,
                    transform: [{ translateX: activeSegIndex * segSlotWidth }],
                  },
                  segReadyAnimateWeb && !reduceMotion
                    ? ({
                        transition:
                          'transform 340ms cubic-bezier(0.22, 1.28, 0.36, 1), background-color 200ms ease',
                        willChange: 'transform',
                      } as unknown as ViewStyle)
                    : null,
                ]}
              />
            ) : (
              <Animated.View
                pointerEvents="none"
                style={[
                  styles.segThumb,
                  {
                    width: segSlotWidth,
                    backgroundColor: isDark ? 'rgba(255, 255, 255, 0.14)' : '#FFFFFF',
                    borderColor: isDark ? 'rgba(255, 255, 255, 0.16)' : palette.specularRim,
                    transform: [{ translateX: segThumbX }],
                  },
                ]}
              />
            )
          ) : null}

          <Pressable
            testID="source-switcher-tab-added"
            accessibilityRole="tab"
            aria-selected={isSwitchMode}
            accessibilityLabel={`已添${sourceNoun}，共 ${candidateSources.length} 个`}
            onPress={() => switchModeTo('switch')}
            hitSlop={resolveTouchHitSlop(34)}
            style={({ pressed }) => [
              styles.segBtn,
              isSwitchMode &&
                segSlotWidth <= 0 && {
                  backgroundColor: isDark ? 'rgba(255, 255, 255, 0.14)' : '#FFFFFF',
                },
              pressed && { opacity: 0.78 },
            ]}
          >
            <Text
              numberOfLines={1}
              style={[
                styles.segBtnText,
                { color: isSwitchMode ? accentColor : palette.muted },
                isSwitchMode && styles.segBtnTextActive,
              ]}
            >
              {`已添${sourceNoun}`}
            </Text>
            <Animated.View
              style={[
                styles.segCountBadge,
                {
                  backgroundColor: isSwitchMode
                    ? accentSoftBg
                    : isDark
                      ? 'rgba(255, 255, 255, 0.08)'
                      : 'rgba(24, 36, 30, 0.07)',
                  transform: [{ scale: countPopAnim }],
                },
              ]}
            >
              <Text
                style={[
                  styles.segCountText,
                  { color: isSwitchMode ? accentColor : palette.muted },
                ]}
              >
                {candidateSources.length}
              </Text>
            </Animated.View>
          </Pressable>

          <Pressable
            testID="source-switcher-tab-discover"
            accessibilityRole="tab"
            aria-selected={!isSwitchMode}
            accessibilityLabel={`发现新${sourceNoun}`}
            onPress={() => switchModeTo('discover')}
            hitSlop={resolveTouchHitSlop(34)}
            style={({ pressed }) => [
              styles.segBtn,
              !isSwitchMode &&
                segSlotWidth <= 0 && {
                  backgroundColor: isDark ? 'rgba(255, 255, 255, 0.14)' : '#FFFFFF',
                },
              pressed && { opacity: 0.78 },
            ]}
          >
            <Animated.View
              style={{
                transform: [{ rotate: sparkRotate }, { scale: sparkScale }],
              }}
            >
              <SparkIcon
                size={12.5}
                color={!isSwitchMode ? accentColor : palette.muted}
                strokeWidth={2}
              />
            </Animated.View>
            <Text
              numberOfLines={1}
              style={[
                styles.segBtnText,
                { color: !isSwitchMode ? accentColor : palette.muted },
                !isSwitchMode && styles.segBtnTextActive,
              ]}
            >
              发现新源
            </Text>
          </Pressable>
        </View>
      </View>

      {showHeaderSearchBtn ? (
        <Pressable
          testID="source-switcher-search-toggle"
          onPress={() => {
            setSwitchSearchOpen((prev) => {
              const next = !prev;
              if (!next) setQuery('');
              else setTimeout(() => switchSearchInputRef.current?.focus(), 60);
              return next;
            });
          }}
          hitSlop={resolveTouchHitSlop(36)}
          accessibilityRole="button"
          aria-expanded={switchSearchOpen}
          accessibilityLabel={switchSearchOpen ? '收起搜索栏' : `搜索已添${sourceNoun}`}
          style={({ pressed }) => [
            styles.headerIconCircle,
            {
              backgroundColor: switchSearchOpen
                ? accentSoftBg
                : isDark
                  ? 'rgba(255, 255, 255, 0.10)'
                  : 'rgba(24, 36, 30, 0.06)',
              borderColor: switchSearchOpen
                ? accentBorderColor
                : isDark
                  ? palette.hairline
                  : 'rgba(24, 52, 40, 0.08)',
            },
            pressed && { opacity: 0.75, transform: [{ scale: 0.92 }] },
          ]}
        >
          <Animated.View
            style={{
              transform: [{ rotate: searchIconRotate }, { scale: searchIconScale }],
            }}
          >
            <SearchIcon
              size={15}
              color={switchSearchOpen ? accentColor : isDark ? palette.ink : '#3D4742'}
              strokeWidth={2}
            />
          </Animated.View>
        </Pressable>
      ) : null}
    </View>
  );

  // 底部零重复双动作栏（切换态：带进度流光的一键测速优选 + 管理源；发现态：管理全部源/自定义源）
  const switchFooter = (
    <View style={styles.fusionFooterRow}>
      <ProbeActionButton
        probing={isProbingSources}
        justCompleted={probeJustCompleted}
        hasRunOnce={channelHasSpeedHistory}
        probedCount={probeProgressCount}
        totalCount={candidateSources.length}
        disabled={candidateSources.length === 0}
        accentColor={accentColor}
        solidTextColor={solidTextColor}
        shadowStyle={primaryCtaShadow}
        reduceMotion={reduceMotion}
        accessibilityLabel={
          isProbingSources ? '正在实测线路速度' : `一键测速优选${sourceNoun}`
        }
        onPress={() => void handleRunSpeedProbe()}
      />

      {onOpenSourceManager ? (
        <Pressable
          testID="source-switcher-manage-btn"
          onPress={() => {
            onClose();
            onOpenSourceManager();
          }}
          accessibilityRole="button"
          accessibilityLabel={`管理全部${sourceNoun}`}
          style={({ pressed }) => [
            styles.secondaryManageBtn,
            {
              backgroundColor: isDark ? 'rgba(255, 255, 255, 0.06)' : palette.surfaceTranslucent,
              borderColor: palette.hairline,
            },
            pressed && { opacity: 0.78, transform: [{ scale: 0.97 }] },
          ]}
        >
          <SettingsIcon size={14} color={palette.ink} strokeWidth={1.9} />
          <Text numberOfLines={1} style={[styles.secondaryManageText, { color: palette.ink }]}>
            管理源
          </Text>
        </Pressable>
      ) : null}
    </View>
  );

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
          backgroundColor: accentSoftBg,
          borderColor: accentBorderColor,
        },
        pressed && { opacity: 0.78, transform: [{ scale: 0.98 }] },
      ]}
    >
      <SettingsIcon size={15} color={accentColor} strokeWidth={1.9} />
      <Text style={[styles.footerBtnText, { color: accentColor }]}>
        {`管理全部${sourceNoun} / 添加自定义源`}
      </Text>
    </Pressable>
  ) : undefined;

  const showProbeSummaryBar =
    !isProbingSources && hasProbedAnySource && probeSummary.total > 0;

  // 工具栏：切换态仅展示影视子分类胶囊、按需平滑折叠搜索框和弹性测速汇总条；发现态展示完整筛选器
  const switchToolbar =
    videoSwitch ||
    (showHeaderSearchBtn && searchBarMounted) ||
    showProbeSummaryBar ? (
      <View style={styles.marketToolbar}>
        {videoSwitch ? (
          <HorizontalChipRail
            activeKey={section}
            accessibilityRole="tablist"
            accessibilityLabel="片源分类"
            contentContainerStyle={styles.videoTabsScroll}
          >
            {(registerLayout) =>
              VIDEO_TABS.map((key) => {
                if (key === 'adult' && !hasAdult) return null;
                const selected = section === key;
                const label = key === 'all' ? '全部' : VIDEO_SECTION_LABELS[key];
                return (
                  <Pressable
                    key={key}
                    accessibilityRole="tab"
                    accessibilityLabel={label}
                    aria-selected={selected}
                    hitSlop={resolveTouchHitSlop(34)}
                    onLayout={(event) => registerLayout(key, event.nativeEvent.layout)}
                    onPress={() => updateSwitchSection(key)}
                    style={({ pressed }) => [
                      styles.videoPillTab,
                      WEB_NO_OUTLINE_STYLE,
                      {
                        backgroundColor: selected
                          ? accentColor
                          : isDark
                            ? 'rgba(255, 255, 255, 0.06)'
                            : palette.surfaceSubtle,
                        borderColor: selected ? accentColor : palette.hairline,
                      },
                      pressed && { opacity: 0.78, transform: [{ scale: 0.95 }] },
                    ]}
                  >
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.videoPillTabText,
                        WEB_NOWRAP_TEXT,
                        { color: selected ? solidTextColor : palette.muted },
                        selected && { fontWeight: '700' },
                      ]}
                    >
                      {label}
                    </Text>
                  </Pressable>
                );
              })
            }
          </HorizontalChipRail>
        ) : null}

        {showHeaderSearchBtn && searchBarMounted ? (
          <Animated.View
            {...(Platform.OS === 'web' ? ({ dataSet: { searchShell: '1' } } as object) : null)}
            style={[
              styles.compactSearchBox,
              {
                backgroundColor: isDark ? 'rgba(255, 255, 255, 0.065)' : palette.surfaceSubtle,
                borderColor: palette.hairline,
                opacity: searchBarAnim,
                transform: [
                  {
                    translateY: searchBarAnim.interpolate({
                      inputRange: [0, 1],
                      outputRange: [-7, 0],
                    }),
                  },
                  {
                    scale: searchBarAnim.interpolate({
                      inputRange: [0, 1],
                      outputRange: [0.97, 1],
                    }),
                  },
                ],
              },
            ]}
          >
            <SearchIcon size={15} color={palette.muted} strokeWidth={2} />
            <TextInput
              ref={switchSearchInputRef}
              value={query}
              onChangeText={setQuery}
              accessibilityLabel={`过滤已添${sourceNoun}`}
              placeholder={`过滤 ${candidateSources.length} 个已添${sourceNoun}名或画质…`}
              placeholderTextColor={palette.subtle}
              returnKeyType="search"
              autoCapitalize="none"
              autoCorrect={false}
              style={[styles.compactSearchInput, { color: palette.ink }]}
            />
            {query ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="清空搜索"
                onPress={() => setQuery('')}
                hitSlop={resolveTouchHitSlop(32)}
              >
                <Text style={[styles.compactClearText, { color: accentColor }]}>清空</Text>
              </Pressable>
            ) : null}
          </Animated.View>
        ) : null}

        {showProbeSummaryBar ? (
          <AnimatedSummaryBanner
            reduceMotion={reduceMotion}
            style={[
              styles.probeSummaryBar,
              {
                backgroundColor: accentSoftBg,
                borderColor: accentBorderColor,
              },
            ]}
          >
            <View style={styles.probeSummaryLeft}>
              <BoltIcon size={12} color={accentColor} />
              <Text
                numberOfLines={1}
                style={[styles.probeSummaryText, { color: accentColor }]}
              >
                {probeSummary.fastestSourceName && probeSummary.fastestLatencyMs != null
                  ? `可用 ${probeSummary.onlineCount}/${probeSummary.total} · 最快 ${probeSummary.fastestSourceName}`
                  : `已实测 ${probeSummary.total} 条线路，暂无可用响应`}
              </Text>
              {probeSummary.fastestLatencyMs != null ? (
                <Text
                  numberOfLines={1}
                  style={[
                    styles.probeSummaryMs,
                    { color: accentColor },
                    Platform.OS === 'web'
                      ? ({ fontVariantNumeric: 'tabular-nums' } as unknown as ViewStyle)
                      : null,
                  ]}
                >
                  {`${probeSummary.fastestLatencyMs}ms`}
                </Text>
              ) : null}
            </View>
            {probeSummary.canSwitchToFaster && probeSummary.fastestSourceId ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`切换到实测最快的 ${probeSummary.fastestSourceName}`}
                hitSlop={resolveTouchHitSlop(32)}
                onPress={() => handleSelectWithFeedback(probeSummary.fastestSourceId!)}
                style={({ pressed }) => [
                  styles.probeQuickSwitchPill,
                  { backgroundColor: accentColor },
                  pressed && { opacity: 0.82, transform: [{ scale: 0.94 }] },
                ]}
              >
                <Text style={[styles.probeQuickSwitchText, { color: solidTextColor }]}>
                  切最快
                </Text>
              </Pressable>
            ) : probeSummary.onlineCount > 0 ? (
              <View
                style={[
                  styles.probeSortedTag,
                  {
                    backgroundColor: isDark
                      ? 'rgba(255, 255, 255, 0.08)'
                      : 'rgba(255, 255, 255, 0.65)',
                    borderColor: accentBorderColor,
                  },
                ]}
              >
                <Text style={[styles.probeSortedTagText, { color: accentColor }]}>
                  已按速排序
                </Text>
              </View>
            ) : null}
          </AnimatedSummaryBanner>
        ) : null}
      </View>
    ) : undefined;

  const discoverToolbar = (
    <View style={styles.marketToolbar}>
      <SourceMarketFilters
        query={query}
        onChangeQuery={setQuery}
        searchLabel={streamDiscovery ? `搜索${sourceNoun}名或画质` : `搜索精选${sourceNoun}`}
        filter={filterTab}
        onChangeFilter={updateFilterTab}
        groups={groups}
        addedCount={channelExistingSources.length}
        showCounts={!isComic && !isStreamMedia}
        showCategories
        accentColor={accentColor}
        accentSoftBg={accentSoftBg}
        accentBorderColor={accentBorderColor}
        trailingAction={
          filterTab !== 'added' && onAddPresets && pendingCategoryPresets.length > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`一键加入${selectedCategoryLabel}的 ${pendingCategoryPresets.length} 个${sourceNoun}`}
              hitSlop={resolveTouchHitSlop(36)}
              disabled={isBusyAny}
              onPress={() => void handleBatchAddCategory()}
              style={({ pressed }) => [
                styles.batchPillBtn,
                {
                  backgroundColor: accentSoftBg,
                  borderColor: accentBorderColor,
                },
                isBusyAny && !batchProgress && { opacity: 0.5 },
                pressed && !isBusyAny && { opacity: 0.78 },
              ]}
            >
              {batchProgress ? (
                <ActivityIndicator size="small" color={accentColor} />
              ) : (
                <PlusIcon size={12} color={accentColor} strokeWidth={2.4} />
              )}
              <Text style={[styles.batchPillBtnText, { color: accentColor }]}>
                {batchProgress
                  ? `${batchProgress.done}/${batchProgress.total}`
                  : `一键加入 (${pendingCategoryPresets.length})`}
              </Text>
            </Pressable>
          ) : null
        }
        resolutionFilter={
          streamDiscovery
            ? {
                value: resolution,
                choices: resolutionChoices,
                onChange: updateResolution,
              }
            : undefined
        }
      />
      {batchNotice ? (
        <View
          style={[
            styles.batchNoticeBanner,
            {
              backgroundColor: accentSoftBg,
              borderColor: accentBorderColor,
            },
          ]}
        >
          <CheckIcon size={13} color={accentColor} strokeWidth={2.4} />
          <Text
            accessibilityLiveRegion="polite"
            style={[styles.batchNoticeText, { color: accentColor }]}
            numberOfLines={2}
          >
            {batchNotice}
          </Text>
        </View>
      ) : null}
      {actionError && failedPreset ? (
        <View style={[styles.errorBanner, { backgroundColor: errorBg, borderColor: errorBorder }]}>
          <Text
            accessibilityRole="alert"
            style={[styles.errorBannerText, { color: errorTextColor }]}
            numberOfLines={3}
          >
            {failedPreset.name} · {actionError.message}
          </Text>
          <View style={styles.errorActions}>
            <Pressable
              accessibilityRole="button"
              hitSlop={resolveTouchHitSlop(32)}
              disabled={Boolean(effectiveAddingId)}
              onPress={() => void handleAddPreset(failedPreset)}
            >
              <Text style={[styles.alternativeLink, { color: accentColor }]}>重试连接</Text>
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
                <Text style={[styles.alternativeLink, { color: accentColor }]}>
                  改用{alternative.name}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : null}
    </View>
  );

  return (
    <SheetModal
      entrance="fade"
      visible={visible}
      onClose={onClose}
      headerContent={integratedHeader}
      footer={isSwitchMode ? switchFooter : managementFooter}
      maxHeightRatio={0.86}
      keepHeightOnFilter={isStreamMedia}
      scrollRef={resultsScroll}
      testID={testID}
      toolbar={isSwitchMode ? switchToolbar : discoverToolbar}
    >
      <Animated.View
        style={[
          styles.body,
          {
            opacity: bodyOpacity,
            transform: [{ translateX: bodySlideX }],
          },
        ]}
      >
        {/* 已添源列表（切换态：ABC 融合精装印章卡 + 实况延迟灯；发现态：已添加视图） */}
        {shownExistingSources.length > 0 ? (
          <View style={styles.sectionBlock}>
            {!isSwitchMode ? (
              <Text style={[styles.groupHeading, { color: palette.muted }]}>
                {filterTab === 'added' ? `已添加的${sourceNoun}` : `当前${sourceNoun}`}
              </Text>
            ) : null}
            <View style={styles.existingList}>
              {shownExistingSources.map((src, sourceIndex) => {
                const isActive = src.id === activeSourceId;
                const sourceName = getSourceDisplayName(src);
                const sourceKey = getSourceCatalogKey(src);
                const matchedPreset = presetsByUrl.get(sourceKey);
                const quality = isStreamMedia ? getCuratedVideoQuality(src) : undefined;
                const isPremium =
                  quality === 'premium' || matchedPreset?.bookQuality === 'premium';
                const resolutions = isStreamMedia ? getCuratedVideoResolutions(src) : undefined;
                const targets = sections.get(src.id);
                const isAdult = isStreamMedia
                  ? getVideoSourceAccess(src).adult ||
                    targets?.some((item) => item.section === 'adult')
                  : isAdultCuratedSource(src);
                const target = targets?.find((entry) => entry.section === section);
                const current =
                  isActive && (!target || target.categoryId === (activeVideoCategoryId ?? null));
                const isSelectedVisual = selectingSourceId ? selectingSourceId === src.id : current;
                const labels = targets
                  ?.map(({ section: secKey }) => VIDEO_SECTION_LABELS[secKey])
                  .join(' · ');
                const sourceHint =
                  [
                    labels,
                    isPremium ? `优质${sourceNoun}` : undefined,
                    resolutions?.length ? `抽测画质 ${resolutions.join('、')}` : undefined,
                  ]
                    .filter(Boolean)
                    .join('，') || undefined;
                const selectSource = () => {
                  handleSelectWithFeedback(src.id, target?.categoryId);
                };

                if (isSwitchMode) {
                  const monogram = extractSourceMonogram(sourceName);
                  const subtitleInfo = buildSourceCardSubtitle({
                    channel: activeChannel,
                    source: src,
                    preset: matchedPreset,
                    sectionLabels: !isAdult ? target?.label ?? labels : undefined,
                    resolutions,
                    isPremium,
                    countUnit,
                  });
                  const latencyBadge = resolveSourceLatencyBadge(
                    probesBySourceId[src.id],
                    isProbingSources
                  );

                  return (
                    <StaggerRevealCard
                      key={src.id}
                      index={sourceIndex}
                      revealKey={`${activeChannel}:${internalMode}:${section}`}
                      reduceMotion={reduceMotion}
                    >
                      <Pressable
                        {...(Platform.OS === 'web' ? { delayPressIn: 0 } : {})}
                        onPressIn={onPrepareSource && !isAdult && !target?.categoryId
                          ? () => startSourcePress(src.id) : undefined}
                        onPressOut={onPrepareSource ? () => endSourcePress(src.id) : undefined}
                        onPress={selectSource}
                        disabled={current || Boolean(selectingSourceId)}
                        accessibilityRole="button"
                        accessibilityState={{ disabled: current, selected: isSelectedVisual }}
                        accessibilityLabel={`${isSelectedVisual ? '当前使用' : '切换到'} ${sourceName}${isAdult ? '，18+' : ''}${target && !isAdult ? '，' + VIDEO_SECTION_LABELS[target.section] : ''}`}
                        accessibilityHint={sourceHint}
                        {...webLiftAttr}
                        style={({ pressed }) => [
                          styles.fusionSourceCard,
                          {
                            backgroundColor: isSelectedVisual
                              ? accentSoftBg
                              : palette.surfaceTranslucent,
                            borderColor: isSelectedVisual ? accentBorderColor : palette.hairline,
                          },
                          Platform.OS === 'web' && !reduceMotion
                            ? ({
                                transition:
                                  'background-color 200ms ease, border-color 200ms ease, box-shadow 220ms ease, transform 180ms cubic-bezier(0.22, 1.24, 0.36, 1)',
                              } as unknown as ViewStyle)
                            : null,
                          isSelectedVisual ? activeCardShadow : glassCardShadow,
                          pressed &&
                            !current && {
                              opacity: 0.9,
                              transform: [{ scale: 0.974 }],
                            },
                        ]}
                      >
                        {/* 左侧 3.5px 翡翠/珊瑚书脊竖标：选中弹性展开 */}
                        {isSelectedVisual ? (
                          <AnimatedSpineBar color={accentColor} reduceMotion={reduceMotion} />
                        ) : null}

                        {/* 36×36 首字印章徽标：切为使用中时弹跳回弹 */}
                        <AnimatedMonogramBadge
                          monogram={monogram}
                          active={isSelectedVisual}
                          accentColor={accentColor}
                          solidTextColor={solidTextColor}
                          inactiveBg={
                            isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(235, 230, 221, 0.74)'
                          }
                          inactiveTextColor={palette.muted}
                          reduceMotion={reduceMotion}
                        />

                        {/* 中段两行清晰信息 */}
                        <View style={styles.fusionCardInfo}>
                          <View style={styles.fusionNameRow}>
                            <Text
                              style={[styles.fusionSourceName, { color: palette.ink }]}
                              numberOfLines={1}
                            >
                              {sourceName}
                            </Text>
                            {isAdult ? (
                              <View style={styles.adultPill}>
                                <Text style={styles.adultPillText}>18+</Text>
                              </View>
                            ) : null}
                          </View>
                          <Text
                            style={[styles.fusionSubText, { color: palette.muted }]}
                            numberOfLines={1}
                            ellipsizeMode="tail"
                          >
                            {subtitleInfo.primaryText}
                            {subtitleInfo.qualityText ? (
                              <>
                                <Text style={[styles.fusionSubDot, { color: palette.subtle }]}>
                                  {' · '}
                                </Text>
                                <Text
                                  style={[
                                    styles.fusionQualityText,
                                    {
                                      color: isSelectedVisual
                                        ? accentColor
                                        : isDark
                                          ? palette.muted
                                          : palette.subtle,
                                    },
                                  ]}
                                >
                                  {subtitleInfo.qualityText}
                                </Text>
                              </>
                            ) : null}
                          </Text>
                        </View>

                        {/* 右侧实测延迟灯 + 使用中/切换状态 */}
                        <View style={styles.fusionRightCol}>
                          {latencyBadge ? (
                            <LiveLatencyPill
                              badge={latencyBadge}
                              isDark={isDark}
                              reduceMotion={reduceMotion}
                            />
                          ) : null}
                          {isSelectedVisual ? (
                            <View style={styles.activeStatusInline}>
                              <CheckIcon size={12} color={accentColor} strokeWidth={2.7} />
                              <Text style={[styles.activeStatusText, { color: accentColor }]}>
                                使用中
                              </Text>
                            </View>
                          ) : (
                            <Text
                              style={[
                                styles.tapSwitchHint,
                                { color: isDark ? palette.muted : palette.subtle },
                              ]}
                            >
                              点选切换
                            </Text>
                          )}
                        </View>
                      </Pressable>
                    </StaggerRevealCard>
                  );
                }

                // 发现模式里的「已添加」卡片
                const hasExistingBadges =
                  isAdult ||
                  isPremium ||
                  Boolean(quality && !resolutions?.length) ||
                  Boolean(resolutions?.length);
                return (
                  <View
                    key={src.id}
                    {...webLiftAttr}
                    style={[
                      styles.existingCard,
                      {
                        backgroundColor: isActive ? accentSoftBg : palette.surfaceTranslucent,
                        borderColor: isActive ? accentBorderColor : palette.hairline,
                      },
                      glassCardShadow,
                    ]}
                  >
                    <View style={styles.existingInfo}>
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
                              <View
                                style={[
                                  styles.tagPill,
                                  { backgroundColor: palette.surfaceSubtle },
                                ]}
                              >
                                <Text style={[styles.tagPillText, { color: palette.muted }]}>
                                  高清
                                </Text>
                              </View>
                            ) : null}
                            {resolutions?.length ? (
                              <ResolutionBadge
                                resolutions={resolutions}
                                accentColor={accentColor}
                                accentSoftBg={accentSoftBg}
                              />
                            ) : null}
                          </View>
                        ) : null}
                      </View>
                      <Text
                        style={[styles.existingMeta, { color: palette.subtle }]}
                        numberOfLines={1}
                      >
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
                      accessibilityLabel={
                        isActive ? `${sourceName} 当前使用中` : `切换到 ${sourceName}`
                      }
                      style={({ pressed }) => [
                        styles.switchBtn,
                        isActive
                          ? {
                              backgroundColor: isDark
                                ? 'rgba(76, 224, 168, 0.22)'
                                : 'rgba(255, 255, 255, 0.85)',
                            }
                          : {
                              backgroundColor: palette.surfaceElevated,
                              borderWidth: 1,
                              borderColor: accentBorderColor,
                            },
                        pressed && !isActive && { opacity: 0.78 },
                      ]}
                    >
                      {isActive ? (
                        <CheckIcon size={12} color={accentColor} strokeWidth={2.5} />
                      ) : null}
                      <Text style={[styles.switchBtnText, { color: accentColor }]}>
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
            <ActivityIndicator size="small" color={accentColor} />
            <Text style={[styles.emptyText, { color: palette.subtle }]}>正在读取片源分类…</Text>
          </View>
        ) : checkingGenre && partial && shownExistingSources.length > 0 ? (
          <Text style={[styles.emptyText, { color: palette.subtle }]}>
            部分片源暂未返回分类，可在“全部”中查看
          </Text>
        ) : null}

        {/* 空态引导 */}
        {filteredGroups.length === 0 &&
        shownExistingSources.length === 0 &&
        !(checkingGenre && loading) ? (
          <View style={styles.emptyBox}>
            <Text style={[styles.emptyText, { color: palette.subtle }]}>
              {isSwitchMode && candidateSources.length === 0
                ? `还没有可切换的${sourceNoun}`
                : checkingGenre && partial && !query
                  ? '部分片源暂未返回分类，可在“全部”中查看'
                  : videoSwitch && section !== 'all' && !query
                    ? `已添加的片源里还没有${VIDEO_SECTION_LABELS[section]}分类`
                    : resolution !== 'all' && !query
                      ? `暂无匹配的 ${resolution} ${sourceNoun}`
                      : isSwitchMode || filterTab === 'added'
                        ? `未找到匹配的已添加${sourceNoun}`
                        : `未找到匹配的精选${sourceNoun}`}
            </Text>
            {isSwitchMode && candidateSources.length === 0 ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => switchModeTo('discover')}
                style={({ pressed }) => [
                  styles.emptyActionPill,
                  { backgroundColor: accentSoftBg, borderColor: accentBorderColor },
                  pressed && { opacity: 0.78 },
                ]}
              >
                <SparkIcon size={13} color={accentColor} strokeWidth={2} />
                <Text style={[styles.emptyActionText, { color: accentColor }]}>
                  {`去发现精选${sourceNoun}`}
                </Text>
              </Pressable>
            ) : query || filterTab !== 'all' || section !== 'all' || resolution !== 'all' ? (
              <Pressable
                accessibilityRole="button"
                hitSlop={resolveTouchHitSlop(32)}
                onPress={() => {
                  setQuery('');
                  updateFilterTab('all');
                  updateSwitchSection('all');
                  updateResolution('all');
                }}
              >
                <Text style={[styles.alternativeLink, { color: accentColor }]}>查看全部</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {/* 发现新源 · 精选分类列表 */}
        {filteredGroups.map((group, groupIndex) => (
          <View key={group.categoryId} style={styles.sectionBlock}>
            <Text style={[styles.groupHeading, { color: palette.muted }]}>
              {group.categoryLabel}
            </Text>
            <View style={styles.presetList}>
              {group.items.map((preset, itemIndex) => {
                const shortcut = shortcutsById.get(preset.id);
                const destination = shortcut
                  ? getSavedShortcutDestination(shortcut, existingByUrl)
                  : null;
                const matchedExisting = shortcut
                  ? destination?.source
                  : existingByUrl.get(getSourceCatalogKey(preset));
                const isActive = Boolean(
                  matchedExisting &&
                    matchedExisting.id === activeSourceId &&
                    (!destination || destination.categoryId === activeVideoCategoryId)
                );
                const isBusy =
                  effectiveAddingId === preset.id ||
                  effectiveAddingId === shortcut?.sourcePreset.id;
                const isAdult = preset.adult === true;
                const addBtnBg = isDrama
                  ? accentColor
                  : isDark
                    ? palette.pine
                    : isDarkAccent
                      ? COMIC_SLATE
                      : palette.pine;
                const addBtnTextColor = isDark ? '#081611' : '#FFFFFF';
                const monogram = extractSourceMonogram(preset.name);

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
                  <StaggerRevealCard
                    key={preset.id}
                    index={groupIndex * 4 + itemIndex}
                    revealKey={`${activeChannel}:${internalMode}:${filterTab}:${resolution}`}
                    reduceMotion={reduceMotion}
                  >
                  <View
                    {...webLiftAttr}
                    style={[
                      styles.presetCard,
                      {
                        backgroundColor: palette.surfaceTranslucent,
                        borderColor: isActive ? accentBorderColor : palette.hairline,
                      },
                      glassCardShadow,
                    ]}
                  >
                    <View style={styles.presetTopRow}>
                      <View
                        style={[
                          styles.presetMonogram,
                          {
                            backgroundColor: matchedExisting
                              ? accentSoftBg
                              : isDark
                                ? 'rgba(255, 255, 255, 0.08)'
                                : 'rgba(235, 230, 221, 0.72)',
                          },
                        ]}
                      >
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.presetMonogramText,
                            { color: matchedExisting ? accentColor : palette.muted },
                          ]}
                        >
                          {monogram}
                        </Text>
                      </View>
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
                              : shortcut
                                ? `进入${preset.name}`
                                : `切换到已添加的 ${preset.name}`
                          }
                          style={({ pressed }) => [
                            styles.actionBtn,
                            isActive
                              ? { backgroundColor: accentSoftBg }
                              : {
                                  backgroundColor: palette.surfaceElevated,
                                  borderWidth: 1,
                                  borderColor: accentBorderColor,
                                },
                            pressed && !isActive && { opacity: 0.78 },
                          ]}
                        >
                          {isActive ? (
                            <CheckIcon size={12} color={accentColor} strokeWidth={2.6} />
                          ) : null}
                          <Text style={[styles.actionBtnText, { color: accentColor }]}>
                            {isActive
                              ? '使用中'
                              : shortcut
                                ? preset.categoryId === 'video_jp_animation'
                                  ? '进入日漫'
                                  : '进入国漫'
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
                          accessibilityLabel={`${preset.externalReaderUrl ? '我已满 18 岁，打开官方站' : preset.requireAgeConfirmation ? '我已满 18 岁，添加并启用' : shortcut ? '添加并进入' : '添加并启用'} ${preset.name}`}
                          style={({ pressed }) => [
                            styles.actionBtn,
                            { backgroundColor: addBtnBg },
                            isBusyAny && !isBusy && { opacity: 0.5 },
                            pressed && { opacity: 0.82, transform: [{ scale: 0.96 }] },
                          ]}
                        >
                          {isBusy ? (
                            <ActivityIndicator size="small" color={addBtnTextColor} />
                          ) : (
                            <>
                              <PlusIcon size={12} color={addBtnTextColor} strokeWidth={2.5} />
                              <Text style={[styles.actionBtnTextAdd, { color: addBtnTextColor }]}>
                                {preset.externalReaderUrl
                                  ? '18+ 官网'
                                  : preset.requireAgeConfirmation
                                    ? '18+ 启用'
                                    : shortcut
                                      ? '添加进入'
                                      : '启用'}
                              </Text>
                            </>
                          )}
                        </Pressable>
                      )}
                    </View>
                    {scaleSummary ? (
                      <Text
                        style={[styles.presetScaleText, { color: accentColor }]}
                        numberOfLines={2}
                      >
                        {scaleSummary}
                      </Text>
                    ) : null}
                    <View style={styles.presetMetaRow}>
                      {preset.officialBadge ? (
                        <PremiumSourceBadge variant="official" label="优质官方" />
                      ) : preset.bookQuality === 'premium' ||
                        preset.videoQuality === 'premium' ? (
                        <PremiumSourceBadge
                          sparkle={
                            sparkleId &&
                            (preset.id === sparkleId ||
                              filterTab === 'book_adult' ||
                              filterTab === 'zh_book_sources')
                              ? sparkle
                              : undefined
                          }
                        />
                      ) : preset.videoQuality && !preset.videoResolutions?.length ? (
                        <View
                          style={[styles.tagPill, { backgroundColor: palette.surfaceSubtle }]}
                        >
                          <Text style={[styles.tagPillText, { color: palette.muted }]}>高清</Text>
                        </View>
                      ) : null}
                      {preset.videoResolutions?.length ? (
                        <ResolutionBadge
                          resolutions={preset.videoResolutions}
                          accentColor={accentColor}
                          accentSoftBg={accentSoftBg}
                        />
                      ) : null}
                      {isAdult ? (
                        <View style={styles.adultPill}>
                          <Text style={styles.adultPillText}>18+</Text>
                        </View>
                      ) : null}
                      <View style={[styles.protocolPill, { backgroundColor: accentSoftBg }]}>
                        <Text
                          style={[styles.protocolPillText, { color: accentColor }]}
                          numberOfLines={1}
                        >
                          {preset.protocolLabel}
                        </Text>
                      </View>
                      {dedupedTags.map((tag) => (
                        <View
                          key={tag}
                          style={[styles.tagPill, { backgroundColor: palette.surfaceSubtle }]}
                        >
                          <Text
                            style={[styles.tagPillText, { color: palette.muted }]}
                            numberOfLines={1}
                          >
                            {tag}
                          </Text>
                        </View>
                      ))}
                    </View>
                    <Text style={[styles.presetDesc, { color: palette.muted }]} numberOfLines={2}>
                      {preset.description}
                    </Text>
                    {!isSwitchMode && actionError?.presetId === preset.id ? (
                      <Text
                        accessibilityRole="alert"
                        style={[
                          styles.errorBannerText,
                          { color: errorTextColor, marginTop: 6 },
                        ]}
                        numberOfLines={3}
                      >
                        添加失败：{actionError.message}
                      </Text>
                    ) : null}
                  </View>
                  </StaggerRevealCard>
                );
              })}
            </View>
          </View>
        ))}
      </Animated.View>
    </SheetModal>
  );
}

const styles = StyleSheet.create({
  body: {
    gap: 14,
    paddingBottom: 8,
  },
  fusionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minWidth: 0,
  },
  segTrack: {
    flex: 1,
    minWidth: 0,
    borderRadius: 999,
    borderWidth: 1,
    padding: 3,
  },
  segInner: {
    flexDirection: 'row',
    alignItems: 'center',
    position: 'relative',
  },
  segThumb: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    borderRadius: 999,
    borderWidth: 1,
    ...(Platform.OS === 'web'
      ? ({ boxShadow: '0 2px 8px rgba(24, 36, 30, 0.09)' } as unknown as ViewStyle)
      : {
          shadowColor: '#18241E',
          shadowOpacity: 0.08,
          shadowRadius: 6,
          shadowOffset: { width: 0, height: 2 },
          elevation: 2,
        }),
  },
  segBtn: {
    flex: 1,
    minHeight: 32,
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 8,
    zIndex: 1,
  },
  segBtnText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  segBtnTextActive: {
    fontWeight: '700',
  },
  segCountBadge: {
    minWidth: 18,
    height: 17,
    paddingHorizontal: 5,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segCountText: {
    fontSize: 11,
    fontWeight: '700',
    lineHeight: 14,
  },
  headerIconCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  marketToolbar: {
    gap: 8,
  },
  videoTabsScroll: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 1,
  },
  videoPillTab: {
    minHeight: 32,
    paddingHorizontal: 13,
    borderRadius: 999,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
    flexShrink: 0,
  },
  videoPillTabText: {
    fontSize: 12,
    fontWeight: '600',
  },
  compactSearchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
    minHeight: 40,
  },
  compactSearchInput: {
    flex: 1,
    minWidth: 0,
    minHeight: 36,
    fontSize: 13,
    padding: 0,
    ...(Platform.OS === 'web'
      ? ({ outlineStyle: 'none', outlineWidth: 0 } as unknown as TextStyle)
      : {}),
  },
  compactClearText: {
    fontSize: 12,
    fontWeight: '700',
    paddingVertical: 6,
    paddingHorizontal: 4,
  },
  probeSummaryBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 11,
    paddingVertical: 7,
  },
  probeSummaryLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  probeSummaryText: {
    flexShrink: 1,
    fontSize: 11.5,
    fontWeight: '600',
    lineHeight: 16,
  },
  probeSummaryMs: {
    flexShrink: 0,
    fontSize: 11.5,
    fontWeight: '700',
    lineHeight: 16,
  },
  probeQuickSwitchPill: {
    borderRadius: 999,
    paddingHorizontal: 10,
    minHeight: 26,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  probeQuickSwitchText: {
    fontSize: 11,
    fontWeight: '700',
  },
  probeSortedTag: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 8,
    minHeight: 22,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  probeSortedTagText: {
    fontSize: 10.5,
    fontWeight: '700',
  },
  fusionSourceCard: {
    position: 'relative',
    overflow: 'hidden',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 13,
    paddingVertical: 11,
    minHeight: 62,
  },
  fusionCardInfo: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  fusionNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minWidth: 0,
  },
  fusionSourceName: {
    fontSize: 14,
    fontWeight: '700',
    lineHeight: 19,
    flexShrink: 1,
  },
  fusionSubText: {
    fontSize: 11.5,
    lineHeight: 16,
  },
  fusionSubDot: {
    fontSize: 11,
  },
  fusionQualityText: {
    fontSize: 11.5,
    lineHeight: 16,
    fontWeight: '600',
  },
  fusionRightCol: {
    alignItems: 'flex-end',
    justifyContent: 'center',
    gap: 4,
    flexShrink: 0,
  },
  activeStatusInline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  activeStatusText: {
    fontSize: 11,
    fontWeight: '700',
    lineHeight: 15,
  },
  tapSwitchHint: {
    fontSize: 11,
    fontWeight: '500',
    lineHeight: 15,
  },
  fusionFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  secondaryManageBtn: {
    flex: 2,
    minHeight: 44,
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 12,
  },
  secondaryManageText: {
    fontSize: 13,
    fontWeight: '600',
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
  sectionCheck: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 12,
  },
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
    padding: 13,
    gap: 8,
  },
  presetTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  presetMonogram: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  presetMonogramText: {
    fontSize: 13,
    fontWeight: '800',
  },
  presetCopy: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  presetName: {
    fontSize: 14,
    lineHeight: 19,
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
    paddingHorizontal: 5,
    paddingVertical: 1.5,
    flexShrink: 0,
  },
  adultPillText: {
    fontSize: 10.5,
    lineHeight: 14,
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
    fontSize: 11.5,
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
  resolutionText: {
    fontSize: 11.5,
    lineHeight: 16,
    fontWeight: '700',
    color: INK_GREEN,
  },
  tagPill: {
    backgroundColor: '#F5F3EE',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  tagPillText: {
    fontSize: 11.5,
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
    minHeight: 34,
    minWidth: 68,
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
    gap: 10,
  },
  emptyText: {
    fontSize: 13,
    color: DAWN_SUBTLE,
  },
  emptyActionPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 16,
    minHeight: 38,
  },
  emptyActionText: {
    fontSize: 13,
    fontWeight: '700',
  },
  footerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 999,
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
