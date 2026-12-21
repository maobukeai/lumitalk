/**
 * 晴语（LumiTalk）全能双模漫画阅读器 —— 原生端（iOS / Android）实现 + 共享 Props 契约
 *
 * Web 端由同目录 `ComicReader.web.tsx` 接管（桌面双页对开 + 移动条漫/翻页全套键盘与缩放体验）；
 * 原生端同样支持无间隙竖向条漫与单页右→左/左→右翻页、动态 MangaDex 取图与本地 CBZ 资产读取。
 */

import { type ComponentRef, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import type { KnowledgeItem } from '../../domain/types';
import type {
  EnhancedBookChapterSummary,
  EnhancedBookShelfItem,
} from '../../domain/libraryEngine';
import { resolveMangaDexChapterPages } from '../../infrastructure/bookSource/comicSourceParser';
import { getComicAssetUrl } from '../../infrastructure/storage/comicAssetStore';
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
import { FROSTED_GLASS_THEMES } from './frostedGlass';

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
  onNavigateSection: (
    section: WeReadFlatSection,
    options?: { markPreviousRead?: boolean }
  ) => void;
  onToggleBookmark: () => void;
  onMarkSectionRead: () => void;
  onShowToast?: (message: string, type?: 'success' | 'info' | 'warning' | 'error') => void;
}

export function ComicReader({
  book,
  flatSections,
  activeCard,
  activeGlobalIndex,
  bookmarkedCardIds,
  completedCardIds,
  onBack,
  onNavigateSection,
  onToggleBookmark,
  onMarkSectionRead,
}: ComicReaderProps) {
  const { width, height } = useWindowDimensions();
  const manifest = useMemo(
    () => parseComicChapterManifest(activeCard.rawSourceText),
    [activeCard.rawSourceText]
  );

  const [prefs, setPrefs] = useState<ComicReaderPrefs>(() => {
    const rec = resolveRecommendedComicPrefs(manifest?.layoutHint, width >= 900);
    return { ...DEFAULT_COMIC_READER_PREFS, ...rec };
  });
  const [chromeVisible, setChromeVisible] = useState(true);
  const [tocOpen, setTocOpen] = useState(false);
  const [pages, setPages] = useState<ComicPageRef[]>(manifest?.pages ?? []);
  const [resolvedUrls, setResolvedUrls] = useState<Record<number, string>>({});
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [currentPageIdx, setCurrentPageIdx] = useState(0);

  const scrollViewRef = useRef<ComponentRef<typeof ScrollView> | null>(null);
  const pageOffsetsRef = useRef<Record<number, { y: number; h: number }>>({});
  const currentPageIdxRef = useRef(0);
  const restoredChapterIdRef = useRef<string | null>(null);
  const lastLoadedChapterIdRef = useRef<string | null>(null);
  const pendingScrollPageRef = useRef<number | null>(null);
  const isProgrammaticScrollRef = useRef(false);
  const scrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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

  useEffect(() => {
    return () => {
      if (scrollTimerRef.current !== null) {
        clearTimeout(scrollTimerRef.current);
        scrollTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const isSameChapter = lastLoadedChapterIdRef.current === activeCard.id;
    let desiredPage = currentPageIdxRef.current;

    if (!isSameChapter) {
      lastLoadedChapterIdRef.current = activeCard.id;
      restoredChapterIdRef.current = null;
      pageOffsetsRef.current = {};
      const saved = loadComicPageProgress(book.id, activeCard.id);
      desiredPage = saved?.pageIndex ?? 0;
      setResolvedUrls({});
    }
    setErrorMsg(null);

    const applyLoadedPages = (loadedPages: ComicPageRef[]) => {
      const targetIdx = clampComicPageIndex(desiredPage, loadedPages.length);
      setPages(loadedPages);
      setCurrentPageIdx(targetIdx);
      currentPageIdxRef.current = targetIdx;
      restoredChapterIdRef.current = activeCard.id;
      if (!isSameChapter && targetIdx > 0) {
        pendingScrollPageRef.current = targetIdx;
      }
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
        if (manifest.assetBookId) {
          const map: Record<number, string> = {};
          for (let i = 0; i < manifest.pages.length; i += 1) {
            const p = manifest.pages[i]!;
            if (p.assetKey) {
              const uri = await getComicAssetUrl(manifest.assetBookId, p.assetKey);
              if (uri && !cancelled) map[i] = uri;
            }
          }
          if (!cancelled) setResolvedUrls(map);
        }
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
  }, [activeCard.id, book.id, manifest, prefs.dataSaver]);

  useEffect(() => {
    if (
      loading ||
      pages.length === 0 ||
      restoredChapterIdRef.current !== activeCard.id
    ) {
      return;
    }
    saveComicPageProgress(
      book.id,
      activeCard.id,
      clampComicPageIndex(currentPageIdx, pages.length),
      pages.length
    );
  }, [activeCard.id, book.id, currentPageIdx, loading, pages.length]);

  useEffect(() => {
    if (prefs.mode !== 'webtoon' || loading || pages.length === 0) return;
    if (pendingScrollPageRef.current === null) return;
    const targetIdx = clampComicPageIndex(pendingScrollPageRef.current, pages.length);
    const measured = pageOffsetsRef.current[targetIdx];
    let targetY = measured?.y;
    if (targetY === undefined) {
      let acc = 0;
      for (let i = 0; i < targetIdx; i += 1) {
        const p = pages[i];
        const ratio = p && p.width && p.height ? p.width / p.height : 0.7;
        acc += Math.max(260, width / ratio);
      }
      targetY = acc;
    }
    if (scrollTimerRef.current !== null) {
      clearTimeout(scrollTimerRef.current);
      scrollTimerRef.current = null;
    }
    isProgrammaticScrollRef.current = true;
    pendingScrollPageRef.current = null;
    scrollTimerRef.current = setTimeout(() => {
      scrollViewRef.current?.scrollTo({ y: targetY, animated: false });
      scrollTimerRef.current = setTimeout(() => {
        isProgrammaticScrollRef.current = false;
        scrollTimerRef.current = null;
      }, 150);
    }, 60);
  }, [activeCard.id, loading, pages, prefs.mode, width]);

  const handleWebtoonScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (isProgrammaticScrollRef.current || pages.length === 0) return;
      const { contentOffset, layoutMeasurement } = e.nativeEvent;
      const probeY = contentOffset.y + layoutMeasurement.height * 0.35;
      let bestIdx = currentPageIdxRef.current;
      let bestDist = Number.POSITIVE_INFINITY;
      for (let i = 0; i < pages.length; i += 1) {
        const layout = pageOffsetsRef.current[i];
        if (!layout) continue;
        if (layout.y <= probeY && layout.y + layout.h >= probeY) {
          bestIdx = i;
          break;
        }
        const dist = Math.abs(layout.y - probeY);
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = i;
        }
      }
      if (bestIdx !== currentPageIdxRef.current) {
        setCurrentPageIdx(bestIdx);
      }
    },
    [pages.length]
  );

  const stepPage = useCallback(
    (delta: number) => {
      if (pages.length === 0) return;
      const next = currentPageIdx + delta;
      if (next >= 0 && next < pages.length) {
        setCurrentPageIdx(next);
      } else if (next >= pages.length && hasNextChapter) {
        onNavigateSection(flatSections[activeGlobalIndex + 1]!, { markPreviousRead: true });
      } else if (next < 0 && hasPrevChapter) {
        onNavigateSection(flatSections[activeGlobalIndex - 1]!);
      }
    },
    [
      activeGlobalIndex,
      currentPageIdx,
      flatSections,
      hasNextChapter,
      hasPrevChapter,
      onNavigateSection,
      pages.length,
    ]
  );

  const glass = FROSTED_GLASS_THEMES[prefs.canvasTheme] ?? FROSTED_GLASS_THEMES.paper;
  const bg = glass.canvas;
  const fg = glass.ink;

  return (
    <View style={[styles.root, { backgroundColor: bg }]}>
      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={glass.accent} />
          <Text style={[styles.statusText, { color: fg }]}>正在加载漫画分镜…</Text>
        </View>
      ) : errorMsg ? (
        <View style={styles.center}>
          <Text style={[styles.statusText, { color: '#F87171' }]}>{errorMsg}</Text>
        </View>
      ) : prefs.mode === 'webtoon' ? (
        <ScrollView
          ref={scrollViewRef}
          style={styles.flex}
          contentContainerStyle={styles.webtoonContainer}
          showsVerticalScrollIndicator={false}
          onScroll={handleWebtoonScroll}
          scrollEventThrottle={120}
        >
          {pages.map((p, idx) => {
            const uri = p.assetKey ? resolvedUrls[idx] : p.src;
            if (!uri) return null;
            const ratio = p.width && p.height ? p.width / p.height : 0.7;
            return (
              <Pressable
                key={idx}
                onLayout={(ev) => {
                  const { y, height: h } = ev.nativeEvent.layout;
                  pageOffsetsRef.current[idx] = { y, h };
                }}
                onPress={() => setChromeVisible((v) => !v)}
              >
                <Image
                  source={{ uri }}
                  style={{ width, height: Math.max(260, width / ratio) }}
                  resizeMode="contain"
                />
              </Pressable>
            );
          })}

          {pages.length > 0 ? (
            <View
              style={[
                styles.endCard,
                { backgroundColor: glass.glassPillFallback, borderColor: glass.border },
              ]}
            >
              <Text style={[styles.endTitle, { color: glass.muted }]}>
                本话已读完 · {activeCard.chapterTitle || activeCard.title}
              </Text>
              <View style={styles.endActions}>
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
            </View>
          ) : null}
        </ScrollView>
      ) : (
        <View style={styles.flex}>
          <Pressable
            style={[styles.center, styles.flex]}
            onPress={(e) => {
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
            {pages[currentPageIdx] ? (
              <Image
                source={{
                  uri:
                    (pages[currentPageIdx]!.assetKey
                      ? resolvedUrls[currentPageIdx]
                      : pages[currentPageIdx]!.src) ?? '',
                }}
                style={{ width, height: height * 0.92 }}
                resizeMode="contain"
              />
            ) : null}
          </Pressable>

          {pages.length > 0 && currentPageIdx === pages.length - 1 ? (
            <View
              style={[
                styles.pagedEndBar,
                {
                  bottom: chromeVisible ? 76 : 24,
                  backgroundColor: glass.glassPillFallback,
                  borderColor: glass.border,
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

      {chromeVisible ? (
        <>
          <View
            style={[
              styles.topBar,
              {
                backgroundColor: glass.glassBarFallback,
                borderBottomWidth: StyleSheet.hairlineWidth,
                borderBottomColor: glass.border,
              },
            ]}
          >
            <Pressable
              onPress={onBack}
              style={[styles.btn, { backgroundColor: glass.cardBg, borderColor: glass.border, borderWidth: 1 }]}
            >
              <Text style={[styles.btnText, { color: glass.ink }]}>返回</Text>
            </Pressable>
            <View style={styles.titleWrap}>
              <Text style={[styles.title, { color: glass.ink }]} numberOfLines={1}>
                {book.title}
              </Text>
              <Text style={[styles.subTitle, { color: glass.muted }]} numberOfLines={1}>
                {activeCard.chapterTitle || activeCard.title} · 第 {currentPageIdx + 1}/
                {Math.max(1, pages.length)} 页
              </Text>
            </View>
            <Pressable
              onPress={onToggleBookmark}
              style={[
                styles.btn,
                {
                  backgroundColor: isBookmarked ? glass.accentSoft : glass.cardBg,
                  borderColor: isBookmarked ? glass.accentBorder : glass.border,
                  borderWidth: 1,
                },
              ]}
            >
              <Text style={[styles.btnText, { color: isBookmarked ? glass.accentBright : glass.ink }]}>
                {isBookmarked ? '已收藏' : '书签'}
              </Text>
            </Pressable>
          </View>

          <View
            style={[
              styles.bottomBar,
              {
                backgroundColor: glass.glassBottomFallback,
                borderTopWidth: StyleSheet.hairlineWidth,
                borderTopColor: glass.border,
              },
            ]}
          >
            <Pressable
              onPress={() =>
                setPrefs((p) => ({
                  ...p,
                  mode: p.mode === 'webtoon' ? 'single' : 'webtoon',
                }))
              }
              style={[styles.pill, { backgroundColor: glass.cardBg, borderColor: glass.border, borderWidth: 1 }]}
            >
              <Text style={[styles.pillText, { color: glass.ink }]}>
                {prefs.mode === 'webtoon' ? '条漫竖滑' : '单页翻页'}
              </Text>
            </Pressable>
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
              style={[styles.pill, { backgroundColor: glass.cardBg, borderColor: glass.border, borderWidth: 1 }]}
            >
              <Text style={[styles.pillText, { color: glass.ink }]}>{glass.label}</Text>
            </Pressable>
            <Pressable
              onPress={() => setTocOpen((v) => !v)}
              style={[styles.pill, { backgroundColor: glass.accentSoft, borderColor: glass.accentBorder, borderWidth: 1 }]}
            >
              <Text style={[styles.pillText, { color: glass.accentBright }]}>
                目录 ({flatSections.length})
              </Text>
            </Pressable>
          </View>
        </>
      ) : null}

      {tocOpen ? (
        <View style={[styles.tocOverlay, { backgroundColor: glass.glassDrawerFallback }]}>
          <View style={styles.tocHeader}>
            <Text style={[styles.title, { color: glass.ink }]}>全部章节（{flatSections.length}）</Text>
            <Pressable
              onPress={() => setTocOpen(false)}
              style={[styles.btn, { backgroundColor: glass.cardBg, borderColor: glass.border, borderWidth: 1 }]}
            >
              <Text style={[styles.btnText, { color: glass.ink }]}>关闭</Text>
            </Pressable>
          </View>
          <ScrollView style={styles.flex}>
            {flatSections.map((sec, idx) => {
              const active = sec.card.id === activeCard.id;
              return (
                <Pressable
                  key={sec.card.id}
                  onPress={() => {
                    setTocOpen(false);
                    onNavigateSection(sec);
                  }}
                  style={[
                    styles.tocRow,
                    { borderBottomColor: glass.border },
                    active && { backgroundColor: glass.accentSoft, borderRadius: 10 },
                  ]}
                >
                  <Text
                    style={[
                      styles.tocText,
                      { color: active ? glass.accentBright : glass.ink, fontWeight: active ? '700' : '500' },
                    ]}
                    numberOfLines={1}
                  >
                    {idx + 1}. {sec.card.chapterTitle || sec.card.title}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  flex: { flex: 1 },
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
  endActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  endBtnSecondary: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.22)',
  },
  endBtnSecondaryText: { color: '#F2F4F7', fontSize: 13, fontWeight: '600' },
  endBtnPrimary: {
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 999,
    backgroundColor: '#2FA67A',
    maxWidth: 260,
  },
  endBtnPrimaryText: { color: '#FFFFFF', fontSize: 13, fontWeight: '600' },
  endMuted: { color: '#9CA3AF', fontSize: 12.5 },
  topBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    paddingTop: 44,
    paddingBottom: 12,
    paddingHorizontal: 14,
    backgroundColor: 'rgba(14,16,18,0.88)',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  bottomBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    paddingVertical: 14,
    paddingHorizontal: 16,
    backgroundColor: 'rgba(14,16,18,0.9)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
  },
  titleWrap: { flex: 1, minWidth: 0 },
  title: { color: '#F2F4F7', fontSize: 15, fontWeight: '600' },
  subTitle: { color: '#9CA3AF', fontSize: 12, marginTop: 2 },
  btn: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, backgroundColor: 'rgba(255,255,255,0.1)' },
  btnText: { color: '#F2F4F7', fontSize: 13, fontWeight: '500' },
  pill: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 18, backgroundColor: 'rgba(255,255,255,0.12)' },
  pillText: { color: '#F2F4F7', fontSize: 13, fontWeight: '600' },
  tocOverlay: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: '#14171B',
    paddingTop: 48,
    paddingHorizontal: 16,
  },
  tocHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  tocRow: {
    paddingVertical: 13,
    paddingHorizontal: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(255,255,255,0.08)',
  },
  tocRowActive: { backgroundColor: 'rgba(52,211,153,0.16)', borderRadius: 8 },
  tocText: { color: '#F2F4F7', fontSize: 14 },
});
