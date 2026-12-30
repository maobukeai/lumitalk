/**
 * 晴语（LumiTalk）全能双模漫画阅读器 —— 原生端（iOS / Android）实现 + 共享 Props 契约
 *
 * Web 端由同目录 `ComicReader.web.tsx` 接管（桌面双页对开 + 移动条漫/翻页全套键盘与缩放体验）；
 * 原生端同样支持无间隙竖向条漫与单页右→左/左→右翻页、动态 MangaDex 取图与本地 CBZ 资产读取。
 */

import { type ComponentRef, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import {
  ActivityIndicator,
  Animated,
  BackHandler,
  Easing,
  FlatList,
  type FlatListProps,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import {
  FrostedBlurTarget,
  FrostedBlurTargetContext,
  FrostedGlassBackdrop,
} from '../FrostedGlassBackdrop';
import { useReduceMotion } from '../ScreenShell';
import { comicDirectoryLabel, useComicDirectory, type ComicDirectoryProps } from './useComicDirectory';
import { useComicPageSwipe } from './useComicPageSwipe';
import { NativeComicPageSlider } from './NativeComicPageSlider';
import { useReadingProgress } from './useReadingProgress';
import { useAppTheme } from '../useAppTheme';
import { resolveTouchHitSlop } from '../../theme/tokens';
import type { KnowledgeItem } from '../../domain/types';
import type {
  EnhancedBookChapterSummary,
  EnhancedBookShelfItem,
} from '../../domain/libraryEngine';
import { resolveMangaDexChapterPages } from '../../infrastructure/bookSource/comicSourceParser';
import { useComicAsset } from './useComicAsset';
import { useComicConnection, useComicPageList, useComicPageTurn, useComicWindow } from './useComicBuffer';
import { NativeComicImage } from './NativeComicImage';
import { comicVariant, variantLabel } from './comicClarity';
import { getStripOffsets } from './comicBuffer';
import { useComicClarity } from './useComicClarity';
import {
  COMIC_AUTO_NEXT_DELAY_MS,
  shouldArmComicAutoNext,
  shouldCancelComicAutoNext,
} from './comicAutoNextLogic';
import {
  clampComicPageIndex,
  DEFAULT_COMIC_READER_PREFS,
  loadComicPageProgress,
  parseComicChapterManifest,
  resolveMangaDexChapterPagesCached,
  resolveRecommendedComicPrefs,
  saveComicPageProgress,
  type ComicPageRef,
  type ComicReaderPrefs,
} from './comicManifest';
import type { WeReadFlatSection } from './WeReadFoliateReader';
import {
  FROSTED_GLASS_THEMES,
  getFloatingIslandGlassStyle,
  getFloatingIslandInnerChipBg,
  getFloatingIslandNativeBackdropProps,
  comicControlTint,
  getFloatingIslandRimColor,
} from './frostedGlass';

export interface ComicReaderProps {
  book: EnhancedBookShelfItem;
  flatSections: readonly WeReadFlatSection[];
  activeCard: KnowledgeItem;
  activeChapter: EnhancedBookChapterSummary | null;
  activeGlobalIndex: number;
  bookmarkedCardIds: ReadonlySet<string>;
  completedCardIds: ReadonlySet<string>;
  initialTocOpen?: boolean;
  onBack: () => void;
  onOpenQuiz: () => void;
  onNavigateSection: (
    section: WeReadFlatSection,
    options?: { markPreviousRead?: boolean }
  ) => void;
  onToggleBookmark: () => void;
  onMarkSectionRead: () => void;
  onShowToast?: (message: string, type?: 'success' | 'info' | 'warning' | 'error') => void;
}

function NativePageImage({
  page, assetBookId, fallback, width, height, color, onError, onSettled, current = true, clarity,
}: {
  page: ComicPageRef;
  assetBookId?: string;
  fallback?: boolean;
  width: number;
  height: number;
  color: string;
  onError: () => void;
  onSettled?: (width: number, height: number) => void;
  current?: boolean;
  clarity: boolean;
}) {
  const asset = useComicAsset(assetBookId, page.assetKey);
  const uri = page.assetKey ? asset : fallback ? page.fallbackSrc : page.src || page.fallbackSrc;
  useEffect(() => {
    if (uri === null || (!page.assetKey && !uri)) onError();
  }, [uri, page.assetKey, onError]);
  if (!uri) return (
    <View style={[styles.center, { width, height }]}>
      {current ? <ActivityIndicator size="small" color={color} /> : null}
    </View>
  );
  return (
    <View style={{ width, height }}>
      <NativeComicImage
        source={{ uri }}
        width={width}
        height={height}
        current={current}
        clarity={clarity}
        onLoad={({ nativeEvent }) => onSettled?.(nativeEvent.source.width, nativeEvent.source.height)}
        onError={onError}
      />
    </View>
  );
}

export function ComicReader({
  book,
  flatSections,
  activeCard,
  activeGlobalIndex,
  bookmarkedCardIds,
  completedCardIds,
  initialTocOpen,
  onBack,
  onOpenQuiz,
  onNavigateSection,
  onToggleBookmark,
  onMarkSectionRead,
}: ComicReaderProps) {
  const { width, height } = useWindowDimensions();
  const [clarity, toggleClarity] = useComicClarity();
  const [pageHeight, setPageHeight] = useState(0);
  const reduceMotion = useReduceMotion();
  const manifest = useMemo(
    () => parseComicChapterManifest(activeCard.rawSourceText),
    [activeCard.rawSourceText]
  );

  const [prefs, setPrefs] = useState<ComicReaderPrefs>(() => {
    const rec = resolveRecommendedComicPrefs(manifest?.layoutHint, width >= 900);
    return { ...DEFAULT_COMIC_READER_PREFS, ...rec };
  });
  const [chromeVisible, setChromeVisible] = useState(true);
  const [tocOpen, setTocOpen] = useState(() => Boolean(initialTocOpen));
  useFocusEffect(useCallback(() => {
    if (!tocOpen || Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setTocOpen(false);
      return true;
    });
    return () => sub.remove();
  }, [tocOpen]));
  const [fallbackPageIndices, setFallbackPageIndices] = useState<Record<number, boolean>>({});
  const [failedPageIndices, setFailedPageIndices] = useState<Record<number, boolean>>({});
  const [reloadTick, setReloadTick] = useState(0);
  const progressKey = JSON.stringify([book.id, activeCard.id]);
  const chapterKey = progressKey + ':' + prefs.dataSaver + ':' + reloadTick;
  const { pages, setPages } = useComicPageList(chapterKey);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [turn, setCurrentPageIdx] = useComicPageTurn();
  const currentPageIdx = turn.index;

  const chromeAnim = useRef(new Animated.Value(1)).current;
  const currentPageIdxRef = useRef(0);
  const restoredChapterIdRef = useRef<string | null>(null);

  currentPageIdxRef.current = currentPageIdx;

  const isBookmarked = bookmarkedCardIds.has(activeCard.id);
  const isCompleted = completedCardIds.has(activeCard.id);
  const hasPrevChapter = activeGlobalIndex > 0;
  const hasNextChapter = activeGlobalIndex < flatSections.length - 1;
  const prevSection = hasPrevChapter ? flatSections[activeGlobalIndex - 1] ?? null : null;
  const nextSection = hasNextChapter ? flatSections[activeGlobalIndex + 1] ?? null : null;
  const nextChapterTitle = nextSection
    ? nextSection.card.chapterTitle?.trim() ||
      nextSection.card.title ||
      `第 ${activeGlobalIndex + 2} 话`
    : '';

  useLayoutEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    // 加载失败或被取消的章节还没有恢复页码，重试时仍要读该话的记录。
    const isSameChapter = restoredChapterIdRef.current === progressKey;
    let desiredPage = currentPageIdxRef.current;

    if (!isSameChapter) {
      restoredChapterIdRef.current = null;
      const saved = loadComicPageProgress(book.id, activeCard.id);
      desiredPage = saved?.pageIndex ?? 0;
    }
    // 同一话切换原图和省流时，备用链接的含义相反，旧状态不能跨档沿用。
    setFallbackPageIndices({});
    setFailedPageIndices({});
    setErrorMsg(null);

    const applyLoadedPages = (loadedPages: ComicPageRef[]) => {
      const targetIdx = clampComicPageIndex(desiredPage, loadedPages.length);
      setPages(loadedPages);
      setCurrentPageIdx(targetIdx);
      currentPageIdxRef.current = targetIdx;
      restoredChapterIdRef.current = progressKey;
    };

    async function loadPages() {
      if (!manifest) {
        setPages([]);
        setLoading(false);
        return;
      }
      if (manifest.pages.length > 0) {
        setLoading(false);
        applyLoadedPages(manifest.pages);
        return;
      }
      if (manifest.remoteResolver?.provider === 'mangadex') {
        setLoading(true);
        setPages([]);
        try {
          const fetched = await resolveMangaDexChapterPagesCached({
            chapterId: manifest.remoteResolver.chapterId,
            dataSaver: prefs.dataSaver,
            signal: controller.signal,
            resolver: ({ chapterId, dataSaver }) =>
              resolveMangaDexChapterPages({ chapterId, dataSaver }),
          });
          if (!cancelled) applyLoadedPages(fetched);
        } catch (err) {
          if (!cancelled && !(err instanceof Error && err.name === 'AbortError')) {
            setErrorMsg(err instanceof Error ? err.message : '加载漫画页面失败');
          }
        } finally {
          if (!cancelled) setLoading(false);
        }
      }
    }

    void loadPages();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [activeCard.id, book.id, manifest, prefs.dataSaver, reloadTick, progressKey, setPages, setCurrentPageIdx]);

  useEffect(() => {
    if (
      loading ||
      pages.length === 0 ||
      restoredChapterIdRef.current !== progressKey
    ) {
      return;
    }
    saveComicPageProgress(
      book.id,
      activeCard.id,
      clampComicPageIndex(currentPageIdx, pages.length),
      pages.length
    );
  }, [activeCard.id, book.id, currentPageIdx, loading, pages.length, progressKey]);

  const strip = prefs.mode === 'webtoon';
  const listKey = chapterKey + ':' + width;
  const stripRef = useRef<FlatList<ComicPageRef>>(null);
  const [measurements, setMeasurements] = useState<{
    key: string; pages: Record<number, { width: number; height: number }>;
  }>();
  const stripOffsets = useMemo(() => getStripOffsets(
    measurements?.key === chapterKey ? pages.map((page, index) => {
      const size = measurements.pages[index];
      return size ? { ...page, ...size } : page;
    }) : pages, width, height,
  ), [pages, measurements, width, height, chapterKey]);
  const webtoonLayouts = useMemo(() => pages.map((_, index) => ({
    index, offset: stripOffsets[index]!, length: stripOffsets[index + 1]! - stripOffsets[index]!,
  })), [pages, stripOffsets]);
  const currentPage = pages[currentPageIdx];
  const currentVariant = currentPage && comicVariant(currentPage, fallbackPageIndices[currentPageIdx]);
  const progress = useReadingProgress(currentPageIdx + 1, page => {
    if (!pages.length) return;
    const index = clampComicPageIndex(page - 1, pages.length);
    setCurrentPageIdx(index);
    if (strip) stripRef.current?.scrollToOffset({ offset: webtoonLayouts[index]!.offset, animated: false });
  }, `${listKey}:${prefs.mode}:${prefs.direction}:${chromeVisible && !tocOpen}`);
  const targetPage = progress.preview ?? currentPageIdx + 1;
  const [visibleStrip, setVisibleStrip] = useState<{ key: string; indices: number[] }>();
  // 屏幕边缘只露一行的图片也要显示，保存阅读进度仍沿用 30% 的阈值。
  const viewabilityPairs = useMemo<FlatListProps<ComicPageRef>['viewabilityConfigCallbackPairs']>(() => [
    {
      viewabilityConfig: { viewAreaCoveragePercentThreshold: 0 },
      onViewableItemsChanged: ({ viewableItems }) => {
        const indices = viewableItems.map(({ index }) => index).filter((i): i is number => typeof i === 'number');
        if (indices.length) setVisibleStrip({ key: listKey, indices });
      },
    },
    {
      viewabilityConfig: { viewAreaCoveragePercentThreshold: 30 },
      onViewableItemsChanged: ({ viewableItems }) => {
        const index = viewableItems[0]?.index;
        if (typeof index === 'number' && index !== currentPageIdxRef.current) setCurrentPageIdx(index);
      },
    },
  ], [listKey, setCurrentPageIdx]);

  const connection = useComicConnection(prefs.dataSaver);
  const { slots, onSettled, currentBytes } = useComicWindow({
    rapidBytes: turn.rapid && !strip ? turn.bytes : 0,
    chapterKey: chapterKey + (strip ? ':strip' : ':page'),
    total: pages.length,
    displayIndices: strip && visibleStrip?.key === listKey && visibleStrip.indices.includes(currentPageIdx)
      ? visibleStrip.indices : [currentPageIdx],
    strip, connection,
  });
  const stripSlots = useMemo(() => new Map(slots.map((slot) => [slot.index, slot])), [slots]);

  const handlePageImageError = useCallback(
    (p: ComicPageRef, idx: number) => {
      if (!p.assetKey && !fallbackPageIndices[idx] && p.fallbackSrc && p.fallbackSrc !== p.src) {
        setFallbackPageIndices((prev) => ({ ...prev, [idx]: true }));
        return;
      }
      setFailedPageIndices((prev) => ({ ...prev, [idx]: true }));
    },
    [fallbackPageIndices]
  );

  const retrySinglePage = useCallback((idx: number) => {
    setFailedPageIndices((prev) => {
      const next = { ...prev };
      delete next[idx];
      return next;
    });
    setFallbackPageIndices((prev) => ({ ...prev, [idx]: false }));
  }, []);

  const stepPage = useCallback(
    (delta: number) => {
      if (pages.length === 0) return;
      const next = currentPageIdx + delta;
      if (next >= 0 && next < pages.length) {
        setCurrentPageIdx(next, delta > 0 ? Date.now() : 0, currentBytes);
      } else if (next >= pages.length && hasNextChapter) {
        onNavigateSection(flatSections[activeGlobalIndex + 1]!, { markPreviousRead: true });
      } else if (next < 0 && hasPrevChapter) {
        onNavigateSection(flatSections[activeGlobalIndex - 1]!);
      }
    },
    [
      activeGlobalIndex,
      currentPageIdx,
      currentBytes,
      setCurrentPageIdx,
      flatSections,
      hasNextChapter,
      hasPrevChapter,
      onNavigateSection,
      pages.length,
    ]
  );

  const swipe = useComicPageSwipe(!strip && !tocOpen && pages.length > 0, width, prefs.direction, delta => {
    setChromeVisible(false);
    stepPage(delta);
  });

  const autoNextEnabled = prefs.autoNextChapter !== false;
  const [autoNextArmed, setAutoNextArmed] = useState(false);
  const autoNextArmedRef = useRef(false);
  const autoNextTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoNextProgressAnim = useRef(new Animated.Value(0)).current;
  const chapterEnteredAtRef = useRef(Date.now());
  const prevScrollOffsetRef = useRef(0);
  const lastLayout = useRef<{ key: string; offsets: number[] } | null>(null);
  useLayoutEffect(() => {
    const previous = lastLayout.current;
    lastLayout.current = strip ? { key: listKey, offsets: stripOffsets } : null;
    if (!strip || previous?.key !== listKey || previous.offsets.length !== stripOffsets.length) return;
    // 上一屏的未知尺寸补全后，按当前页顶的变化平移，避免向前翻看时跳回上一页。
    const index = currentPageIdxRef.current;
    const delta = (stripOffsets[index] ?? 0) - (previous.offsets[index] ?? 0);
    if (!delta || prevScrollOffsetRef.current <= 0) return;
    const offset = Math.max(0, prevScrollOffsetRef.current + delta);
    prevScrollOffsetRef.current = offset;
    stripRef.current?.scrollToOffset({ offset, animated: false });
  }, [strip, listKey, stripOffsets]);
  const autoNextTriggeredKeyRef = useRef('');
  const autoNextDismissedKeyRef = useRef('');

  const cancelAutoNext = useCallback(
    (markDismissed = false) => {
      if (autoNextTimerRef.current) {
        clearTimeout(autoNextTimerRef.current);
        autoNextTimerRef.current = null;
      }
      autoNextProgressAnim.stopAnimation();
      autoNextProgressAnim.setValue(0);
      if (autoNextArmedRef.current) {
        autoNextArmedRef.current = false;
        setAutoNextArmed(false);
      }
      if (markDismissed) autoNextDismissedKeyRef.current = chapterKey;
    },
    [chapterKey, autoNextProgressAnim]
  );

  useEffect(() => {
    chapterEnteredAtRef.current = Date.now();
    prevScrollOffsetRef.current = 0;
    autoNextTriggeredKeyRef.current = '';
    autoNextDismissedKeyRef.current = '';
    cancelAutoNext(false);
  }, [chapterKey, cancelAutoNext]);

  useEffect(() => {
    return () => {
      if (autoNextTimerRef.current) {
        clearTimeout(autoNextTimerRef.current);
        autoNextTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!autoNextArmedRef.current) return;
    if (!autoNextEnabled || !nextSection || !strip || tocOpen || loading) {
      cancelAutoNext(false);
    }
  }, [autoNextEnabled, nextSection, strip, tocOpen, loading, cancelAutoNext]);

  const armAutoNext = useCallback(() => {
    if (autoNextArmedRef.current || !autoNextEnabled || !nextSection) return;
    autoNextArmedRef.current = true;
    setAutoNextArmed(true);
    autoNextProgressAnim.stopAnimation();
    if (reduceMotion) {
      autoNextProgressAnim.setValue(1);
    } else {
      autoNextProgressAnim.setValue(0);
      Animated.timing(autoNextProgressAnim, {
        toValue: 1,
        duration: COMIC_AUTO_NEXT_DELAY_MS,
        easing: Easing.linear,
        useNativeDriver: false,
      }).start();
    }
    if (autoNextTimerRef.current) clearTimeout(autoNextTimerRef.current);
    const keySnapshot = chapterKey;
    const targetSection = nextSection;
    autoNextTimerRef.current = setTimeout(() => {
      autoNextTimerRef.current = null;
      autoNextArmedRef.current = false;
      setAutoNextArmed(false);
      autoNextTriggeredKeyRef.current = keySnapshot;
      onMarkSectionRead();
      onNavigateSection(targetSection, { markPreviousRead: true });
    }, COMIC_AUTO_NEXT_DELAY_MS);
  }, [autoNextEnabled, nextSection, reduceMotion, autoNextProgressAnim, chapterKey, onMarkSectionRead, onNavigateSection]);

  const handleNativeWebtoonScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (!strip || pages.length === 0) return;
      const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
      const offsetY = contentOffset.y;
      const movementY = offsetY - prevScrollOffsetRef.current;
      prevScrollOffsetRef.current = offsetY;
      const blocked = tocOpen || loading;

      if (autoNextArmedRef.current) {
        if (
          shouldCancelComicAutoNext({
            enabled: autoNextEnabled,
            hasNextChapter: Boolean(nextSection),
            mode: 'webtoon',
            blocked,
            offsetY,
            viewportHeight: layoutMeasurement.height,
            contentHeight: contentSize.height,
          })
        ) {
          cancelAutoNext(false);
        }
      } else if (
        shouldArmComicAutoNext({
          enabled: autoNextEnabled,
          hasNextChapter: Boolean(nextSection),
          mode: 'webtoon',
          blocked,
          pageCount: pages.length,
          offsetY,
          viewportHeight: layoutMeasurement.height,
          contentHeight: contentSize.height,
          movementY,
          elapsedSinceChapterEnterMs: Date.now() - chapterEnteredAtRef.current,
          alreadyTriggeredForChapter: autoNextTriggeredKeyRef.current === chapterKey,
          dismissedForChapter: autoNextDismissedKeyRef.current === chapterKey,
        })
      ) {
        armAutoNext();
      }
    },
    [strip, pages.length, tocOpen, loading, autoNextEnabled, nextSection, chapterKey, cancelAutoNext, armAutoNext]
  );

  useEffect(() => {
    const anim =
      chromeVisible && !reduceMotion
        ? Animated.spring(chromeAnim, {
            toValue: 1,
            tension: 210,
            friction: 22,
            useNativeDriver: Platform.OS !== 'web',
          })
        : Animated.timing(chromeAnim, {
            toValue: chromeVisible ? 1 : 0,
            duration: reduceMotion ? 110 : 190,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: Platform.OS !== 'web',
          });
    anim.start();
    return () => anim.stop();
  }, [chromeVisible, chromeAnim, reduceMotion]);

  const { isDark: appIsDark, palette: appPalette } = useAppTheme();
  const canvasGlass = FROSTED_GLASS_THEMES[prefs.canvasTheme] ?? FROSTED_GLASS_THEMES.paper;
  const chromeDark = appIsDark || canvasGlass.isDark;
  const glass = chromeDark && !canvasGlass.isDark ? FROSTED_GLASS_THEMES.dark : canvasGlass;
  const bg = canvasGlass.canvas;
  const fg = canvasGlass.ink;
  const rimBorder = chromeDark ? appPalette.specularRim : appPalette.hairlineStrong;
  const islandRim = getFloatingIslandRimColor(glass);
  const islandChipBg = getFloatingIslandInnerChipBg(glass);
  const islandGlassStyle = getFloatingIslandGlassStyle(glass, 'island', Platform.OS === 'web');
  const dockGlassStyle = getFloatingIslandGlassStyle(glass, 'dock', Platform.OS === 'web');
  const islandBackdropProps = { ...getFloatingIslandNativeBackdropProps(glass, 'island'), tintColor: comicControlTint(glass) };
  const dockBackdropProps = { ...getFloatingIslandNativeBackdropProps(glass, 'dock'), tintColor: comicControlTint(glass) };
  const comicBlurTargetRef = useRef<ComponentRef<typeof View> | null>(null);
  // 本地漫画由书籍页面的 SafeAreaView 承载，避免状态栏和手势区留白被重复计算。
  const topBarTranslateY = chromeAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [reduceMotion ? 0 : -20, 0],
  });
  const bottomBarTranslateY = chromeAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [reduceMotion ? 0 : 24, 0],
  });
  const webGlassBackdropStyle =
    Platform.OS === 'web'
      ? (getFloatingIslandGlassStyle(glass, 'pill', true) as object)
      : undefined;

  return (
    <View style={[styles.root, { backgroundColor: bg }]}>
      <FrostedBlurTarget targetRef={comicBlurTargetRef} style={styles.flex}>
        {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={glass.accent} />
          <Text style={[styles.statusText, { color: fg }]}>正在加载漫画分镜…</Text>
        </View>
      ) : errorMsg ? (
        <View style={styles.center}>
          <Text style={[styles.statusText, { color: '#F87171' }]}>{errorMsg}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="重新加载漫画章节"
            onPress={() => setReloadTick((n) => n + 1)}
            style={[styles.endBtnPrimary, { backgroundColor: glass.accent, marginTop: 12 }]}
          >
            <Text style={styles.endBtnPrimaryText}>重试加载</Text>
          </Pressable>
        </View>
      ) : !pages.length ? null : prefs.mode === 'webtoon' ? (
        <FlatList
          key={listKey}
          ref={stripRef}
          initialScrollIndex={currentPageIdx}
          data={pages}
          keyExtractor={(_, idx) => `${activeCard.id}-p-${idx}`}
          style={styles.flex}
          contentContainerStyle={styles.webtoonContainer}
          onScrollBeginDrag={() => setChromeVisible(false)}
          onScroll={handleNativeWebtoonScroll}
          scrollEventThrottle={32}
          showsVerticalScrollIndicator={false}
          getItemLayout={(_, index) => webtoonLayouts[index]!}
          windowSize={connection === 'normal' ? 7 : 3}
          initialNumToRender={4}
          maxToRenderPerBatch={4}
          // 安卓裁剪屏外节点时也会暂停图片请求。只给预载范围内的行挂载图片，其余行等高占位。
          removeClippedSubviews={false}
          viewabilityConfigCallbackPairs={viewabilityPairs}
          onScrollToIndexFailed={() => {
            // fallback gracefully if item heights vary
          }}
          renderItem={({ item: p, index: idx }) => {
            const pageHeight = webtoonLayouts[idx]!.length;
            const slot = stripSlots.get(idx);
            if (!slot) return <View style={{ width, height: pageHeight }} />;
            if (failedPageIndices[idx]) {
              return (
                <View style={[styles.center, { width, height: pageHeight, padding: 16 }]}>
                  <Text style={[styles.statusText, { color: glass.muted }]}>第 {idx + 1} 页加载失败</Text>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => retrySinglePage(idx)}
                    style={[styles.pill, { backgroundColor: glass.accentSoft, borderColor: glass.accentBorder, borderWidth: 1, marginTop: 8 }]}
                  >
                    <Text style={[styles.pillText, { color: glass.accentBright }]}>重新加载</Text>
                  </Pressable>
                </View>
              );
            }
            return (
              <Pressable onPress={() => setChromeVisible((v) => !v)}>
                <NativePageImage
                  page={p}
                  assetBookId={manifest?.assetBookId}
                  fallback={fallbackPageIndices[idx]}
                  width={width}
                  height={pageHeight}
                  color={glass.accent}
                  clarity={clarity && connection !== 'paused'}
                  current={slot.visible}
                  onSettled={(w, h) => {
                    onSettled(slot.key, w, h);
                    if (!(w > 0 && h > 0) || (p.width && p.height && !fallbackPageIndices[idx])) return;
                    setMeasurements(prev => {
                      const known = prev?.key === chapterKey ? prev.pages : {};
                      const old = known[idx];
                      // 解码尺寸取整会产生 1 像素误差，不能引起反复重排和重新解码。
                      if (old && Math.abs(width * (old.height / old.width - h / w)) < 2) return prev;
                      return { key: chapterKey, pages: { ...known, [idx]: { width: w, height: h } } };
                    });
                  }}
                  onError={() => {
                    onSettled(slot.key);
                    handlePageImageError(p, idx);
                  }}
                />
              </Pressable>
            );
          }}
          ListFooterComponent={
            pages.length > 0 ? (
              <View
                style={[
                  styles.endCard,
                  webGlassBackdropStyle,
                  { backgroundColor: glass.glassPillFallback, borderColor: rimBorder, borderWidth: 1 },
                ]}
              >
                <Text style={[styles.endTitle, { color: autoNextArmed && nextSection ? glass.accent : glass.muted }]}>
                  {autoNextArmed && nextSection
                    ? `即将自动进入下一话 · ${nextChapterTitle}`
                    : `本话已读完 · ${activeCard.chapterTitle || activeCard.title}`}
                </Text>
                {autoNextArmed && nextSection ? (
                  <View style={[styles.endAutoTrack, { backgroundColor: glass.recessedBg }]}>
                    <Animated.View
                      style={[
                        styles.endAutoFill,
                        {
                          width: autoNextProgressAnim.interpolate({
                            inputRange: [0, 1],
                            outputRange: ['0%', '100%'],
                          }),
                          backgroundColor: glass.accent,
                        },
                      ]}
                    />
                  </View>
                ) : null}
                <View style={styles.endActions}>
                  {autoNextArmed && nextSection ? (
                    <Pressable
                      onPress={() => cancelAutoNext(true)}
                      style={[
                        styles.endBtnSecondary,
                        { borderColor: glass.border, backgroundColor: glass.cardBg },
                      ]}
                    >
                      <Text style={[styles.endBtnSecondaryText, { color: glass.ink }]}>留在当前</Text>
                    </Pressable>
                  ) : prevSection ? (
                    <Pressable
                      onPress={() => onNavigateSection(prevSection)}
                      style={[
                        styles.endBtnSecondary,
                        { borderColor: glass.border, backgroundColor: glass.cardBg },
                      ]}
                    >
                      <Text style={[styles.endBtnSecondaryText, { color: glass.ink }]}>上一话</Text>
                    </Pressable>
                  ) : null}
                  {!isCompleted && !autoNextArmed ? (
                    <Pressable
                      onPress={onMarkSectionRead}
                      style={[
                        styles.endBtnSecondary,
                        { borderColor: glass.border, backgroundColor: glass.cardBg },
                      ]}
                    >
                      <Text style={[styles.endBtnSecondaryText, { color: glass.ink }]}>标记已看</Text>
                    </Pressable>
                  ) : null}
                  {nextSection ? (
                    <Pressable
                      onPress={() => {
                        cancelAutoNext(false);
                        onMarkSectionRead();
                        onNavigateSection(nextSection, { markPreviousRead: true });
                      }}
                      style={[styles.endBtnPrimary, { backgroundColor: glass.accent }]}
                    >
                      <Text style={styles.endBtnPrimaryText} numberOfLines={1}>
                        {autoNextArmed ? '立即下一话' : `继续下一话：${nextChapterTitle}`}
                      </Text>
                    </Pressable>
                  ) : (
                    <Text style={[styles.endMuted, { color: glass.muted }]}>已是最新收录章节</Text>
                  )}
                </View>
              </View>
            ) : undefined
          }
        />
      ) : (
        <View style={styles.flex} {...swipe.handlers}>
          <Pressable
            style={[styles.center, styles.flex]}
            onLayout={event => setPageHeight(Math.round(event.nativeEvent.layout.height))}
            onPress={(e) => {
              if (swipe.ignoreTap()) return;
              const x = e.nativeEvent.locationX;
              if (x < width * 0.3) {
                stepPage(prefs.direction === 'rtl' ? 1 : -1);
              } else if (x > width * 0.7) {
                stepPage(prefs.direction === 'rtl' ? -1 : 1);
              } else {
                setChromeVisible((v) => !v);
              }
            }}
          >
            {slots.map((slot) => {
              const idx = slot.index;
              const page = pages[idx]!;
              if (failedPageIndices[idx]) return slot.visible ? (
                <View key={slot.key} style={styles.center}>
                  <Text style={[styles.statusText, { color: glass.muted }]}>
                    第 {idx + 1} 页加载失败
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => retrySinglePage(idx)}
                    style={[styles.pill, { backgroundColor: glass.accentSoft, borderColor: glass.accentBorder, borderWidth: 1, marginTop: 10 }]}
                  >
                    <Text style={[styles.pillText, { color: glass.accentBright }]}>重新加载</Text>
                  </Pressable>
                </View>
              ) : null;
              return (
                <Animated.View
                  key={slot.key}
                  pointerEvents="none"
                  accessibilityElementsHidden={!slot.visible}
                  importantForAccessibility={slot.visible ? 'auto' : 'no-hide-descendants'}
                  style={!slot.visible ? { position: 'absolute', opacity: 0 } : swipe.style}
                >
                  <NativePageImage
                    page={page}
                    assetBookId={manifest?.assetBookId}
                    fallback={fallbackPageIndices[idx]}
                    width={width}
                    height={pageHeight || height * 0.92}
                    color={glass.accent}
                    clarity={clarity && connection !== 'paused'}
                    current={slot.visible}
                    onSettled={(w, h) => onSettled(slot.key, w, h)}
                    onError={() => {
                      onSettled(slot.key);
                      handlePageImageError(page, idx);
                    }}
                  />
                </Animated.View>
              );
            })}
          </Pressable>

          {chromeVisible && pageHeight >= 490 && pages.length > 0 && currentPageIdx === pages.length - 1 ? (
            <View
              style={[
                styles.pagedEndBar,
                webGlassBackdropStyle,
                {
                  bottom: pages.length > 1 ? 120 : 84,
                  backgroundColor: comicControlTint(glass),
                  borderColor: rimBorder,
                  borderWidth: 1,
                },
              ]}
            >
              {prevSection ? (
                <Pressable
                  onPress={() => onNavigateSection(prevSection)}
                  style={[
                    styles.endBtnSecondary,
                    { borderColor: glass.border, backgroundColor: glass.cardBg },
                  ]}
                >
                  <Text style={[styles.endBtnSecondaryText, { color: glass.ink }]}>上一话</Text>
                </Pressable>
              ) : null}
              {!isCompleted ? (
                <Pressable
                  onPress={onMarkSectionRead}
                  style={[
                    styles.endBtnSecondary,
                    { borderColor: glass.border, backgroundColor: glass.cardBg },
                  ]}
                >
                  <Text style={[styles.endBtnSecondaryText, { color: glass.ink }]}>标记已看</Text>
                </Pressable>
              ) : null}
              {nextSection ? (
                <Pressable
                  onPress={() => {
                    onMarkSectionRead();
                    onNavigateSection(nextSection, { markPreviousRead: true });
                  }}
                  style={[styles.endBtnPrimary, { backgroundColor: glass.accent }]}
                >
                  <Text style={styles.endBtnPrimaryText} numberOfLines={1}>
                    继续下一话：{nextChapterTitle}
                  </Text>
                </Pressable>
              ) : (
                <Text style={[styles.endMuted, { color: glass.muted }]}>已是最新收录章节</Text>
              )}
            </View>
          ) : null}
        </View>
      )}
      </FrostedBlurTarget>

      <FrostedBlurTargetContext.Provider value={comicBlurTargetRef}>
        <Animated.View
          pointerEvents={chromeVisible && !tocOpen ? 'auto' : 'none'}
          accessibilityElementsHidden={!chromeVisible || tocOpen}
          importantForAccessibility={chromeVisible && !tocOpen ? 'auto' : 'no-hide-descendants'}
          style={[
            styles.topBar,
            islandGlassStyle,
            {
              top: 8,
              borderWidth: 1,
              borderColor: islandRim,
              overflow: 'hidden',
              opacity: chromeAnim,
              transform: [{ translateY: topBarTranslateY }],
            },
          ]}
        >
          <FrostedGlassBackdrop
            variant={glass.key}
            kind="bar"
            borderRadius={26}
            webStyleHandled
            {...islandBackdropProps}
          />
          <Pressable
            onPress={onBack}
            accessibilityRole="button"
            accessibilityLabel="返回书架"
            hitSlop={resolveTouchHitSlop(44)}
            style={({ pressed }) => [
              styles.btn,
              styles.zAbove,
              { backgroundColor: islandChipBg, borderColor: islandRim, borderWidth: 1 },
              pressed && styles.pressed,
            ]}
          >
            <Text style={[styles.btnText, { color: glass.ink }]}>返回</Text>
          </Pressable>
          <View style={[styles.titleWrap, styles.zAbove]}>
            <Text style={[styles.title, { color: glass.ink }]} numberOfLines={1}>
              {book.title}
            </Text>
            <Text style={[styles.subTitle, { color: glass.muted }]} numberOfLines={1}>
              {activeCard.chapterTitle || activeCard.title} · 第 {currentPageIdx + 1}/
              {Math.max(1, pages.length)} 页{currentVariant ? ' · ' + variantLabel(currentVariant) : ''}
            </Text>
          </View>
          <Pressable
            onPress={onToggleBookmark}
            accessibilityRole="button"
            accessibilityLabel={isBookmarked ? '移除本话书签' : '添加本话书签'}
            hitSlop={resolveTouchHitSlop(44)}
            style={({ pressed }) => [
              styles.btn,
              styles.zAbove,
              {
                backgroundColor: isBookmarked ? glass.accentSoft : islandChipBg,
                borderColor: isBookmarked ? glass.accentBorder : islandRim,
                borderWidth: 1,
              },
              pressed && styles.pressed,
            ]}
          >
            <Text style={[styles.btnText, { color: isBookmarked ? glass.accentBright : glass.ink }]}>
              {isBookmarked ? '已标记' : '书签'}
            </Text>
          </Pressable>
        </Animated.View>

        <Animated.View
          pointerEvents={chromeVisible && !tocOpen ? 'auto' : 'none'}
          accessibilityElementsHidden={!chromeVisible || tocOpen}
          importantForAccessibility={chromeVisible && !tocOpen ? 'auto' : 'no-hide-descendants'}
          style={[
            styles.bottomBar,
            dockGlassStyle,
            {
              bottom: 10,
              borderWidth: 1,
              borderColor: islandRim,
              overflow: 'hidden',
              opacity: chromeAnim,
              transform: [{ translateY: bottomBarTranslateY }],
            },
          ]}
        >
          <FrostedGlassBackdrop
            variant={glass.key}
            kind="bottom"
            borderRadius={24}
            webStyleHandled
            {...dockBackdropProps}
          />
          {pages.length > 1 && (
            <View style={[styles.progressRow, styles.zAbove]}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="上一话"
                disabled={!prevSection}
                onPress={() => prevSection && onNavigateSection(prevSection)}
                style={({ pressed }) => [styles.chapterButton, !prevSection && { opacity: 0.4 }, pressed && styles.pressed]}
              >
                <Text style={[styles.pillText, { color: glass.ink }]}>上一话</Text>
              </Pressable>
              <NativeComicPageSlider
                progress={progress}
                page={targetPage}
                count={pages.length}
                rtl={!strip && prefs.direction === 'rtl'}
                glass={glass}
              />
              <Text style={[styles.pageCounter, { color: progress.preview === null ? glass.ink : glass.accentBright }]}>
                {targetPage}/{pages.length}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="下一话"
                disabled={!nextSection}
                onPress={() => nextSection && onNavigateSection(nextSection, { markPreviousRead: true })}
                style={({ pressed }) => [styles.chapterButton, !nextSection && { opacity: 0.4 }, pressed && styles.pressed]}
              >
                <Text style={[styles.pillText, { color: glass.ink }]}>下一话</Text>
              </Pressable>
            </View>
          )}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            bounces={false}
            style={[styles.bottomBarScroll, styles.zAbove]}
            contentContainerStyle={styles.bottomBarScrollContent}
          >
            <Pressable
              onPress={() => setTocOpen(true)}
              accessibilityRole="button"
              accessibilityLabel="打开漫画目录"
              hitSlop={resolveTouchHitSlop(44)}
              style={({ pressed }) => [
                styles.pill,
                { backgroundColor: glass.accentSoft, borderColor: glass.accentBorder, borderWidth: 1 },
                pressed && styles.pressed,
              ]}
            >
              <Text style={[styles.pillText, { color: glass.accentBright }]}>
                目录
              </Text>
            </Pressable>
            <Pressable
              onPress={() =>
                setPrefs((p) => ({
                  ...p,
                  mode: p.mode === 'webtoon' ? 'single' : 'webtoon',
                }))
              }
              hitSlop={resolveTouchHitSlop(44)}
              style={({ pressed }) => [
                styles.pill,
                { backgroundColor: islandChipBg, borderColor: islandRim, borderWidth: 1 },
                pressed && styles.pressed,
              ]}
            >
              <Text style={[styles.pillText, { color: glass.ink }]}>
                {prefs.mode === 'webtoon' ? '条漫竖滑' : '单页翻页'}
              </Text>
            </Pressable>
            {prefs.mode !== 'webtoon' ? (
              <Pressable
                onPress={() =>
                  setPrefs((p) => ({
                    ...p,
                    direction: p.direction === 'rtl' ? 'ltr' : 'rtl',
                  }))
                }
                hitSlop={resolveTouchHitSlop(44)}
                style={({ pressed }) => [
                  styles.pill,
                  { backgroundColor: islandChipBg, borderColor: islandRim, borderWidth: 1 },
                  pressed && styles.pressed,
                ]}
              >
                <Text style={[styles.pillText, { color: glass.ink }]}>
                  {prefs.direction === 'rtl' ? '右→左' : '左→右'}
                </Text>
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="switch"
              accessibilityLabel="清晰增强"
              accessibilityState={{ checked: clarity }}
              onPress={toggleClarity}
              hitSlop={resolveTouchHitSlop(44)}
              style={({ pressed }) => [
                styles.pill,
                { backgroundColor: clarity ? glass.accentSoft : islandChipBg, borderColor: islandRim, borderWidth: 1 },
                pressed && styles.pressed,
              ]}
            >
              <Text style={[styles.pillText, { color: clarity ? glass.accentBright : glass.ink }]}>
                清晰增强 · {clarity ? '开' : '关'}
              </Text>
            </Pressable>
            {manifest?.remoteResolver?.provider === 'mangadex' ? (
              <Pressable
                onPress={() =>
                  setPrefs((p) => ({
                    ...p,
                    dataSaver: !p.dataSaver,
                  }))
                }
                hitSlop={resolveTouchHitSlop(44)}
                style={({ pressed }) => [
                  styles.pill,
                  { backgroundColor: islandChipBg, borderColor: islandRim, borderWidth: 1 },
                  pressed && styles.pressed,
                ]}
              >
                <Text style={[styles.pillText, { color: glass.ink }]}>
                  {prefs.dataSaver ? '省流优先' : '原图优先'}
                </Text>
              </Pressable>
            ) : null}
            <Pressable
              onPress={() =>
                setPrefs((p) => ({
                  ...p,
                  canvasTheme:
                    p.canvasTheme === 'paper'
                      ? 'gray'
                      : p.canvasTheme === 'gray'
                        ? 'dark'
                        : 'paper',
                }))
              }
              hitSlop={resolveTouchHitSlop(44)}
              style={({ pressed }) => [
                styles.pill,
                { backgroundColor: islandChipBg, borderColor: islandRim, borderWidth: 1 },
                pressed && styles.pressed,
              ]}
            >
              <Text style={[styles.pillText, { color: glass.ink }]}>{canvasGlass.label}</Text>
            </Pressable>
          </ScrollView>
        </Animated.View>

        {tocOpen ? (
          <ComicDirectory
            flatSections={flatSections} activeCard={activeCard} activeGlobalIndex={activeGlobalIndex}
            bookmarkedCardIds={bookmarkedCardIds} completedCardIds={completedCardIds}
            glass={glass} onClose={() => setTocOpen(false)}
            onNavigateSection={onNavigateSection} onOpenQuiz={onOpenQuiz}
          />
        ) : null}
      </FrostedBlurTargetContext.Provider>
    </View>
  );
}

function ComicDirectory(props: ComicDirectoryProps) {
  const { rows, focusIndex, query, setQuery, marked, setMarked, searchable, empty,
    locateCurrent, locate, filterKey } = useComicDirectory(props);
  const { activeCard, glass, completedCardIds, bookmarkedCardIds, onNavigateSection, onClose, onOpenQuiz } = props;
  const { height, fontScale } = useWindowDimensions();
  const rowHeight = Math.max(50, Math.ceil(26 + 21 * fontScale));
  const list = useRef<FlatList<WeReadFlatSection>>(null);
  const listKey = JSON.stringify([filterKey, locate, focusIndex, rowHeight]);
  const viewport = useRef({ key: listKey, size: 0, manual: false });
  const chip = [styles.btn, { backgroundColor: glass.cardBg, borderColor: glass.border, borderWidth: 1 }];
  const tint = { backgroundColor: glass.accentSoft, borderColor: glass.accentBorder };
  const ink = { color: glass.ink };
  const accent = { color: glass.accentBright };
  return (
    <View accessibilityViewIsModal style={[styles.tocOverlay, { paddingTop: height < 500 ? 6 : 18 }]}>
      <FrostedGlassBackdrop variant={glass.key} kind="drawer" />
      <View style={[styles.tocHeader, styles.zAbove]}>
        <Text style={[styles.title, ink, styles.flex]} numberOfLines={1} accessibilityRole="header">
          目录 · {rows.length} 话
        </Text>
        <Pressable accessibilityRole="button" onPress={() => { onClose(); onOpenQuiz(); }}
          style={({ pressed }) => [chip, tint, pressed && styles.pressed]}>
          <Text style={[styles.btnText, accent]}>看图练习</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="关闭目录" onPress={onClose}
          style={({ pressed }) => [chip, pressed && styles.pressed]}>
          <Text style={[styles.btnText, ink]}>关闭</Text>
        </Pressable>
      </View>
      {searchable ? (
        <View style={[styles.tocHeader, styles.zAbove]}>
          <TextInput value={query} onChangeText={setQuery} placeholder="话数或标题" accessibilityLabel="搜索漫画章节"
            placeholderTextColor={glass.muted} autoCorrect={false} returnKeyType="search" maxLength={100}
            clearButtonMode="while-editing" style={[styles.tocSearch, ink, { borderColor: glass.border, backgroundColor: glass.cardBg }]} />
          <Pressable accessibilityRole="button" accessibilityState={{ selected: marked }} accessibilityLabel="仅看书签"
            onPress={() => setMarked(v => !v)} style={({ pressed }) => [chip, marked && tint, pressed && styles.pressed]}>
            <Text style={[styles.btnText, marked ? accent : ink]}>书签</Text>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="定位当前章节" onPress={locateCurrent}
            style={({ pressed }) => [chip, pressed && styles.pressed]}>
            <Text style={[styles.btnText, ink]}>当前</Text>
          </Pressable>
        </View>
      ) : null}
      <FlatList
        key={listKey}
        ref={list}
        style={[styles.flex, styles.zAbove]} data={rows} keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag" windowSize={5} initialNumToRender={16} maxToRenderPerBatch={16}
        onScrollBeginDrag={() => { viewport.current.manual = true; }}
        onLayout={e => {
          const size = e.nativeEvent.layout.height;
          const prev = viewport.current;
          const same = prev.key === listKey;
          viewport.current = { key: listKey, size, manual: same && prev.manual };
          // 横屏时靠近书尾的一屏容纳不了原来的行数。手动翻目录后则保留浏览位置。
          if (!same || !prev.size || !size || prev.manual || size >= prev.size || filterKey) return;
          const center = (focusIndex + 0.5) * rowHeight - size / 2;
          const offset = Math.max(0, Math.min(center, rows.length * rowHeight - size));
          list.current?.scrollToOffset({ offset, animated: false });
        }}
        getItemLayout={(_, index) => ({ index, length: rowHeight, offset: index * rowHeight })}
        initialScrollIndex={Math.max(0, focusIndex - (height < 500 ? 1 : 3))}
        keyExtractor={sec => sec.card.id}
        ListEmptyComponent={<Text style={[styles.tocEmpty, { color: glass.muted }]}>{empty}</Text>}
        renderItem={({ item }) => {
          const id = item.card.id;
          const active = id === activeCard.id;
          const badge = [bookmarkedCardIds.has(id) && '书签', completedCardIds.has(id) && '已读'].filter(Boolean).join(' · ');
          return (
            <Pressable accessibilityRole="button" accessibilityState={{ selected: active }}
              onPress={() => { onClose(); if (!active) onNavigateSection(item); }}
              style={({ pressed }) => [
                styles.tocRow, { height: rowHeight, borderBottomColor: glass.border },
                active && { backgroundColor: glass.accentSoft, borderRadius: 10 }, pressed && styles.pressed,
              ]}>
              <Text style={[styles.tocText, active ? [accent, { fontWeight: '700' }] : ink]} numberOfLines={1}>
                {comicDirectoryLabel(item)}
              </Text>
              {!!badge && <Text style={{ color: active ? glass.accentBright : glass.muted, fontSize: 12 }}>{badge}</Text>}
            </Pressable>
          );
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  flex: { flex: 1 },
  zAbove: { zIndex: 1 },
  center: { alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12 },
  statusText: { fontSize: 14 },
  webtoonContainer: { alignItems: 'center', paddingBottom: 88 },
  endCard: {
    width: '92%',
    maxWidth: 460,
    marginTop: 24,
    marginBottom: 16,
    padding: 18,
    borderRadius: 16,
    backgroundColor: 'rgba(20,23,28,0.94)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
    gap: 12,
  },
  pagedEndBar: {
    position: 'absolute',
    left: 14,
    right: 14,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 16,
    backgroundColor: 'rgba(20,23,28,0.94)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.14)',
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  endTitle: { color: '#9CA3AF', fontSize: 13 },
  endAutoTrack: {
    width: '100%',
    height: 4,
    borderRadius: 999,
    overflow: 'hidden',
  },
  endAutoFill: {
    height: '100%',
    borderRadius: 999,
  },
  endActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  endBtnSecondary: {
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.22)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  endBtnSecondaryText: { color: '#F2F4F7', fontSize: 13, fontWeight: '600' },
  endBtnPrimary: {
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 999,
    backgroundColor: '#2FA67A',
    maxWidth: 260,
    alignItems: 'center',
    justifyContent: 'center',
  },
  endBtnPrimaryText: { color: '#FFFFFF', fontSize: 13, fontWeight: '600' },
  endMuted: { color: '#9CA3AF', fontSize: 12.5 },
  topBar: {
    position: 'absolute',
    top: 44,
    left: 10,
    right: 10,
    minHeight: 54,
    borderRadius: 26,
    paddingVertical: 6,
    paddingHorizontal: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  bottomBar: {
    position: 'absolute',
    bottom: 12,
    left: 10,
    right: 10,
    borderRadius: 24,
    paddingVertical: 8,
  },
  pressed: {
    opacity: 0.78,
    transform: [{ scale: 0.94 }],
  },
  bottomBarScroll: {
    width: '100%',
  },
  progressRow: {
    flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 12, minHeight: 40,
  },
  chapterButton: {
    minHeight: 40, minWidth: 44, alignItems: 'center', justifyContent: 'center',
  },
  pageCounter: {
    minWidth: 32, fontSize: 12, fontWeight: '600', textAlign: 'center', fontVariant: ['tabular-nums'],
  },
  bottomBarScrollContent: {
    flexGrow: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingHorizontal: 10,
    gap: 6,
  },
  titleWrap: { flex: 1, minWidth: 0 },
  title: { color: '#F2F4F7', fontSize: 15, fontWeight: '600' },
  subTitle: { color: '#9CA3AF', fontSize: 12, marginTop: 2 },
  btn: {
    minWidth: 44,
    minHeight: 40,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnText: { color: '#F2F4F7', fontSize: 13, fontWeight: '500' },
  pill: {
    minWidth: 44,
    minHeight: 44,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 22,
    backgroundColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillText: { color: '#F2F4F7', fontSize: 13, fontWeight: '600' },
  tocOverlay: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    overflow: 'hidden',
    paddingHorizontal: 16,
  },
  tocHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 10,
  },
  tocSearch: { flex: 1, minWidth: 0, minHeight: 40, paddingHorizontal: 12, fontSize: 14, borderWidth: 1, borderRadius: 16 },
  tocEmpty: { padding: 20, textAlign: 'center', fontSize: 14 },
  tocRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  tocText: { flex: 1, minWidth: 0, fontSize: 14 },
});
